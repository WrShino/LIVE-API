// Susunan overlay buatan pengguna (premium). Dipakai server (menyaring), overlay, dan editor.
const LAYOUT_TYPES = {
  name: 'Nama', game: 'Game', icon: 'Ikon rank', rank: 'Rank', stars: 'Bintang', bar: 'Bar bintang', form: '5 match terakhir', last: 'Match terakhir',
  today: 'Hari ini', wins: 'Menang', losses: 'Kalah', heroPower: 'Hero power', topGlobal: 'Peringkat global', info: 'Catatan',
  counterTitle: 'Judul saran', counters: 'Daftar saran', credit: 'Sumber data', text: 'Teks bebas', box: 'Kotak warna',
};
const LAYOUT_FONTS = { barlow: ['Barlow', "Barlow, system-ui, sans-serif"], condensed: ['Barlow Condensed', "'Barlow Condensed', sans-serif"], serif: ['Serif', 'Georgia, serif'], mono: ['Monospace', 'ui-monospace, monospace'] };
const MAX_ITEMS = 40;

function cleanLayout(layout) {
  const l = layout || {};
  const num = (v, min, max, d) => (Number.isFinite(+v) && v !== '' && v !== null ? Math.min(max, Math.max(min, Math.round(+v))) : d);
  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v) ? v : d);
  return {
    w: num(l.w, 100, 800, 400), h: num(l.h, 40, 800, 380),
    bg: hex(l.bg, '#232838'), fg: hex(l.fg, '#f3f1ec'), opacity: num(l.opacity, 0, 100, 100), radius: num(l.radius, 0, 100, 0),
    items: (Array.isArray(l.items) ? l.items : []).filter((i) => i && Object.hasOwn(LAYOUT_TYPES, i.t)).slice(0, MAX_ITEMS).map((i) => ({
      t: i.t,
      x: num(i.x, -800, 800, 0), y: num(i.y, -800, 800, 0), w: num(i.w, 4, 800, 100), h: num(i.h, 2, 800, 20),
      size: num(i.size, 8, 120, 17), color: hex(i.color, ''), // kosong = ikut warna teks atau warna rank
      font: Object.hasOwn(LAYOUT_FONTS, i.font) ? i.font : 'barlow',
      bold: i.bold === true, align: ['left', 'center', 'right'].includes(i.align) ? i.align : 'left',
      show: i.show !== false, text: i.t === 'text' ? String(i.text ?? '').slice(0, 80) : '',
    })),
  };
}

// Susunan awal, meniru kartu biasa.
function defaultLayout() {
  const at = (t, x, y, w, more) => ({ t, x, y, w, bold: true, ...more });
  return cleanLayout({ items: [
    at('name', 20, 14, 220), at('game', 240, 14, 140, { align: 'right' }),
    at('icon', 316, 42, 64, { h: 64, show: false }), at('rank', 20, 42, 360, { size: 42, font: 'condensed' }),
    at('stars', 20, 96, 200), at('bar', 20, 126, 360, { h: 7 }),
    at('form', 20, 142, 200, { size: 13 }), at('last', 200, 144, 180, { align: 'right' }),
    at('today', 20, 170, 360, { size: 15 }), at('wins', 20, 194, 180), at('losses', 200, 194, 180, { align: 'right' }),
    at('heroPower', 20, 220, 180, { bold: false }), at('topGlobal', 200, 220, 180, { bold: false, align: 'right' }),
    at('info', 20, 244, 360, { bold: false }), at('counterTitle', 20, 270, 360), at('counters', 20, 294, 360, { bold: false }),
    at('credit', 20, 358, 360, { size: 11, bold: false }),
  ] });
}

// Gambar susunan ke dalam root. Hasilnya elemen per item (null kalau tidak digambar).
function drawLayout(root, layout, s, rankColor, cardHidden) {
  const stars = s.stars !== '' && s.stars != null ? `★ ${s.stars}${s.starsMax ? ' / ' + s.starsMax : ''}` : '';
  const texts = { ...s, stars, wins: s.wins && `${s.wins} menang`, losses: s.losses && `${s.losses} kalah`,
    heroPower: s.heroPower && `Hero power ${s.heroPower}`, topGlobal: s.topGlobal && `Global ${s.topGlobal}` };
  const make = (tag, props) => Object.assign(document.createElement(tag), props);
  const elements = layout.items.map((i) => {
    if (!i.show || (cardHidden && !['counterTitle', 'counters', 'text', 'box'].includes(i.t))) return null;
    const el = make('div', { className: `el t-${i.t}` });
    Object.assign(el.style, { left: `${i.x}px`, top: `${i.y}px`, width: `${i.w}px`, fontSize: `${i.size}px`,
      color: i.color || (i.t === 'rank' ? rankColor : ''), fontFamily: LAYOUT_FONTS[i.font][1], fontWeight: i.bold ? 700 : 400, textAlign: i.align });
    if (['box', 'bar', 'icon'].includes(i.t)) el.style.height = `${i.h}px`;
    if (i.t === 'box') el.style.background = i.color || rankColor;
    else if (i.t === 'text') el.textContent = i.text;
    else if (i.t === 'icon') { if (s.rankIcon) el.append(make('img', { src: s.rankIcon, alt: '' })); }
    else if (i.t === 'bar') {
      const done = parseFloat(s.stars) / parseFloat(s.starsMax);
      if (Number.isFinite(done)) {
        const fill = make('i');
        Object.assign(fill.style, { width: `${Math.min(1, Math.max(0, done)) * 100}%`, background: i.color || rankColor });
        el.append(fill);
      } else el.classList.add('none');
    } else if (i.t === 'form') {
      el.append(...[...(s.form || '')].map((r) => make('b', { className: r, textContent: r })));
    } else if (i.t === 'counters') el.append(...(s.counters || []).map((c) => make('div', { textContent: `• ${c}` })));
    else el.textContent = texts[i.t] || '';
    return el;
  });
  root.replaceChildren(...elements.filter(Boolean));
  Object.assign(root.style, { width: `${layout.w}px`, height: `${layout.h}px`, color: layout.fg, borderRadius: `${layout.radius}px`,
    background: layout.bg + Math.round(layout.opacity * 2.55).toString(16).padStart(2, '0'), textShadow: layout.opacity < 40 ? '0 1px 3px #000' : 'none' });
  return elements;
}

if (typeof module !== 'undefined') module.exports = { cleanLayout, defaultLayout };
