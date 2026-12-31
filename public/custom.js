// Tampilan buatan sendiri (premium): template teks dengan isian %nama%, atau HTML/CSS sendiri.
// Dipakai server (menyaring), overlay, dan dasbor. Hasilnya SELALU ditaruh di <iframe sandbox>, jadi script tidak jalan.
// kode isian: [field data, nama tombol]
const FILLS = {
  nama: ['name', 'Nama'], rank: ['rank', 'Rank'], bintang: ['stars', 'Bintang'], menang: ['wins', 'Menang'], kalah: ['losses', 'Kalah'],
  game: ['game', 'Game'], bintang_maks: ['starsMax', 'Bintang maksimal'], persen: ['percent', 'Persen bintang'], match_terakhir: ['last', 'Match terakhir'],
  hari_ini: ['today', 'Hari ini'], sesi_menang: ['sessWin', 'Menang sesi ini'], sesi_kalah: ['sessLose', 'Kalah sesi ini'], beruntun: ['streak', 'Menang beruntun'],
  hero_power: ['heroPower', 'Hero power'], global: ['topGlobal', 'Peringkat global'], catatan: ['info', 'Catatan'], saran: ['counterList', 'Saran lawan'],
  ikon: ['rankIcon', 'Alamat ikon rank'],
};
const SIZES = { kecil: 15, sedang: 22, besar: 40 };
const FONTS = { barlow: ['Barlow', 'Barlow, system-ui, sans-serif'], condensed: ['Barlow Condensed', "'Barlow Condensed', sans-serif"], serif: ['Serif', 'Georgia, serif'], mono: ['Monospace', 'ui-monospace, monospace'] };
const line = (text, size = 'sedang') => ({ text, size, color: '' });
const TEMPLATES = [
  ['Lengkap', [line('%nama%'), line('%rank%', 'besar'), line('★ %bintang%'), line('Menang %menang% · Kalah %kalah%', 'kecil')]],
  ['Ringkas', [line('%rank% ★ %bintang%', 'besar'), line('%nama%', 'kecil')]],
  ['Sesi live', [line('Push rank bareng %nama%'), line('%rank% ★ %bintang%', 'besar'), line('Sesi ini: %sesi_menang% menang, %sesi_kalah% kalah', 'kecil')]],
  ['Satu baris', [line('%nama% · %rank% ★ %bintang%')]],
];

const STARTER_HTML = `<!-- Kata di antara %...% otomatis diganti data game Anda. -->
<div class="kartu">
  <div class="nama">%nama%</div>
  <div class="rank">%rank%</div>
  <div class="bintang">★ %bintang%</div>
  <div class="bar"><i></i></div>
  <div class="skor">Menang %menang% · Kalah %kalah%</div>
</div>`;
const STARTER_CSS = `/* ====== UBAH DI SINI ====== */
:root {
  --warna-latar: #232838;   /* warna kotak */
  --warna-tulisan: #ffffff; /* warna semua tulisan */
  --warna-rank: #b9a6f2;    /* warna nama rank dan bar bintang */
  --ukuran-nama: 22px;
  --ukuran-rank: 42px;
  --sudut: 14px;            /* 0px = kotak, makin besar makin bulat */
}

/* ====== Letak dan gaya (boleh dibiarkan) ====== */
.kartu { padding: 16px 20px; background: var(--warna-latar); color: var(--warna-tulisan); border-radius: var(--sudut); font: 600 17px/1.35 Barlow, sans-serif; }
.nama  { font-size: var(--ukuran-nama); }
.rank  { font: 700 var(--ukuran-rank)/1.1 'Barlow Condensed', sans-serif; color: var(--warna-rank); }
.bar   { height: 8px; margin: 8px 0; border-radius: 8px; background: #8884; overflow: hidden; }
.bar i { display: block; height: 100%; width: %persen%%; background: var(--warna-rank); }`;

