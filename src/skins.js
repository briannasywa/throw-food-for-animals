// Zoo Toss — model voxel skin Zookeeper (src/voxel/characters/skins/*.json, dari art-direction/voxel/characters/skins).
// Format & rig sama dengan zookeeper.json (body, head, armL/R, legL/R), jadi animasi jalan / lempar / pull-up tetap jalan.
// Spec juga didaftarkan ke ANIMAL_SPECS sebagai 'skin_<id>' supaya animalThumbs bisa membuat thumbnail kartu Shop.
import { ANIMAL_SPECS } from './voxelAnimals.js';
import { SKINS } from './gameData.js';

const files = import.meta.glob('./voxel/characters/skins/*.json', { eager: true, import: 'default' });
export const SKIN_SPECS = {};
for (const spec of Object.values(files)) SKIN_SPECS[spec.id] = spec;
for (const s of SKINS) {
  if (!SKIN_SPECS[s.id]) console.warn('[skins] model skin tidak ditemukan:', s.id);
  else ANIMAL_SPECS[`skin_${s.id}`] = SKIN_SPECS[s.id];
}

/** Spec skin (fallback Classic). */
export const skinSpec = (id) => SKIN_SPECS[id] || SKIN_SPECS.classic;
