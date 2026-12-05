// Zoo Toss — hutan di sekeliling courtyard (art-direction/environment-spec.md v1 §1).
// Menggantikan dinding batu sementara. Tiga lapis latar:
//   dekat  : 2 baris pohon voxel 3D yang rapat di strip rumput 12 m di luar pagar (3 varian, diputar 0/90/180/270°, skala 0,85–1,25)
//   tengah : pohon voxel sederhana (batang + 1 kotak daun) 12–60 m di luar pagar, tinggi 14–22 m, tanpa bayangan
//   jauh   : 3 lapis siluet 2D bertepi voxel di 120 / 190 / 260 m dari pusat courtyard, MeshBasicMaterial + fog
// Sisi depan terbuka 24 m ke Zona Throwing; di kiri-kanannya hutan menyambung ke tebing Lobby.
//
// Performa: setiap lapis digabung jadi SATU mesh dengan vertex color (pola yang sama dengan chunkBatcher.js),
// jadi tetap 1 draw call per lapis seperti InstancedMesh, tapi 3 varian pohon bisa beda bentuk & warna.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Warna dari art-direction/palette.json (spec §1.2)
const COL = {
  trunk: '#8B5A2B',
  nearLeaf: ['#3CCB5A', '#2FA84F', '#13703A'],
  midLeaf: ['#2FA84F', '#13703A'],
  silhouette: ['#3E8A55', '#6FAF86', '#A7D3C0'], // dekat → jauh, makin mendekati warna kabut
  grass: '#7AD15A',                              // sama dengan strip rumput di luar pagar
  floor: '#2FA84F',                              // lantai hutan di bawah lapis tengah & jauh
};

// angka acak tetap, supaya hutan sama setiap kali dimuat
const rnd = (n) => { const x = Math.sin(n * 91.7 + 47.3) * 43758.5453; return x - Math.floor(x); };
const tmpColor = new THREE.Color();

function coloredBox(color, w, h, d, x, y, z) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  g.deleteAttribute('uv');
  tmpColor.set(color);
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = tmpColor.r; c[i * 3 + 1] = tmpColor.g; c[i * 3 + 2] = tmpColor.b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

// Tiga varian pohon lapis dekat (bentuk voxel, tinggi ±11–13 m sebelum diskalakan)
const NEAR_VARIANTS = [
  // 0: pohon bulat bertingkat (daun terang)
  (leaf) => [
    coloredBox(COL.trunk, 1.4, 5, 1.4, 0, 2.5, 0),
    coloredBox(leaf, 6.4, 4, 6.4, 0, 6.5, 0),
    coloredBox(leaf, 4.2, 3, 4.2, 0.4, 9.8, -0.3),
  ],
  // 1: pohon tinggi meruncing
  (leaf) => [
    coloredBox(COL.trunk, 1.2, 4.5, 1.2, 0, 2.25, 0),
    coloredBox(leaf, 5.8, 3, 5.8, 0, 5.5, 0),
    coloredBox(leaf, 4.4, 3, 4.4, 0, 8.4, 0),
    coloredBox(leaf, 2.8, 2.6, 2.8, 0, 11.1, 0),
  ],
  // 2: pohon lebar rimbun (daun gelap) dengan gumpalan samping
  (leaf) => [
    coloredBox(COL.trunk, 1.7, 4.5, 1.7, 0, 2.25, 0),
    coloredBox(leaf, 7.4, 4.6, 7.4, 0, 6.6, 0),
    coloredBox(leaf, 3.6, 2.6, 3.6, -1.6, 10.1, 1.2),
    coloredBox(leaf, 2.6, 2.2, 2.6, 2.6, 8.6, -1.8),
  ],
];

function placedTree(parts, x, z, rotQuarter, scale) {
  const g = mergeGeometries(parts);
  parts.forEach(p => p.dispose());
  g.scale(scale, scale, scale);
  g.rotateY(rotQuarter * Math.PI / 2);
  g.translate(x, 0, z);
  return g;
}

