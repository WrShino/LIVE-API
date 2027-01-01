// Animasi naik/turun bintang dan rank, gaya layar hasil match. Dipakai overlay.js.
const LADDER = ['Warrior III', 'Warrior II', 'Warrior I', 'Elite III', 'Elite II', 'Elite I', 'Master IV', 'Master III', 'Master II', 'Master I',
  ...['Grandmaster', 'Epic', 'Legend'].flatMap((t) => ['V', 'IV', 'III', 'II', 'I'].map((d) => `${t} ${d}`)),
  'Mythic', 'Mythical Honor', 'Mythical Glory', 'Mythical Immortal'];

// Apa yang berubah antara dua keadaan kartu. null = tidak ada yang dirayakan.
function rankChange(a, b) {
  if (!a || a.name !== b.name || b.game !== 'Mobile Legends') return null;
  const i = LADDER.indexOf(a.rank), j = LADDER.indexOf(b.rank);
  const from = parseInt(a.stars, 10), to = parseInt(b.stars, 10);
  const base = { from, to, max: +b.starsMax || 0, oldMax: +a.starsMax || 0, rank: b.rank, icon: b.rankIcon, oldRank: a.rank, oldIcon: a.rankIcon };
  if (i >= 0 && j >= 0 && i !== j) return { ...base, kind: j > i ? 'rankup' : 'rankdown' };
  if (i === j && Number.isFinite(to - from) && to !== from) return { ...base, kind: to > from ? 'starup' : 'stardown' };
  return null;
}

let fxTimers = [];
function playFx(fx) {
  const box = document.getElementById('promo');
  fxTimers.forEach(clearTimeout);
  fxTimers = [];
  box.getAnimations({ subtree: true }).forEach((a) => a.cancel());
  const up = fx.kind.endsWith('up'), isRank = fx.kind.startsWith('rank');
  const total = isRank ? 4600 : 2800;
  const at = (ms, fn) => fxTimers.push(setTimeout(fn, ms));
  const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text || '' });
  const go = (node, frames, opts) => node.animate(frames, { fill: 'both', easing: 'cubic-bezier(.3,.7,.2,1)', ...opts });

  const scene = el('div', 'scene'), badge = el('div', 'badge'), label = el('div', 'fxlabel'), name = el('div', 'fxname'), pips = el('div', 'pips');
  box.replaceChildren(scene);
  scene.append(badge, name, pips, label);
  box.hidden = false;
  // Adegan digambar 360x260 lalu dikecilkan kalau kartunya lebih pendek.
  // Bentuk pendek (bilah, misi) memakai adegan mendatar supaya tetap terbaca.
  const flat = box.clientHeight && box.clientHeight < 200;
  box.classList.toggle('flat', flat);
  scene.style.scale = flat ? Math.min(1, box.clientHeight / 72, box.clientWidth / 520) : Math.min(1, (box.clientWidth || 360) / 360, (box.clientHeight || 260) / 260);

  const image = (src) => badge.replaceChildren(...(src ? [Object.assign(el('img'), { src, alt: '' })] : []));
  const drawPips = (value, max) => {
    pips.replaceChildren();
    if (max > 6 || !max) return pips.append(el('span', 'count', `★ ${value}`)); // Mythic ke atas: angka, bukan deretan
    for (let n = 0; n < max; n++) pips.append(el('span', n < value ? 'pip on' : 'pip', '★'));
  };
  const say = (text) => { label.textContent = text; go(label, [{ opacity: 0 }, { opacity: 1 }], { duration: 300 }); };

  // Satu bintang terisi atau kosong; di Mythic angkanya yang berganti.
  const setPip = (index, on) => {
    const pip = pips.children[index];
    if (!pip) return;
    if (pip.classList.contains('count')) pip.textContent = `★ ${fx.to}`;
    else pip.classList.toggle('on', on);
    go(pip, on ? [{ scale: 1.5 }, { scale: 1 }] : [{ scale: .6 }, { scale: 1 }], { duration: 350 });
  };

  go(box, [{ opacity: 0 }, { opacity: 1, offset: 200 / total }, { opacity: 1, offset: 1 - 300 / total }, { opacity: 0 }], { duration: total, easing: 'linear' });

  if (!isRank) {
    image(fx.icon);
    name.textContent = fx.rank;
    drawPips(fx.from, fx.max);
    at(500, () => say(`${up ? '+' : '-'}${Math.abs(fx.to - fx.from)} bintang`));
    for (let n = 0; n < Math.abs(fx.to - fx.from) && n < 6; n++) {
      at(600 + n * 200, () => setPip(fx.max > 6 ? 0 : up ? fx.from + n : fx.from - 1 - n, up));
    }
  } else {
    // Babak 1: rank lama, bintang yang tersisa dipenuhi dulu saat naik.
    image(fx.oldIcon);
    name.textContent = fx.oldRank;
    drawPips(Number.isFinite(fx.from) ? fx.from : 0, fx.oldMax);
    if (up && fx.oldMax <= 6) for (let n = fx.from; n < fx.oldMax; n++) at(400 + (n - fx.from) * 150, () => setPip(n, true));
    // Babak 2: lencana dan nama lama keluar, yang baru masuk searah naik atau turun.
    const way = up ? -1 : 1;
    const parts = [badge, name, pips];
    at(1300, () => parts.forEach((node, n) => go(node, [{ translate: '0 0', opacity: 1 }, { translate: `0 ${way * 40}px`, opacity: 0 }], { duration: 300, delay: n * 50, easing: 'ease-in' })));
    at(1750, () => {
      image(fx.icon);
      name.textContent = fx.rank;
      drawPips(up && fx.max <= 6 ? 0 : fx.to, fx.max);
      parts.forEach((node, n) => go(node, [{ translate: `0 ${-way * 40}px`, opacity: 0 }, { translate: '0 0', opacity: 1 }], { duration: 450, delay: n * 80 }));
      say(up ? 'Naik rank' : 'Turun rank');
      if (up && fx.max <= 6) for (let n = 0; n < fx.to; n++) at(600 + n * 200, () => setPip(n, true));
    });
  }
  at(total, () => { box.hidden = true; });
}
