// ZOO TOSS — zt-lighting.js  (lighting-spec.md v2, Preset A "Sunny Day" dipilih Art Director)
// Modul Three.js untuk prototype (Vite). Mengatur renderer, langit, kabut, cahaya, bayangan, grade warna, bloom opsional,
// dan kualitas adaptif (turun bertahap kalau FPS rendah).
//
// Cara pakai (engineer):
//   import { setupLighting, createBloom, createAdaptiveQuality } from './zt-lighting.js';
//   const lighting = setupLighting({ renderer, scene, preset: 'sunnyDay' });   // quality: 'auto' | 'high' | 'low'
//   const bloom = lighting.quality === 'high' ? createBloom(renderer, scene, camera, lighting) : null;
//   lighting.onQualityChange = () => onResize();                 // level kualitas berubah → pasang ulang rasio piksel
//   const adaptive = createAdaptiveQuality(lighting);
//   // di loop render (time = timestamp requestAnimationFrame):
//   adaptive.frame(time - lastTime, time);
//   lighting.update(player.position);            // bayangan & matahari ikut pemain/kamera
//   bloom && lighting.bloomOn ? bloom.render() : renderer.render(scene, camera);
//   // saat ukuran layar berubah: lighting.applyPixelRatio(); renderer.setSize(w, h); bloom?.setSize(w, h)
//   // ganti preset (misalnya untuk screenshot thumbnail): lighting.setPreset('goldenHour')

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { OutputShader } from 'three/addons/shaders/OutputShader.js';

export const PRESETS = {
  // Preset A — siang cerah, warna setia ke palet (DIPAKAI)
  sunnyDay: {
    background: '#7CCBFF',
    // Disesuaikan ke prototype: kamera ortografis ±122 unit dari titik fokus, tanah yang terlihat di layar
    // ada di kedalaman ±90–155 unit. Kabut mulai 150 → hanya tepi atas layar (sisi jauh) yang sedikit memudar;
    // zona yang dilewati makanan (+Z) justru lebih dekat ke kamera, jadi selalu jelas. (aslinya 160 / 520)
    fog: { color: '#C7E4FF', near: 150, far: 400 },
    // pantulan tanah krem netral (bukan hijau), supaya sisi depan/wajah tidak kehijauan
    hemi: { sky: '#D6ECFF', ground: '#D8CFA8', intensity: 1.5 },
    // ~jam 2 siang. Azimut 0° = arah +Z (sisi kamera/depan hewan). 30° = depan-samping, supaya wajah hewan & pemain terkena sinar.
    // Kalau kamera prototype menghadap arah lain, putar azimut supaya matahari tetap di sisi kamera.
    // Disesuaikan ke prototype (kamera orbit perspektif versi tim): kamera default di belakang pemain,
    // sedikit ke +X (yaw 0.25) = azimut ±166°. Matahari 30° dari kamera = 135°, supaya sisi yang
    // menghadap kamera tetap terang. (aslinya 30°)
    sun: { color: '#FFF7E6', intensity: 2.3, elevationDeg: 45, azimuthDeg: 135 },
    // Grade warna akhir = CSS filter `saturate(1.1) contrast(1.03)` yang dulu dipasang di canvas. Sekarang dihitung di
    // GPU (lihat GRADE_GLSL), karena filter CSS di canvas WebGL memakan satu pass compositor tambahan tiap frame.
    grade: { saturation: 1.1, contrast: 1.03 },
    bloom: { strength: 0.55, radius: 0.35, threshold: 1.05 }, // > 1: hanya bahan emissive yang berpendar, bukan benda putih yang terang
  },
  // Preset B — senja hangat (cadangan untuk screenshot/thumbnail)
  goldenHour: {
    background: '#F2B48A',
    fog: { color: '#FFD6B2', near: 140, far: 480 },
    hemi: { sky: '#FFD6B2', ground: '#8F7A6A', intensity: 1.0 },
    sun: { color: '#FFC48C', intensity: 2.1, elevationDeg: 18, azimuthDeg: 70 },
    grade: { saturation: 1.05, contrast: 1.06 },
    bloom: { strength: 0.8, radius: 0.45, threshold: 1.0 },
  },
};

