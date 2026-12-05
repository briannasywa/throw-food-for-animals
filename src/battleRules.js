// Zoo Toss — aturan battle (sejak 0.22.0). Dipakai server (api/game.js) dan mode lokal, tanpa DOM / Three.js.
//
// Battle async: tim penyerang (maks 3 hewan dari Pen) melawan tim pertahanan pemain lain (atau tim liar/bot) yang
// dipilih server. Pertarungan berjalan otomatis; strategi ada di pemilihan tim, urutan, dan elemen.
//
//  - Stat (HP, ATK, SPD) dari penghasilan dasar hewan × mutasi (akar pangkat 4, supaya hewan zona jauh kuat tapi
//    tidak mustahil dilawan), peran per spesies (tank / striker / swift / balanced), dan rarity (SPD).
//  - Elemen dari zona asal: Water > Fire > Ice > Nature > Toxic > Water (×1.5 kuat, ×0.75 lemah). Galaxy = Cosmic, netral.
//  - Tiap ronde semua hewan yang masih berdiri menyerang sesuai SPD (tercepat dulu) ke hewan lawan paling depan.
//    Damage ±15% acak, 10% kritikal ×1.5. Maks MAX_ROUNDS ronde; kalau belum selesai, sisa HP (%) terbanyak menang.

import { ZONES, MUTATION_DATA } from './gameData.js';
import { animalById, zoneOfAnimal, isMutation, RARITY_ORDER, catchOf } from './gameRules.js';

export const TEAM_SIZE = 3;
export const ENERGY_PER_DAY = 10;   // battle per hari (diisi ulang tengah malam waktu pemain)
export const CHAMPION_WINS = 10;    // kemenangan seekor hewan sampai jadi Champion (bisa di-mint jadi NFT)
export const MAX_ROUNDS = 20;
export const RECENT_OPPONENTS = 5;  // lawan yang sama tidak muncul lagi dalam 5 battle terakhir

export const ELEMENTS = {
  water: { name: 'Water', color: '#2F8CFF', beats: 'fire' },
  fire: { name: 'Fire', color: '#FF7A1A', beats: 'ice' },
  ice: { name: 'Ice', color: '#38BDF8', beats: 'nature' },
  nature: { name: 'Nature', color: '#3CCB5A', beats: 'toxic' },
  toxic: { name: 'Toxic', color: '#A24BFF', beats: 'water' },
  cosmic: { name: 'Cosmic', color: '#FF3D7F', beats: null },
};
const ZONE_ELEMENT = {
  lobby: 'nature', farm: 'nature', jungle: 'nature', toxic: 'toxic', lava: 'fire',
  glow_sea: 'water', christmas: 'ice', frost: 'ice', galaxy: 'cosmic',
};

export const ROLES = {
  balanced: { name: 'Balanced', hp: 1, atk: 1, spd: 0 },
  tank: { name: 'Tank', hp: 1.35, atk: 0.8, spd: -2 },
  striker: { name: 'Striker', hp: 0.8, atk: 1.3, spd: 0 },
  swift: { name: 'Swift', hp: 0.9, atk: 0.95, spd: 5 },
};
const ROLE_ORDER = ['balanced', 'tank', 'striker', 'swift'];

