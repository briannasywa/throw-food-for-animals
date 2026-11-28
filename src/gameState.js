import { FOOD_TIERS, MUTATION_DATA, ZONES, foodZoneOf, foodRarities } from './gameData.js';
import { D, MODE } from './difficulty.js';

// Save terpisah per mode (difficulty.js). Save lama tanpa akhiran = progres mode easy.
const SAVE_KEY = MODE === 'easy' ? 'ZooToss_SaveData_v1' : `ZooToss_SaveData_v1_${MODE}`;

/**
 * Harga makanan sesuai mode. Carrot (basic Lobby) gratis.
 * Mode hard (D.foodCostSeconds): harga = penghasilan hewan termurah yang bisa didapat makanan itu × detik ini
 * (basic → hewan terendah zona, enhanced → hewan Epic pertama), supaya harga ikut penghasilan yang dipadatkan.
 */
export const foodCost = (f) => {
  if (f.cost === 0) return 0;
  const z = foodZoneOf(f);
  if (D.foodCostSeconds && z) {
    const first = z.animals.find(a => a.rarity === foodRarities(f)[0]) || z.animals[0];
    return Math.round(first.baseCps * D.incomeMul * D.foodCostSeconds);
  }
  return Math.round(f.cost * D.foodCostMul);
};

export class GameState {
  constructor() {
    this.money = 0;
    this.totalEarned = 0;
    this.power = 10;
    this.pullUpLevel = 1;
    this.pullUpCost = D.pullUpCostStart;
    
    this.maxBaseSlots = 4;
    this.baseSlotCost = D.slotCostStart;
    
    this.selectedFoodIndex = 0;
    this.unlockedFoods = [0]; // Index of unlocked foods
    
    this.inventory = []; // Hewan di kandang (Pen) — nama lama dipertahankan supaya save tetap cocok
    this.storage = [];   // Inventory: hewan yang tidak muat di Pen (tidak menghasilkan uang)
    // Pembayaran per MENIT: uang & Power dikumpulkan tiap detik lalu dibayar sekaligus tiap 60 detik.
    this.incomePending = 0; this.incomeTick = 0; // uang dari Pen
    this.powerPending = 0;  this.powerTick = 0;  // Power dari pull-up (detik latihan; sisa tidak hilang saat berhenti)
    this.storageSlots = 5; // 5 → 10 → 15 → 20 lewat upgrade di toko
    this.indexProgress = {}; // Animal ID -> Set of mutations unlocked
    
    this.totalCatches = 0;
    this.luckiestCatch = null; // { name, rarity, mutation, multiplier }
    
    this.isTraining = false;
    this.autoThrow = false;
    this.rebirthCount = 0;
    this.rebirthCost = D.rebirthCostStart;

    // Web3 Inventory Items (Base Sepolia Testnet)
    this.legendaryBaits = 0; // Count of Legendary Guaranteed Baits available
    this.magicFoodBuff = 0; // Magic food luck charges (menaikkan max luck tier langka)
    this.maxReachedZoneIndex = 0; // Zone terjauh yang pernah dicapai dari lemparan
    
    // Daily & Dynamic Quests System
    this.quests = [
      { id: 'q_pullup', title: 'Hard Training', desc: 'Reach 50 Power with pull-ups', target: 50, current: 0, rewardCash: Math.round(500 * D.questRewardMul), completed: false, claimed: false },
      { id: 'q_catches', title: 'Jungle Hunter', desc: 'Catch 5 animals', target: 5, current: 0, rewardCash: Math.round(1200 * D.questRewardMul), completed: false, claimed: false },
      { id: 'q_distance', title: 'Rocket Throw', desc: 'Throw 170 m in one go', target: 170, current: 0, rewardCash: Math.round(3500 * D.questRewardMul), completed: false, claimed: false },
      { id: 'q_mutation', title: 'Golden Touch', desc: 'Catch 1 animal with a rare mutation', target: 1, current: 0, rewardCash: Math.round(8000 * D.questRewardMul), completed: false, claimed: false }
    ];

    this.equippedPets = []; // UIDs of equipped companion pets (max 2)
    this.autoSellRarity = 'None'; // 'None', 'Common', 'Common+Rare'
    this.offlineEarnings = null; // { earned, seconds } saat pemain kembali setelah >= 1 menit
    
    this.load();
  }

