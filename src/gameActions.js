// Zoo Toss — semua aksi yang mengubah progres (sejak 0.21.0).
//
// Mode online: aksi dijalankan SERVER (api/game.js) dengan RNG & jam server; browser hanya mengirim niat
// (mis. "lempar dengan jarum di 17.3") dan menampilkan hasilnya. Save tidak bisa diedit dari browser.
// Mode lokal (dev / easy / tanpa Supabase): fungsi yang sama dijalankan di browser.
//
// Aturan validasi: parameter dari browser TIDAK dipercaya. Hewan, harga, peluang, dan waktu selalu dihitung di sini.

import { D } from './difficulty.js';
import { ZONES, FOOD_TIERS, MUTATION_DATA, SKINS } from './gameData.js';
import { GameState, ACHIEVEMENTS, todayKey } from './gameState.js';
import {
  TEAM_SIZE, ENERGY_PER_DAY, CHAMPION_WINS, RECENT_OPPONENTS, fighterOf, fighterScore, trophyChange,
  createBattle, resolveTurn, autoPlay,
  wildOpponent,
} from './battleRules.js';
import {
  METER_MAX, LEGENDARY_BAIT, rollWind, throwOutcome, determineCatch, rollEgg, foodForIndex,
  zoneOfAnimal, animalById, isMutation, catchOf,
} from './gameRules.js';

export const PAYOUT_SECONDS = 60;
export const MAX_CATCHUP_SECONDS = 120; // gaji/latihan hanya selama bermain: jeda lebih lama tidak dibayar
export const MIN_THROW_INTERVAL_MS = 700; // lemparan tercepat (dipercepat) ±1 dtk; lebih cepat dari ini = bot
export const NICK_RE = /^[A-Za-z0-9 _.-]{3,16}$/;
export const SERVER_AUTH_VERSION = 1;

export class ActionError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

/**
 * Demo Mode (?mode=demo, hanya di browser): tutorial pitching bisa menentukan hasil lemparan & lawan battle berikutnya.
 * Server tidak pernah memanggil setDemoRig, jadi mode online tidak terpengaruh.
 * rig.throw: { zoneId, animalId, mutation } untuk satu lemparan; rig.opponent: { id, name, team } untuk satu battle.
 */
let demoRig = null;
export function setDemoRig(rig) { demoRig = rig ? { ...demoRig, ...rig } : null; }
function takeRig(key) {
  const v = demoRig?.[key];
  if (v && demoRig) delete demoRig[key];
  return v || null;
}

const int = (v) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : NaN);
const isUid = (v) => typeof v === 'number' && Number.isFinite(v);

