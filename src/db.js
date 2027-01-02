// MySQL 8 atau MariaDB. ID dibuat di aplikasi karena MySQL tidak punya RETURNING.
const mysql = require('mysql2/promise');

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id char(36) PRIMARY KEY,
    provider varchar(20) NOT NULL,
    provider_id varchar(191) NOT NULL,
    name varchar(100) NOT NULL,
    created_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE (provider, provider_id)
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash char(64) PRIMARY KEY,
    user_id char(36) NOT NULL,
    expires_at datetime(3) NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS overlays (
    id char(36) PRIMARY KEY,
    user_id char(36) NOT NULL,
    token_hash char(64) NOT NULL UNIQUE,
    token_enc text NOT NULL,
    data json NOT NULL,
    source json,
    updated_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  )`,
  // Kapan overlay terakhir ditampilkan (ms). Tabel terpisah supaya database lama tidak perlu diubah.
  `CREATE TABLE IF NOT EXISTS overlay_seen (
    overlay_id char(36) PRIMARY KEY,
    seen_at bigint NOT NULL,
    FOREIGN KEY (overlay_id) REFERENCES overlays (id) ON DELETE CASCADE
  )`,
  // Email yang sudah terbukti milik akun (masuk lewat kode, atau diverifikasi di menu Akun).
  `CREATE TABLE IF NOT EXISTS emails (
    user_id char(36) PRIMARY KEY,
    email varchar(191) NOT NULL UNIQUE,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  )`,
  // API key milik pengguna, terenkripsi. Tabel terpisah supaya database lama tidak perlu diubah.
  `CREATE TABLE IF NOT EXISTS euler_keys (
    user_id char(36) PRIMARY KEY,
    key_enc text NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  )`,
];

// MariaDB mengembalikan kolom JSON sebagai teks, MySQL sebagai objek.
const parse = (rows) => {
  if (Array.isArray(rows)) {
    for (const row of rows) for (const k of ['data', 'source']) if (typeof row[k] === 'string') row[k] = JSON.parse(row[k]);
  }
  return rows;
};
const runner = (conn) => async (sql, params) => parse((await conn.query(sql, params))[0]);

async function openDb({ databaseUrl }) {
  const pool = mysql.createPool({ uri: databaseUrl, charset: 'utf8mb4' });
  for (const sql of SCHEMA) await pool.query(sql);
  return {
    query: runner(pool),
    async tx(work) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const result = await work(runner(conn));
        await conn.commit();
        return result;
      } catch (e) {
        await conn.rollback();
        throw e;
      } finally {
        conn.release();
      }
    },
    close: () => pool.end(),
  };
}

module.exports = { openDb };
