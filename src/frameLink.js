// Zoo Toss — kirim NFT Champion ke Champion Frame (ESP32 + layar OLED) lewat kabel USB, langsung dari halaman game.
//
// Browser berbicara dengan papan lewat Web Serial (Chrome / Edge di komputer; tidak ada di HP, Firefox, Safari).
// Yang dikirim hanya pengaturan: token mana yang ditampilkan, wallet pemiliknya, dan (kalau perlu) Wi-Fi. Bingkai lalu
// membaca blockchain sendiri. Tidak ada yang lewat server game; password Wi-Fi hanya pergi ke papan lewat kabel.
//
// Protokol: satu baris teks tiap arah, 115200 baud (firmware: proyek champion-frame, src/main.cpp). Baris yang
// tidak diawali "ZT" adalah log firmware.
//   ZT?                  → ZT INFO fw=3 ssid=<nama|-> wallet=<0x…|-> token=<n> cards=<n> wifi=<on|off>
//   (papan menyala)      → ZT BOOT fw=3     (firmware 3+: "saya bingkai, baru menyala"; langsung ditanya lagi)
//   ZT SET <kunci>=<isi> → ZT OK <kunci> | ZT ERR …        (ssid, pass, wallet, token)
//   ZT GO                → ZT CARD id|name|rarity|mutation|wins|owner (per Champion), lalu ZT DONE cards=<n>
//                          atau ZT FAIL <wifi-not-seen|wifi-join|chain|no-wifi-set>

/** Chip USB-serial yang dipakai papan ESP32 (untuk menyaring daftar port di dialog browser). */
export const FRAME_USB_FILTERS = [{ usbVendorId: 0x10c4 }, { usbVendorId: 0x1a86 }, { usbVendorId: 0x0403 }, { usbVendorId: 0x303a }];

export const frameSupported = () => typeof navigator !== 'undefined' && Boolean(navigator.serial);

/** Alasan gagal dari firmware → kalimat untuk pemain. */
export const FRAME_FAIL_TEXT = {
  'wifi-not-seen': 'The frame does not see that Wi-Fi network. It needs a 2.4 GHz network.',
  'wifi-join': 'The frame could not join the Wi-Fi. Check the password.',
  chain: 'The frame joined Wi-Fi, but the blockchain did not answer. Try another network.',
  'no-wifi-set': 'The frame has no Wi-Fi yet. Fill in the Wi-Fi name and password.',
  refused: 'The frame refused that setting.',
  silent: 'The frame did not answer in time. Unplug it, plug it in again and retry.',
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

/** "ZT INFO fw=2 ssid=uhuy …" → { fw, ssid, wallet, token, cards, wifi }; null kalau bukan baris INFO. */
export function parseInfo(line) {
  if (typeof line !== 'string' || !line.startsWith('ZT INFO ')) return null;
  const out = {};
  // nama Wi-Fi boleh berisi spasi: isi tiap kunci berjalan sampai " <kunci berikutnya>="
  const re = /(?:^| )(fw|ssid|wallet|token|cards|wifi)=(.*?)(?= (?:fw|ssid|wallet|token|cards|wifi)=|$)/g;
  for (const m of line.slice(8).matchAll(re)) out[m[1]] = m[2];
  if (!('fw' in out)) return null;
  return {
    fw: Number(out.fw) || 0,
    ssid: out.ssid && out.ssid !== '-' ? out.ssid : '',
    wallet: out.wallet && out.wallet !== '-' ? out.wallet : '',
    token: Number(out.token) || 0,
    cards: Number(out.cards) || 0,
    wifi: out.wifi === 'on',
  };
}

/** Isi yang aman dikirim dalam satu baris (tanpa ganti baris / karakter kontrol), dipotong ke `max`. */
const oneLine = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max);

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
     * Sapa bingkai. Membuka port me-reset papan ESP32, jadi sapaan pertama biasanya hilang:
     *   - firmware 3+ mengumumkan "ZT BOOT" saat menyala dan menunggu sapaan sebentar sebelum membaca chain, jadi
     *     ditanya rapat (tiap detik) di awal dan langsung ditanya lagi begitu "ZT BOOT" terdengar;
     *   - firmware 2 baru menjawab setelah selesai tersambung ke Wi-Fi & membaca chain (belasan detik), jadi terus
     *     ditanya sampai `ms`.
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
     * Pasang pengaturan lalu minta bingkai menampilkannya.
     * @param {{ wallet?: string, token?: number, wifi?: { ssid: string, pass: string } | null }} what
     * @returns {Promise<{ ok: true, cards: object[] } | { ok: false, reason: string }>}
     */
    async send({ wallet = '', token = 0, wifi = null }, onLog) {
      const settings = [['wallet', oneLine(wallet, 42)], ['token', String(Math.max(0, Math.floor(Number(token) || 0)))]];
      if (wifi) settings.push(['ssid', oneLine(wifi.ssid, 32)], ['pass', oneLine(wifi.pass, 64)]);
      for (const [key, value] of settings) {
        // bingkai yang sedang membaca chain (tiap dua menit) baru membaca perintah setelah selesai: beri waktu
        const answer = await ask(`ZT SET ${key}=${value}`, [`ZT OK ${key}`, 'ZT ERR'], 30_000);
        if (answer === null) return { ok: false, reason: 'silent' };
        if (!answer.startsWith('ZT OK')) return { ok: false, reason: 'refused' };
      }
      lines.length = 0;
      await transport.write('ZT GO\n');
      const cards = [];
      const until = now() + 120_000;
      for (;;) {
        const line = await nextLine(until);
        if (line === null) return { ok: false, reason: 'silent' };
        if (line.startsWith('ZT CARD ')) {
          const [id, name, rarity, mutation, wins, owner] = line.slice(8).split('|');
          cards.push({ id: Number(id) || 0, name: name || '', rarity: rarity || '', mutation: mutation || '', wins: Number(wins) || 0, owner: owner || '' });
        } else if (line.startsWith('ZT DONE')) return { ok: true, cards };
        else if (line.startsWith('ZT FAIL')) return { ok: false, reason: line.split(' ').pop() };
        else if (line.startsWith('[')) onLog?.(line);
      }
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