// Langit gradien (environment-spec v1 §2.4): kubah yang selalu mengelilingi kamera (hanya rotasi kamera yang dipakai).
// Digambar SETELAH benda solid, di far plane dengan depth test: hanya piksel langit yang masih kosong yang dihitung
// (di HP ini jauh lebih murah daripada mengisi satu layar penuh). Kaki langit = warna kabut, puncak = warna langit; bintang voxel opsional (Galaxy).
function createSkyDome() {
  const uniforms = {
    topColor: { value: new THREE.Color() },
    horizonColor: { value: new THREE.Color() },
    stars: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww; // selalu di far plane, tidak pernah terpotong far clip
      }`,
    fragmentShader: /* glsl */`
      // ztGrade (tonemapping_pars_fragment) sudah ada di prefix ShaderMaterial; fog_fragment membawa panggilan grade-nya
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform float stars;
      varying vec3 vDir;
      float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      void main() {
        vec3 d = normalize(vDir);
        float t = smoothstep(0.0, 0.5, d.y);
        vec3 c = mix(horizonColor, topColor, t);
        if (stars > 0.001 && d.y > 0.06) {
          vec3 cell = floor(d * 160.0);                    // bintang kotak kecil (voxel)
          float s = step(0.9965, hash(cell));
          float tw = 0.6 + 0.4 * hash(cell + 7.0);
          c = mix(c, vec3(1.45, 1.4, 1.1) * tw, s * stars * smoothstep(0.06, 0.25, d.y)); // > 1: ikut bloom di PC
        }
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    side: THREE.BackSide,
    depthTest: true,             // depthFunc bawaan LessEqual: lolos hanya di piksel yang depth-nya masih far (1.0)
    depthWrite: false,
    fog: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mat);
  dome.name = 'sky-dome';
  dome.frustumCulled = false;
  dome.renderOrder = 1000;      // setelah benda solid lain, sebelum benda transparan
  dome.matrixAutoUpdate = false;
  return { dome, uniforms };
}

// Kualitas awal per tier (detectQuality). Selama main, kualitas bisa turun bertahap (lihat QUALITY_STEPS).
const QUALITY = {
  high: { pixelRatio: 2, shadowMap: 2048, shadowArea: 70, bloom: true },
  low: { pixelRatio: 1.5, shadowMap: 1024, shadowArea: 50, bloom: false },
};

// Anak tangga penurunan kualitas, urut dari yang paling tidak terasa: resolusi dulu, lalu bloom, lalu bayangan,
// terakhir resolusi di bawah 1× (agak buram, hanya untuk GPU yang sangat lemah). Tiap tier mulai dari QUALITY-nya
// sendiri; anak tangga yang tidak mengubah apa pun (mis. bloom di tier low) dilewati.
const QUALITY_STEPS = [
  { pixelRatio: 1.5 },
  { pixelRatio: 1.25 },
  { pixelRatio: 1 },
  { bloom: false },
  { shadowMap: 1024, shadowArea: 50 },
  { pixelRatio: 0.75 },
];

function buildLevels(start) {
  const levels = [{ ...start }];
  for (const step of QUALITY_STEPS) {
    const prev = levels[levels.length - 1];
    const next = { ...prev };
    for (const k in step) next[k] = typeof step[k] === 'number' ? Math.min(prev[k], step[k]) : prev[k] && step[k];
    if (Object.keys(next).some((k) => next[k] !== prev[k])) levels.push(next);
  }
  return levels;
}

// Layar kecil / sentuh (HP): pandangan dipendekkan. Kabut dan far clip dikali VIEW_SCALE,
// jadi tebing & lintasan yang jauh tidak digambar sama sekali (lebih ringan, layar kecil tidak butuh jarak pandang jauh).
const COMPACT_VIEW_SCALE = 0.65;
function detectCompact() {
  return matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600;
}

