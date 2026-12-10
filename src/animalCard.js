// Zoo Toss — kartu hewan (sejak 0.29.0): kartu koleksi bergaya Zoo Toss untuk SEMUA hewan pemain, bisa disimpan
// sebagai PNG atau dibagikan. Desainnya milik Zoo Toss sendiri (Chunky Voxel: garis navy tebal, panel krem, bingkai
// warna kelangkaan); sengaja tidak meniru tata letak kartu game lain.
//
// Semua digambar di browser pemain: render 3D hewan (dengan warna mutasinya) di renderer kecil di luar layar, lalu
// kartu di <canvas> 750 × 1050 (rasio kartu remi 2,5 : 3,5). Tidak ada server atau penyimpanan yang terlibat.
import * as THREE from 'three';
import { buildVoxelAnimal } from './voxelAnimals.js';
import { ELEMENTS } from './battleRules.js';
import { MUTATION_DATA } from './gameData.js';
import { glyph } from './battleIcons.js';
import { RARITY_STYLE, cardData, cardSerial, cardFileName } from './cardData.js';

export { RARITY_STYLE, cardData, cardSerial, cardFileName };

export const CARD_W = 750;
export const CARD_H = 1050;
const ART = 600; // ukuran render 3D (px)

const INK = '#1B2233';
const CREAM = '#FFF4DC';
const CREAM_D = '#F2DFB8';
const MUTED = '#5E6B78';
const TITLE = '"Luckiest Guy", "Fredoka", system-ui, sans-serif';
const UI = '"Fredoka", system-ui, sans-serif';
const RAINBOW = ['#FF4B4B', '#FF9F1A', '#FFE14A', '#3CCB5A', '#2F8CFF', '#A24BFF'];

// ---------------------------------------------------------------- render 3D hewan
let three = null;
function initThree() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(ART, ART);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#D6ECFF', '#D8CFA8', 1.5));
  const sun = new THREE.DirectionalLight('#FFF7E6', 2.3);
  sun.position.set(0.6, 1, 1.2);
  scene.add(sun);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 100);
  three = { renderer, scene, camera };
}

/** Hewan (id + mutasi) dari 3/4 depan, latar transparan. @returns {HTMLCanvasElement} salinan gambar */
function renderArt(id, mutation) {
  if (!three) initThree();
  const { renderer, scene, camera } = three;
  const g = buildVoxelAnimal(id, null, mutation || 'Normal');
  g.rotation.y = -Math.PI / 5;
  scene.add(g);
  const box = new THREE.Box3().setFromObject(g);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const half = Math.max(size.x, size.y, size.z) * 0.74; // ruang untuk lingkaran mutasi di atas kepala
  camera.left = -half; camera.right = half; camera.top = half; camera.bottom = -half;
  camera.position.set(center.x + 6, center.y + 4, center.z + 10);
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  scene.remove(g);
  const copy = document.createElement('canvas');
  copy.width = ART; copy.height = ART;
  copy.getContext('2d').drawImage(renderer.domElement, 0, 0);
  return copy;
}

// ---------------------------------------------------------------- latar gambar & hologram
/** Rata-rata warna hewan di gambar (piksel yang tidak transparan) sebagai HSL. */
function artHsl(art) {
  const { data } = art.getContext('2d').getImageData(0, 0, art.width, art.height);
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < data.length; i += 4 * 7) {
    if (data[i + 3] < 200) continue;
    r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
  }
  if (!n) return { h: 205, s: 0, l: 0.5 };
  r /= n * 255; g /= n * 255; b /= n * 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return { h: 205, s: 0, l };
  const sat = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return { h, s: sat, l };
}
/** Latar jendela gambar yang kontras dengan hewan: warna pastel di seberang roda warna (hewan abu/putih: biru langit). */
function backdropFor(art) {
  const { h, s, l } = artHsl(art);
  const bh = s < 0.18 ? 205 : (h + 180) % 360;
  // hewan terang (putih / pastel): latar lebih gelap & pekat supaya tetap kontras
  if (l > 0.66) return { inner: `hsl(${bh} 70% 74%)`, outer: `hsl(${bh} 60% 54%)`, floor: `hsl(${bh} 50% 28%)` };
  return { inner: `hsl(${bh} 80% 91%)`, outer: `hsl(${bh} 62% 76%)`, floor: `hsl(${bh} 45% 38%)` };
}
/** Hologram bagian belakang (Legendary & Mythic): kilau pelangi diagonal di latar, di belakang hewan. */
function drawHoloFoil(ctx, x, y, w, h) {
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.7;
  const foil = ctx.createLinearGradient(x, y + h, x + w, y);
  const hues = ['#FF5FA2', '#FFD25F', '#7CFFB2', '#5FD4FF', '#B57CFF', '#FF5FA2', '#FFD25F', '#7CFFB2'];
  hues.forEach((c, i) => foil.addColorStop(i / (hues.length - 1), c));
  ctx.fillStyle = foil;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}
