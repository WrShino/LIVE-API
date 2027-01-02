// Hanya saat baru masuk: pindah halaman di tab yang sama tidak menampilkannya lagi.
try {
  if (sessionStorage.splash) document.documentElement.classList.add('no-splash');
  sessionStorage.splash = '1';
} catch {}
