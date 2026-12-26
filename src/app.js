const path = require('path');
const fastify = require('fastify');
const authRoutes = require('./auth');
const { randomToken, sha256, sealer } = require('./security');
const { EMPTY, AUTO, applyPatch } = require('./overlay-data');
const { createProviders } = require('./providers');

const REFRESH_MS = 5 * 60000;

const MAX_OVERLAYS = 5;
const MAX_VIEWERS = 5; // koneksi serentak per overlay
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode, expose: true });

async function buildApp({ db, config, fetch = globalThis.fetch, logger = false }) {
  const app = fastify({ logger, bodyLimit: 10_000, trustProxy: config.trustProxy }); // log level warn: URL overlay rahasia tidak ikut tercatat
  const box = sealer(config.secret);
  // Siaran dalam satu proses. shortcut: satu server saja; pindah ke Redis pub/sub saat server web ditambah.
  const listeners = new Map(); // overlayId -> Set<response>

  await app.register(require('@fastify/cookie'));
  await app.register(require('@fastify/rate-limit'), { max: 300, timeWindow: '1 minute' });
  await app.register(require('@fastify/static'), { root: path.join(__dirname, '..', 'public'), index: 'index.html' });

  app.addHook('onSend', async (req, reply) => {
    reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data: https://wsrv.nl; frame-ancestors 'self'; base-uri 'none'; form-action 'self'");
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer'); // alamat overlay rahasia tidak boleh bocor lewat referrer
  });

  // CSRF: perubahan data hanya boleh datang dari halaman kita sendiri.
  app.addHook('onRequest', async (req) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.origin !== config.baseUrl) {
      throw fail(403, 'Permintaan ditolak. Buka aplikasi dari alamat resminya.');
    }
  });

  app.setErrorHandler((err, req, reply) => {
    const status = err.statusCode || 500;
    if (status >= 500) req.log.error(err);
    const message = err.expose ? err.message
      : status === 429 ? 'Terlalu sering. Tunggu sebentar.'
      : status >= 500 ? 'Terjadi kesalahan di server.' : 'Permintaan tidak valid.';
    reply.code(status).send({ error: { code: String(status), message } });
  });

  authRoutes(app, { db, config, fetch });
  for (const page of ['otomatis', 'manual', 'saran', 'tampilan', 'obs', 'akun']) {
    app.get(`/${page}`, (req, reply) => reply.sendFile('index.html'));
  }

  async function userOf(req) {
    const sid = req.cookies.sid;
    if (!sid) throw fail(401, 'Silakan masuk dulu.');
    const [user] = await db.query(
      `SELECT u.id, u.name FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`, [sha256(sid)]);
    if (!user) throw fail(401, 'Sesi habis. Silakan masuk lagi.');
    return user;
  }

  async function ownOverlay(req) {
    const user = await userOf(req);
    const [row] = UUID.test(req.params.id)
      ? await db.query('SELECT * FROM overlays WHERE id = $1 AND user_id = $2', [req.params.id, user.id])
      : [];
    if (!row) throw fail(404, 'Overlay tidak ditemukan.');
    return row;
  }

  // Token dan isian akun game tidak pernah dikirim balik ke browser.
  const view = (row) => ({
    id: row.id,
    url: `${config.baseUrl}/o/${box.open(row.token_enc)}`,
    data: { ...EMPTY, ...row.data },
    source: row.source && { type: row.source.type, checkedAt: row.source.checkedAt, error: row.source.error },
  });

  async function createOverlay(userId) {
    const token = randomToken();
    // Batas dicek di dalam INSERT supaya klik ganda tidak melewatinya.
    const [row] = await db.query(
      `INSERT INTO overlays (user_id, token_hash, token_enc, data)
       SELECT $1::uuid, $2, $3, $4::jsonb WHERE (SELECT count(*) FROM overlays WHERE user_id = $1::uuid) < ${MAX_OVERLAYS}
       RETURNING *`, [userId, sha256(token), box.seal(token), JSON.stringify(EMPTY)]);
    if (!row) throw fail(400, `Maksimal ${MAX_OVERLAYS} overlay.`);
    return row;
  }

  const providers = createProviders({
    keys: config.keys, mlOff: config.mlOff, mlDirect: config.mlDirect, fetch, userAgent: `OverlayGame/1.0 (+${config.contact || config.baseUrl})`,
  });
  const publish = (id, data) => { for (const res of listeners.get(id) || []) send(res, data); };
  // Digabung di dalam database, supaya edit manual dan penyegaran otomatis tidak saling menimpa.
  async function merge(id, changes) {
    const [row] = await db.query('UPDATE overlays SET data = data || $2::jsonb, updated_at = now() WHERE id = $1 RETURNING data',
      [id, JSON.stringify(changes)]);
    const data = { ...EMPTY, ...row?.data };
    publish(id, data);
    return data;
  }
  const card = (provider, result) => applyCard({ game: provider.label, ...(provider.credit && { credit: provider.credit }), ...result });
  const applyCard = (result) => Object.fromEntries(AUTO.filter((k) => k in result).map((k) => [k, String(result[k] ?? '').slice(0, k === 'rankIcon' ? 500 : 80)]));

  const refreshing = new Set();
  async function refresh(row) {
    const { source } = row;
    const provider = providers[source.type];
    if (!provider?.enabled || refreshing.has(row.id)) return row;
    refreshing.add(row.id);
    try {
      let changes = {}, error = '';
      try { changes = card(provider, await provider.load(JSON.parse(box.open(source.params)))); }
      catch (e) {
        error = e.expose ? e.message : 'Gagal mengambil data.';
        if (!e.expose) app.log.error(`Penyegaran ${source.type} gagal: ${e.message}`);
      }
      // Syarat id: kalau akun sudah diputus atau diganti selagi menunggu, hasil lama dibuang.
      const [next] = await db.query(
        `UPDATE overlays SET data = data || $2::jsonb, source = source || $3::jsonb, updated_at = now()
         WHERE id = $1 AND source->>'id' = $4 RETURNING *`,
        [row.id, JSON.stringify(changes), JSON.stringify({ checkedAt: Date.now(), error }), source.id]);
      if (next) publish(row.id, { ...EMPTY, ...next.data });
      return next || row;
    } finally {
      refreshing.delete(row.id);
    }
  }
  // Hanya overlay yang sedang dibuka yang disegarkan, supaya jatah request tidak terbuang.
  // shortcut: satu per satu dalam satu proses; pindah ke worker + antrean kalau penyegaran mulai tertinggal.
  let busy = false;
  async function refreshDue(now = Date.now()) {
    if (busy) return;
    busy = true;
    try {
      for (const id of [...listeners.keys()]) {
        const [row] = await db.query('SELECT * FROM overlays WHERE id = $1 AND source IS NOT NULL', [id]);
        if (row && now - row.source.checkedAt >= REFRESH_MS) await refresh(row);
      }
    } catch (e) {
      app.log.error(e);
    } finally {
      busy = false;
    }
  }
  app.decorate('refreshDue', refreshDue);
  const timer = setInterval(refreshDue, 30000);
  timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));

  const codes = new Map(); // batas kirim kode: 3 per jam, per pengguna dan per akun game
  function allowCode(...who) {
    const now = Date.now();
    const recent = who.map((k) => (codes.get(k) || []).filter((t) => now - t < 3600000));
    if (recent.some((list) => list.length >= 3)) throw fail(429, 'Kode sudah dikirim 3 kali dalam satu jam. Coba lagi nanti.');
    who.forEach((k, i) => codes.set(k, [...recent[i], now]));
  }
  const usable = (type) => {
    const provider = Object.hasOwn(providers, type) && providers[type];
    if (!provider || !provider.enabled) throw fail(400, 'Game ini belum tersedia untuk otomatis.');
    return provider;
  };
  const strict = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.get('/api/v1/providers', async (req) => {
    await userOf(req);
    return Object.entries(providers).filter(([, p]) => p.enabled)
      .map(([id, p]) => ({ id, label: p.label, fields: p.fields, needsCode: !!p.needsCode }));
  });

  app.post('/api/v1/overlays/:id/ml/code', strict, async (req) => {
    const row = await ownOverlay(req);
    const ml = usable('ml');
    const { roleId, zoneId } = req.body || {};
    allowCode(`u:${row.user_id}`, `a:${Number(roleId)}:${Number(zoneId)}`);
    await ml.sendCode({ roleId, zoneId });
    return { ok: true };
  });

  app.put('/api/v1/overlays/:id/source', strict, async (req) => {
    const row = await ownOverlay(req);
    const { type, ...input } = req.body || {};
    const provider = usable(type);
    const params = await provider.connect(input);
    const changes = card(provider, await provider.load(params)); // gagal di sini = tidak ada yang tersimpan
    const blank = Object.fromEntries(AUTO.map((k) => [k, '']));
    const source = { id: randomToken(), type, params: box.seal(JSON.stringify(params)), checkedAt: Date.now(), error: '' };
    const [next] = await db.query('UPDATE overlays SET source = $2::jsonb, data = data || $3::jsonb, updated_at = now() WHERE id = $1 RETURNING *',
      [row.id, JSON.stringify(source), JSON.stringify({ ...blank, ...changes })]);
    publish(row.id, { ...EMPTY, ...next.data });
    return view(next);
  });

  app.delete('/api/v1/overlays/:id/source', async (req) => {
    const row = await ownOverlay(req);
    const [next] = await db.query('UPDATE overlays SET source = NULL WHERE id = $1 RETURNING *', [row.id]);
    return view(next);
  });

  app.post('/api/v1/overlays/:id/refresh', strict, async (req) => {
    const row = await ownOverlay(req);
    if (!row.source) throw fail(400, 'Belum ada akun game yang dihubungkan.');
    if (Date.now() - row.source.checkedAt < 60000) throw fail(429, 'Baru saja disegarkan. Tunggu 1 menit.');
    return view(await refresh(row));
  });

  const drop = (id) => { for (const res of listeners.get(id) || []) res.end(); listeners.delete(id); };
  const send = (res, data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  app.get('/health', async () => { await db.query('SELECT 1'); return { ok: true }; });

  app.get('/api/v1/me', async (req) => ({ name: (await userOf(req)).name }));

  app.delete('/api/v1/me', async (req, reply) => {
    const user = await userOf(req);
    const rows = await db.query('SELECT id FROM overlays WHERE user_id = $1', [user.id]);
    await db.query('DELETE FROM users WHERE id = $1', [user.id]); // sesi dan overlay ikut terhapus
    rows.forEach((r) => drop(r.id));
    reply.clearCookie('sid', { path: '/' });
    return { ok: true };
  });

  app.get('/api/v1/overlays', async (req) => {
    const user = await userOf(req);
    const rows = await db.query('SELECT * FROM overlays WHERE user_id = $1 ORDER BY updated_at', [user.id]);
    return (rows.length ? rows : [await createOverlay(user.id)]).map(view).sort((a, b) => a.id.localeCompare(b.id));
  });

  app.post('/api/v1/overlays', async (req) => view(await createOverlay((await userOf(req)).id)));

  app.patch('/api/v1/overlays/:id', async (req) => {
    const row = await ownOverlay(req);
    const changes = applyPatch({}, req.body || {});
    if ('rank' in changes && changes.rank !== row.data.rank) changes.rankIcon = '';
    if (changes.rank === '') changes.credit = '';
    return { data: await merge(row.id, changes) };
  });

  app.post('/api/v1/overlays/:id/rotate', async (req) => {
    const row = await ownOverlay(req);
    const token = randomToken();
    const [next] = await db.query('UPDATE overlays SET token_hash = $2, token_enc = $3 WHERE id = $1 RETURNING *',
      [row.id, sha256(token), box.seal(token)]);
    drop(row.id); // alamat lama langsung mati
    return view(next);
  });

  app.get('/o/:token', async (req, reply) => reply.header('Cache-Control', 'no-store').sendFile('overlay.html'));

  app.get('/o/:token/events', async (req, reply) => {
    const [row] = await db.query('SELECT id, data FROM overlays WHERE token_hash = $1', [sha256(req.params.token)]);
    if (!row) throw fail(404, 'Alamat overlay tidak berlaku.');
    const set = listeners.get(row.id) || new Set();
    if (set.size >= MAX_VIEWERS) throw fail(429, 'Overlay ini dibuka di terlalu banyak tempat.');
    if (reply.raw.destroyed) return reply; // penonton sudah pergi saat database dibaca
    listeners.set(row.id, set.add(reply.raw));

    reply.hijack();
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    reply.raw.write('retry: 3000\n\n');
    send(reply.raw, { ...EMPTY, ...row.data });
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 25000);
    reply.raw.on('close', () => {
      clearInterval(ping);
      set.delete(reply.raw);
      if (!set.size && listeners.get(row.id) === set) listeners.delete(row.id);
    });
  });

  app.addHook('preClose', async () => [...listeners.keys()].forEach(drop));
  return app;
}

module.exports = { buildApp };
