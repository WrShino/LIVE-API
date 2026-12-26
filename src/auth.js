const { randomUUID } = require('crypto');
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

module.exports = function authRoutes(app, { db, config, fetch }) {
  const secure = config.baseUrl.startsWith('https://');
  const cookie = (maxAge) => ({ path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge });
  const redirectUri = (p) => `${config.baseUrl}/auth/${p}/callback`;
  const limit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  async function startSession(reply, provider, { id, name }) {
    const providerId = String(id), shown = String(name || 'Pemain').slice(0, 80);
    await db.query('INSERT INTO users (id, provider, provider_id, name) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE name = ?',
      [randomUUID(), provider, providerId, shown, shown]);
    const [user] = await db.query('SELECT id FROM users WHERE provider = ? AND provider_id = ?', [provider, providerId]);
    const token = randomToken();
    await db.query('DELETE FROM sessions WHERE expires_at < UTC_TIMESTAMP(3)');
    await db.query(`INSERT INTO sessions VALUES (?, ?, UTC_TIMESTAMP(3) + INTERVAL ${SESSION_DAYS} DAY)`, [sha256(token), user.id]);
    reply.setCookie('sid', token, cookie(SESSION_DAYS * 86400));
    return reply.redirect('/');
  }

  app.get('/api/v1/login-options', async () => ({
    providers: Object.keys(PROVIDERS).filter((p) => config.oauth[p]?.id),
    dev: config.devLogin,
  }));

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
    if (!p || !keys?.id || !code || !state || state !== req.cookies.oauth_state) return reply.redirect('/?gagal=1');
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
      return reply.redirect('/?gagal=1');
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
