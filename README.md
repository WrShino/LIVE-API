# Overlay Game (versi publik, tahap 1)

Situs tempat streamer masuk dengan Google/Discord/email (kode lewat Resend), mengisi data rank, lalu menampilkannya di OBS
lewat alamat rahasia. Perubahan muncul langsung di layar.

## Coba di komputer sendiri (Windows)

1. Pasang Node.js 22 atau lebih baru dari nodejs.org.
2. Klik dua kali `MULAI.bat`, lalu buka http://localhost:3000 (jangan 127.0.0.1).
3. Tekan **Masuk (mode coba di komputer ini)**.

Perlu MySQL 8 atau MariaDB, dan `DATABASE_URL` di `.env`. Mode coba hanya bisa aktif di localhost.

## Pasang untuk umum (server Linux)

Perlu: VPS dengan Docker, domain yang sudah diarahkan ke VPS, port 80 dan 443 terbuka.

1. Salin `.env.example` menjadi `.env` dan isi semuanya. Untuk `APP_SECRET`: `openssl rand -hex 32`.
   `MYSQL_PASSWORD` pakai huruf dan angka saja.
2. Buat kunci masuk Google dan/atau Discord (petunjuk ada di `.env.example`).
3. `docker compose up -d --build`
4. Cek `https://domain-anda/health` menjawab `{"ok":true}`.

Cadangan database (jadwalkan harian):

    docker compose exec -T db sh -c 'mysqldump --no-tablespaces -u overlay -p"$MYSQL_PASSWORD" overlay' > cadangan.sql

## Tes

    npm install
    npm test

Tes memakai database `overlay_test` (isinya dihapus), pengguna dan sandi `overlay`; ganti lewat `TEST_DATABASE_URL`.

## Rank otomatis

Data disegarkan tiap 10 detik selama overlay terbuka. Overlay yang tidak ditampilkan 7 hari diputus dari akun gamenya.

| Game | Sumber | Perlu |
| --- | --- | --- |
| Mobile Legends | Moonton langsung (tidak didokumentasikan) | `ML_LOGIN_URL`, `ML_INFO_URL` |
| Dota 2 | OpenDota | tidak perlu kunci; data match publik harus dinyalakan di game |
| PUBG PC/Konsol | resmi | `PUBG_API_KEY` |
| CS2 | FACEIT resmi | `FACEIT_API_KEY` |
| Clash of Clans, Clash Royale, Brawl Stars | resmi Supercell | kunci masing-masing |
| Chess.com | API publik | tidak perlu kunci |
| Valorant | HenrikDev (tidak resmi) | `VALORANT_API_KEY` (opsional; streamer bisa mengisi key sendiri) |
| League of Legends, TFT | resmi Riot | `RIOT_LOL_API_KEY`, `RIOT_TFT_API_KEY` |
| Lichess | API publik | tidak perlu kunci |
| Apex Legends | apexlegendsstatus.com (tidak resmi) | `APEX_API_KEY` |
| Brawlhalla (1v1) | resmi | `BRAWLHALLA_API_KEY` |
| Deadlock | deadlock-api.com (komunitas) | tidak perlu kunci |
| Overwatch | OverFast (tidak resmi, membaca halaman Blizzard) | tidak perlu kunci; profil harus publik |

Coba di komputer sendiri: salin `.env.example` jadi `.env`, hapus baris `BASE_URL`, `DOMAIN`, `APP_SECRET`,
isi kunci yang dimiliki, lalu jalankan `MULAI.bat`.

### Live chat

Menu **Live chat** memberi alamat kedua (`/o/<token>/chat`) untuk sumber Browser OBS. Sambungan dibuat hanya saat halaman itu terbuka.

