// Zoo Toss — Dev Mode Cheat Panel (?mode=dev atau ?mode=easy).
// Untuk review & QA cepat: langsung mengkondisikan resource, zona, hewan (termasuk Champion siap NFT),
// battle energy, teleport stasiun, dan payout instan tanpa menunggu progres normal.
import { ZONES, FOOD_TIERS, MUTATION_DATA, SKINS } from './gameData.js';
import { CHAMPION_WINS, ENERGY_PER_DAY } from './battleRules.js';
import { saveKeyOf } from './gameState.js';
import { MODE } from './difficulty.js';

const MUTATIONS = Object.keys(MUTATION_DATA);

let uidSeq = 0;
function makeUid() {
  return Date.now() + (++uidSeq) * 0.001 + Math.random() * 0.0001;
}

/** Migrasikan UID string lama (kalau ada di save lokal dev) ke angka agar lolos validasi isUid(). */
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
 * Pasang panel cheat Dev Mode (tombol toggle di badge atas + shortcut F9).
 * @param {object} ctx
 */
export function createDevMode({ state, world, sfx, isTouch = false, refreshAll, syncWorld, teleportStation, triggerPayout, showNotice, switchMode }) {
  healStringUids(state);
  const root = document.createElement('div');
  root.id = 'dev-panel';
  root.className = 'zt-dev hidden';
  root.innerHTML = `
    <div class="zt-dev__head">
      <div>
        <div class="zt-dev__title">DEV CHEAT PANEL</div>
        <div class="zt-dev__sub">${isTouch ? 'Tap ⚙ CHEATS or Menu · Local isolated save' : 'Shortcut: F9 · Local isolated save'}</div>
      </div>
      <div class="zt-dev__head-acts">
        <button type="button" class="zt-dev__mini" data-dev="goto-demo" title="Switch to Demo Mode">Demo</button>
        <button type="button" class="zt-dev__mini" data-dev="goto-hard" title="Switch to Hard (Live) Mode">Hard</button>
        <button type="button" class="zt-dev__close" data-dev="close" aria-label="Close">✕</button>
      </div>
    </div>
    <div class="zt-dev__body">
      <div class="zt-dev__sec">
        <div class="zt-dev__label">Resources & Economy</div>
        <div class="zt-dev__grid">
          <button type="button" class="zt-dev__btn" data-dev="cash" data-val="10000">+$10K</button>
          <button type="button" class="zt-dev__btn" data-dev="cash" data-val="1000000">+$1M</button>
          <button type="button" class="zt-dev__btn" data-dev="cash" data-val="1000000000">+$1B</button>
          <button type="button" class="zt-dev__btn" data-dev="power" data-val="100">+100 Pwr</button>
          <button type="button" class="zt-dev__btn" data-dev="power" data-val="1000">+1K Pwr</button>
          <button type="button" class="zt-dev__btn" data-dev="power" data-val="10000">+10K Pwr</button>
          <button type="button" class="zt-dev__btn" data-dev="bait">+10 Leg. Bait</button>
          <button type="button" class="zt-dev__btn" data-dev="magic">+10 Magic</button>
          <button type="button" class="zt-dev__btn" data-dev="rebirth">+1 Rebirth</button>
        </div>
      </div>

      <div class="zt-dev__sec">
        <div class="zt-dev__label">Unlocks & Jump Zone</div>
        <div class="zt-dev__row">
          <select id="dev-zone-jump" class="zt-dev__sel">
            ${ZONES.map((z, i) => `<option value="${i}">${i + 1}. ${z.name} (${z.minDist}–${z.maxDist}m)</option>`).join('')}
          </select>
          <button type="button" class="zt-dev__btn zt-dev__btn--accent" data-dev="jump-zone">Set Power</button>
        </div>
        <div class="zt-dev__grid zt-dev__grid--2">
          <button type="button" class="zt-dev__btn" data-dev="unlock-all">Unlock All Foods & Skins</button>
          <button type="button" class="zt-dev__btn" data-dev="max-slots">Max Pen & Inventory</button>
        </div>
      </div>

      <div class="zt-dev__sec">
        <div class="zt-dev__label">Spawn Animal (Pen / Battle / NFT)</div>
        <div class="zt-dev__row">
          <select id="dev-sp-zone" class="zt-dev__sel">
            ${ZONES.map((z, i) => `<option value="${i}">${z.name}</option>`).join('')}
          </select>
          <select id="dev-sp-animal" class="zt-dev__sel"></select>
        </div>
        <div class="zt-dev__row">
          <select id="dev-sp-mut" class="zt-dev__sel">
            ${MUTATIONS.map((m) => `<option value="${m}">${m} (${MUTATION_DATA[m].multiplier}×)</option>`).join('')}
          </select>
          <label class="zt-dev__chk"><input type="checkbox" id="dev-sp-champ" checked> Champion (NFT)</label>
        </div>
        <div class="zt-dev__grid zt-dev__grid--2">
          <button type="button" class="zt-dev__btn zt-dev__btn--good" data-dev="spawn-animal">+ Add to Pen</button>
          <button type="button" class="zt-dev__btn zt-dev__btn--accent" data-dev="champ-team">Fill 3× Champion Team</button>
        </div>
      </div>

      <div class="zt-dev__sec">
        <div class="zt-dev__label">Teleport Station</div>
        <div class="zt-dev__grid zt-dev__grid--5">
          <button type="button" class="zt-dev__btn" data-dev="tp" data-val="throw">Throw</button>
          <button type="button" class="zt-dev__btn" data-dev="tp" data-val="gym">Gym</button>
          <button type="button" class="zt-dev__btn" data-dev="tp" data-val="shop">Shop</button>
          <button type="button" class="zt-dev__btn" data-dev="tp" data-val="pen">Pen</button>
          <button type="button" class="zt-dev__btn" data-dev="tp" data-val="battle">Arena</button>
        </div>
      </div>

      <div class="zt-dev__sec">
        <div class="zt-dev__label">QA & State Shortcuts</div>
        <div class="zt-dev__grid zt-dev__grid--3">
          <button type="button" class="zt-dev__btn" data-dev="refill-battle">Refill Battles</button>
          <button type="button" class="zt-dev__btn" data-dev="payout">Payout Now</button>
          <button type="button" class="zt-dev__btn zt-dev__btn--danger" data-dev="reset-save">Reset Save</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(root);

  const spZone = root.querySelector('#dev-sp-zone');
  const spAnimal = root.querySelector('#dev-sp-animal');
  const spMut = root.querySelector('#dev-sp-mut');
  const spChamp = root.querySelector('#dev-sp-champ');
  const zoneJump = root.querySelector('#dev-zone-jump');

  function populateAnimals() {
    const z = ZONES[Number(spZone.value)] || ZONES[0];
    spAnimal.innerHTML = z.animals
      .map((a) => `<option value="${a.id}">${a.name} (${a.rarity})</option>`)
      .join('');
  }
  spZone.value = String(ZONES.length - 1); // default Galaxy biar gampang tes Mythic
  populateAnimals();
  spZone.addEventListener('change', populateAnimals);

  function addAnimalToPen(zoneIndex, animalId, mutation, champion) {
    const z = ZONES[zoneIndex] || ZONES[0];
    const spec = z.animals.find((a) => a.id === animalId) || z.animals[0];
    const mut = MUTATION_DATA[mutation] || MUTATION_DATA.Normal;
    if (state.inventory.length >= state.maxBaseSlots) {
      state.maxBaseSlots = Math.max(state.maxBaseSlots + 2, state.inventory.length + 1);
    }
    const uid = makeUid();
    const item = {
      uid,
      id: spec.id,
      name: spec.name,
      rarity: spec.rarity,
      zone: z.id,
      baseCps: spec.baseCps,
      mutation: mut.name,
      multiplier: mut.multiplier,
      color: spec.color,
    };
    state.inventory.push(item);
    if (!Array.isArray(state.indexProgress[spec.id])) state.indexProgress[spec.id] = [];
    if (!state.indexProgress[spec.id].includes(mut.name)) state.indexProgress[spec.id].push(mut.name);
    if (champion) {
      if (!state.animalWins) state.animalWins = {};
      state.animalWins[uid] = Math.max(CHAMPION_WINS, state.animalWins[uid] || 0);
    }
    return item;
  }

  function applyAndSave(msg) {
    state.save();
    syncWorld();
    refreshAll();
    if (msg) showNotice(`DEV · ${msg}`);
  }

  function toggle(force) {
    const show = typeof force === 'boolean' ? force : root.classList.contains('hidden');
    root.classList.toggle('hidden', !show);
  }

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-dev]');
    if (!btn) return;
    sfx?.playPop?.();
    const act = btn.dataset.dev;
    const val = btn.dataset.val;

    if (act === 'close') { toggle(false); return; }
    if (act === 'goto-demo') { switchMode('demo'); return; }
    if (act === 'goto-hard') { switchMode('hard'); return; }

    if (act === 'cash') {
      const n = Number(val) || 0;
      state.money += n;
      state.totalEarned += n;
      applyAndSave(`Added $${n.toLocaleString('en-US')}`);
    } else if (act === 'power') {
      const n = Number(val) || 0;
      state.power += n;
      state.throwPower = null;
      applyAndSave(`Added +${n.toLocaleString('en-US')} Power`);
    } else if (act === 'bait') {
      state.legendaryBaits += 10;
      applyAndSave('+10 Legendary Baits');
    } else if (act === 'magic') {
      state.magicFoodBuff += 10;
      applyAndSave('+10 Magic Food charges');
    } else if (act === 'rebirth') {
      state.rebirthCount += 1;
      applyAndSave(`Rebirth count → ${state.rebirthCount}`);
    } else if (act === 'jump-zone') {
      const zi = Number(zoneJump.value) || 0;
      const z = ZONES[zi] || ZONES[0];
      const targetDist = Math.round((z.minDist + z.maxDist) / 2);
      state.power = Math.max(state.power, Math.ceil(targetDist * 1.4));
      state.throwPower = null;
      state.maxReachedZoneIndex = Math.max(state.maxReachedZoneIndex, zi);
      FOOD_TIERS.forEach((f, idx) => {
        const fz = ZONES.findIndex((zz) => zz.id === f.zone);
        if (fz >= 0 && fz <= zi && !state.unlockedFoods.includes(idx)) state.unlockedFoods.push(idx);
      });
      const zoneFood = FOOD_TIERS.findIndex((f) => f.zone === z.id && f.tier === 'enhanced');
      if (zoneFood >= 0) state.selectedFoodIndex = zoneFood;
      applyAndSave(`Ready for ${z.name} (${targetDist}m)`);
    } else if (act === 'unlock-all') {
      state.unlockedFoods = FOOD_TIERS.map((_, i) => i);
      state.ownedSkins = SKINS.map((s) => s.id);
      state.maxReachedZoneIndex = ZONES.length - 1;
      applyAndSave('Unlocked all 18 foods & all skins');
    } else if (act === 'max-slots') {
      state.maxBaseSlots = 20;
      state.storageSlots = 20;
      applyAndSave('Pen & Inventory set to 20 slots');
    } else if (act === 'spawn-animal') {
      const item = addAnimalToPen(Number(spZone.value), spAnimal.value, spMut.value, spChamp.checked);
      applyAndSave(`Added ${item.mutation} ${item.name}${spChamp.checked ? ' (Champion)' : ''}`);
    } else if (act === 'champ-team') {
      const picks = [
        [ZONES.length - 1, 'cosmic_dragon', 'Rainbow'],
        [4, 'volcano_brachio', 'Diamond'],
        [7, 'frost_wyrm', 'Gold'],
      ];
      const uids = picks.map(([zi, id, mut]) => addAnimalToPen(zi, id, mut, true).uid);
      if (state.battle) {
        state.battle.team = uids;
        state.battle.energy = ENERGY_PER_DAY;
      }
      applyAndSave('Equipped 3× Champion Team (ready for Battle & NFT)');
    } else if (act === 'tp') {
      if (world?.inBattle) {
        showNotice('DEV · Finish or exit battle first');
        return;
      }
      teleportStation(val);
      showNotice(`DEV · Teleported to ${val.toUpperCase()}`);
    } else if (act === 'refill-battle') {
      if (state.battle) state.battle.energy = ENERGY_PER_DAY;
      applyAndSave(`Battle energy refilled (${ENERGY_PER_DAY}/${ENERGY_PER_DAY})`);
    } else if (act === 'payout') {
      triggerPayout();
      showNotice('DEV · Instant payout triggered');
    } else if (act === 'reset-save') {
      if (!confirm('Reset Dev Mode local save to fresh start?')) return;
      localStorage.removeItem(saveKeyOf(MODE));
      localStorage.removeItem(saveKeyOf('dev'));
      location.reload();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'F9') {
      if (world?.inBattle || document.body.classList.contains('has-overlay') || document.body.classList.contains('is-throwing')) return;
      e.preventDefault();
      toggle();
    }
    if (e.key === 'Escape' && !root.classList.contains('hidden')) toggle(false);
  });

  // Tutup otomatis kalau user klik/tap di luar panel cheat (mis. buka modal lain atau kembali ke game)
  document.addEventListener('pointerdown', (e) => {
    if (root.classList.contains('hidden')) return;
    if (root.contains(e.target) || e.target.closest?.('#btn-dev-cheats')) return;
    toggle(false);
  }, true);

  return { toggle, el: root };
}