function detectQuality() {
  const touch = matchMedia('(pointer: coarse)').matches;
  const weakCpu = (navigator.hardwareConcurrency || 4) <= 4;
  return touch || weakCpu ? 'low' : 'high';
}

/* ------------------------------------------------------------------ */
/* Grade warna di GPU (pengganti CSS filter di canvas).
 * Rumus sama dengan filter CSS (Filter Effects spec): saturate = matriks luma 0.213/0.715/0.072, contrast = (c − 0.5)·k + 0.5,
 * dihitung di ruang sRGB pada warna akhir yang sudah di-clamp ke 0..1 (seperti filter CSS yang bekerja pada piksel 8-bit).
 *  - Dengan bloom (composer): langkah terakhir OutputPass (createGradeOutputPass), tanpa pass tambahan.
 *  - Tanpa bloom (render langsung ke layar): ditempel di akhir shader bahan bawaan Three (setelah kabut). Saturasi &
 *    kontras keduanya affine, jadi hasil per-fragmen sama dengan grade di akhir frame, termasuk bahan transparan
 *    (blending = rata-rata berbobot). Hanya aktif di renderer yang memakai CustomToneMapping (renderer game); tone
 *    mapping Three hanya jalan saat menggambar ke layar, jadi render target (shadow map, composer) tidak ikut di-grade.
 *    Langit (warna clear, bukan shader) di-grade di CPU (gradeColor).
 */
const GRADE_MARK = '\n// zt-grade\n'; // penanda tambahan kita di ShaderChunk (modul dimuat ulang → tidak ditempel dua kali)
const GRADE_GLSL = /* glsl */`${GRADE_MARK}
vec3 ztGrade( vec3 c, float saturation, float contrast ) {
	c = clamp( c, 0.0, 1.0 );
	c = clamp( mix( vec3( dot( c, vec3( 0.213, 0.715, 0.072 ) ) ), c, saturation ), 0.0, 1.0 );
	return ( c - 0.5 ) * contrast + 0.5;
}
`;
const baseChunk = (name) => THREE.ShaderChunk[name].split(GRADE_MARK)[0];
const glslFloat = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));
let chunkGrade = null; // grade yang sedang tertanam di ShaderChunk (konstanta → shader yang sudah dikompilasi tidak ikut berubah)

function patchGradeChunks(g) {
  THREE.ShaderChunk.tonemapping_pars_fragment = baseChunk('tonemapping_pars_fragment') + GRADE_GLSL;
  THREE.ShaderChunk.fog_fragment = baseChunk('fog_fragment') + `${GRADE_MARK}
#ifdef TONE_MAPPING
	gl_FragColor.rgb = ztGrade( gl_FragColor.rgb, ${glslFloat(g.saturation)}, ${glslFloat(g.contrast)} );
#endif
`;
  chunkGrade = { ...g };
}

/** Versi CPU dari ztGrade untuk warna langit (warna linear Three → grade di sRGB → linear lagi). */
const _srgb = { r: 0, g: 0, b: 0 };
function gradeColor(color, g, out) {
  color.getRGB(_srgb, THREE.SRGBColorSpace);
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  let r = clamp01(_srgb.r), gg = clamp01(_srgb.g), b = clamp01(_srgb.b);
  const luma = 0.213 * r + 0.715 * gg + 0.072 * b;
  r = clamp01(luma + (r - luma) * g.saturation);
  gg = clamp01(luma + (gg - luma) * g.saturation);
  b = clamp01(luma + (b - luma) * g.saturation);
  const k = (v) => clamp01((v - 0.5) * g.contrast + 0.5);
  return out.setRGB(k(r), k(gg), k(b), THREE.SRGBColorSpace);
}