  getEquippedBonusMultiplier() {
    // Companion pets give active bonus Power & CPS multiplier!
    let bonus = 1.0;
    this.equippedPets.forEach(uid => {
      const pet = this.inventory.find(p => p.uid === uid);
      if (pet) {
        const mutMul = MUTATION_DATA[pet.mutation]?.multiplier || 1.0;
        bonus += (pet.baseCps * mutMul) * D.petBonusPerCps; // active pet perk
      }
    });
    return Math.min(bonus, 1 + D.petBonusCap);
  }

  /**
   * Buang pet yang hewannya sudah tidak ada di Pen (mis. dijual lewat Sell lama / Sell All).
   * Tanpa ini hitungan "1 / 2 PETS EQUIPPED" dan batas 2 pet ikut menghitung hewan yang sudah hilang.
   */
  prunePets() {
    const before = this.equippedPets.length;
    this.equippedPets = this.equippedPets.filter(uid => this.inventory.some(a => a.uid === uid));
    if (this.equippedPets.length !== before) this.save();
    return this.equippedPets;
  }

  toggleEquipPet(uid) {
    this.prunePets();
    const idx = this.equippedPets.indexOf(uid);
    if (idx >= 0) {
      this.equippedPets.splice(idx, 1);
      this.save();
      return { equipped: false };
    } else {
      if (this.equippedPets.length < 2) {
        this.equippedPets.push(uid);
        this.save();
        return { equipped: true };
      } else {
        return { error: 'Max 2 pets equipped!' };
      }
    }
  }

  updateMaxDistance(distance) {
    let farthestIdx = 0;
    for (let i = 0; i < ZONES.length; i++) {
      if (distance >= ZONES[i].minDist) {
        farthestIdx = i;
      }
    }
    if (farthestIdx > this.maxReachedZoneIndex) {
      this.maxReachedZoneIndex = farthestIdx;
      this.save();
    }
    return this.maxReachedZoneIndex;
  }

  getFarthestZone() {
    return ZONES[this.maxReachedZoneIndex] || ZONES[0];
  }

  /**
   * Beli boost Power dengan Cash (berdasarkan persentase power saat ini, contoh 5% atau 10%)
   * @param {number} percent 5 untuk 5%, 10 untuk 10%
   */
  /** Harga & hasil "Boost Power %" (mode hard dikali D.powerBuyCostMul). */
  powerBuyQuote(percent = 5) {
    const gained = Math.max(5, Math.round(this.power * (percent / 100)));
    // Harga berskala seimbang dengan level & power saat ini
    const cost = Math.round(Math.max(50, Math.round(gained * 12 * Math.sqrt(this.power / 10))) * D.powerBuyCostMul);
    return { gained, cost };
  }

  /** Cash dari "Instant Cash" (mode hard dikali D.powerSellCashMul, supaya tidak bisa beli-jual Power untuk untung). */
  cashFromPowerQuote(percent = 10) {
    const powerSpent = Math.max(5, Math.round(this.power * (percent / 100)));
    const cashGain = Math.round(Math.max(100, Math.round(powerSpent * 35 * this.getRebirthMultiplier())) * D.powerSellCashMul);
    return { powerSpent, cashGain };
  }

  /** Harga Mystery Egg: mode hard = penghasilan hewan teratas zona terjauh × D.eggCostSeconds. */
  eggCost() {
    if (D.eggCostSeconds) {
      const z = this.getFarthestZone();
      return Math.max(250, Math.round(z.animals[z.animals.length - 1].baseCps * D.incomeMul * D.eggCostSeconds));
    }
    return Math.max(250, Math.round(500 * (this.maxReachedZoneIndex + 1) * D.foodCostMul));
  }

