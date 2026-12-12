// Zoo Toss — Demo Mode (?mode=demo): tutorial terpandu untuk pitching, bergaya tutorial pemain baru.
// 5 langkah: lempar dekat → latihan 3 detik → lempar jauh → battle 1 lawan 1 → kartu Champion.
// Tiap langkah punya 2 panel: "ke mana" (jalan sendiri ke tempatnya, panah memantul di atas tujuan) lalu "harus apa"
// (game digelapkan, tombolnya disorot + panah). Got it menutup panel; tombol tujuan berkedip sampai aksinya benar-benar
// dilakukan (divalidasi), lalu panel berikutnya muncul dengan konfirmasi hasilnya. Back / Restart ada di panel.
// Hasil lemparan & lawan battle diatur lewat setDemoRig (src/gameActions.js), supaya demo selalu sama.
// Berjalan 100% lokal (save terpisah `zootoss_save_demo`), tanpa wallet dan tanpa menyentuh akun produksi.
import { ZONES, FOOD_TIERS } from './gameData.js';
import { CHAMPION_WINS, ENERGY_PER_DAY } from './battleRules.js';
import { animalById, catchOf, zoneOfAnimal } from './gameRules.js';

const NEAR = { zoneId: 'lobby', animalId: 'puppy', mutation: 'Normal' };
const FAR = { zoneId: 'galaxy', animalId: 'cosmic_dragon', mutation: 'Rainbow' };
const FOE = { id: 'wild:demo', name: 'Wild Rabbit', trophies: 100, team: [{ id: 'rabbit', mutation: 'Normal' }], bot: true };
const POWER_START = 15; // lemparan maksimal tetap di Lobby (≤30 m)
const POWER_TRAINED = 5000;
const TRAIN_SECONDS = 3;
const NEXT_MS = 1400;   // jeda setelah langkah selesai (toast tangkapan / hasil sempat terlihat)

const visible = (el) => {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(el).visibility !== 'hidden';
};

/**
 * @param {object} deps  kait ke game (lihat pemanggilan di src/main.js)
 * @param {Record<string, [number, number]>} deps.places  posisi tujuan (x, z dunia) per stasiun: throw, gym, battle
 */
