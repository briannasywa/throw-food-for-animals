// Zoo Toss — panggung battle 3D (sejak 0.25.0).
//
// Arena voxel permanen di belakang kandang, di tengah courtyard bagian belakang. Selama battle, hewan aktif tiap sisi berdiri berhadapan:
// sisi 0 (pemain) dekat kamera membelakangi layar, sisi 1 (lawan) di seberang menghadap kamera. Modul ini hanya
// tampilan: jalannya battle dihitung aturan game (src/battleRules.js, server di mode online) dan main.js memutar
// kejadiannya lewat anim() / swap().
import * as THREE from 'three';
import { ChunkBatcher } from './chunkBatcher.js';
import { buildVoxelAnimal, animateAnimal, ANIMAL_SPECS, specHeight, specFootprint } from './voxelAnimals.js';
import { ARENA, BattleArena, lineup as LINEUP, attachBattleCamCull } from './battleArena.js';

// Pusat & ukuran arena sejak 0.28.0 didefinisikan di battleArena.js (stadion di sekeliling lantai ini)
export { ARENA };
const PAD_Z = 6.4;                       // jarak pad tiap sisi dari garis tengah
const SIDE_Z = [PAD_Z, -PAD_Z];          // z lokal: pemain di depan (dekat kamera), lawan di belakang
const FACE = [Math.PI, 0];               // model menghadap +Z; pemain menghadap lawan (−Z)
const TARGET_HEIGHT = 4.2;               // tinggi petarung di arena (hewan raksasa sedikit lebih besar)
const MAX_WIDTH = 6.0;                   // lebar jejak maksimum (hewan pendek & lebar tidak membesar melewati pad)
const IDLE = { walking: false };
const C = {
  ink: '#1B2233', cream: '#FFF4DC', sand: '#F2D9A6', sandD: '#E3C489', white: '#FFFFFF',
  blue: '#2F8CFF', blueD: '#1A4F99', red: '#FF4B4B', redD: '#C23030', orange: '#FF7A1A', yellow: '#FFC21A', wood: '#8B5A2B',
};

const DUR = { attack: 0.45, hit: 0.36, miss: 0.36, faint: 0.9, in: 0.38, out: 0.24, guard: 0.7, heal: 0.7, cheer: 1.6, pop: 0.42 };
// Gaya serangan (0.28.0, A3): durasi total & saat kena (bagian dari durasi). Ancang-ancang (squash) dulu, lalu menerjang.
const ATK = {
  strike: { dur: 0.5, wind: 0.3, impact: 0.65 },
  element: { dur: 0.62, wind: 0.32, impact: 0.86 }, // hewan diam di pad, proyektil warna elemen terbang ke lawan
  smash: { dur: 0.8, wind: 0.25, impact: 0.625 },   // lompat tinggi sambil berputar, menghantam lawan
  dash: { dur: 0.32, wind: 0, impact: 0.5 },        // terjangan kilat tanpa ancang-ancang
};
const LINEUP_SCALE = 0.72;                // hewan line up sedikit lebih kecil supaya 3 hewan muat berjajar