/** Hologram bagian depan: garis cahaya tipis dan bintang kecil di atas hewan (tipis, supaya hewan tetap jelas). */
function drawHologram(ctx, x, y, w, h, seed) {
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = 0.12;
  ctx.strokeStyle = '#fff';
  for (const [off, lw] of [[0.28, 46], [0.46, 16], [0.7, 30]]) {
    ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(x + w * off - h * 0.6, y + h); ctx.lineTo(x + w * off + h * 0.6, y); ctx.stroke();
  }
  ctx.globalAlpha = 0.75;
  ctx.fillStyle = '#fff';
  let r = seed >>> 0;
  const rnd = () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };
  for (let i = 0; i < 14; i++) {
    const sx = x + 20 + rnd() * (w - 40), sy = y + 20 + rnd() * (h - 40), k = 5 + rnd() * 9;
    ctx.beginPath();
    ctx.moveTo(sx, sy - k); ctx.quadraticCurveTo(sx, sy, sx + k, sy); ctx.quadraticCurveTo(sx, sy, sx, sy + k);
    ctx.quadraticCurveTo(sx, sy, sx - k, sy); ctx.quadraticCurveTo(sx, sy, sx, sy - k); ctx.fill();
  }
  ctx.restore();
}
const seedOf = (str) => { let h = 2166136261; for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

/** Pecah teks jadi maks. `maxLines` baris selebar maxW (font sudah diset). */
function wrapLines(ctx, text, maxW, maxLines = 2) {
  const words = String(text).split(' ');
  const lines = [];
  let cur = '';
  for (const wd of words) {
    const t = cur ? `${cur} ${wd}` : wd;
    if (ctx.measureText(t).width <= maxW || !cur) cur = t;
    else { lines.push(cur); cur = wd; }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] += '…'; }
  return lines;
}

// ---------------------------------------------------------------- foto profil 1:1 (Champion yang sudah jadi NFT)
export const PFP = 1080;
/** Close-up wajah: kamera ortografis dibingkai ke kepala hewan (atau bagian atas-depan tubuh kalau tak ada part kepala). */
function renderPortrait(id, mutation) {
  if (!three) initThree();
  const { renderer, scene, camera } = three;
  const g = buildVoxelAnimal(id, null, mutation || 'Normal');
  g.rotation.y = -Math.PI / 7;
  scene.add(g);
  g.updateMatrixWorld(true);
  const parts = g.userData.animalInstance?.parts || {};
  const heads = ['head', 'headL', 'headC', 'headR'].map((n) => parts[n]).filter(Boolean);
  const full = new THREE.Box3().setFromObject(g);
  let box;
  if (heads.length) { box = new THREE.Box3(); heads.forEach((h) => box.expandByObject(h)); }
  else {
    const fs = full.getSize(new THREE.Vector3());
    box = full.clone(); box.min.y = full.max.y - fs.y * 0.55; box.min.z = full.max.z - fs.z * 0.6;
  }
  // ikut sertakan yang ada tepat di atas kepala (lingkaran mutasi, mahkota, tanduk)
  const hs = box.getSize(new THREE.Vector3());
  box.max.y = Math.max(box.max.y, Math.min(full.max.y, box.max.y + hs.y * 0.9));
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const half = Math.max(size.x, size.y, size.z) * 0.78;
  center.y -= half * 0.08; // kepala sedikit di atas tengah, leher/badan terlihat di bawah
  camera.left = -half; camera.right = half; camera.top = half; camera.bottom = -half;
  camera.position.set(center.x + 3.5, center.y + 1.6, center.z + 10);
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  renderer.setSize(PFP, PFP);
  renderer.render(scene, camera);
  scene.remove(g);
  const copy = document.createElement('canvas');
  copy.width = PFP; copy.height = PFP;
  copy.getContext('2d').drawImage(renderer.domElement, 0, 0);
  renderer.setSize(ART, ART);
  return copy;
}

