// Warna kartu mengikuti tingkat rank; yang lebih khusus ditulis dulu.
const COLORS = [[/immortal/i, '#ff3b4e'], [/glory/i, '#ff8a00'], [/honor/i, '#ffc400'], [/mythic/i, '#e45cff'], [/legend|diamond|master/i, '#ffd21e'], [/epic|crown|platinum/i, '#2fe08a']];
const $ = (id) => document.getElementById(id);

let custom; // susunan kustom yang sedang dipakai
let doc; // template atau HTML/CSS sendiri
let prev; // isi sebelumnya; kosong saat pertama dimuat, jadi tidak ada animasi

// Bintang naik: hijau dan muncul +N. Turun: merah dan muncul -N.
function animateStars(diff) {
  const color = diff > 0 ? '#4fd97b' : '#ff5d73';
  $('stars').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.5)', color }, { transform: 'scale(1)' }], { duration: 700, easing: 'ease-out' });
  const tag = Object.assign(document.createElement('b'), { textContent: (diff > 0 ? '+' : '') + diff });
  tag.style.cssText = `display:inline-block;margin-left:8px;color:${color}`;
  $('starline').append(tag);
  tag.animate([{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: `translateY(${diff > 0 ? -28 : 28}px)` }], { duration: 1600, fill: 'forwards' }).onfinish = () => tag.remove();
}

function applyTheme(s, rankColor) {
  const preset = THEMES.find((t) => t[0] === s.theme) || THEMES[0];
  const t = s.theme === 'custom' && s.style ? s.style : { bg: preset[2], fg: preset[3], accent: preset[4], opacity: preset[0] === 'minimal' ? 0 : 100, radius: 0, bar: true, icon: true };
  const box = $('box');
  box.style.setProperty('--bg', t.bg + Math.round(t.opacity * 2.55).toString(16).padStart(2, '0'));
  box.style.setProperty('--fg', t.fg);
  const accent = t.accent || rankColor;
  box.style.setProperty('--c', accent);
  const lum = (hex) => [1, 3, 5].reduce((sum, i, n) => sum + parseInt(hex.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][n], 0);
  box.style.setProperty('--on', lum(accent) > 140 ? '#0b0c0e' : '#fff'); // teks di atas blok aksen
  box.style.setProperty('--r', t.radius + 'px');
  for (const [key, value] of [['--solid', t.bg], ['--fg', t.fg]]) $('promo').style.setProperty(key, value); // latar animasi selalu pekat
  box.classList.toggle('nobar', !t.bar);
  box.classList.toggle('icon', t.icon);
  box.classList.toggle('clear', t.opacity < 40);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(t.bg.slice(i, i + 2), 16));
  box.classList.toggle('light', r * 0.299 + g * 0.587 + b * 0.114 > 150);
}

function showResult(win) {
  const b = $('banner');
  b.textContent = win ? 'MENANG' : 'KALAH';
  b.className = win ? 'M' : 'K';
  b.hidden = false;
  b.animate([{ opacity: 0, transform: 'scale(1.4)' }, { opacity: 1, transform: 'scale(1)', offset: .15 }, { opacity: 1, offset: .85 }, { opacity: 0 }], { duration: 4000 }).onfinish = () => { b.hidden = true; };
}

// Target bintang, rekap sesi, grafik naik-turun, dan lencana menang beruntun.
function drawSession(s) {
  const left = parseInt(s.goal, 10) - parseInt(s.stars, 10);
  $('goal').textContent = Number.isFinite(left) ? (left > 0 ? `${left} ★ lagi ke target ${parseInt(s.goal, 10)}` : 'Target tercapai') : '';
  const win = +s.sessWin || 0, lose = +s.sessLose || 0;
  $('session').hidden = !(win + lose);
  if (!(win + lose)) return;
  const trail = (s.trail || '0').split(',').map(Number);
  const net = trail.at(-1);
  $('sesstext').textContent = `Sesi ${net > 0 ? '+' : ''}${net} ★ · ${win}M ${lose}K · ${Math.round((win / (win + lose)) * 100)}%`;
  $('streak').textContent = +s.streak >= 3 ? `${+s.streak} menang beruntun` : '';
  const low = Math.min(...trail), span = Math.max(...trail) - low || 1;
  $('sparkline').setAttribute('points', trail.map((v, i) => `${(i / (trail.length - 1 || 1)) * 100},${22 - ((v - low) / span) * 20}`).join(' '));
}

