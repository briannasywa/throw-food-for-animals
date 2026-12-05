import * as THREE from 'three';
import { ZONES, MUTATION_DATA, SKY_COLOR, foodRarities } from './gameData.js';
import { D } from './difficulty.js';
// Hewan & Zookeeper dari voxel art-direction (voxelAnimals.js). tickAnimal juga menganimasikan cincin mutasi.
import { buildVoxelAnimal, buildPlayerZookeeper, tickAnimal as animateAnimal, ANIMAL_SPECS, eatingGeometry, poseEating, buildFood, specFootprint } from './voxelAnimals.js';
import { setupLighting, createBloom, createAdaptiveQuality } from './zt-lighting.js';
import { buildZoneCliffs, buildTrackEnd } from './zoneCliffs.js';
import { ChunkBatcher, disposeChunks } from './chunkBatcher.js';
import { buildGym, buildShop, buildPen, PULLUP } from './courtyardProps.js';

// Titik nol jarak lemparan: pad lempar ada di z = 10, dan main.js menghitung jarak dari pad. Jadi "jarak d meter"
// = z dunia ORIGIN_Z + d. Tanah, garis lintasan, curb, tebing & gapura zona dibangun dari titik ini, supaya makanan
// yang dihitung mendarat di suatu zona juga terlihat mendarat di tanah zona itu (dulu zona dibangun dari z = minDist,
// sehingga makanan terlihat mendarat 10 m lebih jauh, mis. lemparan Farm 250 m jatuh di tanah Jungle).
export const ORIGIN_Z = 10;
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
    start: i === 0 ? 0 : ORIGIN_Z + ZONES[i].minDist, // Lobby mulai di ujung jembatan courtyard (z = 0), sebelum pad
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

// Kamera terbang: titik lepas landas (belakang & atas pemain di pad), kamera kejar relatif ke makanan
const LAUNCH_CAM = new THREE.Vector3(0, 7, 1.5);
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

