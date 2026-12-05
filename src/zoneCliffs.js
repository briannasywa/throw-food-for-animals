// Zoo Toss — tebing voxel bertingkat di kiri-kanan lintasan, bertema per zona.
// Warna dari art-direction/palette.json (biome + Shared.cliff). Kotak tidak langsung jadi mesh: semuanya masuk ke
// ChunkBatcher (chunkBatcher.js) yang menggabungkannya per potongan 100 unit supaya bisa di-cull oleh far clip.

// rock = badan tebing, dark = teras paling belakang, cap = lapisan atas, band = garis lapisan batu,
// deco = jenis hiasan di atas teras, glow = warna hiasan yang berpendar (bloom), glowStrength = kekuatan pendar
// hiasan (glowPower = 1 + ini, default 0.7), trackGlow = kekuatan pendar curb lintasan (default 1.6).
// Toxic, Glow Sea & Galaxy diredupkan ±35% (revisi AD 0.20.0: terlalu silau)
const THEMES = {
  lobby:     { rock: '#9C8F84', dark: '#7A6F66', cap: '#7AD15A', band: '#B3A699', deco: 'tree', leaf: '#3CCB5A', trunk: '#8B5A2B', heightMul: 0.85 },
  farm:      { rock: '#B3A08A', dark: '#93806C', cap: '#A3E38A', band: '#FFE29A', deco: 'hay', leaf: '#8EE06A', trunk: '#8B5A2B', heightMul: 0.7 },
  jungle:    { rock: '#7A6F66', dark: '#5E5650', cap: '#13703A', band: '#2FA84F', deco: 'jungle', leaf: '#13703A', trunk: '#6B4423', flower: '#FF9A3D', heightMul: 1.15 },
  toxic:     { rock: '#5B4A6B', dark: '#3A2F4F', cap: '#2C2340', band: '#4A3B5C', deco: 'slime', glow: '#8CFF3A', glowStrength: 0.35, trackGlow: 1.4, trunk: '#5B4A6B', heightMul: 1.0 },
  lava:      { rock: '#3B2A2A', dark: '#2A1D1D', cap: '#4A3434', band: '#2A1D1D', deco: 'lava', glow: '#FF5A1F', ember: '#FFB33A', heightMul: 1.35 },
  glow_sea:  { rock: '#1F3A6B', dark: '#17305A', cap: '#2A4A80', band: '#17305A', deco: 'coral', glow: '#3FF0FF', glowStrength: 0.55, trackGlow: 1.55, coral: '#FF5FD2', heightMul: 1.0 },
  christmas: { rock: '#9C8F84', dark: '#7A6F66', cap: '#F2E6D8', band: '#E3D2C0', deco: 'pine', leaf: '#1E8C4E', trunk: '#8B5A2B', candy: '#E8384F', heightMul: 0.95 },
  frost:     { rock: '#7FD3FF', dark: '#5FB5E6', cap: '#F2F7FF', band: '#A9DDF7', deco: 'ice', ice: '#CFEFFF', heightMul: 1.25 },
  galaxy:    { rock: '#2A1B4F', dark: '#1E1440', cap: '#3A2A66', band: '#B57BFF', deco: 'crystal', glow: '#FFF27A', glowStrength: 0.3, trackGlow: 1.3, nebula: '#B57BFF', heightMul: 1.5 },
};

// Teras: jarak dari tengah lintasan, lebar, langkah blok sepanjang Z, tinggi min–maks.
// environment-spec v1 §2.3: lintasan 36 m → teras 1–3 digeser keluar 6 m, teras 3 sedikit dinaikkan,
// dan teras 4 = tembok belakang (warna dark + cap, tanpa hiasan) yang menutup langit kosong dari kamera chase.
const TIERS = [
  { inner: 21, width: 8,  step: 8,  hMin: 5,  hMax: 8 },
  { inner: 29, width: 10, step: 12, hMin: 11, hMax: 17 },
  { inner: 39, width: 16, step: 16, hMin: 24, hMax: 36 },
  { inner: 55, width: 34, step: 24, hMin: 45, hMax: 75, wall: true },
];
const WALL_MAX_H = 90; // tinggi teras 4 setelah dikali heightMul tidak lebih dari ini

/** Warna tebing per zona (dipakai juga untuk warna tanah dasar 900 m). */
export function cliffTheme(zoneId) { return THEMES[zoneId] || THEMES.lobby; }

