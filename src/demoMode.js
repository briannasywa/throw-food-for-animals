// Zoo Toss — Demo Mode (?mode=demo) untuk presentasi & pitching cepat.
// Alur naratif 5 babak: 1. Throw → 2. Train → 3. Collect → 4. Battle → 5. NFT.
// Berjalan 100% lokal (save terpisah `zootoss_save_demo`), tanpa menyentuh akun produksi.
import { ZONES, FOOD_TIERS, MUTATION_DATA } from './gameData.js';
import { CHAMPION_WINS, ENERGY_PER_DAY } from './battleRules.js';

const STEPS = [
  {
    id: 'throw',
    kicker: 'ACT 1 / 5 · THROW',
    title: 'Precision 3D Voxel Throwing',
    body: 'Instant browser 3D—no download, no wallet wall. Time the meter to launch food across 9 biomes and catch original voxel animals.',
    cta: 'Aim & Throw',
  },
  {
    id: 'train',
    kicker: 'ACT 2 / 5 · TRAIN',
    title: 'AFK Pull-Up Power Progression',
    body: 'Train at the Gym to grow Throw Power automatically every minute, unlocking farther biomes up to the 5,000 m Galaxy Rift.',
    cta: 'Start Pull-Up',
  },
  {
    id: 'collect',
    kicker: 'ACT 3 / 5 · COLLECT',
    title: 'Live 3D Pen & Rare Mutations',
    body: 'Caught animals roam live in your Pen earning passive Cash/min, boosted up to 12× by Rainbow mutations and equipped companions.',
    cta: 'Inspect Pen',
  },
  {
    id: 'battle',
    kicker: 'ACT 4 / 5 · BATTLE',
    title: '3D Voxel Stadium Combat',
    body: 'Bring your top 3 animals into the cheering Voxel Stadium for elemental turn-based battles to earn trophies and Champion wins.',
    cta: 'Open Stadium',
  },
  {
    id: 'nft',
    kicker: 'ACT 5 / 5 · NFT & USDC',
    title: 'Earn Champions → Own On-Chain',
    body: 'Win battles to crown a Champion animal, mint it as a verifiable NFT on Base, or boost progress directly with Circle USDC.',
    cta: 'View Champion NFT',
  },
];

let demoUidSeq = 0;
function makeUid() {
  return Date.now() + (++demoUidSeq) * 0.001 + Math.random() * 0.0001;
}

function healStringUids(state) {
  const map = new Map();
  let changed = false;
  const fix = (u) => {
    if (typeof u === 'number' && Number.isFinite(u)) return u;
    if (!map.has(u)) map.set(u, makeUid());
    changed = true;
    return map.get(u);
  };
  state.inventory?.forEach((a) => { a.uid = fix(a.uid); });
  state.storage?.forEach((a) => { a.uid = fix(a.uid); });
  if (Array.isArray(state.equippedPets)) state.equippedPets = state.equippedPets.map(fix);
  if (state.battle?.team) state.battle.team = state.battle.team.map(fix);
  if (state.battle && typeof state.battle.wins !== 'number') {
    state.battle.wins = 0;
    changed = true;
  }
  if (state.animalWins && map.size) {
    const nextWins = {};
    for (const [k, v] of Object.entries(state.animalWins)) nextWins[map.get(k) ?? k] = v;
    state.animalWins = nextWins;
  }
  if (state.nftTokens && map.size) {
    const nextTokens = {};
    for (const [k, v] of Object.entries(state.nftTokens)) nextTokens[map.get(k) ?? k] = v;
    state.nftTokens = nextTokens;
  }
  if (state.indexProgress && typeof state.indexProgress === 'object') {
    for (const [k, v] of Object.entries(state.indexProgress)) {
      if (!Array.isArray(v)) {
        state.indexProgress[k] = v instanceof Set ? [...v] : [];
        changed = true;
      }
    }
  }
  if (changed) state.save();
}

/**
 * Buat Demo Mode Director untuk pitching 5 babak.
 */
