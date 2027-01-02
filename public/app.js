const $ = (id) => document.getElementById(id);
const FIELDS = ['game', 'name', 'rank', 'stars', 'starsMax', 'wins', 'losses', 'heroPower', 'topGlobal', 'info', 'goal'];
let overlays = [], providers = [], current, timer, myId;

function say(text, bad) {
  clearTimeout(timer);
  $('msg').textContent = text;
  $('msg').className = bad ? 'bad' : '';
  if (!bad) timer = setTimeout(() => ($('msg').textContent = ''), 4000);
}

async function api(url, method = 'GET', body) {
  const res = await fetch(url, { method, headers: body && { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
    .catch(() => { throw new Error('Tidak bisa menghubungi server. Cek internet.'); });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error?.message || 'Gagal.'), { status: res.status });
  return json;
}

// Pengganti confirm() bawaan. Esc atau Batal = false.
function ask(text) {
  const box = $('ask');
  $('asktext').textContent = text;
  box.returnValue = '';
  box.showModal();
  return new Promise((done) => box.addEventListener('close', () => done(box.returnValue === 'ya'), { once: true }));
}

// Semua aksi tombol lewat sini supaya kesalahan selalu terlihat oleh pengguna.
const run = (fn) => async (event) => {
  event?.preventDefault();
  try { await fn(); } catch (e) { say(e.message, true); if (e.status === 401) showLogin(); }
};

// Pilihan tema dibuat dari themes.js.
for (const [id, name, bg, fg, accent] of [...THEMES, ['custom', 'Buat sendiri', '#ffffff', '#14171f', '']]) {
  const label = document.createElement('label');
  const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'theme', value: id });
  const span = Object.assign(document.createElement('span'), { textContent: name });
  Object.assign(span.style, { background: bg, color: fg, borderBottom: `3px solid ${accent || '#8d929b'}` });
  label.append(input, span);
  $('theme').append(label);
}
let premium = false;
$('themefind').oninput = () => {
  const q = $('themefind').value.trim().toLowerCase();
  for (const label of $('theme').children) label.hidden = !label.textContent.toLowerCase().includes(q);
};
const custom = (k) => $('custom').querySelector(`[name=${k}]`);

// Status server, respon browser ini, dan respon overlay yang sedang terbuka.
async function health() {
  if (document.hidden || !current) return;
  const overlay = current, start = performance.now();
  let level = 'putus', text = 'Server tidak tersambung';
  try {
    const s = await api(`/api/v1/overlays/${overlay.id}/status`);
    const mine = Math.round(performance.now() - start);
    const obs = !s.overlay ? 'belum terbuka' : s.overlay.ms === null ? 'terbuka' : `${s.overlay.ms} ms`;
    level = s.server;
    text = `Server ${s.server} · Respon Anda ${mine} ms · Overlay ${obs}`;
  } catch (e) { if (e.status === 401) return; }
  if (overlay !== current) return;
  $('health').dataset.level = level;
  $('health').textContent = text;
}
setInterval(health, 10000);

function show(overlay) {
  if (current?.id !== overlay.id) $('health').textContent = '';
  current = overlay;
  health();
  $('url').value = overlay.url;
  $('preview').src = new URL(overlay.url).pathname;
  for (const k of ['chatYoutube', 'chatTiktok', 'chatTwitch']) $('chatform').elements[k].value = overlay.data[k] || '';
  $('chaturl').value = overlay.url + '/chat';
  chatPreview();
  for (const k of FIELDS) $('form').elements[k].value = overlay.data[k];
  $('form').elements.name.value = overlay.data.nameAs || overlay.data.name;
  $('form').elements.hideName.checked = !!overlay.data.hideName;
  $('ctitle').value = overlay.data.counterTitle;
  $('clist').value = overlay.data.counters.join('\n');
  document.querySelector(`[name=theme][value="${screenTheme(overlay.data, premium)}"]`).checked = true;
  showShape(overlay.data.shape);
  const s = overlay.data.style;
  if (s) {
    for (const k of ['bg', 'fg', 'opacity', 'radius']) custom(k).value = s[k];
    if (s.accent) custom('accent').value = s.accent;
    custom('rankColor').checked = !s.accent;
    custom('bar').checked = s.bar;
    custom('icon').checked = s.icon;
  }
  showSource();
  showEmpty();
  editorShow(overlay);
}

