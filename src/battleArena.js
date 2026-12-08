// Zoo Toss — stadion Battle Arena (sejak 0.28.0, art direction "Sunny Voxel Diorama", arah C "Hibrida").
//
// Tribun tapal kuda (fasad lengkung ala koloseum + kanopi ala stadion bola) mengelilingi lantai & pad battleStage.js,
// terbuka ke arah kandang (+z) karena kamera battle ada di sisi itu. Gerbang hewan: menara biru (tim pemain, kiri)
// dan merah (lawan, kanan). Penonton voxel = satu InstancedMesh; sorak dihitung di vertex shader (CPU nol per penonton).
//
// Performa (lihat CHANGELOG 0.28.0):
// - semua kotak statis digabung: 1 mesh solid + 1 mesh glow (+ podium juara, tersembunyi sampai dipakai);
// - dibangun lazily: baru mulai saat pemain mendekati arena (atau battle dibuka), dicicil ≤ BUILD_BUDGET_MS per frame,
//   lalu tribun "tumbuh" dari tanah (animasi skala) supaya munculnya tidak terlihat seperti pop-in;
// - penonton hanya digambar selama battle (count = 0 di luar battle), tidak memberi bayangan;
// - mode low (HP): tribun 5 tingkat, fasad 1 lantai, tanpa bendera rim & lampu sorot depan, penonton ±1/3 dan
//   tanpa tangan, tribun tidak ikut shadow map.
//
// Anchor kamera & posisi untuk cinematic (Paket B): introCamPath / sampleIntroCam, lineup, bench, fightSpots, podium,
// camShots + shotFor(aspect). Semua dalam koordinat dunia.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Pusat & ukuran lantai arena di dunia (courtyard x −55..55, z −174..−5; kandang di depannya sampai z −85). */
export const ARENA = { x: 0, z: -136, w: 32, d: 28 };

const P = {
  ink: '#1B2233', panel: '#FFF4DC', sand: '#F2D9A6', sandL: '#EBD09A', sandD: '#E3C489',
  stone: '#E8CFA0', stoneD: '#C9A877', primary: '#FF7A1A', secondary: '#3CCB5A', accent: '#FF3D7F', sky: '#7CCBFF',
  gold: '#FFC21A', mythic: '#19E6C1', white: '#FFFFFF', wood: '#8B5A2B', lamp: '#FFF7D6', silver: '#DCE6F0',
};
const TEAM = ['#2F8CFF', '#FF4B4B'];      // sisi 0 = pemain (biru, kiri x < 0), sisi 1 = lawan (merah, kanan)
const TEAM_D = ['#1A4F99', '#C23030'];
const SHIRTS = ['#FF7A1A', '#3CCB5A', '#FF3D7F', '#7CCBFF', '#FFC21A', '#FFF4DC', '#19E6C1', '#9B6BFF'];

// Bentuk tribun: superelips |x/a|^n + |z/b|^n = 1 (kotak membulat) yang membungkus lantai 32 × 28 dengan apron ±2 m
// di sudut. Belakang dibatasi baris pohon pertama hutan courtyard (z dunia −143).
// Sudut t: 0 = +z (arah kandang/kamera), naik searah jarum jam dilihat dari atas (t = π/2 → +x).
const SHAPE = { a: 23.5, b: 20, n: 3, gate: 0.85, gateSpan: 0.24 };
const TIER = { D: 1.25, R: 0.95, h0: 2.4 };
const CONFIG = {
  high: { segs: 26, tiers: 7, archFloors: 2, flags: true, frontLights: true, fanEvery: 1, fill: 0.9, arms: true, shadow: true },
  low: { segs: 18, tiers: 5, archFloors: 1, flags: false, frontLights: false, fanEvery: 1, fill: 0.5, arms: false, shadow: false },
};
const TRIGGER_DIST = 96;     // m dari pusat arena: mulai membangun (spawn di z −14 = 122 m)
const BUILD_BUDGET_MS = 3;   // waktu bangun per frame
const RISE_TIME = 0.7;       // detik animasi tribun tumbuh
const CHEER_BASE = 0.22;     // goyang santai penonton

// ---------------------------------------------------------------- anchor (koordinat dunia)
const W = (x, y, z) => new THREE.Vector3(ARENA.x + x, y, ARENA.z + z);
const spot = (x, z, rotY, y = 0.3) => ({ x: ARENA.x + x, y, z: ARENA.z + z, rotY });

/** Kamera intro (crane dari atas kandang, masuk lewat bukaan, menyapu tribun kiri, berakhir di bidikan line up). */
export const introCamPath = [
  { t: 0.0, pos: W(0, 30, 70), look: W(0, 6, -6) },
  { t: 1.4, pos: W(-9, 16, 34), look: W(0, 5, -4) },
  { t: 2.6, pos: W(-15, 8, 10), look: W(3, 3.5, -4) },
  { t: 3.6, pos: W(0, 6.5, 24), look: W(0, 2.6, 0) },
];
const introPos = new THREE.CatmullRomCurve3(introCamPath.map((k) => k.pos), false, 'centripetal');
const introLook = new THREE.CatmullRomCurve3(introCamPath.map((k) => k.look), false, 'centripetal');
/** Durasi introCamPath (detik). */
export const INTRO_DURATION = introCamPath[introCamPath.length - 1].t;