export function createDemoMode({
  state,
  sfx,
  isTouch = false,
  refreshAll,
  syncWorld,
  isInBattle = () => false,
  showNotice = () => {},
  teleportStation,
  enterThrow,
  startTraining,
  stopTraining,
  openPenModal,
  openBattleModal,
  openChampionsModal,
  closeAllModals,
  switchMode,
}) {
  let current = 0;

  // Siapkan state showcase yang kaya tapi tetap natural untuk pitching
  function seedDemoState(fresh = false) {
    healStringUids(state);
    if (fresh) {
      state.inventory = [];
      state.storage = [];
      state.equippedPets = [];
      state.animalWins = {};
      state.nftTokens = {};
      state.battle.team = [];
      state.battleLive = null;
      state.throwPower = null;
    }
    state.money = Math.max(state.money, 250000);
    state.totalEarned = Math.max(state.totalEarned, 250000);
    state.power = Math.max(state.power, 420); // cukup untuk lemparan dramatis melewati beberapa bioma
    state.maxBaseSlots = Math.max(state.maxBaseSlots, 10);
    state.legendaryBaits = Math.max(state.legendaryBaits, 3);
    state.maxReachedZoneIndex = Math.max(state.maxReachedZoneIndex, 4);
    for (let i = 0; i < Math.min(12, FOOD_TIERS.length); i++) {
      if (!state.unlockedFoods.includes(i)) state.unlockedFoods.push(i);
    }
    if (!state.animalWins) state.animalWins = {};
    if (!state.nftTokens) state.nftTokens = {};
    // Pastikan ada 4 hewan keren di Pen (termasuk Rainbow & Champion) kalau belum cukup
    if (state.inventory.length < 3) {
      const showcase = [
        [8, 'cosmic_dragon', 'Rainbow', true],
        [4, 'volcano_brachio', 'Gold', true],
        [2, 'jungle_tiger', 'Diamond', false],
        [1, 'giant_pastel_pig', 'Emerald', false],
      ];
      const team = [];
      for (const [zi, id, mutName, isChamp] of showcase) {
        const z = ZONES[zi];
        const spec = z.animals.find((a) => a.id === id) || z.animals[0];
        const mut = MUTATION_DATA[mutName] || MUTATION_DATA.Normal;
        const uid = makeUid();
        state.inventory.push({
          uid,
          id: spec.id,
          name: spec.name,
          rarity: spec.rarity,
          zone: z.id,
          baseCps: spec.baseCps,
          mutation: mut.name,
          multiplier: mut.multiplier,
          color: spec.color,
        });
        if (!Array.isArray(state.indexProgress[spec.id])) state.indexProgress[spec.id] = [];
        if (!state.indexProgress[spec.id].includes(mut.name)) state.indexProgress[spec.id].push(mut.name);
        if (isChamp) {
          state.animalWins[uid] = CHAMPION_WINS;
        }
        if (team.length < 3) team.push(uid);
      }
      state.battle.team = team;
      state.equippedPets = team.slice(0, 2);
    } else {
      // Pastikan minimal 2 hewan pertama punya status Champion agar Act 5 (NFT) selalu siap dipresentasikan
      const hasChamp = state.inventory.some((a) => (state.animalWins[a.uid] || 0) >= CHAMPION_WINS);
      if (!hasChamp) {
        state.inventory.slice(0, 2).forEach((a) => {
          state.animalWins[a.uid] = CHAMPION_WINS;
        });
      }
    }
    state.battle.energy = ENERGY_PER_DAY;
    state.battle.trophies = Math.max(state.battle.trophies || 0, 120);
    state.save();
    syncWorld();
    refreshAll();
  }

  // UI Director Bar (kompak, tidak menutupi tengah layar)
  const bar = document.createElement('aside');
  bar.id = 'demo-director';
  bar.className = 'zt-demo';
  bar.innerHTML = `
    <div class="zt-demo__top">
      <div class="zt-demo__steps">
        ${STEPS.map((s, i) => `<button type="button" class="zt-demo__pill" data-step="${i}">${i + 1}. ${s.id.toUpperCase()}</button>`).join('')}
      </div>
      <div class="zt-demo__sys">
        <button type="button" class="zt-demo__mini" data-act="restart" title="Restart Demo" aria-label="Restart Demo">↺</button>
        <button type="button" class="zt-demo__mini" id="demo-collapse" data-act="collapse" title="Hide / Show" aria-label="Hide or show card">▴</button>
        <button type="button" class="zt-demo__mini" data-act="exit" title="Exit to Live Mode">Exit</button>
      </div>
    </div>
    <div class="zt-demo__card">
      <div class="zt-demo__kicker" id="demo-kicker"></div>
      <div class="zt-demo__title" id="demo-title"></div>
      <p class="zt-demo__body" id="demo-body"></p>
      <div class="zt-demo__foot">
        <button type="button" class="zt-demo__nav" data-act="prev">← Prev</button>
        <button type="button" class="zt-demo__cta" id="demo-cta" data-act="run"></button>
        <button type="button" class="zt-demo__nav zt-demo__nav--next" data-act="next">Next →</button>
      </div>
    </div>
  `;
  document.body.appendChild(bar);

  const kickerEl = bar.querySelector('#demo-kicker');
  const titleEl = bar.querySelector('#demo-title');
  const bodyEl = bar.querySelector('#demo-body');
  const ctaEl = bar.querySelector('#demo-cta');
  const collapseEl = bar.querySelector('#demo-collapse');
  const pills = [...bar.querySelectorAll('.zt-demo__pill')];

  function setMinimized(min) {
    bar.classList.toggle('is-min', min);
    if (collapseEl) collapseEl.textContent = min ? '▾' : '▴';
  }

  function renderStep() {
    const s = STEPS[current];
    kickerEl.textContent = s.kicker;
    titleEl.textContent = s.title;
    bodyEl.textContent = s.body;
    ctaEl.textContent = s.cta;
    pills.forEach((p, i) => p.classList.toggle('is-on', i === current));
  }

  function runAct(index, triggerAction = true) {
    if (isInBattle()) {
      showNotice('DEMO · Finish or exit battle first');
      return;
    }
    current = (index + STEPS.length) % STEPS.length;
    renderStep();
    const s = STEPS[current];
    closeAllModals();
    if (s.id !== 'train') stopTraining();

    if (s.id === 'throw') {
      teleportStation('throw');
      if (triggerAction) {
        enterThrow();
        if (isTouch) setMinimized(true); // beri ruang penuh untuk meter lempar di HP/tablet
      }
    } else if (s.id === 'train') {
      teleportStation('gym', { keepTraining: true });
      if (triggerAction) {
        startTraining();
        if (isTouch) setMinimized(true);
      }
    } else if (s.id === 'collect') {
      teleportStation('pen');
      if (triggerAction) {
        openPenModal();
        setMinimized(true); // biar grid Pen & header modal 100% lega tanpa tertutup kartu demo
      }
    } else if (s.id === 'battle') {
      teleportStation('battle');
      if (triggerAction) {
        openBattleModal();
        setMinimized(true);
      }
    } else if (s.id === 'nft') {
      teleportStation('battle');
      if (triggerAction) {
        openChampionsModal();
        setMinimized(true);
      }
    }
  }

  bar.addEventListener('click', (e) => {
    const pill = e.target.closest('[data-step]');
    if (pill) {
      sfx?.playPop?.();
      runAct(Number(pill.dataset.step), true);
      return;
    }
    const actBtn = e.target.closest('[data-act]');
    if (!actBtn) return;
    sfx?.playPop?.();
    const act = actBtn.dataset.act;
    if (act === 'prev') { setMinimized(false); runAct(current - 1, true); }
    else if (act === 'next') { setMinimized(false); runAct(current + 1, true); }
    else if (act === 'run') runAct(current, true);
    else if (act === 'collapse') setMinimized(!bar.classList.contains('is-min'));
    else if (act === 'restart') {
      if (isInBattle()) {
        showNotice('DEMO · Finish or exit battle first');
        return;
      }
      seedDemoState(true);
      runAct(0, false);
    } else if (act === 'exit') {
      switchMode('hard');
    }
  });

  // Inisialisasi demo showcase
  seedDemoState();
  renderStep();
  teleportStation('throw');

  return { runAct, setMinimized, el: bar };
}
