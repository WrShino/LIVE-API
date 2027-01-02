const assert = require('assert');
const crypto = require('crypto');
const { openDb } = require('./src/db');
const { buildApp } = require('./src/app');
const { loadConfig } = require('./src/config');
const { createProviders } = require('./src/providers');
const { registerCommands } = require('./src/discord');
const keyPair = crypto.generateKeyPairSync('ed25519');

// Mobile Legends: semua request langsung ke Moonton
async function testDirect() {
  assert.throws(() => loadConfig({ DATABASE_URL: 'mysql://x', APP_SECRET: 'x', ML_INFO_URL: 'http://a.test' }), /ML_INFO_URL/);
  const calls = [];
  const fetch = async (url, opts) => {
    calls.push({ url, ...opts });
    const data = url.endsWith('/login') ? { jwt: 't' } : url.endsWith('/info') ? { name: 'A', rank_level: 136, history_rank_level: 1 } : {};
    return Response.json({ code: 0, data });
  };
  const { ml } = createProviders({ fetch, mlDirect: { sendVc: 'https://m.test/sendVc', login: 'https://m.test/login', info: 'https://m.test/info', actId: '7' } });
  const manual = createProviders({ fetch, mlDirect: { login: 'https://m.test/login', info: 'https://m.test/info' } }).ml;
  await assert.rejects(manual.sendCode({ roleId: '1', zoneId: '2' }), /mobilelegends/);
  await ml.sendCode({ roleId: '1', zoneId: '2' });
  const sent = calls.pop();
  assert.deepStrictEqual([sent.url, sent.method, sent.body], ['https://m.test/sendVc', 'POST', 'roleId=1&zoneId=2&referer=academy&type=web']);
  const card = await ml.load(await ml.connect({ roleId: '1', zoneId: '2', vc: '9' }));
  const nick = (body) => createProviders({ fetch: async (url) => Response.json(url === 'https://n.test/ml?id=1&server=2' ? body : {}), mlDirect: { nick: 'https://n.test/ml' } }).ml;
  assert.deepStrictEqual(await nick({ success: true, name: 'arxy', country: 'Indonesia' }).check({ roleId: '1', zoneId: '2' }), { name: 'arxy', country: 'Indonesia' });
  await assert.rejects(nick({ success: false }).check({ roleId: '1', zoneId: '2' }), /tidak ditemukan/);
  assert.deepStrictEqual(await ml.check({ roleId: '1', zoneId: '2' }), { name: '' });
  assert.deepStrictEqual([card.rank, card.stars, card.info, card.wins], ['Mythic', 0, 'Tertinggi: Warrior III', undefined]);
  assert.deepStrictEqual(calls.map((c) => c.url), ['https://m.test/login', 'https://m.test/info']);
  assert.strictEqual(calls[0].body, 'roleId=1&zoneId=2&vc=9&referer=academy&type=web');
  const withMatches = createProviders({
    fetch: async (url) => Response.json({ code: 0, data: url.includes('/info') ? { name: 'A', rank_level: 1, history_rank_level: 1 }
      : url.includes('/stats') ? { sids: [3, 4], wc: 100, tc: 200 }
        : { result: [{ res: 1, ts: 2 }, { res: 0, ts: 1 }, { res: 1, ts: 3 }], pageInfo: { hasNext: false } } }),
    mlDirect: { login: 'https://m.test/login', info: 'https://m.test/info', stats: 'https://m.test/stats', matches: 'https://m.test/matches' },
  }).ml;
  const season = await withMatches.load({ token: 't' });
  assert.deepStrictEqual([season.wins, season.losses], [2, 1]);
  assert.deepStrictEqual([calls[1].headers.authorization, calls[1].headers['x-token'], calls[1].headers['x-actid']], ['t', 't', '7']);

  // Hero power: diambil dari hero dengan power tertinggi; kalau gagal, isian lama tidak disentuh.
  let heroDown = false;
  const withHeroes = () => createProviders({
    fetch: async (url) => {
      if (url.includes('/heroes')) {
        if (heroDown) return new Response('', { status: 500 });
        assert(url.endsWith('?sid=4&limit=50'), url);
        return Response.json({ code: 0, data: { result: [{ p: 900, hid_e: { n: 'Layla' } }, { p: 1460, hid_e: { n: 'Fanny' } }] } });
      }
      return Response.json({ code: 0, data: url.includes('/info') ? { name: 'A', rank_level: 1, history_rank_level: 1 } : { sids: [3, 4] } });
    },
    mlDirect: { login: 'https://m.test/login', info: 'https://m.test/info', stats: 'https://m.test/stats', heroes: 'https://m.test/heroes' },
  }).ml;
  assert.strictEqual((await withHeroes().load({ token: 't' })).heroPower, '1460 (Fanny)');
  heroDown = true;
  assert(!('heroPower' in await withHeroes().load({ token: 't' })));
  assert.strictEqual(fromHarUrl('https://m.test/heroes/frequent?sid=4'), 'https://m.test/heroes/frequent');
}

const fromHarUrl = (url) => require('./scripts/ml-har').fromHar({ log: { entries: [
  { request: { url, method: 'GET', headers: [{ name: 'x-token', value: 't' }] } }] } }).ML_HEROES_URL;