// angka acak tetap (sama setiap kali dimuat), supaya bentuk tebing tidak berubah-ubah
const rnd = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

// Fungsi kotak bertema: nama bahan (rock/cap/glow/...) → warna zona, masuk ke lapisan solid atau glow
function themedBox(batcher, t, lite) {
  const COLORS = {
    rock: t.rock, dark: t.dark, cap: t.cap, band: t.band,
    leaf: t.leaf || '#3CCB5A', trunk: t.trunk || '#8B5A2B', ice: t.ice || '#CFEFFF',
    accent: t.flower || t.coral || t.candy || t.ember || t.nebula || t.ice || '#FF3D7F',
  };
  const glowPower = 1 + (t.glowStrength ?? 0.7);
  const box = (mat, w, h, d, x, y, z, layer = 'solid') => {
    if (mat === 'glow') batcher.box('glow', t.glow || '#FFFFFF', w, h, d, x, y, z, glowPower);
    else batcher.box(layer, COLORS[mat], w, h, d, x, y, z);
  };
  box.lite = lite;
  return box;
}

/**
 * @param batcher ChunkBatcher bersama untuk seluruh lintasan
 * @param lite  mode ringan (HP / perangkat lemah): tanpa teras ke-3 dan tanpa detail kecil
 * @param blocker opsional (minX, minY, minZ, maxX, maxY, maxZ) => void: tiap blok teras didaftarkan sebagai
 *                penghalang kamera orbit (robloxSeamlessWorld.js), supaya kamera tidak masuk ke dalam tebing
 * @param wallSteps zona pertama (Lobby): blok pertama teras 3 & 4 turun bertangga ke arah courtyard,
 *              supaya ujung tembok tidak berupa bidang rata yang menghadap courtyard (revisi AD 0.16.0)
 */
export function buildZoneCliffs(batcher, zone, startZ, endZ, { lite = false, blocker = null, wallSteps = false } = {}) {
  const t = THEMES[zone.id] || THEMES.lobby;
  const box = themedBox(batcher, t, lite);
  const seed = zone.minDist * 0.37 + 1;
  const lengthZ = endZ - startZ;

  for (const side of [-1, 1]) {
    TIERS.forEach((tier, ti) => {
      if (lite && ti === 2) return; // HP: teras 3 tidak dibuat (teras 4 tetap, karena menutup void)
      const n = Math.ceil(lengthZ / tier.step);
      for (let i = 0; i < n; i++) {
        const k = seed + side * 1000 + ti * 100 + i;
        const z0 = startZ + i * tier.step;
        const d = Math.min(tier.step, endZ - z0);
        if (d <= 0.5) continue;
        const zc = z0 + d / 2;
        let h = (tier.hMin + rnd(k) * (tier.hMax - tier.hMin)) * t.heightMul;
        if (tier.wall) h = Math.min(WALL_MAX_H, h);
        const jx = (rnd(k + 0.5) - 0.5) * 2;           // tepi teras sedikit maju-mundur, tidak lurus
        const w = tier.width + Math.abs(jx);
        const inner = tier.inner;
        const xc = side * (inner + jx + w / 2);
        const rock = ti >= 2 ? 'dark' : 'rock';

        const layer = tier.wall ? 'wall' : 'solid';
        if (wallSteps && ti >= 2 && i === 0) {
          // anak tangga: makin dekat ke courtyard makin rendah (tinggi relatif terhadap blok ini)
          const fr = tier.wall ? [0.3, 0.5, 0.7, 0.88] : [0.5, 0.8];
          const sd = d / fr.length;
          fr.forEach((f, j) => {
            const hh = h * f, zz = z0 + sd * (j + 0.5);
            box(rock, w, hh, sd, xc, hh / 2, zz, layer);
            box('cap', w + 0.6, 1.2, sd + 0.2, xc, hh + 0.6, zz, layer);
          });
          continue;
        }
        box(rock, w, h, d, xc, h / 2, zc, layer);
        // lapisan atas (rumput/salju/kerak) sedikit lebih lebar → terlihat seperti tepi voxel
        box('cap', w + 0.6, 1.2, d + 0.2, xc, h + 0.6, zc, layer);
        blocker?.(xc - (w + 0.6) / 2, 0, zc - (d + 0.2) / 2, xc + (w + 0.6) / 2, h + 1.2, zc + (d + 0.2) / 2);
        if (tier.wall) continue; // teras 4: tanpa garis batu dan hiasan, supaya tetap murah
        // garis lapisan batu di muka tebing yang menghadap lintasan
        if (!lite && ti > 0 && rnd(k + 1.3) > 0.35) {
          box('band', 0.4, 1.0, d * 0.9, side * (inner + jx) - side * 0.15, h * (0.35 + rnd(k + 2) * 0.3), zc);
        }
        // batu pecahan di kaki teras pertama
        if (!lite && ti === 0 && rnd(k + 3.1) > 0.6) {
          const s = 1.6 + rnd(k + 4) * 1.6;
          box('rock', s, s * 0.8, s, side * (inner - 0.9), s * 0.4, zc + (rnd(k + 5) - 0.5) * d * 0.6);
        }

        addDeco(box, t, side, { ...tier, inner }, ti, k, xc, h + 1.2, zc, d, w);
      }
    });
  }

}

