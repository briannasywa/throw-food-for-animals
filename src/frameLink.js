// Zoo Toss — kirim NFT Champion ke Champion Frame (ESP32 + layar OLED) lewat kabel USB, langsung dari halaman game.
//
// Browser berbicara dengan papan lewat Web Serial (Chrome / Edge di komputer; tidak ada di HP, Firefox, Safari).
//
// Sejak 0.33.0 bingkai TIDAK punya Wi-Fi dan tidak membaca blockchain. Halaman inilah yang membaca NFT dari chain
// (src/championChain.js), lalu mengirim datanya lewat kabel; bingkai menyimpannya di flash dan menampilkannya.
// Jadi yang tampil di bingkai adalah NFT pada saat dikirim: tidak berubah sendiri kalau NFT-nya dijual.
// Tidak ada yang lewat server game.
//
// Protokol: satu baris teks tiap arah, 115200 baud (firmware 6+: proyek champion-frame, src/main.cpp). Baris yang
// tidak diawali "ZT" adalah log firmware.
//   (papan menyala)  → ZT BOOT fw=6                  ("saya bingkai, baru menyala"; langsung ditanya lagi)
//   ZT?              → ZT INFO fw=6 cards=<n> max=20
//   ZT NEW           → ZT OK new                      mulai daftar baru; layar belum berubah
//   ZT ADD <kartu>   → ZT OK add <jumlah> | ZT ERR <kenapa>
//                      <kartu> = id|animalId|name|rarity|mutation|wins|mintedAt|owner|sentAt
//   ZT SHOW          → simpan & tampilkan → ZT DONE cards=<n> | ZT FAIL storage

/** Chip USB-serial yang dipakai papan ESP32 (untuk menyaring daftar port di dialog browser). */
export const FRAME_USB_FILTERS = [{ usbVendorId: 0x10c4 }, { usbVendorId: 0x1a86 }, { usbVendorId: 0x0403 }, { usbVendorId: 0x303a }];

export const frameSupported = () => typeof navigator !== 'undefined' && Boolean(navigator.serial);

/** Firmware tertua yang mengerti "ZT ADD" (bingkai tanpa Wi-Fi). Yang lebih tua harus dipasang ulang. */
export const FRAME_MIN_FIRMWARE = 6;
/** Berapa Champion yang disimpan satu bingkai (sama dengan MAX_CARDS di firmware). */
export const FRAME_MAX_CARDS = 20;

/** Alasan gagal → kalimat untuk pemain. */
export const FRAME_FAIL_TEXT = {
  refused: 'The frame refused that Champion. Update the frame firmware (send-to-frame in the champion-frame folder) and try again.',
  full: 'The frame is full: it keeps 20 Champions.',
  storage: 'The frame shows it, but could not save it, so it will be gone when the power goes. Try sending again.',
  silent: 'The frame did not answer in time. Unplug it, plug it in again and retry.',
  'old-firmware': 'This frame has older firmware. Run send-to-frame on it again (in the champion-frame folder), then connect.',
  // membaca NFT dari blockchain di halaman ini (src/championChain.js)
  chain: 'Could not read the NFT from the blockchain. Check the internet connection and try again.',
  'no-token': 'That NFT was not found on the blockchain.',
  // papan yang dipilih bukan bingkai (lihat helloProblem)
  'not-frame': 'That board is running another program, not the Champion Frame firmware. Install the frame firmware on it (send-to-frame in the champion-frame folder), then connect again.',
  'no-data': 'The board sent nothing back. Use a USB cable that carries data and close other programs that use this port (Arduino IDE, a serial monitor). A new board needs the frame firmware installed first.',
};

/**
 * Kenapa hello() tidak dijawab, dari apa yang sempat terdengar di port: papan yang mengirim teks tetapi tidak pernah
 * menjawab "ZT" sedang menjalankan program lain; papan yang tidak mengirim apa pun = kabel / port / papan kosong.
 * @param {{ bytes: number, lines: number } | null | undefined} heard
 * @returns {'not-frame' | 'no-data'}
 */
export const helloProblem = (heard) => ((heard?.bytes || 0) > 0 || (heard?.lines || 0) > 0 ? 'not-frame' : 'no-data');

/** "ZT INFO fw=6 cards=1 max=20" → { fw, cards, max }; null kalau bukan baris INFO. */
export function parseInfo(line) {
  if (typeof line !== 'string' || !line.startsWith('ZT INFO ')) return null;
  const out = {};
  for (const m of line.slice(8).matchAll(/(?:^| )([a-z]+)=(\S*)/g)) out[m[1]] = m[2];
  if (!('fw' in out)) return null;
  return { fw: Number(out.fw) || 0, cards: Number(out.cards) || 0, max: Number(out.max) || 0 };
}