const base = 'http://app.test';
const config = {
  contact: 'halo@app.test', discordPublicKey: keyPair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'), baseUrl: base, secret: 'x'.repeat(40), trustProxy: false, devLogin: false,
  oauth: { google: { id: 'gid', secret: 's' }, discord: {} },
  keys: { pubg: 'k', faceit: 'k', clashroyale: 'k', brawlstars: 'k', clashofclans: 'k', valorant: 'k', lol: 'k', tft: 'k', apex: 'k', brawlhalla: 'k' },
  mlDirect: { sendVc: 'https://m.test/sendVc', login: 'https://m.test/login', info: 'https://m.test/info', stats: 'https://m.test/stats' },
  mail: { key: 'k', from: 'a@app.test' },
};
let lastCode;
let who = 'u1';
let mlLevel = 113, mlDown = false, statsDown = false;
const fakeFetch = async (url, opts) => {
  const ok = (data) => Response.json(data);
  const ml = (data) => ok({ code: 0, data });
  if (url.includes('api.resend.com')) { lastCode = JSON.parse(opts.body).text.match(/\d{6}/)[0]; return ok({ id: 'm' }); }
  if (url.includes('oauth2.googleapis.com/token')) return ok({ access_token: 'a' });
  if (url.includes('openidconnect')) return ok({ sub: who, name: 'Sari ' + who });
  if (mlDown && url.includes('m.test')) return new Response('', { status: 401 });
  if (url.includes('/sendVc')) return ml({});
  if (url.includes('m.test/login')) return ml({ jwt: 'token-rahasia' });
  if (url.includes('m.test/info')) return ml({ name: 'Sari ML', rank_level: mlLevel, history_rank_level: 170 });
  if (url.includes('m.test/stats')) return statsDown ? ml({}) : ml({ wc: 188, tc: 279 });
  if (url.endsWith('/wl')) return ok({ win: 10, lose: 4 });
  if (url.includes('opendota')) return ok({ profile: { personaname: 'Dendi' }, rank_tier: 53 });
  if (url.includes('playerNames')) return ok({ data: [{ id: 'a1', attributes: { name: 'Budi' } }] });
  if (url.includes('/seasons') && url.includes('/ranked')) return ok({ data: { attributes: { rankedGameModeStats: { squad: { currentTier: { tier: 'Gold', subTier: '2' }, currentRankPoint: 1700, roundsPlayed: 20, wins: 3, kda: 2.5 } } } } });
  if (url.endsWith('/seasons')) return ok({ data: [{ id: 's1', attributes: { isCurrentSeason: true } }] });
  if (url.includes('/leaderboards/')) return ok({ included: [{ id: 'a1', attributes: { rank: 7 } }] });
  if (url.includes('faceit') && url.includes('/stats/')) return ok({ lifetime: { Matches: '30', Wins: '18', 'Average K/D Ratio': '1.2' } });
  if (url.includes('faceit')) return ok({ player_id: 'p1', nickname: 'Ace', games: { cs2: { skill_level: 8, faceit_elo: 1600 } } });
  if (url.includes('clashroyale')) return ok({ name: 'Raja', arena: { name: 'Arena 15' }, trophies: 6000, bestTrophies: 6500, wins: 5, losses: 2 });
  if (url.includes('brawlstars')) return ok({ name: 'Bintang', trophies: 900, highestTrophies: 950, '3vs3Victories': 40 });
  if (url.includes('clashofclans')) return ok({ name: 'Kepala', townHallLevel: 15, trophies: 5000, bestTrophies: 5500, attackWins: 9, leagueTier: { name: 'Legend League' } });
  if (url.includes('chess.com')) return ok({ chess_blitz: { last: { rating: 1500 }, best: { rating: 1600 }, record: { win: 7, loss: 3, draw: 1 } } });
  if (url.includes('henrikdev') && url.includes('/account/')) return ok({ data: { region: 'ap', platforms: ['PC'] } });
  if (url.includes('henrikdev')) return ok({ data: { account: { name: 'Jett' }, current: { tier: { id: 18, name: 'Diamond 1' }, rr: 40 }, peak: { tier: { name: 'Ascendant 1' } },
    seasonal: [{ season: { short: 'e9a3' }, wins: 1, games: 2 }, { season: { short: 'e10a1' }, wins: 12, games: 20 }] } });
  if (url.includes('/region/by-game/')) return ok({ region: 'SG2' });
  if (url.includes('/by-riot-id/')) return ok({ puuid: 'pu1', gameName: 'Faker' });
  if (url.includes('/lol/league/')) return ok([{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', leaguePoints: 30, wins: 11, losses: 9 }]);
  if (url.includes('/tft/league/')) return ok([]);
  if (url.includes('lichess.org')) return ok({ username: 'Magnus', perfs: { rapid: { rating: 2100, games: 40 } }, count: { win: 30, loss: 8 } });
  if (url.includes('apexlegendsstatus')) return ok({ global: { name: 'Wraith', level: 300, rank: { rankName: 'Diamond', rankDiv: 2, rankScore: 11000, ladderPosPlatform: -1 } } });
  if (url.includes('overfast')) return ok({ username: 'Mercy', competitive: { pc: { support: { division: 'platinum', tier: 3 } }, console: null } });
  if (url.includes('api.brawlhalla.com')) return ok({ name: 'Bodvar', tier: 'Gold 4', rating: 1600, peak_rating: 1700, wins: 40, games: 90 });
  if (url.includes('deadlock-api') && url.includes('/assets/ranks')) return ok([{ tier: 7, name: 'Archon' }]);
  if (url.includes('deadlock-api') && url.includes('/players/steam')) return ok([{ account_id: 1, personaname: 'Vindicta' }]);
  if (url.includes('deadlock-api')) return ok({ badge: 73, rank: 7, subrank: 3 });
  throw new Error('URL tak dikenal ' + url);
};

async function login(app, id) {
  who = id;
  const start = await app.inject('/auth/google');
  const state = new URL(start.headers.location).searchParams.get('state');
  const done = await app.inject({ url: `/auth/google/callback?code=c&state=${state}`, cookies: { oauth_state: state } });
  const sid = done.cookies.find((c) => c.name === 'sid');
  assert(sid.httpOnly && sid.sameSite === 'Lax');
  return { sid: sid.value };
}

(async () => {
  await testDirect();
  const { fromHar } = require('./scripts/ml-har');
  const entry = (url, text, headers = {}, method = 'POST') => ({ request: { url, method, postData: { text }, headers: Object.entries(headers).map(([name, value]) => ({ name, value })) } });
  assert.deepStrictEqual(fromHar({ log: { entries: [
    entry('https://m.test/base/sendVc', 'roleId=1&zoneId=2'), entry('https://m.test/b', 'roleId=1&zoneId=2&vc=3'),
    entry('https://m.test/c?x=1', '', { 'x-token': 'rahasia', 'x-actid': '7' }),
  ] } }), { ML_SENDVC_URL: 'https://m.test/base/sendVc', ML_LOGIN_URL: 'https://m.test/b', ML_INFO_URL: 'https://m.test/c', ML_ACTID: '7', ML_APPID: '' });
  assert.throws(() => loadConfig({ BASE_URL: 'https://contoh.id', DATABASE_URL: 'mysql://x' }), /APP_SECRET/);
  assert.strictEqual(loadConfig({ BASE_URL: 'https://contoh.id', APP_SECRET: 'y'.repeat(32), DATABASE_URL: 'mysql://x', DEV_LOGIN: '1' }).devLogin, false);

  // Tes menghapus semua tabel, jadi hanya mau database yang namanya berakhiran _test.
  const databaseUrl = process.env.TEST_DATABASE_URL || 'mysql://overlay:overlay@127.0.0.1:3306/overlay_test';
  assert(new URL(databaseUrl).pathname.endsWith('_test'), 'TEST_DATABASE_URL harus database berakhiran _test');
  const wipe = await openDb({ databaseUrl });
  for (const table of ['emails', 'overlay_seen', 'sessions', 'overlays', 'euler_keys', 'users']) await wipe.query(`DROP TABLE ${table}`);
  await wipe.close();
  const db = await openDb({ databaseUrl });
  const app = await buildApp({ db, config, fetch: fakeFetch });
  const req = (method, url, cookies, payload, origin = base) => app.inject({ method, url, cookies, payload, headers: { origin } });

  assert.strictEqual((await app.inject('/api/v1/me')).statusCode, 401);
  assert.strictEqual((await app.inject('/auth-dev')).statusCode, 404);
  for (const page of ['/', '/produk', '/paket', '/bantuan', '/masuk']) assert.strictEqual((await app.inject(page)).statusCode, 200, page);
  assert((await app.inject({ url: '/', cookies: { sid: 'x' } })).body.includes('Buka dasbor'));
  assert((await app.inject('/masuk?gagal=1')).body.includes('Gagal masuk'));
  const lost = await app.inject({ url: '/tidak-ada', headers: { accept: 'text/html' } });
  assert(lost.statusCode === 404 && lost.body.includes('Halaman tidak ditemukan'));
  assert.strictEqual((await app.inject('/api/v1/tidak-ada')).json().error.code, '404');
  for (const page of ['/ketentuan', '/privasi']) assert((await app.inject(page)).body.includes('<p>halo@app.test</p>'), page);
  assert.strictEqual((await app.inject('/auth/google/callback?code=c&state=palsu')).headers.location, '/masuk?gagal=1');

  const a = await login(app, 'u1');
  const b = await login(app, 'u2');

  // email: akun Google diperingatkan sampai emailnya terverifikasi, lalu email itu masuk ke akun yang sama
  const meA = async (c) => (await req('GET', '/api/v1/me', c)).json();
  assert.strictEqual((await meA(a)).needsEmail, true);
  assert.strictEqual((await req('POST', '/api/v1/me/email/code', a, { email: 'Sari@App.test' })).statusCode, 200);
  assert.strictEqual((await req('POST', '/api/v1/me/email', a, { email: 'sari@app.test', code: 'salah' })).statusCode, 400);
  assert.strictEqual((await req('POST', '/auth-email', undefined, { email: 'sari@app.test', code: lastCode })).statusCode, 400, 'kode verifikasi bukan kode masuk');
  assert.strictEqual((await req('POST', '/api/v1/me/email', a, { email: 'sari@app.test', code: lastCode })).statusCode, 200);
  assert.deepStrictEqual([(await meA(a)).needsEmail, (await meA(a)).email], [false, 'sari@app.test']);
  assert.strictEqual((await req('POST', '/auth-email/code', undefined, { email: 'sari@app.test' })).statusCode, 429, 'jeda 1 menit');
  assert.strictEqual((await req('POST', '/auth-email/code', undefined, { email: 'bukan-email' })).statusCode, 400);
  const masukEmail = async (email) => {
    assert.strictEqual((await req('POST', '/auth-email/code', undefined, { email })).statusCode, 200);
    const done = await req('POST', '/auth-email', undefined, { email, code: lastCode });
    assert.strictEqual(done.statusCode, 200);
    assert.strictEqual((await req('POST', '/auth-email', undefined, { email, code: lastCode })).statusCode, 400, 'sekali pakai');
    return { sid: done.cookies.find((c) => c.name === 'sid').value };
  };
  const baru = await meA(await masukEmail('baru@app.test'));
  assert.deepStrictEqual([baru.name, baru.needsEmail], ['baru', false]);
  // email milik akun lain tidak bisa diambil
  assert.strictEqual((await req('POST', '/api/v1/me/email/code', b, { email: 'lain@app.test' })).statusCode, 200);
  const lain = lastCode;
  await db.query('UPDATE emails SET email = ? WHERE user_id = ?', ['lain@app.test', baru.id]);
  assert.strictEqual((await req('POST', '/api/v1/me/email', b, { email: 'lain@app.test', code: lain })).statusCode, 409);
  const [mine] = (await req('GET', '/api/v1/overlays', a)).json();
  const path = new URL(mine.url).pathname;

  // orang lain tidak boleh menyentuh overlay saya, dan situs lain ditolak
  assert.strictEqual((await req('PATCH', `/api/v1/overlays/${mine.id}`, b, { name: 'x' })).statusCode, 404);
  assert.strictEqual((await req('PATCH', `/api/v1/overlays/${mine.id}`, a, { name: 'x' }, 'https://jahat.test')).statusCode, 403);
  assert.strictEqual((await req('PATCH', '/api/v1/overlays/bukan-uuid', a, {})).statusCode, 404);
  // simulator animasi: hanya pemilik
  assert.strictEqual((await req('POST', `/api/v1/overlays/${mine.id}/test`, b, { kind: 'rankup' })).statusCode, 404);
  assert.strictEqual((await req('POST', `/api/v1/overlays/${mine.id}/test`, a, { kind: 'rankup' })).statusCode, 200);

  // pembaruan langsung sampai ke overlay
  await app.listen({ port: 0, host: '127.0.0.1' });
  const stream = await fetch(`http://127.0.0.1:${app.server.address().port}${path}/events`);
  const reader = stream.body.getReader();
  const until = async (text) => {
    let seen = '';
    while (!seen.includes(text)) {
      const { value, done } = await reader.read();
      if (done) return 'TUTUP';
      seen += Buffer.from(value).toString();
    }
    return seen;
  };
  await until('"theme":"neon"');
  const patched = (await req('PATCH', `/api/v1/overlays/${mine.id}`, a, { name: 'Sari', rank: 'x'.repeat(200), theme: 'aneh', jahat: 1 })).json().data;
  assert.deepStrictEqual([patched.rank.length, patched.theme, patched.jahat], [80, 'neon', undefined]);
  const shaped = async (shape) => (await req('PATCH', `/api/v1/overlays/${mine.id}`, a, { shape })).json().data.shape;
  assert.deepStrictEqual([await shaped('misi'), await shaped('aneh')], ['misi', 'misi']);
  await until('"name":"Sari"');

  // ganti alamat: yang lama mati
  const next = (await req('POST', `/api/v1/overlays/${mine.id}/rotate`, a)).json();
  assert.notStrictEqual(next.url, mine.url);
  assert.strictEqual(await until('tidak-akan-ada'), 'TUTUP');
  assert.strictEqual((await app.inject(`${path}/events`)).statusCode, 404);
  assert.strictEqual(next.data.name, 'Sari');

  // batas jumlah, termasuk klik serentak
  const codes = await Promise.all(Array.from({ length: 8 }, () => req('POST', '/api/v1/overlays', a)));
  assert.strictEqual(codes.filter((r) => r.statusCode === 200).length, 4);

  // ---------- rank otomatis ----------
  const src = `/api/v1/overlays/${mine.id}/source`;
  const link = async (body) => { const r = await req('PUT', src, a, body); assert.strictEqual(r.statusCode, 200, r.body); return r.json(); };
  assert.strictEqual((await req('PUT', src, b, { type: 'dota', steam: '1' })).statusCode, 404);
  assert.strictEqual((await req('PUT', src, a, { type: '__proto__' })).statusCode, 400);

  const code = () => req('POST', `/api/v1/overlays/${mine.id}/ml/code`, a, { roleId: 1, zoneId: 2 });
  // jeda 1 menit per ID-Server, lalu maksimal 3 kali per jam
  const realNow = Date.now;
  let skew = -300000; // mulai di masa lalu, supaya jeda antar request sumber tidak tertinggal di masa depan
  Date.now = () => realNow() + skew;
  const statuses = [(await code()).statusCode];
  const early = await code();
  assert.deepStrictEqual([early.statusCode, /Tunggu \d+ detik/.test(early.json().error.message)], [429, true]);
  for (let i = 0; i < 3; i++) { skew += 61000; statuses.push((await code()).statusCode); }
  Date.now = realNow;
  assert.deepStrictEqual(statuses, [200, 200, 200, 429]);

  const check = await req('POST', `/api/v1/overlays/${mine.id}/ml/check`, a, { roleId: 1, zoneId: 2 });
  assert.deepStrictEqual(check.json(), { name: '' });
  assert.strictEqual((await req('POST', `/api/v1/overlays/${mine.id}/ml/check`, b, { roleId: 1, zoneId: 2 })).statusCode, 404);
  let linked = await link({ type: 'ml', roleId: '1', zoneId: '2', vc: '1234' });
  assert.deepStrictEqual([linked.data.rank, linked.data.stars, linked.data.starsMax, linked.data.wins, linked.data.losses], ['Legend IV', '1', '5', '188', '91']);
  assert.strictEqual(linked.data.info, 'Tertinggi: Mythical Honor');
  assert(linked.data.credit.includes('Moonton') && !JSON.stringify(linked).includes('token-rahasia'));
  const stored = JSON.stringify((await db.query('SELECT source, data FROM overlays WHERE id = ?', [mine.id]))[0]);
  assert(!stored.includes('token-rahasia') && !stored.includes('1234'), 'token terenkripsi, kode tidak disimpan');

  // penyegaran otomatis hanya untuk overlay yang sedang dibuka, dan hanya setelah 10 detik
  const live = await fetch(`http://127.0.0.1:${app.server.address().port}${new URL(linked.url).pathname}/events`);
  mlLevel = 170;
  await app.refreshDue();
  const rankNow = async () => (await db.query('SELECT data, source FROM overlays WHERE id = ?', [mine.id]))[0];
  assert.strictEqual((await rankNow()).data.rank, 'Legend IV');
  await app.refreshDue(Date.now() + 5000);
  assert.strictEqual((await rankNow()).data.rank, 'Legend IV', 'belum 10 detik');
  await app.refreshDue(Date.now() + 6 * 60000);
  assert.deepStrictEqual([(await rankNow()).data.rank, (await rankNow()).data.stars, (await rankNow()).data.rankIcon.startsWith('https://wsrv.nl/')], ['Mythical Honor', '34', true]);
  // sumber gagal: data lama bertahan, pesannya tersimpan
  mlDown = true;
  await app.refreshDue(Date.now() + 12 * 60000);
  assert.strictEqual((await rankNow()).data.rank, 'Mythical Honor');
  assert(/menolak/.test((await rankNow()).source.error));
  assert.strictEqual((await req('PUT', src, a, { type: 'ml', roleId: 1, zoneId: 2, vc: 1 })).statusCode, 400, 'bukan 401');
  mlDown = false;

  // Riwayat tidak tersedia: menang/kalah dihitung dari naik-turunnya bintang.
  statsDown = true;
  mlLevel = 113;
  let later = 20;
  const counted = async () => { await app.refreshDue(Date.now() + (later += 2) * 60000); const d = (await rankNow()).data; return [d.wins, d.losses, d.form]; };
  await counted(); // samakan level dulu
  await req('PATCH', `/api/v1/overlays/${mine.id}`, a, { wins: '188', losses: '91' });
  await req('PATCH', `/api/v1/overlays/${mine.id}`, a, { sessWin: '', sessLose: '', streak: '', trail: '', form: '' });
  assert.deepStrictEqual(await counted(), ['188', '91', '']); // level tetap, angka tidak berubah
  mlLevel = 115; // bonus dua bintang tetap satu match
  assert.deepStrictEqual(await counted(), ['189', '91', 'M']);
  mlLevel = 114;
  assert.deepStrictEqual(await counted(), ['189', '92', 'MK']);
  const sess = (await rankNow()).data;
  assert.deepStrictEqual([sess.sessWin, sess.sessLose, sess.streak, sess.trail], ['1', '1', '0', '0,2,1']);
  // Legend IV 5/5 menang jadi Legend III 1/5: rekap bertambah satu bintang, begitu juga saat turun lagi.
  const { starDelta } = require('./src/providers');
  assert.deepStrictEqual([starDelta(117, 119), starDelta(117, 118), starDelta(112, 110), starDelta(113, 115), starDelta(160, 161), starDelta(4, 5)], [1, 1, -1, 2, 1, 1]);
  const vm = require('vm'), scope = {};
  vm.runInNewContext(require('fs').readFileSync('public/rankfx.js', 'utf8') + ';out = rankChange; ladder = LADDER', scope);
  const card = (rank, stars) => ({ game: 'Mobile Legends', name: 'a', rank, stars, starsMax: '5' });
  assert.deepStrictEqual([['Legend IV', '5', 'Legend III', '1'], ['Legend III', '1', 'Legend IV', '5'], ['Legend III', '1', 'Legend III', '2'], ['Legend III', '2', 'Legend III', '1'], ['Legend III', '2', 'Legend III', '2']]
    .map(([a, x, b, y]) => scope.out(card(a, x), card(b, y))?.kind), ['rankup', 'rankdown', 'starup', 'stardown', undefined]);
  const ml = require('./src/providers').createProviders({}).ml;
  for (let i = 0; i < scope.ladder.length - 1; i++) assert.strictEqual(ml.nextRank(scope.ladder[i])?.name, scope.ladder[i + 1]);
  statsDown = false;
  assert.deepStrictEqual((await counted()).slice(0, 2), ['188', '91']); // angka dari sumber menang atas hitungan
  await live.body.cancel();

  const dota = await link({ type: 'dota', steam: 'https://steamcommunity.com/profiles/76561197960265729/' });
  // isian otomatis terkunci, sisanya tetap bisa diubah
  const edited = (await req('PATCH', `/api/v1/overlays/${mine.id}`, a, { rank: 'Palsu', heroPower: '999' })).json().data;
  assert.deepStrictEqual([edited.rank, edited.heroPower], ['Legend', '999']);
  // Nama pengganti dan sembunyikan tersimpan walau terhubung; nama asli dari game tidak berubah.
  const named = (await req('PATCH', `/api/v1/overlays/${mine.id}`, a, { name: 'x', nameAs: 'Alias', hideName: '1', hidden: '1' })).json().data;
  assert.deepStrictEqual([named.name, named.nameAs, named.hideName, named.hidden], [edited.name, 'Alias', '1', '1']);
  await req('PATCH', `/api/v1/overlays/${mine.id}`, a, { nameAs: '', hideName: '', hidden: '' });
  assert.deepStrictEqual([dota.data.rank, dota.data.stars, dota.data.wins, dota.data.info], ['Legend', '3', '10', '']);
  assert.strictEqual((await link({ type: 'pubg', username: 'Budi', platform: 'steam', region: 'pc-sea', mode: 'squad' })).data.topGlobal, '#7 pc-sea');
  assert.strictEqual((await link({ type: 'faceit', nickname: 'Ace' })).data.losses, '12');
  assert.strictEqual((await link({ type: 'clashroyale', tag: '#2pp' })).data.rank, 'Arena 15');
  assert.strictEqual((await link({ type: 'brawlstars', tag: '2PP' })).data.rank, '900 Piala');
  assert.strictEqual((await req('PUT', src, a, { type: 'clashroyale', tag: '../x' })).statusCode, 400);
  // batas 10 per menit di rute ini: sumber baru diuji langsung
  // Susunan kustom: hanya untuk akun premium, semua nilai disaring.
  const layout = { w: 9999, bg: 'url(x)', items: [{ t: 'rank', x: 5, color: 'red', font: '__proto__' }, { t: 'script' }, { t: '__proto__' }, ...Array(60).fill({ t: 'text', text: 'y'.repeat(200) })] };
  const patchLayout = (value) => req('PATCH', `/api/v1/overlays/${mine.id}`, a, { layout: value });
  const account = (await app.inject({ url: '/api/v1/me', cookies: a })).json();
  assert.strictEqual(account.premium, false);
  assert.strictEqual((await patchLayout(layout)).statusCode, 403);
  // Key Euler milik pengguna: tersimpan terenkripsi, tidak pernah dikirim balik.
  const secretKey = 'euler_rahasia_123';
  const putKey = (key) => req('PUT', '/api/v1/me/euler-key', a, { key });
  assert.strictEqual((await putKey('pendek')).statusCode, 400);
  assert.deepStrictEqual((await putKey(secretKey)).json(), { eulerKey: true });
  const who = await req('GET', '/api/v1/me', a);
  assert(who.json().eulerKey && !who.body.includes(secretKey));
  assert(!(await req('GET', '/api/v1/overlays', a)).body.includes(secretKey));
  assert(!(await db.query('SELECT key_enc FROM euler_keys'))[0].key_enc.includes(secretKey));
  assert.deepStrictEqual((await putKey('')).json(), { eulerKey: false });
  await putKey(secretKey); // dibiarkan: harus ikut terhapus bersama akun

  config.premiumIds = [account.id];
  assert.strictEqual((await req('POST', '/api/v1/overlays', a)).statusCode, 200, 'premium: tanpa batas');
  const saved = (await patchLayout(layout)).json().data.layout;
  assert.deepStrictEqual([saved.w, saved.bg, saved.items.length, saved.items[0].color, saved.items[0].font, saved.items[1].t, saved.items[1].text.length],
    [800, '#232838', 40, '', 'barlow', 'text', 80]);
  const screen = async () => {
    const abort = new AbortController();
    const { url } = (await app.inject({ url: '/api/v1/overlays', cookies: a })).json().find((o) => o.id === mine.id); // alamat bisa sudah diganti
    const res = await globalThis.fetch(`http://127.0.0.1:${app.server.address().port}/o/${url.split('/o/')[1]}/events`, { signal: abort.signal });
    let text = '';
    for await (const chunk of res.body) { text += Buffer.from(chunk); if (text.includes('data: ')) break; }
    abort.abort();
    return JSON.parse(text.split('data: ')[1].split('\n')[0]);
  };
  assert.strictEqual((await screen()).layout.w, 800);
  config.premiumIds = [];
  assert.strictEqual((await screen()).layout, null, 'premium dicabut: tampilan biasa');
  // Tema: gratis hanya Gelap dan Putih, premium 200 tema.
  const themes = require('./public/themes.js');
  assert.deepStrictEqual([themes.length, new Set(themes.map((t) => t[0])).size], [200, 200]);
  const pick = (theme) => req('PATCH', `/api/v1/overlays/${mine.id}`, a, { theme });
  assert.deepStrictEqual([(await pick('safir-malam')).statusCode, (await pick('custom')).statusCode, (await pick('putih')).statusCode], [403, 403, 200]);
  config.premiumIds = [account.id];
  assert.strictEqual((await pick('safir-pastel')).statusCode, 200);
  assert.strictEqual((await screen()).theme, 'safir-pastel');
  config.premiumIds = [];
  assert.strictEqual((await screen()).theme, 'putih', 'premium dicabut: tema terang jadi Putih');
  assert.strictEqual((await patchLayout(null)).statusCode, 200);

  // Status server dan waktu respon overlay.
  {
    const status = async () => (await app.inject({ url: `/api/v1/overlays/${mine.id}/status`, cookies: a })).json();
    assert.deepStrictEqual(await status(), { server: 'baik', overlay: null });
    const { url } = (await app.inject({ url: '/api/v1/overlays', cookies: a })).json().find((o) => o.id === mine.id);
    const path = `/o/${url.split('/o/')[1]}/ping`;
    assert.strictEqual((await req('POST', path, {}, { ms: 41.6 })).statusCode, 200);
    assert.deepStrictEqual((await status()).overlay, { ms: 42 });
    await req('POST', path, {}, { ms: 'x' });
    assert.deepStrictEqual((await status()).overlay, { ms: null });
    assert.strictEqual((await req('POST', '/o/salah/ping', {}, { ms: 1 })).statusCode, 404);
    assert.strictEqual((await app.inject({ url: `/api/v1/overlays/${mine.id}/status` })).statusCode, 401);
  }

  // Template dan HTML/CSS sendiri.
  {
    const { customDoc, cleanCustom, forbidden } = require('./public/custom.js');
    const simple = customDoc({ lines: [{ text: '<b>%nama%</b> %ngawur%' }, { text: 'Hero %hero_power%' }] }, { name: '<img src=x onerror=a>' });
    assert(!simple.doc.includes('<img') && !simple.doc.includes('<b>'), 'tulisan dan nama tetap teks');
    assert(simple.doc.includes('%ngawur%') && !simple.doc.includes('Hero '), 'baris berisian kosong dibuang');
    const code = customDoc({ mode: 'code', html: '<p>%nama%</p>', css: 'i{width:%persen%%}a::after{content:"%nama%"}' }, { name: 'A&B', stars: '34', starsMax: '50' });
    assert(code.doc.includes('<p>A&#38;B</p>') && code.doc.includes('width:68%') && code.doc.includes('content:"%nama%"'));
    for (const bad of ['<script>', '<p onclick="x">', '<svg/onload=x>', '<a href="javascript:x">', '<meta http-equiv>']) assert(forbidden(bad), bad);
    assert(!forbidden('<p class="season=1">on = off</p>'));
    assert.strictEqual(cleanCustom({ mode: 'code', html: 'x'.repeat(9000), bg: 'url(x)' }).html.length, 6000);
    const patch = (custom) => req('PATCH', `/api/v1/overlays/${mine.id}`, a, { custom });
    assert.strictEqual((await patch({ mode: 'simple' })).statusCode, 403);
    config.premiumIds = [account.id];
    assert.strictEqual((await patch({ mode: 'code', html: '<p>x</p>' })).statusCode, 400, 'belum setuju');
    assert.strictEqual((await patch({ mode: 'code', html: '<script>1</script>', agreed: true })).statusCode, 400);
    assert.strictEqual((await patch({ mode: 'code', html: '<p>%rank%</p>', agreed: true })).statusCode, 200);
    assert.strictEqual((await screen()).custom.html, '<p>%rank%</p>');
    config.premiumIds = [];
    assert.strictEqual((await screen()).custom, null);
    assert.strictEqual((await patch(null)).statusCode, 200);
  }

  // Valorant: key milik streamer dipakai, punya antrean sendiri; tanpa key pengelola wajib diisi.
  const sentKeys = [];
  const own = createProviders({ fetch: async (url, opts) => { sentKeys.push(opts.headers.Authorization); return fakeFetch(url, opts); } }).valorant;
  const input = { riotId: 'Jett#123' }; // wilayah dan platform terbaca sendiri
  assert.strictEqual(own.enabled, true);
  await assert.rejects(own.connect(input), /belum diisi/);
  await assert.rejects(own.connect({ ...input, apiKey: 'a b\r\nX: 1' }), /tidak valid/);
  const mineKey = await own.connect({ ...input, apiKey: 'HDEV-milik-sendiri' });
  assert.deepStrictEqual([mineKey.region, mineKey.platform], ['ap', 'pc']);
  await own.load(mineKey);
  assert.deepStrictEqual(sentKeys, ['HDEV-milik-sendiri', 'HDEV-milik-sendiri']);
  assert(own.lane(mineKey) && own.lane({}) === '');

  // 404 dari HenrikDev: "akun ada tapi belum ada data" dibedakan dari "tidak ada".
  for (const [code, message] of [[24, /belum tersedia/], [22, /tidak ditemukan/]]) {
    const { valorant } = createProviders({ keys: config.keys, fetch: async () => Response.json({ errors: [{ code }] }, { status: 404 }) });
    await assert.rejects(valorant.connect({ riotId: 'wzx#1221' }), message);
  }

  const made = createProviders({ keys: config.keys, fetch: fakeFetch, userAgent: 'tes' });
  const run = async (type, input) => made[type].load(await made[type].connect(input));
  assert.strictEqual((await run('clashofclans', { tag: '#2PP' })).rank, 'Legend League');
  assert.strictEqual((await run('chess', { username: 'Hikaru', mode: 'blitz' })).rank, '1500 Blitz');
  const val = await run('valorant', { riotId: 'Jett#SEA', region: 'ap', platform: 'pc' });
  assert.deepStrictEqual([val.rank, val.wins, val.losses], ['Diamond 1 (40 RR)', 12, 8]);
  assert.strictEqual((await run('lol', { riotId: 'Faker#KR1', platform: 'kr' })).rank, 'Gold II (30 LP)');
  assert.strictEqual((await run('tft', { riotId: 'Faker#KR1', platform: 'kr' })).rank, 'Belum ada rank');
  assert.strictEqual((await run('lichess', { username: 'magnus', mode: 'rapid' })).rank, '2100 Rapid');
  assert.strictEqual((await run('apex', { player: 'Wraith', platform: 'PC' })).rank, 'Diamond 2 (11000 RP)');
  assert.strictEqual((await run('overwatch', { battletag: 'Mercy#1234', role: 'support', platform: 'pc' })).rank, 'Platinum 3');
  // Tanpa memilih apa pun: server, mode, peran, dan platform ditentukan sendiri.
  assert.strictEqual((await made.lol.connect({ riotId: 'Faker#KR1' })).platform, 'sg2');
  assert.strictEqual((await run('chess', { username: 'Hikaru' })).rank, '1500 Blitz');
  assert.strictEqual((await run('lichess', { username: 'magnus', mode: 'auto' })).rank, '2100 Rapid');
  assert.strictEqual((await run('overwatch', { battletag: 'Mercy#1234' })).rank, 'Platinum 3');
  await assert.rejects(made.overwatch.connect({ battletag: 'tanpa-angka', role: 'tank', platform: 'pc' }), /Nama#1234/);
  const bh = await run('brawlhalla', { brawlhallaId: '4697805' });
  assert.deepStrictEqual([bh.rank, bh.wins, bh.losses], ['Gold 4 (1600)', 40, 50]);
  const dl = await run('deadlock', { steam: '76561197960265729' });
  assert.deepStrictEqual([dl.name, dl.rank], ['Vindicta', 'Archon III']);
  await assert.rejects(made.lol.connect({ riotId: 'tanpa-tag', platform: 'kr' }), /Nama#TAG/);
  await assert.rejects(made.chess.connect({ username: '../x', mode: 'blitz' }), /tidak valid/);
  // Tidak ditampilkan 7 hari: akun game terputus sendiri, overlay dan isinya tetap ada.
  {
    const DAY = 86400000, connected = async () => !!(await db.query('SELECT source FROM overlays WHERE id = ?', [mine.id]))[0].source;
    // alamat IP lain: batas 10 sambungan per menit sudah terpakai oleh tes di atas
    const relink = async () => assert.strictEqual((await app.inject({ method: 'PUT', url: src, cookies: a, headers: { origin: base },
      remoteAddress: '10.0.0.2', payload: { type: 'faceit', nickname: 'Ace' } })).statusCode, 200);
    await relink();
    await app.dropIdle(Date.now() + 6 * DAY);
    assert(await connected(), 'belum seminggu');
    await app.dropIdle(Date.now() + 14 * DAY);
    assert(!await connected());
    assert.strictEqual((await db.query('SELECT data FROM overlays WHERE id = ?', [mine.id]))[0].data.losses, '12');
    await relink(); // menghubungkan ulang memulai hitungan baru
    await app.dropIdle(Date.now() + 6 * DAY);
    assert(await connected());
  }
  assert.strictEqual((await req('DELETE', src, a)).json().source, null);
  assert.strictEqual((await req('POST', `/api/v1/overlays/${mine.id}/refresh`, a)).statusCode, 400);

  // ---------- bot Discord ----------
  const interact = (body, sign = true) => {
    const payload = JSON.stringify(body), timestamp = '1';
    const signature = sign ? crypto.sign(null, Buffer.from(timestamp + payload), keyPair.privateKey).toString('hex') : '00'.repeat(64);
    return app.inject({ method: 'POST', url: '/discord/interactions', payload,
      headers: { 'content-type': 'application/json', 'x-signature-ed25519': signature, 'x-signature-timestamp': timestamp } });
  };
  const command = async (name, id) => (await interact({ type: 2, data: { name }, member: { user: { id } } })).json().data;
  assert.strictEqual((await interact({ type: 1 }, false)).statusCode, 401);
  assert.deepStrictEqual((await interact({ type: 1 })).json(), { type: 1 });
  assert.match((await command('rank', '999')).content, /Belum ada data/);
  await db.query("UPDATE users SET provider = 'discord', provider_id = '42' WHERE provider_id = 'u1'");
  await req('PATCH', `/api/v1/overlays/${mine.id}`, a, { name: '[klik](x)', rank: 'Epic' });
  const rank = await command('rank', '42');
  assert(rank.embeds.some((e) => e.title === '\\[klik\\]\\(x\\)'), JSON.stringify(rank));
  const links = await command('overlay', '42');
  assert.deepStrictEqual([links.flags, links.content.includes(`${base}/o/`)], [64, true]);
  const sent = [];
  await registerCommands({ id: '1', secret: 's' }, async (url, opts) => { sent.push([url, opts.method]); return Response.json({ access_token: 't' }); });
  assert.deepStrictEqual(sent.map((c) => c[1]), ['POST', 'PUT']);

  // live chat: halaman, pengecekan nama kanal
  assert.strictEqual((await req('PATCH', `/api/v1/overlays/${mine.id}`, a, { chatYoutube: 'https://jahat.test/x' })).statusCode, 400);
  assert.strictEqual((await req('PATCH', `/api/v1/overlays/${mine.id}`, a, { chatTwitch: 'kanal_saya' })).statusCode, 200);
  assert.strictEqual((await app.inject('/o/palsu/chat/events')).statusCode, 404);
  assert.strictEqual((await app.inject('/o/palsu/chat')).statusCode, 200);
  await chatTests();

  assert.strictEqual((await req('DELETE', '/api/v1/me', a)).statusCode, 200);
  assert.strictEqual((await app.inject({ url: '/api/v1/me', cookies: a })).statusCode, 401);
  assert.strictEqual((await db.query('SELECT count(*) AS n FROM overlays'))[0].n, 0);
  assert.strictEqual((await db.query('SELECT count(*) AS n FROM euler_keys'))[0].n, 0);

  for (const url of ['/', '/otomatis', '/obs', '/akun', '/fonts.css', '/fonts/barlow-latin-400-normal.woff2', '/app.js', '/app.css', '/overlay.js', '/overlay.css', '/health', new URL(next.url).pathname]) {
    assert.strictEqual((await app.inject(url)).statusCode, 200, url);
  }
  app.server.closeAllConnections(); // koneksi sisa dari fetch tes membuat close() menunggu lama
  await app.close();
  await db.close();
  console.log('Semua tes lulus');
})().catch((e) => { console.error(e); process.exit(1); });

async function chatTests() {
  const { createChat, CHANNELS, twitchLine, youtubePage, youtubeChat } = require('./src/chat');

  // Hanya alamat YouTube yang kita susun sendiri.
  assert.deepStrictEqual(['@Arxy', 'arxy', 'youtube.com/@Arxy/live', 'https://youtu.be/abcdefghij1', 'https://www.youtube.com/watch?v=abcdefghij1&t=2', 'https://jahat.test/@x', 'youtube.com', '@x/../y']
    .map(CHANNELS.youtube), ['https://www.youtube.com/@Arxy/live', 'https://www.youtube.com/@arxy/live', 'https://www.youtube.com/@Arxy/live',
    'https://www.youtube.com/watch?v=abcdefghij1', 'https://www.youtube.com/watch?v=abcdefghij1', '', '', '']);
  assert.deepStrictEqual([CHANNELS.tiktok('https://www.tiktok.com/@a.b_c/live'), CHANNELS.tiktok('a&x=1'), CHANNELS.twitch('twitch.tv/Arxy'), CHANNELS.twitch('a b\r\nQUIT')], ['a.b_c', '', 'arxy', '']);

  assert.deepStrictEqual(twitchLine('@color=#FF0000;display-name=Budi;id=9 :budi!budi@x.tmi.twitch.tv PRIVMSG #arxy :halo :)'), { id: '9', name: 'Budi', text: 'halo :)', color: '#FF0000' });
  assert.strictEqual(twitchLine(':tmi.twitch.tv 001 justinfan1 :Welcome'), null);
  const html = '"INNERTUBE_API_KEY":"k1","INNERTUBE_CLIENT_VERSION":"2.1","liveChatRenderer":{"continuations":[{"reloadContinuationData":{"continuation":"c1"}}]}';
  assert.deepStrictEqual(youtubePage(html), { key: 'k1', version: '2.1', continuation: 'c1' });
  assert.strictEqual(youtubePage(html + '"isReplay":true'), null);
  const answer = { continuationContents: { liveChatContinuation: { continuations: [{ timedContinuationData: { continuation: 'c2', timeoutMs: 100 } }], actions: [
    { addChatItemAction: { item: { liveChatTextMessageRenderer: { id: 'y1', authorName: { simpleText: 'Ani' }, message: { runs: [{ text: 'hai ' }, { emoji: { emojiId: '🔥' } }] } } } } }, { other: {} }] } } };
  assert.deepStrictEqual(youtubeChat(answer), { messages: [{ id: 'y1', name: 'Ani', text: 'hai 🔥' }], continuation: 'c2', wait: 2000 });

  // Sambungan hidup selama ada penonton, dipakai bersama, dan putus begitu yang terakhir pergi.
  const sockets = [];
  class FakeSocket {
    constructor(url) { this.url = url; this.on = {}; this.sent = []; sockets.push(this); }
    addEventListener(type, fn) { this.on[type] = fn; }
    send(line) { this.sent.push(line); }
    close() { this.closed = true; }
  }
  const asked = [];
  let tiktokUser, tiktokStopped = false;
  const tiktok = (user) => { tiktokUser = user; return () => { tiktokStopped = true; }; };
  const fetch = async (url) => { asked.push(url); return url.includes('get_live_chat') ? Response.json(answer) : new Response(html); };
  const hub = createChat({ fetch, WebSocket: FakeSocket, tiktok });
  const events = [];
  const viewer = () => ({ write: (line) => events.push(JSON.parse(line.slice(6))), end: () => {} });
  const [first, second] = [viewer(), viewer()];
  const channels = { chatYoutube: '@arxy', chatTiktok: '@arxy', chatTwitch: 'arxy' };
  hub.join('o1', channels, first, { premium: true });
  hub.join('o1', channels, second, { premium: true });
  assert.strictEqual(sockets.length, 1);
  assert.strictEqual(tiktokUser, 'arxy');
  await new Promise((done) => setTimeout(done, 50));
  assert(events.some((e) => e.msg?.name === 'Ani'));
  const twitch = sockets.find((ws) => ws.url.includes('twitch'));
  twitch.on.open();
  assert(twitch.sent.includes('JOIN #arxy'));
  twitch.on.message({ data: 'PING :tmi.twitch.tv\r\n@display-name=Budi;id=9 :budi!b@x PRIVMSG #arxy :halo\r\n' });
  assert(twitch.sent.at(-1).startsWith('PONG'));
  assert(events.some((e) => e.msg?.text === 'halo'));
  hub.leave('o1', first);
  assert(!twitch.closed);
  hub.leave('o1', second);
  assert(twitch.closed);
  assert(tiktokStopped);
  assert.strictEqual(hub.size('o1'), 0);

  // Bukan premium: tanpa key tidak ada sambungan; dengan key lewat Euler, bukan browser server.
  tiktokUser = '';
  sockets.length = events.length = 0;
  hub.join('o2', { chatTiktok: '@arxy' }, viewer(), { premium: false, eulerKey: '' });
  assert.strictEqual(sockets.length, 0);
  assert(events.some((e) => /API key/.test(e.status?.tiktok)));
  hub.update('o2', undefined, { premium: false, eulerKey: 'kunci&rahasia' });
  assert.strictEqual(sockets[0].url, 'wss://ws.eulerstream.com?uniqueId=arxy&apiKey=kunci%26rahasia');
  sockets[0].on.message({ data: JSON.stringify({ messages: [{ type: 'WebcastChatMessage', data: { common: { msgId: 'e1' }, user: { nickname: 'Dodi' }, comment: 'lewat euler' } }, { type: 'WebcastLikeMessage', data: {} }] }) });
  assert(events.some((e) => e.msg?.name === 'Dodi' && e.msg.text === 'lewat euler'));
  sockets[0].on.close({ code: 4401 });
  assert(events.some((e) => /ditolak/.test(e.status?.tiktok)));
  assert(!JSON.stringify(events).includes('rahasia'));
  assert.strictEqual(tiktokUser, '');
  hub.update('o2', { chatTiktok: '@arxy' }); // tidak ada yang berubah: tidak sambung ulang
  assert(!sockets[0].closed);
  hub.drop('o2');
  assert(sockets[0].closed);
  await tiktokTests();
  hub.close();
}

async function tiktokTests() {
  const { createTikTok, chatFromResult, chatFromFrame } = require('./src/tiktok');
  // Pembuat protobuf kecil: [nomor field, teks/Buffer atau angka].
  const varint = (n) => { const out = []; for (n = BigInt(n); n > 127n; n >>= 7n) out.push(Number(n & 127n) | 128); return Buffer.from([...out, Number(n)]); };
  const pb = (...list) => Buffer.concat(list.flatMap(([no, v]) => (typeof v === 'number' || typeof v === 'bigint'
    ? [varint(no * 8), varint(v)] : [varint(no * 8 + 2), varint(Buffer.byteLength(v)), Buffer.from(v)])));
  const chat = pb([1, pb([2, 7000000000000000001n])], [2, pb([1, 5], [3, 'Cici 🔥'], [38, 'cici'])], [3, 'gas terus']);
  const result = pb([1, pb([1, 'WebcastLikeMessage'], [2, 'x'])], [1, pb([1, 'WebcastChatMessage'], [2, chat])]);
  const expected = [{ id: '7000000000000000001', name: 'Cici 🔥', text: 'gas terus' }];
  assert.deepStrictEqual(chatFromResult(result), expected);
  const frame = (type, body) => pb([2, 1], [6, 'pb'], [7, type], [8, body]);
  assert.deepStrictEqual(chatFromFrame(frame('msg', require('zlib').gzipSync(result))), expected);
  assert.deepStrictEqual(chatFromFrame(frame('hb', 'x')), []);
  assert.throws(() => chatFromResult(Buffer.from([0x0a, 0x7f, 1])));

  // Browser tiruan: bingkai dari WebSocket halaman sampai jadi pesan, lalu semuanya ditutup.
  const log = [];
  let onSocket;
  const page = { route: async () => {}, on: (type, fn) => { if (type === 'websocket') onSocket = fn; }, goto: async (url) => log.push(url), $: async () => null };
  const context = { newPage: async () => page, close: async () => log.push('tutup halaman') };
  const watch = createTikTok({ max: 1, launch: async () => ({ newContext: async () => context, close: async () => log.push('tutup browser') }) });
  const got = [], states = [];
  const stop = watch('arxy', (m) => got.push(m), (s) => states.push(s));
  watch('lain', () => {}, (s) => states.push(s))();
  await new Promise((done) => setTimeout(done, 20));
  let onFrame;
  onSocket({ url: () => 'wss://webcast.tiktok.com/webcast/im/ws_proxy', on: (type, fn) => { onFrame = fn; } });
  onFrame({ payload: frame('msg', result) });
  assert.deepStrictEqual(got, expected);
  assert.deepStrictEqual(states, ['server sedang penuh untuk TikTok', 'tersambung']);
  stop();
  await new Promise((done) => setTimeout(done, 20));
  assert.deepStrictEqual(log, ['https://www.tiktok.com/@arxy/live', 'tutup halaman', 'tutup browser']);
}