  /** Harga Magic Food: 1 / 5 / 10 buah = 1 / 4.5 / 8.5 × harga satuan. */
  magicFoodCost(qty) {
    const unit = D.magicFoodSeconds
      ? Math.max(100, Math.round(this.getFarthestZone().animals[0].baseCps * D.incomeMul * D.magicFoodSeconds))
      : 100;
    return Math.round(unit * ({ 1: 1, 5: 4.5, 10: 8.5 }[qty] ?? qty));
  }

  buyPowerPercent(percent = 5) {
    const { gained, cost } = this.powerBuyQuote(percent);
    if (this.money >= cost) {
      this.money -= cost;
      this.power += gained;
      this.save();
      return { success: true, gained, cost };
    }
    return { success: false, cost, needed: cost - this.money };
  }

  /**
   * Beli Cash instan dengan Power (contoh tukar 5% atau 10% power untuk cash)
   * atau jual bagian power untuk uang instan
   * @param {number} percent 5 untuk 5%, 10 untuk 10%
   */
  buyCashWithPowerPercent(percent = 10) {
    const { powerSpent, cashGain } = this.cashFromPowerQuote(percent);
    if (this.power > powerSpent + 5) { // menjaga minimal power
      this.power -= powerSpent;
      this.money += cashGain;
      this.totalEarned += cashGain;
      this.save();
      return { success: true, powerSpent, cashGain };
    }
    return { success: false, reason: 'Power minimal dibutuhkan 15' };
  }

  addMagicFood(qty) {
    this.magicFoodBuff = (this.magicFoodBuff || 0) + qty;
    this.save();
    return this.magicFoodBuff;
  }

  checkQuest(type, amount) {
    let questUpdated = false;
    this.quests.forEach(q => {
      if (!q.completed) {
        if (type === 'pullup' && q.id === 'q_pullup') {
          q.current = Math.min(q.target, q.current + amount);
        } else if (type === 'catch' && q.id === 'q_catches') {
          q.current = Math.min(q.target, q.current + amount);
        } else if (type === 'distance' && q.id === 'q_distance') {
          if (amount >= q.target) q.current = q.target;
        } else if (type === 'mutation' && q.id === 'q_mutation') {
          if (amount !== 'Normal') q.current = q.target;
        }

        if (q.current >= q.target && !q.completed) {
          q.completed = true;
          questUpdated = true;
        }
      }
    });
    if (questUpdated) this.save();
    return questUpdated;
  }

  claimQuest(id) {
    const q = this.quests.find(x => x.id === id);
    if (q && q.completed && !q.claimed) {
      q.claimed = true;
      this.money += q.rewardCash;
      this.totalEarned += q.rewardCash;
      this.save();
      return q.rewardCash;
    }
    return 0;
  }

  /** Penghasilan dasar satu hewan per detik (sebelum rebirth & bonus pet), sesuai mode. */
  incomeOf(item) {
    return Math.floor(item.baseCps * (MUTATION_DATA[item.mutation]?.multiplier || 1) * D.incomeMul);
  }

  /** Harga jual = penghasilan per detik x D.sellSeconds (minimal $10). Gimmick Christmas: +50% harga jual. */
  sellPriceOf(item) {
    const base = Math.max(10, Math.floor(item.baseCps * (MUTATION_DATA[item.mutation]?.multiplier || 1) * D.incomeMul * D.sellSeconds));
    const isChristmas = item.zoneName === 'Christmas' || ZONES.find(z => z.id === 'christmas')?.animals.some(a => a.id === item.id);
    return isChristmas ? Math.floor(base * 1.5) : base;
  }

  getRebirthMultiplier() {
    return 1 + (this.rebirthCount * D.rebirthBonus); // easy +50%, hard +25% per rebirth
  }

  canRebirth() {
    return this.money >= this.rebirthCost;
  }

  doRebirth() {
    if (this.canRebirth()) {
      this.rebirthCount += 1;
      this.rebirthCost = Math.floor(this.rebirthCost * D.rebirthCostGrowth);
      // Reset money & power, but keep bestiary, pets & get huge multiplier!
      this.money = 0;
      this.power = 10;
      this.pullUpLevel = 1;
      this.pullUpCost = D.pullUpCostStart;
      this.incomePending = 0;
      this.incomeTick = 0;
      this.powerPending = 0;
      this.powerTick = 0;
      this.save();
      return true;
    }
    return false;
  }