/**
 * Ujung dunia: dinding tebing melintang di belakang titik lempar terjauh, bertema zona terakhir.
 * Dulu lintasan berhenti tepat di 5.000 sehingga lemparan maksimum mendarat di atas laut.
 * @param z muka dinding yang menghadap lintasan (dinding memanjang ke +Z)
 */
export function buildTrackEnd(batcher, zone, z, { lite = false, blocker = null } = {}) {
  const t = THEMES[zone.id] || THEMES.lobby;
  const box = themedBox(batcher, t, lite);
  // hiasan atas memakai addDeco versi ringan & teras "belakang" (ti = 2): tanpa sulur/retakan di muka tebing,
  // karena posisi itu dihitung untuk tebing samping (sumbu X), bukan dinding melintang
  const decoBox = (...a) => box(...a);
  decoBox.lite = true;
  const HALF = 92, STEP = 8; // selebar tebing AD (teras 4 berakhir di x ±89)
  for (let x0 = -HALF; x0 < HALF; x0 += STEP) {
    const k = 7000 + x0 * 3.1;
    const xc = x0 + STEP / 2;
    const edge = Math.abs(xc) / HALF; // 0 di tengah lintasan, 1 di pinggir: pinggir lebih tinggi seperti lembah
    const h = (24 + rnd(k) * 8 + edge * 10) * t.heightMul;
    const d = 12 + rnd(k + 1) * 4;
    const zc = z + d / 2;
    box(edge > 0.45 ? 'dark' : 'rock', STEP, h, d, xc, h / 2, zc);
    box('cap', STEP + 0.2, 1.2, d + 0.6, xc, h + 0.6, zc - 0.3);
    blocker?.(xc - STEP / 2 - 0.1, 0, z - 0.6, xc + STEP / 2 + 0.1, h + 1.2, z + d);
    if (!lite && rnd(k + 1.3) > 0.3) box('band', STEP * 0.9, 1.0, 0.4, xc, h * (0.3 + rnd(k + 2) * 0.35), z - 0.15);
    // urat bercahaya di muka dinding (zona dengan aksen glow, mis. Galaxy)
    if (t.glow && rnd(k + 3) > 0.4) box('glow', STEP * (0.4 + rnd(k + 4) * 0.4), 0.5, 0.3, xc, h * (0.45 + rnd(k + 5) * 0.4), z - 0.2);
    addDeco(decoBox, t, 1, { inner: 0 }, 2, k, xc, h + 1.2, zc, d, STEP);
  }
}