export function createDemoMode({
  state,
  sfx,
  isTouch = false,
  places,
  refreshAll,
  syncWorld,
  isInBattle = () => false,
  isThrowing = () => false,
  isCardOpen = () => false,
  atPlace = () => false,
  setMarker = () => {},
  teleportStart = () => {},
  exitThrow = () => {},
  stopTraining,
  trainBoost,
  closeAllModals,
  switchMode,
  setRig,
}) {
  const walk = isTouch ? 'Use the <b>joystick</b> to walk.' : 'Walk with <b>WASD</b>.';
  const STEPS = [
    {
      id: 'throw1', where: 'throw',
      goTitle: 'Go to the Throwing Zone', goText: `Walk to the pink <b>Throwing Zone</b>. ${walk} Follow the arrow.`,
      title: 'Throw food', text: 'Tap <b>Throw</b>.',
      targets: ['#btn-throw', '#btn-context-trigger'], done: "Caught! It's in your Pen now.",
    },
    {
      id: 'train', where: 'gym',
      goTitle: 'Go to the Gym', goText: `Walk to the <b>pull-up bars</b>. ${walk} Follow the arrow.${isTouch ? ` Pull-ups start when you get there: ${TRAIN_SECONDS} seconds.` : ''}`,
      title: 'Train', text: `Tap <b>Go</b>. ${TRAIN_SECONDS} seconds of pull-ups.`,
      targets: ['#btn-context-trigger'], done: 'Power up! You throw farther now.',
    },
    {
      id: 'throw2', where: 'throw',
      goTitle: 'Back to the Throwing Zone', goText: `Walk to the pink <b>Throwing Zone</b>. ${walk} Follow the arrow.`,
      title: 'Throw again', text: 'More power, farther zone. Tap <b>Throw</b>.',
      targets: ['#btn-throw', '#btn-context-trigger'], done: 'Mythic! Farther zones, rarer animals.',
    },
    {
      id: 'battle', where: 'battle',
      goTitle: 'Go to the Battle Arena', goText: `Walk to the <b>Battle Arena</b>, behind the Pen. ${walk} Follow the arrow.`,
      title: 'Battle', text: 'Tap <b>Go</b>, then <b>Fight!</b> Pick a move each turn.',
      targets: ['#bt-fight', '#btn-context-trigger'], done: "You won! It's a Champion now.",
    },
    {
      id: 'card', where: 'battle',
      goTitle: 'Go to the Battle Arena', goText: `Walk to the <b>Battle Arena</b>. ${walk} Follow the arrow.`,
      title: 'Your card', text: 'Tap <b>Go</b>, open <b>Champions</b> (the crown), then <b>View card</b>.',
      // urutan = prioritas: sorotan pindah ke tombol berikutnya begitu tombol itu tampil
      targets: () => [`#bt-champions [data-cardview="${champUid()}"]`, `#bt-champions [data-champ="${champUid()}"]`,
        '#modal-battle [data-btsub="champs"]', '#btn-context-trigger'],
      done: 'Every Champion gets a card.',
    },
  ];

  let current = 0;
  // 'go' (panel ke mana) | 'walking' | 'wait' (menunggu tombol tampil) | 'coach' (panel harus apa) | 'doing' | 'done' | 'end'
  let phase = 'go';
  let okText = '';          // konfirmasi langkah sebelumnya, tampil di panel berikutnya
  let mark = 0;             // jumlah tangkapan saat langkah lempar dimulai
  let trainEnd = 0;         // waktu selesai latihan (ms), 0 = belum mulai
  let fought = false;       // langkah battle: battle sudah dimulai
  let cardSeen = false;     // langkah kartu: kartu sudah dibuka
  let nextTimer = 0;

  const foodFor = (zoneId) => FOOD_TIERS.findIndex((f) => f.zone === zoneId);
  const champUid = () => state.inventory.find((a) => a.id === FAR.animalId)?.uid;
  const targetOf = (s) => (typeof s.targets === 'function' ? s.targets() : s.targets).map((sel) => document.querySelector(sel)).find(visible) || null;

  function giveAnimal(rig) {
    const z = ZONES.find((x) => x.id === rig.zoneId);
    const a = animalById(rig.animalId);
    if (!z || !a) return;
    state.addAnimal(catchOf(a, zoneOfAnimal(a.id) || z, rig.mutation));
  }

  /** Demo selalu mulai dari awal: Pen kosong, Power kecil, energi battle penuh. */
  function seedFresh() {
    Object.assign(state, {
      inventory: [], storage: [], equippedPets: [], animalWins: {}, nftTokens: {}, battleLive: null, throwPower: null,
    });
    state.battle.team = [];
    state.battle.energy = ENERGY_PER_DAY;
    state.power = POWER_START;
    state.maxBaseSlots = Math.max(state.maxBaseSlots, 4);
    state.selectedFoodIndex = 0;
    if (!state.unlockedFoods.includes(0)) state.unlockedFoods.push(0);
    state.save();
    syncWorld();
    refreshAll();
  }

  /** State tepat sebelum langkah i (dipakai Back & saat langkah dimulai): hasil langkah sebelumnya ada, sesudahnya tidak. */
  function stateFor(i) {
    const drop = (id) => { state.inventory = state.inventory.filter((a) => a.id !== id); };
    if (i <= 0) drop(NEAR.animalId);
    else if (!state.inventory.some((a) => a.id === NEAR.animalId)) giveAnimal(NEAR);
    state.power = i <= 1 ? POWER_START : Math.max(state.power, POWER_TRAINED);
    if (i <= 2) drop(FAR.animalId);
    else if (!champUid()) giveAnimal(FAR);
    const uid = champUid();
    if (uid !== undefined) {
      state.animalWins[uid] = i <= 3 ? CHAMPION_WINS - 1 : Math.max(state.animalWins[uid] || 0, CHAMPION_WINS); // battle = menang ke-10
      state.battle.team = [uid];
    }
    state.battle.energy = Math.max(1, state.battle.energy || 0);
    state.save();
    syncWorld();
    refreshAll();
  }

  // ---------------------------------------------------------------- lapisan gelap + sorotan + panel (gaya tutorial)
  const layer = document.createElement('div');
  layer.id = 'demo-coach';
  layer.className = 'zt-dcoach hidden';
  layer.innerHTML = `
    <div class="zt-dcoach__spot is-none"></div>
    <div class="zt-panel zt-onboard zt-dcoach__panel" role="dialog" aria-live="polite">
      <i class="zt-dcoach__arrow" hidden></i>
      <div class="zt-onboard__steps" id="demo-dots"></div>
      <div class="zt-dcoach__ok" id="demo-ok"></div>
      <div class="zt-title zt-onboard__title" id="demo-title"></div>
      <div class="zt-onboard__text" id="demo-text"></div>
      <div class="zt-onboard__actions" id="demo-actions"></div>
    </div>`;
  document.body.appendChild(layer);
  const spot = layer.querySelector('.zt-dcoach__spot');
  const panel = layer.querySelector('.zt-dcoach__panel');
  const arrow = layer.querySelector('.zt-dcoach__arrow');
  const btn = (act, label, cls = 'zt-btn--plain') => `<button type="button" class="zt-btn ${cls} zt-btn--sm" data-act="${act}">${label}</button>`;

  /** Panel: kind 'go' (ke mana) | 'do' (harus apa, dengan sorotan) | 'end' (penutup). */
  function openCoach(kind) {
    const s = STEPS[current];
    const end = kind === 'end';
    layer.querySelector('#demo-dots').innerHTML = STEPS.map((_, j) => `<i class="${end || j <= current ? 'is-on' : ''}"></i>`).join('');
    layer.querySelector('#demo-ok').textContent = okText ? `✓ ${okText}` : '';
    layer.querySelector('#demo-title').textContent = end ? "That's Zoo Toss" : kind === 'go' ? s.goTitle : s.title;
    layer.querySelector('#demo-text').innerHTML = end ? 'Throw. Train. Catch. Battle.' : kind === 'go' ? s.goText : s.text;
    layer.querySelector('#demo-actions').innerHTML = end
      ? btn('restart', 'Play again', 'zt-btn--primary') + btn('exit', 'Exit demo')
      : (current > 0 ? btn('back', 'Back') : '') + btn('restart', 'Restart') + btn('gotit', 'Got it', 'zt-btn--primary');
    layer.dataset.kind = kind;
    layer.classList.remove('hidden');
    panel.style.animation = 'none'; void panel.offsetWidth; panel.style.animation = '';
    place();
  }
  const closeCoach = () => layer.classList.add('hidden');
  const coachOpen = () => !layer.classList.contains('hidden');

  /** Panel 'do': lubang sorotan di atas tombol tujuan, panel di atas/bawahnya, panah menunjuk tombol. Lainnya di tengah. */
  function place() {
    if (!coachOpen()) return;
    const el = layer.dataset.kind === 'do' ? targetOf(STEPS[current]) : null;
    const pw = panel.offsetWidth, ph = panel.offsetHeight;
    if (!el) {
      spot.classList.add('is-none');
      arrow.hidden = true;
      Object.assign(panel.style, { left: `${(innerWidth - pw) / 2}px`, top: `${(innerHeight - ph) / 2}px` });
      return;
    }
    const r = el.getBoundingClientRect(), pad = 8;
    spot.classList.remove('is-none');
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    const below = r.top + r.height / 2 < innerHeight / 2;
    const cx = r.left + r.width / 2;
    const left = Math.max(10, Math.min(innerWidth - pw - 10, cx - pw / 2));
    const top = below ? r.bottom + pad + 16 : r.top - pad - 16 - ph;
    Object.assign(panel.style, { left: `${left}px`, top: `${Math.max(8, Math.min(innerHeight - ph - 8, top))}px` });
    arrow.hidden = false;
    arrow.classList.toggle('is-up', below);
    arrow.style.left = `${Math.max(18, Math.min(pw - 18, cx - left))}px`;
  }
  addEventListener('resize', place);

  // Selama panel terbuka, keyboard game (Space = lempar, Esc, dll.) tidak jalan; Enter = Got it
  addEventListener('keydown', (e) => {
    if (!coachOpen()) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.key === 'Enter') onAct(layer.dataset.kind === 'end' ? 'restart' : 'gotit');
  }, true);

  function clearGlow() { document.querySelectorAll('.zt-demo-glow').forEach((el) => el.classList.remove('zt-demo-glow')); }

  /** Mulai langkah i: state langkah itu + rig; panel "ke mana" kalau pemain belum di tempatnya. */
  function start(i, { fresh = false } = {}) {
    clearTimeout(nextTimer);
    clearGlow();
    closeCoach();
    setMarker(null);
    current = Math.max(0, Math.min(STEPS.length - 1, i));
    const s = STEPS[current];
    trainEnd = 0;
    fought = false;
    cardSeen = false;
    setRig(null);
    if (fresh) { closeAllModals(); stopTraining(); exitThrow(); teleportStart(); }
    stateFor(current);
    if (s.where !== 'gym') stopTraining();
    if (s.where !== 'throw') exitThrow();
    if (s.id === 'throw1' || s.id === 'throw2') {
      const rig = s.id === 'throw1' ? NEAR : FAR;
      const fi = foodFor(rig.zoneId);
      if (fi >= 0) {
        if (!state.unlockedFoods.includes(fi)) state.unlockedFoods.push(fi);
        state.selectedFoodIndex = fi; // makanan yang cocok dengan zona tujuan, supaya Food Bag masuk akal
      }
      state.save();
      refreshAll();
      setRig({ throw: rig });
      mark = state.totalCatches;
    } else if (s.id === 'battle') {
      setRig({ opponent: FOE });
    }
    phase = atPlace(s.where) ? 'wait' : 'go';
    if (phase === 'go') openCoach('go');
  }

  function gotIt() {
    sfx?.playPop?.();
    const kind = layer.dataset.kind;
    closeCoach();
    if (kind === 'go') { phase = 'walking'; const p = places[STEPS[current].where]; if (p) setMarker(p[0], p[1]); }
    else if (kind === 'do') { phase = 'doing'; targetOf(STEPS[current])?.classList.add('zt-demo-glow'); }
  }

  function finish() {
    if (phase !== 'doing') return;
    phase = 'done';
    okText = STEPS[current].done;
    clearGlow();
    sfx?.playLevelUp?.();
    if (STEPS[current].id === 'card') return; // penutup muncul setelah kartu ditutup
    nextTimer = setTimeout(() => (current < STEPS.length - 1 ? start(current + 1) : end()), NEXT_MS);
  }

  function end() {
    clearTimeout(nextTimer);
    clearGlow();
    setRig(null);
    setMarker(null);
    closeAllModals();
    phase = 'end';
    openCoach('end');
  }

  // Pemantau: tiba di tujuan, munculkan panel saat tombolnya tampil, validasi aksi, sorotan ikut tombol yang tampil
  setInterval(() => {
    const s = STEPS[current];
    // Di HP, masuk area gym langsung mulai latihan (tanpa tombol Go): lewati panel, langsung hitung 3 detik
    if (s.id === 'train' && state.isTraining && ['go', 'walking', 'wait', 'coach'].includes(phase)) {
      closeCoach();
      setMarker(null);
      phase = 'doing';
    }
    if (coachOpen()) { place(); return; }
    if (phase === 'end') return;
    if (phase === 'go') { openCoach('go'); return; }
    if (phase === 'walking') {
      if (atPlace(s.where)) { setMarker(null); phase = 'wait'; }
      return;
    }
    if (phase === 'wait') {
      if (targetOf(s) && !isThrowing() && !isInBattle()) { phase = 'coach'; openCoach('do'); }
      return;
    }
    if (phase === 'doing') {
      const t = targetOf(s);
      if (t && !t.classList.contains('zt-demo-glow')) { clearGlow(); t.classList.add('zt-demo-glow'); }
    }
    if (s.id === 'throw1' || s.id === 'throw2') {
      if (phase === 'doing' && state.totalCatches > mark && !isThrowing()) finish();
    } else if (s.id === 'train') {
      if (phase !== 'doing') return;
      if (state.isTraining && !trainEnd) trainEnd = Date.now() + TRAIN_SECONDS * 1000;
      else if (trainEnd && Date.now() >= trainEnd) {
        trainEnd = 0;
        stopTraining();
        trainBoost(POWER_TRAINED);
        finish();
      }
    } else if (s.id === 'battle') {
      if (isInBattle()) { fought = true; clearGlow(); }
      else if (fought && phase === 'doing') {
        fought = false;
        if ((state.animalWins[champUid()] || 0) >= CHAMPION_WINS) finish();
        else { stateFor(3); setRig({ opponent: FOE }); } // kalah: Fight! lagi
      }
    } else if (s.id === 'card') {
      if (isCardOpen()) { cardSeen = true; finish(); }
      else if (cardSeen && phase === 'done') end();
    }
  }, 200);

  function onAct(act) {
    if (act === 'gotit') { gotIt(); return; }
    sfx?.playPop?.();
    if (act === 'back') { okText = ''; start(current - 1, { fresh: true }); }
    else if (act === 'restart') { okText = ''; seedFresh(); start(0, { fresh: true }); }
    else if (act === 'exit') { setRig(null); setMarker(null); closeCoach(); switchMode('hard'); }
  }
  layer.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) onAct(b.dataset.act); });

  seedFresh();
  start(0, { fresh: true });
  return { start, el: layer };
}
