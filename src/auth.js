const { randomUUID, randomInt } = require('crypto');
const { randomToken, sha256 } = require('./security');

const PROVIDERS = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    me: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid profile',
    profile: (u) => ({ id: u.sub, name: u.name }),
  },
  discord: {
    authorize: 'https://discord.com/oauth2/authorize',
    token: 'https://discord.com/api/oauth2/token',
    me: 'https://discord.com/api/users/@me',
    scope: 'identify',
    profile: (u) => ({ id: u.id, name: u.global_name || u.username }),
  },
};
const SESSION_DAYS = 30;

module.exports = function authRoutes(app, { db, config, fetch, userOf, fail }) {
  const secure = config.baseUrl.startsWith('https://');
  const cookie = (maxAge) => ({ path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge });
  const redirectUri = (p) => `${config.baseUrl}/auth/${p}/callback`;
  const limit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  async function startSession(reply, provider, { id, name }) {
    const providerId = String(id), shown = String(name || 'Pemain').slice(0, 80);
    await db.query('INSERT INTO users (id, provider, provider_id, name) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE name = ?',
      [randomUUID(), provider, providerId, shown, shown]);
    const [user] = await db.query('SELECT id FROM users WHERE provider = ? AND provider_id = ?', [provider, providerId]);
    await createSession(reply, user.id);
    return reply.redirect('/otomatis');
  }
  async function createSession(reply, userId) {
    const token = randomToken();
    await db.query('DELETE FROM sessions WHERE expires_at < UTC_TIMESTAMP(3)');
    await db.query(`INSERT INTO sessions VALUES (?, ?, UTC_TIMESTAMP(3) + INTERVAL ${SESSION_DAYS} DAY)`, [sha256(token), userId]);
    reply.setCookie('sid', token, cookie(SESSION_DAYS * 86400));
  }

  // ---------- Email: kode 6 digit, tanpa kata sandi ----------
  // shortcut: kode dan batas kirim disimpan di memori satu proses; pindah ke database kalau server ditambah.
  const codes = new Map(); // "tujuan:email" -> { hash, until, tries }
  const sent = new Map(); // email -> waktu kirim dalam satu jam terakhir
  let total = []; // semua kiriman, supaya kuota email tidak bisa dikuras
  const address = (v) => {
    const email = String(v ?? '').trim().toLowerCase();
    if (email.length > 191 || !/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(email)) throw fail(400, 'Alamat email tidak valid.');
    if (!config.mail) throw fail(404, 'Login email belum diatur.');
    return email;
  };
  // Teks + HTML yang menyebut asal permintaan: email yang isinya cuma kode lebih mudah dicurigai filter spam.
  function codeMail(code) {
    const intro = `Halo, ada permintaan kode verifikasi untuk alamat email ini di Overlay Game (${config.baseUrl}).`;
    const note = 'Berlaku 10 menit. Jangan berikan kepada siapa pun. Abaikan email ini kalau Anda tidak memintanya.';
    return { text: `${intro}\n\nKode Anda: ${code}\n\n${note}`,
      html: `<!doctype html><html lang="id"><body><p>${intro}</p><p>Kode Anda:</p><p style="font-size:28px"><b>${code}</b></p><p>${note}</p></body></html>` };
  }
  async function sendCode(email, purpose) {
    const now = Date.now(), recent = (list) => list.filter((t) => now - t < 3600000);
    const mine = recent(sent.get(email) || []);
    total = recent(total);
    if (mine.length >= 5 || total.length >= 200) throw fail(429, 'Terlalu banyak kode dikirim. Coba lagi nanti.');
    if (now - (mine.at(-1) || 0) < 60000) throw fail(429, 'Tunggu 1 menit sebelum meminta kode lagi.');
    if (sent.size >= 5000) sent.delete(sent.keys().next().value);
    sent.set(email, [...mine, now]);
    total.push(now);
    const code = String(randomInt(1000000)).padStart(6, '0');
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.mail.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: config.mail.from, to: [email], subject: 'Kode verifikasi Overlay Game', ...codeMail(code) }),
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (!res?.ok) {
      app.log.error(`Kirim email gagal: ${res ? res.status : 'tidak tersambung'}`);
      throw fail(502, 'Email gagal dikirim. Coba lagi nanti.');
    }
    if (codes.size >= 5000) codes.delete(codes.keys().next().value);
    codes.set(`${purpose}:${email}`, { hash: sha256(code), until: now + 600000, tries: 0 });
  }
  function useCode(email, purpose, code) {
    const key = `${purpose}:${email}`, entry = codes.get(key);
    const ok = entry && entry.until > Date.now() && entry.hash === sha256(String(code ?? '').trim());
    if (ok || (entry && ++entry.tries >= 5)) codes.delete(key);
    if (!ok) throw fail(400, 'Kode salah atau kedaluwarsa.');
  }
  const ownerOf = async (email) => (await db.query('SELECT user_id FROM emails WHERE email = ?', [email]))[0]?.user_id;

  app.post('/auth-email/code', limit, async (req) => {
    await sendCode(address(req.body?.email), 'masuk');
    return { ok: true };
  });
  app.post('/auth-email', limit, async (req, reply) => {
    const email = address(req.body?.email);
    useCode(email, 'masuk', req.body.code);
    let userId = await ownerOf(email);
    if (!userId) {
      await db.query('INSERT IGNORE INTO users (id, provider, provider_id, name) VALUES (?, ?, ?, ?)',
        [randomUUID(), 'email', email, email.split('@')[0].slice(0, 80)]);
      [{ id: userId }] = await db.query('SELECT id FROM users WHERE provider = ? AND provider_id = ?', ['email', email]);
      await db.query('INSERT IGNORE INTO emails (user_id, email) VALUES (?, ?)', [userId, email]);
    }
    await createSession(reply, userId);
    return { ok: true };
  });

  // Akun Google/Discord membuktikan emailnya di sini; sesudah itu bisa masuk lewat email ke akun yang sama.
  app.post('/api/v1/me/email/code', limit, async (req) => {
    const user = await userOf(req);
    await sendCode(address(req.body?.email), user.id);
    return { ok: true };
  });
  app.post('/api/v1/me/email', limit, async (req) => {
    const user = await userOf(req);
    const email = address(req.body?.email);
    useCode(email, user.id, req.body.code);
    // Diperiksa sesudah kode benar, supaya orang lain tidak bisa menebak email yang terdaftar.
    const owner = await ownerOf(email);
    if (owner && owner !== user.id) throw fail(409, 'Email ini sudah dipakai akun lain.');
    await db.query('INSERT INTO emails (user_id, email) VALUES (?, ?) ON DUPLICATE KEY UPDATE email = VALUES(email)', [user.id, email]);
    return { email };
  });

  app.get('/auth/:provider', limit, async (req, reply) => {
    const p = PROVIDERS[req.params.provider];
    const keys = config.oauth[req.params.provider];
    if (!p || !keys?.id) return reply.code(404).send({ error: { code: 'not_found', message: 'Cara masuk ini belum diatur.' } });
    const state = randomToken();
    reply.setCookie('oauth_state', state, cookie(600));
    const q = new URLSearchParams({
      client_id: keys.id, redirect_uri: redirectUri(req.params.provider), response_type: 'code', scope: p.scope, state,
    });
    return reply.redirect(`${p.authorize}?${q}`);
  });

  app.get('/auth/:provider/callback', limit, async (req, reply) => {
    const name = req.params.provider;
    const p = PROVIDERS[name];
    const keys = config.oauth[name];
    const { code, state } = req.query;
    if (!p || !keys?.id || !code || !state || state !== req.cookies.oauth_state) return reply.redirect('/masuk?gagal=1');
    reply.clearCookie('oauth_state', { path: '/' });
    try {
      const tokenRes = await fetch(p.token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: keys.id, client_secret: keys.secret, grant_type: 'authorization_code', code, redirect_uri: redirectUri(name),
        }),
        signal: AbortSignal.timeout(10000),
      });
      const { access_token: access } = await tokenRes.json();
      if (!access) throw new Error(`token ditolak (${tokenRes.status})`);
      const meRes = await fetch(p.me, { headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(10000) });
      const profile = p.profile(await meRes.json());
      if (!profile.id) throw new Error(`profil kosong (${meRes.status})`);
      return startSession(reply, name, profile);
    } catch (e) {
      req.log.error(`Login ${name} gagal: ${e.message}`);
      return reply.redirect('/masuk?gagal=1');
    }
  });

  // Hanya untuk coba di komputer sendiri; config menolak mengaktifkannya di alamat publik.
  if (config.devLogin) {
    app.get('/auth-dev', limit, async (req, reply) => startSession(reply, 'dev', { id: 'lokal', name: 'Pengguna Lokal' }));
  }

  app.post('/auth-logout', async (req, reply) => {
    if (req.cookies.sid) await db.query('DELETE FROM sessions WHERE token_hash = ?', [sha256(req.cookies.sid)]);
    reply.clearCookie('sid', { path: '/' });
    return { ok: true };
  });
};
