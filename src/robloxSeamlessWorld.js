import * as THREE from 'three';
import { ZONES, MUTATION_DATA, SKY_COLOR } from './gameData.js';
import { D } from './difficulty.js';
// Hewan & Zookeeper dari voxel art-direction (voxelAnimals.js). tickAnimal juga menganimasikan cincin mutasi.
import { buildVoxelAnimal, buildPlayerZookeeper, tickAnimal as animateAnimal, ANIMAL_SPECS, eatingGeometry, poseEating, buildFood, specFootprint } from './voxelAnimals.js';
import { setupLighting, createBloom, PRESETS, createAdaptiveQuality } from './zt-lighting.js';
import { buildZoneCliffs, buildTrackEnd, cliffTheme } from './zoneCliffs.js';
import { buildCourtyardForest } from './courtyardForest.js';
import { atmosphereAt, sunnyAtmosphere, FLIGHT_FOG } from './zoneAtmosphere.js';
import { ChunkBatcher, disposeChunks } from './chunkBatcher.js';
import { buildGym, buildShop, buildPen, PULLUP } from './courtyardProps.js';
import { BattleStage, ARENA } from './battleStage.js';
import { BATTLE_CAM_CULL } from './battleArena.js';
import { skinSpec } from './skins.js';

// Layout dunia (1 unit = 1 m, +z = arah lintasan). Pemain hanya bisa berjalan di courtyard + Zona Throwing;
// lintasan & zona hewan (z ≥ 0) hanya untuk makanan dan kamera.
export const LAYOUT = {
  throwZone: { x0: -12, x1: 12, z0: -5, z1: 0, spotZ: -2.5 },   // Zona Throwing (zona 0), lebar = lintasan
  // Sejak 0.26.0 courtyard diperpanjang ke belakang untuk arena battle; diperluas ke z0 −174 agar bebas dari pohon hutan.
  courtyard: { x0: -55, x1: 55, z0: -174, z1: -5 },            // lantai courtyard 110 × 169
  walk: { x: 53, zBack: -172, zFront: -5, throwX: 11 },         // batas jalan pemain
  treeRing: 12,                                                // ruang cincin pohon di luar pagar (m)
  nearThrow: 103,                                              // ≤ 103 m (Lobby & Farm, 0.16.0) = lemparan dekat: kamera tetap di belakang pemain
  // environment-spec v1 §2.2 + revisi AD: lintasan 36 m mulai dari Lobby (persegi panjang, 0–30 m).
  // Zona Throwing & bukaan pagar tetap 24 m, jadi di z = 0 ada anak tangga 6 m kiri-kanan.
  track: { width: 36, groundWidth: 900 },
  // Kandang di tengah (x = 0), memanjang ke belakang sampai z −85 di ukuran maksimum; arena battle di belakangnya
  // (z −98..−126, src/battleStage.js → ARENA).
  gym: [-32, -28], shop: [32, -28], penX: 0, penGateZ: -45, start: [0, -14],
};

// Titik nol jarak lemparan: tepi depan Zona Throwing (z = 0). "Jarak d meter" = z dunia ORIGIN_Z + d, jadi lemparan
// 40 m mendarat di z = 40 dan tanah zona yang terlihat sama dengan zona yang dihitung.
export const ORIGIN_Z = 0;
// Jarak lempar terjauh (main.js membatasi lemparan ke 5.000 m), lalu sisa lintasan sampai dinding ujung dunia,
// supaya titik mendarat terjauh (z 5.010) & hewan yang datang tetap berdiri di tanah, bukan di atas laut.
const MAX_THROW_DIST = ZONES[ZONES.length - 1].maxDist;
const TRACK_END_PAD = 60;
export const WORLD_END_Z = ORIGIN_Z + MAX_THROW_DIST + TRACK_END_PAD;

/**
 * Rentang z dunia zona ke-i: dari awal zona sampai awal zona berikutnya. Zona di gameData.js berupa bilangan bulat
 * [minDist, maxDist] dengan jeda 1 m (200 → 201); dulu jeda itu jadi celah laut biru di bawah tiap gapura.
 */
export function zoneSpanZ(i) {
  const next = ZONES[i + 1];
  return {
    start: i === 0 ? 0 : ORIGIN_Z + ZONES[i].minDist, // Lobby mulai tepat di depan Zona Throwing (z = 0)
    end: next ? ORIGIN_Z + next.minDist : WORLD_END_Z,
  };
}

/** Indeks zona tempat titik z dunia berada (sama dengan zoneOfDistance di main.js, dihitung dari pad). */
export function zoneIndexAtZ(z) {
  const d = z - ORIGIN_Z;
  for (let i = ZONES.length - 1; i > 0; i--) if (d >= ZONES[i].minDist) return i;
  return 0;
}

// Penghalusan yang tidak bergantung frame rate: faktor lerp untuk laju k per detik.
// (lerp(x, dt * k) melewati target saat dt dijepit 0,1 dan k > 10)
const damp = (k, dt) => 1 - Math.exp(-k * dt);

// Opsi animasi voxel yang dipakai ulang tiap frame (dulu objek baru per panggilan per hewan per frame)
const WALK = { walking: true };
const IDLE = { walking: false };

// Kandang: hewan dianimasikan penuh kalau kamera dekat; lebih jauh dari ini animasinya dijarangkan (tiap PEN_FAR_EVERY
// frame, bergiliran). Di luar layar / di luar far clip: hewan kandang tidak digerakkan & tidak digambar sama sekali.
const PEN_NEAR = 90;
const PEN_FAR_EVERY = 3;

// Kamera terbang jauh: FPV dari kepala pemain, lalu kamera kejar dengan offset tetap ke makanan
const FPV_CAM = new THREE.Vector3(0, 4.2, -1.7);   // Zona Throwing spotZ (−2,5) + 0,8
const CHASE_AFTER = 22;          // m terbang sebelum berpindah ke kamera kejar (berdasarkan jarak, bukan progress)
const CHASE_BACK = 18, CHASE_UP = 12;
const FLIGHT_CAM_MAX_BACK = 45;  // kamera tidak pernah lebih jauh dari ini di belakang makanan (far clip HP ±290)

// Kamera orbit anti-tembus tebing: kotak penghalang diperbesar CAM_PAD supaya kamera tidak menempel ke dinding
const CAM_PAD = 0.8;
const CAM_MIN_ARM = 1.5;
// Batas pitch saat kamera dinaikkan karena terhalang: sedikit di atas batas drag (1,4) supaya saat pemain menempel
// tebing kamera bisa melihat dari atas (±87°) dari jarak yang lebih jauh, bukan menempel di atas kepala
const CAM_CRANE_MAX = 1.52;
const BLOCKER_BIN = 25;          // penghalang dikelompokkan per 25 m sepanjang Z

/** Arah dari pemain ke kamera orbit untuk yaw/pitch tertentu (sama dengan offset kamera orbit). */
function orbitDir(yaw, pitch, out) {
  return out.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
}

/** Jarak masuk sinar (o + d·t) ke kotak b = [minX, minY, minZ, maxX, maxY, maxZ]; Infinity kalau tidak kena
 *  dalam (0, maxT] atau titik awal sudah di dalam kotak. */
function rayBoxEntry(o, d, b, maxT) {
  let tmin = 0, tmax = maxT;
  for (let a = 0; a < 3; a++) {
    const oa = a === 0 ? o.x : a === 1 ? o.y : o.z;
    const da = a === 0 ? d.x : a === 1 ? d.y : d.z;
    const lo = b[a], hi = b[a + 3];
    if (Math.abs(da) < 1e-9) {
      if (oa < lo || oa > hi) return Infinity;
    } else {
      let t1 = (lo - oa) / da, t2 = (hi - oa) / da;
      if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return Infinity;
    }
  }
  return tmin > 0 ? tmin : Infinity;
}

export class RobloxSeamlessWorld {
  constructor(container) {
    this.container = container;

    // Player Avatar starting position
    this.playerPos = new THREE.Vector3(0, 0, 0);
    this.playerRot = 0;
    this.moveSpeed = 18.0;
    this.stamina = 100;
    this.maxStamina = 100;
    // Kehabisan stamina: sprint dikunci sampai stamina pulih ke SPRINT_RECOVER (histeresis). Dulu stamina
    // naik-turun di sekitar 5 dan menahan Shift membuat kecepatan berganti 18 ↔ 32 tiap frame (patah-patah).
    this.exhausted = false;

    // Penghalang kamera orbit (AABB tebing teras & tebing belakang courtyard), per BLOCKER_BIN sepanjang Z
    this.camBlockers = new Map();
    this._camPivot = new THREE.Vector3();
    this._camRay = new THREE.Vector3();
    this._camTarget = new THREE.Vector3();
    this._tmpV = new THREE.Vector3(); // vektor sementara per frame (pet, kamera lemparan) supaya tidak membuat objek baru
    this._orbitReq = { pitch: 0, arm: 0 };
    // Respons tabrakan yang dihaluskan: crane = tambahan pitch, pull = kamera maju (m). Naik/maju cepat supaya
    // pandangan cepat bebas, turun/mundur pelan supaya kamera tidak naik-turun mengikuti tiap blok teras.
    this.orbitCol = { crane: 0, pull: 0 };
    // Kamera terbang: posisi lepas landas (dihaluskan dari posisi kamera saat melempar) & bobot ke kamera kejar
    this.flightCam = { base: new THREE.Vector3(), blend: 0 };

    // Environmental Wind
    this.windSpeed = 2;
    this.windDirection = 1;
    this.windChangeTimer = 0;

    // Key inputs (WASD & Arrow Keys)
    this.keys = { w: false, a: false, s: false, d: false, shift: false };
    this.inputBlocked = false;  // true saat modal terbuka
    this.cameraLocked = false;  // camera lock (Pointer Lock) — toggle dari main.js
    this.joy = { x: 0, y: 0 };  // joystick virtual (HP): x kanan, y maju, panjang 0..1
    this.areaLocked = false;    // HP: pemain terkunci di area (lempar/pull-up/kandang/shop) sampai menekan Exit
    this.areaCam = null;        // HP: bidikan kamera khusus area { pos, look }
    this.areaLook = new THREE.Vector3();

    // Camera orbit & zoom controls (Right mouse drag or Left mouse drag)
    this.cameraOrbit = {
      yaw: 0.25,        // horizontal rotation around player (radians)
      pitch: 0.65,      // vertical angle (radians)
      distance: 45,     // zoom distance
      targetDistance: 45,
      isDragging: false,
      lastMouseX: 0,
      lastMouseY: 0
    };

    // Throw State & Stages: 'idle' | 'flight' | 'attract' | 'eating' | 'catch'
    this.isThrowing = false;
    this.throwStage = 'idle';
    this.throwProgress = 0;
    this.flightDuration = 2.0; // Dynamic duration based on distance
    this.maxDistance = 100;
    this.currentDistance = 0;
    this.targetZone = ZONES[0];
    this.foodItem = null;
    this.caughtAnimal = null;
    this.onFinishCallback = null;
    this.isTraining = false;

    // Attract and eating stages state
    this.attractAnimalMesh = null;
    this.attractTimer = 0;
    this.attractDuration = 2.5;
    this.eatingTimer = 0;
    this.eatingDuration = 2.2; // Extended eating animation
    this.landingPos = new THREE.Vector3();
    this.animalSpawnPos = new THREE.Vector3();
    this.eatPos = new THREE.Vector3(); // titik berdiri hewan saat makan: moncong tepat di makanan, badan di depannya

    // Dedicated Village/Courtyard Behind the Throw Line (-Z Area)
    this.worldStations = [
      { id: 'throw', name: 'Throw Line', pos: new THREE.Vector3(0, 0, LAYOUT.throwZone.spotZ), radius: 7, actionKey: 'SPACE', actionLabel: 'THROW FOOD', desc: 'Press Space or tap to throw' },
      { id: 'plot', name: 'Animal Pen', pos: new THREE.Vector3(LAYOUT.penX, 0, -42), radius: 18, actionKey: 'P', actionLabel: 'MANAGE PEN', desc: 'Equip and view your animals' },
      { id: 'gym', name: 'Training Grounds', pos: new THREE.Vector3(LAYOUT.gym[0], 0, LAYOUT.gym[1]), radius: 8, actionKey: 'E', actionLabel: 'TRAIN PULL-UPS', desc: 'Auto-train your Power' },
      { id: 'shop', name: 'Shop Booth', pos: new THREE.Vector3(LAYOUT.shop[0], 0, LAYOUT.shop[1]), radius: 8, actionKey: 'T', actionLabel: 'OPEN SHOP', desc: 'Upgrades, pen slots and selling' },
      // Arena battle (sejak 0.26.0 jadi stasiun: menu Battle dibuka dari sini, bukan dari tombol Menu)
      { id: 'battle', name: 'Battle Arena', pos: new THREE.Vector3(ARENA.x, 0, ARENA.z), radius: 17, actionKey: 'V', actionLabel: 'BATTLE', desc: "Fight other players' teams" },
    ];

    this.throwPoseTimer = 0;
    this.camShakeTimer = 0;
    this.isMaxThrow = false;
    this.trailTimer = 0;
    this.trailIdx = 0;

    this.initScene();
    this.buildSeamlessTrack();
    this.buildCourtyardHub();
    this.buildCharacter();
    this.buildInWorldStations();
    this.buildFoodProjectile();
    // Arena battle (sejak 0.25.0): selalu terlihat di courtyard; petarung hanya ada selama battle (startBattle)
    this.battleStage = new BattleStage(this.scene, { low: this.lighting.quality === 'low', addCamBlocker: (...b) => this.addCamBlocker(...b) });
    this.inBattle = false;
    // Sinematik battle (0.28.0, A3): bidikan dari main.js, slow-mo, getar kamera, akting zookeeper
    this._battleShot = null;      // { pos, look } menggantikan bidikan standar; null = bidikan standar
    this._battleShotSpeed = 4;
    this._battleLook = new THREE.Vector3();
    this._battleBase = new THREE.Vector3();
    this.battleTimeScale = 1;     // 0.3 = slow-mo, 0 = hit-stop sesaat
    this._battleShake = 0;
    this._keeperAct = null;       // { kind, t }
    this._battleReturn = null; // posisi pemain sebelum battle
    this._battleCam = null;
    this.setupInputs();
    this.setupCameraMouseControls();

    this.lastTime = performance.now();
    this.animate = (time) => {
      this.reqId = requestAnimationFrame(this.animate);
      const frameMs = time - this.lastTime;
      const dt = Math.min(frameMs / 1000, 0.1);
      this.lastTime = time;
      // Kualitas adaptif: frame time asli (sebelum dijepit 0,1 dtk); tab tersembunyi & lonjakan diabaikan di sana
      this.adaptive?.frame(frameMs, time);
      this.renderer.info.reset();
      this.update(dt, time * 0.001);
      this.render();
    };
    this.reqId = requestAnimationFrame(this.animate);
  }

