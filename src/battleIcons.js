// Zoo Toss — ikon UI battle (0.28.0): ikon elemen, ikon jurus & tombol, dan nama hewan berwarna mutasi.
// Semua ikon SVG 32×32 bergaya Chunky Voxel: isi putih (atau warna lain) dengan garis navy tebal.
// Disetujui AD lewat mockup art-direction/battle/battle-mockup-v1.html.
import { ELEMENTS } from './battleRules.js';

const INK = '#1B2233';

/** @param {string} kind  nama ikon. @param {string} [fill]  warna isi (bawaan putih). @returns {string} SVG */
export function glyph(kind, fill = '#fff') {
  // f = bentuk terisi bergaris navy, l = garis tebal (navy lebar di bawah, isi di atas), c = lingkaran
  const f = (d) => `<path d="${d}" fill="${fill}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>`;
  const l = (d) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>`
    + `<path d="${d}" fill="none" stroke="${fill}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>`;
  const c = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${INK}" stroke-width="2.6"/>`;
  const G = {
    water: f('M16 3C16 3 6.5 14.5 6.5 20.2a9.5 9.5 0 0 0 19 0C25.5 14.5 16 3 16 3z')
      + `<path d="M11.5 20.5a4.5 4.5 0 0 0 3 4" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round" opacity=".45"/>`,
    fire: f('M16 2.5c1.8 5.4 9.5 8.6 9.5 17a9.5 9.5 0 0 1-19 0c0-5.2 3.2-7.6 4.4-10.6 1 2.9 2.2 4.1 3.4 4.3-.4-4.3.2-7.6 1.7-10.7z')
      + f('M16 17c1 2.3 4 3.4 4 6.3a4 4 0 0 1-8 0c0-2.3 2.2-3.3 4-6.3z'),
    ice: l('M16 4v24M5.6 10l20.8 12M5.6 22l20.8-12') + l('M12.5 5.8L16 8.6l3.5-2.8M12.5 26.2l3.5-2.8 3.5 2.8'),
    nature: f('M5.5 26.5C5.5 13.5 13 5.8 27 4.8c.2 14.3-8 21.7-21.5 21.7z')
      + `<path d="M6.5 25.5L19 13" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`,
    toxic: f('M5 15.5C5 9.5 9.8 5 16 5s11 4.5 11 10.5v4.2c0 1.6-1.2 2.8-2.7 2.8s-2.7-1.2-2.7-2.8v5.1c0 1.8-1.4 3.2-3.1 3.2s-3.1-1.4-3.1-3.2v-2.6c0 1.6-1.2 2.8-2.7 2.8s-2.7-1.2-2.7-2.8V21c0 1.4-1 2.3-2.2 2.3S5 22.4 5 21z')
      + `<circle cx="12" cy="13.5" r="2" fill="${INK}"/><circle cx="20" cy="13.5" r="2" fill="${INK}"/>`,
    cosmic: f('M16 2.5l3.2 10.3L29.5 16l-10.3 3.2L16 29.5l-3.2-10.3L2.5 16l10.3-3.2z'),
    paw: f('M16 15c4.8 0 8.6 4.7 8.6 8.4 0 3-2.5 4.1-4.6 4.1-1.6 0-2.6-.8-4-.8s-2.4.8-4 .8c-2.1 0-4.6-1.1-4.6-4.1 0-3.7 3.8-8.4 8.6-8.4z')
      + c(6.5, 12.5, 3) + c(12, 6.8, 3.1) + c(20, 6.8, 3.1) + c(25.5, 12.5, 3),
    swap: l('M7 11h17M19.5 6.5L24 11l-4.5 4.5M25 21H8M12.5 16.5L8 21l4.5 4.5'),
    shield: f('M16 3.5l10.5 4v7.3c0 7.2-5 11.4-10.5 13.7C10.5 26.2 5.5 22 5.5 14.8V7.5z'),
    sword: f('M23.5 3.5h5v5L15.2 21.8l-5-5z') + f('M6.8 16.3l2.4-2.4 8.9 8.9-2.4 2.4z') + l('M10.5 21.5l-5 5') + c(5, 27, 2.2),
    hammer: l('M15.5 16.5l10 11') + f('M5 11.5l8.6-7.8 7.5 8.3-8.6 7.8z'),
    bolt: f('M18.5 2.5L6.5 18h8.2l-2.2 11.5L25.5 13.5h-8.3z'),
    heart: f('M16 27.5S4.5 20.3 4.5 12A6.3 6.3 0 0 1 16 8.6 6.3 6.3 0 0 1 27.5 12c0 8.3-11.5 15.5-11.5 15.5z'),
    trophy: f('M9.5 4.5h13v6.5a6.5 6.5 0 0 1-13 0z') + l('M9.5 8H5.5c0 4 1.8 6 4.5 6M22.5 8h4c0 4-1.8 6-4.5 6') + f('M13.5 17.5h5v4.5h-5z') + f('M9.5 22h13v5h-13z'),
    crown: f('M4.5 25l-1.3-14.5 7.3 6.2L16 6.5l5.5 10.2 7.3-6.2L27.5 25z') + c(16, 19, 2),
    flag: l('M8.5 28.5V4.5') + f('M8.5 5h16l-4.2 5.2 4.2 5.3h-16z'),
    chat: f('M4.5 6.5h23v15h-12l-6.5 5.5v-5.5H4.5z'),
    auto: f('M4.5 7l10.5 9-10.5 9z') + f('M16 7l10.5 9L16 25z'),
    skip: f('M4 8l9 8-9 8z') + f('M14 8l9 8-9 8z') + l('M27 8v16'),
    help: `<text x="16" y="26" text-anchor="middle" font-family="Luckiest Guy, sans-serif" font-size="25" fill="${fill}" stroke="${INK}" stroke-width="2.4" paint-order="stroke">?</text>`,
    back: l('M25 16H8M13.5 10L7.5 16l6 6'),
    stats: f('M5 27V17h5v10zM13.5 27V9h5v18zM22 27V13h5v14z'),
    card: f('M8.5 3.5h15a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3h-15a3 3 0 0 1-3-3v-19a3 3 0 0 1 3-3z')
      + f('M16 8.5l2 4.2 4.5.6-3.3 3.1.8 4.5-4-2.2-4 2.2.8-4.5-3.3-3.1 4.5-.6z'),
    download: l('M16 4.5v15M10 14l6 6 6-6M6 26.5h20'),
    share: l('M16 19V4.5M10.5 10L16 4.5l5.5 5.5M9 14.5H6.5v12h19v-12H23'),
  };
  return `<svg class="zt-ico" viewBox="0 0 32 32" aria-hidden="true">${G[kind] || ''}</svg>`;
}

/** Ikon jurus peran (skill) menurut peran hewan. */
export const SKILL_ICON = { tank: 'shield', striker: 'hammer', swift: 'bolt', balanced: 'heart' };

/** Badge elemen: balok kecil warna elemen dengan ikon. */
export const elementIcon = (el, extra = '') =>
  `<span class="zt-elb" style="--c:${ELEMENTS[el]?.color || '#64748B'}" title="${ELEMENTS[el]?.name || el}" ${extra}>${glyph(el)}</span>`;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/** Nama hewan dengan warna mutasi (Normal = putih). Tooltip menyebut mutasinya, jadi info tidak hanya lewat warna. */
export function mutName(name, mutation = 'Normal', { cls = '', id = '' } = {}) {
  const m = String(mutation || 'Normal').toLowerCase().replace(/[^a-z]/g, '') || 'normal';
  return `<span ${id ? `id="${id}"` : ''} class="zt-mname zt-mname--${m} ${cls}" title="${esc(mutation || 'Normal')}">${esc(name)}</span>`;
}
