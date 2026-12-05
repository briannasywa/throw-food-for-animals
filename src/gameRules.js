// Zoo Toss — aturan game bersama (sejak 0.21.0). Dipakai browser (mode lokal) DAN server (api/game.js), supaya hasil
// lemparan, tangkapan, dan telur dihitung dengan rumus yang sama di mana pun. Tidak menyentuh DOM / Three.js.
//
// rng = fungsi () => angka [0, 1). Di server: Math.random milik server (pemain tidak bisa memilih hasil).

import { ZONES, FOOD_TIERS, MUTATION_DATA, foodRarities } from './gameData.js';

export const RARITY_ORDER = ['Mythic', 'Legendary', 'Epic', 'Rare', 'Common'];
export const METER_MAX = 20;
export const WIND_MAX_EFFECT = 0.10; // angin 11 m/s = ±10% jarak
export const WORLD_END_DISTANCE = 5000;

// Umpan Legendary dari toko USDC: dijamin hewan rarity teratas di zona tempat mendarat
export const LEGENDARY_BAIT = {
  id: 'web3_legendary', name: 'Legendary Bait', iconText: 'LEGENDARY', color: '#FFC21A',
  luckBonus: 50.0, isLegendaryBait: true, desc: 'Guaranteed Legendary catch!',
};

const ANIMALS_BY_ID = {};
ZONES.forEach(z => z.animals.forEach(a => { ANIMALS_BY_ID[a.id] = { animal: a, zone: z }; }));

export const animalById = (id) => ANIMALS_BY_ID[id]?.animal || null;
export const zoneOfAnimal = (id) => ANIMALS_BY_ID[id]?.zone || null;
export const isMutation = (m) => typeof m === 'string' && Object.prototype.hasOwnProperty.call(MUTATION_DATA, m);

export function zoneOfDistance(d) {
  for (let i = ZONES.length - 1; i >= 0; i--) if (d >= ZONES[i].minDist) return ZONES[i];
  return ZONES[0];
}

/** Pengali jarak dari posisi jarum meter (0..20): pita MAX (≥ 90%) = ×2. */
export function meterMultiplier(val) {
  const pct = Math.max(0, Math.min(1, val / METER_MAX));
  if (pct >= 0.9) return 2.0;
  if (pct >= 0.55) return 1.2 + ((pct - 0.55) / 0.35) * 0.3;
  return 0.5 + (pct / 0.55) * 0.4;
}

/** Angin satu lemparan: kecepatan 0..11 m/s, arah +1 (dorong) / -1 (tahan). */
export function rollWind(rng = Math.random) {
  return { speed: Math.floor(rng() * 12), direction: rng() > 0.45 ? 1 : -1 };
}

/**
 * Jarak lemparan (meter) & zona tujuan.
 * Jarak = Power lempar × m per Power × pengali meter × angin (maks ±10%), lalu gimmick zona
 * (Jungle +8% glide di dalam Jungle, Galaxy +15% zero-gravity, maks ujung dunia).
 */
export function throwOutcome({ throwPower, distPerPower, meter, wind }) {
  const baseDist = throwPower * distPerPower * meterMultiplier(meter);
  const windEffect = 1 + (wind.speed / 11) * WIND_MAX_EFFECT * wind.direction;
  let distance = Math.max(1, Math.floor(baseDist * windEffect));
  let zone = zoneOfDistance(distance);
  if (zone.id === 'jungle') distance = Math.min(zone.maxDist, Math.floor(distance * 1.08));
  else if (zone.id === 'galaxy') distance = Math.min(WORLD_END_DISTANCE, Math.floor(distance * 1.15));
  distance = Math.min(WORLD_END_DISTANCE, distance);
  zone = zoneOfDistance(distance);
  return { distance, zone, isMax: meter / METER_MAX >= 0.9 };
}

/** Objek hewan hasil tangkapan (field dari gameData, bukan dari input). */
export function catchOf(animal, zone, mutation) {
  return { id: animal.id, name: animal.name, rarity: animal.rarity, baseCps: animal.baseCps, color: animal.color, zoneName: zone.name, mutation };
}

/**
 * Hewan yang memakan makanan ini di zona tujuan, atau null (makanan zona lain = tidak ada yang makan).
 * food.magicFoodMultiplier: rarity tertinggi yang diizinkan makanan ×3.5 lebih mungkin (Magic Food).
 */
export function determineCatch(zone, food, rng = Math.random) {
  const animals = zone.animals;

  // Legendary Bait: dijamin rarity teratas zona (acak di antara hewan rarity itu)
  if (food && food.isLegendaryBait) {
    const tops = animals.filter(a => a.rarity === animals[animals.length - 1].rarity);
    const top = tops[Math.floor(rng() * tops.length)];
    const r = rng() * 100;
    const mutation = r < 2 ? 'Rainbow' : r < 8 ? 'Emerald' : r < 20 ? 'Diamond' : r < 45 ? 'Gold' : 'Normal';
    return catchOf(top, zone, mutation);
  }

  if (!food || food.zone !== zone.id) return null;
  const allowed = foodRarities(food);
  const top = allowed[allowed.length - 1];
  const luck = food.magicFoodMultiplier || 1;
  const weights = animals.map(a => (allowed.includes(a.rarity) ? a.weight * (a.rarity === top ? luck : 1) : 0));
  const total = weights.reduce((acc, v) => acc + v, 0);
  let rand = rng() * total;
  let chosen = animals.find((a, i) => weights[i] > 0) || animals[0];
  for (let i = 0; i < animals.length; i++) {
    if (rand < weights[i]) { chosen = animals[i]; break; }
    rand -= weights[i];
  }

  const mutMul = zone.id === 'toxic' ? 3 : 1; // Gimmick Toxic: peluang mutasi 3×
  const r = rng() * 100;
  const mutation = r < 0.3 * mutMul ? 'Rainbow' : r < 1.5 * mutMul ? 'Emerald' : r < 5 * mutMul ? 'Diamond' : r < 15 * mutMul ? 'Gold' : 'Normal';
  return catchOf(chosen, zone, mutation);
}

/**
 * Hasil Mystery Egg di zona terjauh: 60% rarity teratas, 30% tingkat kedua, 10% acak; mutasi lebih sering dari
 * tangkapan biasa.
 */
export function rollEgg(zone, rng = Math.random) {
  const animals = zone.animals;
  const sorted = [...animals].sort((a, b) => RARITY_ORDER.indexOf(a.rarity) - RARITY_ORDER.indexOf(b.rarity));
  const tiers = [...new Set(sorted.map(a => a.rarity))];
  const pickTier = (rarity) => { const list = sorted.filter(a => a.rarity === rarity); return list[Math.floor(rng() * list.length)]; };
  const roll = rng();
  let winner;
  if (roll < 0.60) winner = pickTier(tiers[0]);
  else if (roll < 0.90 && tiers.length > 1) winner = pickTier(tiers[1]);
  else winner = animals[Math.floor(rng() * animals.length)];
  const r = rng() * 100;
  const mutation = r < 2 ? 'Rainbow' : r < 8 ? 'Emerald' : r < 22 ? 'Diamond' : r < 50 ? 'Gold' : 'Normal';
  return catchOf(winner, zone, mutation);
}

/** Makanan yang dipakai untuk lemparan (Legendary Bait atau tier makanan). */
export function foodForIndex(index) {
  if (index === 'web3_legendary') return LEGENDARY_BAIT;
  return FOOD_TIERS[index] || FOOD_TIERS[0];
}