export function setupLighting({ renderer, scene, preset = 'sunnyDay', quality = 'auto', compact = 'auto' }) {
  const q = quality === 'auto' ? detectQuality() : quality;
  const isCompact = compact === 'auto' ? detectCompact() : compact;
  const viewScale = isCompact ? COMPACT_VIEW_SCALE : 1;
  const levels = buildLevels(QUALITY[q]);
  let level = 0;
  let L = levels[0];

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // CustomToneMapping Three = identitas (warna tetap sama dengan palet); dipakai sebagai penanda supaya grade warna
  // di shader hanya aktif di renderer ini saat menggambar langsung ke layar (lihat GRADE_GLSL).
  renderer.toneMapping = THREE.CustomToneMapping;
  renderer.domElement.style.filter = '';
  // Rasio piksel dibatasi per level kualitas. Dipanggil ulang saat ukuran layar / devicePixelRatio / level kualitas
  // berubah (pindah monitor, zoom browser, kualitas adaptif), lihat robloxSeamlessWorld.js → onResize.
  const pixelRatio = () => Math.min(window.devicePixelRatio || 1, L.pixelRatio);
  const applyPixelRatio = () => renderer.setPixelRatio(pixelRatio());
  applyPixelRatio();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // three r18x: PCFSoftShadowMap sudah dihapus (otomatis jadi PCF), jadi langsung PCF

  const hemi = new THREE.HemisphereLight();
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(hemi, sun, sun.target);

  const sky = createSkyDome();
  scene.add(sky.dome);

  const sunOffset = new THREE.Vector3();
  const baseBackground = new THREE.Color();
  // Grade aktif (dibagi dengan OutputPass bloom sebagai uniform: x = saturasi, y = kontras)
  const gradeUniform = { value: new THREE.Vector2(1, 1) };
  let grade = { saturation: 1, contrast: 1 };
  let current = null;

  // Ukuran & luas shadow map dari level kualitas. Ganti ukuran saat jalan: map lama di-dispose, Three membuat ulang.
  function applyShadow() {
    const sh = sun.shadow;
    if (sh.mapSize.x !== L.shadowMap) {
      sh.mapSize.set(L.shadowMap, L.shadowMap);
      if (sh.map) {
        sh.map.depthTexture?.dispose();
        sh.map.dispose();
        sh.map = null;
      }
    }
    const s = L.shadowArea;
    Object.assign(sh.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 300 });
    sh.camera.updateProjectionMatrix();
  }

  // Langit: warna clear tidak melewati shader. Jalur composer di-grade OutputPass (warna asli); jalur langsung di-grade CPU.
  function applyBackground() {
    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color();
    if (api.bloomOn) scene.background.copy(baseBackground);
    else gradeColor(baseBackground, grade, scene.background);
  }

  function setGrade(g) {
    grade = { ...g };
    gradeUniform.value.set(g.saturation, g.contrast);
    if (!chunkGrade) {
      patchGradeChunks(g);
    } else if (chunkGrade.saturation !== g.saturation || chunkGrade.contrast !== g.contrast) {
      // Grade jalur langsung berupa konstanta di shader: bahan yang sudah dikompilasi perlu dikompilasi ulang
      // (dispose hanya melepas program GPU; bahan dikompilasi lagi dengan chunk baru saat digambar berikutnya).
      patchGradeChunks(g);
      scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => m.dispose()); });
    }
  }

  function setPreset(name) {
    const p = PRESETS[name];
    if (!p) { console.warn('[zt-lighting] Preset tidak dikenal:', name); return; }
    current = name;
    baseBackground.set(p.background);
    scene.fog = new THREE.Fog(p.fog.color, p.fog.near * viewScale, p.fog.far * viewScale);
    scene.background = scene.fog.color.clone(); // cadangan; yang terlihat adalah kubah langit
    sky.uniforms.topColor.value.set(p.background);
    sky.uniforms.horizonColor.value.copy(scene.fog.color);
    sky.uniforms.stars.value = 0;
    // Far clip kamera = sedikit di belakang titik kabut penuh: di baliknya semua sudah berwarna kabut, jadi tidak perlu digambar
    api.viewFar = p.fog.far * viewScale + 30;
    api.onViewChange?.(api.viewFar);
    hemi.color.set(p.hemi.sky);
    hemi.groundColor.set(p.hemi.ground);
    hemi.intensity = p.hemi.intensity;
    sun.color.set(p.sun.color);
    sun.intensity = p.sun.intensity;
    const el = THREE.MathUtils.degToRad(p.sun.elevationDeg);
    const az = THREE.MathUtils.degToRad(p.sun.azimuthDeg);
    sunOffset.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).multiplyScalar(120);
    setGrade(p.grade);
    applyBackground();
    if (api.bloomPass) Object.assign(api.bloomPass, p.bloom);
  }

  /**
   * Kabut & langit per zona (zoneAtmosphere.js): warna kabut = kaki langit, langit atas, bintang, dan jarak kabut
   * (desktop; dikali view scale di sini). Mengubah kabut di tempat, far clip ikut kalau jaraknya berubah.
   */
  function setAtmosphere({ fog, sky: top, stars = 0, near, far, bloom = 1 }) {
    scene.fog.color.copy(fog);
    baseBackground.copy(fog); // cadangan di balik kubah langit (di-grade seperti langit tim)
    applyBackground();
    sky.uniforms.horizonColor.value.copy(fog);
    sky.uniforms.topColor.value.copy(top);
    sky.uniforms.stars.value = stars;
    if (api.bloomPass && current) api.bloomPass.strength = PRESETS[current].bloom.strength * bloom; // per zona (zoneAtmosphere)
    if (near != null) scene.fog.near = near * viewScale;
    if (far != null) {
      scene.fog.far = far * viewScale;
      const vf = scene.fog.far + 30;
      if (Math.abs(vf - api.viewFar) > 0.5) { api.viewFar = vf; api.onViewChange?.(vf); }
    }
  }

  /** Pasang level kualitas i (0 = kualitas awal tier). Rasio piksel dipasang lewat onQualityChange (resize). */
  function setLevel(i) {
    const next = Math.max(0, Math.min(levels.length - 1, i));
    if (next === level) return;
    level = next;
    L = levels[next];
    applyShadow();
    applyBackground();
    api.onQualityChange?.(level, L);
  }

  /** Nilai efektif level i di perangkat ini (rasio piksel dibatasi devicePixelRatio, bloom hanya kalau ada composer). */
  function effective(i) {
    const v = levels[i];
    return `${Math.min(window.devicePixelRatio || 1, v.pixelRatio)}|${v.bloom && !!api.bloomPass}|${v.shadowMap}|${v.shadowArea}`;
  }
  /** Level berikutnya (arah dir = +1 turun, −1 naik) yang benar-benar mengubah sesuatu; -1 kalau tidak ada. */
  function stepFrom(i, dir) {
    const now = effective(i);
    for (let j = i + dir; j >= 0 && j < levels.length; j += dir) if (effective(j) !== now) return j;
    return -1;
  }

  // Matahari dan kotak bayangan mengikuti titik fokus (pemain/kamera), karena lintasan lempar sangat panjang.
  function update(focus) {
    if (!focus) return;
    sun.target.position.copy(focus);
    sun.position.copy(focus).add(sunOffset);
  }

  const api = {
    quality: q, compact: isCompact, viewFar: 0, onViewChange: null, onQualityChange: null,
    hemi, sun, sky, setPreset, setAtmosphere, update, pixelRatio, applyPixelRatio, setLevel, stepFrom, levels, gradeUniform,
    get preset() { return current; },
    get level() { return level; },
    get settings() { return L; },
    /** true = render lewat composer bloom (diset createBloom), false = render langsung ke layar */
    get bloomOn() { return !!api.bloomPass && L.bloom; },
    bloomPass: null,
    /** Dipanggil createBloom: grade langit pindah ke OutputPass. */
    attachBloom(pass) { api.bloomPass = pass; if (current) Object.assign(pass, PRESETS[current].bloom); applyBackground(); },
  };
  applyShadow();
  setPreset(preset);
  update(new THREE.Vector3());
  return api;
}

