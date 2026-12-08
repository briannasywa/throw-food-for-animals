// Zoo Toss — data kartu hewan (sejak 0.29.0): apa yang dicetak di kartu. Tanpa three.js / DOM, supaya bisa diuji di
// Node (tests/unit/animal-card.test.mjs). Gambarnya di src/animalCard.js.
import { ELEMENTS, ROLES, SKILLS, ELEMENT_MOVES, ELEMENT_USES, CHAMPION_WINS, fighterOf } from './battleRules.js';
import { zoneOfAnimal } from './gameRules.js';
import { SKILL_ICON } from './battleIcons.js';

/** Warna bingkai per kelangkaan (sama dengan --zt-common … --zt-mythic di ui-kit.css). */
export const RARITY_STYLE = {
  Common: { c: '#B8C2CC', d: '#5E6B78' },
  Rare: { c: '#2F8CFF', d: '#1A4F99' },
  Epic: { c: '#A24BFF', d: '#5A2299' },
  Legendary: { c: '#FFC21A', d: '#A66F00' },
  Mythic: { c: '#19E6C1', d: '#0B7A66' },
};

/** Nomor seri tetap dari uid hewan (bukan rahasia; hanya supaya tiap kartu punya nomor sendiri). */
export function cardSerial(uid) {
  let h = 2166136261;
  for (const c of `zoo-toss-card:${uid}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const s = (h >>> 0).toString(36).toUpperCase().padStart(7, '0').slice(-7);
  return `ZT-${s.slice(0, 3)}-${s.slice(3)}`;
}

/** Data yang dicetak di kartu (juga dipakai tes). */
export function cardData(animal, { wins = 0, nftToken = null, owner = '' } = {}) {
  const f = fighterOf(animal);
  if (!f) return null;
  const skill = SKILLS[f.role];
  return {
    id: f.id,
    name: f.name,
    rarity: RARITY_STYLE[f.rarity] ? f.rarity : 'Common',
    mutation: f.mutation,
    element: f.element,
    elementName: ELEMENTS[f.element]?.name || '',
    role: ROLES[f.role]?.name || '',
    roleKey: f.role,
    hp: f.maxHp, atk: f.atk, spd: f.spd,
    moves: [
      { icon: f.element, color: ELEMENTS[f.element]?.color || '#64748B', name: ELEMENT_MOVES[f.element] || 'Element Hit', desc: `${ELEMENTS[f.element]?.name || ''} attack ×1.2 · ${ELEMENT_USES} uses` },
      { icon: SKILL_ICON[f.role] || 'paw', color: '#FF3D7F', name: skill.name, desc: `${skill.desc} · ${skill.uses} uses` },
    ],
    zone: zoneOfAnimal(f.id)?.name || '',
    wins: Math.max(0, Math.floor(wins || 0)),
    champion: (wins || 0) >= CHAMPION_WINS,
    nftToken: nftToken || null,
    owner: String(owner || '').trim() || 'Zookeeper',
    serial: cardSerial(animal.uid ?? f.id),
  };
}

/** Nama file kartu: zoo-toss-<hewan>-<nomor seri>.png */
export const cardFileName = (d) => `zoo-toss-${String(d.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${d.serial.toLowerCase()}.png`;
