import { FOOD_TIERS, MUTATION_DATA, ZONES, RARITY_RANK, foodZoneOf, foodRarities, SKINS } from './gameData.js';
import { D, MODE } from './difficulty.js';
import { LEGACY_SHOP_ADDRESSES } from './web3Config.js';

/** Kunci web3Synced ('toko:wallet') milik salah satu alamat toko lama (sebelum 0.18.2)? */
const isLegacyShopKey = (key) => LEGACY_SHOP_ADDRESSES.some(a => key.startsWith(`${a.toLowerCase()}:`));

// ---------- Quest harian (sejak 0.16.0) ----------
// Tiap hari (tanggal lokal) 3 quest dipilih dari daftar ini; pilihannya tetap sama sepanjang hari itu.
// Target & hadiah dihitung saat quest dibuat, jadi ikut progres pemain (zona terjauh, laju pull-up).
const DAILY_POOL = [
  { kind: 'catch', title: 'Busy Keeper', make: () => ({ target: 8, desc: 'Catch 8 animals' }) },
  { kind: 'pullup', title: 'Daily Training', make: (s) => {
    const t = Math.max(30, Math.round(s.getPullUpRate() * 60 * 5)); // ±5 menit latihan
    return { target: t, desc: `Gain ${formatNum(t)} Power from pull-ups` };
  } },
  { kind: 'zoneCatch', title: 'Far Feeder', make: (s) => {
    // Zona yang terjangkau dengan Power sekarang (setelah Rebirth Power kembali kecil, zona terjauh bisa di luar jangkauan)
    const z = ZONES[s.reachableZoneIndex()] || ZONES[0];
    return { target: 1, zoneId: z.id, desc: `Catch an animal in ${z.name}` };
  } },
  { kind: 'mutation', title: 'Lucky Day', make: () => ({ target: 1, desc: 'Catch an animal with a mutation' }) },
  { kind: 'rarity', title: 'Rare Find', make: () => ({ target: 1, minRarity: 'Rare', desc: 'Catch a Rare or better animal' }) },
];
const DAILY_COUNT = 3;

// ---------- Achievement (sejak 0.19.0) ----------
// Tujuan jangka panjang. Tiap achievement terbuka memberi +ACHIEVEMENT_BONUS penghasilan permanen (tidak hilang
// saat Rebirth). stat(s) = progres sekarang, dibandingkan dengan target.
const zoneIdx = (id) => Math.max(0, ZONES.findIndex(z => z.id === id));
const caughtWhere = (s, pred) => ZONES.some(z => z.animals.some(a => pred(a) && (s.indexProgress[a.id] || []).length));
const indexPagesDone = (s) => ZONES.filter(z => s.zonePageComplete(z)).length;
export const ACHIEVEMENT_BONUS = 0.01;
export const ACHIEVEMENTS = [
  { id: 'catch_10', title: 'First Steps', desc: 'Catch 10 animals', target: 10, stat: s => s.totalCatches },
  { id: 'catch_100', title: 'Zookeeper', desc: 'Catch 100 animals', target: 100, stat: s => s.totalCatches },
  { id: 'catch_1000', title: 'Animal Magnet', desc: 'Catch 1,000 animals', target: 1000, stat: s => s.totalCatches },
  { id: 'catch_10000', title: 'Living Legend', desc: 'Catch 10,000 animals', target: 10000, stat: s => s.totalCatches },
  { id: 'zone_jungle', title: 'Into the Wild', desc: 'Throw into the Jungle', target: zoneIdx('jungle'), stat: s => s.maxReachedZoneIndex, step: true },
  { id: 'zone_lava', title: 'Hot Stuff', desc: 'Throw into the Lava zone', target: zoneIdx('lava'), stat: s => s.maxReachedZoneIndex, step: true },
  { id: 'zone_christmas', title: 'Winter Wonder', desc: 'Throw into Christmas', target: zoneIdx('christmas'), stat: s => s.maxReachedZoneIndex, step: true },
  { id: 'zone_galaxy', title: 'To the Stars', desc: 'Throw into the Galaxy', target: zoneIdx('galaxy'), stat: s => s.maxReachedZoneIndex, step: true },
  { id: 'throw_5000', title: 'Edge of the World', desc: 'Throw 5,000 m', target: 5000, stat: s => s.bestDistance },
  { id: 'rebirth_1', title: 'Born Again', desc: 'Rebirth once', target: 1, stat: s => s.rebirthCount },
  { id: 'rebirth_5', title: 'Phoenix', desc: 'Rebirth 5 times', target: 5, stat: s => s.rebirthCount },
  { id: 'rebirth_10', title: 'Eternal', desc: 'Rebirth 10 times', target: 10, stat: s => s.rebirthCount },
  { id: 'earn_1m', title: 'Millionaire', desc: 'Earn $1M in total', target: 1e6, stat: s => s.totalEarned },
  { id: 'earn_1b', title: 'Billionaire', desc: 'Earn $1B in total', target: 1e9, stat: s => s.totalEarned },
  { id: 'earn_1t', title: 'Tycoon', desc: 'Earn $1T in total', target: 1e12, stat: s => s.totalEarned },
  { id: 'index_3', title: 'Collector', desc: 'Complete 3 Index pages', target: 3, stat: indexPagesDone },
  { id: 'index_all', title: 'Completionist', desc: 'Complete every Index page', target: ZONES.length, stat: indexPagesDone },
  { id: 'rainbow', title: 'Over the Rainbow', desc: 'Catch a Rainbow animal', target: 1,
    stat: s => (Object.values(s.indexProgress).some(m => (m || []).includes('Rainbow')) ? 1 : 0) },
  { id: 'mythic', title: 'Myth Hunter', desc: 'Catch a Mythic animal', target: 1, stat: s => (caughtWhere(s, a => a.rarity === 'Mythic') ? 1 : 0) },
];
// Quest awal (sekali seumur save) memakai id lama; jenis progresnya:
const STARTER_KIND = { q_pullup: 'pullup', q_catches: 'catch', q_distance: 'distance', q_mutation: 'mutation' };

