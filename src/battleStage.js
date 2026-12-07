// Zoo Toss — panggung battle 3D (sejak 0.25.0).
//
// Arena voxel permanen di belakang kandang, di tengah courtyard bagian belakang. Selama battle, hewan aktif tiap sisi berdiri berhadapan:
// sisi 0 (pemain) dekat kamera membelakangi layar, sisi 1 (lawan) di seberang menghadap kamera. Modul ini hanya
// tampilan: jalannya battle dihitung aturan game (src/battleRules.js, server di mode online) dan main.js memutar
// kejadiannya lewat anim() / swap().
import * as THREE from 'three';
import { ChunkBatcher } from './chunkBatcher.js';
import { buildVoxelAnimal, animateAnimal, ANIMAL_SPECS, specHeight, specFootprint } from './voxelAnimals.js';
import { ARENA, BattleArena } from './battleArena.js';

// Pusat & ukuran arena sejak 0.28.0 didefinisikan di battleArena.js (stadion di sekeliling lantai ini)
export { ARENA };
const PAD_Z = 6.4;                       // jarak pad tiap sisi dari garis tengah
const PAD = 8.4;                         // sisi pad tiap petarung
const SIDE_Z = [PAD_Z, -PAD_Z];          // z lokal: pemain di depan (dekat kamera), lawan di belakang
const FACE = [Math.PI, 0];               // model menghadap +Z; pemain menghadap lawan (−Z)
const TARGET_HEIGHT = 4.2;               // tinggi petarung di arena (hewan raksasa sedikit lebih besar)
const MAX_WIDTH = 6.0;                   // lebar jejak maksimum (hewan pendek & lebar tidak membesar melewati pad)
const IDLE = { walking: false };
const C = {
  ink: '#1B2233', cream: '#FFF4DC', sand: '#F2D9A6', sandD: '#E3C489', white: '#FFFFFF',
  blue: '#2F8CFF', blueD: '#1A4F99', red: '#FF4B4B', redD: '#C23030', orange: '#FF7A1A', yellow: '#FFC21A', wood: '#8B5A2B',
};

const DUR = { attack: 0.45, hit: 0.36, miss: 0.36, faint: 0.7, in: 0.38, out: 0.24, guard: 0.7, heal: 0.7, cheer: 1.6 };

export class BattleStage {
  /** opts = { low, addCamBlocker } diteruskan ke stadion (src/battleArena.js) */
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'battle-arena';
    this.group.position.set(ARENA.x, 0, ARENA.z);
    this.buildArena();
    this.arena = new BattleArena(this.group, opts); // tribun, penonton, podium; dibangun lazily
    scene.add(this.group);

    this.fighters = [null, null]; // { mesh, inst, scale, height, anim: { kind, t }, queue }
    this.active = false;
    this._v = new THREE.Vector3();