// ---------- battle (src/battleRules.js) ----------
/** Battle selesai: trofi, hadiah (menang: 3 menit penghasilan Pen), kemenangan tiap hewan tim, lawan terakhir. */
function finishBattle(s, win, forfeit = false) {
  const live = s.battleLive;
  s.battleLive = null;
  const trophyDelta = trophyChange(win, s.battle.trophies, live.opp.trophies);
  s.battle.trophies = Math.max(0, s.battle.trophies + trophyDelta);
  s.battle.best = Math.max(s.battle.best || 0, s.battle.trophies);
  s.battle.recent = [live.opp.id, ...(s.battle.recent || []).filter(x => x !== live.opp.id)].slice(0, RECENT_OPPONENTS);
  let cash = 0;
  const champions = [];
  if (win) {
    s.battle.wins += 1;
    cash = Math.max(50, Math.floor(s.getCurrentCps() * 60 * 3));
    s.money += cash;
    s.totalEarned += cash;
    const owned = new Set([...s.inventory, ...s.storage].map(a => a.uid));
    live.sides[0].team.forEach(({ uid }) => {
      if (!owned.has(uid)) return; // hewan dijual saat battle berjalan
      const wins = (s.animalWins[uid] || 0) + 1;
      s.animalWins[uid] = wins;
      if (wins === CHAMPION_WINS) champions.push(uid);
    });
  } else {
    s.battle.losses += 1;
  }
  return { win, forfeit, trophyDelta, trophies: s.battle.trophies, cash, champions, energy: s.battle.energy, turns: live.turn };
}
/** Battle tersisa hari ini (energi diisi ulang saat tanggal pemain berganti; tanggal tidak bisa mundur). */
export function battleEnergy(s) {
  const today = todayKey(s.timeZone);
  return s.battle.energy == null || !s.battle.day || today > s.battle.day ? ENERGY_PER_DAY : s.battle.energy;
}
function refreshEnergy(s) {
  const today = todayKey(s.timeZone);
  if (s.battle.energy == null || !s.battle.day || today > s.battle.day) {
    s.battle.energy = ENERGY_PER_DAY;
    s.battle.day = today;
  }
}
/** Tim otomatis: 3 hewan Pen terkuat. */
export function autoTeam(s) {
  return s.inventory.map(a => ({ uid: a.uid, f: fighterOf(a) })).filter(x => x.f)
    .sort((x, y) => fighterScore(y.f) - fighterScore(x.f)).slice(0, TEAM_SIZE).map(x => x.uid);
}
/**
 * Tim battle: uid yang dikirim (maks 3, semuanya harus di Pen), atau tim tersimpan, atau tim otomatis.
 * uid yang tidak ada di Pen = permintaan palsu (bad_team).
 */
export function pickTeam(s, raw) {
  const inPen = (uid) => s.inventory.some(a => a.uid === uid);
  if (raw !== undefined && raw !== null) {
    if (!Array.isArray(raw) || raw.length > TEAM_SIZE) throw new ActionError('bad_params');
    const uids = [...new Set(raw)];
    if (uids.length !== raw.length || !uids.every(uid => isUid(uid) && inPen(uid))) throw new ActionError('bad_team');
    if (uids.length) return uids;
  }
  const saved = (Array.isArray(s.battle.team) ? s.battle.team : []).filter(inPen).slice(0, TEAM_SIZE);
  return saved.length ? saved : autoTeam(s);
}

/**
 * Tambahkan `secs` detik laju `rate` ke state[pendingKey]; tiap kali state[tickKey] mencapai 60 detik, bagian bulatnya
 * dibayar (pecahan dibawa ke menit berikutnya). Mengembalikan total yang dibayar.
 */
export function accrue(state, pendingKey, tickKey, rate, secs) {
  let paid = 0;
  while (secs > 1e-9) {
    const step = Math.min(secs, PAYOUT_SECONDS - state[tickKey]);
    state[pendingKey] += rate * step;
    state[tickKey] += step;
    secs -= step;
    if (state[tickKey] >= PAYOUT_SECONDS - 1e-9) {
      const pay = Math.floor(state[pendingKey] + 1e-6);
      state[pendingKey] = Math.max(0, state[pendingKey] - pay);
      state[tickKey] = 0;
      paid += pay;
    }
  }
  return paid;
}

