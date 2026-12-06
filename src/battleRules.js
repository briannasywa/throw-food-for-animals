// Zoo Toss — aturan battle (sejak 0.22.0; bergiliran sejak 0.25.0). Dipakai server (api/game.js) dan mode lokal,
// tanpa DOM / Three.js.
//
// Battle async bergiliran: tim penyerang (maks 3 hewan dari Pen) melawan tim pertahanan pemain lain (atau tim
// liar/bot) yang dipilih server dan dimainkan AI. Satu hewan aktif per sisi; tiap giliran pemain memilih aksi.
//
//  - Stat (HP, ATK, SPD) dari penghasilan dasar hewan × mutasi (akar pangkat 4, supaya hewan zona jauh kuat tapi
//    tidak mustahil dilawan), peran per spesies (tank / striker / swift / balanced), dan rarity (SPD).
//  - Elemen dari zona asal: Water > Fire > Ice > Nature > Toxic > Water (×1.5 kuat, ×0.75 lemah). Galaxy = Cosmic, netral.
//  - Aksi per giliran: Strike (selalu kena, netral), serangan elemen (×1.2 × elemen, 95% kena, 6× per hewan),
//    jurus peran (Guard / Smash / Dash / Breather, terbatas), atau ganti hewan (memakai giliran).
//  - Urutan satu giliran: ganti hewan → Guard → Dash → sisanya menurut SPD. Hewan yang tumbang diganti hewan
//    berikutnya di tim. Damage ±15% acak, 10% kritikal ×1.5. Maks MAX_TURNS giliran; lalu sisa HP (%) terbanyak menang.

import { ZONES, MUTATION_DATA } from './gameData.js';
import { animalById, zoneOfAnimal, isMutation, RARITY_ORDER, catchOf } from './gameRules.js';

export const TEAM_SIZE = 3;
export const ENERGY_PER_DAY = 10;   // battle per hari (diisi ulang tengah malam waktu pemain)
export const CHAMPION_WINS = 10;    // kemenangan seekor hewan sampai jadi Champion (bisa di-mint jadi NFT)
export const MAX_TURNS = 40;
export const ELEMENT_USES = 6;      // pemakaian serangan elemen per hewan per battle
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

// ---------------------------------------------------------------------------------------------------------------
// Battle bergiliran. Sisi 0 = pemain (penyerang), sisi 1 = lawan (AI). State `live` disimpan di save pemain selama
// battle berjalan, jadi tiap giliran dihitung server dari state yang tersimpan (reload tidak mengulang undian).
//   live = { turn, over, winner, opp: { id, name, trophies, bot },
//            sides: [{ active, team: [{ id, mutation, uid?, hp, el, sk }] } × 2], sw: [bool, bool] }
//   el / sk = sisa pemakaian serangan elemen / jurus peran; sw = sisi itu ganti hewan di giliran lalu (untuk AI).
// ---------------------------------------------------------------------------------------------------------------
export const ELEMENT_MOVES = {
  water: 'Tide Rush', fire: 'Fire Burst', ice: 'Frost Snap', nature: 'Wild Rush', toxic: 'Toxic Spit', cosmic: 'Star Beam',
};
export const SKILLS = {
  tank: { name: 'Guard', uses: 3, desc: 'Take half damage this turn' },
  striker: { name: 'Smash', uses: 3, desc: 'Huge hit (×1.8), 70% to land' },
  swift: { name: 'Dash', uses: 4, desc: 'Always strikes first' },
  balanced: { name: 'Breather', uses: 2, desc: 'Recover 30% HP' },
};

/** Tiga jurus seekor petarung (untuk tombol & log): Strike, serangan elemen, jurus peran. */
export function movesOf(f) {
  return [
    { key: 'strike', name: 'Strike', desc: 'Reliable hit, never misses' },
    { key: 'element', name: ELEMENT_MOVES[f.element] || 'Element Hit', desc: `${ELEMENTS[f.element]?.name || ''} attack ×1.2`, max: ELEMENT_USES },
    { key: 'skill', name: SKILLS[f.role].name, desc: SKILLS[f.role].desc, max: SKILLS[f.role].uses },
  ];
}

export class BattleError extends Error {
  constructor(code) { super(code); this.code = code; }
}

