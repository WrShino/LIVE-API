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
const DOTA_MEDAL = ['', 'Herald', 'Guardian', 'Crusader', 'Archon', 'Legend', 'Ancient', 'Divine', 'Immortal'];
const DAY = 86400000;

const clean = (v) => String(v ?? '').trim().slice(0, 60);
const need = (v, label) => { const s = clean(v); if (!s) throw fail(400, `${label} belum diisi.`); return s; };
const oneOf = (v, list, label) => { if (!list.includes(v)) throw fail(400, `${label} tidak valid.`); return v; };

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
  async function request(wait, url, opts = {}) {
    await wait();
    let res;
    try { res = await fetch(url, { ...opts, signal: AbortSignal.timeout(15000) }); }
    catch { throw fail(502, 'Sumber data tidak bisa dihubungi.'); }
    if (res.status === 429) throw fail(429, 'Sumber data membatasi request. Coba lagi beberapa menit.');
    if (res.status === 401 || res.status === 403) throw fail(400, 'Sumber data menolak akses. Hubungkan ulang; kalau tetap gagal, hubungi pengelola.');
    if (res.status === 404) throw fail(404, 'Akun tidak ditemukan. Periksa ejaannya.');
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
    const stars = level >= 136 ? level - 136 : r ? level - r.rankid_start : '';
    const starsMax = level >= 136 ? [25, 50, 100].find((max) => stars < max) : r && r.rankid_end - r.rankid_start;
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

  const ml = {
    label: 'Mobile Legends',
    locks: ['game', 'name', 'rank', 'stars', 'starsMax', 'info', ...(api.stats ? ['wins', 'losses'] : []), ...(api.stats && api.heroes ? ['heroPower'] : [])],
    every: 10000,
    credit: 'live.mangadx.biz.id. Game data © Moonton.',
    needsCode: true,
    enabled: !mlOff && !!(mlDirect.login && mlDirect.info),
    fields: [{ name: 'roleId', label: 'ID' }, { name: 'zoneId', label: 'Server' }, { name: 'vc', label: 'Kode dari surat game' }],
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
      const found = clean(i.steam).match(/^(?:.*\/(?:profiles|players)\/)?(\d{1,17})\/?$/);
      if (!found) throw fail(400, 'Isi angka Friend ID, SteamID64, atau link /profiles/….');
      const n = BigInt(found[1]);
      return { id: String(n > 76561197960265728n ? n - 76561197960265728n : n) };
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

  return {
    ml,
    pubg,
    dota,
    faceit,
    clashroyale: supercell('Clash Royale', 'api.clashroyale.com', keys.clashroyale, ['wins', 'losses'], (p) => ({
      rank: p.arena?.name || `${p.trophies} Piala`, wins: p.wins, losses: p.losses, info: `Piala ${p.trophies} · Terbaik ${p.bestTrophies}`,
    })),
    brawlstars: supercell('Brawl Stars', 'api.brawlstars.com', keys.brawlstars, ['wins'], (p) => ({
      rank: `${p.trophies} Piala`, wins: p['3vs3Victories'], info: `Terbaik ${p.highestTrophies}`,
    })),
  };
}

module.exports = { createProviders };
