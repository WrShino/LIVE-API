const { createHash } = require('crypto');
// Sumber rank otomatis. Tiap sumber: kolom yang diisi pengguna, lalu load() yang mengembalikan isi kartu.
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode, expose: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Tabel tingkat diambil dari Rone Arena (26 Des 2026); ambil ulang kalau Moonton mengubah tingkatan.
const RANKS = require('./ml-ranks.json');
// Nama tingkat aslinya dalam bahasa Mandarin.
const RANK_EN = {
  勇士: 'Warrior', 精英: 'Elite', 大师: 'Master', 宗师: 'Grandmaster', 史诗: 'Epic', 传奇: 'Legend',
  神话: 'Mythic', 百战神话: 'Mythical Honor', 荣耀神话: 'Mythical Immortal', 至尊神话: 'Mythical Glory',
};
const divisionOf = (level) => RANKS.find((x) => level >= x.rankid_start && level <= x.rankid_end);
// Selisih bintang antar dua level. Pindah divisi melewati posisi 0 bintang (5/5 menang jadi 1/5), jadi tidak ikut dihitung.
// Mythic ke atas (level 136+) bintangnya menyambung terus.
function starDelta(before, after) {
  const diff = after - before;
  const crossed = Math.min(before, after) < 136 && divisionOf(before) !== divisionOf(after);
  return crossed ? Math.sign(diff) * Math.max(1, Math.abs(diff) - 1) : diff;
}
const DOTA_MEDAL = ['', 'Herald', 'Guardian', 'Crusader', 'Archon', 'Legend', 'Ancient', 'Divine', 'Immortal'];
const DAY = 86400000;

const clean = (v) => String(v ?? '').trim().slice(0, 60);
const need = (v, label) => { const s = clean(v); if (!s) throw fail(400, `${label} belum diisi.`); return s; };
const oneOf = (v, list, label) => { if (!list.includes(v)) throw fail(400, `${label} tidak valid.`); return v; };

// Mode dengan pertandingan terbanyak; kalau seri, urutan daftarnya.
const mostPlayed = (modes, count) => modes.reduce((best, m) => (count(m) > count(best) ? m : best));

