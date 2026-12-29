const $ = (id) => document.getElementById(id);
const FIELDS = ['game', 'name', 'rank', 'stars', 'starsMax', 'wins', 'losses', 'heroPower', 'topGlobal', 'info', 'goal'];
let overlays = [], providers = [], current, timer;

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
const custom = (k) => $('custom').querySelector(`[name=${k}]`);

function show(overlay) {
  current = overlay;
  $('url').value = overlay.url;
  $('preview').src = new URL(overlay.url).pathname;
  for (const k of FIELDS) $('form').elements[k].value = overlay.data[k];
  $('form').elements.name.value = overlay.data.nameAs || overlay.data.name;
  $('form').elements.hideName.checked = !!overlay.data.hideName;
  $('ctitle').value = overlay.data.counterTitle;
  $('clist').value = overlay.data.counters.join('\n');
  document.querySelector(`[name=theme][value="${overlay.data.theme}"]`).checked = true;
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

function showFields() {
  const p = providers.find((x) => x.id === $('auto').elements.type.value);
  $('pfields').replaceChildren(...p.fields.map((f) => {
    const label = document.createElement('label');
    const input = document.createElement(f.options ? 'select' : 'input');
    input.name = f.name;
    if (f.options) input.replaceChildren(...f.options.map((o) => new Option(o === 'auto' ? 'Otomatis' : o, o)));
    else {
      input.maxLength = 80;
      input.required = !f.optional;
      input.type = f.secret ? 'password' : 'text';
      input.autocomplete = f.secret ? 'new-password' : 'off';
    }
    label.append(f.label, input);
    return label;
  }));
  $('sendcode').hidden = $('pnote').hidden = !p.needsCode;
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
  $('add').disabled = overlays.length >= 5; // sama dengan MAX_OVERLAYS di server
  $('add').textContent = `Tambah (${overlays.length}/5)`;
  show(chosen);
}

async function save(patch, done) {
  current.data = (await api(`/api/v1/overlays/${current.id}`, 'PATCH', patch)).data;
  showEmpty();
  say(done);
}

async function showLogin() {
  $('app').hidden = true;
  $('login').hidden = false;
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  const { providers, dev } = await api('/api/v1/login-options');
  for (const p of providers) $(p).hidden = false;
  $('dev').hidden = !dev;
  $('nologin').hidden = dev || providers.length > 0;
  if (location.search.includes('gagal')) say('Gagal masuk. Coba lagi.', true);
}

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
  replace(await api(`/api/v1/overlays/${current.id}/source`, 'PUT', autoInput()));
  say('Terhubung. Rank sudah tampil di layar.');
});
$('refresh').onclick = run(async () => {
  replace(await api(`/api/v1/overlays/${current.id}/refresh`, 'POST'));
  say(current.source.error || 'Data disegarkan.', !!current.source.error);
});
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
$('logout').onclick = run(async () => { await api('/auth-logout', 'POST'); location.href = '/'; });
$('remove').onclick = run(async () => {
  if (!(await ask('Akun dan semua overlay dihapus permanen. Lanjut?'))) return;
  await api('/api/v1/me', 'DELETE');
  location.href = '/';
});

run(async () => {
  const me = await api('/api/v1/me').catch((e) => { if (e.status !== 401) throw e; });
  if (!me) return showLogin();
  $('who').textContent = me.name;
  editorAccount(me);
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