// Hiasan di atas teras, sesuai tema zona
function addDeco(box, t, side, tier, ti, k, xc, top, zc, d, w) {
  const r = rnd(k + 7.7);
  const ox = xc + (rnd(k + 8) - 0.5) * (w - 3);
  const oz = zc + (rnd(k + 9) - 0.5) * (d - 3);
  switch (t.deco) {
    case 'tree':
    case 'jungle':
      if (r > (t.deco === 'jungle' ? 0.25 : 0.45)) {
        const s = 0.8 + rnd(k + 10) * 0.6;
        box('trunk', 1.2 * s, 4 * s, 1.2 * s, ox, top + 2 * s, oz);
        box('leaf', 5 * s, 3 * s, 5 * s, ox, top + 5 * s, oz);
        box('leaf', 3 * s, 2.4 * s, 3 * s, ox, top + 7.4 * s, oz);
        if (t.deco === 'jungle' && rnd(k + 11) > 0.5) box('accent', 1, 1, 1, ox + 2.4 * s, top + 5.5 * s, oz);
      }
      // sulur hijau menjuntai di muka tebing (Jungle)
      if (!box.lite && t.deco === 'jungle' && ti > 0 && rnd(k + 12) > 0.4) {
        const len = 3 + rnd(k + 13) * 5;
        box('leaf', 0.6, len, 1.4, side * (tier.inner) - side * 0.2, top - 1.2 - len / 2, zc + (rnd(k + 14) - 0.5) * d * 0.6);
      }
      break;
    case 'hay':
      if (r > 0.55) {
        box('band', 3, 2, 2.2, ox, top + 1, oz);
        if (rnd(k + 10) > 0.5) box('band', 2.2, 1.6, 2, ox + 0.4, top + 2.8, oz);
      } else if (r > 0.3) {
        box('leaf', 2.4, 1.4, 2.4, ox, top + 0.7, oz);
      }
      break;
    case 'slime':
      // kolam lendir di atas + tetesan lendir menuruni muka tebing
      if (r > 0.7) box('glow', Math.min(w - 3, 3), 0.25, Math.min(d - 3, 3), ox, top + 0.13, oz);
      if (ti < 2 && rnd(k + 10) > 0.7) {
        const len = 2 + rnd(k + 11) * 4;
        box('glow', 0.35, len, 1.2, side * tier.inner - side * 0.2, top - 1.2 - len / 2, zc);
      }
      if (rnd(k + 12) > 0.75) { // pohon mati
        box('trunk', 0.9, 6, 0.9, ox, top + 3, oz);
        box('trunk', 2.6, 0.7, 0.7, ox + 1, top + 5, oz);
      }
      break;
    case 'lava':
      // retakan lava menyala di muka tebing + kolam lava di atas
      if (ti < 2 && r > 0.35) {
        const len = 3 + rnd(k + 10) * (top - 3);
        box('glow', 0.35, Math.max(1, len), 0.8, side * tier.inner - side * 0.2, Math.max(0.5, top - 1.2 - len / 2), zc + (rnd(k + 11) - 0.5) * d * 0.5);
      }
      if (rnd(k + 12) > 0.6) box('glow', Math.min(w - 2, 4), 0.25, Math.min(d - 2, 4), ox, top + 0.13, oz);
      if (rnd(k + 13) > 0.8) box('accent', 1.2, 1.2, 1.2, ox, top + 0.6, oz);
      break;
    case 'coral':
      if (r > 0.35) {
        const h = 2 + rnd(k + 10) * 3;
        box(rnd(k + 11) > 0.5 ? 'glow' : 'accent', 0.9, h, 0.9, ox, top + h / 2, oz);
        box('accent', 0.8, h * 0.6, 0.8, ox + 1.1, top + h * 0.3, oz + 0.4);
      }
      break;
    case 'pine':
      if (r > 0.4) {
        const s = 0.8 + rnd(k + 10) * 0.5;
        box('trunk', 1, 2 * s, 1, ox, top + s, oz);
        box('leaf', 4.4 * s, 2 * s, 4.4 * s, ox, top + 2.8 * s, oz);
        box('leaf', 3 * s, 2 * s, 3 * s, ox, top + 4.6 * s, oz);
        box('cap', 1.6 * s, 1.4 * s, 1.6 * s, ox, top + 6.2 * s, oz); // salju di pucuk
      } else if (r > 0.25) {
        box('accent', 0.6, 3, 0.6, ox, top + 1.5, oz); // permen tongkat
        box('cap', 0.6, 0.6, 0.6, ox, top + 2.2, oz);
      }
      break;
    case 'ice':
      if (r > 0.35) {
        const h = 3 + rnd(k + 10) * 6;
        box('ice', 1.4, h, 1.4, ox, top + h / 2, oz);
        box('ice', 1, h * 0.6, 1, ox + 1.3, top + h * 0.3, oz - 0.6);
      }
      break;
    case 'crystal':
      if (r > 0.4) {
        const h = 2 + rnd(k + 10) * 5;
        box('glow', 1, h, 1, ox, top + h / 2, oz);
        box('accent', 0.8, h * 0.7, 0.8, ox + 1, top + h * 0.35, oz + 0.5);
      }
      // bintang kecil melayang di atas tebing
      if (!box.lite && rnd(k + 11) > 0.7) box('glow', 0.6, 0.6, 0.6, ox, top + 8 + rnd(k + 12) * 8, oz);
      break;
  }
}
