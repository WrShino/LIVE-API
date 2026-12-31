// Pembaca chat TikTok LIVE buatan sendiri: Chromium tanpa layar membuka halaman live publik, lalu kita membaca data
// yang memang diterima halaman itu. Tanda tangan permintaan dibuat oleh halaman TikTok sendiri, tidak dipalsukan.
// Kalau TikTok meminta verifikasi (captcha), kita berhenti dan memberi tahu; tidak dilewati.
const zlib = require('zlib');

// ---------- Protobuf secukupnya: hanya field yang dipakai ----------
function varint(buf, at) {
  let value = 0n, shift = 0n, byte;
  do {
    if (at >= buf.length || shift > 63n) throw new Error('data rusak');
    byte = buf[at++];
    value |= BigInt(byte & 127) << shift;
    shift += 7n;
  } while (byte & 128);
  return [value, at];
}

// -> { nomorField: [nilai, ...] }; angka jadi BigInt, teks/pesan jadi Buffer.
function fields(buf) {
  const out = {};
  for (let at = 0; at < buf.length;) {
    let tag, value;
    [tag, at] = varint(buf, at);
    const wire = Number(tag & 7n);
    if (wire === 0) [value, at] = varint(buf, at);
    else if (wire === 2) {
      let length;
      [length, at] = varint(buf, at);
      if (at + Number(length) > buf.length) throw new Error('data rusak');
      value = buf.subarray(at, at += Number(length));
    } else if (wire === 1 || wire === 5) { at += wire === 1 ? 8 : 4; continue; } else throw new Error('data rusak');
    (out[tag >> 3n] ||= []).push(value);
  }
  return out;
}
const str = (v) => v?.[0]?.toString('utf8') || '';
const sub = (v) => (v?.[0] ? fields(v[0]) : {});

// ProtoMessageFetchResult: messages=1 { method=1, payload=2 }. WebcastChatMessage: common=1 { msgId=2 }, user=2 { nickname=3, uniqueId=38 }, comment=3.
function chatFromResult(buf) {
  return (fields(buf)[1] || []).map(fields).filter((m) => str(m[1]) === 'WebcastChatMessage' && m[2]).map((m) => {
    const chat = fields(m[2][0]), user = sub(chat[2]);
    return { id: String(sub(chat[1])[2]?.[0] || ''), name: str(user[3]) || str(user[38]), text: str(chat[3]) };
  });
}

// Bingkai WebSocket (WebcastPushFrame): payloadType=7, payload=8, biasanya dimampatkan gzip.
function chatFromFrame(buf) {
  const frame = fields(buf);
  if (str(frame[7]) !== 'msg' || !frame[8]) return [];
  const body = frame[8][0];
  return chatFromResult(body[0] === 0x1f && body[1] === 0x8b ? zlib.gunzipSync(body, { maxOutputLength: 4_000_000 }) : body);
}

// ---------- Browser ----------
const launchChromium = () => require('playwright-core').chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });

// Satu Chromium untuk semua, satu halaman per live. shortcut: dibatasi `max` live serentak karena tiap halaman memakan ratusan MB.
function createTikTok({ launch = launchChromium, max = 3, waitMs = 45000 } = {}) {
  let browser, active = 0;
  const open = () => {
    browser ||= launch().then((b) => { b.on?.('disconnected', () => { browser = undefined; }); return b; }, (e) => { browser = undefined; throw e; });
    return browser;
  };

  return function watch(user, send, status) {
    if (active >= max) { status('server sedang penuh untuk TikTok'); return () => {}; }
    active++;
    let context, timer, stopped = false;
    const retry = (text, wait) => {
      if (stopped) return;
      status(text);
      clearTimeout(timer);
      context?.close().catch(() => {});
      context = undefined;
      timer = setTimeout(start, wait);
    };
    async function start() {
      let mine;
      try {
        mine = await (await open()).newContext({ locale: 'en-US', viewport: { width: 1280, height: 720 } });
      } catch { return retry('Chromium di server tidak bisa dijalankan', 300000); }
      if (stopped) return mine.close().catch(() => {});
      context = mine;
      let got = false;
      // Diam lama = live selesai atau sambungan putus: muat ulang.
      const alive = (ms) => { clearTimeout(timer); timer = setTimeout(silent, ms); };
      const silent = async () => {
        const captcha = !got && await page?.$('[id*="captcha"], [class*="captcha"]').catch(() => null);
        if (mine !== context) return;
        if (captcha) return retry('TikTok meminta verifikasi, chat tidak bisa dibaca', 600000);
        retry(got ? 'terputus, menyambung lagi' : 'belum live, atau TikTok tidak memberi chat', got ? 5000 : 60000);
      };
      const read = (decode, buf) => {
        if (mine !== context) return;
        let chats;
        try { chats = decode(buf); } catch { return; /* bingkai lain atau rusak */ }
        got = true;
        status('tersambung');
        alive(120000);
        chats.forEach(send);
      };
      let page;
      try {
        page = await mine.newPage();
        // Video dan gambar tidak diperlukan.
        await page.route('**/*', (route) => (['image', 'media', 'font'].includes(route.request().resourceType()) || /\.(flv|m3u8|ts)(\?|$)/.test(route.request().url()) ? route.abort() : route.fallback()));
        page.on('websocket', (ws) => {
          if (ws.url().includes('/webcast/')) ws.on('framereceived', ({ payload }) => typeof payload !== 'string' && read(chatFromFrame, payload));
        });
        page.on('response', (res) => {
          if (res.url().includes('/webcast/im/fetch') && res.ok()) res.body().then((body) => read(chatFromResult, body), () => {});
        });
        alive(waitMs);
        await page.goto(`https://www.tiktok.com/@${user}/live`, { waitUntil: 'domcontentloaded', timeout: waitMs });
      } catch { if (mine === context) retry('TikTok tidak bisa dibuka', 60000); }
    }
    start();
    return () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      context?.close().catch(() => {});
      if (--active === 0) { browser?.then((b) => b.close()).catch(() => {}); browser = undefined; }
    };
  };
}

module.exports = { createTikTok, chatFromResult, chatFromFrame };