// Bentuk kartu: 'jejak' (tangga per match), 'papan' (bilah atas), 'misi' (sisa bintang ke target).
function drawShape(s) {
  const stars = parseInt(s.stars, 10), target = parseInt(s.goal, 10) || parseInt(s.starsMax, 10);
  const trail = (s.trail || '').split(',').filter(Boolean).map(Number);
  let steps = trail.slice(1).map((v, i) => v - trail[i]);
  if (!steps.length) steps = [...(s.form || '')].map((r) => (r === 'M' ? 1 : -1));
  steps = steps.slice(-8);
  let shape = s.shape || 'jejak';
  // Tanpa bahan untuk digambar, pakai bilah biasa.
  if (shape === 'misi' && !(target > 0 && Number.isFinite(stars))) shape = 'papan';
  if (shape === 'jejak' && !steps.length && s.game !== 'Mobile Legends') shape = 'papan';
  $('box').dataset.shape = shape;

  const block = (cls, text) => Object.assign(document.createElement('i'), { className: cls, textContent: text || '' });
  let level = 0;
  const levels = steps.map((d) => (level += d));
  const low = Math.min(...levels), span = Math.max(...levels) - low || 1;
  const rungs = steps.map((d, i) => {
    const rung = block(d < 0 ? 'K' : 'M', (d > 0 ? '+' : '') + d);
    rung.style.bottom = `${((levels[i] - low) / span) * 74}px`;
    rung.style.left = `${i * 44}px`;
    return rung;
  });
  if (!rungs.length) rungs.push(Object.assign(document.createElement('span'), { textContent: 'Menunggu match pertama' }));
  if (target > 0) rungs.push(Object.assign(document.createElement('div'), { className: 'flag', innerHTML: `Target<b>${target}</b>` }));
  $('ladder').replaceChildren(...rungs);

  const left = Math.max(0, target - stars);
  $('need').firstChild.textContent = left || '✓';
  $('need').lastChild.textContent = left ? '★ lagi' : 'tercapai';
  $('mission').textContent = `Menuju ${target} bintang`;
  const count = Math.min(25, target) || 0, each = target / count;
  const filled = Math.min(count, Math.round(stars / each));
  const fresh = Math.min(filled, Math.max(0, Math.round((trail.at(-1) || 0) / each)));
  $('seg').replaceChildren(...Array.from({ length: count }, (_, i) => block(i >= filled ? '' : i >= filled - fresh ? 'new' : 'on')));
}

// Contoh untuk tombol coba di dasbor, disusun dari isi kartu sekarang.
function demoChange(s) {
  const { kind, rank, icon, max: nextMax } = s.fx;
  const max = +s.starsMax || 5, stars = parseInt(s.stars, 10) || 0;
  const from = kind === 'starup' ? Math.min(stars, max - 1) : kind === 'stardown' ? Math.max(stars, 1) : max - 1;
  const to = kind === 'starup' ? from + 1 : kind === 'stardown' ? from - 1 : 1;
  const now = s.rank || 'Legend I';
  return { kind, from, to, oldMax: max, max: kind === 'rankup' ? nextMax || max : max, oldRank: now, oldIcon: s.rankIcon,
    rank: kind === 'rankup' ? rank || LADDER[LADDER.indexOf(now) + 1] || now : now, icon: icon || s.rankIcon };
}

let fxWait;
function celebrate(s, newMatch) {
  const fx = s.fx ? demoChange(s) : rankChange(prev, s);
  if (!fx) return;
  clearTimeout(fxWait); // pergantian beruntun: yang terbaru menang
  fxWait = setTimeout(() => playFx(fx), newMatch ? 1500 : 0); // MENANG/KALAH tampil dulu
}