    // Efek: perisai Guard, cincin pulih, dan serpihan warna elemen saat kena (dipakai ulang, tanpa alokasi per kejadian)
    this.shield = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0x7DD3FC, transparent: true, opacity: 0.35, depthWrite: false }));
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.12, 6, 20),
      new THREE.MeshBasicMaterial({ color: 0x3CCB5A, transparent: true, opacity: 0.9, depthWrite: false }));
    this.ring.rotation.x = Math.PI / 2;
    this.shield.visible = this.ring.visible = false;
    this.group.add(this.shield, this.ring);
    this.fx = { shield: null, ring: null }; // { side, t }
    const sparkGeo = new THREE.BoxGeometry(0.28, 0.28, 0.28);
    this.sparkMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.sparks = Array.from({ length: 14 }, () => {
      const m = new THREE.Mesh(sparkGeo, this.sparkMat);
      m.visible = false;
      m.userData = { v: new THREE.Vector3(), life: 0 };
      this.group.add(m);
      return m;
    });
  }

  /** Lantai arena: dua sisi berwarna, garis tengah, pad tiap petarung, tiang bendera (papan VS diganti papan skor stadion). */
  buildArena() {
    const b = new ChunkBatcher(1000);
    const box = (c, w, h, d, x, y, z) => b.box('solid', c, w, h, d, x, y, z);
    const { w, d } = ARENA;
    box(C.ink, w + 0.8, 0.16, d + 0.8, 0, 0.08, 0);          // bingkai gelap
    box(C.sand, w, 0.2, d / 2, 0, 0.12, d / 4);              // sisi pemain
    box(C.sandD, w, 0.2, d / 2, 0, 0.12, -d / 4);            // sisi lawan
    box(C.white, w, 0.06, 0.4, 0, 0.23, 0);                  // garis tengah
    // pad: bingkai gelap, warna sisi, titik putih di tengah
    [[PAD_Z, C.blue, C.blueD], [-PAD_Z, C.red, C.redD]].forEach(([z, c, cd]) => {
      box(C.ink, PAD + 0.5, 0.06, PAD + 0.5, 0, 0.23, z);
      box(cd, PAD, 0.06, PAD, 0, 0.25, z);
      box(c, PAD - 1.3, 0.06, PAD - 1.3, 0, 0.27, z);
      box(C.white, 1.6, 0.06, 1.6, 0, 0.29, z);
    });
    // tiang bendera di empat sudut (biru di sisi pemain, merah di sisi lawan)
    for (const sx of [-1, 1]) {
      for (const [sz, c] of [[1, C.blue], [-1, C.red]]) {
        const x = sx * (w / 2 - 0.6), z = sz * (d / 2 - 0.6);
        box(C.wood, 0.6, 6.6, 0.6, x, 3.3, z);
        box(C.ink, 0.85, 0.35, 0.85, x, 6.75, z);
        box(c, 0.18, 2.0, 3.0, x, 5.5, z - sz * 1.75);
      }
    }
    b.build(this.group, 'arena-static');
    this.group.traverse((o) => { if (o.isMesh) o.receiveShadow = true; });
  }

  /** Bidikan kamera (posisi dunia) untuk rasio layar ini: di belakang-kanan pemain, lebih jauh di layar potret. */
  cameraShot(aspect) {
    // Panel jurus menutupi bagian bawah layar (±25% di desktop, ±40% di HP potret), jadi kamera menunduk:
    // titik bidik di bawah lantai supaya kedua petarung tampil di bagian atas-tengah layar.
    const portrait = aspect < 1;
    const back = portrait ? Math.min(2.2, 1 / Math.max(0.42, aspect)) : 1;
    return {
      pos: new THREE.Vector3(ARENA.x + (portrait ? 8.6 : 9.8), 9.6 + 6 * (back - 1), ARENA.z + PAD_Z + 14.5 * back),
      look: new THREE.Vector3(ARENA.x - 0.5, portrait ? -7.2 : -2.9, ARENA.z - 1.3),
    };
  }

  /** Tempat pemain (Zookeeper) berdiri selama battle: di belakang hewannya, menghadap lawan. */
  trainerSpot() {
    return { x: ARENA.x - 10.4, z: ARENA.z + PAD_Z + 1.6, rotY: Math.PI * 0.86 };
  }

  _build(animal) {
    const mesh = buildVoxelAnimal(animal.id, null, animal.mutation || 'Normal');
    const spec = ANIMAL_SPECS[animal.id] || ANIMAL_SPECS.rabbit;
    const h = Math.max(1, specHeight(spec));
    const foot = Math.max(0.5, specFootprint(spec));
    const scale = THREE.MathUtils.clamp(Math.min(TARGET_HEIGHT / h, MAX_WIDTH / (foot * 2)), 0.24, 0.9);
    mesh.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    return { mesh, inst: mesh.userData.animalInstance, scale, height: h * scale, anim: null, hidden: false };
  }

  _place(side, f) {
    f.mesh.position.set(0, 0.3, SIDE_Z[side]);
    f.mesh.rotation.set(0, FACE[side], 0);
    f.mesh.scale.setScalar(f.scale);
    f.mesh.visible = true;
  }

  _remove(side) {
    const f = this.fighters[side];
    if (f) this.group.remove(f.mesh);
    this.fighters[side] = null;
  }

  /** Mulai battle: hewan aktif tiap sisi muncul di pad-nya. */
  start(mine, theirs) {
    this.stop();
    this.active = true;
    this.arena.enter();
    [mine, theirs].forEach((a, side) => {
      const f = this._build(a);
      this.fighters[side] = f;
      this.group.add(f.mesh);
      this._place(side, f);
      this.anim(side, 'in');
    });
  }

  stop() {
    this._remove(0);
    this._remove(1);
    this.active = false;
    this.arena.leave();
    this.shield.visible = this.ring.visible = false;
    this.fx.shield = this.fx.ring = null;
    this.sparks.forEach((s) => { s.visible = false; });
  }

  /** Ganti petarung sisi ini (ganti hewan / pengganti setelah tumbang). @returns {number} durasi (ms) */
  swap(side, animal) {
    this._remove(side);
    const f = this._build(animal);
    this.fighters[side] = f;
    this.group.add(f.mesh);
    this._place(side, f);
    return this.anim(side, 'in');
  }

  /**
   * Mainkan animasi: 'attack' | 'hit' | 'miss' | 'faint' | 'in' | 'out' | 'guard' | 'heal' | 'cheer'.
   * opts.color = warna serpihan saat 'hit' (warna elemen penyerang). @returns {number} durasi (ms)
   */
  anim(side, kind, opts = {}) {
    const f = this.fighters[side];
    if (!f) return 0;
    if (kind === 'guard') { this.fx.shield = { side, t: 0 }; return DUR.guard * 1000; }
    if (kind === 'heal') { this.fx.ring = { side, t: 0 }; return DUR.heal * 1000; }
    f.anim = { kind, t: 0 };
    if (kind === 'hit') this._burst(side, opts.color);
    // penonton: pendukung penyerang bersorak saat kena / lawan tumbang, pendukung sendiri saat masuk & menang
    if (kind === 'hit' || kind === 'faint') this.arena.cheer(1 - side, kind === 'faint' ? 1.5 : 1);
    else if (kind === 'in' || kind === 'cheer') this.arena.cheer(side, kind === 'cheer' ? 1.3 : 0.7);
    return (DUR[kind] || 0.4) * 1000;
  }

  _burst(side, color = '#FFFFFF') {
    const f = this.fighters[side];
    this.sparkMat.color.set(color);
    this.sparks.forEach((s, i) => {
      const a = (i / this.sparks.length) * Math.PI * 2;
      s.position.set(0, 0.3 + f.height * 0.55, SIDE_Z[side]);
      s.userData.v.set(Math.cos(a) * (2 + (i % 3)), 2.5 + (i % 4) * 0.9, Math.sin(a) * (2 + (i % 2)));
      s.userData.life = 0.45;
      s.visible = true;
    });
  }

  /** Titik di atas kepala petarung (posisi dunia) untuk angka damage / label di layar. */
  anchor(side, out = new THREE.Vector3()) {
    const f = this.fighters[side];
    out.set(ARENA.x, 0.3 + (f ? f.height : TARGET_HEIGHT) + 0.5, ARENA.z + SIDE_Z[side]);
    return out;
  }

  update(dt, secTime) {
    if (!this.active) return;
    for (let side = 0; side < 2; side++) {
      const f = this.fighters[side];
      if (!f) continue;
      const m = f.mesh;
      const dir = side === 0 ? -1 : 1; // arah ke lawan di sumbu z lokal
      let x = 0, y = 0.3, z = SIDE_Z[side], scale = f.scale, tilt = 0, visible = !f.hidden;
      const a = f.anim;
      if (a) {
        a.t += dt;
        const k = Math.min(1, a.t / DUR[a.kind]);
        if (a.kind === 'attack') {
          const s = Math.sin(Math.PI * k);
          z += dir * s * (PAD_Z * 2 - 4.2);
          y += s * 0.7;
        } else if (a.kind === 'hit') {
          x = Math.sin(a.t * 60) * 0.22 * (1 - k);
          z -= dir * Math.sin(Math.PI * k) * 0.7;
          visible = Math.floor(a.t * 18) % 2 === 0; // kedip
        } else if (a.kind === 'miss') {
          x = Math.sin(Math.PI * k) * 1.6;
        } else if (a.kind === 'faint') {
          tilt = (Math.PI / 2) * Math.min(1, k * 1.6);
          y -= k * 0.4;
          scale *= 1 - Math.max(0, k - 0.6) / 0.4;
        } else if (a.kind === 'in') {
          const o = 1 + 0.25 * Math.sin(Math.PI * k); // membesar sedikit lalu pas
          scale *= k * o;
          y += (1 - k) * 2;
        } else if (a.kind === 'out') {
          scale *= 1 - k;
        } else if (a.kind === 'cheer') {
          y += Math.abs(Math.sin(a.t * 9)) * 0.9;
        }
        if (k >= 1) {
          if (a.kind === 'faint' || a.kind === 'out') f.hidden = true;
          f.anim = null;
          visible = !f.hidden;
        }
      }
      m.position.set(x, y, z);
      m.rotation.set(0, FACE[side], tilt);
      m.scale.setScalar(Math.max(0.0001, scale));
      m.visible = visible;
      if (f.inst && visible) animateAnimal(f.inst, secTime + side * 1.7, IDLE);
    }
    // perisai Guard: kotak biru transparan yang berdenyut
    const sh = this.fx.shield;
    if (sh) {
      sh.t += dt;
      const f = this.fighters[sh.side];
      const k = sh.t / DUR.guard;
      if (!f || k >= 1) { this.fx.shield = null; this.shield.visible = false; } else {
        const s = f.height * (1.15 + 0.08 * Math.sin(sh.t * 20));
        this.shield.visible = true;
        this.shield.scale.set(s, s, s);
        this.shield.position.set(0, 0.3 + f.height / 2, SIDE_Z[sh.side]);
        this.shield.material.opacity = 0.4 * (1 - k * k);
      }
    }
    // cincin pulih: naik dari kaki ke kepala
    const rg = this.fx.ring;
    if (rg) {
      rg.t += dt;
      const f = this.fighters[rg.side];
      const k = rg.t / DUR.heal;
      if (!f || k >= 1) { this.fx.ring = null; this.ring.visible = false; } else {
        this.ring.visible = true;
        this.ring.scale.setScalar(f.height * 0.55);
        this.ring.position.set(0, 0.4 + f.height * k, SIDE_Z[rg.side]);
        this.ring.material.opacity = 0.9 * (1 - k);
      }
    }
    for (const s of this.sparks) {
      if (!s.visible) continue;
      s.userData.life -= dt;
      if (s.userData.life <= 0) { s.visible = false; continue; }
      s.userData.v.y -= 14 * dt;
      s.position.addScaledVector(s.userData.v, dt);
      s.scale.setScalar(Math.max(0.1, s.userData.life / 0.45));
    }
  }
}