/** Titik-titik pada garis dari a ke b (2D: [x, z]) dengan jarak ±spacing dan sedikit acak. */
function along(a, b, spacing, seed, jitter = 1.2) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.round(len / spacing));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push([
      a[0] + (b[0] - a[0]) * t + (rnd(seed + i) - 0.5) * jitter,
      a[1] + (b[1] - a[1]) * t + (rnd(seed + i + 0.5) - 0.5) * jitter,
    ]);
  }
  return pts;
}

/** Profil atas siluet: tangga voxel (lebar langkah tetap) berbentuk tajuk hutan di atas bukit landai. */
function silhouetteProfile(length, step, hMin, hMax, seed) {
  const n = Math.ceil(length / step);
  const tops = [];
  for (let i = 0; i < n; i++) {
    const hill = 0.5 + 0.5 * Math.sin(i * 0.23 + seed) * Math.sin(i * 0.07 + seed * 2);
    const canopy = rnd(seed * 13 + i);
    tops.push(hMin + (hMax - hMin) * (0.55 * hill + 0.45 * canopy));
  }
  return tops;
}

/** Bidang siluet bergerigi voxel sebagai geometri (bottom y = -2). toWorld(u, y) → [x, y, z]. */
function silhouettePlane(length, step, tops, color, toWorld) {
  const pos = [], col = [], idx = [];
  tmpColor.set(color);
  // satu kolom = satu persegi (2 segitiga) dari bawah sampai puncak kolom itu
  tops.forEach((h, i) => {
    const u0 = i * step, u1 = Math.min(length, (i + 1) * step);
    const base = pos.length / 3;
    for (const [u, y] of [[u0, -2], [u1, -2], [u1, h], [u0, h]]) {
      pos.push(...toWorld(u, y));
      col.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/**
 * @param scene
 * @param opts.courtyard { x0, x1, z0, z1 } lantai courtyard (pagar ada di tepinya)
 * @param opts.ring      lebar strip rumput di luar pagar (12 m)
 * @param opts.opening   lebar bukaan depan ke Zona Throwing (24 m)
 * @param opts.lite      mode HP: lapis tengah dikurangi setengah, siluet tetap
 * @param opts.trackForestZ     hutan di luar tembok tebing diteruskan sampai z ini
 * @param opts.silhouetteFrontZ siluet kiri-kanan memanjang sampai z ini
 * @returns {{ group: THREE.Group, counts: { near: number, mid: number } }}
 */
export function buildCourtyardForest(scene, { courtyard: C, ring = 12, opening = 24, lite = false, trackForestZ = 200, silhouetteFrontZ = 420 }) {
  const group = new THREE.Group();
  group.name = 'courtyard-forest';
  const cx = 0, cz = (C.z0 + C.z1) / 2;
  const xOut = C.x1 + ring;           // 67: tepi luar strip rumput samping
  const zOut = C.z0 - ring;           // −107: tepi luar strip rumput belakang
  const front = C.z1;                 // −5: pagar depan
  const half = opening / 2;           // 12

  // ---- Tanah: strip rumput di depan (kiri-kanan Zona Throwing) + lantai hutan sampai ke siluet ----
  const grassMat = new THREE.MeshLambertMaterial({ color: COL.grass });
  for (const side of [-1, 1]) {
    const w = xOut - half;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(w, 0.3, -front), grassMat);
    strip.position.set(side * (half + w / 2), -0.15, front / 2);
    strip.receiveShadow = true;
    group.add(strip);
  }
  const floorDepth = 460;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(900, floorDepth), new THREE.MeshLambertMaterial({ color: COL.floor }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.12, -floorDepth / 2);
  floor.receiveShadow = true;
  group.add(floor);

  // ---- Lapis dekat: 2 baris rapat di strip 12 m (samping & belakang), 1 baris di depan kiri-kanan bukaan ----
  const nearGeos = [];
  let nearSeed = 1;
  const addNear = (x, z) => {
    const k = nearSeed++;
    const v = Math.floor(rnd(k * 3.1) * 3);
    const leaf = COL.nearLeaf[v];
    const scale = 0.85 + rnd(k * 5.7) * 0.4;
    nearGeos.push(placedTree(NEAR_VARIANTS[v](leaf), x, z, Math.floor(rnd(k * 7.3) * 4), scale));
  };
  const SP = 5.5;                       // jarak antarpohon dalam satu baris
  for (const [off, shift] of [[3.2, 0], [8.6, SP / 2]]) {
    // belakang (z −95..−107), seluruh lebar strip
    for (const [x, z] of along([-xOut + 2 + shift, C.z0 - off], [xOut - 2, C.z0 - off], SP, 100 + off)) addNear(x, z);
    // samping (x ±55..±67), dari belakang sampai pagar depan
    for (const side of [-1, 1]) {
      for (const [x, z] of along([side * (C.x1 + off), zOut + 6 + shift], [side * (C.x1 + off), front - 1], SP, 300 + off * side)) addNear(x, z);
    }
  }
  // depan: strip 5 m di antara pagar depan dan Lobby, dari tepi bukaan sampai ujung strip samping
  for (const side of [-1, 1]) {
    for (const [x, z] of along([side * (half + 3.5), front / 2], [side * (C.x1 - 2), front / 2], SP, 500 + side, 0.8)) addNear(x, z);
  }
  const nearMesh = new THREE.Mesh(mergeGeometries(nearGeos), new THREE.MeshLambertMaterial({ vertexColors: true }));
  nearGeos.forEach(g => g.dispose());
  nearMesh.castShadow = !lite; // HP: tanpa bayangan pohon (lebih ringan)
  nearMesh.receiveShadow = true;
  nearMesh.name = 'forest-near';
  group.add(nearMesh);
  const nearCount = nearSeed - 1;

  // ---- Lapis tengah: 12–60 m di luar pagar, grid acak; tinggi 14–22 m, daun 1 tingkat lebih gelap ----
  const midGeos = [];
  const MID_SP = 16.5;
  let midSeed = 1;
  const inner = 2, outer = 48;           // dari tepi strip rumput (12 m dari pagar) sampai 60 m dari pagar
  const tryMid = (x, z) => {
    const k = midSeed++;
    if (lite && k % 2 === 0) return;     // HP: setengahnya saja
    const h = 14 + rnd(k * 2.3) * 8;
    const lw = 8 + rnd(k * 4.1) * 3.5;
    const trunkH = h * 0.38;
    const leaf = COL.midLeaf[Math.floor(rnd(k * 6.7) * 2)];
    midGeos.push(coloredBox(COL.trunk, 2, trunkH, 2, x, trunkH / 2, z));
    midGeos.push(coloredBox(leaf, lw, h - trunkH + 1, lw, x, trunkH + (h - trunkH + 1) / 2 - 1, z));
  };
  for (let gx = -xOut - outer; gx <= xOut + outer; gx += MID_SP) {
    for (let gz = zOut - outer; gz <= front + 4; gz += MID_SP) {
      const k = gx * 7 + gz * 13;
      const x = gx + (rnd(k) - 0.5) * MID_SP * 0.7;
      const z = gz + (rnd(k + 0.3) - 0.5) * MID_SP * 0.7;
      const outsideSide = Math.abs(x) > xOut + inner;
      const outsideBack = z < zOut - inner;
      if (!(outsideSide || outsideBack)) continue;            // di dalam strip / courtyard
      if (Math.abs(x) > xOut + outer || z < zOut - outer) continue;
      if (z > front + 2 && Math.abs(x) < 95) continue;        // depan: jangan menutupi tebing Lobby
      tryMid(x, z);
    }
  }
  // ---- Revisi AD 0.16.0: hutan diteruskan di luar tembok tebing sepanjang lintasan (Lobby–awal Jungle) ----
  // Tembok teras 4 berakhir di x ±91; di luarnya dulu hanya tanah zona polos seperti lorong sampai kaki langit.
  const WALL_OUT = 91;
  const SIDE_X0 = WALL_OUT + 5, SIDE_X1 = WALL_OUT + 60, SIDE_Z1 = trackForestZ, SIDE_SP = 21;
  for (const side of [-1, 1]) {
    for (let gz = front + 3; gz <= SIDE_Z1; gz += SIDE_SP) {
      for (let gx = SIDE_X0; gx <= SIDE_X1; gx += SIDE_SP) {
        const k = gx * 3.1 + gz * 5.3 + side * 77;
        tryMid(side * (gx + rnd(k) * SIDE_SP * 0.5), gz + (rnd(k + 0.7) - 0.5) * SIDE_SP * 0.6);
      }
    }
  }
  // rumpun pohon tinggi di sudut depan, di depan ujung tembok yang bertangga (hutan menyambung ke tebing)
  for (const side of [-1, 1]) {
    for (const [x, z] of along([side * (C.x1 + 15), front + 2.5], [side * (WALL_OUT + 6), front + 2.5], 8.5, 700 + side, 1.5)) {
      const k = midSeed++;
      const h = 19 + rnd(k * 2.9) * 5;
      const lw = 9 + rnd(k * 3.7) * 2.5;
      const trunkH = h * 0.36;
      midGeos.push(coloredBox(COL.trunk, 2, trunkH, 2, x, trunkH / 2, z));
      midGeos.push(coloredBox(COL.midLeaf[k % 2], lw, h - trunkH + 1, lw, x, trunkH + (h - trunkH + 1) / 2 - 1, z));
    }
  }
  // lantai hutan di luar tembok, sedikit di atas tanah zona (yang tetap 900 m untuk kamera terbang)
  const sideFloors = [-1, 1].map(side => {
    const w = 450 - (WALL_OUT - 2);
    const g = new THREE.PlaneGeometry(w, SIDE_Z1 + 60 - front);
    g.rotateX(-Math.PI / 2);
    g.translate(side * (WALL_OUT - 2 + w / 2), -0.02, (front + SIDE_Z1 + 60) / 2);
    return g;
  });
  const sideFloor = new THREE.Mesh(mergeGeometries(sideFloors), floor.material);
  sideFloors.forEach(g => g.dispose());
  sideFloor.receiveShadow = true;
  group.add(sideFloor);

  const midMesh = new THREE.Mesh(mergeGeometries(midGeos), new THREE.MeshLambertMaterial({ vertexColors: true }));
  midGeos.forEach(g => g.dispose());
  midMesh.name = 'forest-mid';
  midMesh.receiveShadow = true;
  group.add(midMesh);
  const midCount = midGeos.length / 2;

  // ---- Lapis jauh: 3 siluet (belakang, kiri, kanan) per jarak, digabung jadi 1 mesh tanpa lighting ----
  const LAYERS = [
    { r: 120, step: 6,  hMin: 26, hMax: 42 },
    { r: 190, step: 9,  hMin: 40, hMax: 62 },
    { r: 260, step: 12, hMin: 55, hMax: 90 },
  ];
  const silGeos = [];
  LAYERS.forEach((L, li) => {
    const color = COL.silhouette[li];
    const zBack = cz - L.r;
    const zFront = silhouetteFrontZ;    // sisi kiri-kanan memanjang jauh ke depan, ikut membingkai lintasan (tidak ada ujung yang terlihat)
    const back = silhouetteProfile(2 * L.r, L.step, L.hMin, L.hMax, 11 + li * 5);
    silGeos.push(silhouettePlane(2 * L.r, L.step, back, color, (u, y) => [cx - L.r + u, y, zBack]));
    for (const side of [-1, 1]) {
      const len = zFront - zBack;
      const tops = silhouetteProfile(len, L.step, L.hMin, L.hMax, 23 + li * 5 + side);
      silGeos.push(silhouettePlane(len, L.step, tops, color, (u, y) => [side * L.r, y, zBack + u]));
    }
  });
  const silMesh = new THREE.Mesh(mergeGeometries(silGeos), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  silGeos.forEach(g => g.dispose());
  silMesh.name = 'forest-silhouettes';
  group.add(silMesh);

  scene.add(group);
  return { group, counts: { near: nearCount, mid: midCount } };
}