/** Posisi & arah kamera intro di detik t (dijepit 0..INTRO_DURATION). Halus (Catmull-Rom), tanpa alokasi. */
export function sampleIntroCam(t, outPos, outLook) {
  const k = introCamPath;
  const tt = THREE.MathUtils.clamp(t, 0, INTRO_DURATION);
  let i = 0;
  while (i < k.length - 2 && tt > k[i + 1].t) i++;
  const f = (tt - k[i].t) / (k[i + 1].t - k[i].t);
  const s = f * f * (3 - 2 * f); // pelan di tiap kunci
  const u = (i + s) / (k.length - 1);
  introPos.getPoint(u, outPos);
  introLook.getPoint(u, outLook);
}

/** Line up sebelum battle: 3 hewan per sisi di garis tengah, menghadap kamera (+z). Indeks 0 = hewan lead (dekat tengah). */
export const lineup = [
  [spot(-3.6, 0, 0), spot(-9.2, 0, 0), spot(-14.6, 0, 0)],
  [spot(3.6, 0, 0), spot(9.2, 0, 0), spot(14.6, 0, 0)],
];
/** Tempat 2 hewan cadangan di apron kiri/kanan lapangan (tanpa bangunan), menghadap ke tengah. */
export const bench = [
  [spot(-18.4, -2.6, Math.PI / 2), spot(-18.4, 2.8, Math.PI / 2)],
  [spot(18.4, -2.6, -Math.PI / 2), spot(18.4, 2.8, -Math.PI / 2)],
];
/** Posisi tarung (pad battleStage.js): sisi 0 dekat kamera menghadap −z, sisi 1 di seberang menghadap +z. */
export const fightSpots = [spot(0, 6.4, Math.PI), spot(0, -6.4, 0)];

const POD = { x: [0, -5.4, 5.4], h: [2.4, 1.6, 1.05], w: 5, d: 5, z: -1 }; // urutan juara 1, 2, 3 (tampil 2-1-3)
/** Podium juara (muncul lewat arena.showPodium(true)): spots[0] = juara 1, keeper = titik zookeeper. */
export const podium = {
  spots: POD.x.map((x, i) => spot(x, POD.z, 0, POD.h[i])),
  keeper: spot(-10.2, POD.z + 0.6, 0.25, 0),
  cam: { pos: W(7, 7.5, 21), look: W(-0.5, 3.6, POD.z) },
};

/** Bidikan kamera bernama (dunia). Pakai shotFor(name, aspect) untuk layar potret. */
export const camShots = {
  introWide: { pos: introCamPath[0].pos, look: introCamPath[0].look },
  lineup: { pos: W(0, 6.5, 24), look: W(0, 2.6, 0) },
  podium: podium.cam,
};

/** Bidikan untuk rasio layar ini: di layar potret kamera mundur searah pandang (sama seperti cameraShot battleStage). */
export function shotFor(name, aspect, out = { pos: new THREE.Vector3(), look: new THREE.Vector3() }) {
  const s = camShots[name] || camShots.lineup;
  const back = aspect < 1 ? Math.min(2.2, 1 / Math.max(0.42, aspect)) : 1;
  out.look.copy(s.look);
  out.pos.copy(s.pos).sub(s.look).multiplyScalar(back).add(s.look);
  return out;
}

// ---------------------------------------------------------------- bentuk & tata letak (murah, tanpa geometri)
const sgnPow = (u, e) => Math.sign(u) * Math.abs(u) ** e;
/** Titik superelips di sudut t + normal keluar (satuan). */
function curve(t, a = SHAPE.a, b = SHAPE.b, n = SHAPE.n) {
  const x = a * sgnPow(Math.sin(t), 2 / n), z = b * sgnPow(Math.cos(t), 2 / n);
  let nx = sgnPow(x / a, n - 1) / a, nz = sgnPow(z / b, n - 1) / b;
  const l = Math.hypot(nx, nz) || 1;
  nx /= l; nz /= l;
  return { x, z, nx, nz };
}
/** "Jari-jari" superelips ternormalisasi: < 1 di dalam, > 1 di luar. */
const superR = (x, z, a, b, n = SHAPE.n) => (Math.abs(x / a) ** n + Math.abs(z / b) ** n) ** (1 / n);

/** Bingkai kotak di antara dua titik kurva, digeser v keluar: pusat, lebar tali busur, dan rotasi Y. */
function frame(ca, cb, v) {
  const ax = ca.x + ca.nx * v, az = ca.z + ca.nz * v, bx = cb.x + cb.nx * v, bz = cb.z + cb.nz * v;
  const dx = bx - ax, dz = bz - az;
  return { x: (ax + bx) / 2, z: (az + bz) / 2, L: Math.hypot(dx, dz), ry: Math.atan2(-dz, dx) };
}