  getPullUpRate() {
    // Power gained per second when pull up training, scaled with Rebirth & Equipped Pet bonus
    const baseRate = Math.floor(1 + Math.pow(this.pullUpLevel, 1.4) * 2);
    return Math.max(1, Math.floor(baseRate * D.pullUpRateMul * this.getRebirthMultiplier() * this.getEquippedBonusMultiplier()));
  }

  getCurrentCps() {
    const rawCps = this.inventory.reduce((sum, item) => {
      const mutMul = MUTATION_DATA[item.mutation]?.multiplier || 1.0;
      return sum + Math.floor(item.baseCps * mutMul);
    }, 0);
    return Math.floor(rawCps * D.incomeMul * this.getRebirthMultiplier() * this.getEquippedBonusMultiplier());
  }

  buyFood(index) {
    const food = FOOD_TIERS[index];
    if (!food) return false;
    if (this.unlockedFoods.includes(index)) {
      this.selectedFoodIndex = index;
      this.save();
      return true;
    }
    if (this.money >= foodCost(food)) {
      this.money -= foodCost(food);
      this.unlockedFoods.push(index);
      this.selectedFoodIndex = index;
      this.save();
      return true;
    }
    return false;
  }

  upgradePullUp() {
    if (this.money >= this.pullUpCost) {
      this.money -= this.pullUpCost;
      this.pullUpLevel += 1;
      this.pullUpCost = Math.floor(this.pullUpCost * D.pullUpCostGrowth);
      this.save();
      return true;
    }
    return false;
  }

  /** Jual satu hewan dari Inventory. */
  sellFromStorage(uid) {
    const i = this.storage.findIndex(a => a.uid === uid);
    if (i < 0) return 0;
    const price = this.sellPriceOf(this.storage[i]);
    this.storage.splice(i, 1);
    this.money += price;
    this.totalEarned += price;
    this.save();
    return price;
  }

  /** Jual semua hewan di Inventory (hewan di Pen tidak ikut). */
  sellAllStorage() {
    const total = this.storage.reduce((s, a) => s + this.sellPriceOf(a), 0);
    const count = this.storage.length;
    this.storage = [];
    this.money += total;
    this.totalEarned += total;
    this.save();
    return { count, total };
  }

  /** Inventory → Pen (slot kosong di Pen). */
  moveToPen(uid) {
    const i = this.storage.findIndex(a => a.uid === uid);
    if (i < 0 || this.inventory.length >= this.maxBaseSlots) return false;
    this.inventory.push(this.storage.splice(i, 1)[0]);
    this.save();
    return true;
  }

  /** Pen → Inventory (Discard). Gagal kalau Inventory penuh. Pet yang di-equip otomatis dilepas. */
  discardFromPen(uid) {
    const i = this.inventory.findIndex(a => a.uid === uid);
    if (i < 0 || this.storage.length >= this.storageSlots) return false;
    this.equippedPets = this.equippedPets.filter(u => u !== uid);
    this.storage.push(this.inventory.splice(i, 1)[0]);
    this.save();
    return true;
  }

  /** Harga upgrade Inventory berikutnya, atau null kalau sudah maksimal (20). */
  storageUpgradeCost() {
    const step = Math.round((this.storageSlots - 5) / 5);
    return D.storageUpgradeCosts[step] ?? null;
  }

  upgradeStorage() {
    const cost = this.storageUpgradeCost();
    if (cost === null || this.money < cost) return false;
    this.money -= cost;
    this.storageSlots += 5;
    this.save();
    return true;
  }

  upgradeBaseSlot() {
    if (this.money >= this.baseSlotCost) {
      this.money -= this.baseSlotCost;
      this.maxBaseSlots += 2;
      this.baseSlotCost = Math.floor(this.baseSlotCost * D.slotCostGrowth);
      this.save();
      return true;
    }
    return false;
  }