  initScene() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;

    this.scene = new THREE.Scene();

    const aspect = this.width / this.height;
    this.camera = new THREE.PerspectiveCamera(50, aspect, 0.5, 3000);
    this.camera.position.set(20, 35, -35);
    this.camera.lookAt(0, 2, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setSize(this.width, this.height);
    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    // Setup Art Direction Lighting (Sunny Day Preset A)
    this.lighting = setupLighting({
      renderer: this.renderer,
      scene: this.scene,
      preset: 'sunnyDay',
      quality: 'auto'
    });
    // Bloom hanya di PC (kualitas 'high'): aksen zona yang emissive jadi berpendar
    // Far clip mengikuti kabut (lihat zt-lighting.js): 430 di PC/laptop, ±290 di HP
    const applyFar = (far) => { this.camera.far = far; this.camera.updateProjectionMatrix(); };
    applyFar(this.lighting.viewFar);
    this.lighting.onViewChange = applyFar;
    // Statistik render dihitung per frame (bloom memanggil render beberapa kali); dipakai overlay dev
    this.renderer.info.autoReset = false;

    this.bloom = this.lighting.quality === 'high'
      ? createBloom(this.renderer, this.scene, this.camera, this.lighting)
      : null;

    // Kualitas adaptif (zt-lighting.js): FPS rendah terus → rasio piksel, lalu bloom, lalu bayangan diturunkan.
    // Level baru dipasang lewat onResize, jadi rasio piksel renderer & composer bloom tetap sinkron.
    this.lighting.onQualityChange = () => this.onResize();
    this.adaptive = createAdaptiveQuality(this.lighting);

    const onResize = () => this.onResize();
    window.addEventListener('resize', onResize);
    // Sebagian browser HP mengirim orientationchange sebelum innerWidth/innerHeight diperbarui
    window.addEventListener('orientationchange', () => requestAnimationFrame(onResize));
    // devicePixelRatio bisa berubah tanpa resize (jendela dipindah ke monitor lain): pantau lewat media query
    const watchDpr = () => {
      const mq = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`);
      mq?.addEventListener?.('change', () => { onResize(); watchDpr(); }, { once: true });
    };
    watchDpr();
  }

  /** Level kualitas adaptif saat ini (0 = kualitas awal tier; makin besar makin ringan). Untuk debug / overlay dev. */
  get qualityLevel() {
    return this.lighting.level;
  }

  onResize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    // Rasio piksel dipasang ulang (batas dari level kualitas saat ini) sebelum setSize renderer & composer bloom
    this.lighting.applyPixelRatio?.();
    this.renderer.setSize(this.width, this.height);
    this.bloom?.setSize(this.width, this.height);
    // HP: bidikan area kandang/toko dihitung dari rasio layar → hitung ulang saat layar diputar / diubah ukurannya
    if (this.inBattle) this._battleCam = this.battleStage.cameraShot(this.camera.aspect);
    if (this.areaLocked && this.areaCam?.id) {
      const shot = this.areaShot(this.areaCam.id);
      if (shot) this.areaCam = shot;
    }
  }

  setupCameraMouseControls() {
    const dom = this.renderer.domElement;
    dom.addEventListener('contextmenu', (e) => e.preventDefault());

    // requestPointerLock bersifat async: kalau camera lock sudah dimatikan (setCameraLock(false)) sebelum
    // browser mengabulkannya, pointer tetap terkunci tanpa camera lock. Lepas lagi begitu dikabulkan.
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement === dom && !this.cameraLocked) document.exitPointerLock();
    });

    dom.addEventListener('mousedown', (e) => {
      // Camera lock aktif tapi pointer belum terkunci (mis. habis menutup menu): klik layar untuk mengunci lagi
      if (this.cameraLocked) {
        if (document.pointerLockElement !== dom) this.setCameraLock(true);
        return;
      }
      if (e.button === 2 || e.button === 0) {
        this.cameraOrbit.isDragging = true;
        this.cameraOrbit.lastMouseX = e.clientX;
        this.cameraOrbit.lastMouseY = e.clientY;
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (this.isThrowing) return;
      let dx, dy;
      if (this.cameraLocked && document.pointerLockElement === dom) {
        dx = e.movementX; dy = e.movementY;
      } else if (this.cameraLocked) {
        // Pointer lock ditolak browser: tetap ikuti gerakan mouse (kursor masih terlihat)
        if (this.inputBlocked) return;
        dx = e.movementX; dy = e.movementY;
      } else {
        if (!this.cameraOrbit.isDragging) return;
        dx = e.clientX - this.cameraOrbit.lastMouseX;
        dy = e.clientY - this.cameraOrbit.lastMouseY;
        this.cameraOrbit.lastMouseX = e.clientX;
        this.cameraOrbit.lastMouseY = e.clientY;
      }

      // geser mouse ke kanan → pandangan berputar ke kanan (sebelumnya terbalik)
      this.cameraOrbit.yaw += dx * 0.008;
      this.cameraOrbit.pitch = Math.max(0.15, Math.min(1.4, this.cameraOrbit.pitch + dy * 0.006));
    });

    window.addEventListener('mouseup', () => {
      this.cameraOrbit.isDragging = false;
    });

    // Layar sentuh: satu jari menggeser = putar kamera, dua jari mencubit = zoom
    const touches = new Map();
    let pinchDist = 0;
    dom.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      }
    });
    dom.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
      const prev = touches.get(e.pointerId);
      const cur = { x: e.clientX, y: e.clientY };
      touches.set(e.pointerId, cur);
      if (this.isThrowing || this.areaCam) return;
      if (touches.size === 1) {
        this.cameraOrbit.yaw += (cur.x - prev.x) * 0.01;
        this.cameraOrbit.pitch = Math.max(0.15, Math.min(1.4, this.cameraOrbit.pitch + (cur.y - prev.y) * 0.008));
      } else if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDist) {
          this.cameraOrbit.targetDistance = Math.max(12, Math.min(95, this.cameraOrbit.targetDistance - (d - pinchDist) * 0.15));
        }
        pinchDist = d;
      }
    });
    const endTouch = (e) => { touches.delete(e.pointerId); if (touches.size < 2) pinchDist = 0; };
    dom.addEventListener('pointerup', endTouch);
    dom.addEventListener('pointercancel', endTouch);
    dom.style.touchAction = 'none';

    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      const zoomDelta = e.deltaY * 0.05;
      this.cameraOrbit.targetDistance = Math.max(
        12,
        Math.min(95, this.cameraOrbit.targetDistance + zoomDelta)
      );
    }, { passive: false });
  }

  buildCourtyardHub() {
    this.hubGroup = new THREE.Group();

    const C = LAYOUT.courtyard, R = LAYOUT.treeRing;
    const cw = C.x1 - C.x0, cd = C.z1 - C.z0, cz = (C.z0 + C.z1) / 2;
    const plazaMat = new THREE.MeshLambertMaterial({ color: 0xF2D9A6 });
    const plazaFloor = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.4, cd), plazaMat);
    plazaFloor.position.set(0, -0.05, cz);
    plazaFloor.receiveShadow = true;

    // Rumput di luar pagar = ruang untuk cincin pohon (desain hutan menyusul dari art direction)
    const grassBorderMat = new THREE.MeshLambertMaterial({ color: 0x7AD15A });
    const grassBorder = new THREE.Mesh(new THREE.BoxGeometry(cw + R * 2, 0.3, cd + R), grassBorderMat);
    grassBorder.position.set(0, -0.15, cz - R / 2);
    grassBorder.receiveShadow = true;

    // Hutan 3 lapis + siluet jauh menggantikan dinding batu sementara (courtyardForest.js, environment-spec v1 §1)
    const T0 = LAYOUT.throwZone;
    this.forest = buildCourtyardForest(this.scene, { courtyard: C, ring: R, opening: T0.x1 - T0.x0, lite: this.lighting.quality === 'low' });

    // Pagar keliling courtyard; sisi depan terbuka hanya selebar Zona Throwing
    const fenceMat = new THREE.MeshLambertMaterial({ color: 0x8B5A2B });
    const fence = (w, d, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 3, d), fenceMat); m.position.set(x, 1.5, z); m.castShadow = true; return m; };
    const T = LAYOUT.throwZone;
    const sideW = (C.x1 - T.x1);
    this.hubGroup.add(plazaFloor, grassBorder,
      fence(1.5, cd, C.x0, cz), fence(1.5, cd, C.x1, cz), fence(cw, 1.5, 0, C.z0),
      fence(sideW, 1.5, C.x0 + sideW / 2, C.z1), fence(sideW, 1.5, C.x1 - sideW / 2, C.z1));
    this.scene.add(this.hubGroup);
  }

  buildSeamlessTrack() {
    const TR = LAYOUT.track;
    const trackWidth = TR.width;   // 36 m = 15 garis × 2,4 m
    const stripeWidth = 2.4;
    // Semua kotak statis lintasan + tebing digabung per potongan 100 unit (lihat chunkBatcher.js),
    // supaya hanya potongan di dalam far clip yang digambar.
    const batcher = new ChunkBatcher(100);
    const lite = this.lighting.quality === 'low';
    const blocker = (...b) => this.addCamBlocker(...b);

    ZONES.forEach((zone, zi) => {
      // dari awal zona sampai awal zona berikutnya (tanpa celah 1 m), zona terakhir sampai ujung dunia
      const { start: startZ, end: endZ } = zoneSpanZ(zi);
      const lengthZ = endZ - startZ;
      const centerZ = startZ + lengthZ / 2;

      // 1. Tanah dasar 900 m, warna dark tebing zona (spec §2.3); satu bidang per zona, zona jauh di-cull far clip
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(TR.groundWidth, lengthZ), new THREE.MeshLambertMaterial({ color: cliffTheme(zone.id).dark }));
      ground.rotation.x = -Math.PI / 2;
      ground.position.set(0, -0.05, centerZ);
      ground.receiveShadow = true;
      this.scene.add(ground);

      // 2. Lintasan kotak-kotak (garis selang-seling)
      const numStripes = Math.round(trackWidth / stripeWidth);
      for (let s = 0; s < numStripes; s++) {
        batcher.longBox('track', zone.stripes[s % 2], stripeWidth, 0.35,
          -trackWidth / 2 + stripeWidth / 2 + s * stripeWidth, 0.15, startZ, endZ);
      }

      // 3. Curb aksen (palette.json); aksen bercahaya (Toxic, Lava, Glow Sea, Galaxy) masuk lapisan glow
      for (const side of [-1, 1]) {
        batcher.longBox(zone.accentGlow ? 'glow' : 'track', zone.accent, 1.2, 0.7,
          side * (trackWidth / 2 + 0.6), 0.35, startZ, endZ, zone.accentGlow ? (cliffTheme(zone.id).trackGlow ?? 1.6) : 1);
      }

      // 4. Tebing voxel bertingkat bertema zona (zoneCliffs.js). Tembok teras 4 di Lobby turun bertangga ke arah courtyard.
      buildZoneCliffs(batcher, zone, startZ, endZ, { lite, blocker, wallSteps: zi === 0 });
    });

    // 5. Ujung dunia: dinding tebing melintang di belakang titik mendarat terjauh
    buildTrackEnd(batcher, ZONES[ZONES.length - 1], WORLD_END_Z, { lite, blocker });

    this.staticChunks = batcher.build(this.scene, 'track-and-cliffs');
  }

  /** Daftarkan kotak statis besar sebagai penghalang kamera orbit (diperbesar CAM_PAD ke segala arah). */
  addCamBlocker(minX, minY, minZ, maxX, maxY, maxZ) {
    const b = [minX - CAM_PAD, minY - CAM_PAD, minZ - CAM_PAD, maxX + CAM_PAD, maxY + CAM_PAD, maxZ + CAM_PAD];
    for (let k = Math.floor(b[2] / BLOCKER_BIN); k <= Math.floor(b[5] / BLOCKER_BIN); k++) {
      let bin = this.camBlockers.get(k);
      if (!bin) this.camBlockers.set(k, (bin = []));
      bin.push(b);
    }
  }

  /** Jarak terdekat sinar o + d·t (d satuan) ke penghalang kamera dalam (0, maxT); maxT kalau bebas. */
  camRayHit(o, d, maxT) {
    const za = o.z, zb = o.z + d.z * maxT;
    const k0 = Math.floor(Math.min(za, zb) / BLOCKER_BIN), k1 = Math.floor(Math.max(za, zb) / BLOCKER_BIN);
    let best = maxT;
    for (let k = k0; k <= k1; k++) {
      const bin = this.camBlockers.get(k);
      if (!bin) continue;
      for (const b of bin) {
        const t = rayBoxEntry(o, d, b, best);
        if (t < best) best = t;
      }
    }
    return best;
  }

  /**
   * Kamera orbit anti-tembus: kalau garis pandang pemain → kamera terhalang tebing, kamera dinaikkan (pitch
   * terkecil ≥ pitch pemain yang bebas, dicari lalu dipersempit dengan bisection) supaya tetap jauh & melihat
   * dari atas tebing. Kalau sampai CAM_CRANE_MAX pun terhalang (mis. pemain menempel tebing belakang
   * courtyard), kamera juga maju ke depan penghalang.
   * Hasil (belum dihaluskan): this._orbitReq = { pitch, arm }.
   */
  resolveOrbitCollision(pivot, yaw, pitch, r) {
    const ray = this._camRay;
    const clear = (p) => this.camRayHit(pivot, orbitDir(yaw, p, ray), r) >= r;
    let arm = r;
    if (!clear(pitch)) {
      let lo = pitch, hi = -1;
      for (let p = pitch + 0.1; ; p += 0.1) {
        const q = Math.min(p, CAM_CRANE_MAX);
        if (clear(q)) { hi = q; break; }
        lo = q;
        if (q >= CAM_CRANE_MAX) break;
      }
      if (hi < 0) {
        pitch = CAM_CRANE_MAX;
        arm = Math.max(CAM_MIN_ARM, this.camRayHit(pivot, orbitDir(yaw, pitch, ray), r));
      } else {
        for (let i = 0; i < 5; i++) {
          const m = (lo + hi) / 2;
          if (clear(m)) hi = m; else lo = m;
        }
        pitch = hi;
      }
    }
    this._orbitReq.pitch = pitch;
    this._orbitReq.arm = arm;
    return this._orbitReq;
  }

  createVoxelBoulder(colorHex, size = 3) {
    const group = new THREE.Group();
    const mat = new THREE.MeshLambertMaterial({ color: colorHex });
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(size, size * 0.8, size), mat);
    b1.castShadow = true;
    b1.receiveShadow = true;
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(size * 0.7, size * 0.5, size * 0.7), mat);
    b2.position.set(size * 0.2, size * 0.6, -size * 0.1);
    b2.castShadow = true;
    group.add(b1, b2);
    return group;
  }

  createVoxelTree(trunkColor, leafColor) {
    const group = new THREE.Group();
    const trunkMat = new THREE.MeshLambertMaterial({ color: trunkColor });
    const leafMat = new THREE.MeshLambertMaterial({ color: leafColor });

    const trunk = new THREE.Mesh(new THREE.BoxGeometry(1.6, 6, 1.6), trunkMat);
    trunk.position.y = 3;
    trunk.castShadow = true;

    const leaf1 = new THREE.Mesh(new THREE.BoxGeometry(5.5, 3.5, 5.5), leafMat);
    leaf1.position.y = 7;
    leaf1.castShadow = true;

    const leaf2 = new THREE.Mesh(new THREE.BoxGeometry(3.5, 3, 3.5), leafMat);
    leaf2.position.y = 9.5;
    leaf2.castShadow = true;

    group.add(trunk, leaf1, leaf2);
    return group;
  }

  buildCharacter() {
    this.avatar = new THREE.Group();
    this.avatar.position.set(LAYOUT.start[0], 0, LAYOUT.start[1]); // mulai di courtyard, menghadap Zona Throwing
    // (dulu: copy dari playerPos = 0,0,0 yang kini ada di tepi Zona Throwing)

    this.zookeeper = buildPlayerZookeeper(); // Classic; main.js memasang skin tersimpan lewat setSkin()
    this.skinId = 'classic';
    this.avatar.add(this.zookeeper.group);

    this.parts = this.zookeeper.parts || {};
    this.scene.add(this.avatar);

    this.petCompanionsGroup = new THREE.Group();
    this.scene.add(this.petCompanionsGroup);
  }

  /** Ganti skin Zookeeper pemain (model dibangun ulang dari spec skin; rig & animasi sama). */
  setSkin(id) {
    if (this.skinId === id && this.zookeeper) return;
    this.skinId = id;
    const old = this.zookeeper;
    this.zookeeper = buildPlayerZookeeper(0.3, skinSpec(id));
    if (old) {
      this.zookeeper.group.position.copy(old.group.position);
      this.zookeeper.group.rotation.copy(old.group.rotation);
      this.avatar.remove(old.group);
      old.group.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
    }
    this.avatar.add(this.zookeeper.group);
    this.parts = this.zookeeper.parts || {};
  }

  buildInWorldStations() {
    // 1. Zona Throwing (zona 0): di antara courtyard & Lobby, z −5..0, selebar lintasan.
    // Makanan dilempar dari sini dan tidak pernah mendarat di zona ini. Pop Pink (palette core.accent).
    const T = LAYOUT.throwZone;
    const pad = new THREE.Mesh(new THREE.BoxGeometry(T.x1 - T.x0, 0.35, T.z1 - T.z0), new THREE.MeshLambertMaterial({ color: 0xFF3D7F, emissive: 0xFF3D7F, emissiveIntensity: 0.5 }));
    pad.position.set((T.x0 + T.x1) / 2, 0.18, (T.z0 + T.z1) / 2);
    pad.receiveShadow = true;
    this.scene.add(pad);

    // Panah penunjuk di atas pad (dipakai onboarding); Pop Pink, memantul naik-turun
    this.padMarker = new THREE.Group();
    const markMat = new THREE.MeshLambertMaterial({ color: 0xFF3D7F, emissive: 0xFF3D7F, emissiveIntensity: 0.6 });
    const outline = new THREE.MeshLambertMaterial({ color: 0x1B2233 });
    [[2.4, 0], [1.6, -0.8], [0.8, -1.6]].forEach(([w, y]) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.8, w), markMat);
      b.position.y = y;
      this.padMarker.add(b);
    });
    const stem = new THREE.Mesh(new THREE.BoxGeometry(1, 2.4, 1), markMat);
    stem.position.y = 1.6;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 1.2), outline);
    cap.position.y = 2.9;
    this.padMarker.add(stem, cap);
    this.padMarker.position.set(0, 7, LAYOUT.throwZone.spotZ);
    this.padMarker.visible = false;
    this.scene.add(this.padMarker);

    // 2. Area latihan pull-up (-24, 0, -22) — courtyardProps.js
    const gym = buildGym();
    this.gymGroup = gym.group;
    this.gymGroup.position.set(LAYOUT.gym[0], 0, LAYOUT.gym[1]);
    this.gymSweatParticles = gym.sweat;
    this.scene.add(this.gymGroup);

    // 3. Toko (24, 0, -22), menghadap +Z
    const shop = buildShop();
    this.shopGroup = shop.group;
    this.shopGroup.position.set(LAYOUT.shop[0], 0, LAYOUT.shop[1]);
    this.shopCoin = shop.coin;
    this.scene.add(this.shopGroup);

    // 4. Kandang: gerbang di z = -29, memanjang ke belakang; ukuran ikut slot (setPenSize)
    this.plotGroup = new THREE.Group();
    this.plotGroup.position.set(LAYOUT.penX, 0, LAYOUT.penGateZ);
    this.plotAnimals = new THREE.Group();
    this.plotGroup.add(this.plotAnimals);
    this.penAnimals = new Map(); // uid -> { mesh, target, wait, phase, blobR }
    // Hewan kandang tidak memberi bayangan matahari (±6 mesh per hewan di dalam kotak bayangan pad lempar =
    // ratusan draw call tambahan di shadow pass). Gantinya bayangan bulat lembut di kaki: 1 draw call untuk semua.
    this.penBlobs = null;
    this._penFrustum = new THREE.Frustum();
    this._penMat = new THREE.Matrix4();
    this._penSphere = new THREE.Sphere();
    this._blobMat = new THREE.Matrix4();
    this.penFrame = 0;
    this.scene.add(this.plotGroup);
    this.setPenSize(4);
  }

  /** Bayangan bulat (InstancedMesh) untuk n hewan kandang; dibuat ulang kalau kapasitasnya kurang. */
  ensurePenBlobs(n) {
    if (this.penBlobs && this.penBlobs.instanceMatrix.count >= n) return this.penBlobs;
    if (this.penBlobs) { this.plotAnimals.remove(this.penBlobs); this.penBlobs.dispose(); }
    if (!this.blobGeo) {
      // Lingkaran datar jari-jari 1: inti gelap sampai 0,55 lalu memudar ke tepi (alpha per vertex → gradasi tanpa tekstur)
      const SEG = 16, CORE = 0.55, ALPHA = 0.42;
      const pos = [0, 0, 0], col = [1, 1, 1, ALPHA], idx = [];
      for (let i = 0; i < SEG; i++) {
        const a = (i / SEG) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        pos.push(c * CORE, 0, s * CORE, c, 0, s); // vertex 1 + 2i = inti, 2 + 2i = tepi
        col.push(1, 1, 1, ALPHA, 1, 1, 1, 0);
        const ci = 1 + 2 * i, ri = ci + 1, cn = 1 + 2 * ((i + 1) % SEG), rn = cn + 1;
        idx.push(0, cn, ci, ci, cn, rn, ci, rn, ri); // menghadap ke atas (+Y)
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
      geo.setIndex(idx);
      this.blobGeo = geo;
      this.blobMat = new THREE.MeshBasicMaterial({ color: 0x000000, vertexColors: true, transparent: true, depthWrite: false });
    }
    const cap = Math.max(8, Math.ceil(n / 8) * 8);
    this.penBlobs = new THREE.InstancedMesh(this.blobGeo, this.blobMat, cap);
    this.penBlobs.name = 'pen-blob-shadows';
    this.penBlobs.frustumCulled = false; // posisi berubah tiap frame; kandang di-cull utuh di tickPenAnimals
    this.penBlobs.count = 0;
    this.plotAnimals.add(this.penBlobs);
    return this.penBlobs;
  }

  buildFoodProjectile() {
    this.foodGroup = new THREE.Group();
    this.foodMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2, 2, 2),
      new THREE.MeshLambertMaterial({ color: 0xFF7A1A })
    );
    this.foodMesh.castShadow = true;
    this.foodGroup.add(this.foodMesh);
    this.foodBox = this.foodMesh;   // kotak cadangan (Legendary Bait / makanan tanpa model)
    this.foodModels = {};           // model voxel per id makanan, dibuat sekali (foods.json)
    this.foodGroup.position.set(0, -60, 0);
    this.scene.add(this.foodGroup);

    // Jejak partikel voxel di belakang makanan saat terbang
    this.trailGroup = new THREE.Group();
    const trailGeo = new THREE.BoxGeometry(0.75, 0.75, 0.75);
    this.trailMat = new THREE.MeshBasicMaterial({ color: 0xFFD54A });
    this.trailParticles = [];
    for (let i = 0; i < 18; i++) {
      const m = new THREE.Mesh(trailGeo, this.trailMat);
      m.visible = false;
      m.userData = { life: 0 };
      this.trailGroup.add(m);
      this.trailParticles.push(m);
    }
    this.scene.add(this.trailGroup);

    // Eating heart particles
    this.eatHeartsGroup = new THREE.Group();
    const heartMat = new THREE.MeshBasicMaterial({ color: 0xFF3D7F });
    for (let i = 0; i < 4; i++) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), heartMat);
      this.eatHeartsGroup.add(h);
    }
    this.eatHeartsGroup.position.set(0, -50, 0);
    this.scene.add(this.eatHeartsGroup);

    this.lureEmoji = new THREE.Group();
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.6, 0.8), heartMat);
    b1.position.set(0, 0.4, 0);
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), heartMat);
    b2.position.set(0, -1.2, 0);
    this.lureEmoji.add(b1, b2);
    this.lureEmoji.position.set(0, -50, 0);
    this.scene.add(this.lureEmoji);
  }

  setupInputs() {
    // Gerak saja (WASD / panah / Shift). Hotkey menu & aksi stasiun diurus main.js.
    // Pakai e.code supaya tetap jalan di layout keyboard apa pun dan saat Caps Lock aktif.
    const MOVE = { KeyW: 'w', ArrowUp: 'w', KeyS: 's', ArrowDown: 's', KeyA: 'a', ArrowLeft: 'a', KeyD: 'd', ArrowRight: 'd' };
    const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '');
    window.addEventListener('keydown', (e) => {
      if (typing(e)) return;
      if (e.code.startsWith('Arrow')) e.preventDefault();
      if (this.inputBlocked) return;
      if (MOVE[e.code]) this.keys[MOVE[e.code]] = true;
      if (e.key === 'Shift') this.keys.shift = true;
    });
    window.addEventListener('keyup', (e) => {
      if (MOVE[e.code]) this.keys[MOVE[e.code]] = false;
      if (e.key === 'Shift') this.keys.shift = false;
    });
    // Alt-Tab / klik di luar jendela: lepas semua tombol supaya karakter tidak jalan sendiri
    window.addEventListener('blur', () => this.releaseKeys());
  }

  /** Joystick virtual (HP): x = kanan, y = maju; panjang vektor 0..1 menentukan kecepatan. */
  setJoystick(x, y) {
    this.joy.x = x;
    this.joy.y = y;
  }

  /** HP: kunci / lepas pemain di area. cam = { pos, look } untuk bidikan khusus, atau null = kamera orbit biasa. */
  setAreaLock(locked, cam = null) {
    this.areaLocked = locked;
    this.areaCam = locked ? cam : null;
    if (cam) this.areaLook.copy(cam.look);
    this.joy.x = 0; this.joy.y = 0;
    this.releaseKeys();
  }

  /** Pindahkan pemain (dipakai saat keluar area supaya tidak langsung masuk lagi). */
  teleport(x, z, rotY = 0) {
    this.avatar.position.set(x, 0, z);
    this.avatar.rotation.y = rotY;
    this.petCompanionsGroup.children.forEach((p) => p.position.set(x, 0, z));
  }

  /**
   * Bidikan kamera untuk area kandang & toko (dipakai main.js saat masuk area di HP).
   * Jarak dihitung dari FOV & rasio layar supaya seluruh bangunan muat, termasuk di layar potret.
   */
  areaShot(id) {
    const fit = (look, width, depth, elevDeg, azDeg = 0) => {
      const el = THREE.MathUtils.degToRad(elevDeg);
      const vHalf = THREE.MathUtils.degToRad(this.camera.fov / 2);
      const hHalf = Math.atan(Math.tan(vHalf) * this.camera.aspect);
      const dist = Math.max((width / 2) / Math.tan(hHalf), (depth * Math.sin(el) / 2) / Math.tan(vHalf)) + depth * 0.3;
      const az = THREE.MathUtils.degToRad(azDeg); // 0 = dari depan (+Z), negatif = dari kiri (−X, arah halaman)
      const flat = dist * Math.cos(el);
      // id disimpan supaya onResize bisa menghitung ulang bidikan ini (layar HP diputar)
      return { id, pos: new THREE.Vector3(look.x + flat * Math.sin(az), look.y + dist * Math.sin(el), look.z + flat * Math.cos(az)), look };
    };
    if (id === 'plot') {
      const st = this.worldStations.find(s => s.id === 'plot');
      const d = (this.plotGroup.position.z - st.pos.z) * 2;
      const w = this.penWidth || 28;
      return fit(new THREE.Vector3(st.pos.x, 0, st.pos.z), w + 4, d + 4, 58);
    }
    // Arena battle dibidik serong dari arah halaman (seperti toko)
    if (id === 'battle') return fit(new THREE.Vector3(ARENA.x, 2, ARENA.z), ARENA.w + 2, ARENA.d + 2, 40, -32);
    // Mode lempar: di belakang pemain, menghadap lintasan (Lobby & Farm terlihat)
    if (id === 'throw') {
      const z = LAYOUT.throwZone.spotZ;
      // over-the-shoulder: sedikit ke kanan, tinggi & mundur, supaya Zookeeper terlihat di sepertiga bawah layar
      // (panel lempar menutupi ±40% bawah layar, jadi kamera agak jauh & menunduk supaya pemain terlihat di atas panel)
      return { pos: new THREE.Vector3(2.2, 9.5, z - 24), look: new THREE.Vector3(0, 0, z + 8) };
    }
    // Toko dibidik serong dari arah halaman (bukan dari +Z, di sana tertutup tebing pinggir lintasan)
    if (id === 'shop') return fit(new THREE.Vector3(LAYOUT.shop[0], 4, LAYOUT.shop[1]), 16, 12, 38, -38);
    return null;
  }

  /** Onboarding: tampilkan / sembunyikan panah di atas pad lempar. */
  setPadMarker(visible) {
    if (!this.padMarker) return;
    if (visible) this.padMarker.position.set(0, this.padMarker.position.y, LAYOUT.throwZone.spotZ);
    this.padMarker.visible = visible;
  }

  /** Demo Mode: panah yang sama di atas tujuan berikutnya (x, z dunia), atau null untuk menyembunyikan. */
  setGuideMarker(x, z) {
    if (!this.padMarker) return;
    if (x == null) { this.padMarker.visible = false; return; }
    this.padMarker.position.set(x, this.padMarker.position.y, z);
    this.padMarker.visible = true;
  }

  releaseKeys() {
    for (const k in this.keys) this.keys[k] = false;
  }

  /** Dipanggil main.js: true saat modal terbuka (WASD tidak menggerakkan karakter). */
  setInputBlocked(blocked) {
    this.inputBlocked = blocked;
    if (blocked) this.releaseKeys();
  }

  /** Camera lock: kamera mengikuti gerakan mouse tanpa drag (Pointer Lock), karakter menghadap arah kamera. */
  setCameraLock(on) {
    this.cameraLocked = on;
    this.cameraOrbit.isDragging = false;
    const dom = this.renderer.domElement;
    if (on) {
      if (document.pointerLockElement !== dom) {
        try { dom.requestPointerLock()?.catch?.(() => {}); } catch { /* butuh gestur pengguna; klik layar untuk mengunci lagi */ }
      }
    } else if (document.pointerLockElement === dom) {
      document.exitPointerLock();
    }
  }

  /**
   * Tombol lempar baru ditekan dan jawaban server belum datang: lengan langsung terangkat, supaya lemparan terasa
   * seketika walau jaringan lambat. throwFood() melanjutkannya; on = false menurunkannya lagi (lemparan ditolak).
   */
  throwWindUp(on = true) {
    if (this.isThrowing) return;
    this.throwPoseTimer = on ? Math.max(this.throwPoseTimer, 1.5) : 0;
  }

  throwFood(distance, targetZone, foodItem, onFinish, opts = {}) {
    if (this.isThrowing) return;
    this.isThrowing = true;
    this.throwStage = 'flight';
    this.throwProgress = 0;
    this.throwSpeed = 1; // fastForward() menaikkan ini untuk sisa lemparan
    this.maxDistance = distance;
    this.targetZone = targetZone;
    this.foodItem = foodItem;
    this.onFinishCallback = onFinish;
    this.isMaxThrow = !!opts.isMax;
    this.camShakeTimer = this.isMaxThrow ? 0.28 : 0;
    this.trailTimer = 0;
    if (this.trailMat) this.trailMat.color.set(this.isMaxThrow ? '#FFD54A' : (foodItem?.color || '#FF7A1A'));
    this.trailParticles?.forEach(p => { p.visible = false; p.userData.life = 0; });

    // Dua jenis lemparan (lihat updateFlight):
    //  - dekat (≤ LAYOUT.nearThrow): kamera tetap over-the-shoulder, parabola jelas, tanpa efek kecepatan
    //  - jauh: FPV lalu chase cam dengan efek kecepatan; durasi 2–4,5 dtk ikut jarak
    this.throwKind = distance <= LAYOUT.nearThrow ? 'near' : 'far';
    if (this.throwKind === 'near') {
      this.flightDuration = 0.9 + distance / 110;          // 1 m ≈ 0,9 dtk, 85 m ≈ 1,7 dtk
    } else {
      const distFactor = Math.min(1, Math.max(0, (distance - 25) / 1250));
      this.flightDuration = 2.0 + distFactor * 2.5;
    }
    // makanan keluar dari tangan kanan Zookeeper (di atas bahu, sedikit ke depan)
    this.throwStart = new THREE.Vector3(0.7, 3.0, LAYOUT.throwZone.spotZ + 0.6);

    // Tampilkan model voxel makanan ini; kotak berwarna hanya untuk makanan tanpa model
    const model = foodItem?.id && (this.foodModels[foodItem.id] ??= buildFood(foodItem.id));
    this.foodGroup.children.forEach(c => { c.visible = false; });
    if (model) {
      if (model.parent !== this.foodGroup) this.foodGroup.add(model);
      model.visible = true;
      this.foodMesh = model;
    } else {
      this.foodBox.visible = true;
      if (foodItem?.color) this.foodBox.material.color.set(foodItem.color);
      this.foodMesh = this.foodBox;
    }
    this.foodBaseScale = this.foodMesh === this.foodBox ? 1 : 0.5;
    this.foodMesh.scale.setScalar(this.foodBaseScale);

    // Hasil tangkapan sudah ditentukan aturan game (server di mode online, src/gameActions.js): world hanya menganimasikan
    this.caughtAnimal = opts.caught ?? null;

    const targetZ = Math.min(ZONES[ZONES.length - 1].maxDist, this.maxDistance); // 1 unit = 1 m
    this.landingPos.set(0, 0.5, targetZ); // 1 m = 1 unit: jarak 40 m mendarat di z = 40

    this.avatar.position.set(0, 0, LAYOUT.throwZone.spotZ);
    this.avatar.rotation.y = 0;
    this.throwPoseTimer = 0.45; // pose melempar Zookeeper
    // Kamera terbang jauh mulai dari posisi kamera sekarang (kamera mode lempar) lalu bergerak halus ke FPV
    this.flightCam.base.copy(this.camera.position);
    this.flightCam.blend = 0;

    if (this.attractAnimalMesh) {
      this.scene.remove(this.attractAnimalMesh);
      this.attractAnimalMesh = null;
    }
  }

  /**
   * Makanan terbang dari tangan Zookeeper ke titik mendarat (dipanggil tiap frame selama stage 'flight').
   * dt = waktu nyata (kamera), tdt = waktu lemparan (×3 setelah fastForward: Space / tap).
   * Dekat: parabola jelas (puncak ±35% jarak, min 4 m), kamera tetap di belakang pemain dan hanya menoleh ke makanan.
   * Jauh: lengkung tinggi + FPV lalu kamera kejar (offset tetap, tidak tertinggal saat dipercepat), FOV melebar &
   * garis angin (tickSpeedFx). Gimmick Lava & Galaxy melambung lebih tinggi. Jejak partikel & shake MAX dari tim.
   */
  updateFlight(dt, tdt = dt) {
    this.throwProgress += tdt / this.flightDuration;
    const p = Math.min(1, this.throwProgress);
    this.currentDistance = Math.floor(this.maxDistance * p);
    const s = this.throwStart, e = this.landingPos;
    const span = e.z - s.z;
    const arcMul = this.targetZone?.id === 'lava' ? 1.35 : this.targetZone?.id === 'galaxy' ? 1.25 : 1;
    const cam = this.camera.position;

    if (this.throwKind === 'near') {
      const arcH = Math.max(4, span * 0.35 * arcMul);
      const y = s.y + (e.y - s.y) * p + 4 * arcH * p * (1 - p);   // parabola: puncak di tengah
      this.foodGroup.position.set(s.x + (e.x - s.x) * p, y, s.z + span * p);
      this.foodGroup.rotation.x += dt * 10;
      this.foodGroup.rotation.y += dt * 7;
      this.spawnTrail(dt);
      // kamera tetap over-the-shoulder; pandangan sedikit mengikuti makanan
      if (this.areaCam) {
        cam.lerp(this.areaCam.pos, damp(3, dt));
        this.shakeCam(dt);
        const look = this._tmpV.copy(this.areaCam.look).lerp(this.foodGroup.position, 0.45);
        this.areaLook.lerp(look, damp(5, dt));
        this.camera.lookAt(this.areaLook);
      }
      return;
    }

    // Jauh: mulai dari tangan, menyatu ke tengah lintasan dalam 15% pertama
    const currZ = s.z + span * p;
    const arcH = Math.max(6, Math.min(58, span * 0.3 * arcMul));
    const arcY = s.y + (e.y - s.y) * p + Math.sin(p * Math.PI) * arcH;
    const x = s.x * Math.max(0, 1 - p / 0.15);
    this.tickSpeedFx(dt, span / this.flightDuration, this.throwProgress, currZ, arcY);
    this.foodGroup.position.set(x, arcY, currZ);
    this.foodGroup.rotation.x += dt * 8;
    this.foodGroup.rotation.y += dt * 6;
    this.spawnTrail(dt);

    // FPV (dari kepala pemain) → kamera kejar. Perpindahan berdasarkan jarak terbang dan dihaluskan dengan waktu
    // lemparan; kamera kejar menempel ke makanan di sumbu Z dan tidak pernah > FLIGHT_CAM_MAX_BACK di belakangnya.
    const fc = this.flightCam;
    fc.base.lerp(FPV_CAM, damp(12, dt));
    fc.blend += ((currZ - s.z > CHASE_AFTER ? 1 : 0) - fc.blend) * damp(5, tdt);
    const b = fc.blend;
    cam.set(
      fc.base.x * (1 - b),
      fc.base.y + (arcY + CHASE_UP - fc.base.y) * b,
      fc.base.z + (currZ - CHASE_BACK - fc.base.z) * b,
    );
    cam.z = Math.max(cam.z, currZ - FLIGHT_CAM_MAX_BACK);
    this.shakeCam(dt);
    this.camera.lookAt(0, arcY + 2 - 2 * b, currZ + 25 - 10 * b);
  }

  /** Jejak partikel voxel di belakang makanan (emas saat MAX). */
  spawnTrail(dt) {
    this.trailTimer += dt;
    if (this.trailTimer < 0.032 || !this.trailParticles?.length) return;
    this.trailTimer = 0;
    const fp = this.foodGroup.position;
    const q = this.trailParticles[this.trailIdx++ % this.trailParticles.length];
    q.position.set(fp.x + (Math.random() - 0.5) * 0.8, fp.y + (Math.random() - 0.5) * 0.6, fp.z - 0.5);
    q.userData.life = 1;
    q.visible = true;
  }

  /** Getaran kamera singkat di awal lemparan MAX. */
  shakeCam(dt) {
    if (this.camShakeTimer <= 0) return;
    this.camShakeTimer -= dt;
    const k = (this.camShakeTimer / 0.28) * 0.55;
    this.camera.position.x += (Math.random() - 0.5) * k;
    this.camera.position.y += (Math.random() - 0.5) * k;
  }

  /**
   * Kabut & langit per zona (zoneAtmosphere.js, environment-spec v1 §2.4). Saat makanan terbang (dan View Biome)
   * warnanya mengikuti zona tempat kamera berada; di courtyard kembali ke sunnyDay. Jarak kabut berpindah halus
   * antara sunnyDay (150/400) dan jarak terbang (120/380).
   */
  tickAtmosphere(dt) {
    if (!this.atmos) {
      this.atmos = { fog: new THREE.Color(), sky: new THREE.Color(), stars: 0, bloom: 1, near: 150, far: 400 };
    }
    const a = this.atmos;
    const away = this.isThrowing || !!this.biomeView;
    if (away) atmosphereAt(this.camera.position.z, a); else sunnyAtmosphere(a);
    const home = PRESETS.sunnyDay.fog;
    const tNear = away ? FLIGHT_FOG.near : home.near, tFar = away ? FLIGHT_FOG.far : home.far;
    const k = Math.min(1, dt * 3);
    a.near += (tNear - a.near) * k;
    a.far += (tFar - a.far) * k;
    this.lighting.setAtmosphere(a);
  }

  /**
   * Efek kecepatan saat makanan terbang (supaya jarak terasa jauh): FOV melebar sesuai kecepatan
   * dan garis angin melesat ke belakang di sekitar makanan. speed = unit (meter) per detik.
   */
  tickSpeedFx(dt, speed, progress, z, y) {
    if (!this.speedLines) {
      this.baseFov = this.camera.fov;
      this.speedLines = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false });
      const geo = new THREE.BoxGeometry(0.08, 0.08, 4);
      for (let i = 0; i < 36; i++) {
        const m = new THREE.Mesh(geo, mat);
        const a = Math.random() * Math.PI * 2, r = 4 + Math.random() * 9;
        m.userData = { ox: Math.cos(a) * r, oy: Math.sin(a) * r, oz: Math.random() * 60 - 20 };
        this.speedLines.add(m);
      }
      this.speedLines.visible = false;
      this.scene.add(this.speedLines);
    }
    const flying = speed > 0 && progress < 1;
    // kuat di tengah lintasan, mereda saat lepas & mendarat; makin cepat makin kuat
    const k = flying ? Math.sin(Math.min(1, progress) * Math.PI) * Math.min(1, speed / 300) : 0;
    const fov = this.baseFov + k * 16;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
    this.speedLines.visible = k > 0.08;
    if (!this.speedLines.visible) return;
    this.speedLines.position.set(0, y, z);
    this.speedLines.children.forEach(m => {
      const u = m.userData;
      u.oz -= dt * (30 + speed * 0.9);
      if (u.oz < -30) u.oz += 60;
      m.position.set(u.ox, u.oy, u.oz);
      m.scale.z = 0.5 + k * 2;
    });
  }

  /** Percepat sisa lemparan (terbang, hewan datang, makan) 3×. Dipanggil saat pemain tap / Space selama lemparan. */
  fastForward() {
    if (this.isThrowing) this.throwSpeed = 3;
  }

  /** Bangun ulang kandang saat jumlah slot berubah (Expand Pen); hewan tetap di tempat, dijepit ke batas baru. */
  setPenSize(slots) {
    if (this.penSlots === slots) return;
    this.penSlots = slots;
    if (this.penStatic) {
      // Lepas geometri kandang lama dari GPU (bahan ChunkBatcher dipakai bersama, jadi tidak di-dispose)
      this.plotGroup.remove(this.penStatic);
      disposeChunks(this.penStatic);
    }
    const pen = buildPen(slots);
    this.penStatic = pen.group;
    this.penBounds = pen.bounds;
    this.penWidth = pen.w;
    this.penDepth = pen.d;
    this.penShelter = pen.shelter;
    this.plotGroup.add(this.penStatic);
    // Titik & jangkauan prompt "MANAGE PEN" mengikuti ukuran kandang
    const st = this.worldStations.find(s => s.id === 'plot');
    st.pos.set(this.plotGroup.position.x, 0, this.plotGroup.position.z - pen.d / 2);
    st.radius = Math.max(pen.w, pen.d) / 2 + 2;
    for (const a of this.penAnimals.values()) {
      this.clampToPen(a.mesh.position);
      a.target = this.randomPenPoint();
    }
  }

  randomPenPoint() {
    const b = this.penBounds;
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(b.minX + Math.random() * (b.maxX - b.minX), 0.3, b.minZ + Math.random() * (b.maxZ - b.minZ));
      if (Math.hypot(p.x - this.penShelter.x, p.z - this.penShelter.z) > this.penShelter.r) return p;
    }
    return new THREE.Vector3(0, 0.3, (b.minZ + b.maxZ) / 2);
  }

  clampToPen(v) {
    const b = this.penBounds;
    v.x = Math.max(b.minX, Math.min(b.maxX, v.x));
    v.z = Math.max(b.minZ, Math.min(b.maxZ, v.z));
  }

  /** Hewan di kandang: hanya yang baru ditambah / yang hilang dihapus, supaya jalan-jalannya tidak ter-reset. */
  updatePlotAnimals(inventory) {
    const keep = new Set(inventory.map(it => it.uid));
    for (const [uid, a] of this.penAnimals) {
      if (!keep.has(uid)) { this.plotAnimals.remove(a.mesh); this.penAnimals.delete(uid); }
    }
    inventory.forEach((item) => {
      if (this.penAnimals.has(item.uid)) return;
      const mesh = buildVoxelAnimal(item.id, item.rarity, item.mutation);
      mesh.scale.set(0.5, 0.5, 0.5);
      mesh.position.copy(this.randomPenPoint());
      mesh.rotation.y = Math.random() * Math.PI * 2;
      mesh.traverse((o) => { if (o.isMesh) o.castShadow = false; });
      this.plotAnimals.add(mesh);
      // jari-jari bayangan bulat = jejak hewan di tanah (satuan spec × skala kandang)
      const blobR = Math.max(0.6, specFootprint(ANIMAL_SPECS[item.id] || ANIMAL_SPECS.rabbit) * 0.5 * 0.85);
      this.penAnimals.set(item.uid, { mesh, target: this.randomPenPoint(), wait: Math.random() * 3, phase: Math.random() * 10, blobR });
    });
    this.ensurePenBlobs(this.penAnimals.size);
  }

  /**
   * Kandang terlihat kamera? Bola pembungkus kandang diuji terhadap frustum kamera (posisi kamera frame ini).
   * @returns {number} jarak kamera ke tengah kandang, atau -1 kalau kandang di luar layar / di luar far clip.
   */
  penViewDistance() {
    const cam = this.camera;
    cam.updateMatrixWorld();
    const s = this._penSphere;
    const b = this.penBounds;
    s.center.set((b.minX + b.maxX) / 2, 1.5, (b.minZ + b.maxZ) / 2).add(this.plotGroup.position);
    s.radius = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 4; // + badan hewan yang menonjol dari batas jalan
    const d = cam.position.distanceTo(s.center);
    if (d - s.radius > cam.far) return -1;
    this._penFrustum.setFromProjectionMatrix(this._penMat.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    return this._penFrustum.intersectsSphere(s) ? d : -1;
  }

  /**
   * Hewan kandang berjalan ke titik acak, berhenti sebentar, lalu lanjut. Dipanggil SETELAH kamera frame ini dipasang:
   * - kandang di luar layar → hewan tidak digerakkan, tidak dianimasikan, dan matriksnya tidak dihitung ulang;
   * - kandang jauh (> PEN_NEAR) → kaki/ekor dianimasikan tiap PEN_FAR_EVERY frame (bergiliran), jalan tetap halus.
   */
  tickPenAnimals(dt, secTime) {
    const pa = this.plotAnimals;
    const dist = this.penAnimals.size ? this.penViewDistance() : -1;
    if (dist < 0) {
      if (pa.visible) { pa.visible = false; pa.matrixWorldAutoUpdate = false; }
      return;
    }
    if (!pa.visible) {
      pa.visible = true;
      pa.matrixWorldAutoUpdate = true;
      dt = 0; // waktu selama tersembunyi tidak dikejar (hewan lanjut dari posisinya)
    }
    const every = dist > PEN_NEAR ? PEN_FAR_EVERY : 1;
    const frame = this.penFrame++;
    const blobs = this.penBlobs;
    const bm = this._blobMat;
    // bayangan bulat sedikit digeser menjauhi matahari (arah bayangan asli), sebanding ukuran hewan
    const sp = this.lighting.sun.position, tp = this.lighting.sun.target.position;
    const sy = Math.max(0.3, sp.y - tp.y);
    const shx = ((tp.x - sp.x) / sy) * 0.3, shz = ((tp.z - sp.z) / sy) * 0.3;
    let i = 0;
    for (const a of this.penAnimals.values()) {
      const m = a.mesh;
      const inst = m.userData.animalInstance;
      const animNow = inst && (every === 1 || (frame + i) % every === 0);
      if (a.wait > 0) {
        a.wait -= dt;
        if (animNow) animateAnimal(inst, secTime + a.phase, IDLE);
      } else {
        const dx = a.target.x - m.position.x;
        const dz = a.target.z - m.position.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.3) {
          a.wait = 1.2 + Math.random() * 3.5;
          a.target = this.randomPenPoint();
        } else {
          const step = Math.min(d, 2.4 * dt);
          m.position.x += (dx / d) * step;
          m.position.z += (dz / d) * step;
          // belok halus ke arah jalan
          const want = Math.atan2(dx, dz);
          let diff = want - m.rotation.y;
          diff = Math.atan2(Math.sin(diff), Math.cos(diff));
          m.rotation.y += diff * Math.min(1, dt * 6);
          if (animNow) animateAnimal(inst, (secTime + a.phase) * 1.6, WALK);
        }
      }
      if (blobs && i < blobs.instanceMatrix.count) {
        // y 0.395 = di atas petak rumput (0.37) supaya tidak berkedip (z-fighting)
        bm.makeScale(a.blobR, 1, a.blobR).setPosition(m.position.x + shx * a.blobR, 0.395, m.position.z + shz * a.blobR);
        blobs.setMatrixAt(i, bm);
      }
      i++;
    }
    if (blobs) {
      blobs.count = Math.min(i, blobs.instanceMatrix.count);
      blobs.instanceMatrix.needsUpdate = true;
    }
  }

  updateEquippedPets(inventory, equippedUids) {
    // Simpan posisi lama supaya pet tidak "teleport" setiap UI di-refresh
    const prevPos = this.petCompanionsGroup.children.map(p => p.position.clone());
    while (this.petCompanionsGroup.children.length > 0) {
      this.petCompanionsGroup.remove(this.petCompanionsGroup.children[0]);
    }

    equippedUids.forEach((uid) => {
      const pet = inventory.find(p => p.uid === uid);
      if (pet) {
        const mesh = buildVoxelAnimal(pet.id, pet.rarity, pet.mutation);
        mesh.scale.set(0.35, 0.35, 0.35);
        // jari-jari jejak di dunia: dipakai supaya hewan besar tidak menempel ke pemain / pet lain
        mesh.userData.footR = specFootprint(ANIMAL_SPECS[pet.id] || ANIMAL_SPECS.rabbit) * 0.35;
        const prev = prevPos[this.petCompanionsGroup.children.length];
        mesh.position.copy(prev || this.avatar.position);
        this.petCompanionsGroup.add(mesh);
      }
    });
  }

  setTrainingMode(active) {
    this.isTraining = active;
    this.trainTime = 0;
    if (active) {
      // Berdiri di bawah palang, menghadap +Z (arah kamera sinematik mulai)
      this.avatar.position.set(LAYOUT.gym[0], PULLUP.hangY, LAYOUT.gym[1]);
      this.avatar.rotation.y = 0;
      this.releaseKeys();
    } else {
      this.avatar.position.y = 0;
      this.avatar.position.z = LAYOUT.gym[1] + 2.5; // turun & mundur sedikit dari palang
      if (this.parts.armR) { this.parts.armR.rotation.set(0, 0, 0); this.parts.armL.rotation.set(0, 0, 0); }
      if (this.parts.legR) { this.parts.legR.rotation.set(0, 0, 0); this.parts.legL.rotation.set(0, 0, 0); }
    }
    if (this.gymSweatParticles) this.gymSweatParticles.visible = active;
  }

  // ---------- Battle 3D (src/battleStage.js) ----------
  /** Mulai panggung battle: pemain pindah ke sisi arena, kamera membidik arena, WASD dikunci. */
  startBattle(mine, theirs) {
    if (!this.inBattle) {
      const p = this.avatar.position;
      this._battleReturn = { x: p.x, z: p.z, rotY: this.avatar.rotation.y };
    }
    this.inBattle = true;
    this.releaseKeys();
    const spot = this.battleStage.trainerSpot();
    this.teleport(spot.x, spot.z, spot.rotY);
    this._battleCam = this.battleStage.cameraShot(this.camera.aspect);
    this._battleCamCut = true; // frame pertama: potong langsung ke arena
    this.battleStage.start(mine, theirs);
  }

  stopBattle() {
    if (!this.inBattle) return;
    this.inBattle = false;
    this.battleStage.stop();
    this.setBattleShot(null);
    BATTLE_CAM_CULL.uBattleFocus.value.w = 0;
    this.battleTimeScale = 1;
    this._battleShake = 0;
    this.keeperAct(null);
    const r = this._battleReturn;
    if (r) this.teleport(r.x, r.z, r.rotY);
    this._battleReturn = null;
  }

  /**
   * Bidikan sinematik battle: shot = { pos, look } (dunia) atau null untuk kembali ke bidikan standar.
   * cut = langsung pindah tanpa meluncur; speed = kecepatan meluncur (lebih besar = lebih cepat).
   */
  setBattleShot(shot, { cut = false, speed = 4 } = {}) {
    this._battleShot = shot;
    this._battleShotSpeed = speed;
    if (cut) this._battleCamCut = true;
  }

  /** Getar kamera battle (meter); meluruh sendiri. */
  battleShake(amount) { this._battleShake = Math.max(this._battleShake, amount); }

  /**
   * Akting zookeeper pemain selama battle: 'point' (menunjuk lawan), 'fist' (kepal tangan ke atas), 'wave' (lambai),
   * 'cheer' (lompat + kedua tangan ke atas, berulang), 'slump' (menunduk, berulang), 'facepalm' (pegang kepala), null = diam.
   */
  keeperAct(kind) {
    const p = this.parts;
    if (p.armR) { p.armR.rotation.set(0, 0, 0); p.armL.rotation.set(0, 0, 0); }
    if (p.head) p.head.rotation.set(0, 0, 0);
    if (this.zookeeper) this.zookeeper.group.position.y = this._keeperY ?? this.zookeeper.group.position.y;
    this._keeperAct = kind ? { kind, t: 0 } : null;
  }

  _animateKeeperAct(dt) {
    const a = this._keeperAct;
    const p = this.parts;
    if (!a || !p.armR || !this.zookeeper) return;
    a.t += dt;
    const g = this.zookeeper.group;
    if (this._keeperY === undefined) this._keeperY = g.position.y;
    const ease = Math.min(1, a.t / 0.15);
    const end = { point: 0.9, fist: 1.0, wave: 1.1, facepalm: 1.5 }[a.kind];
    if (end && a.t > end) { this.keeperAct(null); return; }
    if (a.kind === 'point') p.armR.rotation.set(-1.55 * ease, 0, -0.15);
    else if (a.kind === 'fist') p.armR.rotation.set(-2.9 * ease + Math.sin(a.t * 16) * 0.15, 0, -0.1);
    else if (a.kind === 'wave') p.armR.rotation.set(-2.6 * ease, 0, -0.35 + Math.sin(a.t * 16) * 0.45);
    else if (a.kind === 'facepalm') { p.armL.rotation.set(-2.3 * ease, 0, 0.55); p.armR.rotation.set(-2.3 * ease, 0, -0.55); if (p.head) p.head.rotation.x = 0.3 * ease; }
    else if (a.kind === 'cheer') {
      p.armR.rotation.set(-2.9 + Math.sin(a.t * 14) * 0.25, 0, -0.35);
      p.armL.rotation.set(-2.9 - Math.sin(a.t * 14) * 0.25, 0, 0.35);
      g.position.y = this._keeperY + Math.abs(Math.sin(a.t * 7)) * 0.6;
    } else if (a.kind === 'slump') {
      p.armR.rotation.set(0.15, 0, -0.05); p.armL.rotation.set(0.15, 0, 0.05);
      if (p.head) p.head.rotation.x = 0.45 * ease;
    }
  }

  /** Posisi layar (px) titik dunia ini. null kalau di belakang kamera. */
  battleScreenPoint(v) {
    const q = this._tmpV.copy(v).project(this.camera);
    if (q.z > 1) return null;
    return { x: (q.x * 0.5 + 0.5) * this.width, y: (-q.y * 0.5 + 0.5) * this.height };
  }

  /** Posisi layar (px) di atas kepala petarung sisi ini, untuk angka damage. null kalau di belakang kamera. */
  battleScreenPos(side, { rest = false } = {}) {
    let cam = this.camera;
    if (rest && this._battleCam) {
      // Posisi di bidikan lebar standar (tempat kamera kembali setelah tiap giliran), bukan di kamera saat ini: kamera
      // bisa sedang close-up jurus, atau masih meluncur setelah layar diputar. Dipakai untuk balon chat, yang diam
      // di tempatnya 3,6 dtk dan tidak boleh jatuh di luar layar.
      cam = this._restCam ??= this.camera.clone();
      cam.copy(this.camera);
      cam.position.copy(this._battleCam.pos);
      cam.lookAt(this._battleCam.look);
      cam.updateMatrixWorld(true);
    }
    const v = this.battleStage.anchor(side, this._tmpV).project(cam);
    if (v.z > 1) return null;
    return { x: (v.x * 0.5 + 0.5) * this.width, y: (-v.y * 0.5 + 0.5) * this.height };
  }

  /** View Biome dari Index: kamera terbang pelan menyusuri zona (tanpa memindahkan pemain). */
  startBiomeView(zone) {
    // Dolly & titik fokus tetap di dalam zona (dihitung dari pad, ORIGIN_Z). Dulu rentang dolly dibulatkan ke
    // minimal 40 m dan fokus 38 m di depan kamera, sehingga View Biome Farm (60 m) kebanyakan menyorot Jungle.
    const i = Math.max(0, ZONES.findIndex((z) => z.id === zone.id));
    const { start, end } = zoneSpanZ(i);
    const len = end - start;
    const ahead = Math.min(38, len * 0.35);                 // jarak fokus di depan kamera
    const z0 = start + Math.min(8, len * 0.05);
    // ujung dolly: fokus masih di dalam zona dan sebagian besar layar (±60% panjang zona di depan) tetap zona ini
    const z1 = Math.max(z0, Math.min(z0 + 320, end - Math.max(ahead + 2, len * 0.6)));
    this.biomeView = { z0, z1, ahead, t: 0, focus: new THREE.Vector3() };
    this.releaseKeys();
  }

  stopBiomeView() {
    this.biomeView = null;
  }

  update(dt, secTime) {
    const time = performance.now() * 0.005;

    this.cameraOrbit.distance += (this.cameraOrbit.targetDistance - this.cameraOrbit.distance) * damp(8, dt);

    if (this.lighting && this.lighting.update) {
      const focusTarget = this.isThrowing ? this.foodGroup.position : this.avatar.position;
      this.lighting.update(focusTarget);
    }
    this.tickAtmosphere(dt);

    // Wind dynamics
    this.windChangeTimer += dt;
    if (this.windChangeTimer >= 5.0) {
      this.windChangeTimer = 0;
      this.windSpeed = Math.floor(Math.random() * 12); // hanya kecepatan jarum meter; angin lemparan diundi aturan game (gameRules.rollWind)
      this.windDirection = Math.random() > 0.45 ? 1 : -1;
    }

    // Stamina (Gimmick Farm: regen +20%, Gimmick Frost: drain 2×). Zona pemain dihitung dari pad (ORIGIN_Z),
    // sama dengan tanah zona yang terlihat. Courtyard (z < 0) = Lobby.
    const zoneId = ZONES[zoneIndexAtZ(this.avatar.position.z)].id;
    const inFarm = zoneId === 'farm';
    const inFrost = zoneId === 'frost';
    const joyLen = Math.hypot(this.joy.x, this.joy.y);
    const isMoving = !this.areaLocked && (this.keys.w || this.keys.s || this.keys.a || this.keys.d || joyLen > 0.15);
    // Histeresis: habis (≤ 5) → sprint terkunci sampai stamina pulih ke 30
    if (this.stamina <= 5) this.exhausted = true;
    else if (this.exhausted && this.stamina >= 30) this.exhausted = false;
    const isSprinting = this.keys.shift && isMoving && !this.exhausted;
    if (isSprinting) this.stamina = Math.max(0, this.stamina - dt * (inFrost ? 50 : 25));
    else this.stamina = Math.min(this.maxStamina, this.stamina + dt * (inFarm ? 18 : 15));

    const speed = isSprinting ? this.moveSpeed * 1.8 : this.moveSpeed;

    // Arah gerak relatif ke layar. Kamera ada di (sin yaw, -cos yaw) dari pemain, jadi:
    //   maju  (W) = (-sin yaw, +cos yaw)   → menjauhi kamera
    //   kanan (D) = (-cos yaw, -sin yaw)   → kanan layar (di yaw 0 itu −X, bukan +X)
    // Versi sebelumnya memakai (+cos, +sin) untuk kanan, sehingga A/D terbalik.
    // Stadion arena (battleArena.js): dibangun bertahap saat pemain mendekat, sorak penonton selama battle
    this.battleStage.arena.update(dt, secTime, this.avatar.position);
    if (this.inBattle) {
      // Battle: pemain berdiri diam di sisi arena; petarung dianimasikan panggungnya
      if (this.zookeeper) animateAnimal(this.zookeeper.instance, secTime, IDLE);
      this._animateKeeperAct(dt);
      this.battleStage.update(dt * this.battleTimeScale, secTime);
    } else if (!this.isTraining && !this.isThrowing && !this.biomeView) {
      let inputX = (this.keys.d ? 1 : 0) - (this.keys.a ? 1 : 0);
      let inputZ = (this.keys.w ? 1 : 0) - (this.keys.s ? 1 : 0);
      let analog = 1;
      // Joystick HP: arah analog, dorong sedikit = jalan pelan, dorong penuh = kecepatan normal
      if (!inputX && !inputZ && joyLen > 0.15) { inputX = this.joy.x; inputZ = this.joy.y; analog = Math.min(1, joyLen); }
      if (this.areaLocked) { inputX = 0; inputZ = 0; }
      const cosYaw = Math.cos(this.cameraOrbit.yaw);
      const sinYaw = Math.sin(this.cameraOrbit.yaw);
      // Camera lock: karakter selalu menghadap arah kamera (A/D jadi langkah samping)
      if (this.cameraLocked) this.avatar.rotation.y = Math.atan2(-sinYaw, cosYaw);

      if (inputX !== 0 || inputZ !== 0) {
        const len = Math.hypot(inputX, inputZ);
        inputX /= len;
        inputZ /= len;

        const worldDx = -inputX * cosYaw - inputZ * sinYaw;
        const worldDz = -inputX * sinYaw + inputZ * cosYaw;

        this.avatar.position.x += worldDx * speed * analog * dt;
        this.avatar.position.z += worldDz * speed * analog * dt;
        if (!this.cameraLocked) this.avatar.rotation.y = Math.atan2(worldDx, worldDz);

        if (this.zookeeper) {
          animateAnimal(this.zookeeper.instance, secTime * 2.5, WALK);
        }
      } else {
        if (this.zookeeper) {
          animateAnimal(this.zookeeper.instance, secTime, IDLE);
        }
      }

      this.clampToWalkArea(this.avatar.position);
    }

    // Pose melempar Zookeeper: lengan kanan diayun ke atas sebentar
    if (this.throwPoseTimer > 0 && this.parts.armR) {
      this.throwPoseTimer -= dt;
      this.parts.armR.rotation.x = -2.5;
    }

    // Latihan pull-up: 1 repetisi = 2,6 dtk (naik 1 dtk, tahan, turun 1 dtk, tahan di bawah)
    if (this.isTraining) {
      this.trainTime += dt;
      const p = (this.trainTime % 2.6) / 2.6;
      const ease = (x) => x * x * (3 - 2 * x);
      const lift = p < 0.38 ? ease(p / 0.38) : p < 0.5 ? 1 : p < 0.88 ? 1 - ease((p - 0.5) / 0.38) : 0;
      this.avatar.position.set(LAYOUT.gym[0], PULLUP.hangY + (PULLUP.topY - PULLUP.hangY) * lift, LAYOUT.gym[1] - 0.12 * (1 - lift));
      this.avatar.rotation.y = 0;
      // Lengan: lurus ke atas saat menggantung, ditekuk ke depan saat naik (tangan tetap di palang)
      const arm = (0.3 + lift * 0.85) - Math.PI;
      if (this.parts.armR && this.parts.armL) {
        this.parts.armR.rotation.set(arm, 0, -0.12);
        this.parts.armL.rotation.set(arm, 0, 0.12);
      }
      // Kaki sedikit ditekuk & berayun pelan
      if (this.parts.legR && this.parts.legL) {
        this.parts.legR.rotation.x = 0.25 + lift * 0.35;
        this.parts.legL.rotation.x = 0.25 + lift * 0.35 + Math.sin(this.trainTime * 2) * 0.05;
      }
      // Tetes keringat jatuh dari kepala
      if (this.gymSweatParticles) {
        const headY = this.avatar.position.y + 2.9;
        this.gymSweatParticles.children.forEach((drop) => {
          drop.userData.phase += dt * 0.7;
          if (drop.userData.phase > 1) { drop.userData.phase = 0; drop.userData.x = (Math.random() - 0.5) * 1.4; drop.userData.z = (Math.random() - 0.5) * 0.8; }
          const ph = drop.userData.phase;
          drop.position.set(drop.userData.x || 0, headY - ph * 3, (drop.userData.z || 0) - 0.1);
          drop.visible = ph < 0.9;
        });
      }
    } else if (!this.isThrowing) {
      this.avatar.position.y = 0;
    }

    // Pet Companions: berjalan di tanah di belakang pemain (kaki bergerak hanya saat pemain bergerak)
    if (this.petCompanionsGroup.children.length > 0) {
      const petWalking = isMoving && !this.isTraining && !this.isThrowing;
      // Posisi di belakang pemain, dihitung dari ukuran tiap pet: jarak ke pemain = badan pemain + jejak pet,
      // dan jarak samping antar pet = jejak keduanya + celah, jadi hewan besar tidak saling menempel.
      const pets = this.petCompanionsGroup.children;
      const yaw = this.avatar.rotation.y;
      const fx = Math.sin(yaw), fz = Math.cos(yaw);   // arah depan pemain
      const rx = Math.cos(yaw), rz = -Math.sin(yaw);  // arah kanan pemain
      const PLAYER_R = 1.0, GAP = 0.5;
      pets.forEach((pet, i) => {
        const r = pet.userData.footR || 1;
        const back = PLAYER_R + r + GAP;
        const side = pets.length === 1 ? -(r * 0.6 + GAP) : (i === 0 ? -1 : 1) * (r + GAP * 0.6);
        const tx = this.avatar.position.x - fx * back + rx * side;
        const tz = this.avatar.position.z - fz * back + rz * side;
        pet.position.lerp(this._tmpV.set(tx, 0, tz), dt * 6);
        this.blockShop(pet.position, Math.max(0.95, r));
        this.blockPenFences(pet.position);
        pet.rotation.y = yaw;

        if (pet.userData && pet.userData.animalInstance) {
          animateAnimal(pet.userData.animalInstance, secTime + i, petWalking ? WALK : IDLE);
        }
      });
    }

    if (this.shopCoin) {
      this.shopCoin.rotation.y = secTime * 1.8;
      this.shopCoin.position.y = 12 + Math.sin(secTime * 2) * 0.25;
    }

    // THROWING LOGIC
    if (this.isThrowing) {
      const tdt = dt * (this.throwSpeed || 1); // waktu lemparan (lebih cepat setelah fastForward)
      if (this.throwStage === 'flight') {
        this.updateFlight(dt, tdt);

        // When food lands on ground -> Stage Attract
        if (this.throwProgress >= 1) {
          this.tickSpeedFx(dt, 0, 1, 0, 0); // matikan efek kecepatan
          this.foodGroup.position.copy(this.landingPos);
          this.foodGroup.rotation.set(0, Math.random() * Math.PI * 2, 0); // mendarat tegak, bukan miring sisa putaran
          this.attractTimer = 0;
          if (!this.caughtAnimal) {
            // Zona salah: tidak ada hewan yang datang. Makanan tergeletak sebentar lalu selesai.
            this.throwStage = 'failed';
          } else {
          this.throwStage = 'attract';

          const sideX = (Math.random() > 0.5 ? 1 : -1) * (11 + Math.random() * 4); // lintasan 36 m: datang dari x ±11..15 (spec §2.2)
          this.animalSpawnPos.set(
            sideX,
            1.5,
            this.landingPos.z + (Math.random() * 6 - 3)
          );

          this.attractAnimalMesh = buildVoxelAnimal(
            this.caughtAnimal.id,
            this.caughtAnimal.rarity,
            this.caughtAnimal.mutation
          );
          this.attractAnimalMesh.position.copy(this.animalSpawnPos);
          this.attractAnimalMesh.scale.set(0.65, 0.65, 0.65);
          this.scene.add(this.attractAnimalMesh);

          // Berhenti di depan makanan (bukan di atasnya): mundur sejauh moncong dari pusat badan
          const spec = ANIMAL_SPECS[this.caughtAnimal.id] || ANIMAL_SPECS.rabbit;
          this.eatGeo = eatingGeometry(spec);
          const reach = this.eatGeo.reach * this.attractAnimalMesh.scale.x;
          const toFood = new THREE.Vector3(this.landingPos.x - this.animalSpawnPos.x, 0, this.landingPos.z - this.animalSpawnPos.z).normalize();
          this.eatPos.set(this.landingPos.x - toFood.x * reach, 0.3, this.landingPos.z - toFood.z * reach);

          this.lureEmoji.position.set(this.landingPos.x, this.landingPos.y + 4.5, this.landingPos.z);
          }
        }
      } else if (this.throwStage === 'failed') {
        // LEMPARAN GAGAL: kamera melihat makanan yang tak tersentuh, lalu kembali
        this.attractTimer += tdt;
        const camFail = this._camTarget.set(this.landingPos.x + 6, this.landingPos.y + 5, this.landingPos.z - 8);
        this.camera.position.lerp(camFail, damp(5, dt));
        this.camera.lookAt(this.landingPos.x, this.landingPos.y + 0.5, this.landingPos.z);
        if (this.attractTimer >= 1.6) {
          this.throwStage = 'idle';
          this.isThrowing = false;
          this.foodGroup.position.set(0, -60, 0);
          if (this.onFinishCallback) this.onFinishCallback(null, this.maxDistance);
        }
      } else if (this.throwStage === 'attract') {
        // ANIMAL APPROACH GIMMICK
        this.attractTimer += tdt;
        const progress = Math.min(1, this.attractTimer / this.attractDuration);

        if (this.attractAnimalMesh) {
          this.attractAnimalMesh.position.lerpVectors(this.animalSpawnPos, this.eatPos, progress);
          const dir = this._tmpV.subVectors(this.landingPos, this.animalSpawnPos);
          this.attractAnimalMesh.rotation.y = Math.atan2(dir.x, dir.z);

          if (this.attractAnimalMesh.userData?.animalInstance) {
            animateAnimal(this.attractAnimalMesh.userData.animalInstance, secTime * 3, WALK);
          }
          // lompatan kecil saat berlari, mereda menjelang sampai supaya mendarat pelan di depan makanan
          const hop = Math.abs(Math.sin(this.attractTimer * 8)) * 0.6 * (1 - progress * progress);
          this.attractAnimalMesh.position.y = 0.3 + hop;
        }

        this.lureEmoji.position.y = this.landingPos.y + 4.5 + Math.sin(time * 6) * 0.4;
        this.lureEmoji.rotation.y += dt * 4;

        const camFocusPos = this._camTarget.set(
          this.landingPos.x + 8,
          this.landingPos.y + 6,
          this.landingPos.z - 10
        );
        this.camera.position.lerp(camFocusPos, damp(6, dt));
        this.camera.lookAt(this.landingPos.x, this.landingPos.y + 1.5, this.landingPos.z);

        // When animal arrives at food -> Transition to EXTENDED EATING GIMMICK
        if (progress >= 1) {
          this.throwStage = 'eating';
          this.eatingTimer = 0;
          this.lureEmoji.position.set(0, -50, 0); // Hide lure alert
        }
      } else if (this.throwStage === 'eating') {
        // EXTENDED EATING ANIMATION GIMMICK
        this.eatingTimer += tdt;
        const eatProgress = Math.min(1, this.eatingTimer / this.eatingDuration);

        // Hewan diam di depan makanan: kepala menunduk & mengunyah, kaki tidak bergerak (voxelAnimals.poseEating)
        if (this.attractAnimalMesh) {
          this.attractAnimalMesh.position.copy(this.eatPos);
          const inst = this.attractAnimalMesh.userData?.animalInstance;
          if (inst && this.eatGeo) poseEating(inst, this.eatingTimer, this.eatGeo);
        }

        // Food shrinks as it gets eaten
        if (this.foodMesh) {
          const remainingScale = Math.max(0.1, 1 - eatProgress);
          this.foodMesh.scale.setScalar(remainingScale * (this.foodBaseScale || 1));
        }

        // Joyful heart particles bursting around animal
        this.eatHeartsGroup.position.set(this.landingPos.x, this.landingPos.y + 2.5, this.landingPos.z);
        this.eatHeartsGroup.children.forEach((h, i) => {
          const a = this.eatingTimer * 4 + i * (Math.PI / 2);
          h.position.set(Math.cos(a) * 2.2, Math.sin(this.eatingTimer * 6 + i) * 1.2 + 1, Math.sin(a) * 2.2);
          h.rotation.y += dt * 5;
        });

        // Close-up eating camera
        const camEatPos = this._camTarget.set(
          this.landingPos.x + 6,
          this.landingPos.y + 4.5,
          this.landingPos.z - 7
        );
        this.camera.position.lerp(camEatPos, damp(6, dt));
        this.camera.lookAt(this.landingPos.x, this.landingPos.y + 1.2, this.landingPos.z);

        if (eatProgress >= 1) {
          this.throwStage = 'idle';
          this.isThrowing = false;
          this.foodGroup.position.set(0, -60, 0);
          this.foodMesh.scale.setScalar(this.foodBaseScale || 1);
          this.eatHeartsGroup.position.set(0, -50, 0);

          if (this.attractAnimalMesh) {
            this.scene.remove(this.attractAnimalMesh);
            this.attractAnimalMesh = null;
          }

          if (this.onFinishCallback) {
            this.onFinishCallback(this.caughtAnimal, this.maxDistance);
          }
        }
      }
    } else if (this.biomeView) {
      // View Biome: dolly pelan maju-mundur di dalam zona (tanpa potongan), sedikit bergoyang ke kiri-kanan.
      // Laju puncak ±9 m/dtk; zona pendek (Farm) lebih pelan supaya tidak bolak-balik terlalu cepat.
      const bv = this.biomeView;
      bv.t += dt;
      const span = bv.z1 - bv.z0;
      const w = Math.min(0.5, 18 / Math.max(1, span));
      const z = bv.z0 + span * (1 - Math.cos(bv.t * w)) / 2;
      const camPos = this._camTarget.set(Math.sin(bv.t * 0.25) * 7, 15 + Math.sin(bv.t * 0.18) * 4, z);
      if (!bv.started) { this.camera.position.copy(camPos); bv.started = true; } // potong langsung di frame pertama
      else this.camera.position.lerp(camPos, damp(4, dt));
      bv.focus.set(Math.sin(bv.t * 0.25 + 1) * 4, 3, z + bv.ahead);
      this.camera.lookAt(bv.focus);
      this.lighting?.update(bv.focus);
    } else if (this.inBattle) {
      // Battle: bidikan standar ke arena (dihitung ulang kalau rasio layar berubah), atau bidikan sinematik dari main.js
      const shot = this._battleShot || this._battleCam;
      const k = this._battleShot ? damp(this._battleShotSpeed, dt) : damp(4, dt);
      if (this._battleCamCut) { this._battleBase.copy(shot.pos); this._battleLook.copy(shot.look); this._battleCamCut = false; }
      else { this._battleBase.lerp(shot.pos, k); this._battleLook.lerp(shot.look, k); }
      this.camera.position.copy(this._battleBase);
      if (this._battleShake > 0.005) {
        const a = this._battleShake;
        this.camera.position.x += (Math.random() - 0.5) * a;
        this.camera.position.y += (Math.random() - 0.5) * a;
        this._battleShake *= Math.exp(-9 * dt);
      }
      this.camera.lookAt(this._battleLook);
      BATTLE_CAM_CULL.uBattleCam.value.set(this.camera.position.x, this.camera.position.y, this.camera.position.z, 9.0);
      BATTLE_CAM_CULL.uBattleFocus.value.set(this._battleLook.x, this._battleLook.y, this._battleLook.z, 1.0);
    } else if (this.areaCam && !this.isTraining) {
      // HP: bidikan tetap untuk area kandang / toko
      this.camera.position.lerp(this.areaCam.pos, dt * 3);
      this.areaLook.lerp(this.areaCam.look, dt * 3);
      this.camera.lookAt(this.areaLook);
    } else if (this.isTraining) {
      // Sinematik latihan: kamera rendah berputar pelan di depan pemain, lalu mendekat
      const t = this.trainTime;
      const ang = Math.sin(t * 0.22) * 1.1;          // menyapu ±63° di depan pemain
      const r = 11 - Math.min(1, t / 6) * 2.5;        // perlahan mendekat (11 → 8.5)
      const ax = this.avatar.position.x, az = LAYOUT.gym[1];
      const camPos = this._camTarget.set(ax + Math.sin(ang) * r, 2.6 + Math.sin(t * 0.3) * 0.6, az + Math.cos(ang) * r);
      this.camera.position.lerp(camPos, dt * (t < 1.5 ? 5 : 2.5)); // cepat turun di awal, lalu pelan
      this.camera.lookAt(ax, 3.2, az);
    } else {
      // FREELY ADJUSTABLE ORBIT & POV ZOOM CAMERA
      // Titik putar 2 m di atas kaki pemain; offset kamera = orbitDir(yaw, pitch) × jarak zoom.
      // Anti-tembus: kalau tebing (teras lintasan / tebing belakang courtyard) menghalangi, kamera naik melewati
      // puncaknya atau maju ke depannya (resolveOrbitCollision). Responsnya dihaluskan (orbitCol) sehingga target
      // kamera tetap kontinu (tidak melompat saat melewati blok teras yang tingginya berbeda), lalu kamera
      // menyusul target seperti biasa.
      const ap = this.avatar.position;
      const { yaw, pitch: userPitch, distance: r } = this.cameraOrbit;
      const pivot = this._camPivot.set(ap.x, Math.max(0, ap.y) + 2, ap.z);
      const req = this.resolveOrbitCollision(pivot, yaw, userPitch, r);
      const oc = this.orbitCol;
      const crane = req.pitch - userPitch, pull = r - req.arm;
      oc.crane += (crane - oc.crane) * damp(crane > oc.crane ? 22 : 2.5, dt);
      oc.pull += (pull - oc.pull) * damp(pull > oc.pull ? 22 : 3, dt);
      const pitch = Math.min(CAM_CRANE_MAX, userPitch + oc.crane);
      const arm = Math.max(CAM_MIN_ARM, r - oc.pull);
      const targetCamPos = this._camTarget.copy(pivot).addScaledVector(orbitDir(yaw, pitch, this._camRay), arm);

      // Selama kamera menghindari tebing, menyusul lebih cepat (laju naik mulus 8 → 24) supaya tidak tertinggal
      // di balik tebing saat target bergerak cepat (mis. berjalan mundur ke tebing courtyard)
      const avoid = Math.min(1, oc.crane / 0.25 + oc.pull / 4);
      this.camera.position.lerp(targetCamPos, damp(8 + 16 * avoid, dt));
      this.camera.lookAt(ap.x, ap.y + 2.5, ap.z);
    }

    // Hewan kandang berkeliling (setelah kamera dipasang: kandang di luar layar dilewati)
    this.tickPenAnimals(dt, secTime);

    if (this.trailParticles) {
      for (const p of this.trailParticles) {
        if (!p.visible) continue;
        p.userData.life -= dt * 2.6;
        if (p.userData.life <= 0) { p.visible = false; continue; }
        p.scale.setScalar(p.userData.life * (this.isMaxThrow ? 1.15 : 0.8));
      }
    }

    if (this.padMarker?.visible) {
      this.padMarker.position.y = 7 + Math.abs(Math.sin(secTime * 3)) * 1.5;
      this.padMarker.rotation.y = secTime * 1.5;
    }

    this.detectProximityStation();
  }

  /** Pemain hanya boleh di courtyard + Zona Throwing (tidak bisa masuk lintasan / zona hewan atau tembus pagar kandang). */
  clampToWalkArea(p) {
    const W = LAYOUT.walk;
    p.z = Math.max(W.zBack, Math.min(LAYOUT.throwZone.z1 - 0.5, p.z));
    const halfX = p.z > W.zFront ? W.throwX : W.x;   // di depan pagar courtyard hanya selebar Zona Throwing
    p.x = Math.max(-halfX, Math.min(halfX, p.x));
    this.blockPenFences(p);                          // pagar kandang: keluar-masuk hanya lewat gerbang depan
    this.blockShop(p);                               // bangunan Shop: tidak bisa ditembus dari sisi mana pun
    this.battleStage?.arena.blockWalk(p, W);         // tribun stadion: masuk hanya lewat bukaan depan
  }

  /** Dorong avatar / pet pengikut keluar dari kotak bangunan Shop (dinding samping ±6.4, belakang -4.2, konter depan +3.7). */
  blockShop(p, pad = 0.95) {
    const sx = LAYOUT.shop[0];
    const sz = LAYOUT.shop[1];
    const x0 = sx - 6.4 - pad, x1 = sx + 6.4 + pad;
    const z0 = sz - 4.2 - pad, z1 = sz + 3.7 + pad;
    if (p.x > x0 && p.x < x1 && p.z > z0 && p.z < z1) {
      const dxL = p.x - x0, dxR = x1 - p.x;
      const dzB = p.z - z0, dzF = z1 - p.z;
      const m = Math.min(dxL, dxR, dzB, dzF);
      if (m === dxL) p.x = x0;
      else if (m === dxR) p.x = x1;
      else if (m === dzB) p.z = z0;
      else p.z = z1;
    }
  }

  /** Dorong avatar keluar dari 5 segmen pagar kayu kandang (kiri, kanan, belakang, depan-kiri, depan-kanan); gerbang depan terbuka. */
  blockPenFences(p) {
    if (!this.penWidth || !this.penDepth) return;
    const ox = this.plotGroup.position.x;
    const oz = this.plotGroup.position.z;
    const hw = this.penWidth / 2;
    const d = this.penDepth;
    const t = 0.95; // setengah tebal pagar + radius tubuh avatar
    const gateHalf = 3.1; // bukaan gerbang depan ±3,1 m (tiang di ±3,2 m)
    const segs = [
      [ox - hw - t, ox - hw + t, oz - d - t, oz + t],             // pagar kiri
      [ox + hw - t, ox + hw + t, oz - d - t, oz + t],             // pagar kanan
      [ox - hw - t, ox + hw + t, oz - d - t, oz - d + t],         // pagar belakang
      [ox - hw - t, ox - gateHalf + t, oz - t, oz + t],           // pagar depan kiri
      [ox + gateHalf - t, ox + hw + t, oz - t, oz + t],           // pagar depan kanan
    ];
    for (const [x0, x1, z0, z1] of segs) {
      if (p.x > x0 && p.x < x1 && p.z > z0 && p.z < z1) {
        const dxL = p.x - x0, dxR = x1 - p.x;
        const dzB = p.z - z0, dzF = z1 - p.z;
        const m = Math.min(dxL, dxR, dzB, dzF);
        if (m === dxL) p.x = x0;
        else if (m === dxR) p.x = x1;
        else if (m === dzB) p.z = z0;
        else p.z = z1;
      }
    }
  }

  detectProximityStation() {
    let closest = null;
    let minDist = Infinity;
    const ap = this.avatar.position;
    for (const st of this.worldStations) {
      const d = ap.distanceTo(st.pos);
      // Zona Throwing: hanya di atas area pink, bukan lingkaran di sekitarnya
      const T = LAYOUT.throwZone;
      const inside = st.id === 'throw'
        ? ap.x >= T.x0 && ap.x <= T.x1 && ap.z >= T.z0 - 0.3 && ap.z <= T.z1
        : d < st.radius;
      if (inside && d < minDist) {
        minDist = d;
        closest = st;
      }
    }
    this.currentStation = closest;

    // Pad lempar tidak butuh prompt: panel lempar (meter + Throw) sendiri yang muncul di sana.
    // DOM hanya disentuh saat prompt berubah (dulu 4× querySelector + 3× textContent tiap frame → style/layout tiap frame).
    const shown = closest && closest.id !== 'throw' && !this.isThrowing ? closest : null;
    let ui = this._promptUi;
    if (!ui || !ui.bar.isConnected) {
      const q = (s) => document.querySelector(s);
      ui = { bar: q('#context-action-bar'), key: q('#context-key'), action: q('#context-action'), desc: q('#context-desc') };
      if (!(ui.bar && ui.key && ui.action && ui.desc)) return;
      this._promptUi = ui;
      this._promptShown = undefined; // elemen baru → tulis ulang
    }
    if (shown === this._promptShown) return;
    this._promptShown = shown;
    if (shown) {
      ui.bar.classList.remove('hidden');
      ui.key.textContent = shown.actionKey;
      ui.action.textContent = shown.actionLabel;
      ui.desc.textContent = shown.desc;
    } else {
      ui.bar.classList.add('hidden');
    }
  }

  render() {
    // Bloom bisa dimatikan kualitas adaptif (composer tetap ada supaya bisa dinyalakan lagi)
    if (this.bloom && this.lighting.bloomOn) this.bloom.render();
    else this.renderer.render(this.scene, this.camera);
  }
}
