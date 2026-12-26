const TEXT = ['game', 'name', 'rank', 'stars', 'starsMax', 'wins', 'losses', 'heroPower', 'topGlobal', 'info', 'counterTitle'];
const THEMES = ['neon', 'terang', 'minimal'];
const EMPTY = { ...Object.fromEntries(TEXT.map((k) => [k, ''])), counters: [], theme: 'neon', rankIcon: '', credit: '' };
// Field yang berasal dari sumber otomatis; dikosongkan saat menghubungkan akun.
const AUTO = ['game', 'name', 'rank', 'rankIcon', 'credit', 'stars', 'starsMax', 'wins', 'losses', 'heroPower', 'topGlobal', 'info'];

// Hanya field yang dikenal, panjangnya dibatasi.
function applyPatch(data, patch) {
  const next = { ...data };
  for (const k of TEXT) if (typeof patch[k] === 'string') next[k] = patch[k].trim().slice(0, 80);
  if (Array.isArray(patch.counters)) next.counters = patch.counters.slice(0, 8).map((v) => String(v).slice(0, 80));
  if (THEMES.includes(patch.theme)) next.theme = patch.theme;
  return next;
}

module.exports = { EMPTY, AUTO, THEMES, applyPatch };