  sellAnimal(index) {
    if (index >= 0 && index < this.inventory.length) {
      const animal = this.inventory[index];
      const sellPrice = this.sellPriceOf(animal);
      this.money += sellPrice;
      this.totalEarned += sellPrice;
      this.inventory.splice(index, 1);
      this.save();
      return { animal, sellPrice };
    }
    return null;
  }

  sellAllAnimals() {
    let totalSellPrice = 0;
    const count = this.inventory.length;
    while (this.inventory.length > 0) {
      const item = this.inventory.pop();
      const price = this.sellPriceOf(item);
      totalSellPrice += price;
    }
    this.money += totalSellPrice;
    this.totalEarned += totalSellPrice;
    this.save();
    return { count, totalSellPrice };
  }

  addAnimal(animalData) {
    this.totalCatches += 1;
    
    // Track best luck
    const mutMul = MUTATION_DATA[animalData.mutation]?.multiplier || 1.0;
    const luckScore = (animalData.baseCps * mutMul);
    if (!this.luckiestCatch || luckScore > (this.luckiestCatch.score || 0)) {
      this.luckiestCatch = {
        name: animalData.name,
        rarity: animalData.rarity,
        mutation: animalData.mutation,
        icon: animalData.icon,
        id: animalData.id,
        score: luckScore
      };
    }

    // Bestiary track
    if (!this.indexProgress[animalData.id]) {
      this.indexProgress[animalData.id] = [];
    }
    if (!this.indexProgress[animalData.id].includes(animalData.mutation)) {
      this.indexProgress[animalData.id].push(animalData.mutation);
    }

    // Pen dulu; Pen penuh → Inventory; Inventory juga penuh → tangkapan baru dijual otomatis
    if (this.inventory.length < this.maxBaseSlots) {
      this.inventory.push({ ...animalData, uid: Date.now() + Math.random() });
      this.save();
      return { placed: true, where: 'pen' };
    } else if (this.storage.length < this.storageSlots) {
      this.storage.push({ ...animalData, uid: Date.now() + Math.random() });
      this.save();
      return { placed: true, where: 'inventory' };
    } else {
      const sellPrice = this.sellPriceOf(animalData);
      this.money += sellPrice;
      this.totalEarned += sellPrice;
      this.save();
      return { placed: false, autoSold: true, sellPrice };
    }
  }

  claimOfflineEarnings() {
    if (!this.offlineEarnings) return 0;
    const earned = this.offlineEarnings.earned;
    this.offlineEarnings = null;
    this.money += earned;
    this.totalEarned += earned;
    this.save();
    return earned;
  }

  save() {
    const data = {
      lastSavedAt: Date.now(),
      money: this.money,
      totalEarned: this.totalEarned,
      power: this.power,
      pullUpLevel: this.pullUpLevel,
      pullUpCost: this.pullUpCost,
      maxBaseSlots: this.maxBaseSlots,
      baseSlotCost: this.baseSlotCost,
      storage: this.storage,
      storageSlots: this.storageSlots,
      incomePending: this.incomePending, incomeTick: this.incomeTick,
      powerPending: this.powerPending, powerTick: this.powerTick,
      selectedFoodIndex: this.selectedFoodIndex,
      unlockedFoods: this.unlockedFoods,
      inventory: this.inventory,
      indexProgress: this.indexProgress,
      totalCatches: this.totalCatches,
      luckiestCatch: this.luckiestCatch,
      autoThrow: this.autoThrow,
      rebirthCount: this.rebirthCount,
      rebirthCost: this.rebirthCost,
      legendaryBaits: this.legendaryBaits,
      magicFoodBuff: this.magicFoodBuff,
      maxReachedZoneIndex: this.maxReachedZoneIndex,
      quests: this.quests,
      equippedPets: this.equippedPets,
      autoSellRarity: this.autoSellRarity
    };
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch (e) {
      console.warn('LocalStorage save failed:', e);
    }
  }