/** Waktu (ms) dari awal serangan sampai kena, untuk gaya ini. */
export const impactMs = (style = 'strike') => { const a = ATK[style] || ATK.strike; return a.dur * a.impact * 1000; };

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
    this.fx = { shield: null, ring: null, proj: null }; // { side, t }
    // Proyektil jurus elemen: balok berwarna elemen + 3 balok jejak (dipakai ulang)
    const projGeo = new THREE.BoxGeometry(1, 1, 1);
    this.projMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.proj = Array.from({ length: 4 }, (_, i) => {
      const m = new THREE.Mesh(projGeo, this.projMat);
      m.scale.setScalar([1.1, 0.7, 0.5, 0.35][i]);
      m.visible = false;
      this.group.add(m);
      return m;
    });
    this.lineup = []; // hewan line up intro: { mesh, inst, scale, height, side, i, t, shown }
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

  /** Lantai arena: dua sisi pasir, garis tengah, tiang bendera (papan VS diganti papan skor stadion; pad warna dihapus 0.28.0). */
  buildArena() {
    const b = new ChunkBatcher(1000);
    const box = (c, w, h, d, x, y, z) => b.box('solid', c, w, h, d, x, y, z);
    const { w, d } = ARENA;
    box(C.ink, w + 0.8, 0.16, d + 0.8, 0, 0.08, 0);          // bingkai gelap
    box(C.sand, w, 0.2, d / 2, 0, 0.12, d / 4);              // sisi pemain
    box(C.sandD, w, 0.2, d / 2, 0, 0.12, -d / 4);            // sisi lawan
    box(C.white, w, 0.06, 0.4, 0, 0.23, 0);                  // garis tengah
    b.build(this.group, 'arena-static');
    // tiang bendera di empat sudut dipisah ke grup sendiri dengan shader camera-cull agar tidak menghalangi shot battle
    const bf = new ChunkBatcher(1000);
    const fbox = (c, w, h, d, x, y, z) => bf.box('solid', c, w, h, d, x, y, z);
    for (const sx of [-1, 1]) {
      for (const [sz, c] of [[1, C.blue], [-1, C.red]]) {
        const x = sx * (w / 2 - 0.6), z = sz * (d / 2 - 0.6);
        fbox(C.wood, 0.6, 6.6, 0.6, x, 3.3, z);
        fbox(C.ink, 0.85, 0.35, 0.85, x, 6.75, z);
        fbox(c, 0.18, 2.0, 3.0, x, 5.5, z - sz * 1.75);
      }
    }
    const flagGroup = new THREE.Group();
    flagGroup.name = 'arena-flags';
    bf.build(flagGroup, 'arena-flags');
    flagGroup.traverse((o) => {
      if (o.isMesh && o.material) {
        o.material = attachBattleCamCull(o.material.clone());
        o.receiveShadow = true;
      }
    });
    this.group.add(flagGroup);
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
    this.clearLineup();
    this.proj.forEach((m) => { m.visible = false; });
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
    if (kind === 'attack') {
      const st = ATK[opts.style] ? opts.style : 'strike';
      f.anim = { kind, t: 0, style: st, dur: ATK[st].dur };
      if (st === 'element') this.fx.proj = { side, t: -ATK.element.dur * ATK.element.wind, dur: ATK.element.dur * (ATK.element.impact - ATK.element.wind) };
      if (st === 'element') this.projMat.color.set(opts.color || '#FFFFFF');
      return ATK[st].dur * 1000;
    }
    f.anim = { kind, t: 0 };
    if (kind === 'hit' || kind === 'miss') { this.fx.proj = null; this.proj.forEach((m) => { m.visible = false; }); } // proyektil sampai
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

  // ---------- Intro: line up 3 hewan tiap tim (posisi dari battleArena.js) ----------
  /** Siapkan hewan line up (belum tampil). teams = [[hewan sisi 0…], [hewan sisi 1…]], indeks 0 = lead. */
  showLineup(teams) {
    this.clearLineup();
    teams.forEach((team, side) => team.slice(0, 3).forEach((a, i) => {
      const f = this._build(a);
      const p = LINEUP[side][i];
      f.scale *= LINEUP_SCALE;
      f.height *= LINEUP_SCALE;
      f.side = side; f.i = i; f.t = 0; f.shown = false;
      f.base = new THREE.Vector3(p.x - ARENA.x, p.y, p.z - ARENA.z);
      f.mesh.position.copy(f.base);
      f.mesh.rotation.set(0, p.rotY, 0);
      f.mesh.visible = false;
      this.group.add(f.mesh);
      this.lineup.push(f);
    }));
  }

  /** Hewan line up ini muncul (pop + loncat kecil). */
  popLineup(side, i) {
    const f = this.lineup.find((x) => x.side === side && x.i === i);
    if (f) { f.shown = true; f.t = 0; this.arena.cheer(side, 0.6); }
  }

  /** Titik di atas kepala hewan line up (posisi dunia), untuk label nama. null kalau belum tampil. */
  lineupAnchor(side, i, out = new THREE.Vector3()) {
    const f = this.lineup.find((x) => x.side === side && x.i === i);
    if (!f?.shown) return null;
    return out.set(ARENA.x + f.base.x, f.base.y + f.height + 0.35, ARENA.z + f.base.z);
  }

  clearLineup() {
    this.lineup.forEach((f) => this.group.remove(f.mesh));
    this.lineup = [];
  }

  /** Petarung di pad disembunyikan (selama intro) atau masuk ke arena. */
  hideFighters() { this.fighters.forEach((f) => { if (f) { f.hidden = true; f.anim = null; } }); }
  enterFighters() { [0, 1].forEach((side) => { const f = this.fighters[side]; if (f) { f.hidden = false; this.anim(side, 'in'); } }); }

  /**
   * Bidikan kamera sinematik (posisi dunia) untuk satu sisi. name:
   *  'act'    = dekat & rendah ke hewan sisi ini dari depan-samping (ancang-ancang, Guard, Breather)
   *  'hero'   = rendah dari belakang bahu hewan sisi ini, membidik lawannya (jurus elemen)
   *  'target' = close-up medium hewan sisi ini (kena / meleset)
   *  'low'    = dolly rendah ke hewan sisi ini (tumbang)
   *  'keeper' = medium zookeeper pemain (memberi perintah)
   *  'orbit'  = mengitari zookeeper pemain, opts.ang (radian) (selebrasi menang)
   * Di layar potret kamera mundur searah pandang, sama seperti cameraShot().
   */
  shot(name, side = 0, aspect = 1, opts = {}) {
    const back = aspect < 1 ? Math.min(2.2, 1 / Math.max(0.42, aspect)) : 1;
    const f = this.fighters[side];
    const h = f ? f.height : TARGET_HEIGHT;
    const z = SIDE_Z[side];
    const sgn = side === 0 ? -1 : 1; // sisi 0 dilihat dari arah −z, sisi 1 dari arah +z
    const k = this.trainerSpot();
    const kx = k.x - ARENA.x, kz = k.z - ARENA.z;
    let p, l;
    if (name === 'act') { p = [-5.2 * sgn, 1.6 + h * 0.25, z + 7.2 * sgn]; l = [0, h * 0.5, z]; }
    else if (name === 'hero') { p = [3.6 * sgn, 2.2 + h * 0.2, z - 7 * sgn]; l = [0, 2.4, SIDE_Z[1 - side]]; }
    else if (name === 'target') { p = [7.4 * sgn, 2 + h * 0.6, z + 9.2 * sgn]; l = [0, h * 0.5, z]; }
    else if (name === 'low') { p = [8.5 * sgn, 1.1, z + 9.5 * sgn]; l = [0, h * 0.35, z]; }
    else if (name === 'keeper') { p = [kx + 4.6, 3.2, kz - 5.2]; l = [kx, 2.0, kz]; }
    else if (name === 'orbit') {
      const a = opts.ang || 0;
      p = [kx + Math.sin(a) * 7.5, 3.4, kz + Math.cos(a) * 7.5]; l = [kx, 2.1, kz];
    } else return this.cameraShot(aspect);
    const look = new THREE.Vector3(ARENA.x + l[0], l[1], ARENA.z + l[2]);
    const pos = new THREE.Vector3(ARENA.x + p[0], p[1], ARENA.z + p[2]).sub(look).multiplyScalar(back).add(look);
    return { pos, look };
  }

  update(dt, secTime) {
    if (!this.active) return;
    // hewan line up intro: pop (membesar melewati ukuran lalu pas) + loncat kecil, lalu bernapas
    for (const f of this.lineup) {
      if (!f.shown) { f.mesh.visible = false; continue; }
      f.t += dt;
      const k = Math.min(1, f.t / DUR.pop);
      const o = 1 + 0.3 * Math.sin(Math.PI * k);
      f.mesh.visible = true;
      f.mesh.scale.setScalar(Math.max(0.0001, f.scale * k * o));
      f.mesh.position.set(f.base.x, f.base.y + Math.sin(Math.PI * Math.min(1, f.t / 0.5)) * 1.2, f.base.z);
      if (f.inst) animateAnimal(f.inst, secTime + f.i * 0.9 + f.side * 2.3, IDLE);
    }
    for (let side = 0; side < 2; side++) {
      const f = this.fighters[side];
      if (!f) continue;
      const m = f.mesh;
      const dir = side === 0 ? -1 : 1; // arah ke lawan di sumbu z lokal
      let x = 0, y = 0.3, z = SIDE_Z[side], scale = f.scale, tilt = 0, spin = 0, squash = 0, visible = !f.hidden;
      const a = f.anim;
      if (a) {
        a.t += dt;
        const k = Math.min(1, a.t / (a.dur || DUR[a.kind]));
        if (a.kind === 'attack') {
          const g = ATK[a.style];
          const reach = PAD_Z * 2 - 4.2;
          if (k < g.wind) {
            // ancang-ancang: menunduk (squash) & mundur sedikit
            const w = Math.sin((Math.PI / 2) * (k / g.wind));
            squash = 0.2 * w;
            z -= dir * 0.6 * w;
          } else {
            const u = (k - g.wind) / (1 - g.wind);
            if (a.style === 'element') {
              y += Math.sin(Math.PI * Math.min(1, u * 1.6)) * 0.9; // loncat kecil saat melepas jurus
              squash = -0.12 * Math.sin(Math.PI * Math.min(1, u * 1.6));
            } else if (a.style === 'smash') {
              const s = Math.sin(Math.PI * u);
              z += dir * s * reach;
              y += u < 0.5 ? Math.sin(Math.PI * u * 2) * 4.2 : Math.sin(Math.PI * (u - 0.5) * 2) * 0.8;
              spin = u < 0.5 ? Math.PI * 2 * (u / 0.5) : 0;
            } else {
              const s = Math.sin(Math.PI * u);
              z += dir * s * reach;
              y += s * (a.style === 'dash' ? 0.25 : 0.7);
              squash = -0.15 * s; // meregang saat menerjang
            }
          }
        } else if (a.kind === 'hit') {
          x = Math.sin(a.t * 60) * 0.22 * (1 - k);
          z -= dir * Math.sin(Math.PI * k) * 0.9;
          squash = 0.22 * Math.sin(Math.PI * k);
          visible = Math.floor(a.t * 18) % 2 === 0; // kedip
        } else if (a.kind === 'miss') {
          x = Math.sin(Math.PI * k) * 1.6;
        } else if (a.kind === 'faint') {
          spin = Math.PI * 2 * Math.min(1, k * 1.4);
          tilt = (Math.PI / 2) * Math.max(0, Math.min(1, (k - 0.35) * 2.2));
          y += Math.sin(Math.PI * Math.min(1, k * 1.6)) * 0.8 - k * 0.4;
          scale *= 1 - Math.max(0, k - 0.7) / 0.3;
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
      m.rotation.set(0, FACE[side] + spin, tilt);
      const sc = Math.max(0.0001, scale);
      m.scale.set(sc * (1 + squash * 0.5), sc * (1 - squash), sc * (1 + squash * 0.5));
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
    // proyektil jurus elemen: dari penyerang ke lawan dengan lengkung, berputar, jejak 3 balok
    const pj = this.fx.proj;
    if (pj) {
      pj.t += dt;
      const from = this.fighters[pj.side], to = this.fighters[1 - pj.side];
      if (!from || !to || pj.t >= pj.dur) { this.fx.proj = null; this.proj.forEach((m) => { m.visible = false; }); } else {
        this.proj.forEach((m, i) => {
          const k = (pj.t - i * 0.035) / pj.dur;
          m.visible = k > 0 && pj.t > 0;
          if (!m.visible) return;
          const y0 = 0.3 + from.height * 0.6, y1 = 0.3 + to.height * 0.5;
          m.position.set(Math.sin(Math.PI * k) * 1.2, y0 + (y1 - y0) * k + Math.sin(Math.PI * k) * 2.2,
            SIDE_Z[pj.side] + (SIDE_Z[1 - pj.side] - SIDE_Z[pj.side]) * k);
          m.rotation.set(pj.t * 9, pj.t * 12, 0);
        });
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