/** OutputPass + grade warna (saturasi/kontras) di langkah terakhir, setelah konversi ke sRGB. */
function createGradeOutputPass(gradeUniform) {
  const pass = new OutputPass();
  pass.uniforms.ztGradeParams = gradeUniform; // uniform yang sama dengan lighting → ganti preset langsung terlihat
  pass.material.fragmentShader = OutputShader.fragmentShader
    .replace('varying vec2 vUv;', 'varying vec2 vUv;\n\t\tuniform vec2 ztGradeParams;')
    .replace(/}\s*$/, '\tgl_FragColor.rgb = ztGrade( gl_FragColor.rgb, ztGradeParams.x, ztGradeParams.y );\n\t\t}');
  return pass;
}

// Bloom: membuat bagian bercahaya (lava, karang glow, lendir Toxic, garis lempar) berpendar.
// Hanya untuk kualitas 'high' (PC). Di HP dimatikan supaya ringan; bahan emissive tetap terlihat terang.
// Kualitas adaptif bisa mematikannya saat jalan (lighting.bloomOn = false → render langsung ke layar).
export function createBloom(renderer, scene, camera, lighting) {
  const size = renderer.getSize(new THREE.Vector2());
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const p = PRESETS[lighting?.preset || 'sunnyDay'].bloom;
  const bloomPass = new UnrealBloomPass(size, p.strength, p.radius, p.threshold);
  composer.addPass(bloomPass);
  composer.addPass(createGradeOutputPass(lighting?.gradeUniform ?? { value: new THREE.Vector2(1, 1) }));
  lighting?.attachBloom(bloomPass);
  let pixelRatio = renderer.getPixelRatio();
  return {
    composer,
    bloomPass,
    render: () => composer.render(),
    // Panggil SESUDAH renderer.setPixelRatio/setSize. composer.setSize sudah mengubah ukuran semua pass (termasuk
    // bloom) ke ukuran piksel asli (CSS × rasio piksel). Dulu bloomPass.setSize(w, h) dipanggil lagi sesudahnya,
    // sehingga bloom turun ke resolusi 1/DPR setelah resize pertama.
    setSize: (w, h) => {
      const pr = renderer.getPixelRatio();
      if (pr !== pixelRatio) { pixelRatio = pr; composer.setPixelRatio(pr); }
      composer.setSize(w, h);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Kualitas adaptif.
 * Deteksi awal (detectQuality) hanya menebak dari jumlah core CPU, jadi laptop dengan GPU terintegrasi biasanya
 * mendapat 'high' (rasio piksel 2, shadow map 2048, bloom HalfFloat). Di sini frame time diukur di loop render:
 * kalau FPS dalam satu jendela ±3 dtk di bawah 45, kualitas turun satu anak tangga (QUALITY_STEPS).
 *  - FPS jendela dihitung dari MEDIAN frame time, jadi lonjakan sesekali (GC, kompilasi shader setelah ganti level)
 *    tidak ikut, tapi perangkat yang memang selalu lambat (mis. < 4 FPS) tetap terdeteksi.
 *  - Diabaikan: detik-detik pertama setelah dimuat (kompilasi shader, aset), tab tersembunyi, jeda > 1 dtk
 *    (debugger, tab kembali aktif), dan jeda singkat setelah ganti level.
 *  - Kalau turun level tidak menaikkan FPS (dibatasi vsync 30 Hz / mode hemat baterai, atau CPU yang jadi batas),
 *    dua kali berturut-turut → level dikembalikan ke sebelum percobaan itu dan penurunan berhenti.
 *  - Naik level hanya kalau FPS sangat tinggi (≥ 58) terus-menerus lama (30 dtk), dan level yang sudah dua kali
 *    terbukti terlalu berat tidak dicoba lagi (anti naik-turun).
 */
const ADAPT = {
  warmupMs: 5000,     // setelah dimuat / tab kembali terlihat
  settleMs: 1500,     // setelah ganti level
  windowMs: 3000,     // panjang jendela ukur (jumlah frame time yang dihitung)
  minFrames: 4,       // jendela minimal sekian frame
  lowFps: 45,
  highFps: 58,
  upAfterMs: 30000,   // FPS tinggi terus selama ini sebelum mencoba naik
  maxFrameMs: 1000,   // frame lebih panjang dari ini = jeda (debugger, tab kembali), bukan frame rate
  minGain: 1.08,      // turun level harus menaikkan FPS ≥ 8%, kalau tidak dianggap tidak membantu
  maxFails: 2,        // berapa kali level boleh terbukti terlalu berat sebelum diblokir
};

export function createAdaptiveQuality(lighting, opts = {}) {
  const cfg = { ...ADAPT, ...opts };
  const fails = new Map();            // level → berapa kali turun dari level itu karena FPS rendah
  let ignoreUntil = performance.now() + cfg.warmupMs;
  const buf = new Float32Array(1024); // frame time jendela ini (dialokasikan sekali)
  let count = 0, sum = 0;
  let highSince = -1;
  let probe = null;                   // { from, fps, noGain } — percobaan turun level yang sedang dinilai
  let frozen = false;                 // penurunan berhenti (turun level terbukti tidak membantu)

  const state = {
    enabled: true,
    lastFps: 0,
    /** Riwayat perubahan level, untuk debug: [{ t, from, to, fps, why }] */
    history: [],
    get level() { return lighting.level; },
    get frozen() { return frozen; },
    /** Panggil tiap frame dengan selang waktu dari frame sebelumnya (ms) dan timestamp rAF. */
    frame(dtMs, now) {
      if (!state.enabled || document.hidden || !(dtMs > 0)) return;
      if (now < ignoreUntil) { count = 0; sum = 0; return; }
      if (dtMs > cfg.maxFrameMs) return;
      if (count < buf.length) buf[count++] = dtMs;
      sum += dtMs;
      if (sum < cfg.windowMs || count < cfg.minFrames) return;
      const win = buf.subarray(0, count).sort();
      const median = count % 2 ? win[count >> 1] : (win[count / 2 - 1] + win[count / 2]) / 2;
      count = 0;
      sum = 0;
      const fps = 1000 / median;
      state.lastFps = fps;
      evaluate(fps, now);
    },
    /** Paksa level (debug). */
    setLevel(i) { change(i, 'manual', state.lastFps, performance.now()); },
  };

  function change(to, why, fps, now) {
    const from = lighting.level;
    if (to < 0 || to === from) return;
    lighting.setLevel(to);
    state.history.push({ t: Math.round(now), from, to, fps: Math.round(fps * 10) / 10, why });
    ignoreUntil = now + cfg.settleMs;
    count = 0;
    sum = 0;
    highSince = -1;
  }

  function evaluate(fps, now) {
    const lvl = lighting.level;
    // Nilai percobaan turun sebelumnya: apakah FPS benar-benar naik?
    if (probe) {
      const gained = fps >= probe.fps * cfg.minGain || fps >= cfg.lowFps;
      if (gained) probe = null;
      else if (++probe.noGain >= 2) {
        const back = probe.from;
        probe = null;
        frozen = true;
        change(back, 'no-gain', fps, now);
        return;
      } else probe.fps = Math.max(probe.fps, fps);
    }
    if (fps < cfg.lowFps) {
      highSince = -1;
      if (frozen) return;
      const next = lighting.stepFrom(lvl, +1);
      if (next < 0) return;
      fails.set(lvl, (fails.get(lvl) || 0) + 1);
      if (!probe) probe = { from: lvl, fps, noGain: 0 };
      change(next, 'low-fps', fps, now);
      return;
    }
    if (fps >= cfg.highFps) {
      if (highSince < 0) highSince = now;
      const up = lighting.stepFrom(lvl, -1);
      if (up < 0 || (fails.get(up) || 0) >= cfg.maxFails) return;
      if (now - highSince >= cfg.upAfterMs) change(up, 'high-fps', fps, now);
    } else {
      highSince = -1;
    }
  }

  // Tab kembali terlihat: beri jeda seperti saat dimuat (frame pertama biasanya tersendat)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { ignoreUntil = performance.now() + cfg.settleMs; count = 0; sum = 0; highSince = -1; }
  });
  return state;
}
