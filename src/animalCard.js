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
  await Promise.all([d.element, ...d.moves.map((m) => m.icon), 'trophy', 'crown', 'heart', 'paw', 'bolt'].map(async (k) => { icons[k] = await glyphImage(k, 96); }));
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
  const nameSize = fitFont(ctx, nameText, TITLE, 58, CARD_W - 250);
  let nameFill = '#ffffff';
  if (d.mutation === 'Rainbow') {
    const w = ctx.measureText(nameText).width;
    nameFill = ctx.createLinearGradient(62, 0, 62 + w, 0);
    RAINBOW.forEach((c, i) => nameFill.addColorStop(i / (RAINBOW.length - 1), c));
  } else if (d.mutation !== 'Normal') nameFill = MUTATION_DATA[d.mutation]?.color || '#ffffff';
  ctx.textAlign = 'left';
  outlined(ctx, nameText, 62, 110, nameFill, Math.max(8, nameSize * 0.2));
  ctx.font = `600 24px ${UI}`;
  ctx.fillStyle = MUTED;
  ctx.fillText(`${d.mutation === 'Normal' ? '' : `${d.mutation} · `}${d.elementName} · ${d.role}`, 64, 146);
  // badge elemen
  ctx.beginPath(); ctx.arc(CARD_W - 104, 96 + 5, 46, 0, Math.PI * 2); ctx.fillStyle = INK; ctx.fill();
  ctx.beginPath(); ctx.arc(CARD_W - 104, 96, 46, 0, Math.PI * 2); ctx.fillStyle = el; ctx.fill();
  ctx.lineWidth = 6; ctx.strokeStyle = INK; ctx.stroke();
  if (icons[d.element]) ctx.drawImage(icons[d.element], CARD_W - 104 - 32, 96 - 32, 64, 64);

  // --- jendela gambar
  const ax = 60, ay = 170, aw = CARD_W - 120, ah = 430;
  chunky(ctx, ax, ay, aw, ah, 22, '#fff', { shadow: 0, line: 6 });
  ctx.save();
  rrect(ctx, ax + 3, ay + 3, aw - 6, ah - 6, 20);
  ctx.clip();
  const bg = ctx.createRadialGradient(ax + aw / 2, ay + ah * 0.45, 30, ax + aw / 2, ay + ah / 2, aw * 0.75);
  bg.addColorStop(0, mix(el, '#ffffff', 0.78));
  bg.addColorStop(1, mix(el, '#ffffff', 0.35));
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
  ctx.fillStyle = mix(el, INK, 0.15);
  ctx.globalAlpha = 0.18;
  ctx.beginPath(); ctx.ellipse(ax + aw / 2, ay + ah - 62, 190, 34, 0, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.drawImage(art, ax + aw / 2 - 275, ay + ah / 2 - 290, 550, 550);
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

  // cap CHAMPION
  if (d.champion) {
    ctx.save();
    ctx.translate(ax + aw - 92, ay + 62);
    ctx.rotate(0.22);
    chunky(ctx, -92, -30, 184, 60, 14, '#FFC21A', { shadow: 5, line: 5 });
    if (icons.crown) ctx.drawImage(icons.crown, -84, -21, 40, 40);
    ctx.textAlign = 'left';
    ctx.font = `28px ${TITLE}`;
    outlined(ctx, 'CHAMPION', -40, 11, '#fff', 6);
    ctx.restore();
  }

  // --- statistik
  const sy = 650, sw = (CARD_W - 120 - 2 * 18) / 3;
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

  // --- jurus
  d.moves.forEach((m, i) => {
    const y = 768 + i * 78;
    chunky(ctx, 60, y, CARD_W - 120, 66, 16, CREAM_D, { shadow: 0, line: 4 });
    chunky(ctx, 70, y + 8, 50, 50, 12, m.color, { shadow: 0, line: 4 });
    if (icons[m.icon]) ctx.drawImage(icons[m.icon], 75, y + 13, 40, 40);
    ctx.textAlign = 'left';
    fitFont(ctx, m.name.toUpperCase(), TITLE, 28, 200);
    ctx.fillStyle = INK;
    ctx.fillText(m.name.toUpperCase(), 138, y + 44);
    const nameW = ctx.measureText(m.name.toUpperCase()).width;
    fitFont(ctx, m.desc, UI, 21, CARD_W - 120 - (138 - 60) - nameW - 36, 12, 500);
    ctx.fillStyle = MUTED;
    ctx.fillText(m.desc, 138 + nameW + 16, y + 42);
  });

  // --- kaki kartu: kemenangan, pemilik, nomor seri, NFT
  const fy = 966;
  if (icons.trophy) ctx.drawImage(icons.trophy, 60, fy - 36, 42, 42);
  ctx.textAlign = 'left';
  ctx.font = `30px ${TITLE}`;
  ctx.fillStyle = INK;
  const winsTxt = `${d.wins} ${d.wins === 1 ? 'WIN' : 'WINS'}`;
  ctx.fillText(winsTxt, 112, fy);
  ctx.font = `600 22px ${UI}`;
  ctx.fillStyle = MUTED;
  if (d.zone) ctx.fillText(`Caught in ${d.zone}`, 112, fy + 28);
  ctx.textAlign = 'right';
  const ownerTxt = `Owner: ${d.owner}`;
  fitFont(ctx, ownerTxt, UI, 24, 300, 14, 600);
  ctx.fillStyle = INK;
  ctx.fillText(ownerTxt, CARD_W - 60, fy - 4);
  ctx.font = `600 20px ${UI}`;
  ctx.fillStyle = MUTED;
  ctx.fillText(d.nftToken ? `NFT #${d.nftToken} · Base Sepolia · ${d.serial}` : `No. ${d.serial}`, CARD_W - 60, fy + 26);

  // logo kecil di bingkai bawah
  ctx.textAlign = 'center';
  ctx.font = `24px ${TITLE}`;
  outlined(ctx, 'ZOO TOSS', CARD_W / 2, CARD_H - 8, '#fff', 6);
  return cv;
}

/** PNG kartu. @returns {Promise<Blob>} */
export function cardBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png failed'))), 'image/png'));
}