function cleanCustom(custom) {
  const c = custom || {};
  const num = (v, min, max, d) => (Number.isFinite(+v) && v !== '' && v !== null ? Math.min(max, Math.max(min, Math.round(+v))) : d);
  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v) ? v : d);
  const code = c.mode === 'code';
  return {
    mode: code ? 'code' : 'simple',
    lines: (Array.isArray(c.lines) ? c.lines : TEMPLATES[0][1]).slice(0, 12).map((l) => ({
      text: String(l?.text ?? '').slice(0, 80), size: Object.hasOwn(SIZES, l?.size) ? l.size : 'sedang', color: hex(l?.color, ''),
    })),
    bg: hex(c.bg, '#232838'), fg: hex(c.fg, '#ffffff'), accent: hex(c.accent, '#b9a6f2'),
    opacity: num(c.opacity, 0, 100, 100), radius: num(c.radius, 0, 40, 14),
    font: Object.hasOwn(FONTS, c.font) ? c.font : 'barlow', align: ['left', 'center', 'right'].includes(c.align) ? c.align : 'left',
    w: num(c.w, 100, 800, 400), h: num(c.h, 40, 800, 220),
    html: code ? String(c.html ?? '').slice(0, 6000) : '', css: code ? String(c.css ?? '').slice(0, 6000) : '',
  };
}

// Bingkai terkunci sudah mematikan semua ini; ditolak juga saat disimpan supaya pengguna tahu.
const forbidden = (html) => String(html).match(/<\s*(script|iframe|frame|object|embed|form|meta|link|base)\b|[\s/"']on[a-z]+\s*=|javascript:/i)?.[0].trim();

function fillValues(s) {
  const done = (parseFloat(s.stars) / parseFloat(s.starsMax)) * 100;
  const all = { ...s, percent: Number.isFinite(done) ? String(Math.round(Math.min(100, Math.max(0, done)))) : '', counterList: (s.counters || []).join(', ') };
  return Object.fromEntries(Object.entries(FILLS).map(([code, [field]]) => [code, String(all[field] ?? '')]));
}
const escapeHtml = (t) => t.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
// Nama dari game selalu diperlakukan sebagai teks, bukan kode. Kode isian yang tidak dikenal dibiarkan.
const fill = (text, values) => text.replace(/%([a-z_]+)%/g, (all, code) => (Object.hasOwn(values, code) ? escapeHtml(values[code]) : all));

function customDoc(custom, s) {
  const c = cleanCustom(custom), values = fillValues(s);
  let { w, h } = c, css, body;
  if (c.mode === 'code') {
    // Di CSS hanya %persen% (angka) yang diganti.
    css = c.css.replaceAll('%persen%', values.persen || '0');
    body = fill(c.html, values);
  } else {
    // Baris yang semua isiannya kosong tidak ditampilkan.
    const lines = c.lines.filter((l) => {
      const used = [...l.text.matchAll(/%([a-z_]+)%/g)].filter((m) => Object.hasOwn(values, m[1]));
      return l.text && (!used.length || used.some((m) => values[m[1]]));
    });
    h = lines.reduce((sum, l) => sum + Math.ceil(SIZES[l.size] * 1.35), 28);
    css = `.kartu{box-sizing:border-box;height:${h}px;padding:14px 20px;overflow:hidden;background:${c.bg}${Math.round(c.opacity * 2.55).toString(16).padStart(2, '0')};color:${c.fg};border-radius:${c.radius}px;text-align:${c.align};font:600 17px/1.35 ${FONTS[c.font][1]}${c.opacity < 40 ? ';text-shadow:0 1px 3px #000' : ''}}`
      + '.kartu div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}';
    body = `<div class="kartu">${lines.map((l) => `<div style="font-size:${SIZES[l.size]}px;line-height:${Math.ceil(SIZES[l.size] * 1.35)}px;color:${l.color || (l.size === 'besar' ? c.accent : c.fg)}${l.size === 'besar' && c.font === 'barlow' ? ";font-family:'Barlow Condensed',sans-serif;font-weight:700" : ''}">${fill(escapeHtml(l.text), values)}</div>`).join('')}</div>`;
  }
  return { w, h, doc: `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/fonts.css"><style>html,body{margin:0;overflow:hidden;background:transparent}</style><style>${css}</style>${body}` };
}

// Isi ulang bingkai hanya kalau berubah, supaya animasi CSS tidak mengulang tiap penyegaran data.
function showCustom(frame, { w, h, doc }) {
  frame.style.width = `${w}px`;
  frame.style.height = `${h}px`;
  if (frame.srcdoc !== doc) frame.srcdoc = doc;
}

if (typeof module !== 'undefined') module.exports = { cleanCustom, customDoc, forbidden, TEMPLATES };
