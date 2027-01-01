// [id, nama, latar, teks, aksen]; aksen kosong = mengikuti warna rank.
const THEMES = [
  ['neon', 'Gelap', '#0b0c0e', '#ffffff', ''],
  ['terang', 'Terang', '#ffffff', '#14171f', ''],
  ['minimal', 'Polos', '#000000', '#ffffff', ''],
  ['hitam', 'Hitam', '#000000', '#ffffff', '#ffffff'],
  ['putih', 'Putih', '#fafafa', '#111111', '#111111'],
  ['abu', 'Abu', '#2b2f36', '#f2f2f2', '#c9ced6'],
  ['navy', 'Navy', '#0d1b3d', '#eaf0ff', '#5b9dff'],
  ['laut', 'Laut', '#062a3a', '#e6fbff', '#22d3ee'],
  ['mint', 'Mint', '#0f2a24', '#eafff7', '#34e5a8'],
  ['hutan', 'Hutan', '#14241a', '#eefbe9', '#7ddc6f'],
  ['lemon', 'Lemon', '#1d1f10', '#fdfde8', '#e6f24a'],
  ['emas', 'Emas', '#1c1609', '#fff6dc', '#f5c542'],
  ['jingga', 'Jingga', '#24150a', '#fff1e6', '#ff8a2a'],
  ['merah', 'Merah', '#240b0f', '#ffecee', '#ff4d5e'],
  ['mawar', 'Mawar', '#2a0f1c', '#ffeaf3', '#ff6fae'],
  ['ungu', 'Ungu', '#1b1030', '#f1eaff', '#a879ff'],
  ['lavender', 'Lavender', '#f1ecff', '#2b1b52', '#7c4dff'],
  ['sakura', 'Sakura', '#fff0f5', '#4a1530', '#e8528b'],
  ['krem', 'Krem', '#f7f0e1', '#3a2f1c', '#b07d2b'],
  ['langit', 'Langit', '#e8f5ff', '#0b2a45', '#1583d6'],
  ['matcha', 'Matcha', '#eef6e4', '#22361a', '#5b8c2a'],
  ['persik', 'Persik', '#fff0e8', '#4a2415', '#ef6c3a'],
  ['kopi', 'Kopi', '#2a1e17', '#f6e9dd', '#d0a074'],
  ['cyber', 'Cyber', '#0a0a14', '#00ffe1', '#ff2bd6'],
  ['matrix', 'Matrix', '#000a00', '#b6ffb6', '#00ff41'],
  ['vapor', 'Vapor', '#2a1a4a', '#d9f6ff', '#ff77e9'],
  ['senja', 'Senja', '#3b1d3f', '#ffe9d6', '#ff9e64'],
  ['es', 'Es', '#dff6fb', '#0e3440', '#0aa5c2'],
  ['darah', 'Darah', '#0b0b0b', '#f5f5f5', '#d90429'],
  ['royal', 'Royal', '#12124a', '#fff4c9', '#ffd000'],
];

// Akun gratis hanya dapat dua tema ini; sisanya dan tema sendiri khusus premium.
const FREE_THEMES = ['neon', 'putih'];

// Sisanya dihitung: 17 warna x 10 gaya. Terang-gelap teks digeser sampai terbaca di atas latarnya.
(() => {
  const rgb = (h, s, l) => [0, 8, 4].map((n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l / 100 - (s / 100) * Math.min(l / 100, 1 - l / 100) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  });
  const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const lum = (c) => c.reduce((sum, v, i) => sum + [0.2126, 0.7152, 0.0722][i] * (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4), 0);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const readable = (h, [s, l], bg, min, step) => {
    let c = rgb(h, s, l);
    while (ratio(c, bg) < min && l > 0 && l < 100) c = rgb(h, s, l = Math.max(0, Math.min(100, l + step)));
    return hex(c);
  };
  const colors = [['Rubi', 355], ['Bata', 12], ['Oranye', 26], ['Madu', 40], ['Kunyit', 50], ['Limau', 78], ['Pandan', 105], ['Zamrud', 145], ['Toska', 170],
    ['Sian', 188], ['Samudra', 203], ['Safir', 220], ['Nila', 240], ['Violet', 262], ['Anggur', 285], ['Magenta', 308], ['Jambu', 335]];
  // [gaya, latar [s, l], teks [s, l], aksen [s, l], geser warna aksen]
  const styles = [
    ['malam', [45, 9], [40, 96], [90, 62], 0], ['pekat', [70, 5], [0, 100], [100, 55], 0], ['neon', [0, 2], [100, 75], [100, 55], 150],
    ['pastel', [85, 92], [60, 16], [65, 42], 0], ['kertas', [20, 98], [15, 12], [75, 40], 0], ['blok', [65, 22], [0, 100], [95, 72], 0],
    ['kabut', [14, 22], [20, 95], [45, 70], 0], ['debu', [18, 84], [35, 14], [50, 32], 0], ['duo', [50, 12], [30, 96], [90, 60], 40],
    ['permen', [95, 84], [70, 15], [70, 36], 180],
  ];
  for (const [color, h] of colors) {
    for (const [style, b, f, a, shift] of styles) {
      const bg = rgb(h, ...b), step = b[1] < 50 ? 2 : -2;
      THEMES.push([`${color}-${style}`.toLowerCase(), `${color} ${style}`, hex(bg), readable(h, f, bg, 4.5, step), readable((h + shift) % 360, a, bg, 3, step)]);
    }
  }
})();

// Tema yang benar-benar tampil. Tema premium milik akun gratis jatuh ke Putih atau Gelap sesuai terang latarnya.
function screenTheme(data, premium) {
  if (premium || FREE_THEMES.includes(data.theme)) return data.theme;
  const bg = data.theme === 'custom' ? data.style?.bg : THEMES.find((t) => t[0] === data.theme)?.[2];
  return parseInt(bg?.slice(1, 3) || '0', 16) > 128 ? 'putih' : 'neon';
}
if (typeof module !== 'undefined') module.exports = Object.assign(THEMES, { FREE_THEMES, screenTheme });