  load() {
    try {
      const saved = localStorage.getItem(SAVE_KEY);
      if (saved) {
        const d = JSON.parse(saved);
        this.money = d.money ?? 0;
        this.totalEarned = d.totalEarned ?? 0;
        this.power = d.power ?? 10;
        this.pullUpLevel = d.pullUpLevel ?? 1;
        this.pullUpCost = d.pullUpCost ?? D.pullUpCostStart;
        this.maxBaseSlots = d.maxBaseSlots ?? 4;
        this.baseSlotCost = d.baseSlotCost ?? D.slotCostStart;
        this.storage = d.storage ?? [];
        this.storage.forEach(it => { const a = ZONES.flatMap(z => z.animals).find(x => x.id === it.id); if (a) { it.name = a.name; it.baseCps = a.baseCps; } });
        this.storageSlots = d.storageSlots ?? 5;
        this.incomePending = d.incomePending ?? 0; this.incomeTick = d.incomeTick ?? 0;
        this.powerPending = d.powerPending ?? 0; this.powerTick = d.powerTick ?? 0;
        this.selectedFoodIndex = d.selectedFoodIndex ?? 0;
        this.unlockedFoods = d.unlockedFoods ?? [0];
        this.inventory = d.inventory ?? [];
        // Nama tampilan selalu ikut gameData (id tetap), supaya save lama ikut nama baru (mis. "Pastel Chick" → "Farm Chick").
        // baseCps juga ikut gameData, karena mode hard memadatkan penghasilan per zona.
        const byId = {};
        ZONES.forEach(z => z.animals.forEach(a => { byId[a.id] = a; }));
        this.inventory.forEach(it => { const a = byId[it.id]; if (a) { it.name = a.name; it.baseCps = a.baseCps; } });
        if (d.luckiestCatch && byId[d.luckiestCatch.id]) d.luckiestCatch.name = byId[d.luckiestCatch.id].name;
        this.indexProgress = d.indexProgress ?? {};
        this.totalCatches = d.totalCatches ?? 0;
        this.luckiestCatch = d.luckiestCatch ?? null;
        this.autoThrow = d.autoThrow ?? false;
        this.rebirthCount = d.rebirthCount ?? 0;
        this.rebirthCost = d.rebirthCost ?? D.rebirthCostStart;
        this.legendaryBaits = d.legendaryBaits ?? 0;
        this.magicFoodBuff = d.magicFoodBuff ?? 0;
        this.maxReachedZoneIndex = d.maxReachedZoneIndex ?? 0;
        // Progres quest dari save, teks (judul/deskripsi) tetap dari definisi terbaru
        if (d.quests) this.quests = this.quests.map(q => {
          const sq = d.quests.find(x => x.id === q.id);
          return sq ? { ...q, current: sq.current, completed: sq.completed, claimed: sq.claimed } : q;
        });
        if (d.equippedPets) this.equippedPets = d.equippedPets.filter(uid => this.inventory.some(a => a.uid === uid));
        if (d.autoSellRarity) this.autoSellRarity = d.autoSellRarity;

        // Offline earnings: jika pemain kembali setelah >= 60 detik (maks 2 jam) dan Pen menghasilkan uang
        if (d.lastSavedAt) {
          const elapsedSec = Math.floor((Date.now() - d.lastSavedAt) / 1000);
          const cps = this.getCurrentCps();
          if (elapsedSec >= 60 && cps > 0) {
            const capped = Math.min(elapsedSec, 7200);
            const earned = Math.floor(cps * capped);
            if (earned > 0) this.offlineEarnings = { earned, seconds: capped };
          }
        }
      }
    } catch (e) {
      console.warn('LocalStorage load failed:', e);
    }
  }

  reset() {
    localStorage.removeItem(SAVE_KEY);
    window.location.reload();
  }
}

export function formatNum(n) {
  if (n === undefined || n === null || isNaN(n)) return '0';
  if (n < 1000) return Math.floor(n).toString();
  const suffixes = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx'];
  const exp = Math.min(Math.floor(Math.log10(n) / 3), suffixes.length - 1);
  const shortVal = (n / Math.pow(10, exp * 3)).toFixed(1);
  return `${shortVal}${suffixes[exp]}`;
}

