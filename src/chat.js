// Live chat untuk satu halaman overlay. Pesan hanya diteruskan, tidak disimpan.
// Semua dibaca server. TikTok: akun premium lewat Chromium (tiktok.js), lainnya lewat Euler Stream dengan key milik pengguna.
const { createTikTok } = require('./tiktok');
const fail = (message) => Object.assign(new Error(message), { statusCode: 400, expose: true });
const cut = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// Isian pengguna -> nama yang aman dipakai. Alamat YouTube disusun sendiri, jadi server tidak bisa disuruh membuka situs lain.
const CHANNELS = {
  youtube(input) {
    const rest = input.replace(/^(https?:\/\/)?(www\.|m\.)?/i, '');
    const video = rest.match(/^(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|live\/))([\w-]{11})(?:$|[?&/#])/i);
    if (video) return `https://www.youtube.com/watch?v=${video[1]}`;
    const channel = rest.match(/^(?:youtube\.com\/)?(channel\/UC[\w-]{22}|@?[\w.-]{3,30})(?:\/live)?\/?(?:\?.*)?$/i);
    if (!channel || /^youtu(\.be|be\.com)$/i.test(channel[1])) return '';
    const path = /^(channel\/|@)/.test(channel[1]) ? channel[1] : `@${channel[1]}`;
    return `https://www.youtube.com/${path}/live`;
  },
  tiktok: (input) => input.match(/^(?:(?:https?:\/\/)?(?:www\.)?tiktok\.com\/)?@?([\w.]{2,24})(?:\/live)?\/?(?:\?.*)?$/i)?.[1] || '',
  twitch: (input) => input.match(/^(?:(?:https?:\/\/)?(?:www\.)?twitch\.tv\/)?@?(\w{3,25})\/?(?:\?.*)?$/i)?.[1].toLowerCase() || '',
};
const FIELDS = { youtube: 'chatYoutube', tiktok: 'chatTiktok', twitch: 'chatTwitch' };
function checkChannel(platform, input) {
  if (input && !CHANNELS[platform](input)) throw fail(`Nama kanal ${platform} tidak dikenali. Tempel nama pengguna atau alamat kanalnya.`);
}

// ---------- Pembaca jawaban tiap platform ----------
function twitchLine(line) {
  const m = line.match(/^(?:@(\S+) )?:(\w+)!\S+ PRIVMSG #\w+ :(.*)$/);
  if (!m) return null;
  const tags = Object.fromEntries((m[1] || '').split(';').map((t) => t.split('=')));
  return { id: tags.id, name: tags['display-name'] || m[2], text: m[3].replace(/^\x01ACTION |\x01$/g, ''), color: /^#[0-9a-f]{6}$/i.test(tags.color) ? tags.color : '' };
}

function youtubePage(html) {
  const key = html.match(/"INNERTUBE_API_KEY":"([\w-]+)"/)?.[1];
  const version = html.match(/"INNERTUBE_CLIENT_VERSION":"([\d.]+)"/)?.[1];
  const at = html.indexOf('"liveChatRenderer":');
  // shortcut: kelanjutan pertama = "Top chat" bawaan YouTube; pilih "Live chat" kalau pesan tersaring jadi keluhan.
  const next = at >= 0 && !/"isReplay":true/.test(html) && html.slice(at, at + 5000).match(/"continuation":"([^"]+)"/)?.[1];
  return key && version && next ? { key, version, continuation: next } : null;
}

function youtubeChat(body) {
  const chat = body?.continuationContents?.liveChatContinuation;
  const next = chat?.continuations?.[0];
  const data = next?.invalidationContinuationData || next?.timedContinuationData;
  const messages = (chat?.actions || []).flatMap((a) => {
    const item = a.addChatItemAction?.item;
    const r = item?.liveChatTextMessageRenderer || item?.liveChatPaidMessageRenderer;
    if (!r) return [];
    const text = (r.message?.runs || []).map((run) => run.text ?? (run.emoji?.isCustomEmoji ? run.emoji.shortcuts?.[0] : run.emoji?.emojiId) ?? '').join('');
    return [{ id: r.id, name: r.authorName?.simpleText, text: [r.purchaseAmountText?.simpleText, text].filter(Boolean).join(' ') }];
  });
  return { messages, continuation: data?.continuation, wait: Math.min(5000, Math.max(2000, data?.timeoutMs || 0)) };
}

function tiktokChat(body) {
  return (body?.messages || []).filter((m) => m.type === 'WebcastChatMessage')
    .map(({ data: d = {} }) => ({ id: d.common?.msgId, name: d.user?.nickname || d.user?.uniqueId, text: d.comment || d.content }));
}

// ---------- Sambungan ----------
function createChat({ fetch, WebSocket, tiktok: browser = createTikTok() }) {
  // Tiap penyambung: run(kanal, kirim, status) -> stop(). Putus atau gagal disambung lagi sendiri.
  function socket(url, { open, message, closed }, status) {
    let ws, timer, stopped = false, tries = 0;
    const connect = () => {
      ws = new WebSocket(url);
      ws.addEventListener('open', () => open?.(ws));
      ws.addEventListener('message', (e) => { tries = 0; try { message(String(e.data), ws); } catch { /* pesan rusak dilewati */ } });
      ws.addEventListener('error', () => {}); // 'close' selalu menyusul
      ws.addEventListener('close', (e) => {
        if (stopped) return;
        const { text, wait } = closed?.(e.code) || {};
        status(text || 'terputus, menyambung lagi');
        timer = setTimeout(connect, wait || Math.min(60000, 2000 * 2 ** tries++));
      });
    };
    connect();
    return () => { stopped = true; clearTimeout(timer); ws.close(); };
  }

  const platforms = {
    twitch: (channel, send, status) => socket('wss://irc-ws.chat.twitch.tv:443', {
      open: (ws) => ['CAP REQ :twitch.tv/tags', `NICK justinfan${Math.floor(Math.random() * 80000) + 1000}`, `JOIN #${channel}`].forEach((c) => ws.send(c)),
      message: (data, ws) => data.split('\r\n').forEach((line) => {
        if (line.startsWith('PING')) return ws.send('PONG :tmi.twitch.tv');
        if (/ 366 /.test(line)) status('tersambung');
        const msg = twitchLine(line);
        if (msg) send(msg);
      }),
    }, status),

    tiktok: (user, send, status, { premium, eulerKey }) => {
      if (premium) return browser(user, send, status);
      if (!eulerKey) { status('isi API key Euler Stream di dasbor'); return () => {}; }
      return socket(`wss://ws.eulerstream.com?${new URLSearchParams({ uniqueId: user, apiKey: eulerKey })}`, {
        open: () => status('tersambung'),
        message: (data) => tiktokChat(JSON.parse(data)).forEach(send),
        closed: (code) => ({
          4404: { text: 'belum live', wait: 60000 }, 4005: { text: 'live selesai', wait: 60000 },
          4400: { text: 'nama pengguna ditolak', wait: 600000 }, 4401: { text: 'API key Euler ditolak', wait: 600000 },
          4403: { text: 'live ini dibatasi, tidak bisa dibaca', wait: 600000 }, 4429: { text: 'jatah Euler habis', wait: 300000 },
        })[code],
      }, status);
    },

    youtube: (url, send, status) => {
      let timer, stopped = false;
      const abort = new AbortController();
      const headers = { 'Accept-Language': 'en-US,en', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36', Cookie: 'SOCS=CAI' };
      const later = (fn, ms) => { if (!stopped) timer = setTimeout(fn, ms); };
      const get = (link, opts) => fetch(link, { ...opts, headers: { ...headers, ...opts?.headers }, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]) });
      // Cari live yang sedang jalan, lalu tarik chat terus sampai live selesai.
      const find = async () => {
        try {
          const res = await get(url);
          const page = res.ok && youtubePage(await res.text());
          if (!page) { status(res.ok ? 'belum live' : `YouTube menjawab ${res.status}`); return later(find, 60000); }
          status('tersambung');
          poll(page);
        } catch { status('tidak bisa dihubungi'); later(find, 30000); }
      };
      const poll = async ({ key, version, continuation }) => {
        try {
          const res = await get(`https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key=${key}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: version } }, continuation }),
          });
          const chat = youtubeChat(await res.json());
          if (stopped) return;
          chat.messages.forEach(send);
          if (chat.continuation) return later(() => poll({ key, version, continuation: chat.continuation }), chat.wait);
          status('live selesai');
        } catch { status('terputus, menyambung lagi'); }
        later(find, 15000);
      };
      find();
      return () => { stopped = true; abort.abort(); clearTimeout(timer); };
    },
  };

  // Satu ruang per overlay, dipakai bersama oleh OBS dan pratinjau. Tidak ada penonton = tidak ada sambungan.
  const rooms = new Map();
  const emit = (room, event) => { for (const res of room.viewers) res.write(`data: ${JSON.stringify(event)}\n\n`); };

  function start(room, data) {
    room.status = {};
    room.recent = [];
    const seen = new Set();
    let live = true;
    const stops = Object.entries(FIELDS).flatMap(([platform, field]) => {
      const channel = data[field] && CHANNELS[platform](data[field]);
      if (!channel) return [];
      const status = (text) => {
        if (!live || room.status[platform] === text) return;
        room.status[platform] = text;
        emit(room, { status: room.status });
      };
      status('menyambung');
      return platforms[platform](channel, ({ id, name, text, color }) => {
        if (!live || !cut(text, 200) || (id && seen.has(id))) return;
        if (id) seen.add(id);
        if (seen.size > 500) seen.delete(seen.values().next().value);
        const msg = { platform, name: cut(name, 40) || 'penonton', text: cut(text, 200), ...(color && { color }) };
        room.recent = [...room.recent, msg].slice(-15);
        emit(room, { msg });
      }, status, room.auth);
    });
    room.stop = () => { live = false; stops.forEach((stop) => stop()); };
    room.key = keyOf(data, room.auth);
  }
  // Semua yang menentukan sambungan; berubah = sambung ulang.
  const keyOf = (data, auth) => JSON.stringify([...Object.values(FIELDS).map((k) => data[k] || ''), auth]);
  const hello = (room) => ({ hello: true, recent: room.recent, status: room.status });

  return {
    size: (id) => rooms.get(id)?.viewers.size || 0,
    join(id, data, res, auth = {}) {
      let room = rooms.get(id);
      if (!room) { rooms.set(id, room = { viewers: new Set(), auth, data }); start(room, data); }
      room.viewers.add(res);
      res.write(`data: ${JSON.stringify(hello(room))}\n\n`);
    },
    leave(id, res) {
      const room = rooms.get(id);
      if (!room?.viewers.delete(res) || room.viewers.size) return;
      room.stop();
      rooms.delete(id);
    },
    // Kanal atau key diganti dari dasbor: sambung ulang, penonton yang terbuka tidak perlu dimuat ulang.
    update(id, data = rooms.get(id)?.data, auth = rooms.get(id)?.auth) {
      const room = rooms.get(id);
      if (!room) return;
      room.data = data;
      if (room.key === keyOf(data, auth)) return;
      room.stop();
      room.auth = auth;
      start(room, data);
      emit(room, hello(room));
    },
    sample(id) {
      const room = rooms.get(id);
      if (room) Object.keys(FIELDS).forEach((platform) => emit(room, { msg: { platform, name: 'PenontonContoh', text: 'Ini contoh pesan chat' } }));
    },
    drop(id) {
      const room = rooms.get(id);
      if (!room) return;
      rooms.delete(id);
      room.stop();
      room.viewers.forEach((res) => res.end());
    },
    close() { [...rooms.keys()].forEach((id) => this.drop(id)); },
  };
}

module.exports = { createChat, checkChannel, CHANNELS, FIELDS, twitchLine, youtubePage, youtubeChat };