/** Batas segmen tribun dengan panjang busur sama (sudut t merata membuat sisi datar superelips terlalu panjang). */
function arcStops(t0, t1, count) {
  const N = 600, pts = [], cum = [0];
  for (let i = 0; i <= N; i++) pts.push(curve(t0 + (t1 - t0) * (i / N)));
  for (let i = 1; i <= N; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  const out = [];
  for (let s = 0, j = 0; s <= count; s++) {
    const target = (cum[N] * s) / count;
    while (j < N && cum[j + 1] < target) j++;
    const f = j < N ? (target - cum[j]) / (cum[j + 1] - cum[j] || 1) : 0;
    out.push(curve(t0 + (t1 - t0) * ((j + f) / N)));
  }
  return out;
}

function layout(cfg) {
  const band = cfg.tiers * TIER.D;                     // kedalaman tribun
  const topOut = TIER.h0 + (cfg.tiers - 1) * TIER.R;   // tinggi baris teratas
  const facadeV = band + 0.55, facadeH = topOut + 3.0;
  const { gate, gateSpan } = SHAPE;
  const stops = arcStops(gate + gateSpan, Math.PI * 2 - gate - gateSpan, cfg.segs);
  const gates = [
    // sisi 0 (biru) di kiri: t mendekati 2π; sisi 1 (merah) di kanan
    { side: 0, ca: curve(Math.PI * 2 - gate - gateSpan), cb: curve(Math.PI * 2 - gate) },
    { side: 1, ca: curve(gate), cb: curve(gate + gateSpan) },
  ];
  const depth = band + 1.6;
  gates.forEach((g) => { g.f = frame(g.ca, g.cb, depth / 2 - 0.45); g.depth = depth; g.H = topOut + 6.5; });
  // bukaan depan: sudut terkecil dari tepi dalam/luar menara gerbang (dari +z)
  const edge = curve(gate);
  const openAngle = Math.min(Math.atan2(edge.x, edge.z), Math.atan2(edge.x + edge.nx * depth, edge.z + edge.nz * depth)) - 0.01;
  return {
    band, topOut, facadeV, facadeH, stops, gates, openAngle,
    inner: { a: SHAPE.a - 0.55, b: SHAPE.b - 0.55 },
    outer: { a: SHAPE.a + band + 1.3, b: SHAPE.b + band + 1.3 },
  };
}

// ---------------------------------------------------------------- penggabung kotak + battle camera culling
const col = new THREE.Color();
const MATS = {};
/** Uniform bersama untuk menyembunyikan bagian stadion/tiang yg dekat kamera atau di jalur kamera→subjek saat battle. */
export const BATTLE_CAM_CULL = {
  uBattleCam: { value: new THREE.Vector4(0, 0, 0, 9.0) },    // xyz = posisi kamera, w = radius cull dekat kamera (m)
  uBattleFocus: { value: new THREE.Vector4(0, 0, 0, 0.0) },  // xyz = titik fokus kamera, w = 1 saat battle aktif
};

/** Suntikkan discard fragmen ke material stadion/tiang bendera saat menghalangi kamera battle (0 draw call tambahan). */
export function attachBattleCamCull(mat, instanced = false) {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|battle-cam-cull${instanced ? '-inst' : ''}`;
  mat.onBeforeCompile = (sh, renderer) => {
    if (prev) prev(sh, renderer);
    sh.uniforms.uBattleCam = BATTLE_CAM_CULL.uBattleCam;
    sh.uniforms.uBattleFocus = BATTLE_CAM_CULL.uBattleFocus;
    const worldExpr = instanced
      ? '(modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz'
      : '(modelMatrix * vec4(transformed, 1.0)).xyz';
    sh.vertexShader = 'varying vec3 vBattleWorldPos;\n' + sh.vertexShader.replace(
      '#include <project_vertex>',
      `vBattleWorldPos = ${worldExpr};\n#include <project_vertex>`
    );
    sh.fragmentShader = 'uniform vec4 uBattleCam;\nuniform vec4 uBattleFocus;\nvarying vec3 vBattleWorldPos;\n' + sh.fragmentShader.replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
      // Lantai & apron (y < 0,3 m) tidak pernah menghalangi kamera. Tanpa batas ini garis kamera→titik bidik (yang ada
      // di bawah lantai) membolongi lantai pasir di antara kedua hewan di setiap battle.
      if (uBattleFocus.w > 0.5 && vBattleWorldPos.y > 0.3) {
        vec3 _toFrag = vBattleWorldPos - uBattleCam.xyz;
        if (length(_toFrag) < uBattleCam.w) discard;
        vec3 _seg = uBattleFocus.xyz - uBattleCam.xyz;
        float _segLen = length(_seg);
        if (_segLen > 0.01) {
          vec3 _dir = _seg / _segLen;
          float _proj = dot(_toFrag, _dir);
          if (_proj > 0.0 && _proj < _segLen * 0.92) {
            float _perp = length(_toFrag - _dir * _proj);
            if (_perp < 5.2) discard;
          }
        }
      }`
    );
  };
  return mat;
}

const solidMat = () => (MATS.solid ??= attachBattleCamCull(new THREE.MeshLambertMaterial({ vertexColors: true })));
const glowMat = () => (MATS.glow ??= attachBattleCamCull(new THREE.MeshBasicMaterial({ vertexColors: true })));

/** Kotak tanpa sisi bawah (index sisi −y dibuang) untuk yang menempel di tanah/tribun: −2 segitiga per kotak. */
function boxGeo(w, h, d, dropBottom) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.deleteAttribute('uv');
  if (dropBottom) {
    const idx = Array.from(g.index.array);
    idx.splice(18, 6); // urutan sisi BoxGeometry: +x, −x, +y, −y, +z, −z (6 index per sisi)
    g.setIndex(idx);
  }
  return g;
}

class Kit {
  constructor() { this.solid = []; this.glow = []; }
  box(c, w, h, d, x, y, z, ry = 0, rx = 0, glow = 0) {
    const g = boxGeo(w, h, d, !rx && y - h / 2 < 0.05);
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    col.set(c).multiplyScalar(glow || 1); // glow > 1 = ikut bloom di PC (threshold > 1)
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = col.r; a[i * 3 + 1] = col.g; a[i * 3 + 2] = col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    (glow ? this.glow : this.solid).push(g);
  }
  /** Kotak di bingkai f: u = sepanjang bingkai, v = keluar (menjauhi lapangan). */
  seg(f, c, w, h, d, u, y, v, rx = 0, glow = 0) {
    const s = Math.sin(f.ry), co = Math.cos(f.ry);
    this.box(c, w, h, d, f.x + u * co + v * s, y, f.z - u * s + v * co, f.ry, rx, glow);
  }
  /** Gabungkan ke group: solid (bayangan sesuai mode) + glow. */
  build(group, castShadow) {
    const out = [];
    for (const [list, mat, solid] of [[this.solid, solidMat(), true], [this.glow, glowMat(), false]]) {
      if (!list.length) continue;
      const geo = mergeGeometries(list);
      list.forEach((g) => g.dispose());
      geo.computeBoundingSphere();
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = solid && castShadow;
      m.receiveShadow = solid;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      group.add(m);
      out.push(m);
    }
    this.solid = []; this.glow = [];
    return out;
  }
}

// ---------------------------------------------------------------- penonton
/** Satu penonton voxel (±2,2 m): badan + kepala (+ 2 tangan di mode high), tanpa sisi bawah.
 * Vertex color: r = baju (instanceColor), g = rambut/topi (sisi atas kepala), sisanya kulit. */
function fanGeometry(arms) {
  const parts = [];
  const add = (w, h, d, x, y, z, shirt, hairTop) => {
    const g = boxGeo(w, h, d, true);
    g.translate(x, y, z);
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      a[i * 3] = shirt;
      a[i * 3 + 1] = hairTop && i >= 8 && i < 12 ? 1 : 0; // titik 8..11 = sisi +y
    }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    parts.push(g);
  };
  add(0.8, 1.0, 0.55, 0, 0.5, 0, 1, false);       // badan
  add(0.62, 0.6, 0.6, 0, 1.32, 0, 0, true);       // kepala
  if (arms) {
    add(0.22, 0.7, 0.22, -0.52, 1.25, 0, 1, false); // tangan (terangkat; diturunkan di shader saat tidak bersorak)
    add(0.22, 0.7, 0.22, 0.52, 1.25, 0, 1, false);
  }
  const geo = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  return geo;
}

function crowdMaterial(uniforms) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.uniforms.uCheer = uniforms.uCheer;
    sh.vertexShader = 'uniform float uTime;\nuniform vec2 uCheer;\n' + sh.vertexShader
      .replace('#include <color_vertex>', `#include <color_vertex>
        // fase acak per penonton dari posisinya (tanpa atribut tambahan)
        float fanPh = fract(sin(dot(vec2(instanceMatrix[3].x, instanceMatrix[3].z), vec2(12.9898, 78.233))) * 43758.5453);
        vec3 fanSkin = fanPh < 0.55 ? vec3(0.91, 0.57, 0.34) : (fanPh < 0.85 ? vec3(0.64, 0.32, 0.15) : vec3(0.21, 0.09, 0.04));
        float fanH = fract(fanPh * 13.0);
        vec3 fanHair = fanH < 0.5 ? vec3(0.02, 0.015, 0.01) : (fanH < 0.75 ? vec3(0.13, 0.05, 0.02) : instanceColor);
        vColor.rgb = mix(mix(fanSkin, fanHair, color.g), instanceColor, color.r);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec2 ip = vec2(instanceMatrix[3].x, instanceMatrix[3].z);
          float ph = fract(sin(dot(ip, vec2(12.9898, 78.233))) * 43758.5453);
          float amp = ip.x < 0.0 ? uCheer.x : uCheer.y;   // kiri = pendukung sisi 0, kanan = sisi 1
          float wave = max(0.0, sin(uTime * (2.4 + amp * 2.2) + ip.x * 0.15 + ph * 6.2831));
          transformed.y += wave * amp * 0.45;
          float arm = step(0.45, abs(position.x));
          transformed.y -= arm * (1.0 - clamp(amp * 1.4 * (0.35 + wave), 0.0, 1.0)) * 0.55;
        }`);
  };
  return attachBattleCamCull(mat, true);
}

const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// ---------------------------------------------------------------- stadion
export class BattleArena {
  /**
   * @param parent group lantai arena (battleStage.group, sudah di posisi ARENA)
   * @param opts.low mode HP (detail & penonton dikurangi)
   * @param opts.addCamBlocker (minX, minY, minZ, maxX, maxY, maxZ) → penghalang kamera orbit dunia
   */
  constructor(parent, { low = false, addCamBlocker = null } = {}) {
    this.low = low;
    this.cfg = low ? CONFIG.low : CONFIG.high;
    this.L = layout(this.cfg);
    this.root = new THREE.Group();
    this.root.name = 'battle-stadium';
    parent.add(this.root);
    this.shell = new THREE.Group(); // tribun + dekor (animasi tumbuh)
    this.root.add(this.shell);
    this.state = 'idle';            // idle → building → rising → ready
    this.rise = 0;
    this.crowd = null;
    this.fans = 0;
    this.inBattle = false;
    this.cheerAmp = [CHEER_BASE, CHEER_BASE];
    this.uniforms = { uTime: { value: 0 }, uCheer: { value: new THREE.Vector2(CHEER_BASE, CHEER_BASE) } };
    this.podiumGroup = null;
    this.podiumAnim = null;
    if (addCamBlocker) this._blockers(addCamBlocker);
  }

  // ---------- siklus hidup ----------
  /** Dipanggil tiap frame (juga di luar battle). focus = posisi pemain (dunia), untuk memicu pembangunan. */
  update(dt, time, focus) {
    this.uniforms.uTime.value = time;
    if (this.state === 'idle' && focus && Math.hypot(focus.x - ARENA.x, focus.z - ARENA.z) < TRIGGER_DIST) this._begin();
    if (this.state === 'building') {
      const end = performance.now() + BUILD_BUDGET_MS;
      while (this.steps.length && performance.now() < end) this.steps.shift()();
      if (!this.steps.length) this._finish(true);
    } else if (this.state === 'rising') {
      this.rise = Math.min(1, this.rise + dt / RISE_TIME);
      const k = this.rise, c = 1.7; // ease-out-back: sedikit melewati lalu pas
      this.shell.scale.y = Math.max(0.001, 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2);
      if (k >= 1) { this.shell.scale.y = 1; this.state = 'ready'; }
    }
    if (this.inBattle) {
      const u = this.uniforms.uCheer.value;
      const decay = 1 - Math.exp(-1.6 * dt);
      for (let s = 0; s < 2; s++) this.cheerAmp[s] += (CHEER_BASE - this.cheerAmp[s]) * decay;
      u.set(this.cheerAmp[0], this.cheerAmp[1]);
    }
    if (this.podiumAnim) {
      const a = this.podiumAnim;
      a.t = Math.min(1, a.t + dt / 0.45);
      const k = a.show ? a.t : 1 - a.t;
      this.podiumGroup.scale.y = Math.max(0.001, k < 1 ? 1 - (1 - k) ** 3 : 1);
      if (a.t >= 1) { this.podiumGroup.visible = a.show; this.podiumAnim = null; }
    }
  }

  /** Pastikan stadion selesai dibangun sekarang (battle dibuka sebelum pembangunan bertahap selesai). */
  ensureBuilt() {
    if (this.state === 'idle') this._begin();
    if (this.state === 'building') { while (this.steps.length) this.steps.shift()(); this._finish(false); }
    if (this.state === 'rising') { this.shell.scale.y = 1; this.state = 'ready'; }
  }

  /** Battle mulai: stadion lengkap + penonton datang. */
  enter() {
    this.ensureBuilt();
    this.inBattle = true;
    this.cheerAmp[0] = this.cheerAmp[1] = 0.8;
    if (this.crowd) this.crowd.count = this.fans;
  }

  /** Battle selesai: penonton pulang, podium disembunyikan. */
  leave() {
    this.inBattle = false;
    if (this.crowd) this.crowd.count = 0;
    if (this.podiumGroup) { this.podiumGroup.visible = false; this.podiumAnim = null; }
  }

  /** Penonton sisi ini bersorak (0..1.5). Sisi 0 = tribun kiri (pendukung pemain), 1 = kanan. */
  cheer(side, power = 1) {
    if (side === 0 || side === 1) this.cheerAmp[side] = Math.max(this.cheerAmp[side], power);
    else this.cheerAmp[0] = this.cheerAmp[1] = Math.max(this.cheerAmp[0], power);
  }

  /** Podium juara naik dari lantai (atau turun). Lihat export `podium` untuk posisi hewan & kamera. */
  showPodium(on = true) {
    this.ensureBuilt();
    if (!this.podiumGroup) return;
    this.podiumGroup.visible = true;
    this.podiumAnim = { t: 0, show: on };
  }

  /**
   * Dorong titik p (dunia, diubah langsung) keluar dari tribun & menara gerbang; bukaan depan tetap bisa dilewati.
   * walk = { x, zBack } batas jalan courtyard: titik tidak didorong ke luar stadion kalau di sana sudah lewat batas
   * (di belakang stadion tidak ada ruang jalan), jadi didorong ke dalam.
   */
  blockWalk(p, walk = null) {
    const lx = p.x - ARENA.x, lz = p.z - ARENA.z, L = this.L;
    if (Math.abs(Math.atan2(lx, lz)) < L.openAngle) return;
    const fi = superR(lx, lz, L.inner.a, L.inner.b), fo = superR(lx, lz, L.outer.a, L.outer.b);
    if (fi <= 1 || fo >= 1) return;
    const r = Math.hypot(lx, lz), kIn = 0.995 / fi, kOut = 1.005 / fo;
    const outOk = !walk || (Math.abs(ARENA.x + lx * kOut) <= walk.x && ARENA.z + lz * kOut >= walk.zBack);
    const k = !outOk || r * (1 - 1 / fi) < r * (1 / fo - 1) ? kIn : kOut;
    p.x = ARENA.x + lx * k;
    p.z = ARENA.z + lz * k;
  }

  // ---------- pembangunan ----------
  _begin() {
    this.state = 'building';
    this.kit = new Kit();
    this.spots = [];
    this.random = rng(7);
    const L = this.L;
    this.steps = [() => this._floor()];
    for (let i = 0; i < L.stops.length - 1; i++) this.steps.push(() => this._segment(i));
    this.steps.push(() => L.gates.forEach((g) => this._gate(g)));
    this.steps.push(() => this._props());
    this.steps.push(() => this._podium());
  }

  _finish(animate) {
    this.kit.build(this.shell, this.cfg.shadow);
    this.kit = null;
    this._buildCrowd();
    this.spots = null;
    if (animate) { this.state = 'rising'; this.rise = 0; this.shell.scale.y = 0.001; } else this.state = 'ready';
  }

  _floor() {
    const k = this.kit, { a, b } = SHAPE;
    k.box(P.sandD, a * 2 + 2, 0.2, b * 2 + 2, 0, 0.1, 0);            // apron (di bawah tribun, sampai bukaan depan)
    for (let i = 0; i < 9; i++) {                                     // garis sapuan pasir di lantai battle
      k.box(i % 2 ? P.sand : P.sandL, ARENA.w / 9, 0.025, ARENA.d, -ARENA.w / 2 + (i + 0.5) * ARENA.w / 9, 0.21, 0);
    }
  }

  /** Satu segmen tribun: dinding podium + papan warna, anak tangga & kursi tiap tingkat, penonton, fasad lengkung. */
  _segment(i) {
    const k = this.kit, L = this.L, cfg = this.cfg, { D, R, h0 } = TIER;
    const ca = L.stops[i], cb = L.stops[i + 1];
    const f0 = frame(ca, cb, -0.2);
    k.seg(f0, P.ink, f0.L + 0.25, h0 + 0.2, 0.5, 0, (h0 + 0.2) / 2, 0);                         // dinding podium
    k.seg(f0, i % 2 ? P.accent : P.primary, f0.L * 0.8, 0.9, 0.12, 0, h0 * 0.55, -0.28);        // papan warna
    const section = Math.floor(i / 2) % 2;
    for (let t = 0; t < cfg.tiers; t++) {
      const f = frame(ca, cb, t * D + D / 2), top = h0 + t * R, w = f.L + 0.12;
      k.seg(f, t % 2 ? P.stone : P.panel, w, top, D, 0, top / 2, 0);                             // anak tangga
      k.seg(f, (section + t) % 2 ? P.panel : P.primary, w * 0.96, 0.3, 0.5, 0, top + 0.15, -D / 2 + 0.35); // kursi
      if (t % cfg.fanEvery) continue;
      const n = Math.floor(w / 1.05), s = Math.sin(f.ry), c = Math.cos(f.ry);
      for (let j = 0; j < n; j++) {
        if (this.random() > cfg.fill) continue;
        const u = -w / 2 + (j + 0.5) * (w / n), v = 0.1;
        this.spots.push({ x: f.x + u * c + v * s, y: top, z: f.z - u * s + v * c, ry: f.ry + Math.PI, s: 0.95 + this.random() * 0.15 });
      }
    }
    // fasad koloseum: pilar + lengkung bertangga (2 lantai di high, 1 di low)
    const ff = frame(ca, cb, L.facadeV), H = L.facadeH, fl = ff.L;
    k.seg(ff, P.stone, fl + 0.3, 1.0, 1.2, 0, H - 0.5, 0);                                      // cornice
    k.seg(ff, P.stone, fl + 0.3, 0.6, 1.3, 0, 0.3, 0);                                          // alas
    for (const sd of [-1, 1]) k.seg(ff, P.stone, 1.0, H, 1.1, sd * (fl / 2 - 0.2), H / 2, 0);  // pilar
    const floors = cfg.archFloors === 2 ? [[0.6, H * 0.5 - 0.25], [H * 0.5 + 0.25, H - 1]] : [[0.6, H - 1]];
    if (cfg.archFloors === 2) k.seg(ff, P.stoneD, fl + 0.3, 0.5, 1.3, 0, H * 0.5, 0);           // sabuk tengah
    for (const [y0, y1] of floors) {
      const ah = y1 - y0, aw = fl - 1.4;
      k.seg(ff, P.stone, aw, ah * 0.22, 1.0, 0, y1 - ah * 0.11, 0);
      k.seg(ff, P.stone, aw * 0.18, ah * 0.2, 1.0, -aw * 0.41, y1 - ah * 0.32, 0);
      k.seg(ff, P.stone, aw * 0.18, ah * 0.2, 1.0, aw * 0.41, y1 - ah * 0.32, 0);
      k.seg(ff, P.stoneD, aw, ah, 0.2, 0, y0 + ah / 2, 0.35);                                  // bayangan dalam lengkung
    }
    if (cfg.flags && i % 2 === 0) {
      k.seg(ff, P.ink, 0.25, 4.2, 0.25, -fl / 2, H + 2.1, 0);
      k.seg(ff, [P.primary, P.accent, P.secondary, P.sky][(i / 2) % 4], 0.12, 1.5, 2.2, -fl / 2, H + 3.4, -1.15);
    }
    // kanopi stadion bola di tribun belakang
    const nzMid = (ca.nz + cb.nz) / 2;
    if (nzMid < -0.6) {
      const fr = frame(ca, cb, L.band), CH = L.topOut + 5.2, over = 7;
      if (i % 2 === 0) k.seg(fr, P.ink, 0.5, CH, 0.5, -fr.L / 2, CH / 2, 0.25);
      k.seg(fr, P.primary, fr.L + 0.3, 0.35, over + 2, 0, CH - 0.3, -over / 2 + 1, -0.12);
      k.seg(fr, P.panel, fr.L + 0.3, 0.5, 0.4, 0, CH - 0.3 - Math.sin(0.12) * (over / 2 + 1) - 0.45, -over - 0.1);
    }
  }

  /** Menara gerbang hewan (sisi 0 biru, sisi 1 merah) di ujung tapal kuda, menutup ujung tribun. */
  _gate(g) {
    const k = this.kit, f = g.f, c = TEAM[g.side], cd = TEAM_D[g.side];
    const w = f.L + 0.8, d = g.depth, H = g.H;
    k.seg(f, P.stone, w, H, d, 0, H / 2, 0);
    k.seg(f, P.stoneD, w + 0.6, 1.0, d + 0.6, 0, H + 0.5, 0);
    for (const u of [-w / 2 + 0.7, 0, w / 2 - 0.7]) for (const v of [-d / 2 + 0.7, d / 2 - 0.7]) k.seg(f, P.stone, 1.4, 1.4, 1.4, u, H + 1.7, v);
    const front = -d / 2;                                                    // sisi menghadap lapangan
    k.seg(f, P.ink, 4.0, 5.4, 0.3, 0, 2.7, front - 0.05);                    // terowongan hewan
    k.seg(f, cd, 5.0, 0.8, 0.5, 0, 5.8, front - 0.15);                      // lintel warna tim
    for (const u of [-2.4, 2.4]) k.seg(f, cd, 0.6, 5.4, 0.5, u, 2.7, front - 0.15);
    k.seg(f, c, 3.0, 6.0, 0.15, 0, H - 4.6, front - 0.1);                    // spanduk tim
    k.seg(f, P.panel, 1.4, 1.4, 0.18, 0, H - 4.0, front - 0.18);
    for (const u of [-3.4, 3.4]) {                                           // obor di kiri-kanan terowongan
      k.seg(f, P.ink, 0.7, 3.0, 0.7, u, 1.5, front - 0.6);
      k.seg(f, P.primary, 0.8, 0.8, 0.8, u, 3.4, front - 0.6, 0, 2.4);
      k.seg(f, P.gold, 0.45, 0.55, 0.45, u, 4.0, front - 0.6, 0, 2.6);
    }
    k.seg(f, P.ink, 0.3, 5, 0.3, 0, H + 4.9, 0);                             // tiang bendera di puncak
    k.seg(f, c, 0.15, 1.8, 2.8, 0, H + 6.3, -1.45);
  }

  /** Papan skor di atas kanopi dan lampu sorot. */
  _props() {
    const k = this.kit, L = this.L;
    // papan skor menghadap lapangan (+z), duduk di atas kanopi belakang
    const sbZ = -(SHAPE.b + L.band) + 2.2, sbY = L.topOut + 5.0, sw = 18;
    const f = { x: 0, z: sbZ, ry: Math.PI };
    for (const u of [-sw / 2 + 1.5, sw / 2 - 1.5]) k.seg(f, P.ink, 0.8, sbY + 1, 0.8, u, (sbY + 1) / 2, 0.5);
    k.seg(f, P.ink, sw + 0.8, 6, 0.8, 0, sbY + 3.4, 0.2);
    k.seg(f, P.panel, sw, 0.9, 0.3, 0, sbY + 5.8, -0.25);
    // bingkai berputar π: u positif = kiri layar (x < 0) → tim biru (sisi 0) di kiri, sama dengan tribun & gerbang
    k.seg(f, TEAM[0], sw * 0.36, 3.4, 0.2, sw * 0.24, sbY + 3.2, -0.3, 0, 1.6);
    k.seg(f, TEAM[1], sw * 0.36, 3.4, 0.2, -sw * 0.24, sbY + 3.2, -0.3, 0, 1.6);
    k.seg(f, P.gold, 1.6, 1.6, 0.2, 0, sbY + 3.2, -0.3, 0, 2.2);
    for (let i = 0; i < 6; i++) k.seg(f, P.white, 0.5, 0.5, 0.2, -sw * 0.24 - 2.5 + i, sbY + 1.9, -0.42, 0, 2.0);
    for (let i = 0; i < 6; i++) k.seg(f, P.white, 0.5, 0.5, 0.2, sw * 0.24 - 2.5 + i, sbY + 1.9, -0.42, 0, 2.0);
    // lampu sorot di sudut luar, menghadap tengah lapangan
    const lights = [[-31, -24, 25], [31, -24, 25]];
    if (this.cfg.frontLights) lights.push([-33, 15, 21], [33, 15, 21]);
    for (const [x, z, h] of lights) {
      const lf = { x, z, ry: Math.atan2(x, z) }; // −v (depan lampu) menghadap pusat
      k.seg(lf, P.ink, 1.0, h, 1.0, 0, h / 2, 0);
      k.seg(lf, P.ink, 4.4, 2.8, 0.6, 0, h + 1.2, 0, -0.35);
      for (let a = 0; a < 3; a++) for (let b = 0; b < 2; b++) k.seg(lf, P.lamp, 1.1, 0.9, 0.2, -1.4 + a * 1.4, h + 0.75 + b * 1.1, -0.42, -0.35, 2.6);
    }
  }

  /** Podium juara 2-1-3 (tersembunyi; showPodium). Mesh sendiri supaya bisa naik-turun tanpa menyentuh tribun. */
  _podium() {
    const kit = new Kit();
    const front = [P.gold, P.silver, P.primary];
    POD.x.forEach((x, i) => {
      const h = POD.h[i];
      kit.box(P.ink, POD.w + 0.4, h, POD.d + 0.4, x, h / 2, POD.z);
      kit.box(P.panel, POD.w, 0.25, POD.d, x, h + 0.1, POD.z);
      kit.box(front[i], POD.w - 0.8, h - 0.6, 0.2, x, h / 2, POD.z + POD.d / 2 + 0.2);
      // angka voxel sederhana: 1 = satu batang, 2/3 = dua/tiga batang
      for (let b = 0; b <= i; b++) kit.box(P.ink, 0.35, Math.min(1.2, h - 0.8), 0.15, x + (b - i / 2) * 0.6, h / 2, POD.z + POD.d / 2 + 0.33);
    });
    this.podiumGroup = new THREE.Group();
    this.podiumGroup.name = 'battle-podium';
    this.podiumGroup.visible = false;
    kit.build(this.podiumGroup, this.cfg.shadow);
    this.root.add(this.podiumGroup);
  }

  _buildCrowd() {
    const spots = this.spots;
    if (!spots.length) return;
    const mesh = new THREE.InstancedMesh(fanGeometry(this.cfg.arms), crowdMaterial(this.uniforms), spots.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const r = rng(11);
    spots.forEach((sp, i) => {
      q.setFromAxisAngle(up, sp.ry);
      m.compose(p.set(sp.x, sp.y, sp.z), q, s.setScalar(sp.s));
      mesh.setMatrixAt(i, m);
      // ±30% penonton memakai warna tim sisinya (kiri biru, kanan merah)
      const team = r() < 0.3 ? TEAM[sp.x < 0 ? 0 : 1] : SHIRTS[Math.floor(r() * SHIRTS.length)];
      mesh.setColorAt(i, col.set(team));
    });
    mesh.name = 'battle-crowd';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere(); // dihitung dengan semua penonton, lalu count = 0 di luar battle (bola tetap)
    this.fans = spots.length;
    mesh.count = this.inBattle ? this.fans : 0;
    this.crowd = mesh;
    this.root.add(mesh);
  }

  /** Penghalang kamera orbit: fasad luar per segmen + menara gerbang (AABB dunia; tribun dalam tidak). */
  _blockers(add) {
    const L = this.L, ox = ARENA.x, oz = ARENA.z;
    const aabb = (pts, h) => {
      const xs = pts.map((q) => q[0]), zs = pts.map((q) => q[1]);
      add(ox + Math.min(...xs), 0, oz + Math.min(...zs), ox + Math.max(...xs), h, oz + Math.max(...zs));
    };
    for (let i = 0; i < L.stops.length - 1; i++) {
      const ca = L.stops[i], cb = L.stops[i + 1], v0 = L.facadeV - 0.6, v1 = L.facadeV + 0.6;
      aabb([[ca.x + ca.nx * v0, ca.z + ca.nz * v0], [cb.x + cb.nx * v0, cb.z + cb.nz * v0],
        [ca.x + ca.nx * v1, ca.z + ca.nz * v1], [cb.x + cb.nx * v1, cb.z + cb.nz * v1]], L.facadeH);
    }
    for (const g of L.gates) {
      const f = g.f, s = Math.sin(f.ry), c = Math.cos(f.ry), hw = f.L / 2 + 0.4, hd = g.depth / 2;
      aabb([[-hw, -hd], [hw, -hd], [-hw, hd], [hw, hd]].map(([u, v]) => [f.x + u * c + v * s, f.z - u * s + v * c]), g.H);
    }
  }
}
