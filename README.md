# Overlay Game (versi publik, tahap 1)

Situs tempat streamer masuk dengan Google/Discord, mengisi data rank, lalu menampilkannya di OBS
lewat alamat rahasia. Perubahan muncul langsung di layar.

## Coba di komputer sendiri (Windows)

1. Pasang Node.js 22 atau lebih baru dari nodejs.org.
2. Klik dua kali `MULAI.bat`, lalu buka http://localhost:3000 (jangan 127.0.0.1).
3. Tekan **Masuk (mode coba di komputer ini)**.

Data tersimpan di folder `data`. Mode coba hanya bisa aktif di localhost.

## Pasang untuk umum (server Linux)

Perlu: VPS dengan Docker, domain yang sudah diarahkan ke VPS, port 80 dan 443 terbuka.

1. Salin `.env.example` menjadi `.env` dan isi semuanya. Untuk `APP_SECRET`: `openssl rand -hex 32`.
   `POSTGRES_PASSWORD` pakai huruf dan angka saja.
2. Buat kunci masuk Google dan/atau Discord (petunjuk ada di `.env.example`).
3. `docker compose up -d --build`
4. Cek `https://domain-anda/health` menjawab `{"ok":true}`.

Cadangan database (jadwalkan harian):

    docker compose exec -T db pg_dump -U overlay overlay > cadangan.sql

## Tes

    npm install
    npm test

## Rank otomatis

| Game | Sumber | Perlu |
| --- | --- | --- |
| Mobile Legends | Rone Arena (tidak resmi) | `CONTACT` |
| Dota 2 | OpenDota | tidak perlu kunci; data match publik harus dinyalakan di game |
| PUBG PC/Konsol | resmi | `PUBG_API_KEY` |
| CS2 | FACEIT resmi | `FACEIT_API_KEY` |
| Clash Royale, Brawl Stars | resmi Supercell | kunci masing-masing |

Coba di komputer sendiri: salin `.env.example` jadi `.env`, hapus baris `BASE_URL`, `DOMAIN`, `APP_SECRET`,
isi kunci yang dimiliki, lalu jalankan `MULAI.bat`.

Aturan Rone: layanan harus gratis tanpa iklan dan sponsor (selain itu perlu izin tertulis), kredit harus
tampil (sudah otomatis di kartu), dan ada aturan baru mulai 1 Februari 2027. Baca HOSTED_API_TERMS.md mereka.

Honor of Kings, Free Fire, PUBG Mobile, Roblox: tidak ada sumber resmi untuk rank, pakai isian manual.
Valorant dan League of Legends: Riot mewajibkan production key yang harus diajukan dulu.

## Belum ada

- Redis dan worker terpisah: batas request dan penyegaran ada di satu proses, jadi jalankan satu server aplikasi saja.
- Halaman admin, pencatatan audit, pemantauan, syarat layanan dan kebijakan privasi.
  Semua ini perlu sebelum dibuka untuk umum.
