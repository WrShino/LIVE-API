// Warna kartu mengikuti tingkat rank; yang lebih khusus ditulis dulu.
const COLORS = [[/immortal/i, '#ff5d73'], [/glory/i, '#ffb02e'], [/honor/i, '#c58cff'], [/mythic/i, '#e06bff'], [/legend|diamond|master/i, '#ffd54a'], [/epic|crown|platinum/i, '#4fd97b']];
const $ = (id) => document.getElementById(id);

function render(s) {
  for (const k of ['game', 'name', 'rank', 'wins', 'losses', 'heroPower', 'topGlobal', 'info', 'counterTitle', 'credit']) {
    $(k).textContent = s[k] ? ($(k).dataset.label || '') + s[k] : '';
  }
  $('icon').hidden = !s.rankIcon;
  if (s.rankIcon) $('icon').src = s.rankIcon;
  $('box').dataset.theme = s.theme;
  $('box').style.setProperty('--c', (COLORS.find(([re]) => re.test(s.rank)) || [, '#38e1c6'])[1]);
  $('stars').textContent = s.stars && '★ ' + s.stars;
  $('starsMax').textContent = s.starsMax && '/ ' + s.starsMax;
  $('starline').hidden = !s.stars;
  const done = parseFloat(s.stars) / parseFloat(s.starsMax);
  $('bar').hidden = !Number.isFinite(done);
  if (Number.isFinite(done)) $('bar').value = Math.min(1, done);
  $('winbox').hidden = !s.wins;
  $('losebox').hidden = !s.losses;
  $('counters').replaceChildren(...s.counters.map((c) => Object.assign(document.createElement('li'), { textContent: c })));
  $('card').hidden = !(s.name || s.rank);
  $('box').hidden = !(s.name || s.rank || s.counters.length);
}

// Kalau server menolak (alamat diganti, atau server sedang dipasang ulang), EventSource berhenti
// sendiri. Sembunyikan kartu lalu coba lagi, supaya overlay di OBS pulih tanpa disentuh.
function connect() {
  const source = new EventSource(location.pathname + '/events');
  source.onmessage = (e) => render(JSON.parse(e.data));
  source.onerror = () => {
    if (source.readyState !== EventSource.CLOSED) return;
    $('box').hidden = true;
    setTimeout(connect, 15000);
  };
}
connect();