/** Battle baru: semua hewan HP penuh, hewan pertama tiap tim aktif. */
export function createBattle(mine, theirs, opp) {
  const unit = (a) => {
    const f = fighterOf(a);
    return { id: f.id, mutation: f.mutation, ...(a.uid !== undefined ? { uid: a.uid } : {}), hp: f.maxHp, el: ELEMENT_USES, sk: SKILLS[f.role].uses };
  };
  return {
    turn: 0, over: false, winner: null,
    opp: { id: opp.id, name: opp.name, trophies: opp.trophies || 0, bot: Boolean(opp.bot) },
    sides: [{ active: 0, team: mine.slice(0, TEAM_SIZE).map(unit) }, { active: 0, team: theirs.slice(0, TEAM_SIZE).map(unit) }],
    sw: [false, false],
  };
}

const activeOf = (live, s) => live.sides[s].team[live.sides[s].active];

/** Aksi pemain yang sah: 'strike' | 'element' | 'skill' (masih ada pemakaian) | { switch: i } (hewan lain yang masih berdiri). */
function checkMove(live, s, move) {
  const me = activeOf(live, s);
  if (move === 'strike') return move;
  if (move === 'element') { if (!(me.el > 0)) throw new BattleError('no_uses'); return move; }
  if (move === 'skill') { if (!(me.sk > 0)) throw new BattleError('no_uses'); return move; }
  if (move && typeof move === 'object' && Number.isInteger(move.switch)) {
    const to = live.sides[s].team[move.switch];
    if (!to || move.switch === live.sides[s].active || !(to.hp > 0)) throw new BattleError('bad_switch');
    return { switch: move.switch };
  }
  throw new BattleError('bad_move');
}

/**
 * Pilihan AI untuk sisi s (lawan, atau pemain yang memakai Auto): ganti hewan kalau kalah elemen dan ada pengganti
 * yang lebih cocok, jurus peran di saat yang tepat, serangan elemen kalau menguntungkan, selain itu Strike.
 */
export function aiMove(live, s, rng = Math.random) {
  const side = live.sides[s];
  const me = activeOf(live, s), foe = activeOf(live, 1 - s);
  const mf = fighterOf(me), ff = fighterOf(foe);
  const out = elementMultiplier(mf.element, ff.element);
  const inc = elementMultiplier(ff.element, mf.element);
  if (inc > 1 && !live.sw[s] && rng() < 0.3) {
    let best = -1, bestScore = 0;
    side.team.forEach((u, i) => {
      if (i === side.active || !(u.hp > 0)) return;
      const f = fighterOf(u);
      if (elementMultiplier(ff.element, f.element) > 1 || u.hp < f.maxHp * 0.4) return;
      const score = elementMultiplier(f.element, ff.element) * (u.hp / f.maxHp);
      if (score > bestScore) { best = i; bestScore = score; }
    });
    if (best >= 0) return { switch: best };
  }
  if (me.sk > 0) {
    const hpPct = me.hp / mf.maxHp;
    if (mf.role === 'tank' && hpPct < 0.5 && rng() < 0.4) return 'skill';
    if (mf.role === 'balanced' && hpPct < 0.45 && rng() < 0.7) return 'skill';
    if (mf.role === 'swift' && foe.hp <= mf.atk * 0.9 * 0.85) return 'skill';
    if (mf.role === 'striker' && rng() < 0.35) return 'skill';
  }
  return me.el > 0 && out * 1.2 > 1 ? 'element' : 'strike';
}

/**
 * Satu giliran. `move` = aksi pemain (lihat checkMove) atau 'auto' (AI memilihkan). Mengubah `live`.
 * @returns {object[]} kejadian berurutan untuk animasi & log:
 *   { t: 'switch', s, to } | { t: 'move', s, key, name } | { t: 'guard', s } | { t: 'miss', s }
 *   | { t: 'hit', s, ts, dmg, crit, eff, guard, hp } | { t: 'heal', s, amount, hp } | { t: 'faint', s }
 *   | { t: 'send', s, to } | { t: 'end', winner, timeout? }        (s = sisi pelaku, ts = sisi target)
 */
