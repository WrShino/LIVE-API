// Membaca rekaman HAR login Anda sendiri dan mencetak baris .env. Token dan kode tidak ikut dicetak.
const fs = require('fs');

function fromHar(har) {
  const out = {};
  for (const { request: r } of har.log.entries) {
    const h = Object.fromEntries(r.headers.map((x) => [x.name.toLowerCase(), x.value]));
    const form = new URLSearchParams(r.postData?.text || '');
    const url = r.url.split('?')[0];
    if (form.has('roleId') && form.has('zoneId')) { if (form.has('vc')) out.ML_LOGIN_URL = url; else if (/\/sendVc$/i.test(url)) out.ML_SENDVC_URL = url; }
    else if (r.method === 'POST' && h['x-actid'] && h['x-token']) Object.assign(out, { ML_INFO_URL: url, ML_ACTID: h['x-actid'], ML_APPID: h['x-appid'] || '' });
    else if (r.method === 'GET' && h['x-token'] && /freq/i.test(url) && /[?&]sid=/.test(r.url)) out.ML_HEROES_URL ??= url;
    else if (r.method === 'GET' && h['x-token'] && /stat/i.test(url)) out.ML_STATS_URL ??= url;
    else if (r.method === 'GET' && h['x-token'] && /match/i.test(url) && /[?&]sid=/.test(r.url)) out.ML_MATCHES_URL ??= url;
  }
  return out;
}

module.exports = { fromHar };
if (require.main === module) {
  const found = fromHar(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
  for (const [k, v] of Object.entries(found)) console.log(`${k}=${v}`);
  const missing = ['ML_LOGIN_URL', 'ML_INFO_URL'].filter((k) => !found[k]);
  if (missing.length) { console.error(`Belum ketemu: ${missing.join(', ')}. Rekam sampai selesai login dan profil terbuka.`); process.exitCode = 1; }
}
