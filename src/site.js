// Halaman publik (EJS). Dirender sekali saat server mulai, jadi tidak ada biaya per permintaan.
const fs = require('fs');
const path = require('path');
const ejs = require('ejs');

const PAGES = {
  '/': ['home', 'Overlay rank dan live chat untuk streamer', 'Tampilkan rank game, rekap sesi, dan live chat di siaran Anda lewat sumber Browser OBS.'],
  '/produk': ['produk', 'Produk', 'Kartu rank, rekap sesi, live chat, tema, dan bot Discord dari Overlay Game.'],
  '/paket': ['paket', 'Paket', 'Perbandingan fitur gratis dan premium Overlay Game.'],
  '/bantuan': ['bantuan', 'Bantuan', 'Cara memasang overlay di OBS dan jawaban pertanyaan umum.'],
  '/ketentuan': ['ketentuan', 'Ketentuan layanan', 'Ketentuan layanan Overlay Game.'],
  '/privasi': ['privasi', 'Kebijakan privasi', 'Data yang disimpan Overlay Game dan pilihan Anda.'],
};

// Tampil di beranda; tambah di paling atas setiap ada fitur baru.
const UPDATES = [
  ['2027-01-02', '2 Januari 2027', '200 tema untuk premium', 'Akun gratis memakai tema Gelap dan Putih. Akun premium mendapat 200 tema dan warna sendiri.'],
  ['2027-01-01', '1 Januari 2027', 'Tiga bentuk kartu baru', 'Jejak push, Papan skor, dan Misi target bisa dipilih di menu Tampilan.'],
  ['2026-12-31', '31 Desember 2026', 'Tampilan buatan sendiri', 'Akun premium bisa menyusun isi overlay dari template, atau menulis HTML dan CSS sendiri.'],
];

module.exports = function siteRoutes(app, { config }) {
  const views = path.join(__dirname, 'views');
  const render = (name, locals) => {
    const filename = path.join(views, `${name}.ejs`);
    return ejs.render(fs.readFileSync(filename, 'utf8'), {
      updates: UPDATES, current: '', title: '', description: '', member: false, gagal: false,
      contact: config.contact || 'Pengelola belum mengisi kontak.',
      providers: ['google', 'discord'].filter((p) => config.oauth[p]?.id),
      dev: config.devLogin, mail: !!config.mail,
      ...locals,
    }, { filename });
  };
  // Dua salinan per halaman: tombol di kepala berbeda untuk yang punya cookie masuk.
  const both = (name, locals) => [render(name, locals), render(name, { ...locals, member: true })];
  const send = (req, reply, copies) => reply.header('Cache-Control', 'private, no-cache').header('Vary', 'Cookie')
    .type('text/html; charset=utf-8').send(copies[req.cookies.sid ? 1 : 0]);

  for (const [url, [name, title, description]] of Object.entries(PAGES)) {
    const copies = both(name, { current: url, title, description });
    app.get(url, (req, reply) => send(req, reply, copies));
  }
  const login = { current: '/masuk', title: 'Masuk', description: 'Masuk ke dasbor Overlay Game.' };
  const masuk = both('masuk', login), gagal = both('masuk', { ...login, gagal: true });
  app.get('/masuk', (req, reply) => send(req, reply, req.query.gagal ? gagal : masuk));

  const missing = both('404', { title: 'Halaman tidak ditemukan' });
  app.setNotFoundHandler((req, reply) => {
    reply.code(404);
    if (req.method === 'GET' && !req.url.startsWith('/api/') && req.headers.accept?.includes('text/html')) return send(req, reply, missing);
    return reply.send({ error: { code: '404', message: 'Tidak ditemukan.' } });
  });
};