/** Gambar profil 1080 × 1080: wajah hewan di latar kontras (sinar, hologram untuk Legendary/Mythic). @returns {Promise<HTMLCanvasElement>} */
export async function drawAnimalPortrait(animal, info = {}) {
  const d = cardData(animal, info);
  if (!d) throw new Error('unknown animal');
  await document.fonts?.load(`40px ${TITLE}`)?.catch?.(() => {});
  const art = renderPortrait(d.id, d.mutation);
  const back = backdropFor(art);
  const holo = d.rarity === 'Legendary' || d.rarity === 'Mythic';
  const cv = document.createElement('canvas');
  cv.width = PFP; cv.height = PFP;
  const ctx = cv.getContext('2d');
  const bg = ctx.createRadialGradient(PFP / 2, PFP * 0.42, 60, PFP / 2, PFP / 2, PFP * 0.72);
  bg.addColorStop(0, back.inner);
  bg.addColorStop(1, back.outer);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, PFP, PFP);
  ctx.save();
  ctx.translate(PFP / 2, PFP * 0.45);
  ctx.globalAlpha = 0.2;
  ctx.fillStyle = '#fff';
  for (let i = 0; i < 18; i++) {
    ctx.rotate(Math.PI / 9);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-70, -PFP); ctx.lineTo(70, -PFP); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  if (holo) drawHoloFoil(ctx, 0, 0, PFP, PFP);
  ctx.drawImage(art, 0, 0, PFP, PFP);
  if (holo) drawHologram(ctx, 0, 0, PFP, PFP, seedOf(d.serial));
  // tanda kecil di pojok (ikut terpotong kalau foto dibuat bulat)
  ctx.textAlign = 'right';
  ctx.font = `400 30px ${TITLE}`;
  ctx.globalAlpha = 0.85;
  outlined(ctx, d.nftToken ? `ZOO TOSS #${d.nftToken}` : 'ZOO TOSS', PFP - 36, PFP - 34, '#ffffff', 7);
  ctx.globalAlpha = 1;
  return cv;
}

// ---------------------------------------------------------------- bantuan gambar
/** Ikon SVG Zoo Toss (battleIcons.glyph) sebagai gambar. */
function glyphImage(kind, size, fill = '#fff') {
  const svg = glyph(kind, fill).replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" `);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return img.decode().then(() => img, () => null);
}

