// Bot Discord lewat Interactions (HTTP): tanpa library, tanpa koneksi gateway, tanpa bot token.
const crypto = require('crypto');

const API = 'https://discord.com/api/v10';
const COMMANDS = [
  { name: 'rank', description: 'Tampilkan kartu rank Anda' },
  { name: 'overlay', description: 'Kirim alamat overlay OBS Anda (hanya terlihat oleh Anda)' },
];
const PRIVATE = 64; // pesan hanya terlihat oleh pemanggil
const STATS = [['stars', 'Bintang'], ['wins', 'Menang'], ['losses', 'Kalah'], ['heroPower', 'Hero power'], ['topGlobal', 'Global']];
// Isian pengguna tidak boleh jadi tautan atau format Discord.
const plain = (v) => String(v).replace(/[\\`*_~|<>[\]()#:-]/g, '\\$&');

// Discord hanya memberi kunci Ed25519 mentah; Node butuh bentuk SPKI.
function verifier(hex) {
  const key = crypto.createPublicKey({ key: Buffer.from('302a300506032b6570032100' + hex, 'hex'), format: 'der', type: 'spki' });
  return (signature, message) => crypto.verify(null, Buffer.from(message), key, Buffer.from(signature, 'hex'));
}

const embed = (data) => ({
  title: plain((!data.hideName && (data.nameAs || data.name)) || 'Pemain').slice(0, 250),
  description: [data.game, data.rank].filter(Boolean).map(plain).join(' · ') + (data.info ? `\n${plain(data.info)}` : ''),
  color: 0xf5b301,
  fields: STATS.filter(([k]) => data[k] !== '' && data[k] != null).map(([k, name]) => ({ name, value: plain(data[k]), inline: true })),
});

async function botRoutes(app, { db, config, box }) {
  const verify = verifier(config.discordPublicKey);
  // Tanda tangan dihitung dari isi mentah, jadi di rute ini JSON tidak diurai otomatis.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => done(null, body));

  async function answer(command, discordId) {
    const rows = await db.query(
      `SELECT o.token_enc, o.data FROM overlays o JOIN users u ON u.id = o.user_id
       WHERE u.provider = 'discord' AND u.provider_id = ? ORDER BY o.updated_at DESC`, [discordId]);
    if (!rows.length) return { flags: PRIVATE, content: `Belum ada data. Masuk dengan Discord di ${config.baseUrl}, lalu isi atau hubungkan game Anda.` };
    if (command === 'overlay') {
      const urls = rows.map((r, i) => `${i + 1}. ${plain(r.data.nameAs || r.data.name || 'Overlay')}: ||${config.baseUrl}/o/${box.open(r.token_enc)}||`);
      return { flags: PRIVATE, content: `Alamat rahasia, jangan tampilkan saat live.\n${urls.join('\n')}` };
    }
    const cards = rows.filter((r) => r.data.name || r.data.rank).map((r) => embed(r.data));
    return cards.length ? { embeds: cards } : { flags: PRIVATE, content: `Overlay Anda masih kosong. Isi di ${config.baseUrl}.` };
  }

  // Semua permintaan datang dari segelintir IP Discord, jadi batas per IP dimatikan; tanda tangan yang menjaga.
  app.post('/discord/interactions', { bodyLimit: 100_000, config: { rateLimit: false } }, async (req, reply) => {
    const signature = req.headers['x-signature-ed25519'];
    const timestamp = req.headers['x-signature-timestamp'];
    if (!signature || !timestamp || !verify(signature, timestamp + req.body)) return reply.code(401).send('tanda tangan tidak valid');
    const { type, data, member, user } = JSON.parse(req.body);
    if (type === 1) return { type: 1 }; // PING saat alamat disimpan di Developer Portal
    if (type !== 2 || !COMMANDS.some((c) => c.name === data?.name)) return reply.code(400).send('tidak dikenal');
    return { type: 4, data: await answer(data.name, (member?.user || user).id) };
  });
}

// Daftarkan perintah /rank dan /overlay. Aman diulang: isinya ditimpa dengan daftar yang sama.
async function registerCommands({ id, secret }, fetch = globalThis.fetch) {
  const tokenRes = await fetch(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials&scope=applications.commands.update',
    signal: AbortSignal.timeout(10000),
  });
  const { access_token: token } = await tokenRes.json();
  if (!token) throw new Error(`token ditolak (${tokenRes.status})`);
  const res = await fetch(`${API}/applications/${id}/commands`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(COMMANDS),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Discord menjawab ${res.status}`);
}

module.exports = { botRoutes, registerCommands };
