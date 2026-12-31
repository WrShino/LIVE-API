// Halaman chat untuk sumber Browser OBS. Isi chat dari orang luar: hanya lewat textContent.
const LABEL = { youtube: 'YT', tiktok: 'TikTok', twitch: 'Twitch' };
const $ = (id) => document.getElementById(id);
const preview = new URLSearchParams(location.search).has('pratinjau'); // status sambungan hanya di dasbor, tidak di siaran

function add(msg) {
  const li = Object.assign(document.createElement('li'), { className: msg.platform });
  const name = Object.assign(document.createElement('b'), { textContent: msg.name });
  if (msg.color) name.style.color = `color-mix(in srgb, ${msg.color} 70%, white)`;
  li.append(Object.assign(document.createElement('span'), { textContent: LABEL[msg.platform] }), name, msg.text);
  $('chat').append(li);
  while ($('chat').children.length > 15) $('chat').firstChild.remove();
}

function showStatus(status) {
  if (!preview) return;
  const rows = Object.entries(status).map(([platform, text]) => `${LABEL[platform]}: ${text}`);
  $('status').replaceChildren(...(rows.length ? rows : ['Belum ada kanal yang diisi.']).map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  $('status').hidden = false;
}

function connect() {
  const source = new EventSource(location.pathname + '/events');
  source.onmessage = (e) => {
    const event = JSON.parse(e.data);
    if (event.hello) { $('chat').replaceChildren(); event.recent.forEach(add); }
    if (event.status) showStatus(event.status);
    if (event.msg) add(event.msg);
  };
  source.onerror = () => { if (source.readyState === EventSource.CLOSED) setTimeout(connect, 15000); };
}
connect();
