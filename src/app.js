const path = require('path');
const { randomUUID } = require('crypto');
const fastify = require('fastify');
const authRoutes = require('./auth');
const siteRoutes = require('./site');
const { randomToken, sha256, sealer } = require('./security');
const { FREE_THEMES, screenTheme } = require('../public/themes.js');
const { EMPTY, AUTO, applyPatch } = require('./overlay-data');
const { forbidden } = require('../public/custom.js');
const { createProviders, starDelta } = require('./providers');
const { createChat } = require('./chat');
const { botRoutes } = require('./discord');

const MAX_OVERLAYS = 5; // akun gratis; premium tanpa batas
const REFRESH_MS = 10000;
const IDLE_MS = 7 * 86400000; // tidak ditampilkan selama ini = akun game diputus
const MAX_VIEWERS = 5; // koneksi serentak per overlay
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode, expose: true });

async function buildApp({ db, config, fetch = globalThis.fetch, WebSocket = globalThis.WebSocket, tiktok, logger = false }) {
  const app = fastify({ logger, bodyLimit: 10_000, trustProxy: config.trustProxy }); // log level warn: URL overlay rahasia tidak ikut tercatat
  const box = sealer(config.secret);
  const premium = (userId) => !!config.premiumIds?.includes(userId);
  // Premium dicabut: susunan tetap tersimpan, tapi overlay kembali ke tema biasa.
  const onScreen = (row) => {
    const data = { ...EMPTY, ...row?.data };
    return premium(row?.user_id) ? data : { ...data, theme: screenTheme(data, false), layout: null, custom: null };
  };
  // Siaran dalam satu proses. shortcut: satu server saja; pindah ke Redis pub/sub saat server web ditambah.
  const listeners = new Map(); // overlayId -> Set<response>

  const chat = createChat({ fetch, WebSocket, tiktok });

  // Beban server: seberapa telat antrean Node dalam 10 detik terakhir.
  const delay = require('perf_hooks').monitorEventLoopDelay({ resolution: 20 });
  delay.enable();
  let lag = 0;
  const sample = setInterval(() => { lag = Math.max(0, (delay.percentile(99) || 0) / 1e6 - 20); delay.reset(); }, 10000);
  sample.unref();
  app.addHook('onClose', async () => { clearInterval(sample); delay.disable(); });
  const pings = new Map(); // overlayId -> { ms, at } laporan overlay yang sedang terbuka

  await app.register(require('@fastify/cookie'));
  await app.register(require('@fastify/rate-limit'), { max: 300, timeWindow: '1 minute' });
  await app.register(require('@fastify/static'), { root: path.join(__dirname, '..', 'public'), index: false });

  app.addHook('onSend', async (req, reply) => {
    reply.header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://wsrv.nl; frame-ancestors 'self'; base-uri 'none'; form-action 'self'");
    reply.header('X-Content-Type-Options', 'nosniff');
    // Bingkai terkunci (tampilan buatan pengguna) dianggap beda asal, jadi font perlu izin ini.
    if (req.url.startsWith('/fonts/')) reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Referrer-Policy', 'no-referrer'); // alamat overlay rahasia tidak boleh bocor lewat referrer
  });

  // CSRF: perubahan data hanya boleh datang dari halaman kita sendiri.
  app.addHook('onRequest', async (req) => {
    if (req.routeOptions.url === '/discord/interactions') return; // dari server Discord, diperiksa lewat tanda tangan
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

  authRoutes(app, { db, config, fetch, userOf, fail });
  if (config.discordPublicKey) await app.register(botRoutes, { db, config, box });
  for (const page of ['otomatis', 'manual', 'saran', 'chat', 'tampilan', 'obs', 'akun']) {
    app.get(`/${page}`, (req, reply) => reply.sendFile('index.html'));
  }
  siteRoutes(app, { config });

  async function userOf(req) {
    const sid = req.cookies.sid;
    if (!sid) throw fail(401, 'Silakan masuk dulu.');
    const [user] = await db.query(
      `SELECT u.id, u.name FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP(3)`, [sha256(sid)]);
    if (!user) throw fail(401, 'Sesi habis. Silakan masuk lagi.');
    return user;
  }

  async function ownOverlay(req) {
    const user = await userOf(req);
    const [row] = UUID.test(req.params.id)
      ? await db.query('SELECT * FROM overlays WHERE id = ? AND user_id = ?', [req.params.id, user.id])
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
    // Baris pengguna dikunci supaya klik ganda tidak melewati batas.
    return db.tx(async (query) => {
      await query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
      const [{ n }] = await query('SELECT count(*) AS n FROM overlays WHERE user_id = ? FOR UPDATE', [userId]);
      if (n >= MAX_OVERLAYS && !premium(userId)) throw fail(400, `Maksimal ${MAX_OVERLAYS} overlay.`);
      const id = randomUUID();
      await query('INSERT INTO overlays (id, user_id, token_hash, token_enc, data, updated_at) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(3))',
        [id, userId, sha256(token), box.seal(token), JSON.stringify(EMPTY)]);
      return (await query('SELECT * FROM overlays WHERE id = ?', [id]))[0];
    });
  }

  const providers = createProviders({
    keys: config.keys, mlOff: config.mlOff, mlDirect: config.mlDirect, fetch, userAgent: `OverlayGame/1.0 (+${config.contact || config.baseUrl})`,
  });
  const publish = (id, data) => { for (const res of listeners.get(id) || []) send(res, data); };
  const byId = async (id) => (await db.query('SELECT * FROM overlays WHERE id = ?', [id]))[0];
  // Digabung di dalam database, supaya edit manual dan penyegaran otomatis tidak saling menimpa.
  async function merge(id, changes) {
    await db.query('UPDATE overlays SET data = JSON_MERGE_PATCH(data, ?), updated_at = UTC_TIMESTAMP(3) WHERE id = ?',
      [JSON.stringify(changes), id]);
    const row = await byId(id);
    publish(id, onScreen(row));
    return { ...EMPTY, ...row?.data };
  }
  const card = (provider, result) => applyCard({ game: provider.label, ...(provider.credit && { credit: provider.credit }), ...result });
  const applyCard = (result) => Object.fromEntries(AUTO.filter((k) => k in result).map((k) => [k, String(result[k] ?? '').slice(0, k === 'rankIcon' ? 500 : 80)]));

  // Tanpa data menang/kalah dari sumber: bintang (level) naik = menang, turun = kalah. Satu perubahan dihitung satu match.
  // shortcut: kalah yang ditahan Star Protection dan match saat overlay tertutup tidak terhitung; pakai riwayat match kalau tersedia lagi.
  function countStars(result, before, data) {
    if (result.level === undefined || result.wins !== undefined) return {};
    const lastAt = String(Math.floor(Date.now() / 1000)); // overlay menampilkan MENANG/KALAH saat angka ini naik
    if (before === undefined) return { wins: data.wins || '0', losses: data.losses || '0', lastAt };
    if (result.level === before) return {};
    const won = result.level > before;
    const key = won ? 'wins' : 'losses';
    const trail = (data.trail || '0').split(',');
    return {
      [key]: String((+data[key] || 0) + 1), form: ((data.form || '') + (won ? 'M' : 'K')).slice(-5), lastAt,
      // Rekap sesi live: dipakai overlay untuk grafik bintang dan lencana beruntun.
      sessWin: String((+data.sessWin || 0) + (won ? 1 : 0)), sessLose: String((+data.sessLose || 0) + (won ? 0 : 1)),
      streak: String(won ? (+data.streak || 0) + 1 : 0),
      trail: [...trail, +trail.at(-1) + starDelta(before, result.level)].slice(-16).join(','),
    };
  }

  const refreshing = new Set();
  async function refresh(row) {
    const { source } = row;
    const provider = providers[source.type];
    if (!provider?.enabled || refreshing.has(row.id)) return row;
    refreshing.add(row.id);
    try {
      let changes = {}, error = '', level;
      try {
        const result = await provider.load(JSON.parse(box.open(source.params)));
        level = result.level;
        // Data dibaca ulang supaya angka yang baru diketik pengguna tidak tertimpa.
        changes = { ...card(provider, result), ...countStars(result, source.level, (await byId(row.id))?.data || {}) };
      }
      catch (e) {
        error = e.expose ? e.message : 'Gagal mengambil data.';
        if (!e.expose) app.log.error(`Penyegaran ${source.type} gagal: ${e.message}`);
      }
      // Syarat id: kalau akun sudah diputus atau diganti selagi menunggu, hasil lama dibuang.
      const { affectedRows } = await db.query(
        `UPDATE overlays SET data = JSON_MERGE_PATCH(data, ?), source = JSON_MERGE_PATCH(source, ?), updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND JSON_UNQUOTE(JSON_EXTRACT(source, '$.id')) = ?`,
        [JSON.stringify(changes), JSON.stringify({ checkedAt: Date.now(), error, ...(level !== undefined && { level }) }), row.id, source.id]);
      const next = affectedRows ? await byId(row.id) : undefined;
      if (next) publish(row.id, onScreen(next));
      return next || row;
    } finally {
      refreshing.delete(row.id);
    }
  }
  // Hanya overlay yang sedang dibuka yang disegarkan, supaya jatah request tidak terbuang.
  // Satu antrean per sumber: sumber yang lambat tidak menahan sumber lain.
  // shortcut: dalam satu proses; pindah ke worker + antrean kalau penyegaran mulai tertinggal.
  const busy = new Set();
  async function refreshDue(now = Date.now()) {
    try {
      const due = new Map();
      for (const id of [...listeners.keys()]) {
        const [row] = await db.query('SELECT * FROM overlays WHERE id = ? AND source IS NOT NULL', [id]);
        if (!row) continue;
        const { type, checkedAt } = row.source;
        if (!providers[type] || now - checkedAt < REFRESH_MS) continue;
        const queue = `${type}:${row.source.lane || ''}`; // key milik sendiri = antrean sendiri
        due.set(queue, [...(due.get(queue) || []), row]);
      }
      await Promise.all([...due].map(async ([queue, rows]) => {
        if (busy.has(queue)) return;
        busy.add(queue);
        try {
          // Yang paling lama belum dicek didahulukan.
          for (const row of rows.sort((x, y) => x.source.checkedAt - y.source.checkedAt)) await refresh(row);
        } finally {
          busy.delete(queue);
        }
      }));
    } catch (e) {
      app.log.error(e);
    }
  }
  app.decorate('refreshDue', refreshDue);
  const timer = setInterval(refreshDue, 2000);
  timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));

  const seen = (id, now = Date.now()) =>
    db.query('INSERT INTO overlay_seen (overlay_id, seen_at) VALUES (?, ?) ON DUPLICATE KEY UPDATE seen_at = VALUES(seen_at)', [id, now]);
  async function dropIdle(now = Date.now()) {
    try {
      for (const id of [...listeners.keys()]) await seen(id, now); // yang sedang terbuka tidak dianggap menganggur
      // Overlay yang belum punya catatan (data lama) mulai dihitung sekarang.
      await db.query('INSERT IGNORE INTO overlay_seen (overlay_id, seen_at) SELECT id, ? FROM overlays WHERE source IS NOT NULL', [now]);
      await db.query('UPDATE overlays JOIN overlay_seen ON overlay_id = id SET source = NULL WHERE seen_at < ?', [now - IDLE_MS]);
    } catch (e) {
      app.log.error(e);
    }
  }
  app.decorate('dropIdle', dropIdle);
  const sweep = setInterval(dropIdle, 3600000);
  sweep.unref();
  app.addHook('onClose', async () => clearInterval(sweep));
  dropIdle(); // server yang sering dijalankan ulang tetap membersihkan

  const codes = new Map(); // batas kirim kode: 3 per jam per pengguna dan per akun game, jeda 1 menit per akun game
  function allowCode(user, account) {
    const now = Date.now(), who = [user, account];
    const recent = who.map((k) => (codes.get(k) || []).filter((t) => now - t < 3600000));
    if (recent.some((list) => list.length >= 3)) throw fail(429, 'Kode sudah dikirim 3 kali dalam satu jam. Coba lagi nanti.');
    const wait = Math.ceil(((recent[1].at(-1) || 0) + 60000 - now) / 1000);
    if (wait > 0) throw fail(429, `Tunggu ${wait} detik sebelum mengirim kode lagi ke ID dan Server ini.`);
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
      .map(([id, p]) => ({ id, label: p.label, fields: p.fields, needsCode: !!p.needsCode, locks: p.locks }));
  });

  app.post('/api/v1/overlays/:id/ml/code', strict, async (req) => {
    const row = await ownOverlay(req);
    const ml = usable('ml');
    const { roleId, zoneId } = req.body || {};
    allowCode(`u:${row.user_id}`, `a:${Number(roleId)}:${Number(zoneId)}`);
    await ml.sendCode({ roleId, zoneId });
    return { ok: true };
  });

  app.post('/api/v1/overlays/:id/ml/check', strict, async (req) => {
    await ownOverlay(req);
    return usable('ml').check(req.body || {});
  });

  app.put('/api/v1/overlays/:id/source', strict, async (req) => {
    const row = await ownOverlay(req);
    const { type, ...input } = req.body || {};
    const provider = usable(type);
    const params = await provider.connect(input);
    const result = await provider.load(params); // gagal di sini = tidak ada yang tersimpan
    const changes = { ...card(provider, result), ...countStars(result, undefined, {}) };
    const blank = Object.fromEntries(AUTO.map((k) => [k, '']));
    const source = { id: randomToken(), type, params: box.seal(JSON.stringify(params)), checkedAt: Date.now(), error: '', lane: provider.lane?.(params) || '', level: result.level };
    await db.query('UPDATE overlays SET source = ?, data = JSON_MERGE_PATCH(data, ?), updated_at = UTC_TIMESTAMP(3) WHERE id = ?',
      [JSON.stringify(source), JSON.stringify({ ...blank, nameAs: '', hidden: '', ...changes }), row.id]);
    await seen(row.id);
    const next = await byId(row.id);
    publish(row.id, onScreen(next));
    return view(next);
  });

  app.delete('/api/v1/overlays/:id/source', async (req) => {
    const row = await ownOverlay(req);
    await db.query('UPDATE overlays SET source = NULL WHERE id = ?', [row.id]);
    return view(await byId(row.id));
  });

  app.post('/api/v1/overlays/:id/refresh', strict, async (req) => {
    const row = await ownOverlay(req);
    if (!row.source) throw fail(400, 'Belum ada akun game yang dihubungkan.');
    if (Date.now() - row.source.checkedAt < 10000) throw fail(429, 'Baru saja disegarkan. Tunggu 10 detik.');
    return view(await refresh(row));
  });

  const drop = (id) => { pings.delete(id); for (const res of listeners.get(id) || []) res.end(); listeners.delete(id); chat.drop(id); };
  const send = (res, data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  app.get('/health', async () => { await db.query('SELECT 1'); return { ok: true }; });

  const eulerKey = async (userId) => {
    const [row] = await db.query('SELECT key_enc FROM euler_keys WHERE user_id = ?', [userId]);
    return row ? box.open(row.key_enc) : '';
  };
  const chatAuth = async (userId) => (premium(userId) ? { premium: true } : { premium: false, eulerKey: await eulerKey(userId) });

  app.get('/api/v1/me', async (req) => {
    const { id, name } = await userOf(req);
    const [mail] = await db.query('SELECT email FROM emails WHERE user_id = ?', [id]);
    return { id, name, premium: premium(id), eulerKey: !!(await eulerKey(id)), email: mail?.email || '', needsEmail: !!config.mail && !mail };
  });

  // Key tidak pernah dikirim balik ke browser; isian kosong = hapus.
  app.put('/api/v1/me/euler-key', strict, async (req) => {
    const user = await userOf(req);
    const key = String(req.body?.key ?? '').trim();
    if (key && !/^[!-~]{10,300}$/.test(key)) throw fail(400, 'API key tidak dikenali. Salin utuh dari dasbor Euler Stream.');
    if (key) await db.query('REPLACE INTO euler_keys (user_id, key_enc) VALUES (?, ?)', [user.id, box.seal(key)]);
    else await db.query('DELETE FROM euler_keys WHERE user_id = ?', [user.id]);
    const auth = await chatAuth(user.id);
    const rows = await db.query('SELECT id FROM overlays WHERE user_id = ?', [user.id]);
    rows.forEach((r) => chat.update(r.id, undefined, auth));
    return { eulerKey: !!key };
  });

  app.delete('/api/v1/me', async (req, reply) => {
    const user = await userOf(req);
    const rows = await db.query('SELECT id FROM overlays WHERE user_id = ?', [user.id]);
    await db.query('DELETE FROM users WHERE id = ?', [user.id]); // sesi dan overlay ikut terhapus
    rows.forEach((r) => drop(r.id));
    reply.clearCookie('sid', { path: '/' });
    return { ok: true };
  });

  app.get('/api/v1/overlays', async (req) => {
    const user = await userOf(req);
    const rows = await db.query('SELECT * FROM overlays WHERE user_id = ? ORDER BY updated_at', [user.id]);
    return (rows.length ? rows : [await createOverlay(user.id)]).map(view).sort((a, b) => a.id.localeCompare(b.id));
  });

  app.post('/api/v1/overlays', async (req) => view(await createOverlay((await userOf(req)).id)));

  app.patch('/api/v1/overlays/:id', { bodyLimit: 40_000 }, async (req) => {
    const row = await ownOverlay(req);
    const changes = applyPatch({}, req.body || {});
    if ((changes.layout || changes.custom) && !premium(row.user_id)) throw fail(403, 'Tampilan buatan sendiri khusus akun premium.');
    if (changes.theme && !FREE_THEMES.includes(changes.theme) && !premium(row.user_id)) throw fail(403, 'Tema ini khusus akun premium.');
    if (changes.custom?.mode === 'code') {
      if (req.body.custom.agreed !== true) throw fail(400, 'Setujui ketentuan layanan dulu.');
      const bad = forbidden(changes.custom.html);
      if (bad) throw fail(400, `"${bad}" tidak diizinkan di HTML.`);
    }
    // Isian yang diisi otomatis terkunci selama akun game terhubung.
    for (const k of providers[row.source?.type]?.locks || []) delete changes[k];
    if ('rank' in changes && changes.rank !== row.data.rank) changes.rankIcon = '';
    if (changes.rank === '') changes.credit = '';
    const data = await merge(row.id, changes);
    chat.update(row.id, data); // kanal chat diganti = sambung ulang
    return { data };
  });

  // Simulator animasi: hanya dikirim ke layar, tidak ada yang disimpan.
  app.post('/api/v1/overlays/:id/test', strict, async (req) => {
    const row = await ownOverlay(req);
    const kind = ['starup', 'stardown', 'rankup'].includes(req.body?.kind) ? req.body.kind : 'starup';
    const data = onScreen(row);
    const next = kind === 'rankup' && providers.ml.nextRank(data.rank);
    publish(row.id, { ...data, fx: { kind, ...(next && { rank: next.name, icon: next.icon, max: next.starsMax }) } });
    return { ok: true };
  });

  app.delete('/api/v1/overlays/:id', async (req) => {
    const row = await ownOverlay(req); // hanya milik sendiri
    await db.query('DELETE FROM overlays WHERE id = ?', [row.id]);
    drop(row.id); // overlay yang sedang terbuka di OBS langsung mati
    return { ok: true };
  });

  app.post('/api/v1/overlays/:id/rotate', async (req) => {
    const row = await ownOverlay(req);
    const token = randomToken();
    await db.query('UPDATE overlays SET token_hash = ?, token_enc = ? WHERE id = ?', [sha256(token), box.seal(token), row.id]);
    drop(row.id); // alamat lama langsung mati
    return view(await byId(row.id));
  });

  // Nomor versi berganti tiap server dijalankan ulang, jadi CSS/JS lama tidak dipakai lagi.
  const version = Date.now();
  const page = (name) => require('fs').readFileSync(path.join(__dirname, '..', 'public', name), 'utf8').replace(/\.(css|js)(\?v=[^"]*)?"/g, `.$1?v=${version}"`);
  const overlayHtml = page('overlay.html'), chatHtml = page('chat.html');
  app.get('/o/:token', async (req, reply) => reply.header('Cache-Control', 'no-store').type('text/html').send(overlayHtml));

  // Status server, plus waktu respon overlay yang sedang terbuka (mis. di OBS).
  app.get('/api/v1/overlays/:id/status', async (req) => {
    const start = Date.now();
    const row = await ownOverlay(req);
    const db_ms = Date.now() - start;
    const server = lag > 200 || db_ms > 500 ? 'sibuk' : lag > 70 || db_ms > 150 ? 'padat' : 'baik';
    const seen = pings.get(row.id);
    return { server, overlay: seen && Date.now() - seen.at < 40000 ? { ms: seen.ms } : null };
  });

  app.post('/o/:token/ping', async (req) => {
    const [row] = await db.query('SELECT id FROM overlays WHERE token_hash = ?', [sha256(req.params.token)]);
    if (!row) throw fail(404, 'Alamat overlay tidak berlaku.');
    const ms = req.body?.ms;
    pings.set(row.id, { ms: Number.isFinite(ms) ? Math.min(60000, Math.max(0, Math.round(ms))) : null, at: Date.now() });
    return { ok: true };
  });

  app.get('/o/:token/events', async (req, reply) => {
    const [row] = await db.query('SELECT id, user_id, data FROM overlays WHERE token_hash = ?', [sha256(req.params.token)]);
    if (!row) throw fail(404, 'Alamat overlay tidak berlaku.');
    const set = listeners.get(row.id) || new Set();
    if (set.size >= MAX_VIEWERS) throw fail(429, 'Overlay ini dibuka di terlalu banyak tempat.');
    if (reply.raw.destroyed) return reply; // penonton sudah pergi saat database dibaca
    listeners.set(row.id, set.add(reply.raw));
    seen(row.id).catch((e) => app.log.error(e));

    reply.hijack();
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    reply.raw.write('retry: 3000\n\n');
    send(reply.raw, onScreen(row));
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 25000);
    reply.raw.on('close', () => {
      clearInterval(ping);
      set.delete(reply.raw);
      if (!set.size && listeners.get(row.id) === set) listeners.delete(row.id);
    });
  });

  app.get('/o/:token/chat', async (req, reply) => reply.header('Cache-Control', 'no-store').type('text/html').send(chatHtml));

  app.get('/o/:token/chat/events', async (req, reply) => {
    const [row] = await db.query('SELECT id, user_id, data FROM overlays WHERE token_hash = ?', [sha256(req.params.token)]);
    if (!row) throw fail(404, 'Alamat overlay tidak berlaku.');
    const auth = await chatAuth(row.user_id);
    if (chat.size(row.id) >= MAX_VIEWERS) throw fail(429, 'Chat ini dibuka di terlalu banyak tempat.');
    if (reply.raw.destroyed) return reply;
    reply.hijack();
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    reply.raw.write('retry: 3000\n\n');
    chat.join(row.id, row.data, reply.raw, auth);
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 25000);
    reply.raw.on('close', () => { clearInterval(ping); chat.leave(row.id, reply.raw); });
  });

  app.post('/api/v1/overlays/:id/chat/test', strict, async (req) => {
    chat.sample((await ownOverlay(req)).id);
    return { ok: true };
  });

  app.addHook('preClose', async () => { [...listeners.keys()].forEach(drop); chat.close(); });
  return app;
}

module.exports = { buildApp };
