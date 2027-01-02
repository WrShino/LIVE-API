const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Token pemain lewat alamat ini, jadi wajib HTTPS.
function httpsOnly(env, name) {
  if (env[name] && !env[name].startsWith('https://')) throw new Error(`${name} harus diawali https://`);
  return env[name];
}

function loadConfig(env = process.env) {
  const port = +env.PORT || 3000;
  const baseUrl = (env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, '');
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(baseUrl);
  const dataDir = env.DATA_DIR || path.join(__dirname, '..', 'data');
  let secret = env.APP_SECRET;
  if (!env.DATABASE_URL?.startsWith('mysql://')) throw new Error('Isi DATABASE_URL, contoh: mysql://overlay:sandi@localhost:3306/overlay');
  if (!local && (!secret || secret.length < 32)) {
    throw new Error('Server publik wajib mengisi APP_SECRET (minimal 32 karakter).');
  }
  if (!secret) {
    // Coba lokal: buat sekali lalu simpan, supaya alamat overlay tetap sama setelah restart.
    const file = path.join(dataDir, 'secret');
    fs.mkdirSync(dataDir, { recursive: true });
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    secret = fs.readFileSync(file, 'utf8');
  }
  return {
    port, baseUrl, secret, local,
    host: env.HOST || (local ? '127.0.0.1' : '0.0.0.0'),
    databaseUrl: env.DATABASE_URL,
    trustProxy: env.TRUST_PROXY ? +env.TRUST_PROXY : false,
    devLogin: local && env.DEV_LOGIN === '1',
    contact: env.CONTACT,
    premiumIds: (env.PREMIUM_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean),
    mail: env.RESEND_API_KEY && env.MAIL_FROM ? { key: env.RESEND_API_KEY, from: env.MAIL_FROM } : null,
    discordPublicKey: env.DISCORD_PUBLIC_KEY,
    mlOff: env.ML_OFF === '1',
    mlDirect: {
      sendVc: httpsOnly(env, 'ML_SENDVC_URL'), login: httpsOnly(env, 'ML_LOGIN_URL'),
      info: httpsOnly(env, 'ML_INFO_URL'), stats: httpsOnly(env, 'ML_STATS_URL'), matches: httpsOnly(env, 'ML_MATCHES_URL'),
      heroes: httpsOnly(env, 'ML_HEROES_URL'), nick: httpsOnly(env, 'ML_NICK_URL'),
      actId: env.ML_ACTID, appId: env.ML_APPID,
    },
    keys: { pubg: env.PUBG_API_KEY, faceit: env.FACEIT_API_KEY, clashroyale: env.CLASHROYALE_API_KEY, brawlstars: env.BRAWLSTARS_API_KEY,
      clashofclans: env.CLASHOFCLANS_API_KEY, valorant: env.VALORANT_API_KEY, lol: env.RIOT_LOL_API_KEY, tft: env.RIOT_TFT_API_KEY, apex: env.APEX_API_KEY, brawlhalla: env.BRAWLHALLA_API_KEY },
    oauth: {
      google: { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET },
      discord: { id: env.DISCORD_CLIENT_ID, secret: env.DISCORD_CLIENT_SECRET },
    },
  };
}

module.exports = { loadConfig };
