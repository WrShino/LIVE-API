// Tampilan buatan sendiri (premium). Memakai api, run, say, ask, current, showEmpty dari app.js saat dijalankan.
const editor = (() => {
  const $ = (id) => document.getElementById(id);
  const make = (tag, props) => Object.assign(document.createElement(tag), props);
  // Contoh isi untuk data yang masih kosong, supaya pratinjaunya tetap terlihat.
  const SAMPLE = { name: 'NamaAnda', game: 'Mobile Legends', rank: 'Mythical Honor', stars: '34', starsMax: '50', wins: '188', losses: '91', last: '+1 bintang', today: '3 menang',
    sessWin: '5', sessLose: '1', streak: '4', heroPower: '1460', topGlobal: '#120', info: 'Catatan', counters: ['Khufra', 'Saber'] };
  let premium = false, id, draft, dirty = false, target;
  const unsaved = new Map(); // overlayId -> draf yang belum disimpan

  for (const [value, [label]] of Object.entries(FONTS)) $('tplfont').append(new Option(label, value));
  const fills = Object.entries(FILLS).map(([code, [, label]]) => {
    const button = make('button', { type: 'button', className: 'quiet', textContent: label });
    button.onclick = () => {
      // Sisipkan di tempat kursor pada kotak teks yang terakhir dipakai.
      const fallback = document.querySelector(draft.mode === 'code' ? '#tplhtml' : '#tpllines input');
      const box = target?.isConnected && !target.closest('[hidden]') ? target : fallback;
      if (!box) return;
      box.setRangeText(`%${code}%`, box.selectionStart, box.selectionEnd, 'end');
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.focus();
    };
    return button;
  });
  $('tplfills').replaceChildren(...fills.slice(0, 5));
  $('tplmore').replaceChildren(...fills.slice(5));
  $('tplpick').replaceChildren(...TEMPLATES.map(([name, lines]) => {
    const button = make('button', { type: 'button', className: 'quiet', textContent: name });
    button.onclick = () => { Object.assign(draft, { mode: 'simple', lines: lines.map((l) => ({ ...l })) }); changed(true); };
    return button;
  }));

  const data = () => Object.fromEntries(Object.entries({ ...SAMPLE, ...current.data, name: current.data.nameAs || current.data.name }).map(([k, v]) => [k, v?.length ? v : SAMPLE[k] ?? v]));

  function preview() {
    const doc = customDoc(draft, data());
    const stage = $('tplstage'), frame = $('tplframe');
    showCustom(frame, doc);
    const scale = stage.clientWidth ? Math.min(1, (stage.clientWidth - 20) / doc.w) : 1;
    frame.style.transform = `scale(${scale})`;
    stage.style.height = `${Math.ceil(doc.h * scale) + 20}px`;
    const bad = draft.mode === 'code' && forbidden(draft.html);
    $('tplwarn').textContent = bad ? `"${bad}" tidak diizinkan. Hapus dulu supaya bisa disimpan.` : '';
  }

  function lineRow(l, n) {
    const row = make('div', { className: 'tplline' });
    const text = make('input', { value: l.text, maxLength: 80, ariaLabel: `Isi baris ${n + 1}` });
    const size = make('select', { ariaLabel: `Ukuran baris ${n + 1}` });
    size.append(new Option('Kecil', 'kecil'), new Option('Sedang', 'sedang'), new Option('Besar', 'besar'));
    size.value = l.size;
    const remove = make('button', { type: 'button', className: 'quiet', textContent: '✕', ariaLabel: `Hapus baris ${n + 1}` });
    text.oninput = () => { l.text = text.value; changed(); };
    size.onchange = () => { l.size = size.value; changed(); };
    remove.onclick = () => { draft.lines.splice(n, 1); changed(true); };
    row.append(text, size, remove);
    return row;
  }

  function panel() {
    const code = draft.mode === 'code';
    document.querySelector(`[name=tplmode][value=${draft.mode}]`).checked = true;
    $('tplsimple').hidden = code;
    $('tplcode').hidden = !code;
    $('tpllines').replaceChildren(...draft.lines.map(lineRow));
    for (const k of ['bg', 'fg', 'accent', 'opacity', 'radius', 'font', 'align']) $(`tpl${k}`).value = draft[k];
    for (const k of ['html', 'css', 'w', 'h']) $(`tpl${k}`).value = draft[k];
  }

  function changed(redraw) {
    dirty = true;
    if (redraw) panel();
    preview();
  }

  for (const k of ['bg', 'fg', 'accent', 'opacity', 'radius', 'font', 'align', 'html', 'css', 'w', 'h']) {
    $(`tpl${k}`).oninput = () => { draft[k] = $(`tpl${k}`).value; changed(); };
  }
  const starter = () => Object.assign(draft, { html: STARTER_HTML, css: STARTER_CSS, w: 400, h: 220 });
  $('tplmode').onchange = (e) => {
    draft.mode = e.target.value;
    if (draft.mode === 'code' && !draft.html) starter(); // tidak mulai dari kotak kosong
    changed(true);
  };
  $('tplreset').onclick = () => run(async () => {
    if (!(await ask('HTML dan CSS Anda diganti dengan contoh awal. Lanjut?'))) return;
    starter();
    changed(true);
  })();
  $('tpladd').onclick = () => {
    if (draft.lines.length >= 12) return say('Maksimal 12 baris.', true);
    draft.lines.push({ text: '', size: 'sedang', color: '' });
    changed(true);
    $('tpllines').lastChild.querySelector('input').focus();
  };
  $('studio').addEventListener('focusin', (e) => { if (e.target.matches('#tpllines input, #tplhtml')) target = e.target; });

  async function store(custom, message) {
    const overlay = current;
    overlay.data = (await api(`/api/v1/overlays/${overlay.id}`, 'PATCH', { custom, layout: null })).data;
    dirty = false;
    say(message);
  }
  $('tplsave').onclick = () => run(async () => {
    if (draft.mode === 'code' && !$('tplagree').checked) return say('Centang persetujuan ketentuan dulu.', true);
    await store({ ...draft, agreed: $('tplagree').checked }, 'Tersimpan dan tampil di layar.');
  })();
  $('tploff').onclick = () => run(() => store(null, 'Overlay kembali ke gaya kartu biasa.'))();
  // Pratinjau baru bisa diukur setelah tab Tampilan terlihat.
  new ResizeObserver(() => draft && premium && preview()).observe($('tplstage'));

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
      draft = unsaved.get(id) || cleanCustom(overlay.data.custom);
      unsaved.delete(id);
      $('tplagree').checked = draft.mode === 'code' && !dirty;
      panel();
      preview();
    },
  };
})();
const editorAccount = editor.account;
const editorShow = editor.show;