/**
 * Tanggal hari ini (YYYY-MM-DD). timeZone = zona waktu IANA pemain (server memakainya supaya quest harian berganti
 * di tengah malam waktu pemain, bukan UTC); tanpa itu = waktu lokal perangkat.
 */
export const todayKey = (timeZone = null) => {
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch { /* zona waktu tidak dikenal: pakai waktu lokal */ }
  }
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** k indeks berbeda dari 0..n-1, acak tapi tetap untuk seed yang sama (FNV-1a + Fisher–Yates). */
function seededPick(seed, n, k) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const idx = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
    const j = h % (i + 1);
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.slice(0, k);
}

// Save terpisah per mode (difficulty.js). Save lama tanpa akhiran = progres mode easy.
export const saveKeyOf = (mode) => (mode === 'easy' ? 'ZooToss_SaveData_v1' : `ZooToss_SaveData_v1_${mode}`);
export const SAVE_KEY = saveKeyOf(MODE);

/** Ringkasan sebuah objek save, untuk dialog "pakai save yang mana" saat login. */
export function saveSummary(d) {
  return {
    power: d?.power ?? 10,
    money: d?.money ?? 0,
    catches: d?.totalCatches ?? 0,
    rebirths: d?.rebirthCount ?? 0,
    zone: (ZONES[d?.maxReachedZoneIndex ?? 0] || ZONES[0]).name,
  };
}