function render(s) {
  s.name = s.hideName ? '' : s.nameAs || s.name; // nama pilihan pengguna menang atas nama dari game
  for (const k of ['game', 'name', 'rank', 'wins', 'losses', 'heroPower', 'topGlobal', 'info', 'counterTitle', 'credit', 'last', 'today']) {
    $(k).textContent = s[k] ? ($(k).dataset.label || '') + s[k] : '';
  }
  $('form').replaceChildren(...[...(s.form || '')].map((r) => Object.assign(document.createElement('i'), { className: r, textContent: r })));
  // Match baru: tampilkan MENANG atau KALAH selama 4 detik.
  const newMatch = !!(prev && prev.name === s.name && +prev.lastAt && +s.lastAt > +prev.lastAt);
  if (newMatch) showResult(s.form.endsWith('M'));
  $('icon').hidden = !s.rankIcon;
  if (s.rankIcon) $('icon').src = s.rankIcon;
  const rankColor = (COLORS.find(([re]) => re.test(s.rank)) || [, '#21d4c2'])[1];
  applyTheme(s, rankColor);
  const hasStars = s.stars !== '' && s.stars != null; // 0 bintang tetap ditampilkan
  $('stars').textContent = hasStars ? '★ ' + s.stars : '';
  $('starsMax').textContent = s.starsMax && '/ ' + s.starsMax;
  $('starline').hidden = !hasStars;
  const done = parseFloat(s.stars) / parseFloat(s.starsMax);
  $('bar').hidden = !Number.isFinite(done);
  if (Number.isFinite(done)) $('bar').value = Math.min(1, done);
  $('winbox').hidden = !s.wins;
  $('losebox').hidden = !s.losses;
  drawSession(s);
  drawShape(s);
  $('counters').replaceChildren(...s.counters.map((c) => Object.assign(document.createElement('li'), { textContent: c })));
  $('card').hidden = !!s.hidden || !(s.name || s.rank);
  $('box').hidden = $('card').hidden && !s.counters.length;

  // Susunan buatan sendiri menggantikan kartu biasa. Banner MENANG/KALAH ikut dipindah.
  custom = s.layout;
  // Template atau HTML/CSS sendiri: digambar di bingkai terkunci.
  doc = s.custom ? customDoc(s.custom, s) : null;
  $('frame').hidden = !doc || !!s.hidden;
  $('stage').hidden = !custom || !!doc || $('box').hidden;
  const home = doc ? $('frame') : custom ? $('stage') : $('box');
  if ($('banner').parentNode !== home) home.prepend($('banner'), $('promo'));
  if (doc) {
    showCustom($('frame').querySelector('iframe'), doc);
    $('box').hidden = true;
    $('promo').style.setProperty('--solid', s.custom.bg);
    $('promo').style.setProperty('--fg', s.custom.fg);
    celebrate(s, newMatch);
    prev = s;
    return fit();
  }
  if (custom) {
    drawLayout($('items'), custom, s, rankColor, $('card').hidden);
    $('box').hidden = true;
    celebrate(s, newMatch);
    prev = s;
    return fit();
  }

  if (prev && prev.name === s.name) {
    const diff = parseInt(s.stars, 10) - parseInt(prev.stars, 10);
    if (prev.rank !== s.rank) $('rank').animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 600 });
    else if (diff) animateStars(diff);
  }
  fit();
  celebrate(s, newMatch);
  prev = s;
}

// Kartu digambar selebar bentuknya (atau selebar susunan) lalu diskalakan mengikuti ukuran sumber Browser di OBS.
function fit() {
  if (doc) {
    const scale = Math.min(innerWidth / doc.w, innerHeight / doc.h);
    Object.assign($('frame').style, { width: `${doc.w}px`, height: `${doc.h}px`, transform: `scale(${scale})` });
    return;
  }
  if (custom) {
    $('stage').style.zoom = Math.min(innerWidth / custom.w, innerHeight / custom.h);
    return;
  }
  const box = $('box');
  box.style.zoom = 1;
  if (box.offsetHeight) box.style.zoom = Math.min(innerWidth / box.offsetWidth, innerHeight / box.offsetHeight);
}
addEventListener('resize', fit);
document.fonts.ready.then(fit);

// Kalau server menolak (alamat diganti, atau server sedang dipasang ulang), EventSource berhenti
// sendiri. Sembunyikan kartu lalu coba lagi, supaya overlay di OBS pulih tanpa disentuh.
function connect() {
  const source = new EventSource(location.pathname + '/events');
  source.onmessage = (e) => render(JSON.parse(e.data));
  source.onerror = () => {
    if (source.readyState !== EventSource.CLOSED) return;
    $('box').hidden = $('stage').hidden = $('frame').hidden = true;
    setTimeout(connect, 15000);
  };
}
connect();

// Lapor waktu respon ke dasbor. Pratinjau di dasbor (dalam bingkai) tidak ikut melapor.
let rtt = null;
async function report() {
  const start = performance.now();
  try {
    const res = await fetch(location.pathname + '/ping', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ms: rtt }) });
    rtt = res.ok ? performance.now() - start : null;
  } catch { rtt = null; }
}
if (window.top === window) {
  report().then(report); // laporan kedua sudah membawa angka
  setInterval(report, 15000);
}