| Platform | Cara | Syarat |
| --- | --- | --- |
| YouTube | membaca halaman live (tidak resmi) | tidak perlu kunci; live harus publik |
| Twitch | IRC resmi, anonim | tidak perlu kunci |
| TikTok (premium) | Chromium tanpa layar di server membuka halaman live (tidak resmi, `src/tiktok.js`) | pasang sekali: `npx playwright-core install --with-deps chromium`; tanpa kunci, maksimal 3 live serentak |
| TikTok (lainnya) | [Euler Stream](https://www.eulerstream.com) (pihak ketiga, tidak resmi) | pengguna mengisi API key sendiri |

Facebook dan Kick belum didukung.

**Tutorial key Euler Stream (akun non-premium):**

1. Daftar gratis di https://www.eulerstream.com/register (email atau akun sosial).
2. Buka https://www.eulerstream.com/dashboard, buat API key, lalu salin. Key hanya tampil utuh sekali.
3. Di menu **Live chat**, tempel key di kolom API key, klik **Simpan key**.
4. Isi nama pengguna TikTok, klik **Sambungkan**. Chat masuk saat Anda sedang live.

Paket gratis (Desember 2026): 1.500 request per hari dan 25 sambungan live serentak; cek https://www.eulerstream.com/pricing.

### Mobile Legends

Alamat endpoint Moonton tidak disertakan. Ambil dari akun sendiri:

1. Buka halaman resmi mobilelegends.com yang meminta login dengan ID, Server, dan kode surat game.
2. Tekan F12 > Network, centang Preserve log, lalu login dan buka profil Anda.
3. Klik kanan daftar request > Save all as HAR (pilih yang menyertakan data sensitif kalau ditanya).
Kalau `ML_NICK_URL` diisi, tombol Kirim kode lebih dulu menampilkan nama akun untuk dikonfirmasi. ID dan Server pemain dikirim ke layanan pihak ketiga itu; foto profil tidak tersedia.

Saat dihitung dari bintang, overlay juga menampilkan rekap sesi (bintang bersih, menang/kalah, grafik, lencana beruntun). Isi Target bintang di Isi manual untuk menampilkan sisa bintang.

Kalau data menang/kalah tidak tersedia (MLBB Academy ditutup), angkanya dihitung dari bintang: naik = menang, turun = kalah. Angka awal bisa diketik di Isi manual. Kalah yang ditahan Star Protection dan match saat overlay tertutup tidak terhitung.

Tombol Kirim kode memanggil `ML_SENDVC_URL` (maksimal 3 kali per jam per pengguna dan per akun). Kalau kosong, pemain meminta kode di situs resmi, lalu memasukkannya di sini.

4. `node scripts/ml-har.js rekaman.har`, salin hasilnya ke `.env`, lalu **hapus file HAR** (isinya token Anda).

Endpoint ini tidak didokumentasikan: bisa berubah kapan saja, dan memakainya dari server bisa melanggar syarat Moonton.

Honor of Kings, Free Fire, PUBG Mobile, Roblox: tidak ada sumber resmi untuk rank, pakai isian manual.
Riot mewajibkan persetujuan untuk produk publik (dan opt-in pemain untuk Valorant). API HenrikDev tidak resmi: bisa berhenti atau kuncinya dicabut.

## Bot Discord

Perintah `/rank` (kartu rank, terlihat di channel) dan `/overlay` (alamat OBS, hanya terlihat oleh pemiliknya).
Pengguna harus sudah masuk di website dengan Discord. Data `/rank` adalah data terakhir yang tersimpan.

1. Isi `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, dan `DISCORD_PUBLIC_KEY` di `.env`, lalu jalankan ulang.
   Perintah didaftarkan otomatis saat server menyala.
2. Developer Portal > General Information > Interactions Endpoint URL: `https://domain-anda/discord/interactions`.
3. Pasang bot: `https://discord.com/oauth2/authorize?client_id=CLIENT_ID&scope=applications.commands`

## Belum ada

- Redis dan worker terpisah: batas request dan penyegaran ada di satu proses, jadi jalankan satu server aplikasi saja.
- Halaman admin, pencatatan audit, pemantauan, syarat layanan dan kebijakan privasi.
  Semua ini perlu sebelum dibuka untuk umum.

## Premium

Akun premium bisa menyusun bentuk overlay sendiri (menu Tampilan) dan membuat overlay tanpa batas. Pembayaran diurus manual: pembeli mengirim ID akun dari menu Akun, lalu tambahkan ke `PREMIUM_USER_IDS` di `.env` dan jalankan ulang.