/** Save tanpa progres berarti: belum pernah menangkap, belum Rebirth, Power awal, tanpa item USDC. */
export function isFreshSave(d) {
  return !d || ((d.totalCatches ?? 0) === 0 && (d.rebirthCount ?? 0) === 0 && (d.power ?? 10) <= 10 && !((d.legendaryBaits ?? 0) > 0));
}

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
  /**
   * @param {object} [opts]
   * @param {object} [opts.data]     isi save (mis. dari server); tanpa ini dimuat dari localStorage
   * @param {boolean} [opts.persist] false = save() tidak menulis localStorage (server, mode online)
   */
  constructor({ data, persist = true } = {}) {
    this.persist = persist;
    this.timeZone = null; // zona waktu pemain untuk quest harian (diisi server dari permintaan)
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
    this.throwPower = null; // Power yang dipakai untuk melempar (slider); null = Power penuh. Power asli tidak berkurang.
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
    this.bestDistance = 0;        // lemparan terjauh (meter), untuk achievement & leaderboard (sejak 0.19.0)
    this.achievements = [];       // id achievement yang sudah terbuka (ACHIEVEMENTS)
    
    // Daily & Dynamic Quests System
    this.quests = [
      { id: 'q_pullup', title: 'Hard Training', desc: 'Reach 50 Power with pull-ups', target: 50, current: 0, rewardCash: Math.round(500 * D.questRewardMul), completed: false, claimed: false },
      { id: 'q_catches', title: 'Jungle Hunter', desc: 'Catch 5 animals', target: 5, current: 0, rewardCash: Math.round(1200 * D.questRewardMul), completed: false, claimed: false },
      { id: 'q_distance', title: 'Rocket Throw', desc: 'Throw 170 m in one go', target: 170, current: 0, rewardCash: Math.round(3500 * D.questRewardMul), completed: false, claimed: false },
      { id: 'q_mutation', title: 'Golden Touch', desc: 'Catch 1 animal with a rare mutation', target: 1, current: 0, rewardCash: Math.round(8000 * D.questRewardMul), completed: false, claimed: false }
    ];

    this.daily = null; // { date: 'YYYY-MM-DD', list: [quest harian] } — dibuat lewat ensureDaily()
    this.indexClaimed = []; // id zona yang bonus halaman Index-nya sudah diklaim
    // Pembelian USDC yang sudah dikreditkan ke save ini: { 'kontrak:wallet': { power: unit, bait: unit } }
    this.web3Synced = {};
    this.web3Legacy = false; // save dari sebelum 0.16.0 (pembelian dulu dikreditkan langsung, lihat applyWeb3Inventory)
    // Jumlah USDC Power Boost yang sudah dikreditkan. Dipakai ulang setelah Rebirth (Power Boost "permanen").
    this.web3PowerBuys = 0;
    this.dailyAutoClaimed = 0; // hadiah quest harian kemarin yang otomatis diberikan saat ganti hari (untuk notice)

    this.savedAt = 0;     // waktu save terakhir (ms), dibandingkan dengan save di cloud
    this.onSaved = null;  // dipasang main.js: dipanggil tiap save() untuk menjadwalkan upload ke cloud

    this.equippedPets = []; // UIDs of equipped companion pets (max 2)
    this.autoSellRarity = 'None'; // 'None', 'Common', 'Common+Rare'
    this.ownedSkins = ['classic']; // skin Zookeeper yang dimiliki (tetap setelah Rebirth)
    this.equippedSkin = 'classic';

    // Dicatat server (sejak 0.21.0): save dihitung & disimpan server, bukan browser
    this.lastSettledAt = 0; // waktu server terakhir gaji / latihan dibayar (ms)
    this.lastThrowAt = 0;   // waktu server lemparan terakhir (batas kecepatan lempar)
    this.lastWeb3SyncAt = 0; // waktu server baca pembelian USDC terakhir (batas kecepatan baca chain)
    this.nickname = '';     // nama di leaderboard
    this.serverAuth = 0;    // versi pemeriksaan save lama oleh server (sanitizeSaveData)
    this.rev = 0;           // nomor revisi save di server (cegah dua permintaan menimpa satu sama lain)

    // Battle (sejak 0.22.0, src/battleRules.js). team = uid hewan Pen (urutan = depan dulu), juga tim pertahanan.
    this.battle = GameState.freshBattle();
    this.battleLive = null; // battle bergiliran yang sedang berjalan (battleRules.createBattle), null = tidak ada
    this.animalWins = {};   // uid hewan → jumlah kemenangan battle (Champion di battleRules.CHAMPION_WINS)
    this.nftTokens = {};    // uid hewan → token id NFT Champion yang sudah di-mint

    if (data !== undefined) this.loadData(data || {});
    else this.load();
  }

  /** Data battle awal. energy = battle tersisa hari `day` (diisi ulang saat hari berganti). */
  static freshBattle() {
    return { trophies: 0, best: 0, energy: null, day: '', wins: 0, losses: 0, team: [], recent: [] };
  }

  // ---------- Quest harian ----------
  /**
   * Buat quest harian baru kalau tanggal lokal sudah MAJU (format YYYY-MM-DD bisa dibandingkan sebagai teks).
   * Tanggal mundur (jam/zona waktu diubah) tidak membuat quest baru, jadi tidak bisa dipakai untuk quest tanpa batas.
   * Quest kemarin yang sudah selesai tapi belum diklaim tidak hangus: hadiahnya diberikan otomatis (dailyAutoClaimed).
   */
  ensureDaily() {
    const today = todayKey(this.timeZone);
    if (this.daily?.date && this.daily.date >= today) return false;
    const unclaimed = (this.daily?.list || []).filter(q => q.completed && !q.claimed);
    const autoClaimed = unclaimed.reduce((sum, q) => sum + (q.rewardCash || 0), 0);
    if (autoClaimed > 0) {
      this.money += autoClaimed;
      this.totalEarned += autoClaimed;
      this.dailyAutoClaimed += autoClaimed;
    }
    const reward = this.dailyQuestReward();
    this.daily = {
      date: today,
      list: seededPick(today, DAILY_POOL.length, DAILY_COUNT).map(i => {
        const p = DAILY_POOL[i];
        return { id: `d_${p.kind}`, daily: true, kind: p.kind, title: p.title, current: 0, completed: false, claimed: false, rewardCash: reward, ...p.make(this) };
      }),
    };
    // Quest harian baru saja bukan progres: jangan majukan savedAt, supaya perangkat kedua yang dibuka hari ini
    // tetap mengunduh save cloud yang lebih baru tanpa dialog "Two saves found" (kecuali ada hadiah yang dibayar).
    if (autoClaimed === 0) this._lastContentKey = this._contentKey();
    this.save();
    return true;
  }

  /** Zona terjauh yang bisa dicapai dengan Power sekarang (jarum di MAX ×2, tanpa angin), maksimal zona terjauh. */
  reachableZoneIndex() {
    const maxDist = this.power * D.distPerPower * 2;
    let idx = 0;
    ZONES.forEach((z, i) => { if (maxDist >= z.minDist) idx = i; });
    return Math.min(idx, this.maxReachedZoneIndex);
  }

  /** Hadiah quest harian: penghasilan hewan terendah di zona terjauh × D.dailyQuestSeconds. */
  dailyQuestReward() {
    const z = this.getFarthestZone();
    return Math.max(10, Math.round(z.animals[0].baseCps * D.incomeMul * D.dailyQuestSeconds));
  }

  /** Milidetik sampai quest harian berganti (tengah malam waktu lokal). */
  msToDailyReset() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1) - now;
  }

  /** Semua quest: harian dulu, lalu quest awal. */
  allQuests() {
    this.ensureDaily();
    return [...this.daily.list, ...this.quests];
  }

  hasClaimableQuest() {
    return this.allQuests().some(q => q.completed && !q.claimed);
  }

  // ---------- Bonus halaman Index ----------
  /** Semua hewan di zona ini sudah pernah ditangkap (mutasi apa pun). */
  zonePageComplete(zone) {
    return zone.animals.every(a => (this.indexProgress[a.id] || []).length > 0);
  }

  canClaimIndexPage(zone) {
    return this.zonePageComplete(zone) && !this.indexClaimed.includes(zone.id);
  }

  claimIndexPage(zone) {
    if (!this.canClaimIndexPage(zone)) return false;
    this.indexClaimed.push(zone.id);
    this.save();
    return true;
  }

  hasClaimableIndexPage() {
    return ZONES.some(z => this.canClaimIndexPage(z));
  }

  /** +D.indexPageBonus penghasilan per halaman Index yang diklaim (permanen, tidak hilang saat Rebirth). */
  getIndexBonusMultiplier() {
    return 1 + this.indexClaimed.length * D.indexPageBonus;
  }

  // ---------- Lemparan gagal ----------
  /**
   * Uang hiburan saat makanan mendarat di zona yang salah: penghasilan/detik hewan terendah di zona makanan
   * atau zona mendarat (yang lebih kecil, supaya tidak bisa "farming" dengan melempar makanan murah jauh-jauh)
   * × D.missRewardSeconds. Minimal $1.
   */
  missReward(food, landedZone) {
    const fz = foodZoneOf(food) || landedZone;
    const low = (z) => z.animals[0].baseCps * D.incomeMul;
    return Math.max(1, Math.round(Math.min(low(fz), low(landedZone)) * D.missRewardSeconds));
  }

  addCash(amount) {
    this.money += amount;
    this.totalEarned += amount;
    this.save();
  }

  // ---------- Item toko yang baru tampil saat layak ----------
  /** "Boost Power" tampil kalau +5% harganya ≤ D.powerBuyMaxMinutes menit penghasilan. */
  powerBuyWorthIt() {
    const perMin = this.getCurrentCps() * 60;
    return perMin > 0 && this.powerBuyQuote(5).cost <= perMin * D.powerBuyMaxMinutes;
  }

  /** "Instant Cash" tampil kalau menukar 10% Power memberi ≥ D.cashSellMinMinutes menit penghasilan. */
  cashSellWorthIt() {
    const perMin = this.getCurrentCps() * 60;
    return perMin > 0 && this.cashFromPowerQuote(10).cashGain >= perMin * D.cashSellMinMinutes;
  }

  // ---------- Pembelian USDC (web3) ----------
  /** Power dari satu pembelian USDC Power Boost: +D.web3PowerPct dari Power sekarang, minimal D.web3PowerMin. */
  web3PowerGain() {
    return Math.max(D.web3PowerMin, Math.round(this.power * D.web3PowerPct));
  }

  /**
   * Sinkron pembelian USDC dari kontrak. Kontrak menyimpan TOTAL unit yang pernah dibeli per wallet
   * (Power Boost 100 unit per pembelian, Legendary Bait 5 unit). Save mencatat unit yang sudah dikreditkan
   * per kontrak+wallet dan hanya mengkreditkan selisihnya. Jadi pembelian tetap masuk walau tab tertutup
   * sebelum konfirmasi, di perangkat baru, setelah data browser dihapus, atau di save mode lain.
   * Save dari sebelum 0.16.0 sudah mengkreditkan pembelian langsung saat transaksi sukses, jadi sinkron pertama
   * di save seperti itu hanya mencatat angka on-chain tanpa memberi item lagi (mencegah item dobel). Itu hanya
   * berlaku untuk alamat toko lama: toko yang live sejak 0.18.2 tidak pernah dikreditkan langsung, jadi semua
   * pembelian di sana selalu dikreditkan (dulu pembelian pertama save lama di toko baru bisa "tertelan").
   * @returns {{ buys: number, powerGained: number, baits: number }}
   */
  applyWeb3Inventory(key, powerUnits, baitUnits, powerPerBuy = 100) {
    let rec = this.web3Synced[key];
    if (!rec) {
      const legacy = this.web3Legacy && isLegacyShopKey(key);
      rec = this.web3Synced[key] = legacy ? { power: powerUnits, bait: baitUnits } : { power: 0, bait: 0 };
    }
    const buys = Math.max(0, Math.floor((powerUnits - rec.power) / Math.max(1, powerPerBuy)));
    let powerGained = 0;
    for (let i = 0; i < buys; i++) {
      const g = this.web3PowerGain();
      this.power += g;
      powerGained += g;
    }
    this.web3PowerBuys += buys;
    rec.power += buys * powerPerBuy;
    const baits = Math.max(0, baitUnits - rec.bait);
    this.legendaryBaits = (this.legendaryBaits || 0) + baits;
    rec.bait += baits;
    this.save();
    return { buys, powerGained, baits };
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
    const best = Math.min(5000, Math.floor(distance || 0));
    const changed = farthestIdx > this.maxReachedZoneIndex || best > this.bestDistance;
    if (farthestIdx > this.maxReachedZoneIndex) this.maxReachedZoneIndex = farthestIdx;
    if (best > this.bestDistance) this.bestDistance = best;
    if (changed) this.save();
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

  /** Harga skin cash: penghasilan/detik hewan terendah zona skin × D.skinCostSeconds. null = bukan skin cash. */
  skinCost(id) {
    const skin = SKINS.find(k => k.id === id);
    if (!skin || skin.unlock !== 'cash') return null;
    const z = ZONES.find(zz => zz.id === skin.zone) || ZONES[0];
    const secs = D.skinCostSeconds?.[id] ?? 1800;
    return Math.max(1000, Math.round(z.animals[0].baseCps * D.incomeMul * secs));
  }

  /** Beli skin cash (langsung dipakai). false kalau sudah dimiliki, bukan skin cash, atau uang kurang. */
  buySkin(id) {
    if (this.ownedSkins.includes(id)) return false;
    const cost = this.skinCost(id);
    if (cost === null || this.money < cost) return false;
    this.money -= cost;
    this.ownedSkins.push(id);
    this.equippedSkin = id;
    this.save();
    return true;
  }

  /** Buka skin USDC yang pembeliannya terbaca di kontrak (server: web3Sync). true kalau baru dibuka. */
  unlockSkin(id) {
    if (this.ownedSkins.includes(id) || !SKINS.some(k => k.id === id)) return false;
    this.ownedSkins.push(id);
    return true;
  }

  equipSkin(id) {
    if (!this.ownedSkins.includes(id)) return false;
    this.equippedSkin = id;
    this.save();
    return true;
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

  /**
   * Progres quest awal & harian.
   *   'pullup' (Power didapat) · 'catch' (jumlah) · 'distance' (meter) · 'mutation' (nama mutasi)
   *   'rarity' (rarity tangkapan) · 'zoneCatch' (id zona tangkapan)
   */
  checkQuest(type, value) {
    let questUpdated = false;
    this.allQuests().forEach(q => {
      if (q.completed || (q.kind || STARTER_KIND[q.id]) !== type) return;
      if (type === 'pullup' || type === 'catch') q.current = Math.min(q.target, q.current + value);
      else if (type === 'distance') { if (value >= q.target) q.current = q.target; }
      else if (type === 'mutation') { if (value && value !== 'Normal') q.current = q.target; }
      else if (type === 'rarity') { if (RARITY_RANK.indexOf(value) >= RARITY_RANK.indexOf(q.minRarity)) q.current = q.target; }
      else if (type === 'zoneCatch') { if (value === q.zoneId) q.current = q.target; }
      if (q.current >= q.target) {
        q.completed = true;
        questUpdated = true;
      }
    });
    if (questUpdated) this.save();
    return questUpdated;
  }

  claimQuest(id) {
    const q = this.allQuests().find(x => x.id === id);
    if (q && q.completed && !q.claimed) {
      q.claimed = true;
      this.money += q.rewardCash;
      this.totalEarned += q.rewardCash;
      this.save();
      return q.rewardCash;
    }
    return 0;
  }

  /**
   * Penghasilan dasar satu hewan per detik (sebelum rebirth & bonus pet), sesuai mode.
   * Tidak dibulatkan setelah dikali incomeMul: di mode hard Rabbit = 3 × 0.2 = 0.6 $/s ($36/menit), dulu jadi $0.
   */
  incomeOf(item) {
    return Math.floor(item.baseCps * (MUTATION_DATA[item.mutation]?.multiplier || 1)) * D.incomeMul;
  }

  /** Harga jual = penghasilan per detik x D.sellSeconds (minimal $10). Gimmick Christmas: +50% harga jual. */
  sellPriceOf(item) {
    const base = Math.max(10, Math.floor(item.baseCps * (MUTATION_DATA[item.mutation]?.multiplier || 1) * D.incomeMul * D.sellSeconds));
    const isChristmas = item.zoneName === 'Christmas' || ZONES.find(z => z.id === 'christmas')?.animals.some(a => a.id === item.id);
    return isChristmas ? Math.floor(base * 1.5) : base;
  }

  /** Power yang dipakai untuk lemparan berikutnya: pilihan slider, paling besar Power sekarang. */
  getThrowPower() {
    return Math.max(1, Math.min(this.power, this.throwPower ?? this.power));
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
      // USDC Power Boost itu permanen: dipakai ulang di atas Power awal (tiap boost +25% / minimal +10).
      // Dulu Power hasil beli USDC ikut hilang saat Rebirth dan tidak pernah dikreditkan lagi.
      for (let i = 0; i < this.web3PowerBuys; i++) this.power += this.web3PowerGain();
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

  /**
   * Power per detik saat latihan pull-up (dengan Rebirth & bonus pet). Tidak dibulatkan: pecahan dikumpulkan
   * di powerPending dan dibayar sebagai Power bulat tiap menit (main.js). Dulu dibulatkan ke bawah, sehingga di
   * mode hard level 1–5 sama-sama 1/detik dan upgrade level 2–5 tidak menambah apa-apa.
   * Minimum naik D.pullUpMinStep per level supaya tiap upgrade tetap terasa saat kurva asli masih di bawah 1.
   */
  getPullUpRate() {
    const baseRate = Math.floor(1 + Math.pow(this.pullUpLevel, 1.4) * 2);
    const minRate = 1 + (this.pullUpLevel - 1) * D.pullUpMinStep;
    return Math.max(baseRate * D.pullUpRateMul, minRate) * this.getRebirthMultiplier() * this.getEquippedBonusMultiplier();
  }

  /** Uang per detik dari Pen. Tidak dibulatkan (lihat incomeOf); pecahan dibawa ke pembayaran berikutnya. */
  getCurrentCps() {
    const rawCps = this.inventory.reduce((sum, item) => {
      const mutMul = MUTATION_DATA[item.mutation]?.multiplier || 1.0;
      return sum + Math.floor(item.baseCps * mutMul);
    }, 0);
    return rawCps * D.incomeMul * this.getRebirthMultiplier() * this.getEquippedBonusMultiplier() * this.getIndexBonusMultiplier()
      * this.getAchievementMultiplier();
  }

  // ---------- Achievement ----------
  /** +1% penghasilan per achievement terbuka (permanen). */
  getAchievementMultiplier() {
    return 1 + this.achievements.length * ACHIEVEMENT_BONUS;
  }

  /** Progres semua achievement: { ...definisi, current, done }. */
  achievementList() {
    return ACHIEVEMENTS.map(a => {
      const current = Math.max(0, a.stat(this) || 0);
      return { ...a, current, done: this.achievements.includes(a.id) };
    });
  }

  /** Buka achievement yang targetnya sudah tercapai. @returns {object[]} achievement yang baru terbuka */
  checkAchievements() {
    const fresh = this.achievementList().filter(a => !a.done && a.current >= a.target);
    if (!fresh.length) return [];
    fresh.forEach(a => this.achievements.push(a.id));
    this.save();
    return fresh;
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
  /**
   * Jual semua hewan Inventory. uids (opsional) = hanya hewan yang ditampilkan di dialog konfirmasi: tangkapan
   * yang masuk Inventory saat dialog masih terbuka tidak ikut terjual.
   */
  sellAllStorage(uids = null) {
    const pick = uids ? new Set(uids) : null;
    const sold = pick ? this.storage.filter(a => pick.has(a.uid)) : this.storage;
    const total = sold.reduce((s, a) => s + this.sellPriceOf(a), 0);
    const count = sold.length;
    this.storage = pick ? this.storage.filter(a => !pick.has(a.uid)) : [];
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
      this.inventory.push({ ...animalData, uid: this.newUid() });
      this.save();
      return { placed: true, where: 'pen' };
    } else if (this.storage.length < this.storageSlots) {
      this.storage.push({ ...animalData, uid: this.newUid() });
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

  /**
   * uid hewan baru yang belum dipakai. Dulu Date.now() + Math.random(): bisa kembar kalau beberapa hewan masuk di
   * milidetik yang sama (pecahan di angka sebesar itu hanya ±4096 nilai). Sejak 0.21.0 server memilih hewan lewat uid.
   */
  newUid() {
    let uid = Date.now();
    for (const a of [...this.inventory, ...this.storage]) if (a.uid >= uid) uid = Math.floor(a.uid) + 1;
    return uid;
  }

  /** Objek save: sama persis dengan yang disimpan di localStorage dan di server game. */
  toSaveData() {
    return {
      savedAt: this.savedAt, // kapan terakhir disimpan (ms); dipakai memilih save yang lebih baru antar perangkat
      money: this.money,
      totalEarned: this.totalEarned,
      power: this.power,
      pullUpLevel: this.pullUpLevel,
      pullUpCost: this.pullUpCost,
      maxBaseSlots: this.maxBaseSlots,
      baseSlotCost: this.baseSlotCost,
      storage: this.storage,
      storageSlots: this.storageSlots,
      incomePending: this.incomePending, incomeTick: this.incomeTick, throwPower: this.throwPower,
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
      bestDistance: this.bestDistance,
      achievements: this.achievements,
      quests: this.quests,
      daily: this.daily,
      indexClaimed: this.indexClaimed,
      web3Synced: this.web3Synced,
      web3Legacy: this.web3Legacy,
      web3PowerBuys: this.web3PowerBuys,
      isTraining: this.isTraining, // server membayar Power latihan di antara permintaan (sejak 0.21.0)
      lastSettledAt: this.lastSettledAt,
      lastThrowAt: this.lastThrowAt,
      lastWeb3SyncAt: this.lastWeb3SyncAt,
      nickname: this.nickname,
      serverAuth: this.serverAuth,
      rev: this.rev,
      battle: this.battle,
      battleLive: this.battleLive,
      animalWins: this.animalWins,
      nftTokens: this.nftTokens,
      equippedPets: this.equippedPets,
      ownedSkins: this.ownedSkins, equippedSkin: this.equippedSkin,
      autoSellRarity: this.autoSellRarity
    };
  }

  /** Isi save tanpa bagian yang berubah tiap detik (waktu & hitungan payout berjalan), untuk menilai "ada perubahan". */
  _contentKey() {
    const { savedAt, incomePending, incomeTick, powerPending, powerTick, ...rest } = this.toSaveData();
    return JSON.stringify(rest);
  }

  save() {
    // savedAt = versi save (cloud save memakainya untuk mendeteksi perubahan antar perangkat), jadi hanya maju kalau
    // isinya benar-benar berubah. Save saat tab ditutup tanpa progres baru tidak boleh tampak sebagai "perubahan".
    const key = this._contentKey();
    if (key !== this._lastContentKey) {
      this.savedAt = Date.now();
      this._lastContentKey = key;
    }
    const data = this.toSaveData();
    if (this.persist) {
      try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(data));
      } catch (e) {
        console.warn('LocalStorage save failed:', e);
      }
    }
    this.onSaved?.(data);
  }

  load() {
    try {
      const saved = localStorage.getItem(SAVE_KEY);
      if (saved) this.loadData(JSON.parse(saved));
    } catch (e) {
      console.warn('LocalStorage load failed:', e);
    }
  }

  /**
   * Pakai save dari cloud di tempat (tanpa reload): isi state, lalu tulis ke localStorage dengan savedAt aslinya.
   * Tidak memanggil onSaved, jadi tidak memicu upload balik.
   */
  applySaveData(d) {
    this.loadData(d);
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.toSaveData()));
    } catch (e) {
      console.warn('LocalStorage save failed:', e);
    }
  }

  /** Isi state dari objek save (localStorage atau cloud). */
  loadData(d) {
    this.savedAt = d.savedAt ?? 0;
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
    this.throwPower = d.throwPower ?? null;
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
    const rawIndex = d.indexProgress && typeof d.indexProgress === 'object' ? d.indexProgress : {};
    this.indexProgress = {};
    for (const [k, v] of Object.entries(rawIndex)) {
      this.indexProgress[k] = Array.isArray(v) ? v : (v instanceof Set ? [...v] : []);
    }
    this.totalCatches = d.totalCatches ?? 0;
    this.luckiestCatch = d.luckiestCatch ?? null;
    this.autoThrow = d.autoThrow ?? false;
    this.rebirthCount = d.rebirthCount ?? 0;
    this.rebirthCost = d.rebirthCost ?? D.rebirthCostStart;
    this.legendaryBaits = d.legendaryBaits ?? 0;
    this.magicFoodBuff = d.magicFoodBuff ?? 0;
    this.maxReachedZoneIndex = d.maxReachedZoneIndex ?? 0;
    // Save sebelum 0.19.0 belum mencatat jarak terbaik: pakai awal zona terjauh yang pernah dicapai
    this.bestDistance = d.bestDistance ?? (ZONES[this.maxReachedZoneIndex]?.minDist || 0);
    this.achievements = Array.isArray(d.achievements) ? d.achievements.filter(id => ACHIEVEMENTS.some(a => a.id === id)) : [];
    // Progres quest dari save, teks (judul/deskripsi) tetap dari definisi terbaru
    if (d.quests) this.quests = this.quests.map(q => {
      const sq = d.quests.find(x => x.id === q.id);
      return sq ? { ...q, current: sq.current, completed: sq.completed, claimed: sq.claimed } : q;
    });
    if (d.equippedPets) this.equippedPets = d.equippedPets.filter(uid => this.inventory.some(a => a.uid === uid));
    if (d.autoSellRarity) this.autoSellRarity = d.autoSellRarity;
    // Skin: hanya id yang dikenal; Classic selalu dimiliki; skin terpakai harus dimiliki
    const known = new Set(SKINS.map(k => k.id));
    this.ownedSkins = ['classic', ...(Array.isArray(d.ownedSkins) ? d.ownedSkins : []).filter(id => known.has(id) && id !== 'classic')];
    this.equippedSkin = this.ownedSkins.includes(d.equippedSkin) ? d.equippedSkin : 'classic';
    this.daily = d.daily ?? null;
    this.indexClaimed = d.indexClaimed ?? [];
    this.web3Synced = d.web3Synced ?? {};
    // Save tanpa web3Synced = dibuat sebelum 0.16.0: pembelian lama sudah dikreditkan (applyWeb3Inventory)
    this.web3Legacy = d.web3Legacy ?? (d.web3Synced === undefined);
    // Save dari sebelum 0.18.3 belum mencatat jumlah Power Boost: hitung dari pembelian yang sudah dikreditkan
    // di toko yang live (100 unit per pembelian; alamat toko lama tidak dihitung).
    this.web3PowerBuys = d.web3PowerBuys ?? Object.entries(this.web3Synced)
      .filter(([key]) => !isLegacyShopKey(key))
      .reduce((n, [, rec]) => n + Math.floor((rec?.power || 0) / 100), 0);
    this.isTraining = d.isTraining === true;
    this.lastSettledAt = Number.isFinite(d.lastSettledAt) ? d.lastSettledAt : 0;
    this.lastThrowAt = Number.isFinite(d.lastThrowAt) ? d.lastThrowAt : 0;
    this.lastWeb3SyncAt = Number.isFinite(d.lastWeb3SyncAt) ? d.lastWeb3SyncAt : 0;
    this.nickname = typeof d.nickname === 'string' ? d.nickname : '';
    this.serverAuth = Number.isFinite(d.serverAuth) ? d.serverAuth : 0;
    this.rev = Number.isFinite(d.rev) ? d.rev : 0;
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
    this.battle = { ...GameState.freshBattle(), ...(obj(d.battle) || {}) };
    this.battleLive = obj(d.battleLive) && Array.isArray(d.battleLive.sides) ? d.battleLive : null;
    this.animalWins = obj(d.animalWins) || {};
    this.nftTokens = obj(d.nftTokens) || {};
    this._lastContentKey = this._contentKey(); // isi yang baru dimuat = belum ada perubahan
  }

  reset() {
    this.save = () => {}; // pagehide saat reload tidak boleh menulis ulang save yang baru dihapus
    localStorage.removeItem(SAVE_KEY);
    window.location.reload();
  }
}

export function formatNum(n) {
  if (n === undefined || n === null || isNaN(n)) return '0';
  if (n < 1000) return Math.floor(n).toString();
  const suffixes = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx'];
  let exp = Math.min(Math.floor(Math.log10(n) / 3), suffixes.length - 1);
  let shortVal = (n / Math.pow(10, exp * 3)).toFixed(1);
  // 999 950 → "1000.0K" dulu: kalau pembulatan mencapai 1000, naik satu satuan ("1.0M")
  if (Number(shortVal) >= 1000 && exp < suffixes.length - 1) {
    exp += 1;
    shortVal = (n / Math.pow(10, exp * 3)).toFixed(1);
  }
  return `${shortVal}${suffixes[exp]}`;
}