function createProviders({ keys = {}, userAgent, mlOff, mlDirect = {}, fetch }) {
  const cache = new Map();
  // Jeda antar request per sumber, dipakai bersama semua pengguna. shortcut: hitungan per proses; pindah ke Redis kalau server ditambah.
  const gate = (ms) => {
    let next = 0;
    return async () => {
      const now = Date.now();
      const at = Math.max(now, next);
      if (at - now > 20000) throw fail(429, 'Sedang ramai. Coba lagi sebentar lagi.');
      next = at + ms;
      if (at > now) await sleep(at - now);
    };
  };

  // Kesalahan dari sumber data tidak boleh berkode 401: dasbor akan mengira sesi kita habis.
  async function request(wait, url, { denied, missing, ...opts } = {}) {
    await wait();
    let res;
    try { res = await fetch(url, { ...opts, signal: AbortSignal.timeout(15000) }); }
    catch { throw fail(502, 'Sumber data tidak bisa dihubungi.'); }
    if (res.status === 429) throw fail(429, 'Sumber data membatasi request. Coba lagi beberapa menit.');
    if (res.status === 401 || res.status === 403) throw fail(400, denied || 'Sumber data menolak akses. Hubungkan ulang; kalau tetap gagal, hubungi pengelola.');
    if (res.status === 404) {
      const body = missing && await res.json().catch(() => null);
      throw fail(404, (body && missing(body)) || 'Akun tidak ditemukan. Periksa ejaannya.');
    }
    if (!res.ok) throw fail(502, `Sumber data menjawab ${res.status}.`);
    try { return await res.json(); } catch { throw fail(502, 'Jawaban sumber data rusak.'); }
  }
  async function cached(key, ttl, load) {
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return hit.value;
    const value = await load();
    if (cache.size >= 5000) cache.delete(cache.keys().next().value);
    cache.set(key, { value, until: Date.now() + ttl });
    return value;
  }
  const bearer = (key, extra) => ({ headers: { Authorization: `Bearer ${key}`, ...extra } });

  // ---------- Mobile Legends ----------
  const mlGate = gate(250);
  // Endpoint Moonton dipanggil seperti halaman web resminya: form, dengan token di header.
  async function moonton(url, { form, headers } = {}) {
    const json = await request(mlGate, url, {
      method: form ? 'POST' : 'GET',
      headers: {
        'User-Agent': userAgent,
        Origin: 'https://www.mobilelegends.com',
        Referer: 'https://www.mobilelegends.com/',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        ...headers,
      },
      body: form && String(new URLSearchParams(form)),
    });
    if (json.code !== 0) {
      // Hanya kode dan alasan dari Moonton: tanpa ID, kode surat, atau token.
      console.warn(`Moonton menolak ${new URL(url).pathname}: code=${json.code} msg=${String(json.msg ?? json.message ?? '').slice(0, 200)}`);
      throw fail(400, 'Mobile Legends menolak. Periksa ID, Server, dan kode; kalau sudah lama, hubungkan ulang.');
    }
    return json.data;
  }
  const referer = mlDirect.appId && mlDirect.actId ? `${mlDirect.appId}_${mlDirect.actId}` : 'academy';
  // Situs resmi mengirim token yang sama di dua header.
  const auth = (token) => ({ authorization: token, 'x-token': token, 'x-lang': 'en' });
  const api = {
    // Tanpa ML_SENDVC_URL pemain meminta kodenya sendiri di situs resmi.
    sendCode: mlDirect.sendVc
      ? (a) => moonton(mlDirect.sendVc, { form: { roleId: a.role_id, zoneId: a.zone_id, referer, type: 'web' } })
      : async () => { throw fail(400, 'Minta kode di www.mobilelegends.com (login dengan ID dan Server), lalu masukkan kodenya di sini tanpa login di sana.'); },
    login: (a, vc) => moonton(mlDirect.login, { form: { roleId: a.role_id, zoneId: a.zone_id, vc, referer, type: 'web' } }),
    info: (token) => moonton(mlDirect.info, {
      form: {},
      headers: { ...auth(token), ...(mlDirect.actId && { 'x-actid': mlDirect.actId }), ...(mlDirect.appId && { 'x-appid': mlDirect.appId }) },
    }),
    // shortcut: parameter belum dicocokkan dengan request asli; sesuaikan kalau Moonton menolak.
    heroes: mlDirect.heroes && ((token, sid) => {
      const url = new URL(mlDirect.heroes);
      url.search = new URLSearchParams({ sid, limit: 50 });
      return moonton(url.href, { headers: auth(token) });
    }),
    stats: mlDirect.stats && ((token) => moonton(mlDirect.stats, { headers: auth(token) })),
    // shortcut: parameter halaman belum dicocokkan dengan request asli; sesuaikan kalau Moonton menolak.
    matches: mlDirect.matches && ((token, sid, cursor) => {
      const url = new URL(mlDirect.matches);
      url.search = new URLSearchParams({ sid, limit: 20, ...(cursor && { last_cursor: cursor }) });
      return moonton(url.href, { headers: auth(token) });
    }),
  };
  const account = ({ roleId, zoneId }) => {
    const role_id = Number(roleId), zone_id = Number(zoneId);
    if (!Number.isInteger(role_id) || !Number.isInteger(zone_id) || role_id <= 0 || zone_id <= 0) throw fail(400, 'ID dan Server harus angka.');
    return { role_id, zone_id };
  };
  function mlRank(level) {
    const r = RANKS.find((x) => level >= x.rankid_start && level <= x.rankid_end);
    // NFKC mengubah angka romawi satu karakter jadi huruf biasa. Mythic ke atas tidak punya divisi.
    const name = r ? [RANK_EN[r.bigrank_name] || r.bigrank_name, r.minrank_name?.normalize('NFKC')].filter(Boolean).join(' ') : `Rank level ${level}`;
    // Mythic ke atas (level 136+): bintang dihitung terus. Di bawahnya: bintang dalam satu divisi.
    // Bintang penuh per divisi: Warrior 3, Elite dan Master 4, Grandmaster sampai Legend 5.
    const full = r && (r.bigrank_name === '勇士' ? 3 : r.rankid_end - r.rankid_start);
    const stars = level >= 136 ? level - 136 : r ? level - (r.rankid_end - full) : '';
    const starsMax = level >= 136 ? [25, 50, 100].find((max) => stars < max) : full;
    const icon = /^https:\/\/wsrv\.nl\//.test(r?.icon) ? r.icon.slice(0, 500) : '';
    return { name, icon, stars, starsMax: starsMax ?? '' };
  }

  // Menang/kalah satu season: sekali telusuri semua halaman, setelah itu cukup tambah match baru.
  const seasons = new Map();
  async function seasonRecord(token, sid, first) {
    const key = `${token}:${sid}`;
    const old = seasons.get(key);
    const rec = old ? { ...old } : { win: 0, lose: 0, last: 0 };
    let page = first, newest = rec.last;
    for (let n = 0; n < 100; n++) {
      const list = page.result || [];
      for (const m of list) {
        if (m.ts <= rec.last) continue;
        if (m.res === 1) rec.win++; else rec.lose++;
        newest = Math.max(newest, m.ts);
      }
      const reachedOld = list.some((m) => m.ts <= rec.last);
      const { hasNext, nextCursor } = page.pageInfo || {};
      if (reachedOld || hasNext === false) {
        rec.last = newest;
        if (seasons.size >= 1000) seasons.delete(seasons.keys().next().value);
        seasons.set(key, rec);
        return rec;
      }
      if (!nextCursor) break;
      page = await api.matches(token, sid, nextCursor);
    }
    return null; // riwayat tidak lengkap: jangan tampilkan angka yang salah
  }

  // Rank satu tingkat di atas nama ini, untuk simulator di dasbor.
  const nextRank = (name) => {
    const i = RANKS.findIndex((x) => mlRank(x.rankid_start).name === name);
    return i >= 0 && RANKS[i + 1] ? mlRank(RANKS[i + 1].rankid_start) : undefined;
  };

  const ml = {
    nextRank,
    label: 'Mobile Legends',
    locks: ['game', 'name', 'rank', 'stars', 'starsMax', 'info', ...(api.stats && api.heroes ? ['heroPower'] : [])],
    every: 10000,
    credit: 'live.mangadx.biz.id. Game data © Moonton.',
    needsCode: true,
    enabled: !mlOff && !!(mlDirect.login && mlDirect.info),
    fields: [{ name: 'roleId', label: 'ID' }, { name: 'zoneId', label: 'Server', beside: true }, { name: 'vc', label: 'Kode dari surat game' }],
    sendCode: (input) => api.sendCode(account(input)),
    // Nama akun untuk dikonfirmasi pemiliknya sebelum kode dikirim. Sumbernya pihak ketiga, tanpa foto profil.
    async check(input) {
      const { role_id, zone_id } = account(input);
      if (!mlDirect.nick) return { name: '' };
      const url = new URL(mlDirect.nick);
      url.search = new URLSearchParams({ id: role_id, server: zone_id });
      const r = await request(mlGate, url.href, { headers: { 'User-Agent': userAgent } });
      if (!r.success || !clean(r.name)) throw fail(404, 'Akun tidak ditemukan. Periksa ID dan Server.');
      return { name: clean(r.name), country: clean(r.country) };
    },
    // Kode hanya diteruskan sekali; yang disimpan token hasilnya.
    async connect(input) {
      const vc = Number(input.vc);
      if (!Number.isInteger(vc) || vc <= 0) throw fail(400, 'Kode harus angka.');
      const { jwt } = await api.login(account(input), vc);
      if (!jwt) throw fail(502, 'Jawaban sumber data rusak.');
      return { token: jwt };
    },
    async load({ token }) {
      const p = await api.info(token);
      const now = mlRank(p.rank_level);
      let record = {}, sid;
      if (api.stats) try {
        const s = await api.stats(token);
        if (s.sids?.length) sid = Math.max(...s.sids);
        if (s.tc >= s.wc) record = { wins: s.wc, losses: s.tc - s.wc };
      } catch { /* menang/kalah opsional */ }
      let recent = {};
      if (api.matches && sid) try {
        const first = await api.matches(token, sid); // tanpa cache: match baru tampil di penyegaran berikutnya
        const { result = [] } = first;
        const list = [...result].sort((a, b) => b.ts - a.ts);
        // Awal hari menurut WIB (UTC+7).
        const start = Math.floor((Date.now() / 1000 + 25200) / 86400) * 86400 - 25200;
        const day = list.filter((m) => m.ts >= start);
        const win = day.filter((m) => m.res === 1).length;
        const m = list[0];
        const season = await seasonRecord(token, sid, first).catch(() => null);
        // Kalau hitungan season gagal, angka keseluruhan akun disembunyikan supaya tidak tertukar.
        record = season ? { wins: season.win, losses: season.lose } : { wins: '', losses: '' };
        recent = {
          form: list.slice(0, 5).map((x) => (x.res === 1 ? 'M' : 'K')).reverse().join(''),
          last: m ? `${m.hid_e?.n || 'Hero'} ${m.k}/${m.d}/${m.a}${m.mvp === 1 ? ' · MVP' : ''}` : '',
          lastAt: m ? String(m.ts) : '',
          today: day.length ? `Hari ini: ${win} menang · ${day.length - win} kalah` : '',
        };
      } catch { /* riwayat match opsional */ }
      let hero = {};
      if (api.heroes && sid) try {
        const { result = [] } = await cached(`mh:${token}`, 60000, () => api.heroes(token, sid));
        const best = result.filter((h) => h.p > 0).sort((a, b) => b.p - a.p)[0];
        if (best) hero = { heroPower: `${best.p} (${best.hid_e?.n || 'Hero'})` };
      } catch { /* hero power opsional: isian lama dibiarkan */ }
      return {
        ...recent,
        ...hero,
        level: p.rank_level, // dipakai menghitung menang/kalah kalau riwayat tidak tersedia
        name: p.name, rank: now.name, rankIcon: now.icon, stars: now.stars, starsMax: now.starsMax, ...record,
        info: `${recent.lastAt !== undefined && record.wins !== '' ? `Season ${sid} · ` : ''}Tertinggi: ${mlRank(p.history_rank_level).name}`,
      };
    },
  };

  // ---------- PUBG (API resmi) ----------
  const pubgGate = gate(6500); // bawaan 10 request per menit
  const platforms = ['steam', 'kakao', 'psn', 'xbox', 'console'];
  const regions = ['pc-sea', 'pc-as', 'pc-krjp', 'pc-jp', 'pc-oc', 'pc-eu', 'pc-ru', 'pc-na', 'pc-sa', 'psn-as', 'psn-eu', 'psn-na', 'psn-oc', 'xbox-as', 'xbox-eu', 'xbox-na', 'xbox-oc', 'xbox-sa'];
  const modes = ['squad-fpp', 'squad', 'duo-fpp', 'duo', 'solo-fpp', 'solo'];
  const pubgGet = (shard, route) => request(pubgGate, `https://api.pubg.com/shards/${shard}${route}`, bearer(keys.pubg, { Accept: 'application/vnd.api+json' }));
  const pubg = {
    label: 'PUBG (PC/Konsol)',
    locks: ['game', 'name', 'rank', 'wins', 'losses', 'topGlobal', 'info'],
    every: 60000,
    enabled: !!keys.pubg,
    fields: [
      { name: 'username', label: 'Username (huruf besar/kecil berpengaruh)' },
      { name: 'platform', label: 'Platform', options: platforms },
      { name: 'region', label: 'Wilayah leaderboard', options: regions },
      { name: 'mode', label: 'Mode', options: modes },
    ],
    async connect(i) {
      return {
        username: need(i.username, 'Username'), platform: oneOf(i.platform, platforms, 'Platform'),
        region: oneOf(i.region, regions, 'Wilayah'), mode: oneOf(i.mode, modes, 'Mode'),
      };
    },
    async load({ username, platform, region, mode }) {
      const player = await cached(`p:${platform}:${username}`, DAY, async () => {
        const found = (await pubgGet(platform, `/players?filter[playerNames]=${encodeURIComponent(username)}`)).data?.[0];
        if (!found) throw fail(404, 'Akun tidak ditemukan. Periksa ejaannya.');
        return found;
      });
      const season = await cached(`s:${platform}`, DAY, async () =>
        (await pubgGet(platform, '/seasons')).data.find((s) => s.attributes.isCurrentSeason).id);
      const stats = await cached(`r:${player.id}:${mode}`, 55000, async () =>
        (await pubgGet(platform, `/players/${player.id}/seasons/${season}/ranked`)).data.attributes.rankedGameModeStats[mode]);
      let top;
      try {
        const board = await cached(`l:${region}:${mode}`, 2 * 3600000, async () =>
          (await pubgGet(region, `/leaderboards/${season}/${mode}`)).included || []);
        const me = board.find((x) => x.id === player.id);
        top = me ? `#${me.attributes.rank} ${region}` : 'Di luar top 500';
      } catch { top = ''; }
      return {
        name: player.attributes.name,
        rank: stats ? `${stats.currentTier.tier} ${stats.currentTier.subTier} (${stats.currentRankPoint} RP)` : 'Belum ada rank',
        ...(stats && { wins: stats.wins, losses: stats.roundsPlayed - stats.wins }),
        topGlobal: top,
        info: stats ? `${stats.roundsPlayed} match · KDA ${(+stats.kda).toFixed(2)}` : '',
      };
    },
  };

  // Friend ID, SteamID64, atau link /profiles/… menjadi ID akun.
  const steamAccount = (value) => {
    const found = clean(value).match(/^(?:.*\/(?:profiles|players)\/)?(\d{1,17})\/?$/);
    if (!found) throw fail(400, 'Isi angka Friend ID, SteamID64, atau link /profiles/….');
    const n = BigInt(found[1]);
    return String(n > 76561197960265728n ? n - 76561197960265728n : n);
  };

  // ---------- Dota 2 (OpenDota) ----------
  const dotaGate = gate(1100); // 60 request per menit tanpa kunci
  const dota = {
    label: 'Dota 2',
    locks: ['game', 'name', 'rank', 'stars', 'starsMax', 'wins', 'losses', 'topGlobal'],
    every: 60000,
    credit: 'Data dari OpenDota',
    enabled: true,
    fields: [{ name: 'steam', label: 'Friend ID Dota atau link profil Steam /profiles/…' }],
    async connect(i) {
      return { id: steamAccount(i.steam) };
    },
    async load({ id }) {
      const p = await cached(`d:${id}`, 55000, () => request(dotaGate, `https://api.opendota.com/api/players/${id}`));
      if (!p.profile) throw fail(404, 'Profil tidak terlihat. Nyalakan "Expose Public Match Data" di pengaturan Dota 2.');
      const wl = await cached(`dw:${id}`, 55000, () => request(dotaGate, `https://api.opendota.com/api/players/${id}/wl`));
      const medal = DOTA_MEDAL[Math.floor(p.rank_tier / 10)];
      const stars = p.rank_tier % 10;
      return {
        name: p.profile.personaname, rank: medal || 'Belum ada rank',
        stars: medal && stars ? stars : '', starsMax: medal && stars ? 5 : '',
        wins: wl.win, losses: wl.lose,
        topGlobal: p.leaderboard_rank ? `#${p.leaderboard_rank}` : '',
      };
    },
  };

  // ---------- CS2 (FACEIT, API resmi) ----------
  const faceitGate = gate(200);
  const faceitGet = (route) => request(faceitGate, `https://open.faceit.com/data/v4${route}`, bearer(keys.faceit));
  const faceit = {
    label: 'CS2 (FACEIT)',
    locks: ['game', 'name', 'rank', 'wins', 'losses', 'info'],
    every: 15000,
    credit: 'Data dari FACEIT',
    enabled: !!keys.faceit,
    fields: [{ name: 'nickname', label: 'Nickname FACEIT' }],
    async connect(i) { return { nickname: need(i.nickname, 'Nickname') }; },
    async load({ nickname }) {
      const p = await cached(`f:${nickname}`, 14000, () => faceitGet(`/players?nickname=${encodeURIComponent(nickname)}&game=cs2`));
      const cs2 = p.games?.cs2;
      if (!cs2) throw fail(404, 'Akun ini belum bermain CS2 di FACEIT.');
      let life = {};
      try { life = (await cached(`fs:${p.player_id}`, 14000, () => faceitGet(`/players/${encodeURIComponent(p.player_id)}/stats/cs2`))).lifetime || {}; }
      catch { /* statistik opsional */ }
      const matches = Number(life.Matches), wins = Number(life.Wins);
      return {
        name: p.nickname, rank: `Level ${cs2.skill_level}`,
        ...(matches >= wins && { wins, losses: matches - wins }),
        info: [`Elo ${cs2.faceit_elo}`, life['Average K/D Ratio'] && `K/D ${life['Average K/D Ratio']}`].filter(Boolean).join(' · '),
      };
    },
  };

  // ---------- Game Supercell (API resmi) ----------
  const scGate = gate(200);
  const supercell = (label, host, key, locks, toCard) => ({
    label,
    locks: ['game', 'name', 'rank', 'info', ...locks],
    every: 15000,
    credit: 'Tidak resmi dan tidak didukung Supercell',
    enabled: !!key,
    fields: [{ name: 'tag', label: 'Player tag (contoh #2PP0LQ)' }],
    async connect(i) {
      const tag = clean(i.tag).replace(/^#/, '').toUpperCase();
      if (!/^[0289PYLQGRJCUV]{3,14}$/.test(tag)) throw fail(400, 'Player tag tidak valid. Salin dari profil di dalam game.');
      return { tag };
    },
    async load({ tag }) {
      const p = await cached(`${host}:${tag}`, 14000, () => request(scGate, `https://${host}/v1/players/%23${tag}`, bearer(key)));
      return { name: p.name, ...toCard(p) };
    },
  });

  // ---------- Chess.com (API publik, tanpa kunci) ----------
  const chessGate = gate(300);
  const chessModes = ['rapid', 'blitz', 'bullet'];
  const chess = {
    label: 'Chess.com',
    locks: ['game', 'name', 'rank', 'wins', 'losses', 'info'],
    every: 60000,
    credit: 'Data dari Chess.com',
    enabled: true,
    fields: [{ name: 'username', label: 'Username Chess.com' }, { name: 'mode', label: 'Mode', options: ['auto', ...chessModes] }],
    async connect(i) {
      const username = need(i.username, 'Username');
      if (!/^[A-Za-z0-9_-]{2,30}$/.test(username)) throw fail(400, 'Username tidak valid.');
      return { username, mode: oneOf(i.mode || 'auto', ['auto', ...chessModes], 'Mode') };
    },
    async load({ username, mode }) {
      const stats = await cached(`ch:${username.toLowerCase()}`, 55000, () =>
        request(chessGate, `https://api.chess.com/pub/player/${username.toLowerCase()}/stats`, { headers: { 'User-Agent': userAgent } }));
      const played = (m) => { const r = stats[`chess_${m}`]?.record; return r ? r.win + r.loss + r.draw : 0; };
      if (mode === 'auto') mode = mostPlayed(chessModes, played);
      const { last, best, record } = stats[`chess_${mode}`] || {};
      return {
        name: username, rank: last ? `${last.rating} ${mode[0].toUpperCase()}${mode.slice(1)}` : 'Belum ada rating',
        wins: record?.win ?? '', losses: record?.loss ?? '',
        info: [record && `Seri ${record.draw}`, best && `Terbaik ${best.rating}`].filter(Boolean).join(' · '),
      };
    },
  };

  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

  // ---------- Lichess (API publik, tanpa kunci) ----------
  const lichessGate = gate(1000);
  const lichessModes = ['rapid', 'blitz', 'bullet', 'classical'];
  const lichess = {
    label: 'Lichess',
    locks: ['game', 'name', 'rank', 'wins', 'losses', 'info'],
    every: 60000,
    credit: 'Data dari Lichess',
    enabled: true,
    fields: [{ name: 'username', label: 'Username Lichess' }, { name: 'mode', label: 'Mode', options: ['auto', ...lichessModes] }],
    async connect(i) {
      const username = need(i.username, 'Username');
      if (!/^[A-Za-z0-9_-]{2,30}$/.test(username)) throw fail(400, 'Username tidak valid.');
      return { username, mode: oneOf(i.mode || 'auto', ['auto', ...lichessModes], 'Mode') };
    },
    async load({ username, mode }) {
      const p = await cached(`li:${username.toLowerCase()}`, 55000, () =>
        request(lichessGate, `https://lichess.org/api/user/${username}`, { headers: { 'User-Agent': userAgent } }));
      if (mode === 'auto') mode = mostPlayed(lichessModes, (m) => p.perfs?.[m]?.games || 0);
      const perf = p.perfs?.[mode];
      return {
        name: p.username || username, rank: perf?.games ? `${perf.rating} ${cap(mode)}` : 'Belum ada rating',
        wins: p.count?.win ?? '', losses: p.count?.loss ?? '',
        info: p.count ? 'Menang/kalah dari semua mode' : '',
      };
    },
  };

  // ---------- Apex Legends (apexlegendsstatus.com, tidak resmi) ----------
  const apexGate = gate(2100);
  const apexPlatforms = ['PC', 'PS4', 'X1'];
  const apex = {
    label: 'Apex Legends',
    locks: ['game', 'name', 'rank', 'topGlobal', 'info'],
    every: 60000,
    credit: 'Data dari apexlegendsstatus.com',
    enabled: !!keys.apex,
    fields: [{ name: 'player', label: 'Nama EA (bukan nama Steam)' }, { name: 'platform', label: 'Platform', options: apexPlatforms }],
    async connect(i) { return { player: need(i.player, 'Nama'), platform: oneOf(i.platform, apexPlatforms, 'Platform') }; },
    async load({ player, platform }) {
      const url = `https://api.apexlegendsstatus.com/bridge?${new URLSearchParams({ player, platform })}`;
      const { global: g } = await cached(`a:${platform}:${player}`, 55000, () => request(apexGate, url, { headers: { Authorization: keys.apex } }));
      if (!g) throw fail(404, 'Akun tidak ditemukan. Periksa ejaannya.');
      const r = g.rank;
      return {
        name: g.name, rank: r?.rankName ? `${r.rankName}${r.rankDiv ? ` ${r.rankDiv}` : ''} (${r.rankScore} RP)` : 'Belum ada rank',
        topGlobal: r?.ladderPosPlatform > 0 ? `#${r.ladderPosPlatform}` : '',
        info: g.level ? `Level ${g.level}` : '',
      };
    },
  };

  // ---------- Overwatch (OverFast, tidak resmi) ----------
  const owGate = gate(1000);
  const owRoles = ['tank', 'damage', 'support', 'open'];
  const owPlatforms = ['pc', 'console'];
  const owDivisions = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'master', 'grandmaster', 'champion', 'ultimate'];
  const overwatch = {
    label: 'Overwatch',
    locks: ['game', 'name', 'rank', 'info'],
    every: 60000,
    credit: 'Data dari OverFast, tidak didukung Blizzard',
    enabled: true,
    fields: [{ name: 'battletag', label: 'BattleTag', join: '#' }, { name: 'role', label: 'Peran', options: ['auto', ...owRoles] }, { name: 'platform', label: 'Platform', options: ['auto', ...owPlatforms] }],
    async connect(i) {
      const found = clean(i.battletag).match(/^([^#\-/?.\s]{2,16})#(\d{3,8})$/);
      if (!found) throw fail(400, 'BattleTag ditulis Nama#1234.');
      return { id: `${found[1]}-${found[2]}`, role: oneOf(i.role || 'auto', ['auto', ...owRoles], 'Peran'), platform: oneOf(i.platform || 'auto', ['auto', ...owPlatforms], 'Platform') };
    },
    async load({ id, role, platform }) {
      const p = await cached(`ow:${id}`, 55000, () =>
        request(owGate, `https://overfast-api.tekrop.fr/players/${encodeURIComponent(id)}/summary`, { headers: { 'User-Agent': userAgent } }));
      // Divisi makin tinggi makin baik; di dalam divisi, angka 1 di atas 5.
      const score = (x) => (x.r ? owDivisions.indexOf(x.r.division) * 10 - x.r.tier : -Infinity);
      const best = (platform === 'auto' ? owPlatforms : [platform])
        .flatMap((pf) => (role === 'auto' ? owRoles : [role]).map((ro) => ({ role: ro, r: p.competitive?.[pf]?.[ro] })))
        .reduce((a, b) => (score(b) > score(a) ? b : a));
      const { r } = best;
      return {
        name: p.username || id.split('-')[0], rank: r ? `${cap(r.division)} ${r.tier}` : 'Belum ada rank',
        info: !p.competitive ? 'Profil karier harus publik' : r || role !== 'auto' ? `Peran: ${cap(best.role)}` : '',
      };
    },
  };

  // ---------- Brawlhalla (API resmi) ----------
  const bhGate = gate(5000); // 180 request per 15 menit
  const brawlhalla = {
    label: 'Brawlhalla',
    locks: ['game', 'name', 'rank', 'wins', 'losses', 'info'],
    every: 60000,
    credit: 'Data dari Brawlhalla API',
    enabled: !!keys.brawlhalla,
    fields: [{ name: 'brawlhallaId', label: 'Brawlhalla ID (lihat profil di game)' }],
    async connect(i) {
      const id = clean(i.brawlhallaId);
      if (!/^\d{1,12}$/.test(id)) throw fail(400, 'Brawlhalla ID harus angka.');
      return { id };
    },
    async load({ id }) {
      const url = `https://api.brawlhalla.com/v1/player/stats?${new URLSearchParams({ brawlhalla_id: id, mode: 'ranked_1v1', api_key: keys.brawlhalla })}`;
      const p = await cached(`bh:${id}`, 55000, () => request(bhGate, url));
      return {
        name: p.name, rank: p.tier ? `${p.tier} (${p.rating})` : 'Belum ada rank',
        wins: p.wins ?? '', losses: p.games >= p.wins ? p.games - p.wins : '',
        info: p.peak_rating ? `Tertinggi: ${p.peak_rating}` : '',
      };
    },
  };

  // ---------- Deadlock (deadlock-api.com, komunitas) ----------
  const dlGate = gate(500);
  const dlGet = (route) => request(dlGate, `https://api.deadlock-api.com/v1${route}`, { headers: { 'User-Agent': userAgent } });
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];
  const deadlock = {
    label: 'Deadlock',
    locks: ['game', 'name', 'rank', 'info'],
    every: 60000,
    credit: 'Data dari deadlock-api.com',
    enabled: true,
    fields: [{ name: 'steam', label: 'Friend ID Steam atau link profil /profiles/…' }],
    async connect(i) { return { id: steamAccount(i.steam) }; },
    async load({ id }) {
      const r = await cached(`dl:${id}`, 55000, () => dlGet(`/players/${id}/rank`));
      // Nama tingkat diambil dari sumbernya karena bisa berubah tiap musim.
      const ranks = await cached('dl:ranks', DAY, () => dlGet('/assets/ranks'));
      let name = `Pemain ${id}`;
      try { name = (await cached(`dls:${id}`, DAY, () => dlGet(`/players/steam?account_ids=${id}`)))[0]?.personaname || name; }
      catch { /* nama Steam opsional */ }
      const tier = r.badge ? ranks.find((x) => x.tier === r.rank)?.name : '';
      return { name, rank: tier ? `${tier} ${ROMAN[r.subrank] || ''}`.trim() : 'Belum ada rank', info: '' };
    },
  };

  // Riot ID ditulis Nama#TAG.
  const riotId = (value) => {
    const found = clean(value).match(/^([^#/?]{3,16})#([^#/?.]{2,5})$/);
    if (!found) throw fail(400, 'Riot ID ditulis Nama#TAG, contoh: Pemain#SEA.');
    return { name: found[1].trim(), tag: found[2] };
  };
  const RIOT_ID = { name: 'riotId', label: 'Riot ID', join: '#' };

  // ---------- Valorant (HenrikDev, tidak resmi) ----------
  // Kuota HenrikDev berlaku per key, jadi tiap key punya antrean sendiri. '' = key pengelola.
  const valGates = new Map();
  const valLane = (key) => (key ? createHash('sha256').update(key).digest('hex').slice(0, 16) : '');
  const valGate = (lane) => valGates.get(lane) || valGates.set(lane, gate(2100)).get(lane); // kunci Basic: 30 request per menit
  const valKey = (value) => {
    const key = clean(value);
    if (!key && keys.valorant) return {};
    if (!key) throw fail(400, 'Key HenrikDev belum diisi.');
    if (!/^[\w-]{10,60}$/.test(key)) throw fail(400, 'Key HenrikDev tidak valid.');
    return { apiKey: key };
  };
  const valRegions = ['ap', 'kr', 'eu', 'na', 'latam', 'br'];
  const act = (s) => Number(String(s.season?.short).replace(/\D/g, '')) || 0; // e10a2 -> 102
  const valGet = (apiKey, path) => request(valGate(valLane(apiKey)), `https://api.henrikdev.xyz/valorant/${path}`, {
    headers: { Authorization: apiKey || keys.valorant },
    // Kode 23, 24, 25: akunnya ada, tapi HenrikDev belum punya data pertandingannya.
    missing: (body) => ([23, 24, 25].includes(body.errors?.[0]?.code) ? 'Akun ada, tapi datanya belum tersedia. Mainkan satu pertandingan (Deathmatch boleh), tunggu beberapa menit, lalu coba lagi.' : ''),
    ...(apiKey && { denied: 'Key HenrikDev Anda ditolak. Ambil key baru, lalu hubungkan ulang.' }),
  });
  const valorant = {
    label: 'Valorant',
    locks: ['game', 'name', 'rank', 'wins', 'losses', 'info'],
    every: 60000,
    credit: 'Tidak resmi dan tidak didukung Riot Games',
    enabled: true, // tanpa key pengelola pun streamer bisa memakai key sendiri
    fields: [RIOT_ID, { name: 'apiKey', label: `Key HenrikDev Anda${keys.valorant ? ' (boleh kosong)' : ''}, dari api.henrikdev.xyz/dashboard`, secret: true, optional: !!keys.valorant }],
    lane: ({ apiKey }) => valLane(apiKey),
    async connect(i) {
      const id = riotId(i.riotId), own = valKey(i.apiKey);
      // Wilayah dan platform dibaca dari akunnya, jadi streamer tidak perlu memilih.
      const { data } = await valGet(own.apiKey, `v2/account/${encodeURIComponent(id.name)}/${encodeURIComponent(id.tag)}`);
      const region = String(data?.region).toLowerCase();
      if (!valRegions.includes(region)) throw fail(400, 'Wilayah akun tidak terbaca. Mainkan satu pertandingan, lalu coba lagi.');
      const platforms = (data.platforms || []).map((p) => String(p).toLowerCase());
      // shortcut: akun yang main di PC dan konsol selalu memakai rank PC; beri pilihan lagi kalau ada yang memintanya.
      const platform = platforms.includes('console') && !platforms.includes('pc') ? 'console' : 'pc';
      return { ...id, region, platform, ...own };
    },
    async load({ name, tag, region, platform, apiKey }) {
      const lane = valLane(apiKey);
      const route = `${region}/${platform}/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`;
      const { data } = await cached(`v:${lane}:${route}`, 55000, () => valGet(apiKey, `v3/mmr/${route}`));
      const season = [...(data.seasonal || [])].sort((a, b) => act(b) - act(a))[0];
      const tier = data.current?.tier;
      return {
        name: data.account?.name || name,
        rank: tier?.id ? `${tier.name} (${data.current.rr} RR)` : 'Belum ada rank',
        wins: season?.wins ?? '', losses: season ? season.games - season.wins : '',
        info: data.peak?.tier?.name ? `Tertinggi: ${data.peak.tier.name}` : '',
      };
    },
  };

  // ---------- League of Legends dan TFT (API resmi Riot) ----------
  // Riot memberi satu kunci per game, dan PUUID hanya berlaku untuk kunci yang mengambilnya.
  const riotPlatforms = ['sg2', 'tw2', 'vn2', 'jp1', 'kr', 'oc1', 'na1', 'br1', 'la1', 'la2', 'euw1', 'eun1', 'tr1', 'ru', 'me1'];
  const riotGate = gate(1300); // kunci pribadi: 100 request per 2 menit
  const riot = (label, key, route, queues, note) => {
    const get = (host, path) => request(riotGate, `https://${host}.api.riotgames.com${path}`, { headers: { 'X-Riot-Token': key } });
    return {
      label,
      locks: ['game', 'name', 'rank', 'wins', 'losses', 'info'],
      every: 60000,
      credit: 'Tidak didukung oleh Riot Games',
      enabled: !!key,
      fields: [RIOT_ID, { name: 'platform', label: 'Server (sg2 = Asia Tenggara)', options: ['auto', ...riotPlatforms] }],
      async connect(i) {
        const { name, tag } = riotId(i.riotId);
        let platform = oneOf(i.platform || 'auto', ['auto', ...riotPlatforms], 'Server');
        // Data akun bisa dicari dari wilayah mana pun.
        const found = await get('asia', `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`);
        if (platform === 'auto') {
          const active = await get('asia', `/riot/account/v1/region/by-game/${route.split('/')[0]}/by-puuid/${encodeURIComponent(found.puuid)}`);
          platform = String(active.region).toLowerCase();
          if (!riotPlatforms.includes(platform)) throw fail(400, 'Server tidak terbaca. Pilih server secara manual.');
        }
        return { platform, puuid: found.puuid, name: found.gameName || name };
      },
      async load({ platform, puuid, name }) {
        const entries = await cached(`${route}:${platform}:${puuid}`, 55000, () => get(platform, `/${route}/${encodeURIComponent(puuid)}`));
        const e = queues.map((q) => entries.find((x) => x.queueType === q)).find(Boolean);
        if (!e) return { name, rank: 'Belum ada rank', wins: '', losses: '', info: '' };
        const top = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(e.tier);
        return {
          name, rank: `${e.tier[0]}${e.tier.slice(1).toLowerCase()}${top ? '' : ' ' + e.rank} (${e.leaguePoints} LP)`,
          wins: e.wins, losses: e.losses, info: note(e),
        };
      },
    };
  };

  return {
    ml,
    pubg,
    dota,
    faceit,
    chess,
    lichess,
    valorant,
    apex,
    overwatch,
    brawlhalla,
    deadlock,
    lol: riot('League of Legends', keys.lol, 'lol/league/v4/entries/by-puuid', ['RANKED_SOLO_5x5', 'RANKED_FLEX_SR'],
      (e) => (e.queueType === 'RANKED_FLEX_SR' ? 'Ranked Flex' : 'Ranked Solo/Duo')),
    tft: riot('Teamfight Tactics', keys.tft, 'tft/league/v1/by-puuid', ['RANKED_TFT'], () => 'Menang = peringkat 1'),
    clashofclans: supercell('Clash of Clans', 'api.clashofclans.com', keys.clashofclans, ['wins'], (p) => ({
      rank: p.leagueTier?.name || p.league?.name || `${p.trophies} Piala`, wins: p.attackWins,
      info: `Town Hall ${p.townHallLevel} · Piala ${p.trophies} · Terbaik ${p.bestTrophies}`,
    })),
    clashroyale: supercell('Clash Royale', 'api.clashroyale.com', keys.clashroyale, ['wins', 'losses'], (p) => ({
      rank: p.arena?.name || `${p.trophies} Piala`, wins: p.wins, losses: p.losses, info: `Piala ${p.trophies} · Terbaik ${p.bestTrophies}`,
    })),
    brawlstars: supercell('Brawl Stars', 'api.brawlstars.com', keys.brawlstars, ['wins'], (p) => ({
      rank: `${p.trophies} Piala`, wins: p['3vs3Victories'], info: `Terbaik ${p.highestTrophies}`,
    })),
  };
}

module.exports = { createProviders, starDelta };
