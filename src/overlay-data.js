const TEXT = ['game', 'name', 'rank', 'stars', 'starsMax', 'wins', 'losses', 'heroPower', 'topGlobal', 'info', 'counterTitle', 'form', 'last', 'today', 'lastAt', 'nameAs', 'hideName', 'hidden', 'goal', 'sessWin', 'sessLose', 'streak', 'trail', 'chatYoutube', 'chatTiktok', 'chatTwitch'];
const SHAPES = ['jejak', 'papan', 'misi'];
const THEMES = [...require('../public/themes.js').map((t) => t[0]), 'custom'];
const { cleanLayout } = require('../public/layout.js');
const { checkChannel, FIELDS: CHAT } = require('./chat');
const { cleanCustom } = require('../public/custom.js');
const HEX = /^#[0-9a-f]{6}$/i;
const num = (v, max, d) => (Number.isFinite(+v) ? Math.min(max, Math.max(0, Math.round(+v))) : d);

// Tema buatan sendiri: hanya warna hex dan angka dalam batas.
function cleanStyle(s) {
  return {
    bg: HEX.test(s.bg) ? s.bg : '#161a24',
    fg: HEX.test(s.fg) ? s.fg : '#ffffff',
    accent: HEX.test(s.accent) ? s.accent : '',
    opacity: num(s.opacity, 100, 100),
    radius: num(s.radius, 30, 0),
    bar: s.bar !== false,
    icon: s.icon === true,
  };
}
const EMPTY = { ...Object.fromEntries(TEXT.map((k) => [k, ''])), counters: [], theme: 'neon', shape: 'jejak', rankIcon: '', credit: '', custom: null };
// Field yang berasal dari sumber otomatis; dikosongkan saat menghubungkan akun.
const AUTO = ['game', 'name', 'rank', 'rankIcon', 'credit', 'stars', 'starsMax', 'wins', 'losses', 'heroPower', 'topGlobal', 'info', 'form', 'last', 'today', 'lastAt', 'sessWin', 'sessLose', 'streak', 'trail'];

// Hanya field yang dikenal, panjangnya dibatasi.
function applyPatch(data, patch) {
  const next = { ...data };
  for (const k of TEXT) if (typeof patch[k] === 'string') next[k] = patch[k].trim().slice(0, 80);
  for (const [platform, field] of Object.entries(CHAT)) if (typeof patch[field] === 'string') checkChannel(platform, next[field]);
  if (Array.isArray(patch.counters)) next.counters = patch.counters.slice(0, 8).map((v) => String(v).slice(0, 80));
  if (SHAPES.includes(patch.shape)) next.shape = patch.shape;
  if (THEMES.includes(patch.theme)) next.theme = patch.theme;
  if (patch.style && typeof patch.style === 'object') next.style = cleanStyle(patch.style);
  // null = kembali ke tema biasa.
  if (patch.layout === null) next.layout = null;
  else if (typeof patch.layout === 'object') next.layout = cleanLayout(patch.layout);
  if (patch.custom === null) next.custom = null;
  else if (typeof patch.custom === 'object') next.custom = cleanCustom(patch.custom);
  return next;
}

module.exports = { EMPTY, AUTO, THEMES, applyPatch };