// Pratinjau chat hanya dimuat saat tabnya dibuka, supaya server tidak menyambung ke platform tanpa perlu.
function chatPreview() {
  const src = current && location.pathname === '/chat' ? new URL(current.url).pathname + '/chat?pratinjau=1' : 'about:blank';
  if ($('chatpreview').getAttribute('src') !== src) $('chatpreview').src = src;
}

function showEmpty() {
  const d = current.data;
  $('empty').hidden = !!((!d.hidden && (d.name || d.rank)) || d.counters.length);
}

// Tiap tab punya alamat sendiri, jadi tombol kembali dan penanda halaman bekerja.
function route() {
  if ($('app').hidden) return; // di beranda, tautan #bagian dibiarkan apa adanya
  const pages = [...document.querySelectorAll('[data-page]')];
  const path = pages.some((p) => p.dataset.page === location.pathname) ? location.pathname : '/otomatis';
  if (path !== location.pathname) history.replaceState(null, '', path);
  for (const p of pages) p.hidden = p.dataset.page !== path;
  for (const a of document.querySelectorAll('.tabs a')) {
    if (a.pathname === path) { a.setAttribute('aria-current', 'page'); a.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    else a.removeAttribute('aria-current');
  }
  document.title = `${document.querySelector(`[data-page="${path}"] h1`).textContent} | Overlay Game`;
  chatPreview();
}

function showSource() {
  const { source } = current;
  $('linked').hidden = !source;
  $('auto').hidden = !!source; // sudah terhubung: formnya tidak perlu tampil lagi
  $('tally').textContent = '';
  const locks = providers.find((p) => p.id === source?.type)?.locks || [];
  for (const k of FIELDS) {
    const input = $('form').elements[k];
    input.disabled = k !== 'name' && locks.includes(k); // nama boleh diganti lewat nameAs
    if (input.disabled) input.value = current.data[k]; // ikut data terbaru
  }
  $('locked').hidden = !locks.length;
  if (!source) return;
  const label = providers.find((p) => p.id === source.type)?.label || source.type;
  const at = new Date(source.checkedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  $('tally').textContent = `${label} terhubung`;
  $('status').textContent = `Terhubung: ${label}. Dicek ${at}.${source.error ? ' Gagal: ' + source.error : ''}`;
}

// Status sambungan di dasbor ikut diperbarui. Isian form sengaja tidak disentuh supaya ketikan tidak hilang.
setInterval(async () => {
  if (document.hidden || !current?.source) return;
  try {
    const next = (await api('/api/v1/overlays')).find((o) => o.id === current.id);
    if (!next || next.id !== current.id) return;
    // Angka yang belum disentuh ikut diperbarui, supaya Simpan tidak mengembalikan hitungan lama.
    for (const k of ['wins', 'losses']) if ($('form').elements[k].value === current.data[k]) $('form').elements[k].value = next.data[k];
    current.data = next.data;
    current.source = next.source;
    showSource();
    showEmpty();
  } catch { /* dicoba lagi pada putaran berikutnya */ }
}, 5000);

function replace(next) {
  overlays = overlays.map((o) => (o.id === next.id ? next : o));
  list(next.id);
}

const make = (tag, props) => Object.assign(document.createElement(tag), props);

// Riot ID dan BattleTag: dua kotak, dikirim sebagai satu isian "nama#tag". Menempel "nama#tag" terbagi sendiri.
function joinedField(f) {
  const group = make('fieldset', { className: 'split' });
  const value = make('input', { type: 'hidden', name: f.name });
  const [first, second] = ['Nama', 'Tag'].map((hint) => make('input', { placeholder: hint, ariaLabel: `${f.label}: ${hint}`, required: true, maxLength: 80, autocomplete: 'off' }));
  group.oninput = () => {
    const at = first.value.indexOf('#');
    if (at >= 0) {
      second.value = first.value.slice(at + 1).trim() || second.value;
      first.value = first.value.slice(0, at).trim();
      second.focus();
    }
    value.value = `${first.value.trim()}#${second.value.trim().replace(/^#/, '')}`;
  };
  group.append(make('legend', { textContent: f.label }), first, make('span', { textContent: f.join }), second, value);
  return group;
}

function plainField(f) {
  const label = make('label');
  const input = make(f.options ? 'select' : 'input', { name: f.name });
  if (f.options) input.replaceChildren(...f.options.map((o) => new Option(o === 'auto' ? 'Otomatis' : o, o)));
  else {
    input.maxLength = 80;
    input.required = !f.optional;
    input.type = f.secret ? 'password' : 'text';
    input.autocomplete = f.secret ? 'new-password' : 'off';
  }
  label.append(f.label, input);
  return label;
}

function showFields() {
  const p = providers.find((x) => x.id === $('auto').elements.type.value);
  const nodes = [];
  for (const f of p.fields) {
    const node = f.join ? joinedField(f) : plainField(f);
    if (!f.beside) { nodes.push(node); continue; }
    // ID dan Server dalam satu baris; menempel "12345678 2142" terbagi sendiri.
    const before = nodes.pop(), row = make('div', { className: 'split' });
    const id = before.querySelector('input'), server = node.querySelector('input');
    id.addEventListener('input', () => {
      const found = id.value.match(/^\s*(\d+)\s*[\s(]\s*(\d+)\)?\s*$/);
      if (!found) return;
      [id.value, server.value] = [found[1], found[2]];
      server.focus();
    });
    row.append(before, node);
    nodes.push(row);
  }
  $('pfields').replaceChildren(...nodes);
  $('sendcode').hidden = $('pnote').hidden = !p.needsCode;
  showRecent(p);
}

// Saran: akun yang pernah berhasil terhubung, disimpan di browser ini saja. Key dan kode surat tidak ikut.
const recentKey = () => `akun:${myId}`;
function recentAll() {
  try { return JSON.parse(localStorage.getItem(recentKey())) || {}; } catch { return {}; }
}
const identity = (p) => p.fields.filter((f) => !f.secret && !f.options && f.name !== 'vc');
function remember(p, input) {
  const entry = Object.fromEntries(p.fields.filter((f) => !f.secret && f.name !== 'vc').map((f) => [f.name, input[f.name]]));
  const same = (other) => identity(p).every((f) => other[f.name] === entry[f.name]);
  const all = recentAll();
  all[p.id] = [entry, ...(all[p.id] || []).filter((other) => !same(other))].slice(0, 5);
  try { localStorage.setItem(recentKey(), JSON.stringify(all)); } catch { /* penyimpanan penuh atau dimatikan */ }
}
function showRecent(p) {
  const entries = recentAll()[p.id] || [];
  $('recent').hidden = !entries.length;
  $('recentlist').replaceChildren(...entries.map((entry) => {
    const text = identity(p).map((f) => entry[f.name]).join(p.fields.some((f) => f.beside) ? ' ' : ', ');
    const button = make('button', { type: 'button', className: 'quiet', textContent: text });
    button.onclick = () => {
      for (const f of p.fields) {
        const target = $('auto').elements[f.name];
        if (!(f.name in entry) || !target) continue;
        target.value = entry[f.name];
        if (f.join) {
          const [first, second] = target.parentNode.querySelectorAll('input:not([type=hidden])');
          const at = entry[f.name].indexOf('#');
          [first.value, second.value] = [entry[f.name].slice(0, at), entry[f.name].slice(at + 1)];
        }
      }
      tickCode();
    };
    return button;
  }));
}
const autoInput = () => Object.fromEntries(new FormData($('auto')));

// Jeda kirim kode 1 menit per ID-Server. Server yang menegakkan; ini hanya hitungan mundurnya.
const cooling = new Map();
let sending = false;
const codeKey = ({ roleId, zoneId } = autoInput()) => `${Number(roleId)}:${Number(zoneId)}`;
function tickCode() {
  const left = Math.ceil(((cooling.get(codeKey()) || 0) - Date.now()) / 1000);
  $('sendcode').disabled = sending || left > 0;
  $('sendcode').textContent = left > 0 ? `Kirim ulang (${left} dtk)` : 'Kirim kode';
}
$('auto').addEventListener('input', tickCode);
setInterval(tickCode, 1000);

function list(selectedId) {
  $('pick').replaceChildren(...overlays.map((o, i) => new Option((o.data.nameAs || o.data.name) ? `${i + 1} (${o.data.nameAs || o.data.name})` : `${i + 1}`, o.id)));
  const chosen = overlays.find((o) => o.id === selectedId) || overlays[0];
  $('pick').value = chosen.id;
  $('add').disabled = !premium && overlays.length >= 5; // sama dengan MAX_OVERLAYS di server
  $('add').textContent = premium ? `Tambah (${overlays.length})` : `Tambah (${overlays.length}/5)`;
  show(chosen);
}

async function save(patch, done) {
  current.data = (await api(`/api/v1/overlays/${current.id}`, 'PATCH', patch)).data;
  showEmpty();
  say(done);
}

const showLogin = () => location.replace('/masuk');

$('pick').onchange = () => show(overlays.find((o) => o.id === $('pick').value));
$('form').onsubmit = run(() => {
  const patch = { ...Object.fromEntries(new FormData($('form'))), nameAs: '', hideName: $('form').elements.hideName.checked ? '1' : '', hidden: '' };
  // Saat terhubung, nama asli tetap milik game; yang disimpan hanya nama pengganti.
  if (current.source && patch.name !== current.data.name) patch.nameAs = patch.name;
  return save(patch, 'Sudah tampil di layar.');
});
$('ptype').onchange = showFields;
document.querySelector('.tabs').onclick = (e) => {
  const a = e.target.closest('a');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  history.pushState(null, '', a.pathname);
  route();
};
onpopstate = route;
$('sendcode').onclick = run(async () => {
  const { roleId, zoneId } = autoInput();
  sending = true;
  tickCode();
  try {
    const who = await api(`/api/v1/overlays/${current.id}/ml/check`, 'POST', { roleId, zoneId });
    if (who.name && !(await ask(`Apakah ini akun Anda?\n\nNama: ${who.name}\nID: ${roleId} (${zoneId})${who.country ? `\nNegara: ${who.country}` : ''}`))) return say('Kode tidak dikirim. Periksa ID dan Server.');
    await api(`/api/v1/overlays/${current.id}/ml/code`, 'POST', { roleId, zoneId });
    cooling.set(codeKey({ roleId, zoneId }), Date.now() + 60000);
    say('Kode terkirim. Buka kotak surat di Mobile Legends, lalu isi kodenya.');
  } finally {
    sending = false;
    tickCode();
  }
});
$('auto').onsubmit = run(async () => {
  say('Mengambil data…');
  const input = autoInput();
  replace(await api(`/api/v1/overlays/${current.id}/source`, 'PUT', input));
  remember(providers.find((p) => p.id === input.type), input); // hanya yang berhasil terhubung
  say('Terhubung. Rank sudah tampil di layar.');
});
$('refresh').onclick = run(async () => {
  replace(await api(`/api/v1/overlays/${current.id}/refresh`, 'POST'));
  say(current.source.error || 'Data disegarkan.', !!current.source.error);
});
for (const button of document.querySelectorAll('[data-fx]')) button.onclick = run(() => api(`/api/v1/overlays/${current.id}/test`, 'POST', { kind: button.dataset.fx }));
$('chatform').onsubmit = run(() => save(Object.fromEntries(new FormData($('chatform'))), 'Kanal chat disimpan.'));
$('chattest').onclick = run(() => api(`/api/v1/overlays/${current.id}/chat/test`, 'POST'));
$('chatcopy').onclick = run(async () => {
  try { await navigator.clipboard.writeText($('chaturl').value); say('Alamat chat disalin.'); }
  catch { $('chaturl').type = 'text'; $('chaturl').select(); say('Tekan Ctrl+C untuk menyalin.'); }
});
// Premium memakai pembaca server, jadi form key disembunyikan.
function eulerForm(premium, saved) {
  $('eulerform').hidden = premium;
  $('eulerdelete').hidden = !saved;
  $('eulerform').elements.key.value = '';
  $('eulerform').elements.key.placeholder = saved ? 'Tersimpan. Isi untuk mengganti.' : 'Tempel API key di sini';
}
const saveKey = async (key) => {
  const { eulerKey } = await api('/api/v1/me/euler-key', 'PUT', { key });
  eulerForm(false, eulerKey);
  say(eulerKey ? 'Key disimpan.' : 'Key dihapus.');
};
$('eulerform').onsubmit = run(() => {
  const key = $('eulerform').elements.key.value.trim();
  if (!key) throw new Error('Tempel API key dulu.');
  return saveKey(key);
});
$('eulerdelete').onclick = run(() => saveKey(''));
$('newsession').onclick = run(() => save({ sessWin: '', sessLose: '', streak: '', trail: '', form: '' }, 'Sesi baru dimulai.'));
$('unlink').onclick = run(async () => {
  replace(await api(`/api/v1/overlays/${current.id}/source`, 'DELETE'));
  say('Akun game diputus.');
});
$('clear').onclick = run(async () => {
  // Akun game tidak diputus. Selama terhubung kartunya disembunyikan; isian manual dihapus.
  const card = current.source ? { hidden: '1' } : { ...Object.fromEntries(FIELDS.map((k) => [k, ''])), nameAs: '', hidden: '' };
  await save({ ...card, counterTitle: '', counters: [] }, current.source ? 'Layar dikosongkan. Tekan Tampilkan di layar untuk memunculkan lagi.' : 'Layar dikosongkan.');
  show(current);
});
$('cshow').onclick = run(() => save({ counterTitle: $('ctitle').value, counters: $('clist').value.split('\n').map((s) => s.trim()).filter(Boolean) }, 'Saran tampil.'));
$('chide').onclick = run(() => save({ counterTitle: '', counters: [] }, 'Saran disembunyikan.'));
const SHAPE_NOTES = {
  jejak: 'Tiap match jadi anak tangga menuju target. Sumber Browser di OBS: 450 × 300.',
  papan: 'Bilah untuk tepi atas layar. Sumber Browser di OBS: 800 × 120.',
  misi: 'Menonjolkan sisa bintang. Isi Target bintang saya di menu Isi manual. Sumber Browser di OBS: 520 × 180.',
};
function showShape(shape) {
  document.querySelector(`[name=shape][value="${shape}"]`).checked = true;
  $('shapenote').textContent = SHAPE_NOTES[shape];
}
$('shape').onchange = run(() => {
  const shape = document.querySelector('[name=shape]:checked').value;
  showShape(shape);
  return save({ shape }, 'Bentuk kartu diganti.');
});
$('theme').onchange = run(() => save({ theme: document.querySelector('[name=theme]:checked').value }, 'Gaya kartu diganti.'));
$('custom').onchange = run(() => {
  document.querySelector('[name=theme][value=custom]').checked = true;
  return save({ theme: 'custom', style: {
    bg: custom('bg').value, fg: custom('fg').value, accent: custom('rankColor').checked ? '' : custom('accent').value,
    opacity: +custom('opacity').value, radius: +custom('radius').value, bar: custom('bar').checked, icon: custom('icon').checked,
  } }, 'Tema sendiri diterapkan.');
});
$('copy').onclick = run(async () => {
  try { await navigator.clipboard.writeText(current.url); say('Alamat tersalin.'); }
  catch { $('url').type = 'text'; $('url').select(); say('Tekan Ctrl+C untuk menyalin.'); }
});
$('rotate').onclick = run(async () => {
  if (!(await ask('Alamat lama akan mati dan harus diganti di OBS. Lanjut?'))) return;
  const next = await api(`/api/v1/overlays/${current.id}/rotate`, 'POST');
  overlays = overlays.map((o) => (o.id === next.id ? next : o));
  list(next.id);
  say('Alamat baru dibuat. Tempel lagi di OBS.');
});
$('add').onclick = run(async () => {
  const next = await api('/api/v1/overlays', 'POST');
  overlays.push(next);
  list(next.id);
  say('Overlay baru dibuat.');
});
$('del').onclick = run(async () => {
  if (!(await ask('Overlay ini dihapus permanen dan alamatnya di OBS mati. Lanjut?'))) return;
  await api(`/api/v1/overlays/${current.id}`, 'DELETE');
  overlays = overlays.filter((o) => o.id !== current.id);
  if (!overlays.length) overlays.push(await api('/api/v1/overlays', 'POST'));
  list();
  say('Overlay dihapus.');
});
function showEmail(me) {
  $('verify').hidden = $('akundot').hidden = $('verifyform').hidden = !me.needsEmail;
  $('emailnow').hidden = !me.email;
  $('emailnow').textContent = me.email && `Email terverifikasi: ${me.email}`;
}
$('mailcode').onclick = run(async () => {
  const { email } = $('verifyform').elements;
  if (!email.reportValidity()) return;
  await api('/api/v1/me/email/code', 'POST', { email: email.value });
  say('Kode dikirim. Cek juga folder spam.');
});
$('verifyform').onsubmit = run(async () => {
  const { email, code } = $('verifyform').elements;
  const done = await api('/api/v1/me/email', 'POST', { email: email.value, code: code.value });
  showEmail({ email: done.email, needsEmail: false });
  say('Email terverifikasi.');
});
$('logout').onclick = run(async () => { await api('/auth-logout', 'POST'); location.href = '/'; });
$('remove').onclick = run(async () => {
  if (!(await ask('Akun dan semua overlay dihapus permanen. Lanjut?'))) return;
  await api('/api/v1/me', 'DELETE');
  try { localStorage.removeItem(recentKey()); } catch { /* diabaikan */ }
  location.href = '/';
});

run(async () => {
  const me = await api('/api/v1/me').catch((e) => { if (e.status !== 401) throw e; });
  if (!me) return showLogin();
  $('who').textContent = me.name;
  myId = me.id;
  editorAccount(me);
  eulerForm(me.premium, me.eulerKey);
  showEmail(me);
  premium = me.premium;
  for (const input of document.querySelectorAll('[name=theme]')) input.disabled = !premium && !FREE_THEMES.includes(input.value);
  $('custom').disabled = !premium;
  $('themenote').hidden = premium;
  providers = await api('/api/v1/providers');
  $('ptype').replaceChildren(...providers.map((p, i) => {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'type', value: p.id, checked: i === 0 });
    label.append(input, Object.assign(document.createElement('span'), { textContent: p.label }));
    return label;
  }));
  showFields();
  overlays = await api('/api/v1/overlays');
  $('app').hidden = false;
  list();
  route();
})();