export function resolveTurn(live, move, rng = Math.random, foeMove = undefined) {
  if (live.over) return [];
  const ev = [];
  // foeMove: aksi sisi 1 dari pemain kedua (battle teman, server/rooms.js); tanpa itu / 'auto' = AI
  const pick = (s, m) => (m === undefined || m === 'auto' ? aiMove(live, s, rng) : checkMove(live, s, m));
  const moves = [pick(0, move), pick(1, foeMove)];
  const tie = [rng(), rng()];
  const guard = [false, false];
  const skip = [false, false]; // sisi yang hewannya ganti / tumbang di giliran ini tidak menyerang lagi

  // 1. ganti hewan
  for (const s of [0, 1]) {
    const m = moves[s];
    live.sw[s] = typeof m === 'object';
    if (!live.sw[s]) continue;
    live.sides[s].active = m.switch;
    skip[s] = true;
    ev.push({ t: 'switch', s, to: m.switch });
  }
  // 2. Guard (selalu sebelum serangan)
  for (const s of [0, 1]) {
    if (skip[s] || moves[s] !== 'skill') continue;
    const me = activeOf(live, s);
    if (fighterOf(me).role !== 'tank') continue;
    me.sk -= 1;
    guard[s] = true;
    skip[s] = true;
    ev.push({ t: 'move', s, key: 'skill', name: SKILLS.tank.name }, { t: 'guard', s });
  }
  // 3. sisanya: Dash dulu, lalu menurut SPD
  const order = [0, 1].filter(s => !skip[s]).map(s => {
    const f = fighterOf(activeOf(live, s));
    return { s, pri: moves[s] === 'skill' && f.role === 'swift' ? 1 : 0, spd: f.spd, tie: tie[s] };
  }).sort((x, y) => (y.pri - x.pri) || (y.spd - x.spd) || (y.tie - x.tie));
  for (const { s } of order) {
    if (skip[s] || live.over) continue;
    const ts = 1 - s;
    const me = activeOf(live, s), target = activeOf(live, ts);
    const mf = fighterOf(me), tf = fighterOf(target);
    const m = moves[s];
    if (m === 'skill' && mf.role === 'balanced') {
      me.sk -= 1;
      const amount = Math.min(mf.maxHp - me.hp, Math.round(mf.maxHp * 0.3));
      me.hp += amount;
      ev.push({ t: 'move', s, key: 'skill', name: SKILLS.balanced.name }, { t: 'heal', s, amount, hp: me.hp });
      continue;
    }
    let power = 1, acc = 1, eff = 1, name = 'Strike';
    if (m === 'element') {
      me.el -= 1; power = 1.2; acc = 0.95; eff = elementMultiplier(mf.element, tf.element); name = ELEMENT_MOVES[mf.element] || 'Element Hit';
    } else if (m === 'skill') {
      me.sk -= 1; name = SKILLS[mf.role].name;
      if (mf.role === 'striker') { power = 1.8; acc = 0.7; } else { power = 0.9; }
    }
    ev.push({ t: 'move', s, key: m, name });
    if (acc < 1 && rng() >= acc) { ev.push({ t: 'miss', s }); continue; }
    const crit = rng() < 0.1;
    const dmg = Math.max(1, Math.round(mf.atk * power * eff * (0.85 + rng() * 0.3) * (crit ? 1.5 : 1) * (guard[ts] ? 0.5 : 1)));
    target.hp = Math.max(0, target.hp - dmg);
    ev.push({ t: 'hit', s, ts, dmg, crit, eff, guard: guard[ts], hp: target.hp });
    if (target.hp > 0) continue;
    ev.push({ t: 'faint', s: ts });
    skip[ts] = true;
    const next = live.sides[ts].team.findIndex(u => u.hp > 0);
    if (next >= 0) {
      live.sides[ts].active = next;
      ev.push({ t: 'send', s: ts, to: next });
    } else {
      live.over = true;
      live.winner = s;
      ev.push({ t: 'end', winner: s });
    }
  }
  live.turn += 1;
  if (!live.over && live.turn >= MAX_TURNS) {
    const pct = (s) => live.sides[s].team.reduce((n, u) => n + u.hp, 0) / live.sides[s].team.reduce((n, u) => n + fighterOf(u).maxHp, 0);
    live.over = true;
    live.winner = pct(0) > pct(1) ? 0 : 1; // seri → yang bertahan menang
    ev.push({ t: 'end', winner: live.winner, timeout: true });
  }
  return ev;
}

/** Aksi ini sah untuk sisi s sekarang? Melempar BattleError kalau tidak (dipakai saat pemain mengirim aksi). */
export function validateMove(live, s, move) {
  if (move === 'auto') return move;
  return checkMove(live, s, move);
}

/** Mainkan sisa battle dengan AI di kedua sisi (tombol Auto → Skip). @returns {object[]} semua kejadian */
export function autoPlay(live, rng = Math.random) {
  const all = [];
  while (!live.over) all.push(...resolveTurn(live, 'auto', rng));
  return all;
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
