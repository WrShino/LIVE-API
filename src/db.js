// PostgreSQL kalau DATABASE_URL diisi; kalau tidak, PGlite (Postgres di dalam proses) untuk coba lokal.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  provider_id text NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_id)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS overlays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  token_enc text NOT NULL,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE overlays ADD COLUMN IF NOT EXISTS source jsonb;
CREATE INDEX IF NOT EXISTS overlays_user ON overlays (user_id);
`;

async function openDb({ databaseUrl, dataDir }) {
  if (databaseUrl) {
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: databaseUrl });
    pool.on('error', (e) => console.error('Koneksi database putus:', e.message));
    await pool.query(SCHEMA);
    return { query: async (sql, params) => (await pool.query(sql, params)).rows, close: () => pool.end() };
  }
  if (dataDir) require('fs').mkdirSync(dataDir, { recursive: true });
  const { PGlite } = require('@electric-sql/pglite');
  const lite = new PGlite(dataDir); // dataDir kosong = di memori (dipakai tes)
  await lite.exec(SCHEMA);
  return { query: async (sql, params) => (await lite.query(sql, params)).rows, close: () => lite.close() };
}

module.exports = { openDb };