/** Gambar papan nama gapura ke canvas-nya (dipanggil lagi setelah web font termuat). */
function drawGateSign({ cv, accentHex, text }) {
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 512, 128);
  ctx.fillStyle = '#1B2233';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 12;
  ctx.strokeRect(6, 6, 500, 116);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 48px "Luckiest Guy", "Fredoka", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 68);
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
      { id: 'throw', name: 'Throw Line', pos: new THREE.Vector3(0, 0, ORIGIN_Z), radius: 7, actionKey: 'SPACE', actionLabel: 'THROW FOOD', desc: 'Press Space or tap to throw' },
      { id: 'plot', name: 'Animal Pen', pos: new THREE.Vector3(0, 0, -42), radius: 18, actionKey: 'P', actionLabel: 'MANAGE PEN', desc: 'Equip and view your animals' },
      { id: 'gym', name: 'Training Grounds', pos: new THREE.Vector3(-24, 0, -22), radius: 8, actionKey: 'E', actionLabel: 'TRAIN PULL-UPS', desc: 'Auto-train your Power' },
      { id: 'shop', name: 'Shop Booth', pos: new THREE.Vector3(24, 0, -22), radius: 8, actionKey: 'T', actionLabel: 'OPEN SHOP', desc: 'Upgrades, pen slots and selling' },
    ];

    this.throwPoseTimer = 0;
    this.camShakeTimer = 0;
    this.isMaxThrow = false;
    this.trailTimer = 0;
    this.trailIdx = 0;
    this.falling = false;
    this.fallen = false;
    this.fallPopupShown = false;
    this.fallVel = 0;
    this.onAbyssFall = null;
    this.onAbyssLand = null;

    this.initScene();
    this.buildSeamlessTrack();
    this.buildCourtyardHub();
    this.buildCharacter();
    this.buildInWorldStations();
    this.buildFoodProjectile();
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

    const plazaMat = new THREE.MeshLambertMaterial({ color: 0xF2D9A6 });
    const plazaFloor = new THREE.Mesh(new THREE.BoxGeometry(84, 0.4, 65), plazaMat);
    plazaFloor.position.set(0, -0.05, -42.5);
    plazaFloor.receiveShadow = true;

    const grassBorderMat = new THREE.MeshLambertMaterial({ color: 0x7AD15A });
    const grassBorder = new THREE.Mesh(new THREE.BoxGeometry(94, 0.3, 75), grassBorderMat);
    grassBorder.position.set(0, -0.15, -42.5);
    grassBorder.receiveShadow = true;

    const cliffMat = new THREE.MeshLambertMaterial({ color: 0x9C8F84 });
    const backCliff = new THREE.Mesh(new THREE.BoxGeometry(100, 16, 12), cliffMat);
    backCliff.position.set(0, 8, -78);
    backCliff.castShadow = true;
    backCliff.receiveShadow = true;
    this.addCamBlocker(-50, 0, -84, 50, 16, -72); // kamera orbit tidak boleh masuk ke balik tebing ini

    const fenceMat = new THREE.MeshLambertMaterial({ color: 0x8B5A2B });
    const fenceL = new THREE.Mesh(new THREE.BoxGeometry(1.5, 3, 65), fenceMat);
    fenceL.position.set(-42, 1.5, -42.5);
    const fenceR = fenceL.clone();
    fenceR.position.x = 42;

    // Jembatan penghubung Plaza (-10) ke awal lintasan Lobby (0) agar transisi mulus
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(26, 0.4, 12), plazaMat);
    bridge.position.set(0, -0.04, -5);
    bridge.receiveShadow = true;

    // Isi jurang: lautan biru luas di bawah pulau & lintasan + pulau batu & awan voxel di tepi jurang
    const sea = new THREE.Mesh(
      new THREE.PlaneGeometry(1800, 6400),
      new THREE.MeshLambertMaterial({ color: 0x2F8CFF })
    );
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(0, -14, 2400);
    this.scene.add(sea);

    const foamMat = new THREE.MeshLambertMaterial({ color: 0x9BEBFF });
    const cliffRockMat = new THREE.MeshLambertMaterial({ color: 0x7A6F66 });
    const seaIslets = [
      [-64, -12, -32, 18, 5, 16], [66, -12, -28, 20, 6, 18],
      [-58, -12.5, 14, 14, 4, 14], [58, -12.5, 22, 16, 4.5, 15],
      [-32, -12.5, -96, 22, 5, 14], [34, -12.5, -98, 24, 5.5, 16],
    ];
    seaIslets.forEach(([x, y, z, w, h, d]) => {
      const rock = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), cliffRockMat);
      rock.position.set(x, y, z);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 1, 1.2, d + 1), grassBorderMat);
      cap.position.set(x, y + h / 2 + 0.5, z);
      const foam = new THREE.Mesh(new THREE.BoxGeometry(w + 5, 0.3, d + 5), foamMat);
      foam.position.set(x, -13.8, z);
      this.hubGroup.add(rock, cap, foam);
    });

    this.hubGroup.add(plazaFloor, grassBorder, bridge, backCliff, fenceL, fenceR);
    this.scene.add(this.hubGroup);
  }

  buildSeamlessTrack() {
    const trackWidth = 24;
    const stripeWidth = 2.4;
    // Semua kotak statis lintasan + tebing digabung per potongan 100 unit (lihat chunkBatcher.js),
    // supaya hanya potongan di dalam far clip yang digambar.
    const batcher = new ChunkBatcher(100);
    const lite = this.lighting.quality === 'low';
    const blocker = (...b) => this.addCamBlocker(...b);

    ZONES.forEach((zone, i) => {
      // Dari ORIGIN_Z + minDist sampai awal zona berikutnya (tanpa celah), zona terakhir sampai ujung dunia
      const { start: startZ, end: endZ } = zoneSpanZ(i);
      const lengthZ = endZ - startZ;
      const centerZ = startZ + lengthZ / 2;

      // 1. Tanah dasar: satu bidang per zona (2 segitiga; zona jauh tetap di-cull oleh far clip)
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(360, lengthZ), new THREE.MeshLambertMaterial({ color: zone.stripes[0] }));
      ground.rotation.x = -Math.PI / 2;
      ground.position.set(0, -0.05, centerZ);
      ground.receiveShadow = true;
      this.scene.add(ground);

      // 2. Lintasan kotak-kotak (garis selang-seling)
      const numStripes = Math.floor(trackWidth / stripeWidth);
      for (let s = 0; s < numStripes; s++) {
        batcher.longBox('track', zone.stripes[s % 2], stripeWidth, 0.35,
          -trackWidth / 2 + stripeWidth / 2 + s * stripeWidth, 0.15, startZ, endZ);
      }

      // 3. Curb aksen (palette.json); aksen bercahaya (Toxic, Lava, Glow Sea, Galaxy) masuk lapisan glow
      for (const side of [-1, 1]) {
        batcher.longBox(zone.accentGlow ? 'glow' : 'track', zone.accent, 1.2, 0.7,
          side * (trackWidth / 2 + 0.6), 0.35, startZ, endZ, zone.accentGlow ? 1.6 : 1);
      }

      // 4. Tebing voxel bertingkat bertema zona (zoneCliffs.js)
      buildZoneCliffs(batcher, zone, startZ, endZ, { lite, blocker });
    });

    // 5. Ujung dunia: dinding tebing melintang di belakang titik mendarat terjauh
    buildTrackEnd(batcher, ZONES[ZONES.length - 1], WORLD_END_Z, { lite, blocker });

    this.staticChunks = batcher.build(this.scene, 'track-and-cliffs');
    this.buildZoneGates();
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

  buildZoneGates() {
    const capMat = new THREE.MeshLambertMaterial({ color: 0x1B2233 });
    const pillarGeo = new THREE.BoxGeometry(2, 14, 2);
    const capGeo = new THREE.BoxGeometry(2.6, 0.8, 2.6);
    const barGeo = new THREE.BoxGeometry(28.4, 1.6, 1.8);
    const signGeo = new THREE.PlaneGeometry(16, 4);

    this.gateSigns = [];
    ZONES.forEach((zone, idx) => {
      if (idx === 0) return; // Lobby adalah zona awal, gapura dipasang mulai Farm dst.
      const z = zoneSpanZ(idx).start; // ORIGIN_Z + minDist: tepat di batas tanah zona
      const accentHex = `#${zone.accent.toString(16).padStart(6, '0')}`;
      const pillarMat = new THREE.MeshLambertMaterial({
        color: zone.accent,
        emissive: zone.accentGlow ? zone.accent : 0x000000,
        emissiveIntensity: zone.accentGlow ? 0.55 : 0,
      });

      const gate = new THREE.Group();
      for (const side of [-1, 1]) {
        const p = new THREE.Mesh(pillarGeo, pillarMat);
        p.position.set(side * 13.2, 7, z);
        const cap = new THREE.Mesh(capGeo, capMat);
        cap.position.set(side * 13.2, 14.2, z);
        gate.add(p, cap);
      }
      const bar = new THREE.Mesh(barGeo, capMat);
      bar.position.set(0, 14.2, z);
      gate.add(bar);

      // Papan nama zona & jarak (menghadap ke arah pemain / -Z)
      const cv = document.createElement('canvas');
      cv.width = 512; cv.height = 128;
      const signInfo = { cv, accentHex, text: `${zone.name.toUpperCase()} · ${zone.minDist.toLocaleString('en-US')} m` };
      drawGateSign(signInfo);

      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      signInfo.tex = tex;
      this.gateSigns.push(signInfo);
      const sign = new THREE.Mesh(signGeo, new THREE.MeshBasicMaterial({ map: tex }));
      sign.position.set(0, 14.2, z - 0.95);
      sign.rotation.y = Math.PI;
      gate.add(sign);
      this.scene.add(gate);
    });

    // Web font "Luckiest Guy" biasanya belum termuat saat dunia dibangun, jadi papan tergambar dengan font
    // cadangan dan tidak pernah diperbarui. Gambar ulang begitu font siap.
    const fonts = document.fonts;
    if (fonts?.load) {
      const FONT = '48px "Luckiest Guy"';
      const redraw = () => this.gateSigns.forEach((s) => { drawGateSign(s); s.tex.needsUpdate = true; });
      // load() mengembalikan [] kalau @font-face belum terdaftar (stylesheet Google Fonts belum selesai):
      // coba lagi setelah halaman selesai dimuat
      const tryLoad = () => fonts.load(FONT).then((faces) => { if (faces.length) redraw(); return faces.length > 0; }, () => false);
      tryLoad().then((ok) => {
        if (!ok && document.readyState !== 'complete') window.addEventListener('load', () => tryLoad(), { once: true });
      });
    }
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
    this.avatar.position.copy(this.playerPos);

    this.zookeeper = buildPlayerZookeeper();
    this.avatar.add(this.zookeeper.group);

    this.parts = this.zookeeper.parts || {};
    this.scene.add(this.avatar);

    this.petCompanionsGroup = new THREE.Group();
    this.scene.add(this.petCompanionsGroup);
  }

  buildInWorldStations() {
    // 1. Throw Pad (Z = ORIGIN_Z = 10, titik nol jarak lemparan)
    // Garis lempar: Pop Pink (palette core.accent), sedikit bercahaya
    const pad = new THREE.Mesh(new THREE.BoxGeometry(12, 0.35, 8), new THREE.MeshLambertMaterial({ color: 0xFF3D7F, emissive: 0xFF3D7F, emissiveIntensity: 0.5 }));
    pad.position.set(0, 0.18, ORIGIN_Z);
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
    this.padMarker.position.set(0, 7, ORIGIN_Z);
    this.padMarker.visible = false;
    this.scene.add(this.padMarker);

    // 2. Area latihan pull-up (-24, 0, -22) — courtyardProps.js
    const gym = buildGym();
    this.gymGroup = gym.group;
    this.gymGroup.position.set(-24, 0, -22);
    this.gymSweatParticles = gym.sweat;
    this.scene.add(this.gymGroup);

    // 3. Toko (24, 0, -22), menghadap +Z
    const shop = buildShop();
    this.shopGroup = shop.group;
    this.shopGroup.position.set(24, 0, -22);
    this.shopCoin = shop.coin;
    this.scene.add(this.shopGroup);

    // 4. Kandang: gerbang di z = -29, memanjang ke belakang; ukuran ikut slot (setPenSize)
    this.plotGroup = new THREE.Group();
    this.plotGroup.position.set(0, 0, -29);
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
      return fit(new THREE.Vector3(0, 0, st.pos.z), w + 4, d + 4, 58);
    }
    // Toko dibidik serong dari arah halaman (bukan dari +Z, di sana tertutup tebing pinggir lintasan)
    if (id === 'shop') return fit(new THREE.Vector3(24, 4, -22), 16, 12, 38, -38);
    return null;
  }

  /** Onboarding: tampilkan / sembunyikan panah di atas pad lempar. */
  setPadMarker(visible) {
    if (this.padMarker) this.padMarker.visible = visible;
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

    // Immersion flight speed scaling:
    // Close zones (0-1000m) take ~2.0s, far zones (up to 30,000m+) smoothly scale up to 4.5s
    const distFactor = Math.min(1, Math.max(0, (distance - 200) / 1250));
    this.flightDuration = 2.0 + distFactor * 2.5;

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

    this.caughtAnimal = this.determineCatch(targetZone, foodItem);

    const targetZ = Math.min(MAX_THROW_DIST, this.maxDistance); // 1 unit = 1 m, dihitung dari pad
    this.landingPos.set(0, 0.5, ORIGIN_Z + targetZ);

    this.avatar.position.set(0, 0, ORIGIN_Z);
    this.avatar.rotation.y = 0;
    this.throwPoseTimer = 0.45; // pose melempar Zookeeper
    // Kamera terbang mulai dari posisi kamera sekarang, lalu bergerak mulus ke titik lepas landas. Kalau kamera
    // ada di depan pad atau masih jauh (mis. baru kembali dari lemparan sebelumnya / auto throw), langsung potong
    // ke titik lepas landas supaya makanan tidak pernah berada di belakang kamera.
    const c = this.camera.position;
    const smoothStart = c.z < ORIGIN_Z - 2 && c.distanceTo(LAUNCH_CAM) < 120;
    this.flightCam.base.copy(smoothStart ? c : LAUNCH_CAM);
    this.flightCam.blend = 0;

    if (this.attractAnimalMesh) {
      this.scene.remove(this.attractAnimalMesh);
      this.attractAnimalMesh = null;
    }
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

  determineCatch(zone, food) {
    const animals = zone.animals;

    // Web3 Perk: Legendary Bait guarantees Legendary (or Mythic in Galaxy zone)
    if (food && food.isLegendaryBait) {
      // acak di antara hewan rarity teratas zona (sejak v2 ada 2 per rarity)
      const tops = animals.filter(a => a.rarity === animals[animals.length - 1].rarity);
      const topAnimal = tops[Math.floor(Math.random() * tops.length)];
      const mutRoll = Math.random() * 100;
      let mutation = 'Normal';
      if (mutRoll < 2.0) mutation = 'Rainbow';
      else if (mutRoll < 8.0) mutation = 'Emerald';
      else if (mutRoll < 20.0) mutation = 'Diamond';
      else if (mutRoll < 45.0) mutation = 'Gold';

      return {
        id: topAnimal.id,
        name: topAnimal.name,
        rarity: topAnimal.rarity,
        baseCps: topAnimal.baseCps,
        color: topAnimal.color,
        zoneName: zone.name,
        mutation
      };
    }

    // Makanan khusus zona (gameData.js): mendarat di zona lain = tidak ada yang makan (null = gagal).
    if (!food || food.zone !== zone.id) return null;
    // Basic hanya rarity bawah, enhanced hanya rarity atas; di dalamnya pakai bobot asli hewan.
    const allowed = foodRarities(food);
    const top = allowed[allowed.length - 1];
    // Buff Magic Food (fitur web3): rarity tertinggi yang diizinkan makanan ini ×3.5 lebih mungkin
    const luck = food.magicFoodMultiplier || 1;
    const weights = animals.map(a => (allowed.includes(a.rarity) ? a.weight * (a.rarity === top ? luck : 1) : 0));

    const totalWeight = weights.reduce((acc, v) => acc + v, 0);
    let rand = Math.random() * totalWeight;
    let chosen = animals.find((a, i) => weights[i] > 0) || animals[0];

    for (let i = 0; i < animals.length; i++) {
      if (rand < weights[i]) {
        chosen = animals[i];
        break;
      }
      rand -= weights[i];
    }

    const mutMul = zone.id === 'toxic' ? 3 : 1; // Gimmick Toxic: peluang mutasi 3×
    const mutRoll = Math.random() * 100;
    let mutation = 'Normal';
    if (mutRoll < 0.3 * mutMul) mutation = 'Rainbow';
    else if (mutRoll < 1.5 * mutMul) mutation = 'Emerald';
    else if (mutRoll < 5.0 * mutMul) mutation = 'Diamond';
    else if (mutRoll < 15.0 * mutMul) mutation = 'Gold';

    return {
      id: chosen.id,
      name: chosen.name,
      rarity: chosen.rarity,
      baseCps: chosen.baseCps,
      color: chosen.color,
      zoneName: zone.name,
      mutation,
    };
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
    this.penShelter = pen.shelter;
    this.plotGroup.add(this.penStatic);
    // Titik & jangkauan prompt "MANAGE PEN" mengikuti ukuran kandang
    const st = this.worldStations.find(s => s.id === 'plot');
    st.pos.set(0, 0, this.plotGroup.position.z - pen.d / 2);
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
      this.avatar.position.set(-24, PULLUP.hangY, -22);
      this.avatar.rotation.y = 0;
      this.releaseKeys();
    } else {
      this.avatar.position.y = 0;
      this.avatar.position.z = -22 + 2.5; // turun & mundur sedikit dari palang
      if (this.parts.armR) { this.parts.armR.rotation.set(0, 0, 0); this.parts.armL.rotation.set(0, 0, 0); }
      if (this.parts.legR) { this.parts.legR.rotation.set(0, 0, 0); this.parts.legL.rotation.set(0, 0, 0); }
    }
    if (this.gymSweatParticles) this.gymSweatParticles.visible = active;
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

  respawnPlayer() {
    this.falling = false;
    this.fallen = false;
    this.fallPopupShown = false;
    this.fallVel = 0;
    this.avatar.position.set(0, 0, -2);
    this.avatar.rotation.set(0, 0, 0);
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

    // Wind dynamics
    this.windChangeTimer += dt;
    if (this.windChangeTimer >= 5.0) {
      this.windChangeTimer = 0;
      this.windSpeed = Math.floor(Math.random() * 12); // efeknya ke jarak dibatasi ±10% (main.js → windEffect)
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
    if (this.falling) {
      this.fallVel += 48 * dt;
      this.avatar.position.y -= this.fallVel * dt;
      if (!this.fallPopupShown && this.avatar.position.y <= -6) {
        this.fallPopupShown = true;
        if (this.onAbyssLand) this.onAbyssLand();
      }
      if (this.avatar.position.y <= -16) {
        this.avatar.position.y = -16;
        this.falling = false;
        this.fallen = true;
        this.fallVel = 0;
      }
    } else if (!this.fallen && !this.isTraining && !this.isThrowing && !this.biomeView) {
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

      // Collision solid:
      // 1) Lintasan (Z >= 0, Lobby/Farm/Jungle/dst.): diblokir oleh curb & tebing di X = ±11.2
      // 2) Courtyard (Z < -5): diblokir pagar kiri/kanan (±40.5) & tebing belakang (Z >= -70.5)
      // 3) Tepi jurang depan courtyard (Z di -5..0 dan |X| > 13.5): jatuh ke jurang → peringatan + respawn ke awal
      // 4) Ujung lintasan: dinding tebing di WORLD_END_Z
      this.avatar.position.z = Math.max(-70.5, Math.min(WORLD_END_Z - 1.5, this.avatar.position.z));
      if (this.avatar.position.z >= 0) {
        this.avatar.position.x = Math.max(-11.2, Math.min(11.2, this.avatar.position.x));
      } else if (this.avatar.position.z <= -5.5) {
        this.avatar.position.x = Math.max(-40.5, Math.min(40.5, this.avatar.position.x));
      } else {
        this.avatar.position.x = Math.max(-42, Math.min(42, this.avatar.position.x));
        if (Math.abs(this.avatar.position.x) > 13.5) {
          this.falling = true;
          this.fallPopupShown = false;
          this.fallVel = 8;
          this.releaseKeys();
          if (this.onAbyssFall) this.onAbyssFall();
        }
      }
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
      this.avatar.position.set(-24, PULLUP.hangY + (PULLUP.topY - PULLUP.hangY) * lift, -22 - 0.12 * (1 - lift));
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
    } else if (!this.isThrowing && !this.falling && !this.fallen) {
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
        // Slow immersive flight speed for far zones
        this.throwProgress += tdt / this.flightDuration;
        this.currentDistance = Math.floor(this.maxDistance * Math.min(1, this.throwProgress));

        const targetZ = this.landingPos.z;
        const flightLen = targetZ - ORIGIN_Z;
        const currZ = ORIGIN_Z + flightLen * Math.min(1, this.throwProgress);
        // tinggi lengkung ikut jarak; Gimmick Lava (heatwave) & Galaxy (zero-G) melambung lebih tinggi
        const arcMul = this.targetZone?.id === 'lava' ? 1.35 : this.targetZone?.id === 'galaxy' ? 1.25 : 1;
        const arcH = Math.max(6, Math.min(58, flightLen * 0.3 * arcMul));
        const arcY = 2 + Math.sin(Math.min(1, this.throwProgress) * Math.PI) * arcH;
        this.tickSpeedFx(dt, flightLen / this.flightDuration, this.throwProgress, currZ, arcY);

        this.foodGroup.position.set(0, arcY, currZ);
        this.foodGroup.rotation.x += dt * 8;
        this.foodGroup.rotation.y += dt * 6;

        // Spawn jejak partikel di belakang makanan
        this.trailTimer += dt;
        if (this.trailTimer >= 0.032 && this.trailParticles?.length) {
          this.trailTimer = 0;
          const p = this.trailParticles[this.trailIdx++ % this.trailParticles.length];
          p.position.set((Math.random() - 0.5) * 0.8, arcY + (Math.random() - 0.5) * 0.6, currZ - 0.5);
          p.userData.life = 1;
          p.visible = true;
        }

        // Kamera dari belakang bahu (lepas landas) → chase camera, sedikit shake saat MAX throw.
        // Dulu fase awal (progress < 0.35) mengejar titik tetap dan fase kejar memakai lerp(dt * 7) yang tertinggal
        // ±kecepatan/7 di belakang makanan; di lemparan jauh & setelah fastForward makanan lewat far clip dan tidak
        // terlihat sampai mendarat. Sekarang:
        // - pindah ke kamera kejar berdasarkan jarak terbang (CHASE_AFTER), bukan progress;
        // - kamera kejar menempel kaku ke makanan di sumbu Z (offset tetap, tanpa lag di kecepatan berapa pun);
        // - perpindahan dihaluskan dengan waktu lemparan (tdt), jadi ikut dipercepat saat fastForward;
        // - kamera tidak pernah lebih dari FLIGHT_CAM_MAX_BACK di belakang makanan.
        const fc = this.flightCam;
        fc.base.lerp(LAUNCH_CAM, damp(12, dt));
        fc.blend += ((currZ - ORIGIN_Z > CHASE_AFTER ? 1 : 0) - fc.blend) * damp(5, tdt);
        const b = fc.blend;
        const cam = this.camera.position;
        cam.set(
          fc.base.x * (1 - b),
          fc.base.y + (arcY + CHASE_UP - fc.base.y) * b,
          fc.base.z + (currZ - CHASE_BACK - fc.base.z) * b,
        );
        cam.z = Math.max(cam.z, currZ - FLIGHT_CAM_MAX_BACK);
        if (this.camShakeTimer > 0) {
          this.camShakeTimer -= dt;
          const s = (this.camShakeTimer / 0.28) * 0.55;
          cam.x += (Math.random() - 0.5) * s;
          cam.y += (Math.random() - 0.5) * s;
        }
        // arah pandang: dari depan makanan (lepas landas) ke sedikit di depannya (kejar)
        this.camera.lookAt(0, arcY + 2 - 2 * b, currZ + 25 - 10 * b);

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

          const sideX = (Math.random() > 0.5 ? 1 : -1) * (14 + Math.random() * 4);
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
      const ax = this.avatar.position.x, az = -22;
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

  detectProximityStation() {
    let closest = null;
    let minDist = Infinity;
    const ap = this.avatar.position;
    for (const st of this.worldStations) {
      const d = ap.distanceTo(st.pos);
      // Pad lempar: hanya di atas area pink (12 × 8), bukan lingkaran di sekitarnya
      const inside = st.id === 'throw'
        ? Math.abs(ap.x - st.pos.x) <= 6.3 && Math.abs(ap.z - st.pos.z) <= 4.3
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