/** Teks satu kolom kartu: hanya ASCII yang bisa digambar layar, tanpa "|" (pemisah kolom), dipotong ke `max`. */
const field = (v, max) => String(v ?? '').normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/\|/g, '').trim().slice(0, max);
/** Bilangan bulat tak negatif sebagai teks ("0" kalau bukan angka). */
const whole = (v) => String(Math.max(0, Math.floor(Number(v) || 0)));

/**
 * Satu Champion sebagai baris kartu untuk "ZT ADD".
 * @param {{ id: number, animalId: string, name: string, rarity: string, mutation: string, wins: number, mintedAt?: number, owner?: string }} card
 * @param {number} [sentAt] waktu kirim (detik unix); bingkai menulis "OWNER ON <tanggal ini>"
 */
export function cardLine(card, sentAt = 0) {
  const owner = /^0x[0-9a-fA-F]{40}$/.test(card.owner || '') ? card.owner.toLowerCase() : '';
  return [whole(card.id), field(card.animalId, 40), field(card.name, 40), field(card.rarity, 16), field(card.mutation, 16),
    whole(card.wins), whole(card.mintedAt), owner, whole(sentAt)].join('|');
}

/**
 * Sesi dengan satu bingkai di atas `transport`: { write(text) → Promise, onLine(fn), close() → Promise }.
 * Dipisah dari Web Serial supaya bisa diuji dengan bingkai tiruan.
 * @param {{ wait?: (ms: number) => Promise<void>, now?: () => number }} [clock] untuk tes
 */
export function createFrameSession(transport, { wait = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now() } = {}) {
  const lines = [];
  let wake = null;
  const seen = { lines: 0, last: '' }; // semua yang pernah dikirim papan, untuk menjelaskan hello() yang gagal
  transport.onLine((line) => { seen.lines++; seen.last = line; lines.push(line); wake?.(); });

  /** Baris berikutnya dari bingkai, atau null setelah `until`. */
  async function nextLine(until) {
    while (!lines.length) {
      const left = until - now();
      if (left <= 0) return null;
      await Promise.race([new Promise((r) => { wake = r; }), wait(Math.min(left, 250))]);
      wake = null;
    }
    return lines.shift();
  }

  /** Kirim satu perintah; baris jawaban pertama yang diawali salah satu `wanted`, atau null. */
  async function ask(command, wanted, ms, onLog) {
    lines.length = 0;
    await transport.write(`${command}\n`);
    const until = now() + ms;
    for (;;) {
      const line = await nextLine(until);
      if (line === null) return null;
      if (wanted.some((w) => line.startsWith(w))) return line;
      if (line.startsWith('[')) onLog?.(line);
    }
  }

  return {
    /**
     * Sapa bingkai. Membuka port me-reset papan ESP32, jadi sapaan pertama biasanya hilang: bingkai mengumumkan
     * "ZT BOOT" saat menyala, jadi ditanya rapat (tiap detik) di awal dan langsung ditanya lagi begitu "ZT BOOT"
     * terdengar. Firmware lama (2) baru menjawab setelah belasan detik, jadi terus ditanya sampai `ms`.
     * @returns {Promise<ReturnType<typeof parseInfo>>} null = tidak ada firmware Champion Frame yang menjawab
     */
    async hello(ms = 45_000) {
      const start = now();
      const until = start + ms;
      while (now() < until) {
        lines.length = 0;
        await transport.write('ZT?\n');
        const stepUntil = Math.min(until, now() + (now() - start < 8000 ? 1000 : 3000));
        for (;;) {
          const line = await nextLine(stepUntil);
          if (line === null) break;
          const info = parseInfo(line);
          if (info) return info;
          if (line.startsWith('ZT BOOT')) break; // baru menyala: tanya lagi sekarang juga
        }
      }
      return null;
    },

    /** Apa yang sempat terdengar dari papan: { bytes, lines, last }. Dipakai saat hello() pulang null. */
    heard() {
      const t = transport.heard?.();
      return { bytes: t?.bytes || 0, lines: seen.lines, last: seen.last };
    },

    /**
     * Ganti isi bingkai dengan `cards` (data NFT yang sudah dibaca dari chain) dan tampilkan. Bingkai menyimpannya.
     * Daftar kosong = kosongkan bingkai. Layar baru berubah di langkah terakhir, jadi kiriman yang gagal di tengah
     * tidak merusak apa yang sedang tampil.
     * @param {Parameters<typeof cardLine>[0][]} cards paling banyak FRAME_MAX_CARDS
     * @param {{ sentAt?: number, onLog?: (line: string) => void }} [opts]
     * @returns {Promise<{ ok: true, count: number } | { ok: false, reason: string, why?: string }>}
     */
    async show(cards, { sentAt = 0, onLog } = {}) {
      if (cards.length > FRAME_MAX_CARDS) return { ok: false, reason: 'full' };
      const started = await ask('ZT NEW', ['ZT OK new', 'ZT ERR'], 8000, onLog);
      if (started === null) return { ok: false, reason: 'silent' };
      if (!started.startsWith('ZT OK')) return { ok: false, reason: 'old-firmware' }; // firmware 5 ke bawah tidak kenal "ZT NEW"
      for (const card of cards) {
        const answer = await ask(`ZT ADD ${cardLine(card, sentAt)}`, ['ZT OK add', 'ZT ERR'], 8000, onLog);
        if (answer === null) return { ok: false, reason: 'silent' };
        if (!answer.startsWith('ZT OK')) {
          const why = answer.slice(7).trim();
          return { ok: false, reason: why === 'full' ? 'full' : 'refused', why };
        }
      }
      const done = await ask('ZT SHOW', ['ZT DONE', 'ZT FAIL', 'ZT ERR'], 15_000, onLog);
      if (done === null) return { ok: false, reason: 'silent' };
      if (done.startsWith('ZT FAIL')) return { ok: false, reason: done.split(' ').pop() };
      if (!done.startsWith('ZT DONE')) return { ok: false, reason: 'refused', why: done.slice(7).trim() };
      return { ok: true, count: Number(/cards=(\d+)/.exec(done)?.[1]) || 0 };
    },

    close: () => transport.close(),
  };
}

