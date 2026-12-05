// Zoo Toss — kabut & langit per zona (art-direction/environment-spec.md v1 §2.4).
// Warna kaki langit SELALU sama dengan warna kabut, supaya ujung dunia larut tanpa garis.
// Saat makanan terbang (atau View Biome), warnanya mengikuti zona tempat kamera berada, dengan lerp ±60 m
// di batas zona. Di courtyard / setelah kembali, warnanya preset sunnyDay.
import * as THREE from 'three';
import { ZONES } from './gameData.js';

// fog = kabut + kaki langit, sky = langit atas, stars = bintang (titik glow) di langit,
// bloom = pengali kekuatan bloom (default 1). Toxic, Glow Sea & Galaxy < 1: halo glow lebih kecil (revisi AD 0.20.0).
export const ATMOS = {
  sunny:     { fog: '#C7E4FF', sky: '#7CCBFF', stars: 0 },  // courtyard, Lobby, Farm (= sunnyDay)
  jungle:    { fog: '#CFE8C8', sky: '#8FD3A8', stars: 0 },
  toxic:     { fog: '#6E5A86', sky: '#3A2F4F', stars: 0, bloom: 0.6 },
  lava:      { fog: '#C98A6A', sky: '#5A2A22', stars: 0 },
  glow_sea:  { fog: '#2E5C9A', sky: '#17305A', stars: 0, bloom: 0.6 },
  christmas: { fog: '#EADFD6', sky: '#BFD7EA', stars: 0 },
  frost:     { fog: '#DDF1FF', sky: '#9FD8FF', stars: 0 },
  galaxy:    { fog: '#4A3A7A', sky: '#1E1440', stars: 1, bloom: 0.65 },
};

// Jarak kabut saat terbang (desktop). Mode compact tetap dikali COMPACT_VIEW_SCALE di zt-lighting.
export const FLIGHT_FOG = { near: 120, far: 380 };
const BLEND = 60; // lerp ±60 m di batas zona

const parsed = Object.fromEntries(Object.entries(ATMOS).map(([k, a]) => [k, { fog: new THREE.Color(a.fog), sky: new THREE.Color(a.sky), stars: a.stars, bloom: a.bloom ?? 1 }]));
const zoneAtmos = ZONES.map(z => parsed[z.id] || parsed.sunny);

/** Isi out { fog, sky, stars } dengan atmosfer di posisi z (z < 0 = courtyard). */
export function atmosphereAt(z, out) {
  let i = ZONES.findIndex(zone => z < zone.maxDist);
  if (z < 0 || i < 0) i = z < 0 ? 0 : ZONES.length - 1;
  let a = zoneAtmos[i], b = a, t = 0;
  const start = ZONES[i].minDist, end = ZONES[i].maxDist;
  if (i > 0 && z - start < BLEND) { a = zoneAtmos[i - 1]; b = zoneAtmos[i]; t = 0.5 + (z - start) / (2 * BLEND); }
  else if (i < ZONES.length - 1 && end - z < BLEND) { a = zoneAtmos[i]; b = zoneAtmos[i + 1]; t = 0.5 - (end - z) / (2 * BLEND); }
  out.fog.lerpColors(a.fog, b.fog, t);
  out.sky.lerpColors(a.sky, b.sky, t);
  out.stars = a.stars + (b.stars - a.stars) * t;
  out.bloom = a.bloom + (b.bloom - a.bloom) * t;
  return out;
}

export const sunnyAtmosphere = (out) => {
  out.fog.copy(parsed.sunny.fog); out.sky.copy(parsed.sunny.sky); out.stars = 0; out.bloom = 1;
  return out;
};