/** Hash kecil & tetap dari teks (FNV-1a), untuk peran & SPD per spesies. */
function hashOf(text) {
  let h = 2166136261;
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

export const elementOfZone = (zoneId) => ZONE_ELEMENT[zoneId] || 'nature';

/** Pengali damage elemen penyerang → bertahan. */
export function elementMultiplier(att, def) {
  if (ELEMENTS[att]?.beats === def) return 1.5;
  if (ELEMENTS[def]?.beats === att) return 0.75;
  return 1;
}

/**
 * Petarung dari hewan (id + mutasi). Semua angka dari data game, bukan dari save.
 * @returns {{ id, name, rarity, mutation, element, role, maxHp, atk, spd, uid? } | null}
 */
export function fighterOf(animal) {
  const a = animalById(animal?.id);
  if (!a) return null;
  const mutation = isMutation(animal.mutation) ? animal.mutation : 'Normal';
  const zone = zoneOfAnimal(a.id);
  const h = hashOf(a.id);
  const role = ROLE_ORDER[h % ROLE_ORDER.length];
  const r = ROLES[role];
  const power = Math.pow(a.baseCps * (MUTATION_DATA[mutation]?.multiplier || 1), 0.25);
  const rarityRank = RARITY_ORDER.length - 1 - RARITY_ORDER.indexOf(a.rarity); // Common 0 … Mythic 4
  return {
    id: a.id,
    name: a.name,
    rarity: a.rarity,
    mutation,
    element: elementOfZone(zone?.id),
    role,
    maxHp: Math.round(30 + 40 * power * r.hp),
    atk: Math.round(5 + 8 * power * r.atk),
    spd: 10 + rarityRank * 2 + r.spd + (h >>> 8) % 5,
    ...(animal.uid !== undefined ? { uid: animal.uid } : {}),
  };
}

/** Kekuatan kasar satu petarung (untuk urutan otomatis & tim liar). */
export const fighterScore = (f) => f.maxHp * f.atk * (1 + f.spd / 50);

/** Tim yang disimpan untuk pertahanan (dibaca pemain lain): id & mutasi saja; stat selalu dihitung ulang. */
export const teamSnapshot = (animals) => animals.slice(0, TEAM_SIZE).map(a => ({ id: a.id, mutation: isMutation(a.mutation) ? a.mutation : 'Normal' }));

/**
 * Jalankan pertarungan. Sisi 0 = penyerang, sisi 1 = bertahan (seri → bertahan menang).
 * @param {object[]} teamA petarung (fighterOf)
 * @param {object[]} teamB
 * @param {() => number} rng
 * @returns {{ winner: 0|1, rounds: number, log: object[], hp: number[][] }}
 *   log: { a: [sisi, i], t: [sisi, i], dmg, crit, eff: 1.5|1|0.75, ko, hp } — hp = sisa HP target
 */
export function simulateBattle(teamA, teamB, rng = Math.random) {
  const sides = [teamA, teamB].map(team => team.map(f => ({ f, hp: f.maxHp })));
  const alive = (s) => sides[s].some(u => u.hp > 0);
  const log = [];
  let round = 0;
  while (round < MAX_ROUNDS && alive(0) && alive(1)) {
    round++;
    const order = [];
    sides.forEach((team, s) => team.forEach((u, i) => { if (u.hp > 0) order.push({ s, i, spd: u.f.spd, tie: rng() }); }));
    order.sort((x, y) => (y.spd - x.spd) || (y.tie - x.tie));
    for (const { s, i } of order) {
      const actor = sides[s][i];
      if (actor.hp <= 0) continue;
      const ts = 1 - s;
      const ti = sides[ts].findIndex(u => u.hp > 0);
      if (ti < 0) break;
      const target = sides[ts][ti];
      const eff = elementMultiplier(actor.f.element, target.f.element);
      const crit = rng() < 0.1;
      const dmg = Math.max(1, Math.round(actor.f.atk * eff * (0.85 + rng() * 0.3) * (crit ? 1.5 : 1)));
      target.hp = Math.max(0, target.hp - dmg);
      log.push({ a: [s, i], t: [ts, ti], dmg, crit, eff, ko: target.hp === 0, hp: target.hp });
    }
  }
  let winner;
  if (!alive(1) && alive(0)) winner = 0;
  else if (!alive(0)) winner = 1;
  else {
    const pct = (s) => sides[s].reduce((n, u) => n + u.hp, 0) / sides[s].reduce((n, u) => n + u.f.maxHp, 0);
    winner = pct(0) > pct(1) ? 0 : 1;
  }
  return { winner, rounds: round, log, hp: sides.map(t => t.map(u => u.hp)) };
}

/** Perubahan trofi penyerang: menang melawan yang lebih tinggi = lebih banyak; kalah dari yang lebih rendah = lebih sakit. */
export function trophyChange(win, mine, theirs) {
  const diff = (theirs || 0) - (mine || 0);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  return win ? clamp(Math.round(25 + diff / 20), 10, 40) : -clamp(Math.round(15 - diff / 30), 5, 25);
}

/**
 * Tim liar (bot) saat tidak ada lawan pemain yang cocok: 3 hewan dari zona terjauh yang pernah dicapai pemain,
 * diundi dengan bobot tangkapan, kadang bermutasi. Trofinya = trofi pemain.
 */
export function wildOpponent(zone, trophies, rng = Math.random) {
  const z = zone || ZONES[0];
  const total = z.animals.reduce((n, a) => n + a.weight, 0);
  const pick = () => {
    let r = rng() * total;
    for (const a of z.animals) { if (r < a.weight) return a; r -= a.weight; }
    return z.animals[0];
  };
  const team = [];
  for (let i = 0; i < TEAM_SIZE; i++) {
    const m = rng() * 100;
    team.push({ id: pick().id, mutation: m < 3 ? 'Diamond' : m < 18 ? 'Gold' : 'Normal' });
  }
  return { id: `wild:${z.id}`, name: `Wild ${z.name} Pack`, trophies: Math.max(0, trophies || 0), team, bot: true };
}

/** Hewan katalog (untuk NFT & tampilan) dari petarung. */
export const animalOfFighter = (f) => {
  const a = animalById(f.id);
  return a ? catchOf(a, zoneOfAnimal(a.id), f.mutation) : null;
};
