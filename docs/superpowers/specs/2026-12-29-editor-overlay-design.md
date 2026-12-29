# Rancangan: editor overlay geser-taruh (premium)

## Tujuan
Pengguna premium menyusun sendiri bentuk overlaynya, tanpa menulis kode.

## Pendekatan
- A. HTML + CSS sendiri: paling bebas, kerja kecil, tapi pengguna harus bisa CSS.
- **B. Editor geser-taruh (dipilih):** mudah dipakai, kerja lebih besar, bebas sebatas elemen yang tersedia.

## Yang bisa diatur
- Ukuran kanvas, warna dan transparansi latar, sudut.
- Elemen data: nama, game, ikon rank, rank, bintang, bar, 5 match terakhir, hari ini, menang, kalah, hero power, top global, info, counter, sumber data.
- Elemen tambahan: teks bebas dan kotak warna (hiasan).
- Per elemen: posisi, ukuran, warna, font (yang sudah ada di situs), tebal, rata teks, tampil/sembunyi, urutan lapisan.

## Editor
- Geser elemen dengan mouse atau jari, ubah ukuran dari sudutnya, angka persis di panel samping, geser halus dengan tombol panah.
- Mulai dari susunan yang meniru kartu sekarang. Ada tombol "Kembalikan awal".
- Pratinjau memakai data overlay itu sendiri. Perubahan baru tampil di OBS setelah "Simpan".

## Penyimpanan dan keamanan
- Susunan disimpan di data overlay (`data.layout`), tanpa perubahan tabel.
- Server menyaring semua nilai: jenis elemen dikenal, angka dibatasi, warna hex, teks dipotong, maksimal 40 elemen.
- Tidak ada HTML, CSS, atau JavaScript buatan pengguna.

## Premium
- Aktivasi manual: `PREMIUM_USER_IDS` di `.env` (ID akun, dipisah koma).
- Dashboard menampilkan ID akun supaya pembeli bisa mengirimkannya.
- Menyimpan susunan ditolak server untuk akun gratis.
- Premium dicabut: susunan tetap tersimpan, overlay kembali ke tema biasa.

## Di luar versi pertama
Unggah gambar, font dari luar, animasi per elemen, putar elemen, berbagi template, pembayaran otomatis.

## Diserahkan ke pembuat
Nama berkas, bentuk JSON, rincian tampilan editor. MENANG/KALAH tetap tampil menutupi seluruh kanvas.

## Selesai bila
`npm test` lulus (penyaringan susunan, penolakan akun gratis), geser-taruh teruji di browser, dan overlay lama tidak berubah.