function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Kotak "chunky": isi, garis navy, dan bayangan bawah navy (gaya tombol Zoo Toss). */
function chunky(ctx, x, y, w, h, r, fill, { shadow = 6, line = 5 } = {}) {
  if (shadow) { rrect(ctx, x, y + shadow, w, h, r); ctx.fillStyle = INK; ctx.fill(); }
  rrect(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = line;
  ctx.strokeStyle = INK;
  ctx.stroke();
}

/** Teks satu baris yang mengecil sampai muat di maxW. @returns {number} ukuran font yang dipakai */
function fitFont(ctx, text, family, size, maxW, min = 14, weight = '') {
  const font = (px) => `${weight ? `${weight} ` : ''}${px}px ${family}`;
  let s = size;
  for (; s > min; s -= 2) {
    ctx.font = font(s);
    if (ctx.measureText(text).width <= maxW) break;
  }
  ctx.font = font(s);
  return s;
}

/** Teks bergaris navy (judul Zoo Toss). fill boleh gradient. */
function outlined(ctx, text, x, y, fill, line) {
  ctx.lineJoin = 'round';
  ctx.lineWidth = line;
  ctx.strokeStyle = INK;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

function mix(hex, other, t) {
  const a = new THREE.Color(hex), b = new THREE.Color(other);
  return `#${a.lerp(b, t).getHexString()}`;
}

// ---------------------------------------------------------------- kartu
/**
 * Gambar kartu seekor hewan milik pemain.
 * @param {{ id, mutation, uid }} animal
 * @param {{ wins?: number, nftToken?: number|null, owner?: string }} info
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function drawAnimalCard(animal, info = {}) {
  const d = cardData(animal, info);
  if (!d) throw new Error('unknown animal');
  await Promise.all([document.fonts?.load(`40px ${TITLE}`), document.fonts?.load(`600 24px ${UI}`)].map((p) => p?.catch?.(() => {})));
  const icons = {};
  await Promise.all([d.element, ...d.moves.map((m) => m.icon), 'heart', 'paw', 'bolt'].map(async (k) => { icons[k] = await glyphImage(k, 96); }));
  const art = renderArt(d.id, d.mutation);

  const cv = document.createElement('canvas');
  cv.width = CARD_W; cv.height = CARD_H;
  const ctx = cv.getContext('2d');
  const R = RARITY_STYLE[d.rarity];
  const el = ELEMENTS[d.element]?.color || '#64748B';
  ctx.textBaseline = 'alphabetic';

  // --- bingkai kelangkaan (navy luar, warna kelangkaan, garis miring halus)
  rrect(ctx, 0, 0, CARD_W, CARD_H, 44);
  ctx.fillStyle = INK;
  ctx.fill();
  rrect(ctx, 10, 10, CARD_W - 20, CARD_H - 20, 36);
  const frame = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
  if (d.mutation === 'Rainbow') RAINBOW.forEach((c, i) => frame.addColorStop(i / (RAINBOW.length - 1), c));
  else { frame.addColorStop(0, mix(R.c, '#ffffff', 0.25)); frame.addColorStop(1, R.d); }
  ctx.fillStyle = frame;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.globalAlpha = 0.12;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 14;
  for (let x = -CARD_H; x < CARD_W; x += 46) { ctx.beginPath(); ctx.moveTo(x, CARD_H); ctx.lineTo(x + CARD_H, 0); ctx.stroke(); }
  ctx.restore();

  // --- panel krem
  chunky(ctx, 30, 30, CARD_W - 60, CARD_H - 60, 26, CREAM, { shadow: 0, line: 6 });

  // --- judul: nama (warna mutasi) + badge elemen
  const nameText = d.name.toUpperCase();
  const nameSize = fitFont(ctx, nameText, TITLE, 58, CARD_W - 210);
  let nameFill = '#ffffff';
  if (d.mutation === 'Rainbow') {
    const w = ctx.measureText(nameText).width;
    nameFill = ctx.createLinearGradient(62, 0, 62 + w, 0);
    RAINBOW.forEach((c, i) => nameFill.addColorStop(i / (RAINBOW.length - 1), c));
  } else if (d.mutation !== 'Normal') nameFill = MUTATION_DATA[d.mutation]?.color || '#ffffff';
  ctx.textAlign = 'left';
  outlined(ctx, nameText, 62, 122, nameFill, Math.max(8, nameSize * 0.2));
  // badge elemen (lebih kecil, sejajar dengan nama)
  const bx = CARD_W - 92, by = 102, br = 32;
  ctx.beginPath(); ctx.arc(bx, by + 4, br, 0, Math.PI * 2); ctx.fillStyle = INK; ctx.fill();
  ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fillStyle = el; ctx.fill();
  ctx.lineWidth = 5; ctx.strokeStyle = INK; ctx.stroke();
  if (icons[d.element]) ctx.drawImage(icons[d.element], bx - 22, by - 22, 44, 44);

  // --- jendela gambar
  const ax = 60, ay = 170, aw = CARD_W - 120, ah = 450;
  const back = backdropFor(art);
  const holo = d.rarity === 'Legendary' || d.rarity === 'Mythic';
  chunky(ctx, ax, ay, aw, ah, 22, '#fff', { shadow: 0, line: 6 });
  ctx.save();
  rrect(ctx, ax + 3, ay + 3, aw - 6, ah - 6, 20);
  ctx.clip();
  const bg = ctx.createRadialGradient(ax + aw / 2, ay + ah * 0.45, 30, ax + aw / 2, ay + ah / 2, aw * 0.75);
  bg.addColorStop(0, back.inner);
  bg.addColorStop(1, back.outer);
  ctx.fillStyle = bg;
  ctx.fillRect(ax, ay, aw, ah);
  // sinar untuk Legendary / Mythic / Champion / mutasi
  if (d.rarity === 'Legendary' || d.rarity === 'Mythic' || d.champion || d.mutation !== 'Normal') {
    ctx.save();
    ctx.translate(ax + aw / 2, ay + ah * 0.5);
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = '#fff';
    for (let i = 0; i < 16; i++) {
      ctx.rotate(Math.PI / 8);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-40, -600); ctx.lineTo(40, -600); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  // lantai & bayangan
  ctx.fillStyle = back.floor;
  ctx.globalAlpha = 0.2;
  ctx.beginPath(); ctx.ellipse(ax + aw / 2, ay + ah - 62, 190, 34, 0, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  if (holo) drawHoloFoil(ctx, ax, ay, aw, ah);
  ctx.drawImage(art, ax + aw / 2 - 275, ay + ah / 2 - 290, 550, 550);
  if (holo) drawHologram(ctx, ax, ay, aw, ah, seedOf(d.serial));
  ctx.restore();
  ctx.lineWidth = 6; ctx.strokeStyle = INK;
  rrect(ctx, ax, ay, aw, ah, 22); ctx.stroke();

  // pita kelangkaan di tepi bawah jendela
  const rTxt = d.rarity.toUpperCase();
  ctx.font = `30px ${TITLE}`;
  const rw = ctx.measureText(rTxt).width + 56;
  chunky(ctx, CARD_W / 2 - rw / 2, ay + ah - 26, rw, 52, 26, R.c, { shadow: 5, line: 5 });
  ctx.textAlign = 'center';
  outlined(ctx, rTxt, CARD_W / 2, ay + ah + 11, '#fff', 7);

  // --- statistik
  const sy = 668, sw = (CARD_W - 120 - 2 * 18) / 3;
  [['HP', d.hp, '#3CCB5A'], ['ATK', d.atk, '#FF7A1A'], ['SPD', d.spd, '#2F8CFF']].forEach(([label, v, c], i) => {
    const x = 60 + i * (sw + 18);
    chunky(ctx, x, sy, sw, 96, 18, '#fff', { shadow: 5, line: 5 });
    rrect(ctx, x + 2.5, sy + 2.5, sw - 5, 30, [16, 16, 0, 0]);
    ctx.fillStyle = c; ctx.fill();
    ctx.textAlign = 'center';
    ctx.font = `22px ${TITLE}`;
    outlined(ctx, label, x + sw / 2, sy + 26, '#fff', 5);
    ctx.font = `44px ${TITLE}`;
    ctx.fillStyle = INK;
    ctx.fillText(String(v), x + sw / 2, sy + 80);
  });

  // --- jurus: dua kotak berdampingan (ikon + nama + jumlah pakai ×N di atas, keterangan satu baris di bawah)
  const mw = (CARD_W - 120 - 18) / 2, mh = 104, my = 790;
  d.moves.forEach((m, i) => {
    const x = 60 + i * (mw + 18);
    chunky(ctx, x, my, mw, mh, 16, CREAM_D, { shadow: 0, line: 4 });
    chunky(ctx, x + 10, my + 10, 46, 46, 12, m.color, { shadow: 0, line: 4 });
    if (icons[m.icon]) ctx.drawImage(icons[m.icon], x + 15, my + 15, 36, 36);
    const uses = m.uses ? `×${m.uses}` : '';
    ctx.textAlign = 'right';
    ctx.font = `400 28px ${TITLE}`;
    ctx.fillStyle = INK;
    if (uses) ctx.fillText(uses, x + mw - 14, my + 43);
    const usesW = uses ? ctx.measureText(uses).width + 10 : 0;
    ctx.textAlign = 'left';
    fitFont(ctx, m.name.toUpperCase(), TITLE, 26, mw - 82 - usesW, 16);
    ctx.fillStyle = INK;
    ctx.fillText(m.name.toUpperCase(), x + 68, my + 43);
    fitFont(ctx, m.desc, UI, 19, mw - 24, 14, 500);
    ctx.fillStyle = MUTED;
    ctx.fillText(m.desc, x + 12, my + 86);
  });

  // --- kaki kartu: pemilik, nomor seri, NFT
  const fy = 966;
  ctx.textAlign = 'right';
  const ownerTxt = `Owner: ${d.owner}`;
  fitFont(ctx, ownerTxt, UI, 24, 300, 14, 600);
  ctx.fillStyle = INK;
  ctx.fillText(ownerTxt, CARD_W - 60, fy - 4);
  ctx.font = `600 20px ${UI}`;
  ctx.fillStyle = MUTED;
  ctx.fillText(d.nftToken ? `NFT #${d.nftToken} · Base Sepolia · ${d.serial}` : `Preview · not an NFT · No. ${d.serial}`, CARD_W - 60, fy + 26);

  // logo kecil di bingkai bawah
  ctx.textAlign = 'center';
  ctx.font = `24px ${TITLE}`;
  outlined(ctx, 'ZOO TOSS', CARD_W / 2, CARD_H - 8, '#fff', 6);
  return cv;
}

// ---------------------------------------------------------------- bagian belakang kartu
/** Belakang kartu, sama untuk semua kartu: marmer cair ungu-hijau dengan tulisan ZOO TOSS vertikal.
 *  Didesain di Figma (file "Zoo Toss · Card back"), diekspor 750×1050. Kilau hologramnya lapisan CSS di main.js/style.css. */
export const CARD_BACK_URL = `${import.meta.env.BASE_URL}images/card-back.webp`;

/** PNG kartu. @returns {Promise<Blob>} */
export function cardBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png failed'))), 'image/png'));
}
