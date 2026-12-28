const { loadConfig } = require('./src/config');
const { openDb } = require('./src/db');
const { buildApp } = require('./src/app');
const { registerCommands } = require('./src/discord');

(async () => {
  const config = loadConfig();
  const db = await openDb(config);
  const app = await buildApp({ db, config, logger: { level: 'warn' } });
  await app.listen({ port: config.port, host: config.host });
  console.log(`Aplikasi jalan di ${config.baseUrl}`);
  if (config.discordPublicKey && config.oauth.discord.id) {
    registerCommands(config.oauth.discord).catch((e) => console.error(`Perintah bot Discord gagal didaftarkan: ${e.message}`));
  }
  if (process.env.OPEN && process.platform === 'win32') require('child_process').exec(`start "" ${config.baseUrl}`);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, async () => { await app.close(); await db.close(); process.exit(0); });
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
