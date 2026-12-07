// Zoo Toss — preset kesulitan (ekonomi & progres). Daftar lengkap angka & alasannya: BALANCE.md.
//
//   easy = angka asli prototype (cepat naik zona) → untuk testing dev
//   hard = rate jauh lebih rendah → untuk demo
//
// Cara memilih: tambahkan ?mode=easy atau ?mode=hard di URL. Pilihan diingat di perangkat itu.
// Bawaan (belum pernah memilih) = hard, supaya demo tidak tak sengaja jalan di mode easy.
// Tiap mode punya save sendiri, jadi progres easy tidak terbawa ke hard.

export const PRESETS = {
  easy: {
    label: 'Easy',
    distPerPower: 10 / 12,     // jarak (m) per 1 Power sebelum dikali timing & angin (layout AD: Lobby 0–30 m)
    meterSpeedMul: 1,          // kecepatan jarum meter (1 = asli)
    pullUpRateMul: 1,          // pengali Power/detik dari pull-up
    pullUpMinStep: 0,          // laju minimum = 1 + (level-1) × angka ini Power/detik (0 = minimum tetap 1)
    pullUpCostStart: 50,       // harga upgrade pull-up pertama
    pullUpCostGrowth: 1.8,     // harga upgrade berikutnya ×
    incomeMul: 1,              // pengali uang/detik dari hewan di kandang
    sellSeconds: 25,           // harga jual hewan = penghasilan/detik × detik ini
    foodCostMul: 1,            // pengali harga makanan
    slotCostStart: 200,        // harga Expand Pen pertama (+2 slot)
    slotCostGrowth: 2.5,
    storageUpgradeCosts: [1000, 5000, 25000], // Inventory 5 → 10 → 15 → 20 (lebih mahal dari Expand Pen)
    rebirthCostStart: 50000,
    rebirthCostGrowth: 3.5,
    rebirthBonus: 0.5,         // +50% income & Power per rebirth
    questRewardMul: 1,
    petBonusPerCps: 0.0005,    // bonus pet yang di-equip: +0.05% per 1 $/s penghasilan pet
    petBonusCap: Infinity,     // batas bonus pet total (1 = maksimal +100%)
    zoneIncomeGrowth: null,    // null = penghasilan hewan asli (naik ~30× per zona); angka = naik × angka ini per zona
    foodCostSeconds: null,     // null = harga makanan asli × foodCostMul; angka = penghasilan hewan terendah zona × detik ini
    // --- item toko dari tim (Mystery Egg, Magic Food, tukar Power/Cash) ---
    powerBuyCostMul: 1,        // pengali harga "Boost Power %"
    powerSellCashMul: 1,       // pengali cash dari "Instant Cash" (tukar Power)
    eggCostSeconds: null,      // null = $500 × (zona terjauh+1) × foodCostMul; angka = penghasilan hewan teratas zona terjauh × detik ini
    magicFoodSeconds: null,    // null = $100 per buah; angka = penghasilan hewan terendah zona terjauh × detik ini per buah
    // --- 0.16.0 ---
    missRewardSeconds: 3,      // lemparan gagal: uang hiburan = penghasilan/detik hewan terendah (zona makanan atau zona mendarat, yang lebih kecil) × detik ini
    dailyQuestSeconds: 300,    // hadiah quest harian = penghasilan/detik hewan terendah zona terjauh × detik ini
    indexPageBonus: 0.05,      // halaman Index lengkap (semua hewan satu zona) → +5% penghasilan permanen, diklaim di Index
    powerBuyMaxMinutes: 10,    // "Boost Power" tampil di toko kalau +5% harganya ≤ sekian menit penghasilan
    cashSellMinMinutes: 1,     // "Instant Cash" tampil kalau tukar 10% Power memberi ≥ sekian menit penghasilan
    web3PowerPct: 0.25,        // item USDC Power Boost: +25% dari Power sekarang per pembelian…
    web3PowerMin: 10,          // …minimal +10
    skinCostSeconds: { farm_overalls: 3600, jungle_ranger: 7200 }, // skin cash = penghasilan/detik hewan terendah zona skin × detik ini
  },
  hard: {
    label: 'Hard',
    distPerPower: 1.5 / 12,    // layout AD (Lobby 0–30 m); 76d712a (1.0) diganti, lihat BALANCE.md
    meterSpeedMul: 1,
    pullUpRateMul: 0.08,
    pullUpMinStep: 0.15,       // 1 → 1.15 → 1.3 → 1.45 → 1.6, lalu kurva asli (level 5 = 20 × 0.08 = 1.6)
    pullUpCostStart: 250,
    pullUpCostGrowth: 3.0,
    incomeMul: 0.2,
    sellSeconds: 6,
    foodCostMul: 8,
    slotCostStart: 2000,
    slotCostGrowth: 3.5,
    storageUpgradeCosts: [5000, 25000, 125000],
    rebirthCostStart: 3000000,
    rebirthCostGrowth: 6,
    rebirthBonus: 0.2,
    questRewardMul: 0.2,
    petBonusPerCps: 0.00005,
    petBonusCap: 0.5,
    zoneIncomeGrowth: 4,
    foodCostSeconds: 1000,
    powerBuyCostMul: 500,
    powerSellCashMul: 0.2,
    eggCostSeconds: 3000,
    magicFoodSeconds: 60,
    missRewardSeconds: 3,
    dailyQuestSeconds: 300,
    indexPageBonus: 0.05,
    powerBuyMaxMinutes: 10,
    cashSellMinMinutes: 1,
    web3PowerPct: 0.25,
    web3PowerMin: 10,
    skinCostSeconds: { farm_overalls: 3600, jungle_ranger: 7200 }, // skin cash = penghasilan/detik hewan terendah zona skin × detik ini
  },
};

// Dev Mode (menggantikan Easy untuk QA/review dengan panel cheat) & Demo Mode (presentasi & pitching 5 babak).
// Keduanya memakai kurva cepat yang sama dengan easy dan berjalan lokal (ONLINE = false) dengan save terpisah.
PRESETS.dev = { ...PRESETS.easy, label: 'Dev' };
PRESETS.demo = { ...PRESETS.easy, label: 'Demo' };

const STORE_KEY = 'zootoss-mode';

// Hanya nama preset sungguhan. PRESETS[q] saja juga cocok dengan "constructor", "__proto__", "toString", dst.:
// ?mode=constructor dulu tersimpan dan merusak game permanen di browser itu (D jadi Object, semua angka NaN).
const isMode = (m) => typeof m === 'string' && Object.prototype.hasOwnProperty.call(PRESETS, m);

function resolveMode() {
  let mode = null;
  try {
    const q = new URLSearchParams(location.search).get('mode');
    if (isMode(q)) { mode = q; localStorage.setItem(STORE_KEY, q); }
    else mode = localStorage.getItem(STORE_KEY);
  } catch { /* storage diblokir */ }
  return isMode(mode) ? mode : 'hard';
}

export const MODE = resolveMode();
export const D = PRESETS[MODE];
