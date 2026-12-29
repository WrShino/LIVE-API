// Editor susunan overlay (premium). Memakai api, run, say, ask, current, showEmpty dari app.js saat dijalankan.
const editor = (() => {
  const $ = (id) => document.getElementById(id);
  const field = (form, name) => $(form).querySelector(`[name=${name}]`);
  // Contoh isi untuk data yang masih kosong, supaya elemennya tetap kelihatan saat disusun.
  const SAMPLE = { name: 'NamaAnda', game: 'Mobile Legends', rank: 'Mythical Honor', stars: '34', starsMax: '50', wins: '188', losses: '91', form: 'MMKMM', last: '+1 bintang',
    today: 'Hari ini: 3 menang', heroPower: '1460', topGlobal: '#120', info: 'Catatan', counterTitle: 'Lawan Fanny', counters: ['Khufra', 'Saber'], credit: 'Sumber data',
    rankIcon: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"%3E%3Cpath d="M5 0l5 5-5 5-5-5z" fill="%23ffd54a"/%3E%3C/svg%3E' };
  let premium = false, id, draft, sel = 0, dirty = false;
  const unsaved = new Map(); // overlayId -> draf yang belum disimpan

  for (const [value, [label]] of Object.entries(LAYOUT_FONTS)) field('item', 'font').append(new Option(label, value));

  const data = () => Object.fromEntries(Object.entries({ ...SAMPLE, ...current.data, name: current.data.nameAs || current.data.name }).map(([k, v]) => [k, (v && v.length !== 0) ? v : SAMPLE[k] || v]));
  const label = (i) => (i.t === 'text' ? `Teks: ${i.text || '(kosong)'}` : LAYOUT_TYPES[i.t]) + (i.show ? '' : ' (disembunyikan)');

  function draw() {
    const canvas = $('canvas');
    const elements = drawLayout(canvas, draft, data(), '#b9a6f2', false);
    canvas.style.overflow = 'visible';
    const room = canvas.parentNode.clientWidth - 20;
    canvas.style.zoom = room > 0 ? Math.min(1, room / draft.w) : 1;
    elements.forEach((el, n) => {
      if (!el) return;
      el.dataset.n = n;
      el.tabIndex = 0;
      el.setAttribute('aria-label', label(draft.items[n]));
      el.classList.toggle('sel', n === sel);
    });
    const i = draft.items[sel];
    if (i?.show && elements[sel]) {
      const grip = Object.assign(document.createElement('span'), { className: 'grip' });
      Object.assign(grip.style, { left: `${i.x + i.w - 8}px`, top: `${i.y + elements[sel].offsetHeight - 8}px` });
      canvas.append(grip);
    }
  }

  function panel() {
    $('edpick').replaceChildren(...draft.items.map((i, n) => new Option(label(i), n)));
    $('edpick').value = sel;
    const i = draft.items[sel];
    $('item').hidden = !i;
    if (i) {
      for (const k of ['x', 'y', 'w', 'h', 'size', 'font', 'align', 'text']) field('item', k).value = i[k];
      field('item', 'color').value = i.color || draft.fg;
      field('item', 'auto').checked = !i.color;
      field('item', 'bold').checked = i.bold;
      field('item', 'show').checked = i.show;
      for (const el of $('item').querySelectorAll('[data-only]')) el.hidden = !el.dataset.only.split(' ').includes(i.t);
      $('remitem').hidden = !['text', 'box'].includes(i.t);
    }
    for (const k of ['w', 'h', 'bg', 'fg', 'opacity', 'radius']) field('canvasprops', k).value = draft[k];
  }

  const update = () => { draw(); panel(); };
  const changed = () => { dirty = true; draft = cleanLayout(draft); update(); };
  const select = (n) => { sel = n; update(); };

  // Geser dan ubah ukuran dengan mouse atau jari.
  $('canvas').onpointerdown = (e) => {
    const grip = e.target.classList.contains('grip');
    const el = e.target.closest('.el');
    if (!grip && !el) return;
    e.preventDefault();
    if (el) select(+el.dataset.n);
    const i = draft.items[sel], from = { x: i.x, y: i.y, w: i.w, h: i.h }, sx = e.clientX, sy = e.clientY;
    const zoom = +$('canvas').style.zoom || 1;
    const move = (ev) => {
      const dx = Math.round((ev.clientX - sx) / zoom), dy = Math.round((ev.clientY - sy) / zoom);
      if (!dx && !dy) return;
      Object.assign(draft.items[sel], grip ? { w: from.w + dx, h: from.h + dy } : { x: from.x + dx, y: from.y + dy });
      changed();
    };
    const stop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', stop);
    addEventListener('pointercancel', stop);
  };
  $('canvas').onkeydown = (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const el = e.target.closest('.el');
    if (!step || !el) return;
    e.preventDefault();
    sel = +el.dataset.n;
    const by = e.shiftKey ? 10 : 1;
    draft.items[sel].x += step[0] * by;
    draft.items[sel].y += step[1] * by;
    changed();
    $('canvas').querySelector(`[data-n="${sel}"]`)?.focus();
  };

  $('edpick').onchange = () => select(+$('edpick').value);
  $('item').onchange = (e) => {
    const i = draft.items[sel], { name, type, value, checked } = e.target;
    if (name === 'auto') i.color = checked ? '' : field('item', 'color').value;
    else i[name] = type === 'checkbox' ? checked : type === 'number' ? (value === '' ? i[name] : +value) : value;
    changed();
  };
  $('canvasprops').onchange = (e) => {
    const { name, type, value } = e.target;
    draft[name] = type === 'color' ? value : value === '' ? draft[name] : +value;
    changed();
  };

  function add(item) {
    if (draft.items.length >= MAX_ITEMS) return say(`Maksimal ${MAX_ITEMS} elemen.`, true);
    draft.items.push({ x: 20, y: 20, w: 160, h: 40, ...item });
    sel = draft.items.length - 1;
    changed();
  }
  $('addtext').onclick = () => add({ t: 'text', text: 'Teks baru', bold: true });
  $('addbox').onclick = () => add({ t: 'box', color: '#2346d8' });
  $('remitem').onclick = () => { draft.items.splice(sel, 1); sel = 0; changed(); };
  const layer = (by) => () => {
    const to = sel + by;
    if (to < 0 || to >= draft.items.length) return;
    [draft.items[sel], draft.items[to]] = [draft.items[to], draft.items[sel]];
    sel = to;
    changed();
  };
  $('up').onclick = layer(1);
  $('down').onclick = layer(-1);

  async function store(layout, message) {
    const target = current;
    target.data = (await api(`/api/v1/overlays/${target.id}`, 'PATCH', { layout })).data;
    dirty = false;
    say(message);
  }
  $('edsave').onclick = () => run(() => store(draft, 'Susunan tersimpan dan tampil di layar.'))();
  $('edoff').onclick = () => run(() => store(null, 'Overlay kembali ke gaya kartu biasa.'))();
  $('edreset').onclick = () => run(async () => {
    if (!(await ask('Susunan di editor diganti dengan susunan awal. Lanjut?'))) return;
    draft = defaultLayout();
    sel = 0;
    changed();
  })();
  // Kanvas baru bisa diukur setelah tab Tampilan terlihat.
  new ResizeObserver(() => draft && premium && draw()).observe($('canvas').parentNode);

  return {
    account(me) {
      premium = me.premium;
      $('edlocked').hidden = premium;
      $('edopen').hidden = !premium;
      $('accountid').value = me.id;
    },
    show(overlay) {
      if (!premium || (id === overlay.id && dirty)) return; // perubahan yang belum disimpan tidak ditimpa
      if (dirty) unsaved.set(id, draft);
      id = overlay.id;
      dirty = unsaved.has(id);
      draft = unsaved.get(id) || (overlay.data.layout ? cleanLayout(overlay.data.layout) : defaultLayout());
      unsaved.delete(id);
      sel = 0;
      update();
    },
  };
})();
const editorAccount = editor.account;
const editorShow = editor.show;
