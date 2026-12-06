// Zoo Toss — battle teman (sejak 0.26.0): angka & daftar yang dipakai server (server/rooms.js) dan browser.
//
// Dua pemain bertemu lewat PIN 6 angka dan bertarung giliran demi giliran secara langsung (dua-duanya online).
// Pertandingan persahabatan: tidak mengubah trofi, uang, jatah battle harian, atau kemenangan hewan (supaya tidak
// bisa dipakai untuk saling memberi kemenangan). Aturan tarungnya sama dengan battle biasa (src/battleRules.js).

export const PIN_LENGTH = 6;
export const TURN_SECONDS = 30;      // waktu memilih aksi; lewat itu AI memilihkan
export const CHAT_MAX = 80;          // panjang pesan chat
export const CHAT_KEEP = 30;         // pesan terakhir yang disimpan di room
export const CHAT_GAP_MS = 700;      // jeda antar pesan satu pemain

/** Stiker siap pakai (dikirim sebagai id; yang tidak ada di daftar ditolak server). */
export const STICKERS = [
  { id: 'gg', emoji: '🤝', label: 'Good game' },
  { id: 'nice', emoji: '👏', label: 'Nice move' },
  { id: 'wow', emoji: '😮', label: 'Wow' },
  { id: 'lol', emoji: '😂', label: 'Haha' },
  { id: 'cry', emoji: '😭', label: 'Oh no' },
  { id: 'grr', emoji: '😤', label: 'Grr' },
  { id: 'fire', emoji: '🔥', label: 'On fire' },
  { id: 'luck', emoji: '🍀', label: 'Lucky' },
  { id: 'love', emoji: '❤️', label: 'Love it' },
  { id: 'hmm', emoji: '🤔', label: 'Hmm' },
  { id: 'hurry', emoji: '⏰', label: 'Hurry up' },
  { id: 'bye', emoji: '👋', label: 'Bye' },
];
export const stickerById = (id) => STICKERS.find(s => s.id === id) || null;

export const isPin = (v) => typeof v === 'string' && new RegExp(`^[0-9]{${PIN_LENGTH}}$`).test(v);

/** PIN yang diketik pemain: spasi / tanda hubung dibuang. */
export const cleanPin = (v) => String(v ?? '').replace(/[^0-9]/g, '').slice(0, PIN_LENGTH);

/** PIN untuk ditampilkan: "482 913". */
export const formatPin = (pin) => `${String(pin).slice(0, 3)} ${String(pin).slice(3)}`;

// Karakter kontrol, spasi tanpa lebar, dan pengatur arah teks (ditulis sebagai escape supaya terlihat di editor)
const HIDDEN_CHARS = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/g;

/**
 * Pesan chat yang dirapikan: karakter kontrol & pengatur arah teks dibuang, spasi dirapatkan, dipotong CHAT_MAX.
 * Hasilnya teks biasa; browser menampilkannya dengan textContent (tidak pernah sebagai HTML).
 * @returns {string} '' kalau tidak ada isinya
 */
export function cleanChat(text) {
  if (typeof text !== 'string') return '';
  return [...text.replace(HIDDEN_CHARS, ' ').replace(/\s+/g, ' ').trim()].slice(0, CHAT_MAX).join('');
}