/** Bayar gaji Pen & latihan pull-up sejak waktu settle terakhir (maks MAX_CATCHUP_SECONDS). */
export function settle(state, now) {
  const out = { income: 0, power: 0 };
  const last = state.lastSettledAt || now;
  const secs = Math.min(MAX_CATCHUP_SECONDS, Math.max(0, (now - last) / 1000));
  state.lastSettledAt = now;
  if (secs <= 0) return out;
  if (state.isTraining) {
    const gain = accrue(state, 'powerPending', 'powerTick', state.getPullUpRate(), secs);
    if (gain > 0) {
      state.power += gain;
      state.checkQuest('pullup', gain);
      out.power = gain;
    }
  }
  const cps = state.getCurrentCps();
  if (cps > 0) {
    const pay = accrue(state, 'incomePending', 'incomeTick', cps, secs);
    if (pay > 0) {
      state.money += pay;
      state.totalEarned += pay;
      out.income = pay;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Aksi. Masing-masing: (state, params, ctx) → hasil untuk tampilan. ctx = { now, rng }.
// ---------------------------------------------------------------------------------------------------------------
const ACTIONS = {
  /** Muat / segarkan state (juga membayar gaji yang jatuh tempo). */
  sync: () => ({}),
  /** Detak tiap ±30 dtk selama bermain: gaji & latihan dibayar di settle(). */
  tick: () => ({}),

  throw(s, p, ctx) {
    const meter = Number(p.meter);
    if (!Number.isFinite(meter) || meter < 0 || meter > METER_MAX) throw new ActionError('bad_params', 'meter');
    if (ctx.now - (s.lastThrowAt || 0) < MIN_THROW_INTERVAL_MS) throw new ActionError('too_fast');

    let foodIndex = s.selectedFoodIndex;
    if (foodIndex === 'web3_legendary' && !(s.legendaryBaits > 0)) {
      s.selectedFoodIndex = 0;
      throw new ActionError('no_bait');
    }
    if (foodIndex !== 'web3_legendary' && !s.unlockedFoods.includes(foodIndex)) foodIndex = s.selectedFoodIndex = 0;
    const food = foodForIndex(foodIndex);

    const wind = rollWind(ctx.rng);
    let { distance, zone, isMax } = throwOutcome({ throwPower: s.getThrowPower(), distPerPower: D.distPerPower, meter, wind });
    // Magic Food hanya terpakai kalau bisa berpengaruh (bukan bait, mendarat di zona makanannya sendiri)
    let magicUsed = s.magicFoodBuff > 0 && !food.isLegendaryBait && food.zone === zone.id;
    let caught = determineCatch(zone, magicUsed ? { ...food, magicFoodMultiplier: 3.5 } : food, ctx.rng);
    const rig = takeRig('throw');
    if (rig) {
      const rz = ZONES.find(z => z.id === rig.zoneId);
      const ra = rz && (animalById(rig.animalId) || rz.animals[0]);
      if (rz && ra) {
        zone = rz;
        distance = Math.round(rz.minDist + (rz.maxDist - rz.minDist) * 0.55);
        magicUsed = false;
        caught = catchOf(ra, rz, isMutation(rig.mutation) ? rig.mutation : 'Normal');
      }
    }

    s.lastThrowAt = ctx.now;
    if (food.isLegendaryBait) {
      s.legendaryBaits = Math.max(0, (s.legendaryBaits || 0) - 1);
      if (s.legendaryBaits === 0) s.selectedFoodIndex = 0;
    }
    if (magicUsed) s.magicFoodBuff = Math.max(0, s.magicFoodBuff - 1);
    s.checkQuest('distance', distance);
    s.updateMaxDistance(distance);

    const base = { distance, zoneId: zone.id, isMax, wind, foodIndex, magicUsed };
    if (!caught) {
      const scraps = s.missReward(food, zone);
      s.addCash(scraps);
      return { ...base, caught: null, scraps };
    }
    const isNew = !(s.indexProgress[caught.id] || []).length;
    const az = zoneOfAnimal(caught.id);
    const zoneFirstTime = Boolean(az && az.id !== 'lobby' && !az.animals.some(a => (s.indexProgress[a.id] || []).length));
    s.checkQuest('catch', 1);
    s.checkQuest('mutation', caught.mutation);
    s.checkQuest('rarity', caught.rarity);
    if (az) s.checkQuest('zoneCatch', az.id);
    const placed = s.addAnimal(caught);
    return { ...base, caught, placed, isNew, zoneFirstTime };
  },

  train(s, p) {
    s.isTraining = Boolean(p.on);
    return { training: s.isTraining };
  },

  equipFood(s, p) {
    if (p.index === 'web3_legendary') {
      if (!(s.legendaryBaits > 0)) throw new ActionError('no_bait');
      s.selectedFoodIndex = 'web3_legendary';
    } else {
      const i = int(p.index);
      if (!s.unlockedFoods.includes(i)) throw new ActionError('locked');
      s.selectedFoodIndex = i;
    }
    s.save();
    return {};
  },

  setThrowPower(s, p) {
    if (p.value === null || p.value === undefined) s.throwPower = null;
    else {
      const v = int(p.value);
      if (!(v >= 1)) throw new ActionError('bad_params');
      s.throwPower = v >= s.power ? null : v;
    }
    s.save();
    return {};
  },

  buyFood(s, p) {
    const i = int(p.index);
    if (!FOOD_TIERS[i]) throw new ActionError('bad_params');
    const had = s.unlockedFoods.includes(i);
    if (!s.buyFood(i)) throw new ActionError('no_cash');
    return { bought: !had };
  },

  buyMagicFood(s, p) {
    const qty = int(p.qty);
    if (![1, 5, 10].includes(qty)) throw new ActionError('bad_params');
    const cost = s.magicFoodCost(qty);
    if (s.money < cost) throw new ActionError('no_cash', String(cost));
    s.money -= cost;
    s.addMagicFood(qty);
    return { qty, cost };
  },

  // Skin Zookeeper: hanya skin cash yang bisa dibeli (harga dari gameState.skinCost). Skin USDC belum dijual:
  // kontrak ZooTossShop sekarang belum bisa menambah item.
  buySkin(s, p) {
    const id = typeof p.id === 'string' ? p.id : '';
    const skin = SKINS.find(k => k.id === id);
    if (!skin) throw new ActionError('bad_params');
    if (s.ownedSkins.includes(id)) throw new ActionError('max');
    const cost = s.skinCost(id);
    if (cost === null) throw new ActionError('skin_locked');
    if (s.money < cost) throw new ActionError('no_cash', String(cost));
    s.buySkin(id);
    return { id, cost };
  },

  equipSkin(s, p) {
    const id = typeof p.id === 'string' ? p.id : '';
    if (!SKINS.some(k => k.id === id)) throw new ActionError('bad_params');
    if (!s.equipSkin(id)) throw new ActionError('skin_locked');
    return { id };
  },

  buyPower(s, p) {
    const pct = int(p.pct);
    if (![5, 10].includes(pct)) throw new ActionError('bad_params');
    const res = s.buyPowerPercent(pct);
    if (!res.success) throw new ActionError('no_cash', String(res.cost));
    return res;
  },

  sellPower(s, p) {
    const pct = int(p.pct);
    if (![5, 10].includes(pct)) throw new ActionError('bad_params');
    const res = s.buyCashWithPowerPercent(pct);
    if (!res.success) throw new ActionError('low_power');
    return res;
  },

  upgradePullUp(s) {
    if (!s.upgradePullUp()) throw new ActionError('no_cash');
    return { level: s.pullUpLevel };
  },

  upgradeStorage(s) {
    if (s.storageUpgradeCost() === null) throw new ActionError('max');
    if (!s.upgradeStorage()) throw new ActionError('no_cash');
    return { slots: s.storageSlots };
  },

  upgradeSlots(s) {
    if (!s.upgradeBaseSlot()) throw new ActionError('no_cash');
    return { slots: s.maxBaseSlots };
  },

  rebirth(s) {
    if (!s.doRebirth()) throw new ActionError('no_cash');
    s.isTraining = false;
    return { rebirths: s.rebirthCount };
  },

  egg(s, p, ctx) {
    const cost = s.eggCost();
    if (s.money < cost) throw new ActionError('no_cash', String(cost));
    const zone = s.getFarthestZone();
    const outcome = rollEgg(zone, ctx.rng);
    s.money -= cost;
    const placed = s.addAnimal(outcome);
    return { outcome, placed, cost, zoneId: zone.id };
  },

  sellStorage(s, p) {
    if (!isUid(p.uid)) throw new ActionError('bad_params');
    const price = s.sellFromStorage(p.uid);
    if (!price) throw new ActionError('not_found');
    return { price };
  },

  sellAllStorage(s, p) {
    const uids = Array.isArray(p.uids) ? p.uids.filter(isUid).slice(0, 100) : null;
    if (!uids || !uids.length) throw new ActionError('bad_params');
    return s.sellAllStorage(uids);
  },

  moveToPen(s, p) {
    if (!isUid(p.uid)) throw new ActionError('bad_params');
    if (!s.moveToPen(p.uid)) throw new ActionError('pen_full');
    return {};
  },

  discardFromPen(s, p) {
    if (!isUid(p.uid)) throw new ActionError('bad_params');
    if (!s.discardFromPen(p.uid)) throw new ActionError('storage_full');
    return {};
  },

  togglePet(s, p) {
    if (!isUid(p.uid) || !s.inventory.some(a => a.uid === p.uid)) throw new ActionError('not_found');
    const res = s.toggleEquipPet(p.uid);
    if (res.error) throw new ActionError('max_pets');
    return res;
  },

  claimQuest(s, p) {
    if (typeof p.id !== 'string') throw new ActionError('bad_params');
    const reward = s.claimQuest(p.id);
    return { reward };
  },

  claimIndexPage(s, p) {
    const zone = ZONES.find(z => z.id === p.zoneId);
    if (!zone) throw new ActionError('bad_params');
    if (!s.claimIndexPage(zone)) throw new ActionError('not_claimable');
    return {};
  },

  /** Simpan tim (juga tim pertahanan yang dilawan pemain lain). */
  battleSetTeam(s, p) {
    if (!Array.isArray(p.uids) || !p.uids.length) throw new ActionError('bad_params');
    s.battle.team = pickTeam(s, p.uids);
    return { team: s.battle.team };
  },

  /**
   * Mulai battle bergiliran (memakai 1 battle hari ini). Lawan (ctx.opponent: { id, name, trophies, team: [{ id,
   * mutation }] }) dipilih server dari tim pertahanan pemain lain; tanpa itu (mode lokal / tidak ada lawan cocok)
   * = tim liar dari zona terjauh pemain. Battle yang belum selesai dilanjutkan, bukan diganti.
   */
  battleStart(s, p, ctx) {
    if (s.battleLive && !s.battleLive.over) return { live: s.battleLive, resumed: true };
    refreshEnergy(s);
    if (!(s.battle.energy > 0)) throw new ActionError('no_energy');
    const uids = pickTeam(s, p.uids);
    if (!uids.length) throw new ActionError('no_team');
    const mine = uids.map(uid => s.inventory.find(a => a.uid === uid));
    let opp = ctx.opponent || takeRig('opponent');
    let theirs = (opp?.team || []).filter(a => fighterOf(a)).slice(0, TEAM_SIZE);
    if (!theirs.length) {
      opp = wildOpponent(s.getFarthestZone(), s.battle.trophies, ctx.rng);
      theirs = opp.team;
    }
    s.battle.energy -= 1;
    s.battle.team = uids;
    s.battleLive = createBattle(mine, theirs, opp);
    return { live: s.battleLive };
  },

  /**
   * Satu giliran battle: move = 'strike' | 'element' | 'skill' | { switch: i } | 'auto' (AI memilihkan).
   * all: true = mainkan sisa battle dengan AI (Skip). Hasil akhir (final) dikreditkan saat battle selesai.
   */
  battleTurn(s, p, ctx) {
    const live = s.battleLive;
    if (!live || live.over) throw new ActionError('no_battle');
    let events;
    try {
      events = p.all === true ? autoPlay(live, ctx.rng) : resolveTurn(live, p.move, ctx.rng);
    } catch (err) {
      if (err?.code) throw new ActionError('bad_move', err.code);
      throw err;
    }
    return { events, over: live.over, final: live.over ? finishBattle(s, live.winner === 0) : null };
  },

  /** Menyerah: dihitung kalah. */
  battleForfeit(s) {
    if (!s.battleLive || s.battleLive.over) throw new ActionError('no_battle');
    return { events: [], over: true, final: finishBattle(s, false, true) };
  },

  setName(s, p) {
    const name = typeof p.name === 'string' ? p.name.trim() : '';
    if (!NICK_RE.test(name)) throw new ActionError('bad_name');
    s.nickname = name;
    s.save();
    return { name };
  },
};

export const ACTION_NAMES = Object.keys(ACTIONS);

/**
 * Jalankan satu aksi: bayar gaji yang jatuh tempo, siapkan quest harian, jalankan aksi, buka achievement.
 * @param {GameState} state
 * @param {string} action
 * @param {object} params
 * @param {{ now: number, rng: () => number, timeZone?: string }} ctx
 * @returns {object} hasil untuk tampilan (+ payouts, achievements, dailyAutoClaimed)
 */
export function runAction(state, action, params, ctx) {
  const fn = Object.prototype.hasOwnProperty.call(ACTIONS, action) ? ACTIONS[action] : null;
  if (!fn) throw new ActionError('unknown_action');
  if (ctx.timeZone) state.timeZone = ctx.timeZone;
  const payouts = settle(state, ctx.now);
  state.ensureDaily();
  const result = fn(state, params && typeof params === 'object' ? params : {}, ctx) || {};
  const achievements = state.checkAchievements().map(a => a.id);
  const dailyAutoClaimed = state.dailyAutoClaimed || 0;
  state.dailyAutoClaimed = 0;
  return { ...result, payouts, achievements, dailyAutoClaimed };
}

// ---------------------------------------------------------------------------------------------------------------
// Save lama (ditulis browser sebelum 0.21.0) dirapikan sekali saat pertama dimuat server: progres tetap, nilai yang
// mustahil dibuang (hewan yang tidak ada di data game, mutasi palsu, angka negatif/NaN, slot & harga palsu,
// achievement yang syaratnya belum terpenuhi).
// ---------------------------------------------------------------------------------------------------------------
const num = (v, def = 0, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

function costAfter(start, growth, steps) {
  let c = start;
  for (let i = 0; i < steps; i++) c = Math.floor(c * growth);
  return c;
}

function cleanAnimal(it, used) {
  const animal = animalById(it?.id);
  if (!animal) return null;
  const zone = zoneOfAnimal(it.id);
  let uid = isUid(it.uid) ? it.uid : Date.now() + Math.random();
  while (used.has(uid)) uid += Math.random();
  used.add(uid);
  return { ...catchOf(animal, zone, isMutation(it.mutation) ? it.mutation : 'Normal'), uid };
}

export function sanitizeSaveData(raw, now = Date.now()) {
  const s = new GameState({ data: raw && typeof raw === 'object' ? raw : {}, persist: false });
  const d = raw && typeof raw === 'object' ? raw : {};

  s.money = num(s.money);
  s.totalEarned = Math.max(num(s.totalEarned), 0);
  s.power = num(s.power, 10, 10);
  s.pullUpLevel = Math.floor(num(s.pullUpLevel, 1, 1, 500));
  s.pullUpCost = costAfter(D.pullUpCostStart, D.pullUpCostGrowth, s.pullUpLevel - 1);
  s.maxBaseSlots = 4 + 2 * Math.floor(num((s.maxBaseSlots - 4) / 2, 0, 0, 200));
  s.baseSlotCost = costAfter(D.slotCostStart, D.slotCostGrowth, (s.maxBaseSlots - 4) / 2);
  s.storageSlots = [5, 10, 15, 20].includes(s.storageSlots) ? s.storageSlots : 5;
  s.rebirthCount = Math.floor(num(s.rebirthCount, 0, 0, 1000));
  s.rebirthCost = costAfter(D.rebirthCostStart, D.rebirthCostGrowth, s.rebirthCount);
  s.totalCatches = Math.floor(num(s.totalCatches));
  s.magicFoodBuff = Math.floor(num(s.magicFoodBuff, 0, 0, 1000));
  s.maxReachedZoneIndex = Math.floor(num(s.maxReachedZoneIndex, 0, 0, ZONES.length - 1));
  s.bestDistance = Math.floor(num(s.bestDistance, 0, 0, 5000));
  s.incomePending = num(s.incomePending, 0, 0, 1e15); s.incomeTick = num(s.incomeTick, 0, 0, PAYOUT_SECONDS - 1);
  s.powerPending = num(s.powerPending, 0, 0, 1e12); s.powerTick = num(s.powerTick, 0, 0, PAYOUT_SECONDS - 1);
  s.throwPower = s.throwPower == null ? null : Math.floor(num(s.throwPower, 1, 1, s.power));

  // Hewan: hanya id yang ada di data game; nama/rarity/penghasilan selalu dari data game
  const used = new Set();
  const pen = (Array.isArray(d.inventory) ? d.inventory : []).map(it => cleanAnimal(it, used)).filter(Boolean);
  const bag = (Array.isArray(d.storage) ? d.storage : []).map(it => cleanAnimal(it, used)).filter(Boolean);
  s.inventory = pen.slice(0, s.maxBaseSlots);
  s.storage = [...pen.slice(s.maxBaseSlots), ...bag].slice(0, s.storageSlots);
  s.equippedPets = (Array.isArray(d.equippedPets) ? d.equippedPets : [])
    .filter(uid => s.inventory.some(a => a.uid === uid)).slice(0, 2);

  const progress = {};
  Object.entries(d.indexProgress && typeof d.indexProgress === 'object' ? d.indexProgress : {}).forEach(([id, muts]) => {
    if (!animalById(id) || !Array.isArray(muts)) return;
    const list = [...new Set(muts.filter(isMutation))];
    if (list.length) progress[id] = list;
  });
  s.indexProgress = progress;
  const lc = d.luckiestCatch;
  s.luckiestCatch = lc && animalById(lc.id)
    ? { ...catchOf(animalById(lc.id), zoneOfAnimal(lc.id), isMutation(lc.mutation) ? lc.mutation : 'Normal'),
        score: animalById(lc.id).baseCps * (MUTATION_DATA[isMutation(lc.mutation) ? lc.mutation : 'Normal'].multiplier) }
    : null;

  s.unlockedFoods = [...new Set([0, ...(Array.isArray(d.unlockedFoods) ? d.unlockedFoods : []).map(int).filter(i => FOOD_TIERS[i])])];
  if (s.selectedFoodIndex !== 'web3_legendary' && !s.unlockedFoods.includes(s.selectedFoodIndex)) s.selectedFoodIndex = 0;

  // Item USDC: catatan pembelian bersih, Legendary Bait & Power Boost tidak melebihi yang tercatat
  const synced = {};
  let baitUnits = 0, powerUnits = 0;
  Object.entries(d.web3Synced && typeof d.web3Synced === 'object' ? d.web3Synced : {}).forEach(([key, rec]) => {
    if (typeof key !== 'string' || key.length > 100) return;
    const r = { power: Math.floor(num(rec?.power)), bait: Math.floor(num(rec?.bait)) };
    synced[key] = r;
    baitUnits += r.bait;
    powerUnits += r.power;
  });
  s.web3Synced = synced;
  s.legendaryBaits = Math.floor(num(s.legendaryBaits, 0, 0, baitUnits));
  s.web3PowerBuys = Math.floor(num(s.web3PowerBuys, 0, 0, Math.floor(powerUnits / 100)));
  if (s.selectedFoodIndex === 'web3_legendary' && !(s.legendaryBaits > 0)) s.selectedFoodIndex = 0;

  // Quest awal: hadiah & target dari definisi; progres dibatasi target
  const template = new GameState({ data: {}, persist: false }).quests;
  s.quests = template.map(q => {
    const sq = s.quests.find(x => x.id === q.id) || {};
    const current = Math.floor(num(sq.current, 0, 0, q.target));
    const completed = Boolean(sq.completed) && current >= q.target;
    return { ...q, current, completed, claimed: completed && Boolean(sq.claimed) };
  });
  const daily = d.daily;
  const dailyOk = daily && typeof daily.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(daily.date) && Array.isArray(daily.list);
  s.daily = dailyOk ? daily : null;
  if (s.daily) {
    const reward = s.dailyQuestReward();
    s.daily.list = s.daily.list.filter(q => q && typeof q.id === 'string').map(q => {
      const target = Math.floor(num(q.target, 1, 1, 1e9));
      const current = Math.floor(num(q.current, 0, 0, target));
      const completed = Boolean(q.completed) && current >= target;
      return { ...q, target, current, completed, claimed: completed && Boolean(q.claimed), rewardCash: Math.min(num(q.rewardCash), reward) };
    });
  }

  s.indexClaimed = [...new Set((Array.isArray(d.indexClaimed) ? d.indexClaimed : []).filter(id => {
    const z = ZONES.find(x => x.id === id);
    return z && s.zonePageComplete(z);
  }))];
  // Achievement hanya yang syaratnya terpenuhi oleh progres yang sudah dirapikan
  const reached = new Set(s.achievementList().filter(a => a.current >= a.target).map(a => a.id));
  s.achievements = s.achievements.filter(id => reached.has(id) && ACHIEVEMENTS.some(a => a.id === id));

  s.nickname = typeof s.nickname === 'string' && NICK_RE.test(s.nickname.trim()) ? s.nickname.trim() : '';

  // Skin: belum ada skin USDC yang bisa dibeli, jadi save lama hanya boleh punya skin gratis & cash
  s.ownedSkins = s.ownedSkins.filter(id => SKINS.find(k => k.id === id)?.unlock !== 'usdc');
  if (!s.ownedSkins.includes(s.equippedSkin)) s.equippedSkin = 'classic';

  // Battle: angka dalam batas, tim & kemenangan hanya untuk hewan yang ada, NFT hanya untuk hewan yang ada
  const b = d.battle && typeof d.battle === 'object' ? d.battle : {};
  const owned = new Set([...s.inventory, ...s.storage].map(a => String(a.uid)));
  const wins = Math.floor(num(b.wins, 0, 0, 1e7));
  s.battle = {
    trophies: Math.floor(num(b.trophies, 0, 0, 100_000)),
    best: Math.floor(num(b.best, 0, 0, 100_000)),
    energy: b.energy == null ? null : Math.floor(num(b.energy, 0, 0, ENERGY_PER_DAY)),
    day: typeof b.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.day) ? b.day : '',
    wins,
    losses: Math.floor(num(b.losses, 0, 0, 1e7)),
    team: (Array.isArray(b.team) ? b.team : []).filter(uid => s.inventory.some(a => a.uid === uid)).slice(0, TEAM_SIZE),
    recent: (Array.isArray(b.recent) ? b.recent : []).filter(x => typeof x === 'string' && x.length <= 64).slice(0, RECENT_OPPONENTS),
  };
  s.battle.best = Math.max(s.battle.best, s.battle.trophies);
  const pickOwned = (src, max) => Object.fromEntries(Object.entries(src && typeof src === 'object' ? src : {})
    .filter(([uid, v]) => owned.has(uid) && Number.isInteger(v) && v > 0 && v <= max));
  s.battleLive = null; // battle yang sedang berjalan di save yang tidak bertanda tangan dibatalkan
  s.animalWins = pickOwned(d.animalWins, wins);
  s.nftTokens = pickOwned(d.nftTokens, 1e12);
  s.isTraining = false;
  s.autoThrow = false;
  s.lastSettledAt = now;
  s.lastThrowAt = 0;
  s.serverAuth = SERVER_AUTH_VERSION;
  return s.toSaveData();
}

export { LEGENDARY_BAIT };
