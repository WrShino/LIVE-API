// Masuk dengan email: langkah 1 kirim kode, langkah 2 masukkan kode.
const form = document.getElementById('emailform');
const { email, code } = form.elements;
const button = form.querySelector('button');
const box = document.getElementById('codebox');
const msg = document.getElementById('emailmsg');

// Ganti alamat = mulai lagi dari kirim kode.
email.oninput = () => { box.hidden = true; code.required = false; button.textContent = 'Kirim kode'; };
form.onsubmit = async (event) => {
  event.preventDefault();
  button.disabled = true;
  msg.textContent = '';
  try {
    const login = !box.hidden;
    const res = await fetch(login ? '/auth-email' : '/auth-email/code', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.value, code: code.value }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error?.message || 'Gagal. Coba lagi.');
    if (login) return location.assign('/otomatis');
    box.hidden = false;
    code.required = true;
    code.focus();
    button.textContent = 'Masuk';
    msg.textContent = 'Kode sudah dikirim. Cek juga folder spam.';
  } catch (e) {
    msg.textContent = e.message === 'Failed to fetch' ? 'Tidak bisa menghubungi server. Cek internet.' : e.message;
  } finally {
    button.disabled = false;
  }
};
