// Zoo Toss — CAPTCHA Cloudflare Turnstile untuk login (sejak 0.21.0, NONAKTIF sampai site key diisi).
//
// Tiap pengunjung otomatis dibuatkan akun guest; tanpa CAPTCHA, bot bisa membuat akun guest sebanyak-banyaknya.
// Mengaktifkan (lihat docs/operations.md → CAPTCHA):
//   1. Cloudflare → Turnstile → buat widget untuk domain game → dapat site key & secret key.
//   2. Supabase → Authentication → Attack Protection → CAPTCHA → Turnstile + secret key.
//   3. Vercel env VITE_PUBLIC_TURNSTILE_SITE_KEY = site key (publik), lalu redeploy.
// Langkah 2 & 3 harus bersamaan: Supabase menolak login tanpa token begitu CAPTCHA dinyalakan.
//
// Widget "interaction-only": biasanya tidak terlihat sama sekali; hanya muncul kalau Cloudflare ragu.

const SITE_KEY = import.meta.env.VITE_PUBLIC_TURNSTILE_SITE_KEY || '';
export const CAPTCHA_ON = /^[0-9A-Za-z_-]{10,}$/.test(SITE_KEY);

let scriptPromise = null;
function loadTurnstile() {
  scriptPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile missing')));
    s.onerror = () => { scriptPromise = null; reject(new Error('turnstile blocked')); };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

/** Token CAPTCHA untuk satu login, atau undefined kalau CAPTCHA tidak aktif. */
export async function captchaToken() {
  if (!CAPTCHA_ON) return undefined;
  const turnstile = await loadTurnstile();
  return new Promise((resolve, reject) => {
    const box = document.createElement('div');
    box.className = 'zt-captcha';
    document.body.appendChild(box);
    let id = null;
    const done = (fn) => (arg) => {
      try { if (id !== null) turnstile.remove(id); } catch { /* sudah dilepas */ }
      box.remove();
      fn(arg);
    };
    id = turnstile.render(box, {
      sitekey: SITE_KEY,
      appearance: 'interaction-only',
      callback: done(resolve),
      'error-callback': done(() => reject(new Error('captcha failed'))),
      'timeout-callback': done(() => reject(new Error('captcha timeout'))),
    });
  });
}