/**
 * Buka port Web Serial sebagai transport baris teks.
 *
 * Garis kontrol (DTR / RTS) sengaja tidak disentuh. Browser membuka port dengan keduanya aktif; pada papan ESP32
 * itu me-reset papan sekali (seperti Arduino) dan sesudahnya papan berjalan normal. Mematikan keduanya lewat
 * setSignals (0.31.0) justru me-reset papan sekali lagi: driver menurunkan DTR lebih dulu, dan "RTS aktif + DTR
 * mati" adalah persis sinyal reset rangkaian auto-reset ESP32.
 */
export async function openSerialTransport(port) {
  await port.open({ baudRate: 115200 });
  const writer = port.writable.getWriter();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const heard = { bytes: 0 };
  let onLine = () => {};
  let buffer = '';
  let closed = false;
  let reader = null;
  const take = (value) => {
    heard.bytes += value.byteLength;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, '').trim();
      buffer = buffer.slice(nl + 1);
      if (line) onLine(line);
    }
    if (buffer.length > 4000) buffer = ''; // sampah tanpa ganti baris (mis. baud lain): buang
  };
  // Papan yang ter-reset saat port dibuka mengirim sinyal kacau sesaat. Browser melaporkannya sebagai galat baca
  // yang TIDAK fatal (framing / break / overrun): pembaca yang sedang dipakai mati, tetapi port.readable memberi
  // aliran baru. Jadi pembaca diambil ulang sampai port benar-benar hilang (port.readable null) atau ditutup.
  const pump = (async () => {
    let failures = 0;
    while (!closed && port.readable && failures < 50) {
      reader = port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return; // dibatalkan oleh close()
          if (value?.byteLength) { failures = 0; take(value); }
        }
      } catch (err) {
        failures++;
        buffer = '';
        if (!closed) console.warn('[frame] serial read problem, reading on', err?.name || err);
        await new Promise((r) => setTimeout(r, 20));
      } finally {
        try { reader.releaseLock(); } catch { /* abaikan */ }
      }
    }
  })();
  return {
    write: (text) => writer.write(encoder.encode(text)),
    onLine: (fn) => { onLine = fn; },
    heard: () => ({ ...heard }),
    async close() {
      if (closed) return;
      closed = true;
      try { await reader?.cancel(); } catch { /* sudah tertutup */ }
      try { await pump; } catch { /* abaikan */ }
      try { writer.releaseLock(); } catch { /* abaikan */ }
      try { await port.close(); } catch { /* abaikan */ }
    },
  };
}
