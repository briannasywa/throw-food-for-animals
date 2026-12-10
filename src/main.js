// ui-kit.css dulu, lalu style.css (penyesuaian prototype & HP) supaya override-nya menang
import './ui-kit.css';
import './style.css';
import confetti from 'canvas-confetti';
import { GameState, formatNum, foodCost, saveKeyOf, ACHIEVEMENT_BONUS, ACHIEVEMENTS } from './gameState.js';
import { D, MODE, PRESETS } from './difficulty.js';
import { cloud, SERVER_GAME } from './cloudSave.js';
import { createGameClient, HEARTBEAT_MS } from './gameClient.js';
import { PAYOUT_SECONDS, NICK_RE, battleEnergy, autoTeam, setDemoRig } from './gameActions.js';
import { ELEMENTS, SKILLS, TEAM_SIZE, ENERGY_PER_DAY, CHAMPION_WINS, fighterOf, fighterScore, movesOf, elementMultiplier } from './battleRules.js';
import { glyph, elementIcon, mutName, SKILL_ICON } from './battleIcons.js';
import { createBattleCine } from './battleCine.js';
import { createDevMode } from './devMode.js';
import { createDemoMode } from './demoMode.js';
import { impactMs, ARENA } from './battleStage.js';
import { STICKERS, CHAT_MAX, CHAT_KEEP, CHAT_GAP_MS, TURN_SECONDS, isPin, cleanPin, formatPin, stickerById, cleanChat } from './roomRules.js';
import { RARITY_ORDER, LEGENDARY_BAIT, meterMultiplier, zoneOfDistance, zoneOfAnimal } from './gameRules.js';
import { FOOD_TIERS, ZONES, MUTATION_DATA, SKINS, foodZoneOf, foodsOfZone, foodRarityLabel } from './gameData.js';
import { RobloxSeamlessWorld, LAYOUT } from './robloxSeamlessWorld.js';
import { sfx } from './audio.js';
import { getAnimalThumb } from './animalThumbs.js';
import { web3Manager } from './web3Manager.js';
import { SHOP_ITEM_DEFAULT_PRICES, FAUCETS, BASE_SEPOLIA_CONFIG, NFT_CONTRACT_ADDRESS, nftPageUrl } from './web3Config.js';
import { CHANGELOG, LATEST_VERSION } from './changelog.js';
import { frameSupported, createFrameSession, openSerialTransport, helloProblem, FRAME_USB_FILTERS, FRAME_FAIL_TEXT, FRAME_MIN_FIRMWARE, FRAME_MAX_CARDS } from './frameLink.js';
import { readChampion } from './championChain.js';

// Mode online (Supabase terkonfigurasi & mode Hard): semua progres dihitung server game (api/game.js, sejak 0.21.0).
// Dideklarasikan paling atas: handler error di bawah bisa terpanggil sebelum sisa modul selesai dimuat.
const ONLINE = SERVER_GAME && MODE === 'hard';

// ---------- Laporan error ke Supabase (tabel client_errors, sejak 0.19.0) ----------
// Error yang tidak tertangkap dikirim (maks. 5 per sesi, tanpa duplikat) setelah login guest siap. Hanya kalau
// cloud save aktif; server menolak lebih dari 30 laporan per pemain per hari. Lihat docs/operations.md.
const errorQueue = [];
const errorSeen = new Set();
let errorsSent = 0;
function queueErrorReport(message, stack) {
  if (!ONLINE || errorsSent + errorQueue.length >= 5) return;
  const msg = String(message || '').trim().slice(0, 500);
  const where = `${msg} ${stack || ''}`;
  // Bukan error game: ekstensi browser, error lintas origin tanpa isi, peringatan ResizeObserver
  if (!msg || errorSeen.has(msg) || /chrome-extension:|moz-extension:|safari-extension:|ResizeObserver loop|^Script error\.?$/i.test(where)) return;
  errorSeen.add(msg);
  errorQueue.push({ version: LATEST_VERSION, message: msg, stack: String(stack || '').slice(0, 4000),
    url: `${location.pathname}${location.search}`, userAgent: navigator.userAgent });
  flushErrorReports();
}
async function flushErrorReports() {
  if (!cloud.user) return; // dikirim lagi setelah cloud.start()
  while (errorQueue.length) {
    const entry = errorQueue.shift();
    errorsSent++;
    await cloud.reportError(entry).catch(() => false);
  }
}
window.addEventListener('error', (e) => queueErrorReport(e.message, e.error?.stack));
window.addEventListener('unhandledrejection', (e) => queueErrorReport(e.reason?.message || String(e.reason), e.reason?.stack));

// ---------- Server game (sejak 0.21.0) ----------
// Mode online: save lokal lama tidak dipakai, state diisi dari server setelah tersambung (src/gameClient.js).
// Mode lokal (dev tanpa Supabase / Easy): aksi yang sama dijalankan di browser, disimpan di localStorage.
const state = ONLINE ? new GameState({ data: {}, persist: false }) : new GameState();
const client = createGameClient({
  state,
  online: ONLINE,
  getToken: () => cloud.getAccessToken(),
  onStatus: (s) => setNetStatus(s),
});

// ---------- helper tampilan (Chunky Voxel, ui-spec v2) ----------
// Tampilan laju per MENIT (game tetap menambah uang & Power tiap detik): angka per detik × 60
const perMin = (perSec) => formatNum(perSec * 60);
const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
const meters = (n) => `${Math.floor(n).toLocaleString('en-US')} m`;
const zoneRange = (z) => `${z.minDist.toLocaleString('en-US')}–${z.maxDist.toLocaleString('en-US')} m`;
// Teks dari save (bisa dari cloud) di-escape sebelum masuk innerHTML: nama hewan, quest, rarity, mutasi
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cls = (t) => String(t ?? '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
const rarityTag = (r) => `<span class="zt-tag zt-tag--${cls(r)}">${esc(r)}</span>`;
const mutTag = (m) => (m && m !== 'Normal' ? `<span class="zt-mut zt-mut--${cls(m)}">${esc(m)}</span>` : '');
// Harga jual & penghasilan per hewan sesuai mode (difficulty.js)
const sellPriceOf = (item) => state.sellPriceOf(item);
const incomeOf = (item) => state.incomeOf(item);
// Pilihan mode (Dev / Demo / Hard): tampil saat npm run dev atau saat sudah berada di Dev/Demo agar bisa kembali ke Hard.
const IS_DEV_MODE = MODE === 'dev' || MODE === 'easy';
const IS_DEMO_MODE = MODE === 'demo';
const SHOW_MODE_SWITCH = import.meta.env.DEV || IS_DEV_MODE || IS_DEMO_MODE;

const SPEAKER_ON = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#1B2233" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z" fill="#1B2233"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/></svg>`;
const SPEAKER_OFF = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#1B2233" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z" fill="#1B2233"/><path d="M17 9l5 6M22 9l-5 6"/></svg>`;

// Keycap hotkey kecil di tombol menu (tampil saat camera lock aktif; disembunyikan di layar sentuh)
const hk = (key, always = false) => `<kbd class="zt-hk ${always ? 'is-always' : ''}">${key}</kbd>`;
const BAG_ICON = `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#1B2233" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><path d="M9 7V5.5a3 3 0 0 1 6 0V7" /><path d="M5 9.5A2.5 2.5 0 0 1 7.5 7h9A2.5 2.5 0 0 1 19 9.5V19a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z" fill="#E9A84C"/><path d="M8.5 12h7v3.5h-7z" fill="#FFF4DC"/></svg>`;
const BURGER_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1B2233" stroke-width="3" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>`;
// Panel lempar: ikon pengukur untuk tombol Throw Power (membuka slider)
const POWER_ICON = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#1B2233" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 17.5a8.5 8.5 0 1 1 17 0z" fill="#FFC21A"/><path d="M12 9a8.5 8.5 0 0 1 8.5 8.5H12z" fill="#FF7A1A" stroke="none"/><path d="M3.5 17.5a8.5 8.5 0 1 1 17 0z"/><path d="M12 17.5l4-5"/><circle cx="12" cy="17.5" r="1.8" fill="#1B2233"/></svg>`;
const CAMLOCK_ICON =`<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#1B2233" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="1.6" fill="#1B2233"/></svg>`;

const modal = (id, title, body, sub = '') => `
  <div id="modal-${id}" class="zt-modal-shade hidden">
    <div class="zt-panel zt-modal">
      <div class="zt-modal__head zt-title zt-outline">${title}</div>
      <button id="btn-close-${id}" class="zt-btn zt-btn--danger zt-btn--icon zt-modal__close" aria-label="Close">✕</button>
      ${sub}
      <div class="zt-modal__body">${body}</div>
    </div>
  </div>`;

// FULL SCREEN IMMERSIVE MAP LAYOUT
const app = document.querySelector('#app');
app.innerHTML = `
<div class="zt-root relative w-screen h-screen overflow-hidden bg-[#7CCBFF] select-none">

  <!-- 3D FULLSCREEN CANVAS CONTAINER -->
  <div id="full-map-viewport" class="absolute inset-0 w-full h-full z-0"></div>

  <!-- H1 stat bar · H2 zone chip · H5 stamina (kiri atas) -->
  <div class="absolute top-3 left-3 z-20 flex flex-col items-start gap-2.5 pointer-events-none">
    <div class="zt-panel zt-stats pointer-events-auto">
      <div class="zt-stat"><div class="zt-stat__label">Cash</div><div id="hud-money" class="zt-stat__value">$0</div></div>
      <div class="zt-stat"><div class="zt-stat__label">Power</div><div id="hud-power" class="zt-stat__value" style="color:var(--zt-primary-d)">10</div></div>
      <div class="zt-stat zt-stat--income" title="Paid once a minute"><div class="zt-stat__label">Income / min</div><div id="hud-cps" class="zt-stat__value" style="color:var(--zt-good-d)">+$0</div><i class="zt-paybar"><b id="hud-paybar"></b></i></div>
      <div class="zt-stat zt-stat--rebirth"><div class="zt-stat__label">Rebirth</div><div id="hud-rebirth" class="zt-stat__value" style="color:var(--zt-accent-d)">0x</div></div>
    </div>
    <div class="zt-panel zt-zonechip pointer-events-auto">
      <span id="hud-zone-swatch" class="zt-swatch" style="background:${hex(ZONES[0].stripes[0])}"></span>
      <div>
        <div id="hud-zone-name" class="zt-title zt-zone-name">${ZONES[0].name.toUpperCase()} · ${zoneRange(ZONES[0])}</div>
        <div id="hud-zone-gimmick" class="zt-zone-gimmick">${ZONES[0].gimmick}</div>
      </div>
    </div>
    <div id="hud-stamina" class="zt-stamina is-faded"><i></i></div>
  </div>

  <!-- H3 zone banner -->
  <div id="zone-banner" class="zt-banner hidden">
    <div id="zone-banner-title" class="zt-title zt-outline zt-banner__title">ENTERING JUNGLE</div>
    <div id="zone-banner-sub" class="zt-banner__sub"></div>
  </div>

  <!-- H4 menu (kanan atas) -->
  <div class="zt-menu absolute top-3 right-3 z-20 flex items-center gap-2">
    ${SHOW_MODE_SWITCH ? `<button id="btn-mode" class="zt-btn zt-btn--plain zt-btn--sm zt-modebtn" title="Difficulty">Mode: <b>${D.label}</b></button>` : ''}
    <button id="btn-connect-wallet" class="zt-btn zt-btn--plain zt-btn--sm" title="Connect a wallet for the USDC shop"><span id="wallet-btn-text">Connect Wallet</span></button>
    <button id="btn-open-quests" class="zt-btn zt-btn--primary">Quests${hk('Q')}</button>
    <button id="btn-open-index" class="zt-btn zt-btn--accent">Index${hk('I')}</button>
    <button id="btn-open-rank" class="zt-btn zt-btn--good">Rank${hk('R')}</button>

    <button id="btn-open-changelog" class="zt-btn zt-btn--plain" title="What's new (C)">Changelog${hk('C')}</button>
    <button id="btn-toggle-camlock" class="zt-btn zt-btn--plain zt-btn--icon" aria-label="Camera lock" title="Camera lock (L)">${CAMLOCK_ICON}${hk('L')}</button>
    <button id="btn-mobile-menu" class="zt-btn zt-btn--plain zt-menu__burger" aria-label="Menu" title="Menu (Tab)">${BURGER_ICON}<span>Menu</span>${hk('Tab')}</button>
    <button id="btn-toggle-sound" class="zt-btn zt-btn--plain zt-btn--icon" aria-label="Sound" title="Sound (M)"><span id="sound-icon">${SPEAKER_ON}</span>${hk('M')}</button>
  </div>

  <!-- Prompt stasiun (bawah tengah) -->
  <div id="context-action-bar" class="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 hidden">
    <div class="zt-panel zt-prompt">
      <span id="context-key" class="zt-key">SPACE</span>
      <div class="zt-prompt__text">
        <div id="context-action" class="zt-title zt-prompt__title">THROW FOOD</div>
        <div id="context-desc" class="zt-prompt__desc">Press Space or tap to throw</div>
      </div>
      <button id="btn-context-trigger" class="zt-btn zt-btn--primary">Go</button>
    </div>
  </div>

  <!-- Panel lempar. PC: slider Power di atas, meter + Throw di bawah. HP: [Power][Throw] sebaris + meter, slider sebagai popover. -->
  <div id="throw-control-floating" class="zt-panel zt-throw absolute left-1/2 -translate-x-1/2 z-20 hidden">
    <!-- Power lempar (koleksi): slider log 1..Power, penanda zona & tombol snap -->
    <div id="power-box" class="zt-power">
      <div id="power-head" class="zt-power__head"><span class="zt-title">Throw Power</span><b id="power-val">10</b><span id="power-of" class="zt-power__of">/ 10</span></div>
      <div class="zt-power__track">
        <div id="power-ticks" class="zt-power__ticks"></div>
        <input id="power-slider" class="zt-power__slider" type="range" min="0" max="1000" step="1" value="1000" aria-label="Throw Power">
      </div>
      <div id="power-snaps" class="zt-power__snaps"></div>
    </div>
    <div class="relative zt-throw__meter">
      <div id="meter-container" class="zt-meter">
        <div id="meter-needle" class="zt-meter__marker" style="left: 0%;"></div>
      </div>
      <div id="meter-result-slot"></div>
      <div id="throw-estimate" class="zt-throwest"></div>
    </div>
    <div class="zt-throw__actions">
      <button id="btn-power" class="zt-btn zt-btn--plain zt-btn--icon zt-throw__power" aria-label="Throw Power" aria-expanded="false" title="Throw Power">${POWER_ICON}</button>
      <button id="btn-throw" class="zt-btn zt-btn--primary zt-throw__btn">Throw <span class="zt-key zt-key--sm">Space</span></button>
    </div>
  </div>

  <!-- Food Bag (kiri bawah): hanya makanan yang di-equip; klik → inventory.
       PC: kartu "FOOD BAG" + nama + "Zona · rarity". HP: satu baris [ikon] Nama [Basic/Enhanced] ··· Zona. -->
  <button id="btn-food-bag" class="zt-panel zt-foodbag absolute z-20">
    <span class="zt-foodbag__label">FOOD BAG${hk('F', true)}</span>
    <span class="zt-foodbag__item">
      <span id="foodbag-swatch" class="zt-foodbag__swatch"></span>
      <span class="zt-foodbag__text">
        <span id="foodbag-name" class="zt-title zt-foodbag__name">Carrot</span>
        <span id="foodbag-sub" class="zt-foodbag__sub">Luck ×1</span>
      </span>
      <span id="foodbag-tier" class="zt-foodtier zt-foodtier--basic">Basic</span>
      <span id="foodbag-zone" class="zt-foodbag__zone">Lobby</span>
    </span>
  </button>

  <!-- HP: joystick virtual (kiri bawah) -->
  <div id="joystick" class="zt-joy hidden" aria-label="Move">
    <div class="zt-joy__knob"></div>
  </div>

  <!-- HP: bar area (nama area, tombol aksi, Exit). Pemain terkunci di area sampai menekan Exit. -->
  <div id="area-bar" class="zt-panel zt-areabar hidden">
    <span id="area-title" class="zt-title zt-areabar__title">Throwing Zone</span>
    <div id="area-actions" class="zt-areabar__actions"></div>
    <button id="area-exit" class="zt-btn zt-btn--danger zt-btn--sm">Exit</button>
  </div>

  <!-- Mode sinematik: pita hitam atas-bawah (latihan pull-up & View Biome) -->
  <div id="cine" class="zt-cine hidden">
    <div class="zt-cine__bar zt-cine__bar--top">
      <div id="cine-kicker" class="zt-cine__kicker">TRAINING</div>
      <div id="cine-title" class="zt-title zt-cine__title">Pull-Up</div>
    </div>
    <div class="zt-cine__bar zt-cine__bar--bottom">
      <div id="cine-info" class="zt-cine__info"></div>
      <button id="cine-exit" class="zt-btn zt-btn--plain zt-btn--sm">Stop <span id="cine-exit-key" class="zt-key zt-key--sm">E</span></button>
    </div>
  </div>

  <!-- Onboarding kunjungan pertama -->
  <div id="onboarding" class="zt-panel zt-onboard hidden">
    <div class="zt-onboard__steps" id="onboard-dots"></div>
    <div id="onboard-title" class="zt-title zt-onboard__title">Welcome to Zoo Toss!</div>
    <div id="onboard-text" class="zt-onboard__text"></div>
    <div class="zt-onboard__actions">
      <button id="onboard-next" class="zt-btn zt-btn--primary zt-btn--sm hidden">Got it</button>
    </div>
  </div>

  <!-- Battle 3D bergiliran (0.25.0; tampilan baru 0.28.0): kartu HP lawan & pemain, wheel jurus, tombol ikon, hasil.
       Arena & hewan di dunia 3D. Desain: art-direction/battle/battle-mockup-v1.html -->
  <div id="battle-hud" class="zt-bhud hidden">
    <div class="zt-bcard zt-bcard--foe">
      <div class="zt-bcard__tab"><span id="bh-foe-owner"></span></div>
      <div class="zt-bcard__box">
        <span id="bh-foe-el" class="zt-bcard__el"></span><span id="bh-foe-name" class="zt-bcard__name"></span><span id="bh-foe-team" class="zt-bteam"></span>
        <div class="zt-bcard__hp"><b id="bh-foe-ghost"></b><i id="bh-foe-hp"></i></div>
        <div id="bh-foe-hptext" class="zt-bcard__hpnum"></div>
      </div>
    </div>
    <div class="zt-bcard zt-bcard--me">
      <div class="zt-bcard__tab is-me"><span>You</span></div>
      <div class="zt-bcard__box">
        <span id="bh-me-el" class="zt-bcard__el"></span><span id="bh-me-name" class="zt-bcard__name"></span><span id="bh-me-team" class="zt-bteam"></span>
        <div class="zt-bcard__hp"><b id="bh-me-ghost"></b><i id="bh-me-hp"></i></div>
        <div id="bh-me-hptext" class="zt-bcard__hpnum"></div>
      </div>
    </div>
    <div id="bh-float" class="zt-bfloat"></div>
    <div id="bh-msg" class="zt-bmsg" aria-live="polite"></div>
    <div class="zt-bicons">
      <button id="bh-auto" class="zt-bicon" type="button" aria-label="Auto battle">${glyph('auto')}<span class="zt-bicon__lbl">Auto</span></button>
      <button id="bh-skip" class="zt-bicon hidden" type="button" aria-label="Skip to the end">${glyph('skip')}<span class="zt-bicon__lbl">Skip</span></button>
      <button id="bh-chat-btn" class="zt-bicon hidden" type="button" aria-label="Chat">${glyph('chat')}<i id="bh-chat-dot" class="zt-bicon__dot hidden"></i><span class="zt-bicon__lbl">Chat</span></button>
      <button id="bh-forfeit" class="zt-bicon" type="button" aria-label="Forfeit">${glyph('flag')}<span id="bh-forfeit-lbl" class="zt-bicon__lbl">Forfeit</span></button>
    </div>
    <!-- Battle teman (0.26.0): chat & stiker. Pesan juga muncul sebagai balon di atas hewan pengirimnya. -->
    <div id="bh-chat" class="zt-panel zt-bchat hidden">
      <div class="zt-bchat__head">
        <span class="zt-title zt-bchat__title">Chat</span>
        <button id="bh-chat-mute" class="zt-btn zt-btn--plain zt-btn--sm" type="button">Mute</button>
        <button id="bh-chat-close" class="zt-btn zt-btn--danger zt-btn--sm" type="button" aria-label="Close chat">✕</button>
      </div>
      <div id="bh-chat-log" class="zt-bchat__log" aria-live="polite"></div>
      <div id="bh-chat-stickers" class="zt-bchat__stickers"></div>
      <form id="bh-chat-form" class="zt-bchat__form">
        <input id="bh-chat-input" class="zt-lb__input" maxlength="${CHAT_MAX}" placeholder="Say something…" autocomplete="off" enterkeyhint="send" aria-label="Chat message">
        <button class="zt-btn zt-btn--primary zt-btn--sm" type="submit">Send</button>
      </form>
    </div>
    <!-- Wheel jurus (0.28.0): 4 tile di busur sekitar hub (hewan aktif). Ganti hewan = tile berisi hewan cadangan. -->
    <div id="bh-wheel" class="zt-wheel">
      <div class="zt-wheel__arc"></div>
      <div id="bh-moves" class="zt-wheel__tiles"></div>
      <div class="zt-wheel__hub">
        <img id="bh-hub-img" alt="">
        <svg id="bh-timer" class="zt-wheel__ring hidden" viewBox="0 0 100 100" aria-hidden="true"><circle class="bg" cx="50" cy="50" r="46"/><circle class="fg" cx="50" cy="50" r="46"/></svg>
        <span id="bh-hub-tag" class="zt-wheel__tag"></span>
      </div>
    </div>
    <div id="bh-result" class="zt-panel zt-bresult hidden">
      <div id="bh-result-title" class="zt-title zt-outline zt-bresult__title">Victory!</div>
      <div id="bh-result-body" class="zt-bresult__body"></div>
      <div class="zt-bresult__actions">
        <button id="bh-rematch" class="zt-btn zt-btn--accent hidden">Rematch</button>
        <button id="bh-continue" class="zt-btn zt-btn--primary">Continue</button>
      </div>
    </div>
  </div>

  <!-- Camera lock: titik bidik di tengah + petunjuk -->
  <div id="camlock-crosshair" class="zt-crosshair hidden"></div>
  <div id="camlock-hint" class="zt-camlock-hint hidden">CAMERA LOCK ON · Press <b>L</b> to turn off</div>

  <!-- F1 jarak selama lemparan -->
  <div id="throw-flight-hud" class="zt-flight absolute top-24 left-1/2 -translate-x-1/2 z-30 hidden">
    <div class="zt-title zt-outline zt-flight__dist"><span id="flight-distance">0</span> m</div>
    <div class="zt-panel zt-zonechip">
      <span id="flight-zone-swatch" class="zt-swatch"></span>
      <span id="flight-zone-name" class="zt-title zt-zone-name">LOBBY</span>
    </div>
    <div class="zt-flight__hint">Tap or press Space to speed up</div>
  </div>

  <!-- F2 kartu tangkapan -->
  <div id="catch-toast" class="zt-panel zt-toast zt-catch">
    <img id="catch-img" class="zt-catch__img" alt="">
    <div class="min-w-0">
      <div class="zt-title zt-catch__head"><span id="catch-head">Caught!</span> <span id="catch-new" class="zt-new hidden">NEW!</span></div>
      <div id="catch-name" class="zt-title zt-catch__name">Rabbit</div>
      <div id="catch-tags" class="zt-tags"></div>
      <div id="catch-sub" class="zt-card__income" style="margin-top:4px">+$180/min</div>
      <div id="catch-sold" class="zt-catch__sold hidden"></div>
    </div>
  </div>

  ${modal('shop', 'Shop', `
    <!-- 3 tab (Upgrades / Items / Skins); tab terakhir diingat per perangkat. Status wallet USDC terlihat di semua tab. -->
    <div class="zt-shop__top">
      <div class="zt-seg zt-shop__tabs" id="shop-tabs" role="tablist">
        <button id="shop-tab-upgrades" class="zt-seg__btn is-on" data-shop-tab="upgrades" role="tab">Upgrades</button>
        <button id="shop-tab-items" class="zt-seg__btn" data-shop-tab="items" role="tab">Items</button>
        <button id="shop-tab-skins" class="zt-seg__btn" data-shop-tab="skins" role="tab">Skins</button>
      </div>
      <div class="zt-shop__wallet"><span class="zt-tag zt-tag--rare">USDC · Base Sepolia testnet</span><span id="shop-wallet-status" class="zt-row__desc">Wallet not connected</span></div>
    </div>

    <div class="zt-shop__panel" data-shop-panel="upgrades">
    <div class="zt-row">
      <div class="zt-row__main">
        <div class="zt-title zt-row__title">Upgrade Pull-Up <span id="shop-pullup-lv" class="zt-muted">Lv.1</span></div>
        <div id="shop-pullup-rate" class="zt-row__desc">+180 Power / min</div>
      </div>
      <button id="btn-shop-upgrade-pullup" class="zt-btn zt-btn--good">$50</button>
    </div>
    <div class="zt-row">
      <div class="zt-row__main">
        <div class="zt-title zt-row__title">Expand Pen <span id="shop-slots-count" class="zt-muted">(4 slots)</span></div>
        <div class="zt-row__desc">+2 animal slots</div>
      </div>
      <button id="btn-shop-upgrade-slots" class="zt-btn zt-btn--good">$200</button>
    </div>
    <div class="zt-row">
      <div class="zt-row__main">
        <div class="zt-title zt-row__title">Expand Inventory <span id="shop-storage-count" class="zt-muted">(5 slots)</span></div>
        <div id="shop-storage-desc" class="zt-row__desc">+5 Inventory slots (max 20)</div>
      </div>
      <button id="btn-shop-upgrade-storage" class="zt-btn zt-btn--good">$5K</button>
    </div>
    <div id="shop-row-boost" class="zt-row hidden">
      <div class="zt-row__main">
        <div class="zt-title zt-row__title">Boost Power</div>
        <div class="zt-row__desc">Instant Power, as a % of your current Power.</div>
        <div class="flex gap-2 mt-2">
          <button id="btn-buy-power-pct5" class="zt-btn zt-btn--sm zt-btn--primary">+5% Power</button>
          <button id="btn-buy-power-pct10" class="zt-btn zt-btn--sm zt-btn--primary">+10% Power</button>
        </div>
      </div>
    </div>
    <div class="zt-row">
      <div class="zt-row__main">
        <div class="zt-title zt-row__title flex items-center gap-2"><span>Power Boost</span><span class="zt-tag zt-tag--rare">USDC</span></div>
        <div class="zt-row__desc">Permanent +${Math.round(D.web3PowerPct * 100)}% of your current Power (at least +${D.web3PowerMin})</div>
      </div>
      <button id="btn-buy-web3-power" class="zt-btn zt-btn--primary">${SHOP_ITEM_DEFAULT_PRICES[1]} USDC</button>
    </div>
    <div class="zt-row">
      <div class="zt-row__main">
        <div class="zt-title zt-row__title">Rebirth <span id="shop-rebirth-count" class="zt-muted">0x</span></div>
        <div class="zt-row__desc">Reset cash and Power for a permanent +${Math.round(D.rebirthBonus * 100)}% income &amp; Power boost</div>
      </div>
      <button id="btn-shop-rebirth" class="zt-btn zt-btn--accent">$50K</button>
    </div>
    </div>

    <div class="zt-shop__panel hidden" data-shop-panel="items">
    <div class="zt-row" style="background:#FFF0D6; border-color:#FFC21A;">
      <div class="zt-row__main">
        <div class="zt-title zt-row__title flex items-center gap-2">
          <span>Mystery Egg</span>
          <span class="zt-tag zt-tag--legendary">Mystery</span>
        </div>
        <div class="zt-row__desc">Spin for an animal from your farthest zone, <b id="shop-egg-farthest-zone">LOBBY</b>: 60% its top rarity, 30% the next one.</div>
      </div>
      <button id="btn-shop-open-egg" class="zt-btn zt-btn--accent">$250</button>
    </div>
    <div class="zt-row">
      <div class="zt-row__main">
        <div class="zt-title zt-row__title flex items-center gap-2">
          <span>Magic Food</span>
          <span id="shop-magic-food-owned" class="zt-muted">(0 left)</span>
        </div>
        <div class="zt-row__desc">Makes your food's top rarity 3.5× more likely. Used only when the food lands in its own zone.</div>
        <div class="flex gap-2 mt-2">
          <button id="btn-buy-magic-1" class="zt-btn zt-btn--sm zt-btn--good">1 pc ($100)</button>
          <button id="btn-buy-magic-5" class="zt-btn zt-btn--sm zt-btn--good">5 pcs ($450)</button>
          <button id="btn-buy-magic-10" class="zt-btn zt-btn--sm zt-btn--good">10 pcs ($850)</button>
        </div>
      </div>
    </div>
    <div id="shop-row-cash" class="zt-row hidden">
      <div class="zt-row__main">
        <div class="zt-title zt-row__title">Instant Cash</div>
        <div class="zt-row__desc">Trade some of your Power for cash right now.</div>
        <div class="flex gap-2 mt-2">
          <button id="btn-buy-cash-pct5" class="zt-btn zt-btn--sm zt-btn--accent">Trade 5% Power</button>
          <button id="btn-buy-cash-pct10" class="zt-btn zt-btn--sm zt-btn--accent">Trade 10% Power</button>
        </div>
      </div>
    </div>
    <div class="zt-row">
      <div class="zt-row__main">
        <div class="zt-title zt-row__title flex items-center gap-2"><span>Legendary Bait ×5</span><span class="zt-tag zt-tag--rare">USDC</span><span id="legendary-baits-owned" class="zt-muted">(own 0)</span></div>
        <div class="zt-row__desc">Each bait catches the top rarity of the zone it lands in</div>
      </div>
      <button id="btn-buy-web3-bait" class="zt-btn zt-btn--accent">${SHOP_ITEM_DEFAULT_PRICES[2]} USDC</button>
    </div>
    <div id="shop-items-hint" class="zt-row__desc zt-shop__hint">More items appear here once your income can pay for them.</div>
    </div>

    <div class="zt-shop__panel hidden" data-shop-panel="skins">
      <div id="shop-skins" class="zt-skins"></div>
      <div class="zt-row__desc zt-shop__hint">Tap Preview to try a skin on. USDC skins go to the account signed in with your wallet (Menu → Account).</div>
    </div>

    <div class="zt-shop__foot">
    <div class="zt-row__desc zt-web3__note">Purchases are kept on-chain and added to the account signed in with the same wallet, on every device.</div>
    <div class="zt-row__desc zt-web3__note">Test funds: <a href="${FAUCETS.usdc}" target="_blank" rel="noopener noreferrer">USDC faucet</a> · <a href="${FAUCETS.eth}" target="_blank" rel="noopener noreferrer">ETH for gas</a></div>
    <div id="shop-last-tx" class="zt-row__desc zt-web3__note hidden"></div>
    </div>
  `)}

  <!-- HP: menu overlay dari atas (Quests, Index, Rank, Sound, Wallet + detail Rebirth) -->
  <div id="modal-menu" class="zt-mmenu hidden">
    <div class="zt-panel zt-mmenu__sheet">
      <div class="zt-mmenu__head">
        <span class="zt-title zt-mmenu__title">Menu</span>
        <button id="btn-close-menu" class="zt-btn zt-btn--danger zt-btn--icon zt-modal__close" aria-label="Close">✕</button>
      </div>
      <div class="zt-mmenu__zone"><span id="mmenu-zone-swatch" class="zt-swatch"></span><span id="mmenu-zone" class="zt-title"></span></div>
      <!-- Akun (cloudSave.js). Hanya di mode online (server game); mode lokal tidak punya akun. -->
      <div id="mmenu-account" class="zt-account ${ONLINE ? '' : 'hidden'}">
        <div class="zt-account__main">
          <div class="zt-title zt-account__title">Account: <span id="account-label">…</span></div>
          <div id="account-desc" class="zt-row__desc"></div>
          <div id="account-sync" class="zt-account__sync"></div>
        </div>
        <div id="account-actions" class="zt-account__actions"></div>
      </div>
      <div class="zt-mmenu__rebirth">
        <div class="zt-mmenu__rb-main">
          <div class="zt-title zt-mmenu__rb-title">Rebirth <span id="mmenu-rb-count">0x</span></div>
          <div id="mmenu-rb-desc" class="zt-row__desc">Income &amp; Power ×1.0</div>
          <div id="mmenu-rb-next" class="zt-row__desc">Next: ×1.5 for $50K</div>
        </div>
        <button id="mmenu-rebirth" class="zt-btn zt-btn--accent zt-btn--sm">Rebirth</button>
      </div>
      ${SHOW_MODE_SWITCH ? `<div class="zt-mmenu__mode">
        <span class="zt-title zt-mmenu__mode-label">Mode</span>
        <div class="zt-seg">
          <button class="zt-seg__btn ${IS_DEV_MODE ? 'is-on' : ''}" data-mode="dev">Dev</button>
          <button class="zt-seg__btn ${IS_DEMO_MODE ? 'is-on' : ''}" data-mode="demo">Demo</button>
          <button class="zt-seg__btn ${MODE === 'hard' ? 'is-on' : ''}" data-mode="hard">Hard</button>
        </div>
      </div>` : ''}
      <div class="zt-mmenu__grid">
        <button class="zt-btn zt-btn--primary" data-mm="quests">Quests${hk('Q')}</button>
        <button class="zt-btn zt-btn--accent" data-mm="index">Index${hk('I')}</button>
        <button class="zt-btn zt-btn--good" data-mm="rank">Rank${hk('R')}</button>

        <button class="zt-btn zt-btn--plain" data-mm="bgm" id="mmenu-bgm">Music: On</button>
        <button class="zt-btn zt-btn--plain" data-mm="sfx" id="mmenu-sfx">SFX: On</button>
        <button class="zt-btn zt-btn--plain zt-mmenu__pc" data-mm="camlock" id="mmenu-camlock">Camera lock: Off</button>
        <button class="zt-btn zt-btn--plain zt-mmenu__pc" data-mm="changelog">Changelog${hk('C')}</button>
        <button class="zt-btn zt-btn--plain zt-mmenu__wide zt-mmenu__touch" data-mm="changelog">Changelog</button>
        <button class="zt-btn zt-btn--plain zt-mmenu__wide" data-mm="wallet" id="mmenu-wallet">Connect Wallet</button>
        ${IS_DEV_MODE ? `<button class="zt-btn zt-btn--accent zt-mmenu__wide" data-mm="dev-cheats">⚙ Open Dev Cheat Panel</button>` : ''}
      </div>
    </div>
  </div>

  ${modal('food', 'Food Bag', `<div id="food-bag-list" class="flex flex-col gap-2.5"></div>`,
    `<div class="zt-modal__sub">Each zone has its own food. Land it in the right zone!</div>`)}

  ${modal('plot', 'My Pen', `<div id="plot-animals-list" class="zt-grid"></div>`,
    `<div id="plot-capacity-text" class="zt-modal__sub">0 / 4 SLOTS</div>`)}

  ${modal('battle', 'Battle Arena', `
    <!-- 0.28.0: dikelompokkan jadi Line Up, Play (Quickmatch & Room Match), dan bar ikon untuk info lain (sub-modal) -->
    <div class="zt-ba">
      <div class="zt-ba__bar">
        <button class="zt-pill" type="button" data-btsub="stats" aria-label="Trophies"><span class="zt-pill__i">${glyph('trophy', '#FFC21A')}</span><b id="bt-trophies">0</b></button>
        <button class="zt-pill zt-pill--sq" type="button" data-btsub="champs" aria-label="Champions" title="Champions"><span class="zt-pill__i">${glyph('crown', '#FFC21A')}</span></button>
        <button class="zt-pill zt-pill--sq" type="button" data-btsub="help" aria-label="How to play" title="How to play"><span class="zt-pill__i">${glyph('help', '#FF3D7F')}</span></button>
      </div>
      <section class="zt-ba__sec">
        <span class="zt-ba__label">Line up</span>
        <div id="bt-team" class="zt-lineup"></div>
        <button id="bt-edit" class="zt-btn zt-btn--plain zt-btn--sm zt-ba__edit" type="button" data-btsub="pen">Edit line up</button>
      </section>
      <section class="zt-ba__sec">
        <span class="zt-ba__label">Play</span>
        <div class="zt-play">
          <div class="zt-play__card zt-play__card--quick">
            <div class="zt-play__title"><span class="zt-play__i">${glyph('flag', '#FF4B4B')}</span>Quickmatch</div>
            <div class="zt-play__sub">Fight a player near your trophies</div>
            <!-- Energi battle hanya di sini (hanya Quickmatch yang memakai energi): sisa + hitung mundur isi ulang -->
            <div class="zt-play__energy" title="Quickmatch battles left today">
              <span class="zt-play__bolt">${glyph('bolt', '#FFC21A')}</span><b id="bt-energy">10/10</b><span class="zt-play__elabel">battles</span>
              <span id="bt-refill" class="zt-play__refill"></span>
            </div>
            <button id="bt-fight" class="zt-btn zt-btn--danger zt-btn--lg zt-play__go">Fight!</button>
          </div>
          <div class="zt-play__card zt-play__card--room">
            <div class="zt-play__title"><span class="zt-play__i">${glyph('chat', '#FF3D7F')}</span>Room Match</div>
            <div class="zt-play__sub">Live vs a friend · no trophies</div>
            <div id="bt-friend" class="zt-friend"></div>
          </div>
        </div>
      </section>
      <div id="bt-sub" class="zt-bsub hidden" role="dialog" aria-modal="true" aria-labelledby="bt-sub-title">
        <div class="zt-panel zt-modal zt-bsub__box">
          <div id="bt-sub-title" class="zt-modal__head zt-title zt-outline"></div>
          <button class="zt-btn zt-btn--danger zt-btn--icon zt-modal__close" type="button" data-btsub="" aria-label="Close">✕</button>
          <div class="zt-modal__body zt-bsub__body">
            <div data-btpanel="stats" class="zt-bsub__panel">
              <div class="zt-statgrid">
                <div class="zt-stat2"><span>Trophies</span><b id="bt-stat-trophies">0</b></div>
                <div class="zt-stat2"><span>Won</span><b id="bt-stat-won">0</b></div>
                <div class="zt-stat2"><span>Lost</span><b id="bt-stat-lost">0</b></div>
              </div>
            </div>
            <div data-btpanel="champs" class="zt-bsub__panel">
              <div class="zt-row__desc">Your Pen animals (<b id="bt-champ-count">0/0</b>). Win ${CHAMPION_WINS} battles with one to make it a Champion, then mint it as an NFT on Base Sepolia.</div>
              <div id="bt-champions" class="flex flex-col gap-2"></div>
            </div>
            <div data-btpanel="help" class="zt-bsub__panel">
              <div class="zt-title zt-shop__section">Elements</div>
              <div class="zt-cycle">${['water', 'fire', 'ice', 'nature', 'toxic', 'water'].map((e, i) => (i ? '<span class="zt-cycle__arr">›</span>' : '') + elementIcon(e)).join('')}
                <span class="zt-cycle__gap"></span>${elementIcon('cosmic')}<span class="zt-row__desc">neutral</span></div>
              <div class="zt-row__desc" style="text-align:center">Each element beats the next one: ATK ×1.5. The other way round: ATK ×0.75.</div>
              <div class="zt-title zt-shop__section">Moves</div>
              <div class="zt-mvlist">
                <span class="zt-mvlist__t" style="--c:var(--zt-primary)">${glyph('paw')}</span><div><b>Strike</b> · ATK ×1 · HIT 100% · no limit</div>
                <span class="zt-mvlist__t" style="--c:var(--zt-good)">${glyph('nature')}</span><div><b>Element move</b> · ATK ×1.2 · HIT 95% · 6 uses</div>
                <span class="zt-mvlist__t" style="--c:var(--zt-accent)">${glyph('shield')}</span><div><b>Guard</b> · DMG TAKEN −50% · ATK 0 · ${SKILLS.tank.uses} uses</div>
                <span class="zt-mvlist__t" style="--c:var(--zt-accent)">${glyph('hammer')}</span><div><b>Smash</b> · ATK ×1.8 · HIT 70% · ${SKILLS.striker.uses} uses</div>
                <span class="zt-mvlist__t" style="--c:var(--zt-accent)">${glyph('bolt')}</span><div><b>Dash</b> · ATK ×0.9 · moves 1st · ${SKILLS.swift.uses} uses</div>
                <span class="zt-mvlist__t" style="--c:var(--zt-accent)">${glyph('heart')}</span><div><b>Breather</b> · HEAL 30% HP · ${SKILLS.balanced.uses} uses</div>
                <span class="zt-mvlist__t" style="--c:var(--zt-panel)">${glyph('swap')}</span><div><b>Switch</b> · swap animal · ATK 0 this turn</div>
              </div>
              <div class="zt-row__desc" style="text-align:center">Damage varies ±15%. 1 in 10 hits is critical: ×1.5.</div>
            </div>
            <div data-btpanel="pen" class="zt-bsub__panel">
              <div class="zt-row__desc" style="text-align:center">Tap to add or remove. First pick leads.</div>
              <div id="bt-pen" class="zt-pengrid"></div>
              <button class="zt-btn zt-btn--good zt-bsub__done" type="button" data-btsub="">Done</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `)}

  ${modal('quests', 'Quests', `<div id="quests-list" class="flex flex-col gap-2.5"></div>`)}

  ${modal('storage', 'Inventory', `<div id="storage-list" class="zt-grid"></div>`,
    `<div class="zt-storagehead"><div id="storage-capacity" class="zt-modal__sub">0 / 5 SLOTS · animals here do not earn cash</div>
      <button id="btn-storage-sell-all" class="zt-btn zt-btn--danger zt-btn--sm">Sell All</button></div>`)}

  ${modal('changelog', 'Changelog', `<div id="changelog-list" class="zt-clog"></div>`,
    `<div class="zt-modal__sub">Version ${LATEST_VERSION}</div>`)}

  ${modal('index', 'Index', `
    <div id="index-tabs" class="zt-tabs"></div>
    <div id="index-list" class="flex flex-col gap-3"></div>
  `, `<div id="index-total" class="zt-modal__sub">0 / ${ZONES.reduce((s, z) => s + z.animals.length, 0)}</div>`)}

  ${modal('rank', 'Records', `
    <div class="zt-stat-cards">
      <div class="zt-row zt-stat-card"><div class="zt-stat-card__label">Most Catches</div><div id="lb-catches" class="zt-stat-card__value">0</div></div>
      <div class="zt-row zt-stat-card"><div class="zt-stat-card__label">Total Cash</div><div id="lb-money" class="zt-stat-card__value" style="color:var(--zt-good-d)">$0</div></div>
      <div class="zt-row zt-stat-card" id="lb-luck"><div class="zt-stat-card__label">Luckiest Catch</div><div class="zt-stat-card__value">—</div></div>
      <div class="zt-row zt-stat-card"><div class="zt-stat-card__label">Best Throw</div><div id="lb-best" class="zt-stat-card__value">0 m</div></div>
      <div class="zt-row zt-stat-card"><div class="zt-stat-card__label">Achievements</div><div id="lb-ach" class="zt-stat-card__value">0</div></div>
      <div class="zt-row zt-stat-card"><div class="zt-stat-card__label">Rebirths</div><div id="lb-reb" class="zt-stat-card__value">0</div></div>
    </div>
    <!-- Leaderboard global (Supabase, dicek server; disembunyikan tanpa cloud save) -->
    <div id="lb-global" class="zt-lb hidden">
      <div class="zt-questhead"><span class="zt-title">Global Leaderboard</span><span id="lb-global-note" class="zt-row__desc"></span></div>
      <div class="zt-seg zt-lb__tabs" id="lb-tabs">
        <button class="zt-seg__btn is-on" data-board="catches">Catches</button>
        <button class="zt-seg__btn" data-board="rebirths">Rebirths</button>
        <button class="zt-seg__btn" data-board="achievements">Achievements</button>
        <button class="zt-seg__btn" data-board="trophies">Trophies</button>
      </div>
      <ol id="lb-list" class="zt-lb__list"></ol>
      <div class="zt-lb__namebar">
        <input id="lb-name" class="zt-lb__input" maxlength="16" placeholder="Your name (3–16: letters, numbers, space _ . -)" autocomplete="off">
        <button id="lb-name-save" class="zt-btn zt-btn--sm zt-btn--primary">Save name</button>
      </div>
    </div>
  `, `<div class="zt-modal__sub">Your records and the global leaderboard (Hard mode)</div>`)}

  <!-- R1–R3 popup konfirmasi -->
  <!-- Kartu hewan (0.29.0): kartu koleksi yang bisa disimpan sebagai PNG / dibagikan. Digambar di src/animalCard.js. -->
  <div id="modal-card" class="zt-modal-shade hidden" style="z-index:65">
    <div class="zt-cardview" role="dialog" aria-label="Animal card">
      <div class="zt-cardview__stage">
        <div id="card-tilt" class="zt-cardview__card">
          <img id="card-img" class="zt-cardview__face" alt="">
          <i class="zt-cardview__holo"></i>
          <img id="card-back" class="zt-cardview__back" alt="Card back">
          <i class="zt-cardview__holo zt-cardview__holo--back"></i>
        </div>
        <div id="card-wait" class="zt-cardview__wait zt-title">Printing your card…</div>
      </div>
      <div id="card-mode" class="zt-cardview__mode hidden" role="group" aria-label="Format">
        <button type="button" data-cardmode="card" class="is-on">Card</button>
        <button type="button" data-cardmode="pfp">Profile pic</button>
      </div>
      <div id="card-note" class="zt-cardview__note hidden">Preview only · mint it as an NFT to save the card</div>
      <div class="zt-cardview__actions">
        <button id="card-share" class="zt-btn zt-btn--primary hidden" type="button">${glyph('share')}Share</button>
        <button id="card-save" class="zt-btn zt-btn--good" type="button">${glyph('download')}Save card</button>
        <button id="card-close" class="zt-btn zt-btn--plain" type="button">Close</button>
      </div>
    </div>
  </div>

  <!-- Champion Frame (0.31.0; tanpa Wi-Fi sejak 0.33.0): kirim NFT Champion ke bingkai ESP32 lewat kabel USB (Web Serial). src/frameLink.js -->
  <div id="modal-frame" class="zt-modal-shade hidden" style="z-index:66">
    <div class="zt-panel zt-modal zt-frame" role="dialog" aria-label="Champion Frame">
      <div class="zt-modal__head zt-title zt-outline">Champion Frame</div>
      <div id="frame-what" class="zt-frame__what"></div>
      <div id="frame-status" class="zt-frame__status" aria-live="polite"></div>
      <div id="frame-scope" class="zt-frame__scope hidden">
        <button type="button" class="zt-chip is-on" data-scope="one">This Champion</button>
        <button type="button" class="zt-chip" data-scope="all">All my Champions</button>
      </div>
      <div id="frame-note" class="zt-row__desc zt-frame__note">The frame needs no Wi-Fi. It keeps what you send and shows the NFT as it is today; its QR code opens the NFT on BaseScan.</div>
      <div class="zt-confirm__actions">
        <button id="frame-close" class="zt-btn zt-btn--plain" type="button">Close</button>
        <button id="frame-go" class="zt-btn zt-btn--primary" type="button">Connect frame</button>
      </div>
    </div>
  </div>

  <div id="modal-confirm" class="zt-modal-shade hidden" style="z-index:70">
    <div class="zt-panel zt-modal zt-confirm">
      <div id="confirm-title" class="zt-modal__head zt-title zt-outline">Sure?</div>
      <div id="confirm-body" class="zt-confirm__text"></div>
      <div class="zt-confirm__actions">
        <button id="confirm-cancel" class="zt-btn zt-btn--plain">Cancel</button>
        <button id="confirm-ok" class="zt-btn zt-btn--danger">OK</button>
      </div>
    </div>
  </div>

  <!-- Game sudah terbuka di tab lain (Web Locks): hanya satu tab per mode yang menyimpan -->
  <div id="modal-tab-blocked" class="zt-modal-shade hidden" style="z-index:95">
    <div class="zt-panel zt-modal zt-confirm">
      <div class="zt-modal__head zt-title zt-outline">Open in Another Tab</div>
      <div class="zt-confirm__text">Zoo Toss is open in another tab or window. Only one can save your progress, so this one is paused.</div>
      <div class="zt-confirm__actions">
        <button id="btn-tab-play-here" class="zt-btn zt-btn--primary">Play here</button>
      </div>
    </div>
  </div>

  <!-- Server game: menyambung / koneksi putus (mode online, sejak 0.21.0). Game menunggu sampai tersambung. -->
  <div id="modal-net" class="zt-modal-shade hidden" style="z-index:94">
    <div class="zt-panel zt-modal zt-confirm">
      <div id="net-title" class="zt-modal__head zt-title zt-outline">Connecting…</div>
      <div id="net-text" class="zt-confirm__text">Loading your zoo from the game server.</div>
      <div class="zt-confirm__actions">
        <button id="btn-net-retry" class="zt-btn zt-btn--primary hidden">Retry now</button>
      </div>
    </div>
  </div>

  <!-- Mystery Egg: overlay putaran gacha -->
  <div id="gacha-overlay" class="zt-gacha-overlay hidden">
    <div class="zt-gacha-box">
      <div class="zt-modal__head zt-title zt-outline">MYSTERY EGG</div>
      <div class="text-center mt-2">
        <div id="gacha-biome-title" class="zt-title" style="color:#FFD54A; font-size:18px">FAR BIOME: LOBBY</div>
        <div class="text-xs text-slate-300">Spinning animals from your farthest zone!</div>
      </div>

      <!-- Roulette Track -->
      <div class="zt-gacha-roulette-container">
        <div class="zt-gacha-indicator"></div>
        <div id="gacha-track" class="zt-gacha-track"></div>
      </div>

      <!-- Result Banner -->
      <div id="gacha-result" class="text-center hidden mb-2">
        <div class="zt-title" style="color:#38BDF8; font-size:22px" id="gacha-result-name">UNLOCKED!</div>
        <div class="text-sm text-slate-200" id="gacha-result-desc">Rare animal unlocked for your pen!</div>
      </div>

      <div class="flex gap-3">
        <button id="btn-gacha-spin" class="zt-btn zt-btn--accent">SPIN AGAIN</button>
        <button id="btn-gacha-close" class="zt-btn zt-btn--plain">COLLECT &amp; CLOSE</button>
      </div>
    </div>
  </div>

  <!-- Mobile MetaMask Guidance Modal -->
  <div id="modal-metamask-mobile" class="zt-modal-shade hidden" style="z-index:75">
    <div class="zt-panel zt-modal" style="width:min(480px, 94vw); text-align:center;">
      <div class="zt-modal__head zt-title zt-outline">OPEN IN METAMASK</div>
      <button id="btn-close-mobile-mm" class="zt-btn zt-btn--danger zt-btn--icon zt-modal__close">✕</button>
      <div class="zt-modal__body mt-4 flex flex-col gap-3 text-left">
        <div class="p-3 bg-amber-100/90 border-2 border-amber-400 rounded-lg text-xs leading-relaxed text-slate-800">
          <b>Phone browsers (Chrome, Samsung) can't use wallet extensions.</b><br>
          Open the game in the <b>browser inside the MetaMask app</b> instead.
        </div>

        <div class="text-sm text-slate-800 font-semibold">How:</div>
        <ol class="list-decimal list-inside text-xs text-slate-700 flex flex-col gap-2 pl-1">
          <li>Copy the game link below.</li>
          <li>Open the <b>MetaMask</b> app on your phone.</li>
          <li>Tap <b>Browser</b> (the globe icon at the bottom).</li>
          <li>Paste the link and open it.</li>
        </ol>

        <div class="flex items-center gap-2 p-2 bg-slate-100 border-2 border-slate-300 rounded-lg">
          <input id="mobile-mm-url" type="text" readonly class="text-xs text-slate-700 font-mono w-full bg-transparent outline-none select-all" value="">
          <button id="btn-copy-mm-url" class="zt-btn zt-btn--sm zt-btn--primary flex-none">Copy URL</button>
        </div>

        <div class="flex gap-2 mt-2">
          <button id="btn-launch-mm-app" class="zt-btn zt-btn--accent w-full">Open MetaMask</button>
        </div>
      </div>
    </div>
  </div>

  <div id="zt-notice" class="zt-panel zt-notice hidden"></div>
  <!-- Inventory: tombol tas di kanan bawah (PC & HP) -->
  <button id="btn-open-storage" class="zt-btn zt-btn--plain zt-bagbtn" title="Inventory (B)" aria-label="Inventory">${BAG_ICON}<span id="storage-count" class="zt-bagbtn__count">0/5</span>${hk('B')}</button>
  ${IS_DEV_MODE ? `<button id="btn-dev-cheats" type="button" class="zt-modebadge zt-modebadge--dev" title="Open Dev Cheat Panel (F9)">DEV MODE · CHEATS (F9)</button>` : ''}
  ${IS_DEMO_MODE ? `<div class="zt-modebadge zt-modebadge--demo" title="Presentation & Pitching Mode">DEMO MODE · PITCH</div>` : ''}
</div>
`;

// Initialize Fullscreen 3D World
const viewportContainer = document.querySelector('#full-map-viewport');
const world = new RobloxSeamlessWorld(viewportContainer);
world.setSkin(state.equippedSkin);
// ---------- Mode HP (layar sentuh) ----------
// Joystick untuk berjalan, geser layar untuk memutar kamera. Masuk area (pad lempar, pull-up, kandang, shop)
// mengunci pemain di area itu sampai menekan Exit. Paksa di PC untuk tes: tambahkan ?mobile=1 di URL.
// Hanya untuk HP/tablet, dilihat dari user agent. Media query pointer TIDAK dipakai: laptop Windows layar sentuh
// bisa melaporkan (pointer: coarse) sekaligus tidak ada pointer "fine" walau punya touchpad, jadi ikut dapat joystick.
// Laptop / PC apa pun = mode PC (WASD + mouse).
const isPhoneOrTablet = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  || Boolean(navigator.userAgentData?.mobile)
  || /^(Android|iOS)$/i.test(navigator.userAgentData?.platform || '')
  || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1); // iPadOS menyamar sebagai Mac
const isTouchUI = new URLSearchParams(location.search).has('mobile') || isPhoneOrTablet;
if (isTouchUI) {
  document.querySelector('.zt-root').classList.add('is-touch');
  document.body.classList.add('is-touch');
  const devBtn = document.querySelector('#btn-dev-cheats');
  if (devBtn) devBtn.textContent = '⚙ CHEATS';
}

// Hanya di dev server (npm run dev): akses dari console untuk cek visual, mis. __zt.world.avatar.position.z = 300
if (import.meta.env.DEV) window.__zt = { world, state, cloud, get room() { return room; } };

// Dev saja: tombol ` (backtick) menampilkan FPS, draw call, segitiga, dan far clip
if (import.meta.env.DEV) {
  const box = document.createElement('div');
  box.className = 'zt-devstats hidden';
  document.querySelector('.zt-root').appendChild(box);
  let frames = 0, last = performance.now();
  const count = () => { frames++; requestAnimationFrame(count); };
  requestAnimationFrame(count);
  setInterval(() => {
    const now = performance.now();
    const fps = Math.round(frames * 1000 / (now - last));
    frames = 0; last = now;
    const r = world.renderer.info.render;
    box.textContent = `${fps} FPS · ${r.calls} calls · ${(r.triangles / 1000).toFixed(1)}k tris · far ${Math.round(world.camera.far)} · ${world.lighting.quality}${world.lighting.compact ? ' compact' : ''} · mode ${MODE}`;
  }, 500);
  window.addEventListener('keydown', (e) => { if (e.code === 'Backquote') box.classList.toggle('hidden'); });
}

// Tap / klik layar selama lemparan = percepat animasi (sama seperti Space)
document.querySelector('#full-map-viewport').addEventListener('pointerdown', () => { if (world.isThrowing) world.fastForward(); });

// Prompt stasiun: seluruh panel bisa di-tap (di HP keycap disembunyikan)
document.querySelector('#context-action-bar').onclick = () => {
  if (world.currentStation?.id === 'throw') enterThrowMode();
  else if (world.currentStation?.id === 'gym') togglePullUp();
  else if (world.currentStation?.id === 'shop') openModal('shop');
  else if (world.currentStation?.id === 'plot') openModal('plot');
  else if (world.currentStation?.id === 'battle') { openBattle(); openModal('battle'); }
};

// ---------- notifikasi & konfirmasi ----------
let noticeTimer = null;
function showNotice(text) {
  const n = document.querySelector('#zt-notice');
  n.textContent = text;
  n.classList.remove('hidden');
  n.style.animation = 'none'; void n.offsetWidth; n.style.animation = '';
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => n.classList.add('hidden'), 1800);
}

/**
 * Dialog dua pilihan. Resolve true (OK) / false (tombol kedua, atau Esc kalau escapable).
 * escapable: false = Esc diabaikan, pemain wajib memilih (dipakai saat memilih save mana yang dipakai).
 */
function confirmDialog({ title, html, okLabel, okClass = 'zt-btn--danger', cancelLabel = 'Cancel', cancelClass = 'zt-btn--plain', escapable = true }) {
  return new Promise((resolve) => {
    const m = document.querySelector('#modal-confirm');
    document.querySelector('#confirm-title').textContent = title;
    document.querySelector('#confirm-body').innerHTML = html;
    const ok = document.querySelector('#confirm-ok');
    ok.className = `zt-btn ${okClass}`;
    ok.textContent = okLabel;
    const cancel = document.querySelector('#confirm-cancel');
    cancel.className = `zt-btn ${cancelClass}`;
    cancel.textContent = cancelLabel;
    m.classList.remove('hidden');
    syncModalState();
    const done = (v) => { m.classList.add('hidden'); confirmResolve = null; confirmEscapable = true; syncModalState(); resolve(v); };
    confirmResolve = done;
    confirmEscapable = escapable;
    ok.onclick = () => done(true);
    cancel.onclick = () => done(false);
  });
}
let confirmResolve = null;
let confirmEscapable = true;

// ---------- Aksi game: lewat src/gameClient.js (server di mode online) ----------
const ACTION_ERROR_TEXT = {
  no_cash: 'NOT ENOUGH CASH!', pen_full: 'PEN IS FULL!', storage_full: 'INVENTORY FULL!', max_pets: 'MAX 2 PETS EQUIPPED!',
  low_power: 'POWER TOO LOW!', no_bait: 'NO LEGENDARY BAIT LEFT!', locked: 'BUY THIS FOOD FIRST', max: 'ALREADY AT THE MAXIMUM',
  not_claimable: 'NOT READY TO CLAIM YET', not_found: 'THAT ANIMAL IS NOT THERE ANYMORE',
  bad_name: 'NAME: 3–16 LETTERS, NUMBERS, SPACE _ . -', too_fast: 'TOO FAST · SLOW DOWN', rate_limited: 'TOO FAST · SLOW DOWN',
  no_energy: 'NO BATTLES LEFT TODAY · MORE AT MIDNIGHT', no_team: 'PUT AN ANIMAL IN YOUR PEN FIRST',
  no_battle: 'THIS BATTLE IS ALREADY OVER', bad_move: 'THAT MOVE CANNOT BE USED NOW',
  no_uses: 'NO USES LEFT FOR THAT MOVE', bad_switch: 'THAT ANIMAL CANNOT BE SENT IN',
  room_not_found: 'NO ROOM WITH THAT PIN · CHECK IT WITH YOUR FRIEND', room_full: 'THAT ROOM ALREADY HAS TWO PLAYERS',
  room_unavailable: 'FRIEND BATTLES ARE NOT AVAILABLE RIGHT NOW', bad_pin: 'ENTER THE 6-DIGIT PIN',
  friend_left: 'YOUR FRIEND LEFT THE ROOM',
  bad_team: 'PICK YOUR TEAM FROM YOUR PEN', not_champion: 'THIS ANIMAL IS NOT A CHAMPION YET',
  already_minted: 'THIS CHAMPION IS ALREADY AN NFT', skin_locked: 'THIS SKIN OPENS WITH THE NEXT USDC SHOP UPDATE',
  busy: 'SERVER BUSY · TRY AGAIN', wallet_required: 'SIGN IN WITH YOUR WALLET (MENU → ACCOUNT) TO GET USDC ITEMS',
  unavailable: 'USDC SHOP IS NOT AVAILABLE RIGHT NOW', bad_ticket: 'COULD NOT MOVE YOUR GUEST PROGRESS (LINK EXPIRED)',
};
function showActionError(err) {
  if (err?.code === 'offline') return; // overlay "Connection lost" sudah tampil
  if (!(err?.code in ACTION_ERROR_TEXT)) console.warn('[game] action failed', err);
  showNotice(ACTION_ERROR_TEXT[err?.code] || 'SOMETHING WENT WRONG · TRY AGAIN');
}

/** Jalankan aksi game lalu perbarui tampilan. Gagal → pesan (kecuali quiet) dan null. */
async function play(action, params = {}, { quiet = false } = {}) {
  try {
    const r = await client.act(action, params);
    afterAction(r);
    return r;
  } catch (err) {
    if (!quiet) showActionError(err);
    else if (!err?.code) console.warn('[game]', action, err);
    return null;
  }
}

/** Bagian umum setiap hasil aksi: achievement baru, hadiah quest kemarin, tampilan. */
function afterAction(r) {
  if (r?.dailyAutoClaimed > 0) announceDailyAuto(r.dailyAutoClaimed);
  if (r?.achievements?.length) announceAchievements(r.achievements.map(id => ACHIEVEMENTS.find(a => a.id === id)));
  updateUI();
  syncSkin(); // save bisa berganti skin (beli/pakai, pindah akun)
}

// Quest kemarin yang selesai tapi belum diklaim dibayar otomatis saat ganti hari (sekali diumumkan per hari)
let dailyAutoShownFor = '';
function announceDailyAuto(amount) {
  const day = state.daily?.date || '';
  if (dailyAutoShownFor === day) return;
  dailyAutoShownFor = day;
  showNotice(`YESTERDAY'S QUEST REWARDS COLLECTED · +$${formatNum(amount)}`);
}

// Prompt stasiun selalu di atas panel lempar (penting di HP, panel lempar ada di paling bawah)
const throwPanel = document.querySelector('#throw-control-floating');
new ResizeObserver(() => {
  if (throwPanel.offsetHeight) document.documentElement.style.setProperty('--zt-throw-h', `${throwPanel.offsetHeight}px`);
}).observe(throwPanel);

// Meter Animation
let meterVal = 0;
let meterDir = 1;
const needle = document.querySelector('#meter-needle');

// ---------- Slider Power lempar (untuk melengkapi koleksi zona yang terlewat) ----------
// Skala logaritmik: posisi 0..1000 ↔ Power 1..P (P = Power sekarang), jadi rentang kecil tetap mudah dipilih
// walaupun Power sudah sangat besar. Power asli tidak berkurang; pilihan disimpan (state.throwPower).
const POWER_STEPS = 1000;
const powerToPos = (p, P) => (P <= 1 ? POWER_STEPS : Math.round((Math.log(Math.max(1, p)) / Math.log(P)) * POWER_STEPS));
const posToPower = (v, P) => (P <= 1 ? 1 : Math.max(1, Math.round(Math.pow(P, v / POWER_STEPS))));
// Power yang membuat lemparan GOOD (tengah pita, ×1.35) mendarat di jarak d
const powerForDist = (d) => d / (D.distPerPower * 1.35);
var powerUIKey = ''; // var: bisa dipanggil sebelum baris ini jalan
function setThrowPower(p) {
  const P = Math.max(1, Math.floor(state.power));
  state.throwPower = p >= P ? null : Math.max(1, Math.round(p)); // null = selalu ikut Power penuh
  saveThrowPower();
  renderPowerSlider(true);
  updateThrowEstimate(true);
}
/** Pilihan Power lempar disimpan di server (lemparan memakai nilai di server). Tampilan langsung berubah. */
function saveThrowPower() {
  play('setThrowPower', { value: state.throwPower }, { quiet: true });
}
function renderPowerSlider(force = false) {
  const slider = document.querySelector('#power-slider');
  if (!slider) return;
  const P = Math.max(1, Math.floor(state.power));
  const cur = state.getThrowPower();
  const f = equippedFood();
  const key = `${P}|${cur}|${f.id}`;
  if (!force && key === powerUIKey) return;
  powerUIKey = key;
  if (document.activeElement !== slider) slider.value = powerToPos(cur, P);
  document.querySelector('#power-val').textContent = formatNum(cur);
  document.querySelector('#power-of').textContent = `/ ${formatNum(P)}`;
  // Tombol Power ditandai oranye kalau Power lempar diturunkan (bukan Max)
  const pBtn = document.querySelector('#btn-power');
  pBtn.classList.toggle('is-custom', cur < P);
  pBtn.title = `Throw Power ${formatNum(cur)} / ${formatNum(P)}`;
  // Penanda batas zona (di Power mana lemparan GOOD mulai masuk zona itu)
  const ticks = [];
  const snaps = [];
  const foodZone = foodZoneOf(f);
  ZONES.forEach(z => {
    const start = z.minDist > 0 ? powerForDist(z.minDist) : 1;
    if (start > P) return;
    if (z.minDist > 0) ticks.push(`<i class="zt-power__tick" style="left:${(powerToPos(start, P) / POWER_STEPS) * 100}%;background:${hex(z.stripes[0])}" title="${z.name} from ${formatNum(Math.ceil(start))} Power"></i>`);
    // snap: GOOD mendarat di tengah zona (dibatasi Power sekarang)
    const target = Math.min(P, Math.max(1, Math.round(powerForDist((z.minDist + z.maxDist) / 2))));
    snaps.push(`<button class="zt-power__snap ${foodZone?.id === z.id ? 'is-food' : ''} ${posToPower(powerToPos(target, P), P) === cur ? 'is-on' : ''}" data-snap="${target}" title="Throw Power ${formatNum(target)}"><span style="background:${hex(z.stripes[0])}"></span>${z.name}</button>`);
  });
  document.querySelector('#power-ticks').innerHTML = ticks.join('');
  const snapBox = document.querySelector('#power-snaps');
  snapBox.innerHTML = snaps.join('') + `<button class="zt-power__snap ${cur >= P ? 'is-on' : ''}" data-snap="max">Max</button>`;
  snapBox.querySelectorAll('[data-snap]').forEach(b => {
    b.onclick = () => { sfx.playPop(); setThrowPower(b.dataset.snap === 'max' ? Infinity : Number(b.dataset.snap)); };
  });
}
{
  const slider = document.querySelector('#power-slider');
  slider.addEventListener('input', () => {
    const P = Math.max(1, Math.floor(state.power));
    const p = posToPower(Number(slider.value), P);
    state.throwPower = p >= P ? null : p;
    document.querySelector('#power-val').textContent = formatNum(state.getThrowPower());
    updateThrowEstimate(true);
  });
  slider.addEventListener('change', () => { saveThrowPower(); renderPowerSlider(true); slider.blur(); }); // blur: Space tetap melempar
  // Tombol Power (kiri tombol Throw) membuka/menutup slider sebagai popover di atas panel lempar
  const box = document.querySelector('#power-box');
  const btn = document.querySelector('#btn-power');
  const setOpen = (open) => { box.classList.toggle('is-open', open); btn.classList.toggle('is-on', open); btn.setAttribute('aria-expanded', String(open)); };
  btn.onclick = () => { sfx.playPop(); setOpen(!box.classList.contains('is-open')); btn.blur(); }; // blur: Space tetap melempar
  // Tap/klik di luar panel lempar menutup popover
  document.addEventListener('pointerdown', (e) => {
    if (box.classList.contains('is-open') && !e.target.closest('#throw-control-floating')) setOpen(false);
  });
}

// Perkiraan jarak & zona untuk GOOD dan MAX (tanpa angin, angin bisa ±10%), supaya pemain tahu
// makanan yang dipegang akan mendarat di zonanya atau tidak.
var estimateKey = ''; // var: fungsi ini bisa dipanggil (lewat renderFoodBag) sebelum baris ini dijalankan

/** Zona yang dibidik jarum di posisi ini (tanpa angin). */
const aimedZone = (pos) => zoneOfDistance(Math.max(1, Math.floor(state.getThrowPower() * D.distPerPower * meterMultiplier(pos))));

function updateThrowEstimate(force = false) {
  const el = document.querySelector('#throw-estimate');
  const meter = document.querySelector('#meter-container');
  if (!el || !meter) return;
  const f = equippedFood();
  const key = `${state.getThrowPower()}|${f.id}|${state.rebirthCount}`;
  if (!force && key === estimateKey) return;
  estimateKey = key;
  const base = state.getThrowPower() * D.distPerPower;
  const fz = foodZoneOf(f);
  const part = (label, lo, hi) => {
    const zLo = zoneOfDistance(Math.floor(lo)), zHi = zoneOfDistance(Math.floor(hi));
    const ok = !fz || zLo.id === fz.id || zHi.id === fz.id;
    const zoneTxt = zLo.id === zHi.id ? zLo.name : `${zLo.name}–${zHi.name}`;
    const dist = Math.floor(lo) === Math.floor(hi) ? `${formatNum(Math.floor(lo))}` : `${formatNum(Math.floor(lo))}–${formatNum(Math.floor(hi))}`;
    return `<span class="zt-throwest__item ${ok ? 'is-ok' : 'is-off'}"><b>${label}</b> ≈ ${dist} m · ${zoneTxt}</span>`;
  };
  el.innerHTML = part('GOOD', base * 1.2, base * 1.5) + part('MAX', base * 2, base * 2);
  el.title = fz ? `Green = ${f.name} can land in ${fz.name}. Wind can add or remove up to 10%.` : 'Wind can add or remove up to 10%.';
}

let meterLast = performance.now();
function animateMeter(now = performance.now()) {
  // Kecepatan per detik (dulu per frame, jadi jarum lebih cepat di layar 120 Hz)
  const dtm = Math.min(0.05, (now - meterLast) / 1000);
  meterLast = now;
  if (!world.isThrowing) {
    // Gimmick Glow Sea: jarum meter bergerak 25% lebih cepat saat memakai umpan Glow Sea
    const glowMul = equippedFood()?.zone === 'glow_sea' ? 1.25 : 1;
    const spd = (0.52 + Math.abs(world.windSpeed * 0.02)) * D.meterSpeedMul * glowMul * 60 * dtm;
    meterVal += meterDir * spd;
    if (meterVal >= 20) { meterVal = 20; meterDir = -1; }
    else if (meterVal <= 0) { meterVal = 0; meterDir = 1; }
    needle.style.left = `${(meterVal / 20) * 100}%`;
    updateThrowEstimate();
    if (cineMode === 'throw') renderPowerSlider();
  }
  requestAnimationFrame(animateMeter);
}
requestAnimationFrame(animateMeter);

// Angka membesar sebentar saat berubah
function setStat(sel, text) {
  const el = document.querySelector(sel);
  if (el.textContent === text) return;
  el.textContent = text;
  el.classList.remove('is-bump'); void el.offsetWidth; el.classList.add('is-bump');
}

// Titik merah: QUESTS (hadiah siap diklaim), INDEX (hewan baru belum dilihat)
let indexHasNew = false;
function updateDots() {
  const questReady = state.hasClaimableQuest(); // juga membuat quest harian hari ini (gameState.ensureDaily)
  // Quest kemarin yang selesai tapi belum diklaim: hadiahnya dibayar otomatis saat ganti hari
  // (di mode online ini perkiraan tampilan; server membayarnya di aksi berikutnya)
  if (state.dailyAutoClaimed > 0) {
    announceDailyAuto(state.dailyAutoClaimed);
    state.dailyAutoClaimed = 0;
    setStat('#hud-money', `$${formatNum(state.money)}`);
  }
  const indexDot = indexHasNew || state.hasClaimableIndexPage(); // hewan baru, atau bonus halaman siap diklaim
  document.querySelector('#btn-open-quests').classList.toggle('zt-dot', questReady);
  document.querySelector('#btn-open-index').classList.toggle('zt-dot', indexDot);
  document.querySelector('#btn-open-changelog').classList.toggle('zt-dot', changelogUnseen());
  document.querySelector('#btn-mobile-menu').classList.toggle('zt-dot', indexDot || changelogUnseen() || questReady);
}

// ---------- Changelog (isi dari CHANGELOG.md, wajib diisi tiap update yang di-merge) ----------
// kunci localStorage: 'zootoss-changelog-seen' (ditulis literal karena updateDots bisa dipanggil sebelum baris ini jalan)
function changelogUnseen() {
  try { return localStorage.getItem('zootoss-changelog-seen') !== LATEST_VERSION; } catch { return false; }
}
const escHtml = (t) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Markdown kecil di dalam kalimat: **tebal** dan `kode`
const inlineMd = (t) => escHtml(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
function renderChangelogModal() {
  let seen = null;
  try { seen = localStorage.getItem('zootoss-changelog-seen'); } catch { /* storage diblokir */ }
  const seenIdx = CHANGELOG.findIndex(e => e.version === seen);
  document.querySelector('#changelog-list').innerHTML = CHANGELOG.map((e, i) => `
    <section class="zt-row zt-clog__entry ${i === 0 ? 'is-latest' : ''}">
      <div class="zt-clog__head">
        <span class="zt-title zt-clog__ver">v${e.version}</span>
        ${(seenIdx === -1 ? i === 0 : i < seenIdx) ? '<span class="zt-clog__new">NEW</span>' : ''}
        <span class="zt-clog__date">${e.date}</span>
      </div>
      ${e.sections.map(s => `
        <div class="zt-clog__sec zt-clog__sec--${s.name.toLowerCase()}">${escHtml(s.name)}</div>
        <ul class="zt-clog__list">${s.items.map(it => `<li>${inlineMd(it)}</li>`).join('')}</ul>`).join('')}
    </section>`).join('');
  try { localStorage.setItem('zootoss-changelog-seen', LATEST_VERSION); } catch { /* storage diblokir */ }
  updateDots();
}

// Update UI
function updateUI() {
  setStat('#hud-money', `$${formatNum(state.money)}`);
  setStat('#hud-power', formatNum(state.power));
  setStat('#hud-cps', `+$${perMin(state.getCurrentCps())}`); // "/min" ada di label supaya muat di HP
  setStat('#hud-rebirth', `${state.rebirthCount}x`);

  // Shop values
  document.querySelector('#shop-pullup-lv').textContent = `Lv.${state.pullUpLevel}`;
  document.querySelector('#shop-pullup-rate').textContent = `+${perMin(state.getPullUpRate())} Power / min`;
  document.querySelector('#btn-shop-upgrade-pullup').textContent = `$${formatNum(state.pullUpCost)}`;

  document.querySelector('#shop-slots-count').textContent = `(${state.maxBaseSlots} slots)`;
  document.querySelector('#btn-shop-upgrade-slots').textContent = `$${formatNum(state.baseSlotCost)}`;
  // Inventory: jumlah di tombol, harga upgrade di toko
  document.querySelector('#storage-count').textContent = `${state.storage.length}/${state.storageSlots}`;
  document.querySelector('#btn-open-storage').classList.toggle('is-full', state.storage.length >= state.storageSlots);
  document.querySelector('#shop-storage-count').textContent = `(${state.storageSlots} slots)`;
  const stCost = state.storageUpgradeCost();
  const stBtn = document.querySelector('#btn-shop-upgrade-storage');
  stBtn.textContent = stCost === null ? 'MAX' : `$${formatNum(stCost)}`;
  stBtn.disabled = stCost === null;
  document.querySelector('#shop-storage-desc').textContent = stCost === null ? 'Inventory is at the maximum (20 slots)' : `+5 Inventory slots (max 20). Pen full → catches go here.`;
  if (!document.querySelector('#modal-storage').classList.contains('hidden')) renderStorageModal();

  document.querySelector('#shop-rebirth-count').textContent = `${state.rebirthCount}x`;
  document.querySelector('#btn-shop-rebirth').textContent = `$${formatNum(state.rebirthCost)}`;

  document.querySelector('#legendary-baits-owned').textContent = `(own ${state.legendaryBaits || 0})`;

  // Update item shop baru
  const farZone = state.getFarthestZone();
  const eggCost = state.eggCost();
  const eggZoneEl = document.querySelector('#shop-egg-farthest-zone');
  if (eggZoneEl) eggZoneEl.textContent = `${farZone.name.toUpperCase()} (${zoneRange(farZone)})`;
  const eggBtn = document.querySelector('#btn-shop-open-egg');
  if (eggBtn) eggBtn.textContent = `$${formatNum(eggCost)}`;

  const magicOwnedEl = document.querySelector('#shop-magic-food-owned');
  if (magicOwnedEl) magicOwnedEl.textContent = `(${state.magicFoodBuff || 0} left)`;

  // Boost Power & Instant Cash hanya tampil saat layak (dulu: +5 Power seharga $30K di Lobby)
  const showBoost = state.powerBuyWorthIt();
  const showCash = state.cashSellWorthIt();
  document.querySelector('#shop-row-boost').classList.toggle('hidden', !showBoost);
  document.querySelector('#shop-row-cash').classList.toggle('hidden', !showCash);
  document.querySelector('#shop-items-hint').classList.toggle('hidden', showCash);

  const pCost5 = state.powerBuyQuote(5).cost;
  const pCost10 = state.powerBuyQuote(10).cost;
  [1, 5, 10].forEach(q => { const b = document.querySelector(`#btn-buy-magic-${q}`); if (b) b.textContent = `${q} ${q === 1 ? 'pc' : 'pcs'} ($${formatNum(state.magicFoodCost(q))})`; });
  const pBtn5 = document.querySelector('#btn-buy-power-pct5');
  if (pBtn5) pBtn5.textContent = `+5% Power ($${formatNum(pCost5)})`;
  const pBtn10 = document.querySelector('#btn-buy-power-pct10');
  if (pBtn10) pBtn10.textContent = `+10% Power ($${formatNum(pCost10)})`;

  const cash5Gain = state.cashFromPowerQuote(5).cashGain;
  const cash10Gain = state.cashFromPowerQuote(10).cashGain;
  const cashBtn5 = document.querySelector('#btn-buy-cash-pct5');
  if (cashBtn5) cashBtn5.textContent = `Trade 5% Power (+$${formatNum(cash5Gain)})`;
  const cashBtn10 = document.querySelector('#btn-buy-cash-pct10');
  if (cashBtn10) cashBtn10.textContent = `Trade 10% Power (+$${formatNum(cash10Gain)})`;

  document.querySelector('#plot-capacity-text').textContent =
    `${state.inventory.length} / ${state.maxBaseSlots} SLOTS · ${state.prunePets().length} / 2 PETS EQUIPPED`;

  // Sync 3D in-world plot (kandang membesar saat Expand Pen)
  world.setPenSize(state.maxBaseSlots);
  world.updatePlotAnimals(state.inventory);
  world.updateEquippedPets(state.inventory, state.equippedPets);

  renderFoodBag();
  renderPlotAnimals();
  updateDots();
  checkAchievements();
  // Modal yang sedang terbuka ikut diperbarui (dulu Quests/Index/Rank tetap menampilkan angka lama)
  const open = (id) => !document.querySelector(`#modal-${id}`).classList.contains('hidden');
  if (open('quests')) renderQuestsModal();
  if (open('index')) renderIndexModal();
  if (open('rank')) updateRankModal();
  if (open('battle')) renderBattle();
}

// ---------- Food Bag ----------
// Depan: hanya makanan yang di-equip. Klik / F -> modal inventory (equip, beli, Legendary Bait).
function equippedFood() {
  if (state.selectedFoodIndex === 'web3_legendary' && (state.legendaryBaits || 0) > 0) return LEGENDARY_BAIT;
  return FOOD_TIERS[state.selectedFoodIndex] || FOOD_TIERS[0];
}

function renderFoodBag() {
  const f = equippedFood();
  const leg = f === LEGENDARY_BAIT;
  const sw = document.querySelector('#foodbag-swatch');
  sw.style.background = f.color;
  const fthumb = getAnimalThumb(`food_${f.id}`);
  sw.style.backgroundImage = fthumb ? `url(${fthumb})` : '';
  sw.classList.toggle('has-thumb', !!fthumb);
  updateThrowEstimate(true);
  // PC: nama + "Zona · rarity". HP satu baris: Nama [Basic/Enhanced] ··· Zona (Legendary Bait: jumlah di tag)
  document.querySelector('#foodbag-name').textContent = leg ? (isTouchUI ? 'Legendary Bait' : `Legendary ×${state.legendaryBaits}`) : f.name;
  document.querySelector('#foodbag-sub').textContent = leg ? 'Guaranteed Legendary' : foodLuckLabel(f);
  const tier = document.querySelector('#foodbag-tier');
  tier.textContent = leg ? `×${state.legendaryBaits}` : (f.tier === 'enhanced' ? 'Enhanced' : 'Basic');
  tier.className = `zt-foodtier zt-foodtier--${leg || f.tier === 'enhanced' ? 'enhanced' : 'basic'}`;
  document.querySelector('#foodbag-zone').textContent = leg ? 'Legendary' : (foodZoneOf(f)?.name || '');
  document.querySelector('#btn-food-bag').classList.toggle('is-enhanced', !leg && f.tier === 'enhanced');
  document.querySelector('#btn-food-bag').classList.toggle('is-legend', leg);
  if (!document.querySelector('#modal-food').classList.contains('hidden')) renderFoodBagModal();
}

// Teks singkat makanan (Food Bag PC): zona + rentang rarity, mis. "Farm · Common–Rare" (gameData.js → foodRarities)
function foodLuckLabel(f) {
  const z = foodZoneOf(f);
  return z ? `${z.name} · ${foodRarityLabel(f)}` : '';
}

function equipFood(idx) {
  sfx.playPop();
  play('equipFood', { index: idx });
}

function renderFoodBagModal() {
  const list = document.querySelector('#food-bag-list');
  const cur = equippedFood();
  const legCount = state.legendaryBaits || 0;
  const row = ({ color, title, desc, btn, active, legend, thumb }) => `
    <div class="zt-row zt-foodrow ${active ? 'is-active' : ''} ${legend ? 'zt-foodrow--legend' : ''}">
      ${thumb ? `<img class="zt-foodrow__thumb" src="${thumb}" alt="">` : `<span class="zt-foodrow__swatch" style="background:${color}"></span>`}
      <div class="zt-row__main">
        <div class="zt-title zt-row__title">${title}</div>
        <div class="zt-row__desc">${desc}</div>
      </div>
      ${btn}
    </div>`;

  const equippedBtn = `<button class="zt-btn zt-btn--plain zt-btn--sm" disabled>✓ Equipped</button>`;
  let html = row({
    color: LEGENDARY_BAIT.color, legend: true, active: cur === LEGENDARY_BAIT, thumb: getAnimalThumb(`food_${LEGENDARY_BAIT.id}`),
    title: `Legendary Bait <span class="zt-muted">×${legCount}</span>`,
    desc: 'Guaranteed Legendary catch',
    btn: cur === LEGENDARY_BAIT ? equippedBtn
      : legCount > 0 ? `<button class="zt-btn zt-btn--accent zt-btn--sm" data-food="legend">Equip</button>`
      : `<button class="zt-btn zt-btn--plain zt-btn--sm" data-food="shop">Get in Shop</button>`,
  });
  // Dikelompokkan per zona: Basic (rarity bawah) lalu Enhanced (rarity atas)
  ZONES.forEach(z => {
    html += `<div class="zt-foodzone"><span class="zt-swatch" style="background:${hex(z.stripes[0])}"></span><span class="zt-title">${z.name}</span><span class="zt-foodzone__range">${zoneRange(z)}</span></div>`;
    foodsOfZone(z).forEach(f => {
      const idx = FOOD_TIERS.indexOf(f);
      const owned = state.unlockedFoods.includes(idx);
      const canAfford = state.money >= foodCost(f);
      html += row({
        color: f.color, active: cur === f, thumb: getAnimalThumb(`food_${f.id}`),
        title: `${f.name} <span class="zt-foodtier zt-foodtier--${f.tier}">${f.tier === 'enhanced' ? 'Enhanced' : 'Basic'}</span>`,
        desc: `<b>${foodRarityLabel(f)}</b> in ${z.name}`,
        btn: cur === f ? equippedBtn
          : owned ? `<button class="zt-btn zt-btn--good zt-btn--sm" data-food="${idx}">Equip</button>`
          : `<button class="zt-btn zt-btn--sm ${canAfford ? 'zt-btn--primary' : 'zt-btn--plain is-short'}" data-food="${idx}">${foodCost(f) === 0 ? 'Free' : `Buy $${formatNum(foodCost(f))}`}</button>`,
      });
    });
  });
  list.innerHTML = html;

  list.querySelectorAll('[data-food]').forEach(b => {
    b.onclick = () => {
      const v = b.dataset.food;
      if (v === 'shop') { openModal('shop'); return; }
      if (v === 'legend') { equipFood('web3_legendary'); return; }
      const idx = Number(v);
      if (state.unlockedFoods.includes(idx)) { equipFood(idx); return; }
      if (state.money < foodCost(FOOD_TIERS[idx])) { showNotice('NOT ENOUGH CASH!'); return; }
      // beli -> langsung di-equip (gameState.buyFood)
      play('buyFood', { index: idx }).then(r => { if (r) sfx.playLevelUp(); });
    };
  });
}

// ---------- Kartu hewan (sejak 0.29.0) ----------
// Semua hewan pemain punya kartu koleksi: gambar hewan di Pen / Inventory / Champions membukanya. Kartu digambar di
// browser (src/animalCard.js, dimuat saat pertama dibuka) lalu bisa disimpan sebagai PNG atau dibagikan (HP).

/** Gambar hewan yang bisa diklik untuk membuka kartunya (dipakai di kartu Pen & Inventory). */
const cardThumb = (item) => `<button class="zt-cardthumb" type="button" data-cardview="${item.uid}" title="View ${esc(item.name)}'s card" aria-label="View ${esc(item.name)}'s card">
  <img class="zt-card__img" src="${getAnimalThumb(item.id)}" alt=""><span class="zt-cardthumb__ico">${glyph('card')}</span></button>`;

let cardView = null; // { url, blob, name, token } kartu yang sedang ditampilkan
const cardEl = (id) => document.querySelector(`#card-${id}`);

async function openCardView(animal) {
  if (!animal) return;
  sfx.playPop();
  closeCardView(true);
  const token = {};
  const info = { wins: winsOf(animal.uid), nftToken: state.nftTokens[animal.uid] || null, owner: state.nickname || '' };
  const minted = Boolean(info.nftToken); // hanya kartu NFT yang bisa disimpan / dibagikan; sisanya preview
  cardView = { token, animal, info, minted, mode: 'card', imgs: {} };
  document.querySelector('#modal-card').classList.remove('hidden');
  cardEl('mode').classList.toggle('hidden', !minted);
  cardEl('note').classList.toggle('hidden', minted);
  cardEl('save').classList.toggle('hidden', !minted);
  cardEl('share').classList.add('hidden');
  syncModalState();
  await showCardMode('card');
}

/** Ganti tampilan: 'card' (kartu 750×1050) atau 'pfp' (foto profil 1080×1080, close-up wajah). Gambar dibuat sekali lalu disimpan. */
async function showCardMode(mode) {
  const view = cardView;
  if (!view) return;
  view.mode = mode;
  document.querySelectorAll('[data-cardmode]').forEach(b => b.classList.toggle('is-on', b.dataset.cardmode === mode));
  cardEl('tilt').classList.toggle('is-square', mode === 'pfp');
  cardEl('tilt').classList.remove('is-flipped');
  cardEl('save').innerHTML = `${glyph('download')}${mode === 'pfp' ? 'Save image' : 'Save card'}`;
  const ready = view.imgs[mode];
  if (!ready) {
    cardEl('tilt').classList.add('is-loading');
    cardEl('img').removeAttribute('src');
    cardEl('wait').textContent = mode === 'pfp' ? 'Framing the close-up…' : 'Printing your card…';
    cardEl('wait').classList.remove('hidden');
    cardEl('save').disabled = true;
    cardEl('share').disabled = true;
    try {
      const card = await import('./animalCard.js');
      const canvas = mode === 'pfp' ? await card.drawAnimalPortrait(view.animal, view.info) : await card.drawAnimalCard(view.animal, view.info);
      const blob = await card.cardBlob(canvas);
      if (cardView !== view) return; // sudah ditutup / kartu lain dibuka
      const d = card.cardData(view.animal, view.info);
      const name = mode === 'pfp' ? card.cardFileName(d).replace(/\.png$/i, '-pfp.png') : card.cardFileName(d);
      view.imgs[mode] = { blob, url: URL.createObjectURL(blob), name, alt: `${d.name} ${mode === 'pfp' ? 'profile picture' : 'card'}` };
    } catch (err) {
      console.warn('[card] could not draw', mode, err);
      if (cardView === view) { closeCardView(); showNotice('COULD NOT MAKE THE CARD · TRY AGAIN'); }
      return;
    }
  }
  if (cardView !== view || view.mode !== mode) return;
  const img = view.imgs[mode];
  // pertama kali kartu tampil: mulai dari belakang lalu berbalik ke depan
  if (mode === 'card' && !view.flippedIn) {
    view.flippedIn = true;
    try {
      const back = cardEl('back');
      if (!back.getAttribute('src')) { back.src = (await import('./animalCard.js')).CARD_BACK_URL; await back.decode().catch(() => {}); }
      if (cardView !== view) return;
      const tilt = cardEl('tilt');
      tilt.classList.add('is-flipped', 'no-anim');
      requestAnimationFrame(() => requestAnimationFrame(() => { tilt.classList.remove('no-anim'); setTimeout(() => tilt.classList.remove('is-flipped'), 250); }));
    } catch (err) { console.warn('[card] no card back', err); }
  }
  Object.assign(view, { blob: img.blob, url: img.url, name: img.name });
  cardEl('img').src = img.url;
  cardEl('img').alt = img.alt;
  cardEl('tilt').classList.remove('is-loading');
  cardEl('wait').classList.add('hidden');
  cardEl('save').disabled = false;
  cardEl('share').disabled = false;
  cardEl('share').classList.toggle('hidden', !view.minted || !canShareCard(img.blob, img.name));
}

function closeCardView(silent = false) {
  Object.values(cardView?.imgs || {}).forEach(i => URL.revokeObjectURL(i.url));
  cardView = null;
  document.querySelector('#modal-card').classList.add('hidden');
  resetCardTilt();
  cardEl('tilt').classList.remove('is-flipped');
  if (!silent) syncModalState();
}

/** Bagikan berkas (lembar Share HP) hanya di perangkat sentuh yang mendukungnya; di PC tombol Save sudah cukup. */
function canShareCard(blob, name) {
  if (!isTouchUI || typeof navigator.canShare !== 'function') return false;
  try { return navigator.canShare({ files: [new File([blob], name, { type: 'image/png' })] }); } catch { return false; }
}

function saveCard() {
  if (!cardView?.url || !cardView.minted) return;
  sfx.playPop();
  const a = document.createElement('a');
  a.href = cardView.url;
  a.download = cardView.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  showNotice(cardView.mode === 'pfp' ? 'IMAGE SAVED' : 'CARD SAVED');
}

async function shareCard() {
  if (!cardView?.blob || !cardView.minted) return;
  sfx.playPop();
  const file = new File([cardView.blob], cardView.name, { type: 'image/png' });
  try {
    await navigator.share({ files: [file], title: 'My Zoo Toss card' });
  } catch (err) {
    if (err?.name !== 'AbortError') saveCard(); // lembar Share gagal: simpan saja
  }
}

// Kartu bisa dimiringkan (mouse / jari); kilau holo mengikuti
function tiltCard(e) {
  const el = cardEl('tilt');
  const r = el.getBoundingClientRect();
  const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
  el.style.setProperty('--rx', `${(0.5 - y) * 18}deg`);
  el.style.setProperty('--ry', `${(x - 0.5) * 22}deg`);
  el.style.setProperty('--mx', `${x * 100}%`);
  el.style.setProperty('--my', `${y * 100}%`);
  el.classList.add('is-tilt');
}
function resetCardTilt() {
  const el = cardEl('tilt');
  ['--rx', '--ry', '--mx', '--my'].forEach((p) => el.style.removeProperty(p));
  el.classList.remove('is-tilt');
}
cardEl('tilt').addEventListener('pointermove', tiltCard);
cardEl('tilt').addEventListener('pointerleave', resetCardTilt);
cardEl('tilt').addEventListener('pointercancel', resetCardTilt);
cardEl('save').onclick = saveCard;
// ketuk kartu untuk membaliknya (hanya format kartu, bukan foto profil)
cardEl('tilt').addEventListener('click', () => {
  if (!cardView || cardView.mode !== 'card' || cardEl('tilt').classList.contains('is-loading')) return;
  sfx.playPop();
  cardEl('tilt').classList.toggle('is-flipped');
});
document.querySelectorAll('[data-cardmode]').forEach(b => {
  b.onclick = () => { if (cardView && cardView.mode !== b.dataset.cardmode) { sfx.playPop(); resetCardTilt(); showCardMode(b.dataset.cardmode); } };
});
cardEl('share').onclick = shareCard;
cardEl('close').onclick = () => { sfx.playPop(); closeCardView(); };
document.querySelector('#modal-card').addEventListener('click', (e) => { if (e.target.id === 'modal-card') closeCardView(); });

function renderPlotAnimals() {
  const container = document.querySelector('#plot-animals-list');
  container.innerHTML = '';
  const invFull = state.storage.length >= state.storageSlots;

  // Urutan tampilan: Mythic → Common, lalu penghasilan tertinggi (data inventory tidak diubah)
  const rows = state.inventory.map((item, idx) => ({ item, idx }));
  rows.sort((a, b) => (RARITY_ORDER.indexOf(a.item.rarity) - RARITY_ORDER.indexOf(b.item.rarity)) || (incomeOf(b.item) - incomeOf(a.item)));

  // Aksi di Pen hanya 2: Equip (pet pengikut, maks 2) & Discard (kembali ke Inventory)
  rows.forEach(({ item }) => {
    const isEquipped = state.equippedPets.includes(item.uid);
    const card = document.createElement('div');
    card.className = `zt-card zt-card--${item.rarity.toLowerCase()}`;
    card.innerHTML = `
      ${cardThumb(item)}
      <div class="zt-card__name">${esc(item.name)}</div>
      <div class="zt-tags" style="justify-content:center">${rarityTag(item.rarity)}${mutTag(item.mutation)}</div>
      <div class="zt-card__income">+$${perMin(incomeOf(item))}/min</div>
      <div class="zt-card__actions">
        <button class="zt-btn zt-btn--sm ${isEquipped ? 'zt-btn--plain' : 'zt-btn--good'}" data-equip>${isEquipped ? '✓ Equipped' : 'Equip'}</button>
        <button class="zt-btn zt-btn--sm zt-btn--plain" data-discard ${invFull ? 'disabled title="Inventory full"' : ''}>${invFull ? 'Bag full' : 'Discard'}</button>
      </div>
    `;

    card.querySelector('[data-cardview]').onclick = () => openCardView(item);
    card.querySelector('[data-equip]').onclick = () => {
      sfx.playPop();
      play('togglePet', { uid: item.uid });
    };

    card.querySelector('[data-discard]').onclick = async () => {
      if (!(await play('discardFromPen', { uid: item.uid }))) return;
      sfx.playPop();
      showNotice(`${item.name.toUpperCase()} MOVED TO INVENTORY`);
    };

    container.appendChild(card);
  });

  // Slot kosong: klik → pilih hewan dari Inventory
  const free = Math.max(0, state.maxBaseSlots - state.inventory.length);
  for (let i = 0; i < free; i++) {
    const slot = document.createElement('button');
    slot.className = 'zt-card zt-slot-empty';
    slot.innerHTML = state.storage.length
      ? `<span class="zt-slot-empty__plus">+</span><span class="zt-slot-empty__text">Add from Inventory</span>`
      : `<span class="zt-slot-empty__plus">+</span><span class="zt-slot-empty__text">Empty slot<br><small>Inventory is empty · go catch more!</small></span>`;
    slot.disabled = !state.storage.length;
    slot.onclick = () => { sfx.playPop(); openStoragePicker(); };
    container.appendChild(slot);
  }
}

// Kartu lemparan gagal (memakai kartu tangkapan yang sama, tanpa gambar supaya teks mulai dari kiri).
// Uang hiburan (scraps) tetap masuk lewat hasil lemparan, hanya tidak ditampilkan di kartu.
function showFailToast(food) {
  const toast = document.querySelector('#catch-toast');
  const fz = foodZoneOf(food);
  toast.style.borderColor = 'var(--zt-danger)';
  toast.classList.add('is-noimg');
  document.querySelector('#catch-head').textContent = 'Missed!';
  document.querySelector('#catch-name').textContent = 'Nobody ate it';
  document.querySelector('#catch-tags').innerHTML = fz ? `<span class="zt-tag" style="background:var(--zt-danger);color:#fff">Wrong zone</span>` : '';
  const sub = document.querySelector('#catch-sub');
  sub.textContent = fz ? `${food.name} is for ${fz.name}` : '';
  sub.classList.toggle('hidden', !fz);
  document.querySelector('#catch-new').classList.add('hidden');
  document.querySelector('#catch-sold').classList.add('hidden');
  toast.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('is-show'), 3500);
}

let toastTimer = null;
function showCatchToast(animal, { sellPrice = null, isNew = false, where = 'pen' } = {}) {
  const toast = document.querySelector('#catch-toast');
  toast.style.borderColor = `var(--zt-${animal.rarity.toLowerCase()})`;
  toast.classList.remove('is-noimg');
  document.querySelector('#catch-img').src = getAnimalThumb(animal.id);
  document.querySelector('#catch-sub').classList.remove('hidden');
  document.querySelector('#catch-head').textContent = 'Caught!';
  document.querySelector('#catch-name').textContent = animal.name;
  document.querySelector('#catch-tags').innerHTML = rarityTag(animal.rarity) + mutTag(animal.mutation);
  document.querySelector('#catch-sub').textContent = `+$${perMin(incomeOf(animal))}/min`;
  document.querySelector('#catch-new').classList.toggle('hidden', !isNew);
  const sold = document.querySelector('#catch-sold');
  sold.classList.toggle('hidden', !sellPrice && where !== 'inventory');
  if (sellPrice) sold.textContent = `PEN & INVENTORY FULL! AUTO-SOLD +$${formatNum(sellPrice)}`;
  else if (where === 'inventory') sold.textContent = 'PEN FULL · SENT TO INVENTORY';

  toast.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('is-show'), 3000);

  // Epic ke atas: confetti warna palet
  if (['Epic', 'Legendary', 'Mythic'].includes(animal.rarity) || animal.mutation === 'Rainbow') {
    confetti({ particleCount: animal.rarity === 'Epic' ? 60 : 120, spread: 70, origin: { x: 0.85, y: 0.4 },
      colors: ['#FF7A1A', '#3CCB5A', '#FF3D7F', '#FFC21A', '#2F8CFF', '#A24BFF', '#19E6C1'] });
  }
}

let bannerTimer = null;
function showZoneBanner(zone) {
  const b = document.querySelector('#zone-banner');
  b.style.background = hex(zone.accent);
  document.querySelector('#zone-banner-title').textContent = `Entering ${zone.name}`;
  document.querySelector('#zone-banner-sub').textContent = zone.gimmick;
  b.classList.remove('hidden');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => b.classList.add('hidden'), 2000);
}

// Pengali jarak dari posisi jarum (gameRules.meterMultiplier, 0–20). Pitanya terpisah supaya hasil selalu urut:
//   POOR < 55%  → ×0.5–0.9   GOOD 55–90% → ×1.2–1.5   MAX ≥ 90% → ×2.0
// Dengan angin maks ±10%: POOR terbaik 0.99 < GOOD terburuk 1.08, GOOD terbaik 1.65 < MAX terburuk 1.8.

/** Label saat melempar: nama zona yang dibidik (hijau = zona makanan ini, merah = bukan), plus "MAX" di pita MAX. */
function showMeterResult(score, zone, onTarget) {
  const isMax = score / 20 >= 0.9;
  const label = `${isMax ? 'MAX · ' : ''}${zone.name.toUpperCase()}${onTarget ? '!' : ''}`;
  const color = onTarget ? 'var(--zt-good)' : 'var(--zt-danger)';
  const size = label.length > 11 ? 'font-size:24px;' : '';
  const slot = document.querySelector('#meter-result-slot');
  slot.innerHTML = `<div class="zt-title zt-meter-result" style="${size}color:${color};text-shadow:2px 2px 0 #1B2233,-2px 2px 0 #1B2233,2px -2px 0 #1B2233,-2px -2px 0 #1B2233">${label}</div>`;
  const m = document.querySelector('#meter-container');
  m.classList.remove('is-flash'); void m.offsetWidth; m.classList.add('is-flash');
}


let throwPending = false; // menunggu jawaban server (Space berulang diabaikan)

/**
 * Lempar: browser hanya mengirim posisi jarum. Jarak, angin, hewan yang datang, dan pemakaian bait/Magic Food
 * diundi aturan game (server di mode online). Hasilnya dipasang ke state setelah makanan mendarat.
 */
async function triggerThrow() {
  // Selama lemparan berlangsung, Space / tombol Throw mempercepat animasinya (terbang, hewan datang, makan)
  if (world.isThrowing) { world.fastForward(); return; }
  if (cineMode !== 'throw' || throwPending) return; // hanya bisa melempar dari mode lempar (Zona Throwing)

  if (state.selectedFoodIndex === 'web3_legendary' && !(state.legendaryBaits > 0)) {
    showNotice('NO LEGENDARY BAIT LEFT!');
    play('equipFood', { index: 0 }, { quiet: true });
    return;
  }
  const food = equippedFood();
  const score = meterVal; // posisi jarum apa adanya
  const isMax = score / 20 >= 0.9;
  sfx.playThrow(score);
  // Label hasil = zona yang dibidik (tanpa angin): hijau kalau itu zona makanan ini
  const aimed = aimedZone(score);
  showMeterResult(score, aimed, food.isLegendaryBait || food.zone === aimed.id);
  if (isMax) {
    confetti({ particleCount: 22, spread: 52, origin: { y: 0.72 }, colors: ['#3CCB5A', '#FFC21A', '#FF7A1A'] });
  }

  throwPending = true;
  world.throwWindUp(); // lengan langsung terangkat; makanan baru terbang setelah server menjawab
  let r;
  try {
    r = await client.actDeferred('throw', { meter: score });
  } catch (err) {
    throwPending = false;
    world.throwWindUp(false);
    if (err?.code !== 'too_fast') showActionError(err);
    if (err?.code === 'no_bait') play('sync', {}, { quiet: true });
    return;
  }
  throwPending = false;
  const res = r.result;
  const targetZone = ZONES.find(z => z.id === res.zoneId) || ZONES[0];
  const thrown = res.foodIndex === 'web3_legendary' ? LEGENDARY_BAIT : (FOOD_TIERS[res.foodIndex] || FOOD_TIERS[0]);
  const hud = document.querySelector('#throw-flight-hud');
  hud.classList.remove('hidden');
  document.querySelector('#camlock-crosshair').classList.add('hidden');
  document.querySelector('#camlock-hint').classList.add('hidden');

  onboarding.onThrow();
  world.throwFood(res.distance, targetZone, { ...thrown }, (caughtAnimal, dist) => {
    r.commit(); // uang, hewan, bait & quest dari hasil lemparan baru tampil setelah mendarat
    hud.classList.add('hidden');
    syncCamLockUI();
    if (!res.caught) {
      // Makanan mendarat di zona yang bukan zonanya: tidak ada yang makan (uang hiburan kecil tetap masuk, tidak ditampilkan)
      const fz = foodZoneOf(thrown);
      sfx.playCoins();
      showNotice(thrown.isLegendaryBait ? 'NOBODY CAME…' : `NOBODY ATE IT! ${thrown.name.toUpperCase()} IS FOR ${(fz?.name || '').toUpperCase()}`);
      showFailToast(thrown);
      onboarding.onMiss();
      afterAction(res);
      return;
    }
    sfx.playCatch(res.caught.rarity, res.caught.mutation);
    if (res.isNew) indexHasNew = true;
    if (res.zoneFirstTime) showZoneBanner(zoneOfAnimal(res.caught.id) || targetZone);
    const placed = res.placed || {};
    showCatchToast(res.caught, { sellPrice: placed.autoSold ? placed.sellPrice : null, isNew: res.isNew, where: placed.where });
    // Diumumkan setelah mendarat, supaya tidak membocorkan zona pendaratan saat makanan masih terbang
    if (res.magicUsed) showNotice(`MAGIC FOOD USED! 3.5X LUCK (Remains: ${state.magicFoodBuff})`);
    afterAction(res);
    onboarding.onCatch(res.caught);
  }, { isMax: res.isMax, caught: res.caught });
}

let trainingPending = false;
/** Mulai / berhenti latihan. Server mencatat waktunya (Power latihan dibayar dari jam server). */
async function togglePullUp() {
  if (trainingPending) return;
  sfx.playPop();
  trainingPending = true;
  const r = await play('train', { on: !state.isTraining });
  trainingPending = false;
  if (!r) return;
  world.setTrainingMode(state.isTraining);
  if (state.isTraining) showCinematic('training');
  else hideCinematic();
  updateUI();
  // HP: berhenti latihan = keluar dari area pull-up
  if (!state.isTraining && activeArea === 'gym') exitArea();
}

// ---------- Area (HP) ----------
let activeArea = null;
const AREAS = {
  throw: { title: 'Throwing Zone' },
  gym: { title: 'Pull-Up' },
  plot: { title: 'My Pen', actions: [['Manage Pen', 'zt-btn--good', () => openModal('plot')]] },
  shop: { title: 'Shop', actions: [['Open Shop', 'zt-btn--primary', () => openModal('shop')]] },
  battle: { title: 'Battle Arena', actions: [['Open Battle', 'zt-btn--danger', () => { openBattle(); openModal('battle'); }]] },
};
// Titik keluar: di luar jangkauan area supaya tidak langsung masuk lagi
function areaExitPoint(id) {
  const st = world.worldStations.find(s => s.id === id);
  if (id === 'throw') return [0, -9, Math.PI]; // mundur ke courtyard, di belakang Zona Throwing
  if (id === 'plot') return [st.pos.x, st.pos.z + st.radius + 1.5, 0];
  return [st.pos.x, st.pos.z + st.radius + 1.5, 0];
}

function enterArea(id) {
  activeArea = id;
  const root = document.querySelector('.zt-root');
  root.classList.add('is-in-area', `area-${id}`);
  world.setAreaLock(true, world.areaShot(id));
  resetJoystick();
  if (id === 'throw') { world.cameraOrbit.yaw = 0; world.cameraOrbit.pitch = 0.5; }
  if (id === 'gym') { if (!state.isTraining) togglePullUp(); return; } // pita sinematik punya tombol Stop sendiri

  const a = AREAS[id];
  document.querySelector('#area-title').textContent = a.title;
  const box = document.querySelector('#area-actions');
  box.innerHTML = '';
  (a.actions || []).forEach(([label, cls, fn]) => {
    const b = document.createElement('button');
    b.className = `zt-btn zt-btn--sm ${cls}`;
    b.textContent = label;
    b.onclick = () => fn();
    box.appendChild(b);
  });
  document.querySelector('#area-bar').classList.remove('hidden');
  if (id === 'shop') openModal('shop');
  if (id === 'battle') { openBattle(); openModal('battle'); } // seperti toko: menunya langsung terbuka
}

function exitArea() {
  const id = activeArea;
  if (!id || world.isThrowing) return;
  activeArea = null;
  if (id === 'gym' && state.isTraining) togglePullUp();
  MODALS.forEach(m => closeModal(m, true));
  syncModalState();
  const [x, z, rot] = areaExitPoint(id);
  world.setAreaLock(false);
  world.teleport(x, z, rot);
  const root = document.querySelector('.zt-root');
  root.classList.remove('is-in-area', `area-${id}`);
  document.querySelector('#area-bar').classList.add('hidden');
}
document.querySelector('#area-exit').onclick = () => {
  sfx.playPop();
  if (world.isThrowing) { showNotice('WAIT FOR THE FOOD TO LAND'); return; } // dulu Exit diam saja
  exitArea();
};

// ---------- Joystick virtual ----------
const joy = document.querySelector('#joystick');
const knob = joy.querySelector('.zt-joy__knob');
let joyId = null;
const JOY_R = 44;
function resetJoystick() {
  joyId = null;
  knob.style.transform = '';
  joy.classList.remove('is-active');
  world.setJoystick(0, 0);
}
function moveJoystick(e) {
  const r = joy.getBoundingClientRect();
  let dx = e.clientX - (r.left + r.width / 2);
  let dy = e.clientY - (r.top + r.height / 2);
  const len = Math.hypot(dx, dy);
  if (len > JOY_R) { dx *= JOY_R / len; dy *= JOY_R / len; }
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  world.setJoystick(dx / JOY_R, -dy / JOY_R);
}
joy.addEventListener('pointerdown', (e) => {
  if (joyId !== null) return;
  joyId = e.pointerId;
  try { joy.setPointerCapture(e.pointerId); } catch { /* event sintetis / pointer sudah lepas */ }
  joy.classList.add('is-active');
  moveJoystick(e);
});
joy.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) moveJoystick(e); });
joy.addEventListener('pointerup', (e) => { if (e.pointerId === joyId) resetJoystick(); });
joy.addEventListener('pointercancel', (e) => { if (e.pointerId === joyId) resetJoystick(); });
if (isTouchUI) joy.classList.remove('hidden');

// ---------- Mode sinematik ----------
// 'training': kamera rendah berputar pelan di pull-up bar, HUD disembunyikan, info Power di pita bawah.
// 'biome': kamera menyusuri zona (dari Index → View Biome), keluar dengan Esc / tombol Exit.
let cineMode = null;
function showCinematic(mode, zone) {
  cineMode = mode;
  document.querySelector('.zt-root').classList.add('is-cinematic');
  devToolsHandle?.toggle(false);
  document.querySelector('#cine').classList.remove('hidden');
  if (camLock) world.setCameraLock(false);
  document.querySelector('.zt-root').classList.toggle('is-cine-throw', mode === 'throw');
  if (isTouchUI && mode === 'throw') document.querySelector('.zt-root').classList.add('is-in-area', 'area-throw'); // tata letak lempar HP
  if (mode === 'throw') {
    document.querySelector('#cine-kicker').textContent = 'THROWING ZONE';
    document.querySelector('#cine-title').textContent = 'Throw!';
    document.querySelector('#cine-info').innerHTML = isTouchUI ? '' : 'Stop the needle in the <b>green</b> for the longest throw';
    document.querySelector('#cine-exit').firstChild.textContent = 'Leave ';
    document.querySelector('#cine-exit-key').textContent = 'Esc';
    renderPowerSlider(true);
  } else if (mode === 'training') {
    document.querySelector('#cine-kicker').textContent = 'TRAINING';
    document.querySelector('#cine-title').textContent = 'Pull-Up';
    document.querySelector('#cine-exit').firstChild.textContent = 'Stop ';
    document.querySelector('#cine-exit-key').textContent = 'E';
    document.querySelector('#cine-info').innerHTML =
      `<span id="cine-info-text"></span><i class="zt-paybar zt-paybar--cine"><b id="cine-paybar"></b></i>`;
    updateCineInfo(true);
  } else {
    document.querySelector('#cine-kicker').textContent = `BIOME PREVIEW · ${zoneRange(zone)}`;
    document.querySelector('#cine-title').textContent = zone.name;
    document.querySelector('#cine-info').textContent = zone.gimmick;
    document.querySelector('#cine-exit').firstChild.textContent = 'Exit ';
    document.querySelector('#cine-exit-key').textContent = 'Esc';
  }
}
function hideCinematic() {
  cineMode = null;
  document.querySelector('.zt-root').classList.remove('is-cinematic', 'is-cine-throw', 'is-throwing');
  if (isTouchUI && !activeArea) document.querySelector('.zt-root').classList.remove('is-in-area', 'area-throw');
  document.querySelector('#cine').classList.add('hidden');
  if (camLock) world.setCameraLock(!anyModalOpen());
}
function updateCineInfo(instant = false) {
  if (cineMode !== 'training') return;
  const left = Math.max(0, Math.ceil(60 - state.powerTick));
  const txt = document.querySelector('#cine-info-text');
  if (txt) {
    txt.innerHTML =
      `POWER <b>${formatNum(state.power)}</b> · <span class="zt-cine__gain">+${perMin(state.getPullUpRate())}/min</span> · <b>+${formatNum(state.powerPending)}</b> in ${left}s`;
  }
  const bar = document.querySelector('#cine-paybar');
  if (bar) {
    if (instant || state.powerTick === 0) {
      bar.style.transition = 'none';
      bar.style.width = `${(state.powerTick / 60) * 100}%`;
      void bar.offsetWidth;
      bar.style.transition = '';
    } else {
      bar.style.width = `${(state.powerTick / 60) * 100}%`;
    }
  }
}
function startBiomeView(zone) {
  if (world.isThrowing) return;
  if (state.isTraining) togglePullUp();
  MODALS.forEach(id => closeModal(id, true));
  world.startBiomeView(zone);
  showCinematic('biome', zone); // cineMode dulu, baru syncModalState: supaya camera lock tidak mengunci kursor lagi
  syncModalState();
}
// ---------- Mode lempar: masuk Zona Throwing → snap ke tengah → cinematic (PC & HP sama) ----------
function enterThrowMode() {
  if (cineMode || world.isThrowing || state.isTraining) return;
  MODALS.forEach(id => closeModal(id, true));
  syncModalState();
  world.teleport(0, LAYOUT.throwZone.spotZ, 0);     // titik lempar di tengah zona, menghadap lintasan
  world.setAreaLock(true, world.areaShot('throw'));  // tidak bisa berjalan; kamera tetap di belakang pemain
  if (isTouchUI) resetJoystick();
  showCinematic('throw');
  sfx.playPop();
}
function exitThrowMode() {
  if (world.isThrowing) return;                      // tunggu lemparan selesai
  hideCinematic();
  world.setAreaLock(false);
  world.teleport(0, -9, Math.PI);                    // kembali ke courtyard, di belakang Zona Throwing
  world.currentStation = null;                       // jangan langsung masuk lagi sebelum deteksi stasiun berikutnya
}

function exitCinematic() {
  if (cineMode === 'throw') { exitThrowMode(); return; }
  if (cineMode === 'training') togglePullUp();
  else if (cineMode === 'biome') { world.stopBiomeView(); hideCinematic(); }
  else if (cineMode === 'battle') { if (bt?.over) closeBattle(); else forfeitBattle(); } // Esc = menyerah (dengan konfirmasi)
}
document.querySelector('#cine-exit').onclick = () => { sfx.playPop(); exitCinematic(); };

// ---------- Onboarding (kunjungan pertama, wajib selesai / unskippable) ----------
// 1 jalan ke pad pink → 2 hentikan jarum di hijau & lempar → 3 tunggu tangkapan → 4 penjelasan kandang & Food Bag.
// Selesai disimpan di localStorage, jadi hanya muncul sekali per perangkat.
const onboarding = (() => {
  const KEY = 'zootoss-onboarded-v1';
  const touch = isTouchUI;
  let done = false;
  try { done = localStorage.getItem(KEY) === '1'; } catch { /* storage diblokir: tampilkan saja */ }
  // Pemain yang sudah pernah menangkap hewan (mis. save dari cloud di perangkat baru), atau Dev/Demo Mode, tidak perlu tutorial lagi
  if (!done && (state.totalCatches > 0 || IS_DEMO_MODE || IS_DEV_MODE)) {
    done = true;
    try { localStorage.setItem(KEY, '1'); } catch { /* abaikan */ }
  }
  const STEPS = [
    { title: 'Welcome to Zoo Toss!', text: touch
        ? 'Use the <b>joystick</b> to walk to the <b>pink Throwing Zone</b>. Swipe the screen to look around.'
        : 'Walk to the <b>pink Throwing Zone</b> with <b>WASD</b>. Drag the mouse to look around.' },
    { title: 'Time your throw', text: touch
        ? 'Tap <b>Throw</b> when the needle is in the <b>green</b>: that is where your food\'s animals live.'
        : 'Press <b>Space</b> when the needle is in the <b>green</b>: that is where your food\'s animals live.' },
    { title: 'Watch it fly!', text: 'The farther it lands, the wilder the zone and the rarer the animals.' },
    { title: 'Nice catch!', text: 'Animals go to your <b>Pen</b> and pay out cash every minute. Each zone has its <b>own food</b>: land it in that zone, or nobody eats it. <b>Enhanced</b> food brings the rare ones.', next: true },
  ];
  let step = -1;
  const el = document.querySelector('#onboarding');

  function show(i) {
    step = i;
    const st = STEPS[i];
    document.querySelector('#onboard-title').textContent = st.title;
    document.querySelector('#onboard-text').innerHTML = st.text;
    document.querySelector('#onboard-next').classList.toggle('hidden', !st.next);
    document.querySelector('#onboard-dots').innerHTML = STEPS.map((_, j) => `<i class="${j <= i ? 'is-on' : ''}"></i>`).join('');
    el.classList.remove('hidden');
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    world.setPadMarker(i === 0);
  }
  function finish() {
    done = true;
    try { localStorage.setItem(KEY, '1'); } catch { /* abaikan */ }
    el.classList.add('hidden');
    world.setPadMarker(false);
  }
  document.querySelector('#onboard-next').onclick = () => { sfx.playPop(); finish(); };

  if (!done) show(0);
  return {
    tick(onPad) {
      if (done) return;
      if (step === 0 && onPad) show(1);
      else if (step === 1 && !onPad) show(0); // keluar dari pad sebelum melempar → kembali ke langkah 1
    },
    onThrow() { if (!done && step <= 1) show(2); },
    onMiss() { if (!done && step === 2) show(1); },
    onCatch() {
      if (done || step !== 2) return;
      if (!touch) { show(3); return; }
      // HP: kartu "CAUGHT!" (3 dtk) dan kartu onboarding sama-sama di tengah layar → tampilkan setelah kartu itu hilang
      step = 3;
      el.classList.add('hidden');
      setTimeout(() => { if (!done) show(3); }, 3100);
    },
    /** Save dengan progres dimuat (cloud): tutorial tidak perlu lagi. */
    skipIfPlayed() { if (!done && state.totalCatches > 0) finish(); },
  };
})();

var throwPanelBackAt = 0; // panel lempar muncul lagi setelah waktu ini (ms)

// Tick loop for distance, wind, zone info & stamina
let staminaFullSince = 0;
let chipZoneId = null;
function setZoneChip(z) {
  if (z.id === chipZoneId) return;
  chipZoneId = z.id;
  document.querySelector("#hud-zone-name").textContent = `${z.name.toUpperCase()} · ${zoneRange(z)}`;
  document.querySelector('#hud-zone-gimmick').textContent = z.gimmick;
  document.querySelector('#hud-zone-swatch').style.background = hex(z.stripes[0]);
}
setInterval(() => {
  if (world.isThrowing) {
    document.querySelector('#flight-distance').textContent = Math.floor(world.currentDistance).toLocaleString('en-US');
    const fz = zoneOfDistance(world.currentDistance);
    document.querySelector("#flight-zone-name").textContent = fz.name.toUpperCase();
    document.querySelector('#flight-zone-swatch').style.background = hex(fz.stripes[0]);
    setZoneChip(world.targetZone);
  } else {
    // Zona tempat avatar berdiri (pad di z=10). Dulu chip tetap menampilkan zona lemparan terakhir.
    setZoneChip(zoneOfDistance(Math.max(0, Math.floor(world.avatar.position.z - 10))));
  }

  // HP: berdiri di area → otomatis masuk & terkunci di area itu
  if (!cineMode && !world.isThrowing && !anyModalOpen() && world.currentStation?.id === 'throw') {
    enterThrowMode();
  } else if (isTouchUI && !activeArea && !cineMode && !world.isThrowing && !anyModalOpen() && world.currentStation) {
    enterArea(world.currentStation.id);
  }
  // selama makanan terbang: pita sinematik disembunyikan supaya HUD jarak terlihat
  const throwing = cineMode === 'throw' && world.isThrowing;
  document.querySelector('.zt-root').classList.toggle('is-throwing', throwing);
  document.body.classList.toggle('is-throwing', throwing);

  // Panel lempar (meter, Throw, Food Bag, slider) hanya muncul di mode lempar dan disembunyikan selama lemparan
  // supaya animasinya tidak tertutup; muncul lagi ±0,7 dtk setelah selesai, saat kamera kembali ke posisi lempar.
  if (world.isThrowing) throwPanelBackAt = performance.now() + 700;
  const onPad = cineMode === 'throw' && !world.isThrowing && performance.now() >= throwPanelBackAt;
  document.querySelector('.zt-root').classList.toggle('is-throw-busy', cineMode === 'throw' && !onPad);
  throwPanel.classList.toggle('hidden', !onPad);
  onboarding.tick(onPad);

  // H5 stamina: tampil saat berkurang, hilang perlahan 2 dtk setelah penuh
  const st = document.querySelector('#hud-stamina');
  const pct = world.stamina / world.maxStamina;
  st.firstElementChild.style.width = `${pct * 100}%`;
  st.classList.toggle('is-low', pct < 0.3);
  if (pct < 1) { staminaFullSince = 0; st.classList.remove('is-faded'); }
  else {
    if (!staminaFullSince) staminaFullSince = performance.now();
    if (performance.now() - staminaFullSince > 2000) st.classList.add('is-faded');
  }
}, 50);

// Buttons & Actions
document.querySelector('#meter-container').onclick = () => triggerThrow();
document.querySelector('#btn-throw').onclick = () => triggerThrow();


// Modal helpers — hanya satu panel terbuka; tutup dengan X, klik latar, atau Esc
const MODALS = ['shop', 'plot', 'quests', 'index', 'rank', 'food', 'menu', 'changelog', 'storage', 'battle'];
const isShown = (sel) => { const el = document.querySelector(sel); return Boolean(el) && !el.classList.contains('hidden'); };
// Overlay Mystery Egg, panduan MetaMask HP & "terbuka di tab lain" juga modal: input, shortcut & camera lock berhenti
const overlayOpen = () => isShown('#gacha-overlay') || isShown('#modal-metamask-mobile') || isShown('#modal-tab-blocked') || isShown('#modal-net')
  || isShown('#modal-card') || isShown('#modal-frame');
const anyModalOpen = () => MODALS.some(id => isShown(`#modal-${id}`))
  || isShown('#modal-confirm') || overlayOpen();

// Battle yang sedang tampil: { live, busy, auto, over }. Dideklarasikan di sini, bukan di bagian battle di bawah,
// karena syncModalState() membacanya dan sudah dipanggil saat modul baru mulai jalan (connectToServer → showNetModal).
// Di bawah baris `if (ONLINE) connectToServer()` deklarasi `let` belum aktif: di dev server (modul tanpa bundel) itu
// melempar ReferenceError dan game online tidak pernah tersambung. Build produksi tidak kena (bundler mengubahnya).
let bt = null;
function syncModalState() {
  const open = anyModalOpen();
  const ov = overlayOpen() || isShown('#modal-confirm');
  world.setInputBlocked(open);
  document.body.classList.toggle('has-modal', open);
  document.body.classList.toggle('has-overlay', ov);
  document.body.classList.toggle('is-battle', Boolean(bt));
  if (open || bt) devToolsHandle?.toggle(false);
  // Camera lock: lepas kursor selama menu / mode sinematik, kunci lagi setelah ditutup
  if (camLock) world.setCameraLock(!open && !cineMode);
  syncCamLockUI();
}

function openModal(id) {
  devToolsHandle?.toggle(false);
  sfx.playPop();
  MODALS.forEach(other => other !== id && closeModal(other, true));
  if (id === 'food') renderFoodBagModal();
  if (id === 'plot') renderPlotAnimals(); // selalu segar saat dibuka (slot kosong & isi Inventory bisa berubah)
  if (id === 'shop') renderShopSkins();
  const m = document.querySelector(`#modal-${id}`);
  if (m) m.classList.remove('hidden');
  syncModalState();
}

function closeModal(id, silent = false) {
  if (id === 'shop') endSkinPreview();
  const m = document.querySelector(`#modal-${id}`);
  if (m) m.classList.add('hidden');

  if (!silent) syncModalState();
}
const toggleModal = (id, onOpen) => {
  if (!document.querySelector(`#modal-${id}`).classList.contains('hidden')) { closeModal(id); return; }
  onOpen?.();
  openModal(id);
};

MODALS.forEach(id => {
  const btnClose = document.querySelector(`#btn-close-${id}`);
  if (btnClose) btnClose.onclick = () => closeModal(id);
  // klik di latar gelap juga menutup
  document.querySelector(`#modal-${id}`).addEventListener('click', (e) => { if (e.target.id === `modal-${id}`) closeModal(id); });
});

// ---------- Camera lock (L) ----------
let camLock = false;
function syncCamLockUI() {
  const locked = camLock && !anyModalOpen() && !cineMode;
  document.querySelector('.zt-root').classList.toggle('is-camlock', camLock);
  document.querySelector('#btn-toggle-camlock').classList.toggle('is-on', camLock);
  document.querySelector('#camlock-crosshair').classList.toggle('hidden', !locked || world.isThrowing);
  document.querySelector('#camlock-hint').classList.toggle('hidden', !locked || world.isThrowing);
}
function setCamLock(on) {
  camLock = on;
  world.setCameraLock(on && !anyModalOpen() && !cineMode);
  syncCamLockUI();
}
document.querySelector('#btn-toggle-camlock').onclick = () => { sfx.playPop(); setCamLock(!camLock); };
// Esc dari browser melepas pointer lock -> anggap camera lock dimatikan (kecuali sengaja dilepas karena menu atau
// mode sinematik; dulu latihan pull-up mematikan camera lock untuk seterusnya)
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && camLock && !anyModalOpen() && !cineMode) setCamLock(false);
});

// ---------- Hotkey ----------
// Space Throw · F Food Bag · Q Quests · I Index · R Rank · M Sound · L Camera lock · Esc tutup menu
// Di stasiun: E latihan · T toko · P kandang. WASD/panah/Shift diurus robloxSeamlessWorld.js.
// Battle (V) hanya bisa dibuka di arena battle (stasiun), tidak lagi dari tombol Menu (sejak 0.26.0)
const STATION_KEYS = {
  KeyE: ['gym', () => togglePullUp()], KeyT: ['shop', () => toggleModal('shop')], KeyP: ['plot', () => toggleModal('plot')],
  KeyV: ['battle', () => toggleModal('battle', () => openBattle())],
};
const MENU_KEYS = {
  KeyF: () => toggleModal('food'),
  KeyQ: () => toggleModal('quests', renderQuestsModal),
  KeyI: () => toggleModal('index', () => { indexHasNew = false; updateDots(); renderIndexModal(); }),
  KeyR: () => toggleModal('rank', () => openRecords()),

  KeyC: () => toggleModal('changelog', renderChangelogModal),
  Tab: () => toggleModal('menu', renderMobileMenu),
  KeyB: () => toggleModal('storage', () => { storagePickMode = false; renderStorageModal(); }),
  KeyM: () => toggleSound(),
  KeyL: () => { sfx.playPop(); setCamLock(!camLock); },
};
window.addEventListener('keydown', (e) => {
  // Mengetik di kolom input (mis. nama leaderboard) tidak memicu shortcut; Esc tetap menutup menu
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '')) {
    if (e.key !== 'Escape') return;
    e.target.blur();
  }
  if (isShown('#modal-tab-blocked') || isShown('#modal-net')) return; // tab dijeda / menunggu server
  if (e.key === 'Escape') {
    if (confirmResolve) { if (confirmEscapable) confirmResolve(false); return; }
    if (isShown('#gacha-overlay')) { if (!isGachaSpinning) document.querySelector('#btn-gacha-close').click(); return; }
    if (isShown('#modal-metamask-mobile')) { document.querySelector('#btn-close-mobile-mm').click(); return; }
    if (isShown('#modal-frame')) { closeFrameDialog(); return; }
    if (isShown('#modal-card')) { closeCardView(); return; }
    if (cineMode && !anyModalOpen()) { exitCinematic(); return; }
    MODALS.forEach(id => closeModal(id, true));
    syncModalState();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'Space') {
    // Jangan biarkan Space "mengklik" ulang tombol yang terakhir difokus
    e.preventDefault();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    // Tidak melempar selama menu/overlay atau mode sinematik lain (dulu Space di View Biome melempar diam-diam);
    // mode lempar (Zona Throwing) juga mode sinematik, di situ Space = lempar / percepat lemparan
    if (!e.repeat && !anyModalOpen() && (!cineMode || cineMode === 'throw')) triggerThrow();
    return;
  }
  // Tab tidak boleh memindahkan fokus ke tombol di belakang dialog / overlay / mode sinematik (Enter akan menekannya)
  if (e.code === 'Tab' && (confirmResolve || overlayOpen() || cineMode)) { e.preventDefault(); return; }
  if (e.repeat || confirmResolve || overlayOpen()) return;
  if (cineMode === 'biome') return;                          // selama View Biome hanya Esc
  if (cineMode === 'battle') {                               // selama battle: 1–4 = jurus, Enter = lanjut setelah selesai
    const i = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
    if (i >= 0) battleHotkey(i);
    else if (e.code === 'Enter' && bt?.over) closeBattle();
    else if (e.code === 'KeyC' && bt?.room) { e.preventDefault(); toggleRoomChat(); } // battle teman: C = chat
    return;
  }
  if (cineMode === 'training' && e.code !== 'KeyE') return;  // selama latihan hanya E (berhenti) / Esc
  if (MENU_KEYS[e.code]) { if (e.code === 'Tab') e.preventDefault(); MENU_KEYS[e.code](); return; }
  const st = STATION_KEYS[e.code];
  if (st && world.currentStation?.id === st[0]) st[1]();
});

document.querySelector('#btn-open-quests').onclick = () => { renderQuestsModal(); openModal('quests'); };
document.querySelector('#btn-open-index').onclick = () => { indexHasNew = false; updateDots(); renderIndexModal(); openModal('index'); };
document.querySelector('#btn-open-rank').onclick = () => { openRecords(); openModal('rank'); };

document.querySelector('#btn-open-changelog').onclick = () => { renderChangelogModal(); openModal('changelog'); };

// ---------- Ganti mode (Dev = cheat QA, Demo = pitching 5 babak, Hard = live) ----------
// Tiap mode punya save sendiri (gameState.js), jadi berpindah mode = muat ulang dengan save mode itu.
async function switchMode(mode) {
  if (mode === MODE) return;
  const label = PRESETS[mode]?.label || mode;
  const desc = mode === 'dev' || mode === 'easy'
    ? 'Fast progress with <b>Dev Cheat Panel (F9)</b> for QA & review.'
    : mode === 'demo'
      ? 'Guided 5-act <b>Presentation & Pitching Mode</b> (Throw, Train, Collect, Battle, NFT).'
      : 'Real live pace with <b>server-authoritative</b> progression.';
  const ok = await confirmDialog({
    title: `Switch to ${label} Mode?`,
    html: `${desc}<br>Each mode keeps its own save. The game will reload.`,
    okLabel: 'Switch',
    okClass: 'zt-btn--primary',
  });
  if (!ok) return;
  const url = new URL(location.href);
  url.searchParams.set('mode', mode);
  location.href = url.toString();
}
const modeBtn = document.querySelector('#btn-mode'); // tidak ada di build rilis (SHOW_MODE_SWITCH)
if (modeBtn) modeBtn.onclick = () => {
  sfx.playPop();
  const next = IS_DEV_MODE ? 'demo' : IS_DEMO_MODE ? 'hard' : 'dev';
  switchMode(next);
};
document.querySelectorAll('[data-mode]').forEach(b => { b.onclick = () => { sfx.playPop(); switchMode(b.dataset.mode); }; });

// ---------- Menu HP ----------
function renderMobileMenu() {
  const z = zoneOfDistance(0);
  document.querySelector('#mmenu-zone').textContent = document.querySelector('#hud-zone-name').textContent || z.name;
  document.querySelector('#mmenu-zone-swatch').style.background = document.querySelector('#hud-zone-swatch').style.background;
  const mult = state.getRebirthMultiplier();
  document.querySelector('#mmenu-rb-count').textContent = `${state.rebirthCount}x`;
  document.querySelector('#mmenu-rb-desc').textContent = `Income & Power ×${+mult.toFixed(2)} · keeps animals, food & Index`;
  document.querySelector('#mmenu-rb-next').textContent = `Next: ×${+(mult + D.rebirthBonus).toFixed(2)} for $${formatNum(state.rebirthCost)}`;
  const rb = document.querySelector('#mmenu-rebirth');
  rb.classList.toggle('is-short', !state.canRebirth());
  document.querySelector('#mmenu-bgm').innerHTML = `Music: ${sfx.bgmEnabled ? 'On' : 'Off'}`;
  document.querySelector('#mmenu-sfx').innerHTML = `SFX: ${sfx.sfxEnabled ? 'On' : 'Off'}`;
  document.querySelector('#mmenu-camlock').innerHTML = `Camera lock: ${camLock ? 'On' : 'Off'}${hk('L')}`;
  document.querySelector('#mmenu-wallet').textContent = document.querySelector('#wallet-btn-text').textContent;
  renderAccount();
  // Dua tombol Changelog (PC & HP); dulu hanya tombol PC yang diberi titik, jadi di HP titiknya tak terlihat
  document.querySelectorAll('[data-mm="changelog"]').forEach(b => b.classList.toggle('zt-dot', changelogUnseen()));
  document.querySelectorAll('[data-mm="quests"], [data-mm="index"]').forEach(b =>
    b.classList.toggle('zt-dot', document.querySelector(`#btn-open-${b.dataset.mm}`).classList.contains('zt-dot')));
}
document.querySelector('#btn-mobile-menu').onclick = () => { renderMobileMenu(); openModal('menu'); };
document.querySelector('#mmenu-rebirth').onclick = () => document.querySelector('#btn-shop-rebirth').click();
document.querySelectorAll('[data-mm]').forEach(b => {
  b.onclick = () => {
    const id = b.dataset.mm;
    if (id === 'bgm') { sfx.setBgm(!sfx.bgmEnabled); document.querySelector('#sound-icon').innerHTML = sfx.enabled ? SPEAKER_ON : SPEAKER_OFF; renderMobileMenu(); return; }
    if (id === 'sfx') { sfx.setSfx(!sfx.sfxEnabled); if (sfx.sfxEnabled) sfx.playPop(); document.querySelector('#sound-icon').innerHTML = sfx.enabled ? SPEAKER_ON : SPEAKER_OFF; renderMobileMenu(); return; }
    if (id === 'camlock') { closeModal('menu'); sfx.playPop(); setCamLock(!camLock); return; }
    if (id === 'wallet') { closeModal('menu'); document.querySelector('#btn-connect-wallet').click(); return; }
    if (id === 'dev-cheats') { closeModal('menu'); document.querySelector('#btn-dev-cheats')?.click(); return; }
    document.querySelector(`#btn-open-${id}`).click(); // membuka modal tujuan (menu tertutup otomatis)
  };
});

function toggleSound() {
  sfx.setEnabled(!sfx.enabled);
  document.querySelector('#sound-icon').innerHTML = sfx.enabled ? SPEAKER_ON : SPEAKER_OFF;
  if (!document.querySelector('#modal-menu').classList.contains('hidden')) renderMobileMenu();
}
document.querySelector('#sound-icon').innerHTML = sfx.enabled ? SPEAKER_ON : SPEAKER_OFF;
sfx.bindAutoStart();
document.querySelector('#btn-toggle-sound').onclick = () => toggleSound();
document.querySelector('#btn-food-bag').onclick = () => openModal('food');

// ---------- Web3 (Base Sepolia testnet, USDC) — logika transaksi di web3Manager.js ----------
// Item USDC dikreditkan dari data kontrak (getPlayerInventory), bukan langsung setelah transaksi, jadi pembelian
// kembali saat wallet disambung lagi: tab tertutup sebelum konfirmasi, perangkat baru, data browser dihapus.
const EXPLORER = BASE_SEPOLIA_CONFIG.blockExplorerUrls[0];
window.addEventListener('web3:notice', (e) => showNotice(e.detail)); // dulu alert() browser

document.querySelector('#btn-connect-wallet').onclick = async () => {
  sfx.playPop();
  // Sudah tersambung: tombol menampilkan alamat → tawarkan Disconnect (lalu bisa sambung lagi / ganti akun)
  if (web3Manager.account) {
    const acc = web3Manager.account;
    const cloudWallet = cloud.user?.wallet && cloud.user.wallet.toLowerCase() === acc.toLowerCase();
    const ok = await confirmDialog({
      title: 'Wallet connected',
      html: `<b>${acc.slice(0, 6)}…${acc.slice(-4)}</b> is connected for the USDC shop.<br><br>
        Disconnect it to connect again or pick another account.${cloudWallet
          ? '<br><br>Your cloud save stays signed in with this wallet (Menu → Account → Sign out).' : ''}`,
      okLabel: 'Disconnect', cancelLabel: 'Close',
    });
    if (!ok) return;
    await web3Manager.disconnectWallet();
    showNotice('WALLET DISCONNECTED');
    return;
  }
  const acc = await web3Manager.connectWallet();
  if (acc) onWalletConnected(acc);
};

async function onWalletConnected(acc) {
  updateWalletUI(acc);
  refreshWeb3Prices();
  await syncWeb3Purchases();
}

function updateWalletUI(acc) {
  const btn = document.querySelector('#wallet-btn-text');
  const shopStatus = document.querySelector('#shop-wallet-status');
  document.querySelector('#btn-connect-wallet').title = acc ? 'Wallet connected · click to disconnect' : 'Connect a wallet for the USDC shop';
  if (acc) {
    const shortAcc = `${acc.slice(0, 6)}…${acc.slice(-4)}`;
    btn.textContent = shortAcc;
    shopStatus.textContent = `Wallet ${shortAcc}`;
    web3Manager.getUsdcBalance().then(bal => { shopStatus.textContent = `Wallet ${shortAcc} · ${bal} USDC`; });
  } else {
    btn.textContent = 'Connect Wallet';
    shopStatus.textContent = 'Wallet not connected';
  }
}

/** Label harga tombol USDC dari kontrak (bisa diubah owner lewat setItemPrice). */
async function refreshWeb3Prices() {
  for (const [id, sel] of [[1, '#btn-buy-web3-power'], [2, '#btn-buy-web3-bait']]) {
    try {
      const it = await web3Manager.getItem(id);
      const btn = document.querySelector(sel);
      btn.dataset.label = it.active ? `${it.price} USDC` : 'Sold out';
      if (!btn.disabled) btn.textContent = btn.dataset.label;
    } catch (err) {
      console.warn('[web3] could not read item price', id, err);
    }
  }
}

const skinName = (id) => SKINS.find((s) => s.id === id)?.name || id;
const web3CreditText = (r) => [
  r.buys ? `+${formatNum(r.powerGained)} POWER` : '',
  r.baits ? `+${r.baits} LEGENDARY BAIT` : '',
  ...(r.skins || []).map((id) => `SKIN ${skinName(id).toUpperCase()}`),
].filter(Boolean).join(' · ');
/** Ada yang baru dikreditkan dari chain (item, bait, atau skin)? */
const web3Credited = (r) => Boolean(r && (r.buys || r.baits || r.skins?.length));

const shortAddr = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/**
 * Mode online: item USDC dikreditkan ke akun yang login dengan wallet (Sign in with Wallet), dari data kontrak
 * untuk ALAMAT WALLET AKUN ITU yang dibaca server. null = bisa; 'signin' / 'mismatch' = belum bisa.
 */
function web3CreditBlocker() {
  if (!ONLINE) return null;
  if (!cloud.user?.wallet) return 'signin';
  if (web3Manager.account && cloud.user.wallet.toLowerCase() !== web3Manager.account.toLowerCase()) return 'mismatch';
  return null;
}

/** Kreditkan pembelian on-chain yang belum ada di save ini (server: web3Sync; lokal: gameState.applyWeb3Inventory). */
async function syncWeb3Purchases({ notify = true } = {}) {
  if (!web3Manager.account) return null;
  if (ONLINE) {
    if (!serverReady) return null;
    const block = web3CreditBlocker();
    if (block) {
      if (notify) showNotice(block === 'signin' ? 'SIGN IN WITH YOUR WALLET (MENU → ACCOUNT) TO GET YOUR USDC ITEMS'
        : `USDC ITEMS GO TO YOUR SIGNED-IN WALLET ${shortAddr(cloud.user.wallet)}`);
      return null;
    }
    try {
      const r = await client.act('web3Sync');
      afterAction(r);
      if (web3Credited(r) && notify) showNotice(`RESTORED FROM CHAIN: ${web3CreditText(r)}`);
      return r;
    } catch (err) {
      if (err?.code === 'too_fast') return { buys: 0, powerGained: 0, baits: 0 };
      if (notify) showActionError(err);
      return null;
    }
  }
  try {
    // Toko sekarang + toko live sebelumnya (setelah kontrak baru di-deploy, pembelian lama tetap terbaca)
    const res = { buys: 0, powerGained: 0, baits: 0, skins: [] };
    for (const shop of web3Manager.shopAddresses()) {
      const inv = await web3Manager.getInventory(shop);
      if (!inv) continue;
      const r = state.applyWeb3Inventory(web3Manager.inventoryKey(shop), inv.powerUnits, inv.baitUnits, inv.powerPerBuy);
      res.buys += r.buys; res.powerGained += r.powerGained; res.baits += r.baits;
      SKINS.forEach((k) => { if (k.usdcItemId && inv.skinUnits?.[k.usdcItemId] > 0 && state.unlockSkin(k.id)) res.skins.push(k.id); });
    }
    if (web3Credited(res)) {
      state.save();
      updateUI();
      if (notify) showNotice(`RESTORED FROM CHAIN: ${web3CreditText(res)}`);
    }
    return res;
  } catch (err) {
    console.warn('[web3] could not read purchases from the contract', err);
    return null;
  }
}

function showLastTx(hash) {
  const el = document.querySelector('#shop-last-tx');
  el.innerHTML = `Last purchase: <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener noreferrer">${hash.slice(0, 10)}… on Basescan</a>`;
  el.classList.remove('hidden');
}

window.addEventListener('web3:accountChanged', (e) => onWalletConnected(e.detail));
window.addEventListener('web3:disconnected', () => updateWalletUI(null));
// Wallet dipindah ke Base Sepolia (tanpa reload): saldo USDC & harga dibaca ulang dari jaringan yang benar
window.addEventListener('web3:chainChanged', () => {
  if (!web3Manager.account) return;
  updateWalletUI(web3Manager.account);
  refreshWeb3Prices();
});
// Wallet yang sudah pernah diizinkan: sambung ulang diam-diam saat game dibuka, lalu pulihkan pembelian
web3Manager.reconnectSilently().then(acc => { if (acc) onWalletConnected(acc); });

// Mobile MetaMask Guidance Handlers
window.addEventListener('web3:showMobileModal', (e) => {
  const url = e.detail?.url || window.location.href;
  const modalEl = document.querySelector('#modal-metamask-mobile');
  const inputEl = document.querySelector('#mobile-mm-url');
  if (inputEl) inputEl.value = url;
  if (modalEl) modalEl.classList.remove('hidden');
  syncModalState();
});

document.querySelector('#btn-close-mobile-mm').onclick = () => {
  document.querySelector('#modal-metamask-mobile').classList.add('hidden');
  syncModalState();
};

document.querySelector('#btn-copy-mm-url').onclick = () => {
  const inputEl = document.querySelector('#mobile-mm-url');
  if (inputEl) {
    inputEl.select();
    navigator.clipboard?.writeText(inputEl.value);
    showNotice('URL COPIED! PASTE IN METAMASK BROWSER');
    document.querySelector('#btn-copy-mm-url').textContent = 'Copied!';
    setTimeout(() => {
      document.querySelector('#btn-copy-mm-url').textContent = 'Copy URL';
    }, 2000);
  }
};

document.querySelector('#btn-launch-mm-app').onclick = () => {
  web3Manager.openMetaMaskDeepLink();
};

const WEB3_ERROR_TEXT = {
  rejected: 'TRANSACTION CANCELLED',
  balance: 'NOT ENOUGH TEST USDC · GET SOME FROM THE FAUCET IN THE SHOP',
  network: 'SWITCH YOUR WALLET TO BASE SEPOLIA',
  inactive: 'THIS ITEM IS NOT FOR SALE RIGHT NOW',
  unavailable: 'USDC SHOP IS NOT AVAILABLE RIGHT NOW',
  gas: 'NOT ENOUGH TEST ETH FOR GAS · GET SOME FROM THE FAUCET IN THE SHOP',
};
const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function buyWeb3Item(btnSel, itemId) {
  const btn = typeof btnSel === 'string' ? document.querySelector(btnSel) : btnSel;
  const label = btn.dataset.label || btn.textContent;
  // Mode online: item masuk ke akun yang login dengan wallet yang sama, jadi cek dulu sebelum membayar
  const block = web3Manager.account ? web3CreditBlocker() : null;
  if (block === 'signin') {
    const ok = await confirmDialog({
      title: 'Sign in with your wallet',
      html: 'USDC items are added to the account that is <b>signed in with the same wallet</b>, so they are safe on every device.<br><br>Sign in first, then buy.',
      okLabel: 'Sign in with Wallet', okClass: 'zt-btn--primary', cancelLabel: 'Not now',
    });
    if (ok) signInWallet();
    return;
  }
  if (block === 'mismatch') {
    showNotice(`SWITCH METAMASK TO ${shortAddr(cloud.user.wallet)} (YOUR SIGNED-IN WALLET)`);
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Processing…';
  try {
    const res = await web3Manager.buyShopItem(itemId);
    if (!res?.success) return; // wallet tidak tersambung (pesan sudah ditampilkan web3Manager)
    updateWalletUI(web3Manager.account);
    showLastTx(res.txHash);
    // Kredit dari kontrak; node bisa telat sebentar setelah konfirmasi, jadi coba beberapa kali
    let credit = null;
    for (let i = 0; i < 4; i++) {
      credit = await syncWeb3Purchases({ notify: false });
      if (web3Credited(credit)) break;
      await wait(ONLINE ? 4500 : 2000); // server membaca chain paling sering tiap 4 dtk per pemain
    }
    sfx.playLevelUp();
    showNotice(web3Credited(credit)
      ? `PURCHASE COMPLETE! ${web3CreditText(credit)}`
      : 'PURCHASE COMPLETE! ITEMS ARRIVE WHEN THE CHAIN UPDATES');
    // Skin baru dari USDC langsung dipakai (sama seperti skin cash)
    const newSkin = credit?.skins?.[0];
    if (newSkin) { previewSkin = null; await play('equipSkin', { id: newSkin }, { quiet: true }); syncSkin(); }
  } catch (err) {
    console.warn('[web3]', err);
    showNotice(WEB3_ERROR_TEXT[err.reason] || 'TRANSACTION FAILED');
  } finally {
    btn.disabled = false;
    btn.textContent = btn.dataset.label || label;
    if (web3Manager.account) refreshWeb3Prices();
  }
}
document.querySelector('#btn-buy-web3-power').onclick = () => buyWeb3Item('#btn-buy-web3-power', 1);
document.querySelector('#btn-buy-web3-bait').onclick = () => buyWeb3Item('#btn-buy-web3-bait', 2);

// ---------- Akun & koneksi server game (Supabase auth: cloudSave.js; server: api/game.js) ----------
// Mode online: progres hanya ada di server. Browser tidak mengunggah save; tiap aksi dikirim ke server dan
// jawabannya dipasang ke state. Login Google / wallet di Menu supaya progres bisa dibuka di perangkat lain.
let serverReady = false;   // sinkron pertama dengan server selesai (game bisa dimainkan)
let netStatus = ONLINE ? 'connecting' : 'online';
let netRetryTimer = null;
let netRetryDelay = 3000;

function showNetModal(kind) {
  const m = document.querySelector('#modal-net');
  if (!m) return;
  document.querySelector('#net-title').textContent = kind === 'connecting' ? 'Connecting…' : 'Connection Lost';
  document.querySelector('#net-text').textContent = kind === 'connecting'
    ? 'Loading your zoo from the game server.'
    : 'Reconnecting to the game server… Your progress is safe on the server.';
  document.querySelector('#btn-net-retry').classList.toggle('hidden', kind === 'connecting');
  m.classList.remove('hidden');
  syncModalState();
}
function hideNetModal() {
  const m = document.querySelector('#modal-net');
  if (!m || m.classList.contains('hidden')) return;
  m.classList.add('hidden');
  syncModalState();
}

/** Dipanggil gameClient: 'online' setelah jawaban server berhasil, 'offline' saat server tidak terjangkau. */
function setNetStatus(s) {
  if (!ONLINE || !tabActive) return;
  if (s === 'online') {
    cloud.markSynced();
    clearTimeout(netRetryTimer);
    netRetryDelay = 3000;
    if (netStatus !== 'online') { netStatus = 'online'; hideNetModal(); }
    if (!serverReady) { serverReady = true; setTimeout(onServerReady, 0); } // setelah state dari server terpasang
    return;
  }
  cloud.markOffline();
  if (netStatus === 'offline') return;
  netStatus = 'offline';
  showNetModal('offline');
  scheduleReconnect();
}

function scheduleReconnect(delay = netRetryDelay) {
  clearTimeout(netRetryTimer);
  netRetryTimer = setTimeout(async () => {
    if (!cloud.user) await cloud.start();
    if (!(await play('sync', {}, { quiet: true }))) {
      netRetryDelay = Math.min(30_000, netRetryDelay * 2);
      scheduleReconnect();
    }
  }, delay);
}
document.querySelector('#btn-net-retry').onclick = () => { sfx.playPop(); netRetryDelay = 3000; scheduleReconnect(0); };

/** Sekali setelah tersambung pertama kali. */
function onServerReady() {
  onboarding.skipIfPlayed();
  world.setSkin(state.equippedSkin);
  estimateKey = ''; // meter & petunjuk lemparan ikut Power dari server
  // Latihan tidak berlanjut saat game dibuka lagi (pita sinematik latihan belum tampil)
  if (state.isTraining) play('train', { on: false }, { quiet: true });
  // Nama leaderboard lama (localStorage, 0.19–0.20) dipindah ke server
  const oldNick = readNick();
  if (!state.nickname && NICK_RE.test(oldNick)) play('setName', { name: oldNick }, { quiet: true });
  if (web3Manager.account) syncWeb3Purchases();
  updateUI();
  remindLiveBattle();
  resumeRoom();
}
/** Battle yang belum selesai (reload / tab ditutup) dilanjutkan dari arena: ingatkan pemain sekali saat game dibuka. */
function remindLiveBattle() {
  if (state.battleLive && !state.battleLive.over) showNotice('YOUR BATTLE IS WAITING · GO TO THE BATTLE ARENA TO RESUME');
}

/** Sambung ke server: login guest (atau sesi tersimpan), pindahkan progres guest kalau baru login, lalu muat. */
async function connectToServer() {
  showNetModal('connecting');
  if (!cloud.user) await cloud.start();
  flushErrorReports(); // error sebelum login guest siap
  if (!tabActive) return;
  if (await handleGoogleRedirectError()) return; // pindah ke halaman Google
  const ticket = takeTransferTicket();
  if (ticket) await claimGuestProgress(ticket);
  if (!(await play('sync', {}, { quiet: true }))) setNetStatus('offline');
}

// Detak: server membayar gaji & Power latihan selama pemain online (paling banyak 120 dtk sekaligus)
setInterval(() => {
  if (!ONLINE || !serverReady || !tabActive || netStatus !== 'online' || client.busy) return;
  if (Date.now() - client.lastOkAt < HEARTBEAT_MS - 1000) return; // aksi lain baru saja menyelesaikannya
  play('tick', {}, { quiet: true });
}, 5000);
// Kembali ke tab: ambil progres terbaru (mis. dimainkan di perangkat lain)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && ONLINE && serverReady && tabActive) play('sync', {}, { quiet: true });
});
// Mode lokal: simpan hasil yang tertunda (lemparan yang sedang terbang) saat tab ditutup
window.addEventListener('pagehide', () => {
  if (ONLINE || !tabActive) return;
  client.flush();
  state.save();
});

// ---------- Pindah progres guest → akun wallet / Google (tiket bertanda tangan dari server) ----------
const TICKET_KEY = 'zootoss-transfer-ticket';
const stashTransferTicket = (t) => { try { if (t) sessionStorage.setItem(TICKET_KEY, t); } catch { /* storage diblokir */ } };
const takeTransferTicket = () => {
  try { const t = sessionStorage.getItem(TICKET_KEY); sessionStorage.removeItem(TICKET_KEY); return t; } catch { return null; }
};

/** Sebelum pindah akun: tiket (10 menit) yang membuktikan progres guest ini milik pemain yang sedang login. */
async function prepareGuestTransfer() {
  if (!ONLINE || !serverReady || !cloud.user?.anonymous) return null;
  try { return (await client.act('transferPrepare')).ticket || null; } catch { return null; }
}

const summaryLine = (s) => `${s.zone} · Power ${formatNum(s.power)} · $${formatNum(s.money)} · ${formatNum(s.catches)} catches${s.rebirths ? ` · ${s.rebirths} rebirths` : ''}`;

/** Setelah login ke akun lain: pindahkan progres guest (kalau akun itu sudah punya progres, pemain memilih). */
async function claimGuestProgress(ticket, choice) {
  let r;
  try {
    r = await client.act('transferClaim', choice ? { ticket, choice } : { ticket });
  } catch (err) {
    showActionError(err);
    return;
  }
  if (r.conflict) {
    const useAccount = await confirmDialog({
      title: 'Two saves found',
      html: `This account already has progress:<br><b>${esc(summaryLine(r.account))}</b><br><br>
        Your guest game on this device:<br><b>${esc(summaryLine(r.guest))}</b><br><br>
        Which one do you want to keep? The other one is lost.`,
      okLabel: 'Use account progress', okClass: 'zt-btn--primary',
      cancelLabel: 'Keep guest progress', cancelClass: 'zt-btn--accent',
      escapable: false,
    });
    await claimGuestProgress(ticket, useAccount ? 'account' : 'guest');
    return;
  }
  if (r.moved) showNotice('YOUR GUEST PROGRESS IS NOW ON THIS ACCOUNT');
  afterAction(r);
}
const agoText = (t) => {
  if (!t) return 'not yet';
  const s = Math.round((Date.now() - t) / 1000);
  return s < 10 ? 'just now' : s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`;
};

function renderAccount() {
  if (!ONLINE) return;
  const u = cloud.user;
  document.querySelector('#account-label').textContent = u ? u.label : 'Not signed in';
  document.querySelector('#account-desc').textContent = !u
    ? 'Sign in to keep your save in the cloud.'
    : u.anonymous
      ? 'You play as a guest in this browser. Sign in to play on other devices (wallet sign-in also receives USDC shop items).'
      : 'Your progress follows this account on every device.';
  const sync = document.querySelector('#account-sync');
  sync.textContent = {
    connecting: 'Connecting to the game server…',
    synced: `Progress saved on the server · ${agoText(cloud.lastSyncAt)}`,
    offline: 'Game server offline · reconnecting…',
    'signed-out': 'Not signed in · the game needs an account to save',
  }[cloud.status] || '';
  sync.dataset.status = cloud.status;
  const acts = [];
  if (!u || u.anonymous) {
    if (cloud.providers.google) acts.push(['google', 'Sign in with Google', 'zt-btn--plain']);
    if (cloud.providers.web3) acts.push(['wallet', 'Sign in with Wallet', 'zt-btn--primary']);
  } else {
    acts.push(['signout', 'Sign out', 'zt-btn--plain']);
  }
  if (cloud.status === 'offline') acts.push(['retry', 'Retry', 'zt-btn--plain']);
  document.querySelector('#account-actions').innerHTML = acts
    .map(([id, label, cls]) => `<button class="zt-btn zt-btn--sm ${cls}" data-account="${id}">${label}</button>`).join('');
}
cloud.onChange(() => { if (!document.querySelector('#modal-menu').classList.contains('hidden')) renderAccount(); });
// Ganti akun tanpa reload di luar alur login di bawah (mis. sesi diperbarui di tab lain): muat progres akun itu
let switchingAccount = false;
cloud.onAuthChange(() => { if (ONLINE && serverReady && tabActive && !switchingAccount) play('sync', {}, { quiet: true }); });

async function signInWallet() {
  if (!web3Manager.isMetaMaskAvailable()) {
    if (web3Manager.isMobileDevice()) window.dispatchEvent(new CustomEvent('web3:showMobileModal', { detail: { url: window.location.href } }));
    else showNotice('NO WALLET FOUND · INSTALL METAMASK TO SIGN IN');
    return;
  }
  const ticket = await prepareGuestTransfer(); // akun wallet = akun lain: progres guest dipindah dengan tiket
  switchingAccount = true;
  try {
    await cloud.signInWithWallet(web3Manager.pickEthereum());
    showNotice('SIGNED IN WITH YOUR WALLET');
    if (ticket) await claimGuestProgress(ticket);
    else await play('sync', {}, { quiet: true });
    // Toko USDC ikut tersambung ke wallet ini dan memulihkan pembelian
    web3Manager.reconnectSilently({ afterSignIn: true }).then(acc => { if (acc) onWalletConnected(acc); });
  } catch (err) {
    console.warn('[cloud] wallet sign-in failed', err);
    showNotice({ rejected: 'SIGN-IN CANCELLED', disabled: 'WALLET SIGN-IN IS NOT ENABLED YET', 'no-wallet': 'NO WALLET FOUND' }[err.reason] || 'WALLET SIGN-IN FAILED');
  } finally {
    switchingAccount = false;
    renderAccount();
  }
}

async function signOutCloud() {
  const ok = await confirmDialog({
    title: 'Sign out?',
    html: 'Your progress stays in your account. This device starts a new guest game.',
    okLabel: 'Sign out',
  });
  if (!ok) return;
  await cloud.signOut();
  // Mulai sebagai guest baru. Save lokal lama (sebelum 0.21.0) & catatan sinkron lama dibersihkan juga.
  // save() dimatikan supaya pagehide saat reload tidak menulis ulang save lama.
  state.save = () => {};
  Object.keys(PRESETS).forEach(m => {
    localStorage.removeItem(saveKeyOf(m));
    localStorage.removeItem(`zootoss-cloud-sync-${m}`);
  });
  window.location.reload();
}

document.querySelector('#account-actions').addEventListener('click', async (e) => {
  const id = e.target.closest('[data-account]')?.dataset.account;
  if (!id) return;
  sfx.playPop();
  if (id === 'retry') { netRetryDelay = 3000; scheduleReconnect(0); return; }
  if (id === 'signout') { signOutCloud(); return; }
  if (id === 'wallet') { signInWallet(); return; }
  if (id === 'google') {
    // Guest ditautkan ke Google (id & progres tetap). Kalau ternyata jadi akun lain, tiket ini memindahkan progresnya.
    stashTransferTicket(await prepareGuestTransfer());
    try {
      await cloud.signInWithGoogle();
    } catch (err) {
      console.warn('[cloud] google sign-in failed', err);
      showNotice('GOOGLE SIGN-IN IS NOT AVAILABLE RIGHT NOW');
    }
  }
});

/**
 * Kembali dari Google dengan error (cloud.redirectError). identity_already_exists = akun Google itu sudah punya
 * akun & save sendiri (mis. dari perangkat lain), jadi tidak bisa ditautkan ke guest ini: login ke akun itu.
 * Save guest perangkat ini diunggah dulu, lalu dicocokkan setelah kembali (dialog "Two saves found" bila perlu).
 */
async function handleGoogleRedirectError() {
  const err = cloud.redirectError;
  cloud.redirectError = null;
  if (!err) return false;
  console.warn('[cloud] google sign-in returned an error', err);
  if (err.code === 'identity_already_exists' && cloud.user?.anonymous && cloud.providers.google) {
    showNotice('THIS GOOGLE ACCOUNT ALREADY HAS A SAVE · SIGNING IN…');
    // Progres guest ikut dipindah setelah kembali (dialog "Two saves found" kalau dua-duanya punya progres)
    if (!(await play('sync', {}, { quiet: true }))) return false;
    stashTransferTicket(await prepareGuestTransfer());
    await new Promise(r => setTimeout(r, 1200)); // pesan sempat terbaca sebelum pindah ke Google
    try {
      await cloud.signInWithGoogle({ link: false });
      return true;
    } catch (e) {
      console.warn('[cloud] google sign-in failed', e);
      showNotice('GOOGLE SIGN-IN IS NOT AVAILABLE RIGHT NOW');
      return false;
    }
  }
  showNotice(err.error === 'access_denied' ? 'GOOGLE SIGN-IN CANCELLED' : 'GOOGLE SIGN-IN FAILED');
  return false;
}

// ---------- Satu tab aktif per mode (sejak 0.18.3) ----------
// Dua tab dengan save yang sama saling menimpa: tab lama di background terus menyimpan (gaji per menit) dan
// menimpa progres tab lain, juga ke cloud. Dengan Web Locks hanya tab pemegang kunci yang menyimpan; tab lain
// dijeda sampai pemain menekan "Play here" (kunci direbut, tab ini dimuat ulang dengan save terbaru).
// Tanpa navigator.locks (browser lama / http non-localhost) perilakunya seperti dulu.
let tabActive = true;
const TAB_LOCK = `zootoss-active-${MODE}`;
function pauseThisTab() {
  if (!tabActive) return;
  tabActive = false;
  client.pause();        // tab lain yang bermain sekarang (mode online: tidak ada aksi ke server dari tab ini)
  clearTimeout(netRetryTimer);
  hideNetModal();
  state.save = () => {}; // mode lokal: tab lain yang menyimpan sekarang
  document.querySelector('#modal-tab-blocked').classList.remove('hidden');
  syncModalState();
}
if (navigator.locks?.request) {
  navigator.locks.request(TAB_LOCK, { ifAvailable: true }, (lock) => {
    if (!lock) { pauseThisTab(); return undefined; }
    return new Promise(() => {}); // dipegang selama tab ini terbuka
  }).catch(() => pauseThisTab()); // kunci direbut tab lain ("Play here" di sana)
}
document.querySelector('#btn-tab-play-here').onclick = () => {
  navigator.locks.request(TAB_LOCK, { steal: true }, () => { location.reload(); return new Promise(() => {}); });
};

if (ONLINE) connectToServer();
else setTimeout(remindLiveBattle, 1500); // mode lokal: save sudah dimuat dari localStorage

// 1. TELUR AJAIB (MYSTERY EGG ROULETTE)
let isGachaSpinning = false;
let currentGachaOutcome = null;

function setupMysteryRoulette(targetZone, outcome) {
  const track = document.querySelector('#gacha-track');
  track.innerHTML = '';
  track.style.transition = 'none';
  track.style.transform = 'translateX(0px)';
  document.querySelector('#gacha-result').classList.add('hidden');
  document.querySelector('#btn-gacha-spin').classList.add('hidden');
  document.querySelector('#btn-gacha-close').classList.remove('hidden');

  // Kartu pengisi: hewan zona terjauh (hanya tampilan)
  const availableAnimals = targetZone.animals;

  // Pita roulette: 60 kartu berurutan; kartu ke-48 = hasil yang sudah diundi aturan game (server di mode online)
  const winnerIndex = 48;
  currentGachaOutcome = outcome;

  for (let i = 0; i < 60; i++) {
    const itemData = (i === winnerIndex)
      ? currentGachaOutcome
      : availableAnimals[Math.floor(Math.random() * availableAnimals.length)];

    const card = document.createElement('div');
    card.className = `zt-gacha-item zt-gacha-rarity--${String(itemData.rarity).replace(/[^A-Za-z]/g, '')}`;
    card.id = `gacha-item-${i}`;
    card.innerHTML = `
      <img src="${getAnimalThumb(itemData.id, itemData.color)}" class="zt-gacha-item__thumb" alt="${esc(itemData.name)}">
      <div class="zt-gacha-item__name">${esc(itemData.name)}</div>
      ${itemData.mutation && itemData.mutation !== 'Normal' ? `<span class="zt-mut" style="font-size:9px; padding:0 4px">${esc(itemData.mutation)}</span>` : `<span class="zt-tag" style="font-size:9px; padding:0 4px">${esc(itemData.rarity)}</span>`}
      <div class="zt-gacha-item__bar"></div>
    `;
    track.appendChild(card);
  }

  return { winnerIndex, outcome: currentGachaOutcome };
}

async function spinMysteryEgg() {
  if (isGachaSpinning) return;
  const eggCost = state.eggCost();

  if (state.money < eggCost) {
    showNotice(`NOT ENOUGH CASH FOR EGG ($${formatNum(eggCost)})`);
    return;
  }
  // Hasil diundi aturan game dan hewan langsung masuk ke save bersama potongan uangnya; putaran roulette hanya tampilan.
  isGachaSpinning = true;
  const r = await play('egg');
  if (!r) { isGachaSpinning = false; return; }
  const farZone = ZONES.find(z => z.id === r.zoneId) || state.getFarthestZone();
  const { winnerIndex, outcome } = setupMysteryRoulette(farZone, r.outcome);

  // Buka overlay roulette (dihitung sebagai modal: input game & camera lock ikut terkunci)
  closeModal('shop', true);
  const overlay = document.querySelector('#gacha-overlay');
  overlay.classList.remove('hidden');
  syncModalState();
  document.querySelector('#gacha-biome-title').textContent = `BIOME: ${farZone.name.toUpperCase()} · ${zoneRange(farZone)}`;

  sfx.playPop();

  // Putaran roulette yang melambat
  // Card width 124px + 12px gap = 136px per item
  const itemWidth = 136;
  const containerWidth = document.querySelector('.zt-gacha-roulette-container').offsetWidth || 600;
  // Center needle di 50% lebar kontainer
  const centerOffset = containerWidth / 2 - 62;
  // Jitter sedikit di dalam kartu agar berhentinya terasa fisik
  const jitter = Math.floor(Math.random() * 40 - 20);
  const targetX = -(winnerIndex * itemWidth - centerOffset + jitter);

  const track = document.querySelector('#gacha-track');
  // 5 detik spin dengan easing cubic bezier
  setTimeout(() => {
    track.style.transition = 'transform 4.8s cubic-bezier(0.12, 0.8, 0.2, 1)';
    track.style.transform = `translateX(${targetX}px)`;
  }, 50);

  // Sound ticking effects saat roulette berputar
  let ticks = 0;
  const tickInterval = setInterval(() => {
    ticks++;
    if (ticks % 3 === 0) sfx.playPop();
    if (ticks > 24) clearInterval(tickInterval);
  }, 180);

  setTimeout(() => {
    isGachaSpinning = false;
    clearInterval(tickInterval);
    sfx.playCatch(outcome.rarity, outcome.mutation);
    confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } });

    const winCard = document.querySelector(`#gacha-item-${winnerIndex}`);
    if (winCard) winCard.classList.add('is-selected');

    const resultBox = document.querySelector('#gacha-result');
    resultBox.classList.remove('hidden');
    document.querySelector('#gacha-result-name').textContent = `UNLOCKED: ${outcome.name} [${outcome.rarity}${outcome.mutation !== 'Normal' ? ' · ' + outcome.mutation : ''}]`;
    document.querySelector('#gacha-result-desc').textContent = `From ${outcome.zoneName}! Adds +$${perMin(state.incomeOf(outcome))}/min to your pen!`;

    // Hewan sudah masuk saat dibeli (di atas); di sini hanya diumumkan
    updateUI();
    showNotice(`UNBOXED ${outcome.name.toUpperCase()}!`);

    document.querySelector('#btn-gacha-spin').classList.remove('hidden');
  }, 5000);
}

document.querySelector('#btn-shop-open-egg').onclick = () => spinMysteryEgg();
document.querySelector('#btn-gacha-spin').onclick = () => spinMysteryEgg();
document.querySelector('#btn-gacha-close').onclick = () => {
  if (isGachaSpinning) return;
  document.querySelector('#gacha-overlay').classList.add('hidden');
  syncModalState();
};

// ---------- Shop: tab Upgrades / Items / Skins ----------
// Tab terakhir diingat per perangkat (kunci localStorage 'zootoss-shop-tab').
const SHOP_TABS = ['upgrades', 'items', 'skins'];
function setShopTab(tab) {
  if (!SHOP_TABS.includes(tab)) tab = 'upgrades';
  document.querySelectorAll('[data-shop-tab]').forEach((b) => {
    const on = b.dataset.shopTab === tab;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('[data-shop-panel]').forEach((p) => p.classList.toggle('hidden', p.dataset.shopPanel !== tab));
  try { localStorage.setItem('zootoss-shop-tab', tab); } catch { /* storage diblokir */ }
}
document.querySelectorAll('[data-shop-tab]').forEach((b) => { b.onclick = () => { sfx.playPop(); setShopTab(b.dataset.shopTab); }; });
{ let saved = null; try { saved = localStorage.getItem('zootoss-shop-tab'); } catch { /* storage diblokir */ } setShopTab(saved); }

// ---------- Skins Zookeeper ----------
// Classic gratis, Farm/Jungle dibeli pakai cash (harga di gameState.skinCost), sisanya USDC: item 3–8 di kontrak
// toko v2, dikreditkan server dari chain (web3Sync), sama seperti Power Boost & Legendary Bait.
var previewSkin = null; // var: syncSkin() bisa dipanggil (afterAction) sebelum baris ini jalan
function endSkinPreview() {
  if (!previewSkin) return;
  previewSkin = null;
  world.setSkin(state.equippedSkin);
  renderShopSkins();
}
const hexCss = (n) => `#${n.toString(16).padStart(6, '0')}`;
function renderShopSkins() {
  const box = document.querySelector('#shop-skins');
  if (!box) return;
  box.innerHTML = SKINS.map((s) => {
    const zone = ZONES.find((z) => z.id === s.zone);
    const owned = state.ownedSkins.includes(s.id);
    const equipped = state.equippedSkin === s.id;
    let actions;
    if (equipped) actions = `<button class="zt-btn zt-btn--sm" disabled>Equipped</button>`;
    else if (owned) actions = `<button class="zt-btn zt-btn--sm zt-btn--primary" data-skin-equip="${s.id}">Equip</button>`;
    else if (s.unlock === 'cash') actions = `<button class="zt-btn zt-btn--sm zt-btn--primary" data-skin-buy="${s.id}">Buy $${formatNum(state.skinCost(s.id))}</button>`;
    else actions = `<button class="zt-btn zt-btn--sm" data-skin-preview="${s.id}">${previewSkin === s.id ? 'Stop' : 'Preview'}</button>`
      + (s.usdcItemId
        ? `<button class="zt-btn zt-btn--sm zt-btn--accent" data-skin-usdc="${s.usdcItemId}" data-label="${s.usdc} USDC" title="Buy with test USDC on Base Sepolia">${s.usdc} USDC</button>`
        : `<button class="zt-btn zt-btn--sm zt-skin__soon" disabled title="Opens with the next USDC Shop update">Coming soon<span class="zt-skin__price">${s.usdc} USDC</span></button>`);
    return `<div class="zt-skin${equipped || previewSkin === s.id ? ' is-on' : ''}" data-skin="${s.id}">
      <img class="zt-skin__img" src="${getAnimalThumb(`skin_${s.id}`)}" alt="">
      <div class="zt-skin__name zt-title">${s.name}</div>
      <div class="zt-skin__zone"><i style="background:${hexCss(zone?.stripes?.[0] ?? 0xffffff)}"></i>${zone?.name ?? ''}</div>
      <div class="zt-skin__actions">${actions}</div>
    </div>`;
  }).join('');
}
/** Skin di karakter = preview (kalau ada) atau skin yang dipakai di save. Dipanggil setelah tiap aksi. */
function syncSkin() {
  world.setSkin(previewSkin || state.equippedSkin);
  if (!document.querySelector('#modal-shop')?.classList.contains('hidden')) renderShopSkins();
}
// Beli & pakai skin = aksi game (server di mode online), sama seperti pembelian Shop lain
document.querySelector('#shop-skins').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.dataset.skinBuy) {
    const id = b.dataset.skinBuy;
    const cost = state.skinCost(id);
    if (state.money < cost) { showNotice(`NOT ENOUGH CASH! NEED $${formatNum(cost)}`); return; }
    if (!(await play('buySkin', { id }))) return;
    previewSkin = null;
    sfx.playLevelUp();
    showNotice(`NEW SKIN: ${SKINS.find((s) => s.id === id).name.toUpperCase()}!`);
  } else if (b.dataset.skinEquip) {
    if (!(await play('equipSkin', { id: b.dataset.skinEquip }))) return;
    previewSkin = null;
    sfx.playPop();
  } else if (b.dataset.skinUsdc) {
    // Skin USDC: pembelian on-chain di toko v2, lalu server membuka skin dari data kontrak (web3Sync)
    sfx.playPop();
    if (!web3Manager.account && !(await web3Manager.connectWallet())) return;
    await buyWeb3Item(b, Number(b.dataset.skinUsdc));
    return;
  } else if (b.dataset.skinPreview) {
    const id = b.dataset.skinPreview;
    sfx.playPop();
    previewSkin = previewSkin === id ? null : id;
  }
  syncSkin();
});

// 2. MAKANAN AJAIB (1, 5, 10 PCS)
async function buyMagicFood(qty, cost) {
  if (state.money < cost) { showNotice(`NOT ENOUGH CASH! NEED $${formatNum(cost)}`); return; }
  if (!(await play('buyMagicFood', { qty }))) return;
  sfx.playLevelUp();
  showNotice(`BOUGHT ${qty}X MAGIC FOOD! (+3.5X BIOME LUCK)`);
}
// Harga ikut mode (gameState.magicFoodCost): easy $100/buah, hard mengikuti penghasilan zona terjauh
document.querySelector('#btn-buy-magic-1').onclick = () => buyMagicFood(1, state.magicFoodCost(1));
document.querySelector('#btn-buy-magic-5').onclick = () => buyMagicFood(5, state.magicFoodCost(5));
document.querySelector('#btn-buy-magic-10').onclick = () => buyMagicFood(10, state.magicFoodCost(10));

// 3. LEVEL POWER (% DARI POWER SAAT INI)
async function buyPowerPercent(pct) {
  const quote = state.powerBuyQuote(pct);
  if (state.money < quote.cost) { showNotice(`NEED $${formatNum(quote.cost)} CASH!`); return; }
  const res = await play('buyPower', { pct });
  if (!res) return;
  sfx.playLevelUp();
  showNotice(`POWER BOOSTED +${formatNum(res.gained)} (+${pct}%)!`);
}
document.querySelector('#btn-buy-power-pct5').onclick = () => buyPowerPercent(5);
document.querySelector('#btn-buy-power-pct10').onclick = () => buyPowerPercent(10);

// 4. INSTANT CASH (% CONVERSION DARI POWER)
async function buyCashWithPower(pct) {
  const res = await play('sellPower', { pct });
  if (!res) return;
  sfx.playCoins();
  showNotice(`CONVERTED ${pct}% POWER TO +$${formatNum(res.cashGain)} CASH!`);
}
document.querySelector('#btn-buy-cash-pct5').onclick = () => buyCashWithPower(5);
document.querySelector('#btn-buy-cash-pct10').onclick = () => buyCashWithPower(10);

// Shop actions
document.querySelector('#btn-shop-upgrade-pullup').onclick = async () => {
  if (state.money < state.pullUpCost) { showNotice('NOT ENOUGH CASH!'); return; }
  if (!(await play('upgradePullUp'))) return;
  sfx.playLevelUp();
  showNotice(`PULL-UP LV.${state.pullUpLevel} · +${perMin(state.getPullUpRate())} POWER / MIN`);
};

document.querySelector('#btn-shop-upgrade-storage').onclick = async () => {
  const cost = state.storageUpgradeCost();
  if (cost === null) return;
  if (state.money < cost) { showNotice('NOT ENOUGH CASH!'); return; }
  if (!(await play('upgradeStorage'))) return;
  sfx.playLevelUp();
  showNotice(`INVENTORY: ${state.storageSlots} SLOTS`);
};
document.querySelector('#btn-open-storage').onclick = () => { storagePickMode = false; renderStorageModal(); openModal('storage'); };
// Sell All di Inventory (hanya hewan Inventory; hewan di Pen aman) dengan konfirmasi
document.querySelector('#btn-storage-sell-all').onclick = async () => {
  if (!state.storage.length) { showNotice('YOUR INVENTORY IS EMPTY!'); return; }
  const shown = [...state.storage]; // yang dijual = yang ditampilkan di dialog ini
  const total = shown.reduce((sum, it) => sum + sellPriceOf(it), 0);
  const rare = shown.filter(it => RARITY_ORDER.indexOf(it.rarity) <= 2 || it.mutation !== 'Normal').length;
  const ok = await confirmDialog({
    title: 'Sell All?',
    html: `<div class="zt-title" style="font-size:20px">${shown.length} animals · $${formatNum(total)} total</div>
      ${rare ? `<div class="zt-confirm__warn">INCLUDES ${rare} RARE ANIMAL${rare > 1 ? 'S' : ''}!</div>` : ''}
      <div class="zt-row__desc" style="margin-top:6px">Only animals in your Inventory are sold. Your Pen is safe.</div>`,
    okLabel: 'Sell All',
  });
  if (!ok) return;
  const res = await play('sellAllStorage', { uids: shown.map(it => it.uid) });
  if (!res) return;
  sfx.playCoins();
  showNotice(`SOLD ${res.count} ANIMALS · +$${formatNum(res.total)}`);
  renderStorageModal();
};

// ---------- Inventory (hewan yang tidak muat di Pen) ----------
// Action D: tampilan saja. Memindahkan ke Pen (Action E) dan Sell (Action F) menyusul.
let storagePickMode = false; // true = dibuka dari slot kosong Pen: tiap kartu punya tombol "Put in Pen"
function openStoragePicker() {
  storagePickMode = true;
  renderStorageModal();
  openModal('storage');
}
function renderStorageModal() {
  const list = document.querySelector('#storage-list');
  const penFree = state.maxBaseSlots - state.inventory.length;
  if (storagePickMode && penFree <= 0) storagePickMode = false;
  document.querySelector('#storage-capacity').textContent = storagePickMode
    ? `CHOOSE AN ANIMAL FOR YOUR PEN · ${penFree} FREE SLOT${penFree === 1 ? '' : 'S'}`
    : `${state.storage.length} / ${state.storageSlots} SLOTS · animals here do not earn cash`;
  const sellAllBtn = document.querySelector('#btn-storage-sell-all');
  sellAllBtn.classList.toggle('hidden', storagePickMode);
  sellAllBtn.disabled = !state.storage.length;
  if (!state.storage.length) {
    list.innerHTML = `<div class="zt-empty">EMPTY · WHEN YOUR PEN IS FULL, NEW CATCHES COME HERE</div>`;
    return;
  }
  const rows = [...state.storage].sort((a, b) => (RARITY_ORDER.indexOf(a.rarity) - RARITY_ORDER.indexOf(b.rarity)) || (incomeOf(b) - incomeOf(a)));
  list.innerHTML = rows.map(item => `
    <div class="zt-card zt-card--${item.rarity.toLowerCase()}">
      ${cardThumb(item)}
      <div class="zt-card__name">${esc(item.name)}</div>
      <div class="zt-tags" style="justify-content:center">${rarityTag(item.rarity)}${mutTag(item.mutation)}</div>
      <div class="zt-card__income">+$${perMin(incomeOf(item))}/min in Pen</div>
      <div class="zt-card__actions">${storagePickMode
        ? `<button class="zt-btn zt-btn--sm zt-btn--good" data-topen="${item.uid}">Put in Pen</button>`
        : `<button class="zt-btn zt-btn--sm zt-btn--danger" data-sellst="${item.uid}">Sell $${formatNum(sellPriceOf(item))}</button>`}</div>
    </div>`).join('');
  list.querySelectorAll('[data-cardview]').forEach(b => {
    b.onclick = () => { const a = state.storage.find(x => String(x.uid) === b.dataset.cardview); if (a) openCardView(a); };
  });
  list.querySelectorAll('[data-sellst]').forEach(b => {
    b.onclick = async () => {
      const item = state.storage.find(a => String(a.uid) === b.dataset.sellst);
      if (!item) return;
      const big = RARITY_ORDER.indexOf(item.rarity) <= 2 || item.mutation !== 'Normal';
      const ok = await confirmDialog({
        title: 'Sell Animal?',
        html: `<img src="${getAnimalThumb(item.id)}" alt="" style="width:96px;height:96px;margin:0 auto">
          <div class="zt-title" style="font-size:18px">${esc(item.name)}</div>
          <div class="zt-tags" style="justify-content:center;margin:4px 0 8px">${rarityTag(item.rarity)}${mutTag(item.mutation)}</div>
          ${big ? `<div class="zt-confirm__warn">THIS IS A RARE ANIMAL!</div>` : ''}
          <div class="zt-title" style="font-size:20px;color:var(--zt-good-d)">YOU GET $${formatNum(sellPriceOf(item))}</div>`,
        okLabel: 'Sell',
      });
      if (!ok) return;
      const res = await play('sellStorage', { uid: item.uid });
      if (!res) return;
      sfx.playCoins();
      showNotice(`SOLD ${item.name.toUpperCase()} · +$${formatNum(res.price)}`);
      renderStorageModal();
    };
  });
  list.querySelectorAll('[data-topen]').forEach(b => {
    b.onclick = async () => {
      const item = state.storage.find(a => String(a.uid) === b.dataset.topen);
      if (!item) return;
      if (state.inventory.length >= state.maxBaseSlots) { showNotice('PEN IS FULL!'); return; }
      if (!(await play('moveToPen', { uid: item.uid }))) return;
      sfx.playPop();
      showNotice(`${item.name.toUpperCase()} MOVED TO YOUR PEN`);
      storagePickMode = false;
      updateUI();
      renderPlotAnimals();
      openModal('plot'); // kembali ke Pen
    };
  });
}

document.querySelector('#btn-shop-upgrade-slots').onclick = async () => {
  if (state.money < state.baseSlotCost) { showNotice('NOT ENOUGH CASH!'); return; }
  if (!(await play('upgradeSlots'))) return;
  sfx.playLevelUp();
  showNotice(`PEN: ${state.maxBaseSlots} SLOTS`);
};

document.querySelector('#btn-shop-rebirth').onclick = async () => {
  if (state.canRebirth()) {
    const ok = await confirmDialog({
      title: 'Rebirth?',
      html: `You'll lose your cash and Power, but keep your animals, food, Index and achievements.${state.web3PowerBuys ? ' USDC Power Boosts are applied again.' : ''}<br><b>+${Math.round(D.rebirthBonus * 100)}% income and Power forever.</b>`,
      okLabel: 'Rebirth',
      okClass: 'zt-btn--accent',
    });
    if (ok && (await play('rebirth'))) {
      // Latihan ikut berhenti saat rebirth (server); pita sinematik ditutup juga
      if (cineMode === 'training') { world.setTrainingMode(false); hideCinematic(); }
      sfx.playLevelUp();
      renderMobileMenu(); // leaderboard diperbarui server
    }
  } else {
    showNotice(`NEED $${formatNum(state.rebirthCost)} TO REBIRTH`);
  }
};

function renderQuestsModal() {
  const list = document.querySelector('#quests-list');
  const daily = state.allQuests().filter(q => q.daily); // allQuests() juga mengganti quest harian kalau hari sudah berganti
  const ms = state.msToDailyReset();
  const resetIn = `${Math.floor(ms / 3600000)}h ${Math.floor((ms % 3600000) / 60000)}m`;
  list.innerHTML = `<div class="zt-questhead"><span class="zt-title">Daily</span><span class="zt-row__desc">New quests in ${resetIn}</span></div>`;
  daily.forEach(q => list.appendChild(questCard(q)));
  list.insertAdjacentHTML('beforeend', `<div class="zt-questhead"><span class="zt-title">Starter</span></div>`);
  state.quests.forEach(q => list.appendChild(questCard(q)));
  // Achievement: tujuan jangka panjang, terbuka otomatis (+1% penghasilan permanen masing-masing)
  const ach = state.achievementList();
  const unlocked = ach.filter(a => a.done).length;
  list.insertAdjacentHTML('beforeend', `<div class="zt-questhead"><span class="zt-title">Achievements</span>
    <span class="zt-row__desc">${unlocked}/${ach.length} · +${Math.round(unlocked * ACHIEVEMENT_BONUS * 100)}% income forever</span></div>`);
  [...ach.filter(a => !a.done), ...ach.filter(a => a.done)].forEach(a => list.appendChild(achievementCard(a)));
}

/** Kartu satu achievement. Achievement zona memakai indeks zona sebagai progres, jadi tampilkan nama zonanya. */
function achievementCard(a) {
  const card = document.createElement('div');
  card.className = `zt-row zt-ach ${a.done ? 'is-unlocked' : ''}`;
  const pct = a.done ? 100 : Math.min(100, Math.floor((a.current / a.target) * 100));
  const progress = a.step
    ? `Farthest: ${esc((ZONES[Math.min(a.current, ZONES.length - 1)] || ZONES[0]).name)}`
    : `${formatNum(Math.min(a.current, a.target))} / ${formatNum(a.target)}`;
  card.innerHTML = `
    <div class="zt-row__main">
      <div class="zt-title zt-row__title">${a.done ? '★ ' : ''}${esc(a.title)}</div>
      <div class="zt-row__desc">${esc(a.desc)}</div>
      <div class="zt-quest__progress">
        <div class="zt-quest__bar">
          <div class="zt-bar"><i style="width:${pct}%"></i></div>
          <div class="flex justify-between mt-1">
            <span class="zt-row__desc">${a.done ? 'Unlocked' : progress}</span>
            <span class="zt-reward">+${Math.round(ACHIEVEMENT_BONUS * 100)}% income</span>
          </div>
        </div>
      </div>
    </div>`;
  return card;
}

/**
 * Buka achievement yang tercapai dan umumkan (dipanggil dari updateUI & pembayaran per menit). Di mode online ini
 * perkiraan tampilan; server membukanya juga di aksi berikutnya (announceAchievements tidak mengumumkan dua kali).
 */
function checkAchievements() {
  const fresh = state.checkAchievements();
  announceAchievements(fresh);
  return fresh;
}

const announcedAchievements = new Set();
function announceAchievements(list) {
  const fresh = list.filter(a => a && !announcedAchievements.has(a.id));
  fresh.forEach(a => announcedAchievements.add(a.id));
  const pct = (n) => Math.round(n * ACHIEVEMENT_BONUS * 100);
  if (fresh.length > 2) {
    // Pemain lama yang baru memuat versi ini: satu notice gabungan, bukan belasan berturut-turut
    sfx.playLevelUp();
    showNotice(`${fresh.length} ACHIEVEMENTS UNLOCKED · +${pct(fresh.length)}% INCOME · SEE QUESTS`);
  } else {
    fresh.forEach((a, i) => setTimeout(() => {
      sfx.playLevelUp();
      showNotice(`ACHIEVEMENT: ${a.title.toUpperCase()} · +${pct(1)}% INCOME`);
    }, i * 2000));
  }
  if (fresh.length) setStat('#hud-cps', `+$${perMin(state.getCurrentCps())}`);
}

/** Kartu satu quest (harian atau awal) dengan bar progres dan tombol Claim. */
function questCard(q) {
  const card = document.createElement('div');
  card.className = `zt-row ${q.claimed ? 'is-done' : ''}`;
  const pct = Math.min(100, Math.round((q.current / q.target) * 100));
  card.innerHTML = `
    <div class="zt-row__main">
      <div class="zt-title zt-row__title">${esc(q.title)}</div>
      <div class="zt-row__desc">${esc(q.desc)}</div>
      <div class="zt-quest__progress">
        <div class="zt-quest__bar">
          <div class="zt-bar"><i style="width:${pct}%"></i></div>
          <div class="flex justify-between mt-1">
            <span class="zt-row__desc">${formatNum(q.current)} / ${formatNum(q.target)}</span>
            <span class="zt-reward">+$${formatNum(q.rewardCash)}</span>
          </div>
        </div>
    ${q.claimed
      ? `<button class="zt-btn zt-btn--plain zt-btn--sm" disabled style="--c:var(--zt-panel);--cd:var(--zt-panel-d);color:var(--zt-ink)">Claimed ✓</button>`
      : q.completed
        ? `<button class="zt-btn zt-btn--good" data-claim="${q.id}" style="animation:zt-bump .8s ease-in-out infinite">Claim</button>`
        : `<button class="zt-btn zt-btn--sm" disabled>In Progress</button>`}
      </div>
    </div>
  `;
  if (q.completed && !q.claimed) {
    card.querySelector(`[data-claim="${q.id}"]`).onclick = async () => {
      // 0 = quest sudah tidak ada (lewat tengah malam: hadiahnya sudah dibayar otomatis, lihat updateDots)
      const r = await play('claimQuest', { id: q.id });
      if (r?.reward > 0) sfx.playLevelUp();
      renderQuestsModal();
    };
  }
  return card;
}

// Index: tab zona + grid 4 kartu
let indexZoneIdx = 0;
function zoneReached(i) {
  if (i === 0) return true;
  return ZONES.slice(i).some(z => z.animals.some(a => (state.indexProgress[a.id] || []).length));
}

function renderIndexModal() {
  const discovered = (an) => (state.indexProgress[an.id] || []).length > 0;
  const total = ZONES.reduce((s, z) => s + z.animals.filter(discovered).length, 0);
  const bonusPct = Math.round(D.indexPageBonus * 100);
  const pageBonus = Math.round(state.indexClaimed.length * D.indexPageBonus * 100);
  document.querySelector('#index-total').textContent = `${total} / ${ZONES.reduce((s, z) => s + z.animals.length, 0)} DISCOVERED`
    + (pageBonus ? ` · PAGE BONUS +${pageBonus}% INCOME` : '');

  const tabs = document.querySelector('#index-tabs');
  tabs.innerHTML = '';
  ZONES.forEach((z, i) => {
    const t = document.createElement('button');
    const reached = zoneReached(i);
    t.className = `zt-tab ${i === indexZoneIdx ? 'is-active' : ''} ${reached ? '' : 'is-locked'} ${state.canClaimIndexPage(z) ? 'zt-dot' : ''}`;
    t.innerHTML = `<span class="zt-tab__strip" style="background:linear-gradient(90deg, ${hex(z.stripes[0])} 50%, ${hex(z.stripes[1])} 50%)"></span>
      <span class="zt-tab__label">${reached ? '' : '🔒 '}${z.name}</span>`;
    t.onclick = () => { sfx.playPop(); indexZoneIdx = i; renderIndexModal(); };
    tabs.appendChild(t);
  });

  const z = ZONES[indexZoneIdx];
  const found = z.animals.filter(discovered).length;
  const cards = z.animals.map(an => {
    const d = discovered(an);
    return `<div class="zt-card zt-card--${an.rarity.toLowerCase()} ${d ? '' : 'is-unknown'}">
      <img class="zt-card__img" src="${getAnimalThumb(an.id, { silhouette: !d })}" alt="">
      <div class="zt-card__name">${d ? an.name : '???'}</div>
      ${d ? rarityTag(an.rarity) : ''}
    </div>`;
  }).join('');

  document.querySelector('#index-list').innerHTML = `
    <div class="zt-zoneinfo">
      <span class="zt-title zt-zoneinfo__name">${z.name}</span>
      <span class="zt-zoneinfo__dist">${zoneRange(z)}</span>
      <button id="btn-view-biome" class="zt-btn zt-btn--primary zt-btn--sm zt-zoneinfo__view">View Biome</button>
    </div>
    <div class="zt-zoneinfo__fx" style="margin-top:-8px">${z.gimmick}</div>
    <div class="zt-grid">${cards}</div>
    <div>
      <div class="flex justify-between"><span class="zt-title" style="font-size:14px">${z.name} ${found} / ${z.animals.length}</span></div>
      <div class="zt-bar"><i style="width:${(found / z.animals.length) * 100}%"></i></div>
    </div>
    <div class="zt-indexbonus">
      ${state.indexClaimed.includes(z.id)
        ? `<span class="zt-indexbonus__done">Page bonus claimed: +${bonusPct}% income ✓</span>`
        : state.canClaimIndexPage(z)
          ? `<button id="btn-claim-index" class="zt-btn zt-btn--good zt-btn--sm" style="animation:zt-bump .8s ease-in-out infinite">Claim +${bonusPct}% income</button>`
          : `<span class="zt-row__desc">Catch all ${z.animals.length} animals here for a permanent +${bonusPct}% income.</span>`}
    </div>
  `;
  document.querySelector('#btn-view-biome').onclick = () => { sfx.playPop(); startBiomeView(z); };
  const claimBtn = document.querySelector('#btn-claim-index');
  if (claimBtn) claimBtn.onclick = async () => {
    if (!(await play('claimIndexPage', { zoneId: z.id }))) return;
    sfx.playLevelUp();
    confetti({ particleCount: 60, spread: 70, origin: { y: 0.6 } });
    showNotice(`${z.name.toUpperCase()} PAGE COMPLETE! +${bonusPct}% INCOME`);
    renderIndexModal();
    updateUI();
  };
}

function updateRankModal() {
  document.querySelector('#lb-catches').textContent = `${formatNum(state.totalCatches)}`;
  document.querySelector('#lb-money').textContent = `$${formatNum(state.totalEarned)}`;
  document.querySelector('#lb-best').textContent = meters(state.bestDistance);
  document.querySelector('#lb-ach').textContent = `${state.achievements.length}`;
  document.querySelector('#lb-reb').textContent = `${state.rebirthCount}`;
  const l = state.luckiestCatch;
  document.querySelector('#lb-luck').innerHTML = `
    <div class="zt-stat-card__label">Luckiest Catch</div>
    ${l ? `<div class="zt-stat-card__value" style="font-size:18px">${esc(l.name)}</div>
      <div class="zt-tags" style="justify-content:center">${rarityTag(l.rarity)}${mutTag(l.mutation)}</div>`
      : `<div class="zt-stat-card__value">—</div>`}
  `;
}

// ---------- Battle Arena (sejak 0.22.0; bergiliran di arena 3D sejak 0.25.0) ----------
// Aturan di src/battleRules.js. Mode online: server memilih lawan (tim pertahanan pemain lain dengan trofi mirip,
// atau tim liar), menyimpan battle yang sedang berjalan, dan menghitung tiap giliran; browser mengirim pilihan jurus
// lalu memutar kejadiannya di arena 3D (src/battleStage.js). Hasil giliran dipasang ke state setelah animasinya.
let btTeam = null;      // uid tim yang sedang disusun di modal (null = ikut state.battle.team / tim otomatis)
let btSaveTimer = null;
// `bt` (battle yang sedang tampil) dideklarasikan di atas, dekat syncModalState: dipakai saat game mulai tersambung.
const MINT_ERROR_TEXT = {
  rejected: 'MINT CANCELLED', network: 'SWITCH YOUR WALLET TO BASE SEPOLIA',
  gas: 'NOT ENOUGH TEST ETH FOR GAS · GET SOME FROM THE FAUCET IN THE SHOP', 'wrong-wallet': 'SWITCH METAMASK TO YOUR SIGNED-IN WALLET',
};

const penAnimal = (uid) => state.inventory.find(a => a.uid === uid);
const winsOf = (uid) => state.animalWins[uid] || 0;

/** Tim di modal: pilihan pemain, tim tersimpan, atau 3 hewan Pen terkuat. */
function currentTeam() {
  const t = (btTeam ?? state.battle.team ?? []).filter(penAnimal).slice(0, TEAM_SIZE);
  return t.length || btTeam !== null ? t : autoTeam(state);
}

/** Simpan tim (juga tim pertahanan) sebentar setelah pemain berhenti mengubahnya. */
function scheduleTeamSave() {
  clearTimeout(btSaveTimer);
  btSaveTimer = setTimeout(() => {
    const uids = currentTeam();
    if (!uids.length || JSON.stringify(uids) === JSON.stringify(state.battle.team)) return;
    play('battleSetTeam', { uids }, { quiet: true });
  }, 1200);
}

/** Angka ringkas hewan (ATK / HP) untuk slot Line Up. */
/** Line up: HP, ATK, SPD sebagai ikon + angka (sejak revisi Battle UI). */
/** Kalau stats satu kartu saja terlipat ke baris berikutnya, semua kartu di daftar itu dibuat 3 baris (HP / ATK / SPD)
 *  supaya tingginya sama dan tidak ada ruang kosong. */
function stackStats(sel) {
  const box = document.querySelector(sel);
  if (!box) return;
  requestAnimationFrame(() => {
    box.classList.remove('is-stack');
    const wrapped = [...box.querySelectorAll('.zt-slot__stats')].some((s) => {
      const k = [...s.children];
      return k.length > 1 && k.some((c) => c.offsetTop !== k[0].offsetTop);
    });
    box.classList.toggle('is-stack', wrapped);
  });
}
// Ukur ulang saat daftar berubah ukuran, termasuk saat baru tampil (tab Pen dibuka) dan saat layar diputar
if (typeof ResizeObserver === 'function') {
  const ro = new ResizeObserver((es) => es.forEach((e) => stackStats('#' + e.target.id)));
  ['#bt-team', '#bt-pen'].forEach((sel) => { const el = document.querySelector(sel); if (el) ro.observe(el); });
}
const fighterStats = (f) => `<span class="zt-slot__stats"><span title="HP">${glyph('heart', '#FF5A5A')}${formatNum(f.maxHp)}</span><span title="Attack">${glyph('sword', '#FF9F1A')}${formatNum(f.atk)}</span><span title="Speed">${glyph('bolt', '#4FB3FF')}${f.spd}</span></span>`;
/** Ikon piala per battle hari ini: penuh = masih ada, kosong = sudah dipakai. */
/** hh:mm:ss untuk hitung mundur isi ulang energi battle. */
const hms = (ms) => {
  const t = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60].map(n => String(n).padStart(2, '0')).join(':');
};
/** Energi battle di kartu Quickmatch: sisa hari ini + hitung mundur sampai diisi ulang tengah malam. */
function renderBattleEnergy() {
  const energy = battleEnergy(state);
  const full = energy >= ENERGY_PER_DAY;
  document.querySelector('#bt-energy').textContent = `${energy}/${ENERGY_PER_DAY}`;
  const refill = document.querySelector('#bt-refill');
  refill.textContent = full ? '' : `Refill in ${hms(state.msToDailyReset())}`;
}
// Hitung mundur berjalan tiap detik selama menu Battle terbuka
setInterval(() => { if (isShown('#modal-battle')) renderBattleEnergy(); }, 1000);

/** Buka sub-modal di dalam menu Battle (stats, champs, help, pen) atau tutup (''). */
function openBattleSub(kind) {
  const sub = document.querySelector('#bt-sub');
  sub.classList.toggle('hidden', !kind);
  if (!kind) return;
  document.querySelector('#bt-sub-title').textContent = { stats: 'Stats', champs: 'Champions', help: 'How to play', pen: 'Pick from Pen' }[kind];
  sub.querySelectorAll('[data-btpanel]').forEach((el) => el.classList.toggle('hidden', el.dataset.btpanel !== kind));
}
document.querySelector('#modal-battle').addEventListener('click', (e) => {
  const b = e.target.closest('[data-btsub]');
  if (!b) return;
  sfx.playPop();
  openBattleSub(b.dataset.btsub);
});
// Esc di sub-modal menutup sub-modal itu saja, bukan seluruh menu Battle
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !isShown('#bt-sub') || !isShown('#modal-battle')) return;
  // dialog yang terbuka di atasnya (kartu hewan, Champion Frame, konfirmasi) ditutup lebih dulu oleh handler umum
  if (isShown('#modal-card') || isShown('#modal-frame') || isShown('#modal-confirm')) return;
  e.stopImmediatePropagation();
  openBattleSub('');
}, true);

function openBattle() {
  btTeam = null;
  openBattleSub('');
  renderBattle();
}

function renderBattle() {
  const b = state.battle;
  const energy = battleEnergy(state);
  document.querySelector('#bt-trophies').textContent = formatNum(b.trophies);
  renderBattleEnergy();
  document.querySelector('#bt-stat-trophies').textContent = formatNum(b.trophies);
  document.querySelector('#bt-stat-won').textContent = formatNum(b.wins);
  document.querySelector('#bt-stat-lost').textContent = formatNum(b.losses);

  const team = currentTeam();
  const slots = [];
  for (let i = 0; i < TEAM_SIZE; i++) {
    const a = penAnimal(team[i]);
    const f = a && fighterOf(a);
    const pos = `<span class="zt-slot__pos ${i === 0 ? 'is-lead' : ''}">${i === 0 ? 'Lead' : i + 1}</span>`;
    slots.push(f
      ? `<button class="zt-slot zt-slot--${cls(f.rarity)}" type="button" data-btsub="pen" title="Edit line up">${pos}
          ${winsOf(a.uid) >= CHAMPION_WINS ? `<span class="zt-slot__crown" title="Champion">${glyph('crown', '#FFC21A')}</span>` : ''}
          <img src="${getAnimalThumb(f.id)}" alt=""><span class="zt-slot__name">${elementIcon(f.element)}${mutName(f.name, f.mutation)}</span>${fighterStats(f)}</button>`
      : `<button class="zt-slot is-empty" type="button" data-btsub="pen">${pos}<span class="zt-slot__plus">+</span>Add</button>`);
  }
  document.querySelector('#bt-team').innerHTML = slots.join('');
  stackStats('#bt-team');

  const fight = document.querySelector('#bt-fight');
  const resume = Boolean(state.battleLive && !state.battleLive.over); // battle yang belum selesai (mis. setelah reload)
  fight.disabled = !resume && (!team.length || energy <= 0);
  fight.textContent = resume ? 'Resume your battle' : !team.length ? 'Catch an animal first' : energy <= 0 ? 'No battles left today' : 'Fight!';

  const pen = state.inventory.map(a => ({ a, f: fighterOf(a) })).filter(x => x.f)
    .sort((x, y) => fighterScore(y.f) - fighterScore(x.f));
  document.querySelector('#bt-pen').innerHTML = pen.length
    ? pen.map(({ a, f }) => {
      const n = team.indexOf(a.uid);
      return `<button class="zt-pen zt-slot--${cls(f.rarity)} ${n >= 0 ? 'is-on' : ''}" type="button" data-team="${a.uid}">${n >= 0 ? `<span class="zt-pen__n">${n + 1}</span>` : ''}
        <img src="${getAnimalThumb(f.id)}" alt=""><span class="zt-slot__name">${elementIcon(f.element)}${mutName(f.name, f.mutation)}</span>${fighterStats(f)}</button>`;
    }).join('')
    : '<div class="zt-empty">YOUR PEN IS EMPTY · CATCH ANIMALS TO BUILD A TEAM</div>';
  stackStats('#bt-pen');

  document.querySelectorAll('#bt-pen [data-team]').forEach(el => {
    el.onclick = () => {
      const uid = team.find(u => String(u) === el.dataset.team) ?? state.inventory.find(a => String(a.uid) === el.dataset.team)?.uid;
      if (uid === undefined) return;
      sfx.playPop();
      if (team.includes(uid)) btTeam = team.filter(u => u !== uid);
      else if (team.length >= TEAM_SIZE) { showNotice(`MAX ${TEAM_SIZE} ANIMALS · TAP ONE IN YOUR TEAM TO REMOVE IT`); return; }
      else btTeam = [...team, uid];
      scheduleTeamSave();
      renderBattle();
    };
  });
  renderChampions();
  renderFriend();
}

/** NFT #id panjang dipotong di tengah (mis. DEMO-83…8322) supaya muat di tombol. */
const midTrunc = (t, max = 12) => { const s = String(t); return s.length <= max ? s : `${s.slice(0, 6)}…${s.slice(-4)}`; };
let champOpen = null; // uid baris Champions yang sedang dibuka (satu per satu)
/** Salin teks ke clipboard; cadangan execCommand kalau Clipboard API ditolak (mis. tanpa izin / bukan HTTPS). */
function copyText(text) {
  const legacy = () => {
    const t = document.createElement('textarea');
    t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
  };
  return navigator.clipboard?.writeText ? navigator.clipboard.writeText(text).catch(legacy) : legacy();
}

/** Champions: semua hewan di Pen (bisa bertarung & bisa jadi NFT), maks = kapasitas Pen. Tiap baris bisa dibuka
 *  untuk aksinya: View card, Mint NFT (nonaktif + alasannya kalau belum bisa), NFT #id (salin), To Frame. */
function renderChampions() {
  const box = document.querySelector('#bt-champions');
  const list = state.inventory.slice(0, state.maxBaseSlots)
    .map((a, i) => ({ a, i, w: winsOf(a.uid) }))
    .sort((x, y) => (y.w - x.w) || (x.i - y.i)).map(x => x.a);
  document.querySelector('#bt-champ-count').textContent = `${list.length}/${state.maxBaseSlots}`;
  if (!list.length) {
    box.innerHTML = '<div class="zt-empty">NO ANIMALS IN YOUR PEN YET · THROW FOOD TO CATCH ONE</div>';
    return;
  }
  const mintable = NFT_CONTRACT_ADDRESS && ONLINE;
  const preview = !mintable && (IS_DEMO_MODE || IS_DEV_MODE);
  box.innerHTML = list.map(a => {
    const w = winsOf(a.uid);
    const champ = w >= CHAMPION_WINS;
    const token = state.nftTokens[a.uid];
    const open = String(champOpen) === String(a.uid);
    const realToken = token && !String(token).startsWith('DEMO-');
    let mint;
    if (token) {
      mint = `<button class="zt-btn zt-btn--plain zt-btn--sm" type="button" data-copy="${esc(String(token))}" title="Copy NFT #${esc(String(token))}">NFT #${esc(midTrunc(token))} · Copy</button>`
        + (realToken && web3Manager.isMetaMaskAvailable() ? `<button class="zt-btn zt-btn--plain zt-btn--sm" type="button" data-watch="${esc(String(token))}">Add to MetaMask</button>` : '')
        + (realToken ? `<a class="zt-chrow__link" href="${nftPageUrl(token)}" target="_blank" rel="noopener noreferrer">View on Blockscout ↗</a>` : '')
        + (realToken && frameSupported() ? `<button class="zt-btn zt-btn--primary zt-btn--sm" type="button" data-frame="${a.uid}">To Frame</button>` : '');
    } else if (!champ) mint = `<button class="zt-btn zt-btn--accent zt-btn--sm" type="button" disabled>Win ${CHAMPION_WINS} battles to mint</button>`;
    else if (mintable) mint = `<button class="zt-btn zt-btn--accent zt-btn--sm" type="button" data-mint="${a.uid}">Mint NFT</button>`;
    else if (preview) mint = `<button class="zt-btn zt-btn--accent zt-btn--sm" type="button" data-mint="${a.uid}">Mint NFT (Preview)</button>`;
    else mint = '<button class="zt-btn zt-btn--accent zt-btn--sm" type="button" disabled>NFT minting opens soon</button>';
    return `<div class="zt-chrow${open ? ' is-open' : ''}">
      <button class="zt-chrow__head" type="button" data-champ="${a.uid}" aria-expanded="${open}">
        <span class="zt-chrow__pic"><img class="zt-chrow__img" src="${getAnimalThumb(a.id)}" alt="">${champ ? `<span class="zt-chrow__crown" title="Champion">${glyph('crown', '#FFC21A')}</span>` : ''}</span>
        <span class="zt-chrow__main">
          <span class="zt-row__title">${mutName(a.name, a.mutation)}${token ? ' <span class="zt-champ__tag zt-champ__tag--nft">NFT</span>' : ''}</span>
          <span class="zt-chrow__prog"><span class="zt-bar"><i style="width:${Math.min(100, (w / CHAMPION_WINS) * 100)}%;background:var(--zt-legendary)"></i></span><b>${Math.min(w, CHAMPION_WINS)}/${CHAMPION_WINS}</b></span>
        </span>
        <span class="zt-chrow__chev" aria-hidden="true"></span>
      </button>
      ${open ? `<div class="zt-chrow__acts">
        <button class="zt-btn zt-btn--plain zt-btn--sm" type="button" data-cardview="${a.uid}">${glyph('card')}View card</button>
        ${mint}
      </div>` : ''}
    </div>`;
  }).join('');
  const byUid = (v) => list.find(x => String(x.uid) === v);
  box.querySelectorAll('[data-champ]').forEach(b => {
    b.onclick = () => { sfx.playPop(); champOpen = String(champOpen) === b.dataset.champ ? null : b.dataset.champ; renderChampions(); };
  });
  box.querySelectorAll('[data-cardview]').forEach(b => {
    b.onclick = () => { const a = byUid(b.dataset.cardview); if (a) openCardView(a); };
  });
  box.querySelectorAll('[data-mint]').forEach(b => {
    b.onclick = () => mintChampionNft(byUid(b.dataset.mint)?.uid, b);
  });
  box.querySelectorAll('[data-copy]').forEach(b => {
    b.onclick = () => copyText(b.dataset.copy)
      .then(() => showNotice(`COPIED NFT #${b.dataset.copy}`), () => showNotice('COULD NOT COPY'));
  });
  box.querySelectorAll('[data-watch]').forEach(b => {
    b.onclick = () => addNftToWallet(b.dataset.watch, b);
  });
  box.querySelectorAll('[data-frame]').forEach(b => {
    b.onclick = () => { const a = byUid(b.dataset.frame); if (a) openFrameDialog(a, state.nftTokens[a.uid]); };
  });
}

const WATCH_ERROR_TEXT = {
  rejected: 'NOT ADDED', network: 'SWITCH YOUR WALLET TO BASE SEPOLIA',
  'not-owner': 'THIS NFT IS IN ANOTHER WALLET · SWITCH METAMASK TO THE WALLET THAT HOLDS IT',
};
/**
 * "Add to MetaMask" (sejak 0.36.0): NFT Champion masuk ke daftar NFT wallet, dengan gambar kartunya. Wallet tidak
 * menemukan NFT testnet sendiri. Wallet yang tidak bisa (mis. MetaMask di HP): dialog berisi alamat kontrak & nomor
 * token untuk ditambahkan dengan tangan (notice biasa hilang terlalu cepat untuk dibaca).
 */
async function addNftToWallet(token, btn) {
  sfx.playPop();
  btn.disabled = true;
  try {
    const added = await web3Manager.watchChampion(token); // null = tidak ada wallet (sudah diberi tahu)
    if (added) showNotice(`NFT #${token} ADDED TO YOUR WALLET`);
    else if (added === false) showNotice(WATCH_ERROR_TEXT.rejected);
  } catch (err) {
    console.warn('[web3] add NFT to wallet failed', err);
    if (WATCH_ERROR_TEXT[err.reason]) showNotice(WATCH_ERROR_TEXT[err.reason]);
    else {
      const copy = await confirmDialog({
        title: 'Add it in your wallet',
        html: 'This wallet cannot add an NFT from the game.<br><br>In MetaMask open <b>NFTs → Import NFT</b> (network: Base Sepolia) and enter:'
          + `<br><br>Address: <b style="word-break:break-all">${NFT_CONTRACT_ADDRESS}</b><br>Token ID: <b>${esc(String(token))}</b>`,
        okLabel: 'Copy address', okClass: 'zt-btn--primary', cancelLabel: 'Close',
      });
      if (copy) copyText(NFT_CONTRACT_ADDRESS).then(() => showNotice('CONTRACT ADDRESS COPIED'), () => showNotice('COULD NOT COPY'));
    }
  } finally {
    if (btn.isConnected) btn.disabled = false;
  }
}

// ---------- Champion Frame (sejak 0.31.0): kirim NFT Champion ke bingkai ESP32 + OLED lewat kabel USB ----------
// Tombol "To Frame" di daftar Champions (hanya untuk yang sudah di-mint, dan hanya di browser yang punya Web Serial).
// Alurnya: colok bingkai → Connect frame (browser menanyakan port) → Send to frame.
// Sejak 0.33.0 bingkai tidak punya Wi-Fi: halaman ini membaca NFT dari blockchain (src/championChain.js) lalu
// mengirim datanya lewat kabel; bingkai menyimpan & menampilkannya. Lihat src/frameLink.js.
let frameUi = null; // { animal, token, scope: 'one' | 'all', step: 'connect' | 'ready' | 'busy' | 'done', session, info }

/** Nomor token semua Champion yang sudah di-mint di save ini (tanpa token pratinjau "DEMO-…"), urut naik. */
function mintedTokens() {
  const ids = Object.values(state.nftTokens || {}).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return [...new Set(ids)].sort((a, b) => a - b);
}
const frameEl = (id) => document.querySelector(`#frame-${id}`);

function frameStatus(text, kind = '') {
  const el = frameEl('status');
  el.textContent = text;
  el.dataset.kind = kind; // '', 'good', 'bad'
}

/** Tampilkan / sembunyikan pilihan & tombol sesuai langkah. */
function renderFrameDialog() {
  const u = frameUi;
  if (!u) return;
  const connected = Boolean(u.session && u.info);
  // "All my Champions" hanya berarti kalau ada lebih dari satu yang sudah di-mint
  frameEl('scope').classList.toggle('hidden', !connected || mintedTokens().length < 2);
  frameEl('scope').querySelectorAll('[data-scope]').forEach((b) => b.classList.toggle('is-on', b.dataset.scope === u.scope));
  const go = frameEl('go');
  go.classList.toggle('hidden', !frameSupported());
  go.disabled = u.step === 'busy';
  go.textContent = u.step === 'busy' ? 'Working…' : connected ? (u.step === 'done' ? 'Send again' : 'Send to frame') : 'Connect frame';
}

function openFrameDialog(animal, token) {
  if (!animal || !token) return;
  sfx.playPop();
  frameUi = { animal, token, scope: 'one', step: 'connect', session: null, info: null };
  frameEl('what').textContent = `NFT #${token} · ${animal.name}`;
  frameStatus(frameSupported()
    ? 'Plug your Champion Frame into this computer with a USB cable, then press Connect frame.'
    : 'Sending to a frame works in Chrome or Edge on a computer.');
  renderFrameDialog();
  document.querySelector('#modal-frame').classList.remove('hidden');
  syncModalState();
}

function closeFrameDialog() {
  const u = frameUi;
  frameUi = null;
  u?.session?.close().catch(() => {});
  document.querySelector('#modal-frame').classList.add('hidden');
  syncModalState();
}

async function connectFrame(u) {
  let port;
  try {
    port = await navigator.serial.requestPort({ filters: FRAME_USB_FILTERS });
  } catch {
    frameStatus('No frame was chosen. Plug it in and press Connect frame again.');
    return;
  }
  u.step = 'busy';
  frameStatus('Talking to the frame… It restarts when it is connected, so this can take a moment.');
  renderFrameDialog();
  let session;
  try {
    session = createFrameSession(await openSerialTransport(port));
  } catch (err) {
    console.warn('[frame] could not open the port', err);
    u.step = 'connect';
    frameStatus('Could not open that port. Close other programs that use it (a serial monitor) and try again.', 'bad');
    renderFrameDialog();
    return;
  }
  const info = await session.hello();
  if (frameUi !== u) { session.close().catch(() => {}); return; } // dialog ditutup selagi menunggu
  if (!info) {
    const heard = session.heard();
    console.warn('[frame] no Champion Frame answered', heard);
    session.close().catch(() => {});
    u.step = 'connect';
    frameStatus(FRAME_FAIL_TEXT[helloProblem(heard)], 'bad');
    renderFrameDialog();
    return;
  }
  if (info.fw < FRAME_MIN_FIRMWARE) { // bingkai lama (yang masih memakai Wi-Fi) tidak mengerti kiriman data NFT
    session.close().catch(() => {});
    u.step = 'connect';
    frameStatus(FRAME_FAIL_TEXT['old-firmware'], 'bad');
    renderFrameDialog();
    return;
  }
  Object.assign(u, { session, info, step: 'ready' });
  frameStatus(info.cards ? `Frame connected. It shows ${info.cards} Champion${info.cards === 1 ? '' : 's'} now; sending replaces ${info.cards === 1 ? 'it' : 'them'}.` : 'Frame connected. It is empty.', 'good');
  renderFrameDialog();
}

async function sendToFrame(u) {
  const tokens = (u.scope === 'all' ? mintedTokens() : [Number(u.token)]).slice(0, FRAME_MAX_CARDS);
  u.step = 'busy';
  frameStatus(`Reading ${tokens.length === 1 ? `NFT #${tokens[0]}` : `${tokens.length} NFTs`} from the blockchain…`);
  renderFrameDialog();
  // Data yang dikirim = isi NFT di chain saat ini (bukan dari save game), dibaca oleh browser.
  let cards;
  try {
    cards = [];
    for (const id of tokens) cards.push(await readChampion(id));
  } catch (err) {
    if (frameUi !== u) return;
    console.warn('[frame] could not read the NFT', err);
    u.step = 'ready';
    frameStatus(FRAME_FAIL_TEXT[err?.message] || FRAME_FAIL_TEXT.chain, 'bad');
    renderFrameDialog();
    return;
  }
  if (frameUi !== u) return;
  frameStatus('Sending to the frame…');
  const out = await u.session.show(cards, { sentAt: Math.floor(Date.now() / 1000) });
  if (frameUi !== u) return;
  if (out.ok) {
    u.step = 'done';
    u.info.cards = out.count;
    sfx.playLevelUp();
    frameStatus(`On the frame now: ${cards.map((c) => `#${c.id} ${c.name}`).join(', ')}. You can unplug it and power it from any USB charger.`, 'good');
  } else {
    u.step = 'ready';
    console.warn('[frame] send failed', out);
    frameStatus(FRAME_FAIL_TEXT[out.reason] || 'The frame reported a problem. Try again.', 'bad');
  }
  renderFrameDialog();
}

frameEl('go').onclick = () => {
  const u = frameUi;
  if (!u || u.step === 'busy' || !frameSupported()) return;
  sfx.playPop();
  if (u.session && u.info) sendToFrame(u); else connectFrame(u);
};
frameEl('close').onclick = () => { sfx.playPop(); closeFrameDialog(); };
frameEl('scope').addEventListener('click', (e) => {
  const b = e.target.closest('[data-scope]');
  if (!b || !frameUi || frameUi.step === 'busy') return;
  frameUi.scope = b.dataset.scope;
  renderFrameDialog();
});
document.querySelector('#modal-frame').addEventListener('click', (e) => { if (e.target.id === 'modal-frame' && frameUi?.step !== 'busy') closeFrameDialog(); });

async function startBattle() {
  if (bt) return;
  const resume = Boolean(state.battleLive && !state.battleLive.over);
  const uids = currentTeam();
  if (!resume) {
    if (!uids.length) { showNotice(ACTION_ERROR_TEXT.no_team); return; }
    if (battleEnergy(state) <= 0) { showNotice(ACTION_ERROR_TEXT.no_energy); return; }
  }
  clearTimeout(btSaveTimer);
  if (room) dropRoom(); // room teman yang masih menunggu dibatalkan: satu battle sekaligus
  const fight = document.querySelector('#bt-fight');
  fight.disabled = true;
  fight.textContent = resume ? 'Loading…' : 'Finding…';
  sfx.playPop();
  const r = await play('battleStart', resume ? {} : { uids });
  if (!r) { renderBattle(); return; }
  btTeam = null;
  enterBattle(r.live);
}
document.querySelector('#bt-fight').onclick = () => startBattle();

// ----- Battle 3D: masuk / keluar -----
const bhEl = (id) => document.querySelector(`#bh-${id}`);
const unitOf = (side) => bt.live.sides[side].team[bt.live.sides[side].active];
const waitMs = (ms) => new Promise((res) => setTimeout(res, ms));
// Sinematik battle (0.28.0, A3): intro VS + line up, outro juara dengan kartu tim. Lihat src/battleCine.js.
const cine = createBattleCine({ world, hud: document.querySelector('#battle-hud'), thumb: getAnimalThumb, sfx, confetti });
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** @param {object} live  battle dari server. @param {{ room?: boolean }} [opts]  room = battle teman (lawan pemain langsung) */
function enterBattle(live, { room: inRoom = false } = {}) {
  if (cineMode === 'throw') exitThrowMode();
  if (activeArea) exitArea();
  // Battle teman bisa mulai saat pemain sedang di tempat lain (teman masuk room, atau reload): setelah selesai,
  // menu Battle hanya dibuka lagi kalau battle ini memang dimulai dari menu itu.
  const fromMenu = isShown('#modal-battle');
  MODALS.forEach((id) => closeModal(id, true));
  bt = { live: structuredClone(live), busy: false, auto: false, over: false, room: inRoom, fromMenu };
  cineMode = 'battle';
  document.querySelector('.zt-root').classList.add('is-cinematic', 'is-battle');
  document.querySelector('#battle-hud').classList.toggle('is-room', inRoom);
  bhEl('rematch').classList.add('hidden');
  bhEl('continue').textContent = 'Continue';
  toggleRoomChat(false);
  document.querySelector('.zt-root').scrollTo(0, 0);
  if (camLock) world.setCameraLock(false);
  world.startBattle(unitOf(0), unitOf(1));
  document.querySelector('#battle-hud').classList.remove('hidden', 'is-over');
  bhEl('result').classList.add('hidden');
  closeSwitch();
  cine.reset();
  // Battle baru: intro sinematik (VS + line up), bisa di-Skip. Resume (reload) langsung lanjut.
  bt.intro = live.turn === 0;
  setBattleMsg(bt.intro ? '' : 'Battle continues!');
  if (bt.intro) {
    const team = (s) => bt.live.sides[s].team;
    cine.intro({
      teams: [team(0), team(1)],
      me: { name: 'You', skin: state.equippedSkin, trophies: state.battle.trophies, friend: inRoom },
      foe: { name: live.opp.name, trophies: live.opp.trophies, bot: Boolean(live.opp.bot), friend: inRoom },
      onDone: () => {
        if (!bt?.intro) return;
        bt.intro = false;
        if (bt.room) roomPrompt();
        renderBattleHud();
      },
    });
  }
  renderBattleHud();
  syncModalState();
}

/** Tutup battle yang sudah selesai (battle teman: sekaligus pamit dari room). */
function closeBattle() {
  if (bt?.room) leaveRoomBattle();
  else exitBattle();
}

function exitBattle() {
  cine.reset();
  world.stopBattle();
  clearInterval(roomClock);
  toggleRoomChat(false);
  bhEl('float').replaceChildren();
  const reopen = !bt || bt.fromMenu;
  bt = null;
  cineMode = null;
  document.querySelector('.zt-root').classList.remove('is-cinematic', 'is-battle');
  document.querySelector('#battle-hud').classList.add('hidden');
  if (camLock) world.setCameraLock(!anyModalOpen());
  syncModalState();
  updateUI();
  if (reopen) { openBattle(); openModal('battle'); }
}

/** Pesan pendek di pita atas layar (kosong = pita disembunyikan). Teks tampil huruf besar lewat CSS. */
function setBattleMsg(text) {
  const el = bhEl('msg');
  if (el.textContent === text) return;
  el.textContent = text;
  el.classList.remove('is-on');
  if (text) { void el.offsetWidth; el.classList.add('is-on'); } // ulang animasi "letup"
}

/**
 * innerHTML hanya kalau isinya berubah. HUD battle digambar ulang sangat sering (battle teman: tiap jawaban server,
 * ±1 dtk); tanpa ini tombol jurus dibuat ulang tiap kali, sehingga ketukan yang sedang berlangsung bisa hilang
 * (tekan di tombol lama, lepas di tombol baru = bukan klik). Hanya untuk elemen yang isinya cuma ditulis lewat sini.
 */
function setHtml(el, html) {
  if (el.ztHtml === html) return;
  el.ztHtml = html;
  el.innerHTML = html;
}

/** Tutup pilihan ganti hewan di wheel (kembali ke 4 jurus). */
function closeSwitch() { if (bt) bt.switching = false; }

// Wheel (0.28.0): sudut tiap tile di busur kiri-atas hub (0° = kanan, searah jarum jam) dan kemiringannya.
const WHEEL_ANGLE = [280, 243, 207, 170];
const WHEEL_TILT = [-4, 3, -3, 4];
const statChip = (label, value, tone = '') => `<span class="${tone}"><s>${label}</s>${value}</span>`;

/**
 * Label angka sebuah jurus (hover di PC, tahan di HP), dihitung dari rumus di battleRules.js tanpa mengubahnya.
 * ATK = damage dasar sebelum acak ±15% dan kritikal.
 */
function moveStats(f, key, foe) {
  if (key === 'strike') return statChip('ATK', formatNum(f.atk)) + statChip('HIT', '100%');
  if (key === 'element') {
    const eff = elementMultiplier(f.element, foe.element);
    return statChip('ATK', formatNum(Math.round(f.atk * 1.2 * eff))) + statChip('HIT', '95%')
      + (eff !== 1 ? statChip('VS', `×${eff}`, eff > 1 ? 'is-up' : 'is-down') : '');
  }
  if (key === 'switch') return statChip('ATK', '0') + statChip('TURN', 'USED');
  if (f.role === 'tank') return statChip('DMG TAKEN', '−50%', 'is-up') + statChip('ATK', '0');
  if (f.role === 'striker') return statChip('ATK', formatNum(Math.round(f.atk * 1.8))) + statChip('HIT', '70%');
  if (f.role === 'swift') return statChip('ATK', formatNum(Math.round(f.atk * 0.9))) + statChip('HIT', '100%') + statChip('ORDER', '1ST', 'is-up');
  return statChip('HEAL', `+${formatNum(Math.round(f.maxHp * 0.3))} HP`, 'is-up');
}

/** Satu tile wheel. k = posisi 0–3 (juga hotkey k+1). */
function wheelTile(k, { data, cls = '', style = '', icon, name, uses = null, hint, off }) {
  return `<button class="zt-bmove zt-wheel__tile ${cls}" type="button" ${data} data-k="${k}" ${off ? 'disabled' : ''}
    style="--a:${WHEEL_ANGLE[k]}deg;--tilt:${WHEEL_TILT[k]}deg;--i:${k};${style}">
    <span class="zt-wheel__face"></span><span class="zt-wheel__in"><span class="zt-wheel__ico">${icon}</span><span class="zt-wheel__name">${name}</span></span>
    <kbd class="zt-wheel__key">${k + 1}</kbd>${uses === null ? '' : `<span class="zt-wheel__uses ${uses === 0 ? 'is-zero' : ''}">${uses}</span>`}
    <span class="zt-wheel__hint">${hint}</span></button>`;
}

/** Label di bawah hub: giliran siapa / menunggu / sisa waktu (battle teman). */
function hubTag() {
  if (!bt || bt.over) return '';
  const inRoom = Boolean(bt.room);
  if (inRoom && room?.moved) return 'Waiting';
  if (bt.auto) return 'Auto';
  if (bt.busy) return '';
  const v = inRoom ? room?.view : null;
  const sec = v?.deadline ? ` · ${Math.max(0, Math.ceil((v.deadline - client.now()) / 1000))}` : '';
  return (bt.switching ? 'Switch to' : 'Your move') + sec;
}

/** Kartu HP dua sisi + wheel jurus, dari bt.live (salinan yang dimajukan seiring animasi). */
function renderBattleHud() {
  if (!bt) return;
  for (const [side, key] of [[1, 'foe'], [0, 'me']]) {
    const u = unitOf(side);
    const f = fighterOf(u);
    setHtml(bhEl(`${key}-el`), elementIcon(f.element));
    const nameEl = bhEl(`${key}-name`);
    setHtml(nameEl, mutName(f.name, f.mutation));
    nameEl.style.setProperty('--len', Math.max(8, f.name.length));
    const pct = Math.max(0, Math.min(100, (u.hp / f.maxHp) * 100));
    const bar = bhEl(`${key}-hp`);
    bar.style.width = `${pct}%`;
    bar.dataset.level = pct > 50 ? 'ok' : pct > 20 ? 'low' : 'crit';
    bhEl(`${key}-ghost`).style.width = `${pct}%`; // jejak putih menyusul pelan (CSS transition-delay)
    setHtml(bhEl(`${key}-hptext`), `${formatNum(Math.ceil(u.hp))}<small>/${formatNum(f.maxHp)}</small>`);
    setHtml(bhEl(`${key}-team`), bt.live.sides[side].team
      .map((m, i) => `<i class="${m.hp <= 0 ? 'is-out' : i === bt.live.sides[side].active ? 'is-on' : ''}"></i>`).join(''));
  }
  const inRoom = Boolean(bt.room);
  const away = inRoom && !bt.over && room?.view?.foe && !room.view.foe.here;
  bhEl('foe-owner').textContent = inRoom ? `${bt.live.opp.name} · Friend match${away ? ' · away' : ''}`
    : bt.live.opp.bot ? bt.live.opp.name : `${bt.live.opp.name} · ${formatNum(bt.live.opp.trophies)} 🏆`;

  const me = unitOf(0);
  const mf = fighterOf(me);
  const foe = fighterOf(unitOf(1));
  const locked = bt.busy || bt.over || bt.auto || bt.intro || (inRoom && Boolean(room?.moved)); // battle teman: sudah memilih = menunggu lawan
  const side0 = bt.live.sides[0];
  const bench = side0.team.map((m, i) => ({ m, i })).filter(({ i }) => i !== side0.active);
  if (locked || !bench.some(({ m }) => m.hp > 0)) bt.switching = false;
  let tiles;
  if (bt.switching) {
    tiles = bench.slice(0, 3).map(({ m, i }, k) => {
      const f = fighterOf(m);
      const up = m.hp > 0;
      return wheelTile(k, {
        data: `data-bswitch="${i}"`, cls: 'zt-wheel__tile--mon', off: !up,
        icon: `<img src="${getAnimalThumb(f.id)}" alt="">`,
        name: `${mutName(f.name, f.mutation)}<span class="zt-wheel__mhp"><i style="width:${Math.max(0, Math.min(100, (m.hp / f.maxHp) * 100))}%"></i></span>`,
        hint: up ? statChip('HP', `${formatNum(Math.ceil(m.hp))}/${formatNum(f.maxHp)}`) + statChip('ATK', formatNum(f.atk)) : statChip('HP', 'KO', 'is-down'),
      });
    }).join('') + wheelTile(3, { data: 'data-bswitch="cancel"', cls: 'zt-wheel__tile--plain', icon: glyph('back'), name: 'Back', hint: statChip('MOVES', '1–3') });
  } else {
    const left = { strike: null, element: me.el, skill: me.sk };
    const look = {
      strike: { cls: 'zt-wheel__tile--strike', icon: glyph('paw') },
      element: { cls: 'zt-wheel__tile--element', icon: glyph(mf.element), style: `--c:${ELEMENTS[mf.element].color}` },
      skill: { cls: 'zt-wheel__tile--skill', icon: glyph(SKILL_ICON[mf.role]) },
    };
    tiles = movesOf(mf).map((m, k) => {
      const uses = left[m.key];
      return wheelTile(k, {
        data: `data-bmove="${m.key}"`, ...look[m.key], name: esc(m.name), uses, off: locked || uses === 0,
        hint: uses === 0 ? statChip('LEFT', '0', 'is-down') : moveStats(mf, m.key, foe),
      });
    }).join('') + wheelTile(3, {
      data: 'data-bmove="switch"', cls: 'zt-wheel__tile--plain', icon: glyph('swap'), name: 'Switch',
      off: locked || !bench.some(({ m }) => m.hp > 0), hint: moveStats(mf, 'switch', foe),
    });
  }
  setHtml(bhEl('moves'), tiles);
  const wheel = bhEl('wheel');
  wheel.classList.toggle('is-closed', locked);
  wheel.classList.toggle('is-switch', Boolean(bt.switching));
  const hub = bhEl('hub-img');
  const thumb = getAnimalThumb(mf.id);
  if (hub.getAttribute('src') !== thumb) hub.src = thumb;
  bhEl('hub-tag').textContent = hubTag();

  bhEl('auto').classList.toggle('is-on', bt.auto);
  bhEl('auto').disabled = bt.over;
  bhEl('auto').classList.toggle('hidden', inRoom); // melawan teman: tidak ada Auto / Skip
  bhEl('skip').classList.toggle('hidden', inRoom || !bt.auto || bt.over);
  bhEl('chat-btn').classList.toggle('hidden', !inRoom);
  bhEl('forfeit-lbl').textContent = inRoom ? 'Leave' : 'Forfeit';
  bhEl('forfeit').setAttribute('aria-label', inRoom ? 'Leave' : 'Forfeit');
  bhEl('forfeit').disabled = inRoom ? bt.over : bt.busy || bt.over;
  if (inRoom) tickRoomClock();
}

/** Angka melayang di atas petarung (damage merah, pulih hijau). */
function battleFloat(side, text, cls = '') {
  const p = world.battleScreenPos(side);
  if (!p) return;
  const el = document.createElement('span');
  el.className = `zt-bnum ${cls}`;
  el.textContent = text;
  el.style.left = `${p.x}px`;
  el.style.top = `${p.y}px`;
  bhEl('float').appendChild(el);
  setTimeout(() => el.remove(), 1000);
}

/** Putar kejadian satu giliran di arena 3D sambil memajukan salinan state (bt.live). fast = tanpa animasi (Skip). */
async function playBattleEvents(events, fast = false) {
  const stage = world.battleStage;
  if (!fast) await cine.idle(); // giliran teman yang datang saat intro diputar setelah intro selesai
  if (!bt) return;
  const pause = (ms) => (fast ? Promise.resolve() : waitMs(ms));
  // Kamera sinematik (A3): sudut per jurus, close-up saat kena, slow-mo saat kritikal & pukulan terakhir.
  // Auto: diringkas jadi bidikan lebar + close-up saat kena. Skip (fast): tanpa kamera.
  const cam = !fast && !bt.auto;
  const shot = (name, side, o) => { if (!fast) world.setBattleShot(name ? stage.shot(name, side, world.camera.aspect) : null, o); };
  const rm = reduceMotion();
  const hitStop = () => {
    if (fast || rm) return;
    world.battleTimeScale = 0;
    setTimeout(() => { if (world.battleTimeScale === 0) world.battleTimeScale = 1; }, 60);
  };
  const slowmo = async (ms) => {
    if (fast || rm) return;
    world.battleTimeScale = 0.3;
    await waitMs(ms);
    world.battleTimeScale = 1;
  };
  const endsBattle = events.some((x) => x.t === 'end');
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const next = events[i + 1];
    if (!bt) return;
    if (e.t === 'switch' || e.t === 'send') {
      const side = bt.live.sides[e.s];
      if (e.t === 'switch' && !fast) {
        if (cam && e.s === 0) { world.keeperAct('wave'); shot('keeper', 0, { cut: true }); }
        setBattleMsg(`${e.s === 0 ? '' : 'Foe '}${fighterOf(unitOf(e.s)).name} · back!`);
        await pause(stage.anim(e.s, 'out') + 80);
      }
      side.active = e.to;
      const f = fighterOf(unitOf(e.s));
      if (!fast) {
        if (cam) shot('act', e.s, { speed: 5 });
        stage.swap(e.s, unitOf(e.s));
        sfx.playPop();
        setBattleMsg(e.s === 0 ? `Go, ${f.name}!` : `Foe sends ${f.name}`);
      }
      renderBattleHud();
      await pause(650);
    } else if (e.t === 'move') {
      const f = fighterOf(unitOf(e.s));
      const u = unitOf(e.s);
      if (e.key === 'element') u.el = Math.max(0, u.el - 1);
      else if (e.key === 'skill') u.sk = Math.max(0, u.sk - 1);
      setBattleMsg(`${e.s === 0 ? '' : 'Foe '}${f.name} · ${e.name}!`);
      const attacks = next && (next.t === 'hit' || next.t === 'miss');
      // zookeeper memberi perintah: menunjuk (Strike & elemen), kepal tangan (skill)
      if (!fast && e.s === 0) world.keeperAct(e.key === 'skill' ? 'fist' : 'point');
      if (cam && e.s === 0) { shot('keeper', 0, { cut: true }); await pause(380); }
      if (attacks) {
        const style = e.key === 'element' ? 'element' : e.key === 'skill' ? ({ striker: 'smash', swift: 'dash' }[f.role] || 'strike') : 'strike';
        if (!fast) {
          if (cam) shot(style === 'element' ? 'hero' : 'act', e.s, { cut: true });
          stage.anim(e.s, 'attack', { style, color: ELEMENTS[f.element]?.color });
          sfx.playThrow(e.key === 'strike' ? 8 : 16);
        }
        await pause(impactMs(style));
      } else {
        if (cam) shot('act', e.s, { cut: true });
        await pause(350);
      }
    } else if (e.t === 'guard') {
      if (!fast) stage.anim(e.s, 'guard');
      await pause(600);
    } else if (e.t === 'miss') {
      if (!fast) { shot('target', 1 - e.s, { cut: true }); stage.anim(1 - e.s, 'miss'); }
      setBattleMsg('Missed!');
      await pause(650);
    } else if (e.t === 'hit') {
      const attacker = fighterOf(unitOf(e.s));
      unitOf(e.ts).hp = e.hp;
      // pukulan terakhir battle: hit ini menumbangkan lawan dan tidak ada hit lain sesudahnya
      const final = endsBattle && next?.t === 'faint' && !events.slice(i + 1).some((x) => x.t === 'hit');
      if (!fast) {
        shot('target', e.ts, { cut: true });
        hitStop();
        stage.anim(e.ts, 'hit', { color: ELEMENTS[attacker.element]?.color });
        battleFloat(e.ts, `-${formatNum(e.dmg)}`, e.crit ? 'is-crit' : '');
        sfx.playPop();
        if (!rm) world.battleShake(e.crit || final ? 0.7 : 0.25);
      }
      const notes = [e.crit ? 'Critical!' : '', e.eff > 1 ? 'Super effective!' : e.eff < 1 ? 'Resisted' : '', e.guard ? 'Guarded' : ''].filter(Boolean);
      if (notes.length) setBattleMsg(notes.join(' · '));
      renderBattleHud();
      if (e.crit || final) await slowmo(450);
      await pause(700);
    } else if (e.t === 'heal') {
      unitOf(e.s).hp = e.hp;
      if (!fast) { stage.anim(e.s, 'heal'); battleFloat(e.s, `+${formatNum(e.amount)}`, 'is-heal'); }
      renderBattleHud();
      await pause(700);
    } else if (e.t === 'faint') {
      const f = fighterOf(unitOf(e.s));
      setBattleMsg(`${e.s === 0 ? '' : 'Foe '}${f.name} · KO!`);
      if (!fast) {
        shot('low', e.s, { speed: 3 });
        stage.anim(e.s, 'faint');
        sfx.playCoins();
        if (e.s === 0) world.keeperAct('facepalm');
      }
      renderBattleHud();
      await pause(1000);
    } else if (e.t === 'end') {
      if (!fast) stage.anim(e.winner, 'cheer');
      await pause(500);
    }
  }
  if (!fast && !endsBattle) world.setBattleShot(null, { speed: 3 }); // kembali ke bidikan lebar untuk giliran berikutnya
  if (fast) {
    // Skip: langsung ke keadaan akhir; hewan yang tumbang tidak ditampilkan
    stage.start(unitOf(0), unitOf(1));
    [0, 1].forEach((side) => { if (unitOf(side).hp <= 0) stage.anim(side, 'out'); });
    renderBattleHud();
  }
}

/** Kirim satu giliran (atau sisa battle dengan AI kalau all), putar kejadiannya, lalu pasang state dari server. */
async function battleMove(move, all = false) {
  if (bt?.room) { roomMove(move); return; }
  if (!bt || bt.busy || bt.over) return;
  bt.busy = true;
  closeSwitch();
  renderBattleHud();
  let r;
  try {
    r = await client.actDeferred('battleTurn', all ? { move: 'auto', all: true } : { move });
  } catch (err) {
    bt.busy = false;
    showActionError(err);
    if (err?.code === 'no_battle') { exitBattle(); return; }
    renderBattleHud();
    return;
  }
  await playBattleEvents(r.result.events, all);
  r.commit();
  if (!bt) return;
  if (r.result.over) {
    bt.over = true;
    bt.busy = false;
    afterAction(r.result);
    showBattleFinal(r.result.final);
    return;
  }
  bt.live = structuredClone(state.battleLive); // samakan dengan server
  bt.busy = false;
  afterAction(r.result);
  renderBattleHud();
  if (bt.auto) setTimeout(() => { if (bt?.auto && !bt.busy && !bt.over) battleMove('auto'); }, 350);
  else setBattleMsg('');
}

function showBattleFinal(final) {
  if (!bt) return;
  bt.over = true;
  renderBattleHud();
  const champs = (final.champions || []).map((uid) => [...state.inventory, ...state.storage].find((a) => a.uid === uid)?.name).filter(Boolean);
  document.querySelector('#battle-hud').classList.add('is-over'); // tombol jurus disembunyikan, tinggal hasil
  bhEl('result').className = `zt-panel zt-bresult ${final.win ? 'is-win' : 'is-lose'} hidden`; // muncul di akhir outro
  bhEl('result-title').textContent = final.win ? 'Victory!' : final.forfeit ? 'Forfeited' : 'Defeat';
  bhEl('result-body').innerHTML = `
    <div class="zt-bresult__reward">${final.trophyDelta > 0 ? '+' : ''}${final.trophyDelta} 🏆 · now ${formatNum(final.trophies)}${final.cash ? ` · +$${formatNum(final.cash)}` : ''}</div>
    ${champs.map((n) => `<div class="zt-bresult__champ">${esc(n.toUpperCase())} IS NOW A CHAMPION!</div>`).join('')}
    <div class="zt-row__desc">${final.energy} battle${final.energy === 1 ? '' : 's'} left today</div>`;
  setBattleMsg(final.win ? 'You won!' : final.forfeit ? 'You left the battle' : 'You lost');
  if (final.win) sfx.playLevelUp();
  playOutro(final.win, final.win ? 'Victory!' : final.forfeit ? 'Forfeit' : 'Defeat',
    final.win ? `${final.trophyDelta > 0 ? '+' : ''}${final.trophyDelta} 🏆` : 'Winner',
    () => { if (champs.length) showNotice(`${champs[0].toUpperCase()} IS NOW A CHAMPION · MINT IT AS AN NFT IN BATTLE`); });
}

/** Outro juara (A3): stempel, selebrasi, kartu tim pemenang, lalu kartu hasil (#bh-result). */
function playOutro(win, title, label, after) {
  const side = win ? 0 : 1;
  const opp = bt.live.opp;
  cine.outro({
    win, title,
    team: bt.live.sides[side].team,
    keeper: win ? { name: 'You', skin: state.equippedSkin, label }
      : { name: opp.name, skin: 'classic', label, foe: true, wild: Boolean(opp.bot) },
    onResult: () => {
      if (!bt) return;
      bt.resultShown = true;
      bhEl('result').classList.remove('hidden');
      after?.();
    },
  });
}

async function forfeitBattle() {
  if (bt?.room) { leaveRoomBattle(); return; }
  if (!bt || bt.busy || bt.over) return;
  const ok = await confirmDialog({
    title: 'Forfeit?',
    html: 'Leaving now counts as a <b>loss</b>: you lose trophies and the battle you used today.',
    okLabel: 'Forfeit', cancelLabel: 'Keep fighting',
  });
  if (!ok || !bt || bt.busy || bt.over) return;
  bt.busy = true;
  bt.auto = false;
  renderBattleHud();
  const r = await play('battleForfeit');
  if (!bt) return;
  bt.busy = false;
  if (r?.final) showBattleFinal(r.final);
  else renderBattleHud();
}

/** Jalankan tile wheel ini: jurus, buka / tutup pilihan ganti hewan, atau ganti ke hewan cadangan. */
function triggerTile(b) {
  if (!b || b.disabled || !bt) return;
  sfx.playPop();
  if (b.dataset.bswitch !== undefined) {
    bt.switching = false;
    if (b.dataset.bswitch === 'cancel') renderBattleHud();
    else battleMove({ switch: Number(b.dataset.bswitch) });
    return;
  }
  if (b.dataset.bmove === 'switch') {
    bt.switching = true;
    renderBattleHud();
    return;
  }
  battleMove(b.dataset.bmove);
}

/** Tombol angka 1–4 selama battle = tile wheel ke-1–4 (juga saat memilih hewan pengganti). Langsung jalan. */
function battleHotkey(i) {
  if (!bt || bt.busy || bt.over || bt.auto || bt.intro) return;
  const b = bhEl('moves').querySelector(`[data-k="${i}"]`);
  if (b && !b.disabled) { focusTile(null); triggerTile(b); }
}

// Input wheel (0.28.0, revisi AD):
// - Mouse: klik tile = langsung jalan; arahkan kursor = lihat angkanya.
// - Sentuh, ketuk 2x: ketuk tile sekali = fokus (angkanya muncul), ketuk tile yang sama lagi = jalan.
// - Sentuh, geser: tahan tombol hub (YOUR MOVE), geser ke arah tile (tile itu fokus), lepas = jalan. Lepas di hub = batal.
let wheelFocus = null; // tile yang sedang difokus
function focusTile(b) {
  bhEl('moves').querySelectorAll('.is-peek').forEach((x) => x.classList.remove('is-peek'));
  wheelFocus = b && !b.disabled ? b : null;
  if (wheelFocus) wheelFocus.classList.add('is-peek');
}
let wheelPointer = 'mouse';
bhEl('moves').addEventListener('pointerdown', (e) => { wheelPointer = e.pointerType || 'mouse'; });
bhEl('moves').addEventListener('contextmenu', (e) => { if (e.target.closest('.zt-wheel__tile')) e.preventDefault(); });
bhEl('moves').addEventListener('click', (e) => {
  const b = e.target.closest('.zt-wheel__tile');
  if (!b || b.disabled || !bt) return;
  if (wheelPointer !== 'mouse' && wheelFocus !== b) { focusTile(b); sfx.playPop(); return; } // ketukan pertama: fokus
  focusTile(null);
  triggerTile(b);
});
// ketuk di luar wheel: fokus hilang
document.addEventListener('pointerdown', (e) => { if (wheelFocus && !e.target.closest('#bh-wheel')) focusTile(null); });

const wheelHub = document.querySelector('#bh-wheel .zt-wheel__hub');
let wheelSwipe = null; // { id, cx, cy, r }
wheelHub.addEventListener('pointerdown', (e) => {
  if (!bt || e.button > 0 || !bhEl('moves').querySelector('.zt-wheel__tile:not(:disabled)')) return;
  e.preventDefault();
  try { wheelHub.setPointerCapture(e.pointerId); } catch { /* pointer sintetis / sudah lepas */ }
  const r = wheelHub.getBoundingClientRect();
  wheelSwipe = { id: e.pointerId, cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: r.width / 2 };
  focusTile(null);
  bhEl('wheel').classList.add('is-swipe');
});
wheelHub.addEventListener('pointermove', (e) => {
  const sw = wheelSwipe;
  if (!sw || e.pointerId !== sw.id) return;
  const dx = e.clientX - sw.cx, dy = e.clientY - sw.cy;
  if (Math.hypot(dx, dy) < sw.r * 0.7) { if (wheelFocus) focusTile(null); return; } // masih di hub: belum memilih
  // tile yang arahnya paling dekat dengan arah geser
  const a = Math.atan2(dy, dx);
  let best = null, bestD = Infinity;
  bhEl('moves').querySelectorAll('.zt-wheel__tile:not(:disabled)').forEach((t) => {
    const q = t.getBoundingClientRect();
    let d = Math.abs(a - Math.atan2(q.top + q.height / 2 - sw.cy, q.left + q.width / 2 - sw.cx));
    if (d > Math.PI) d = Math.PI * 2 - d;
    if (d < bestD) { bestD = d; best = t; }
  });
  if (best !== wheelFocus) { focusTile(best); if (best) navigator.vibrate?.(8); }
});
const endWheelSwipe = (e, cancel) => {
  if (!wheelSwipe || e.pointerId !== wheelSwipe.id) return;
  wheelSwipe = null;
  bhEl('wheel').classList.remove('is-swipe');
  const b = wheelFocus;
  focusTile(null);
  if (!cancel && b?.isConnected && !b.disabled) triggerTile(b);
};
wheelHub.addEventListener('pointerup', (e) => endWheelSwipe(e, false));
wheelHub.addEventListener('pointercancel', (e) => endWheelSwipe(e, true));
wheelHub.addEventListener('contextmenu', (e) => e.preventDefault());
bhEl('auto').onclick = () => {
  if (!bt || bt.over) return;
  sfx.playPop();
  bt.auto = !bt.auto;
  renderBattleHud();
  if (bt.auto && !bt.busy) battleMove('auto');
};
bhEl('skip').onclick = () => { if (bt?.auto && !bt.busy) { sfx.playPop(); battleMove('auto', true); } };
bhEl('forfeit').onclick = () => { sfx.playPop(); forfeitBattle(); };
bhEl('continue').onclick = () => { sfx.playPop(); closeBattle(); };

// ----- Battle teman (sejak 0.26.0): room + PIN, langsung melawan pemain lain, dengan chat & stiker -----
// Server (server/rooms.js) menyimpan room dan menghitung giliran. Browser mengirim pilihan aksi / chat, menanyakan
// keadaan room (client.query('roomState')), dan memutar kejadian giliran di arena yang sama.
// Kabar tanpa jeda (sejak 0.27.0): browser mendengarkan topik Realtime room; tiap "colekan" dari server berarti
// "tanyakan keadaan room sekarang". Selama tersambung, pertanyaan berkala hanya jaring pengaman (tiap 4–5 dtk);
// kalau Realtime tidak tersambung, browser bertanya tiap ±1 dtk seperti sebelumnya.
// Pertandingan persahabatan: save pemain tidak berubah (tanpa trofi, uang, jatah battle harian).
const ROOM_PIN_KEY = 'zootoss-room-pin'; // sessionStorage: supaya reload di tengah battle teman langsung melanjutkan
let room = null;      // room yang sedang diikuti: { pin, view, got, chatN, game, batches, pumping, moved, ... }
let roomClock = null; // interval hitung mundur giliran

const rememberRoomPin = (pin) => {
  try { if (pin) sessionStorage.setItem(ROOM_PIN_KEY, pin); else sessionStorage.removeItem(ROOM_PIN_KEY); } catch { /* storage diblokir */ }
};
const foeName = () => room?.view?.foe?.name || 'your friend';

/** Mulai mengikuti room (baru dibuat, baru dimasuki, atau dilanjutkan setelah reload). */
function setRoom(view) {
  stopRoom();
  room = {
    pin: view.pin, view, got: view.seq, chatN: 0, game: view.game, batches: [], pumping: false, moved: false, snap: false,
    alive: true, timer: 0, fresh: true, muted: false, unread: 0, chatAt: 0, finalGame: null,
    asking: false, askAgain: false, deadlineTimer: 0, push: null,
  };
  rememberRoomPin(view.pin);
  bhEl('chat-log').replaceChildren();
  bhEl('chat-dot').classList.add('hidden');
  bhEl('chat-mute').textContent = 'Mute';
  onRoomView(view);
  if (room) { room.fresh = false; startRoomPush(room); pollRoom(); }
}

function stopRoom() {
  if (room) {
    room.alive = false;
    clearTimeout(room.timer);
    clearTimeout(room.deadlineTimer);
    room.push?.stop?.();
  }
  room = null;
  rememberRoomPin(null);
}

/** Dengarkan colekan Realtime room ini: tiap colekan = tanyakan keadaan room ke server sekarang juga. */
function startRoomPush(r) {
  if (r.push || !r.view.topic) return; // room tanpa topik (dibuat sebelum 0.27.0): tanya berkala saja
  r.push = { live: false, stop: null, pokes: 0, broken: false };
  cloud.listenTopic(r.view.topic, (p) => {
    if (!r.alive) return;
    r.push.pokes += 1;
    r.push.broken = false;
    // Colekan akibat permintaan sendiri: jawabannya sudah berisi keadaan terbaru
    if (p?.by !== (r.view.host ? 0 : 1)) nudgeRoom(r);
  }, (live) => {
    if (!r.alive) return;
    const was = r.push.live;
    r.push.live = live;
    if (live && !was) nudgeRoom(r); // baru (kembali) tersambung: mungkin ada kabar yang terlewat
  }).then((stop) => { if (r.alive) r.push.stop = stop; else stop(); }).catch(() => { /* tanya berkala tetap jalan */ });
}

/** Jumlah colekan yang sudah diterima; dicatat SEBELUM mengirim aksi sendiri (lihat expectOwnPoke). */
const pokesSeen = (r) => r?.push?.pokes ?? 0;

/**
 * Uji saluran colekan: aksi sendiri (pilih jurus, chat) selalu membuat server mengirim colekan ke topik room, yang
 * juga sampai ke pengirimnya. Kalau sampai 2,5 dtk setelah aksi itu dijawab tidak ada colekan baru, saluran itu tidak
 * bisa diandalkan: kembali bertanya tiap detik (colekan berikutnya yang sampai memulihkannya).
 * before = pokesSeen(r) sebelum aksi dikirim: server mengirim colekan sebelum menjawab, jadi colekan itu biasanya
 * sudah sampai saat jawabannya diterima (0.27.0 menghitung dari saat jawaban diterima dan selalu merasa "tidak ada").
 */
function expectOwnPoke(r, before) {
  if (!r?.alive || !r.push?.live || r.push.pokes > before) return;
  setTimeout(() => {
    if (!r.alive || !r.push || r.push.pokes > before) return;
    r.push.broken = true;
    if (!r.asking) pollRoom();
  }, 2500);
}

/** Tanyakan keadaan room sekarang juga (dicolek, atau waktu giliran habis). Satu permintaan pada satu waktu. */
function nudgeRoom(r = room) {
  if (!r?.alive) return;
  if (r.asking) { r.askAgain = true; return; }
  clearTimeout(r.timer);
  askRoom(r);
}

async function askRoom(r) {
  if (!r.alive || r.asking) return;
  r.asking = true;
  try {
    const out = await client.query('roomState', { pin: r.pin, seq: r.got, chatN: r.chatN });
    if (r.alive) onRoomView(out.room);
  } catch (err) {
    if (r.alive && err?.code === 'room_not_found') { r.asking = false; roomGone(); return; }
    // jaringan putus / terlalu cepat: dicoba lagi di putaran berikutnya
  }
  r.asking = false;
  if (!r.alive) return;
  if (r.askAgain) { r.askAgain = false; askRoom(r); return; }
  pollRoom();
}

/** Lepas room dan beri tahu server (room yang menunggu dibatalkan / menyerah / pamit setelah selesai). */
function dropRoom() {
  const r = room;
  stopRoom();
  if (r) client.query('roomLeave', { pin: r.pin }).catch(() => {});
}

/** Pertanyaan berkala berikutnya. Tersambung ke Realtime = jarang (jaring pengaman + tanda "masih di sini"). */
function pollRoom() {
  const r = room;
  if (!r?.alive) return;
  clearTimeout(r.timer);
  const playing = r.view.status === 'playing';
  const pushed = r.push?.live && !r.push.broken && r.view.push !== false; // kabar datang lewat colekan
  const wait = pushed ? (playing ? 4000 : 5000) : (playing ? 1000 : 1500);
  r.timer = setTimeout(() => askRoom(r), wait);
}

/** Room sudah tidak ada di server (kedaluwarsa, atau kedua pemain sudah keluar). */
function roomGone() {
  const inBattle = Boolean(bt?.room);
  stopRoom();
  showNotice(inBattle ? 'THE ROOM WAS CLOSED' : 'YOUR ROOM EXPIRED · CREATE A NEW ONE');
  if (inBattle) exitBattle();
  else renderFriend();
}

/** Game sedang bisa dipindah ke arena? (lemparan terbang, gacha, dialog konfirmasi ditunggu dulu) */
function roomFreeToEnter() {
  if (world.isThrowing || isGachaSpinning || isShown('#gacha-overlay') || confirmResolve || trainingPending) return false;
  if (cineMode === 'training') { togglePullUp(); return false; }
  if (cineMode === 'biome') exitCinematic();
  return true;
}

/** Keadaan room terbaru dari server (jawaban roomState / roomMove / roomChat / …). */
function onRoomView(view) {
  const r = room;
  if (!r?.alive || !view || view.pin !== r.pin) return;
  if (view.game < r.view.game || (view.game === r.view.game && view.seq < r.view.seq)) return; // jawaban lama yang terlambat
  r.view = view;
  // Waktu giliran habis: server menghitung giliran saat ada yang bertanya sesudah batas waktu (+1,5 dtk kelonggaran),
  // jadi browser bertanya tepat saat itu, tidak menunggu pertanyaan berkala berikutnya
  clearTimeout(r.deadlineTimer);
  if (view.status === 'playing' && view.deadline) {
    const ms = view.deadline - client.now() + 1700;
    if (ms > 0 && ms < 15 * 60_000) r.deadlineTimer = setTimeout(() => nudgeRoom(r), ms);
  }
  for (const c of view.chat) if (c.n > r.chatN) { r.chatN = c.n; showRoomChat(c); }
  if (view.status === 'waiting') { renderFriend(); return; }
  if (!bt) {
    if (roomFreeToEnter()) enterRoomBattle(view); // kalau belum bisa: dicoba lagi di jawaban berikutnya
    return;
  }
  if (!bt.room) return;
  if (view.game !== r.game) { restartRoomBattle(view); return; }
  for (const b of view.events) {
    if (b.seq <= r.got) continue;
    r.got = b.seq;
    if (b.game === r.game) r.batches.push(b);
  }
  if (view.seq > r.got) { r.got = view.seq; r.batches = []; r.snap = true; } // tertinggal jauh: langsung ke keadaan terbaru
  pumpRoom();
}

function enterRoomBattle(view) {
  const r = room;
  Object.assign(r, { game: view.game, got: view.seq, batches: [], snap: false, moved: view.moved[0], finalGame: null });
  enterBattle(view.live, { room: true });
  if (!r.fresh && view.host) showNotice(`${String(view.foe?.name || 'FRIEND').toUpperCase()} JOINED · BATTLE!`);
  clearInterval(roomClock);
  roomClock = setInterval(tickRoomClock, 250);
  if (view.status === 'over') showRoomFinal(view);
  else roomPrompt();
  renderBattleHud();
}

/** Main lagi (kedua pemain menekan Rematch): battle baru di room yang sama. */
function restartRoomBattle(view) {
  const r = room;
  Object.assign(r, { game: view.game, got: view.seq, batches: [], snap: false, moved: view.moved[0], finalGame: null });
  bt.live = structuredClone(view.live);
  bt.over = false;
  bt.busy = false;
  bt.resultShown = false;
  bt.intro = false; // rematch langsung ke giliran pertama (tanpa intro); jangan sampai wheel tetap terkunci
  cine.reset();
  document.querySelector('#battle-hud').classList.remove('is-over');
  bhEl('result').classList.add('hidden');
  closeSwitch();
  world.battleStage.start(unitOf(0), unitOf(1));
  sfx.playPop();
  showNotice('REMATCH!');
  roomPrompt();
  renderBattleHud();
}

/** Putar giliran yang sudah dihitung server satu per satu, lalu samakan dengan keadaan server. */
async function pumpRoom() {
  const r = room;
  if (!r?.alive || !bt?.room || r.pumping) return;
  r.pumping = true;
  try {
    while (r.alive && bt?.room && r.batches.length) {
      const b = r.batches.shift();
      bt.busy = true;
      closeSwitch();
      renderBattleHud();
      await playBattleEvents(b.ev);
      if (bt) bt.busy = false;
    }
    if (!r.alive || !bt?.room) return;
    const v = r.view;
    if (v.game !== r.game || v.seq !== r.got) return;
    bt.live = structuredClone(v.live);
    if (r.snap) {
      r.snap = false;
      world.battleStage.start(unitOf(0), unitOf(1));
      [0, 1].forEach((side) => { if (unitOf(side).hp <= 0) world.battleStage.anim(side, 'out'); });
    }
    r.moved = v.moved[0] || Boolean(r.sending); // pilihan yang masih di jalan: tombol tetap terkunci
    if (v.status === 'over') showRoomFinal(v);
    else roomPrompt();
    renderBattleHud();
  } finally {
    r.pumping = false;
  }
}

/** Baris pesan di panel jurus: giliran siapa yang ditunggu. */
function roomPrompt() {
  if (!bt?.room || !room || bt.busy || bt.over) return;
  const v = room.view;
  if (room.moved) setBattleMsg(`Waiting for ${foeName()}…`);
  else if (!v.deadline) setBattleMsg(`Waiting for ${foeName()} to enter…`);
  else if (v.moved[1]) setBattleMsg(`${foeName()} is ready!`);
  else setBattleMsg('');
}

/** Hitung mundur giliran (jam server; lewat batas = AI memilihkan): cincin di sekeliling hub + detik di labelnya. */
function tickRoomClock() {
  const el = bhEl('timer');
  const v = room?.view;
  const on = Boolean(bt?.room && !bt.over && !bt.busy && v?.deadline);
  el.classList.toggle('hidden', !on);
  if (!on) return;
  const left = Math.max(0, (v.deadline - client.now()) / 1000);
  el.style.setProperty('--left', Math.min(1, left / TURN_SECONDS).toFixed(3));
  el.classList.toggle('is-low', left <= 5);
  bhEl('hub-tag').textContent = hubTag();
}

async function roomMove(move) {
  const r = room;
  if (!r?.alive || !bt?.room || bt.busy || bt.over || r.moved) return;
  r.moved = true;
  closeSwitch();
  renderBattleHud();
  roomPrompt();
  r.sending = true;
  const pokesBefore = pokesSeen(r);
  try {
    const out = await client.query('roomMove', { pin: r.pin, move, turn: bt.live.turn, seq: r.got, chatN: r.chatN });
    r.sending = false;
    expectOwnPoke(r, pokesBefore);
    if (r.alive) onRoomView(out.room);
  } catch (err) {
    r.sending = false;
    if (!r.alive || !bt?.room) return;
    if (err?.code === 'room_not_found') { roomGone(); return; }
    // stale_turn / already_moved / no_battle: giliran itu sudah dihitung; jawaban roomState berikutnya menyamakan
    if (!['stale_turn', 'already_moved', 'no_battle'].includes(err?.code)) { r.moved = false; showActionError(err); }
    renderBattleHud();
    roomPrompt();
  }
}

function showRoomFinal(v) {
  const r = room;
  if (!r || !bt?.room || !v.result) return;
  bt.over = true;
  const first = r.finalGame !== v.game;
  r.finalGame = v.game;
  const win = v.result.win;
  const foe = foeName();
  const why = {
    ko: win ? `You beat ${foe}!` : `${foe} won this one.`,
    timeout: 'Turn limit reached · the team with more HP left wins.',
    forfeit: win ? `${foe} gave up.` : 'You gave up.',
    left: win ? `${foe} left the battle.` : 'You were away for too long.',
  }[v.result.reason] || '';
  document.querySelector('#battle-hud').classList.add('is-over');
  bhEl('result').className = `zt-panel zt-bresult ${win ? 'is-win' : 'is-lose'}${bt.resultShown ? '' : ' hidden'}`;
  bhEl('result-title').textContent = win ? 'Victory!' : 'Defeat';
  bhEl('result-body').innerHTML = `<div class="zt-bresult__reward">${esc(why)}</div>
    <div class="zt-row__desc">Friendly match · no trophies, cash or daily battles used</div>`;
  const again = bhEl('rematch');
  again.classList.remove('hidden');
  again.disabled = Boolean(v.foe?.left || v.again[0]);
  again.textContent = v.foe?.left ? 'Friend left' : v.again[0] ? `Waiting for ${foe}…` : v.again[1] ? `${foe} wants a rematch!` : 'Rematch';
  bhEl('continue').textContent = 'Leave';
  if (!first) return;
  setBattleMsg(win ? 'You won!' : 'You lost');
  renderBattleHud();
  if (win) sfx.playLevelUp();
  playOutro(win, win ? 'Victory!' : 'Defeat', win ? 'Friend match' : 'Winner');
}

bhEl('rematch').onclick = async () => {
  const r = room;
  if (!r?.alive || !bt?.room || !bt.over) return;
  sfx.playPop();
  bhEl('rematch').disabled = true;
  try {
    const out = await client.query('roomRematch', { pin: r.pin, seq: r.got, chatN: r.chatN });
    if (r.alive) onRoomView(out.room);
  } catch (err) {
    if (r.alive && err?.code === 'room_not_found') { roomGone(); return; }
    showActionError(err);
    if (r.alive && bt?.room) showRoomFinal(r.view);
  }
};

/** Keluar dari battle teman. Masih bertarung = menyerah (ditanya dulu); sudah selesai = pamit. */
async function leaveRoomBattle() {
  if (!bt?.room) return;
  if (!bt.over) {
    const ok = await confirmDialog({
      title: 'Leave the battle?',
      html: `Leaving now gives this match to <b>${esc(foeName())}</b>.`,
      okLabel: 'Leave', cancelLabel: 'Keep fighting',
    });
    if (!ok || !bt?.room) return;
  }
  dropRoom();
  exitBattle();
}

// ----- Chat & stiker -----
/** Pesan / stiker masuk: baris di panel chat, dan balon di atas hewan pengirimnya. Selalu sebagai teks (textContent). */
function showRoomChat(c) {
  const r = room;
  if (!c.mine && r.muted) return;
  const sticker = c.k === 's' ? stickerById(c.v) : null;
  if (c.k === 's' && !sticker) return;
  const body = sticker ? sticker.emoji : String(c.v ?? '');
  const line = document.createElement('div');
  line.className = `zt-bchat__line${c.mine ? ' is-mine' : ''}${sticker ? ' is-sticker' : ''}`;
  const who = document.createElement('b');
  who.textContent = c.mine ? 'You' : foeName();
  const what = document.createElement('span');
  what.textContent = body;
  if (sticker) what.title = sticker.label;
  line.append(who, what);
  const logEl = bhEl('chat-log');
  logEl.append(line);
  while (logEl.children.length > CHAT_KEEP) logEl.firstChild.remove();
  logEl.scrollTop = logEl.scrollHeight;
  if (r.fresh) return; // riwayat saat room dilanjutkan: tanpa balon / tanda pesan baru
  if (bt?.room) roomBubble(c.mine ? 0 : 1, body, Boolean(sticker));
  if (!c.mine && bhEl('chat').classList.contains('hidden')) {
    r.unread += 1;
    bhEl('chat-dot').classList.remove('hidden');
    sfx.playPop();
  }
}

/** Balon chat di atas petarung sisi itu (satu balon per sisi; yang lama diganti). */
function roomBubble(side, text, sticker) {
  const p = world.battleScreenPos(side, { rest: true });
  if (!p) return;
  const layer = bhEl('float');
  layer.querySelectorAll(`.zt-bbubble[data-side="${side}"]`).forEach((el) => el.remove());
  const el = document.createElement('div');
  el.className = `zt-bbubble${sticker ? ' is-sticker' : ''}`;
  el.dataset.side = String(side);
  el.textContent = text;
  layer.appendChild(el);
  placeBubble(el, layer, side, p, sticker);
  setTimeout(() => el.remove(), 3600);
}

/**
 * Tempat balon chat (left/top elemen = titik tengah-bawah balon, lihat .zt-bbubble di style.css). Dicoba berurutan:
 *  1. di atas hewan pengirimnya, utuh di dalam layar;
 *  2. kalau di sana menutupi kartu nama/HP di bagian atas layar (HP tegak: kartu lawan tepat di atas kedua hewan):
 *     di samping kartu itu. Balon lawan selalu boleh; balon sendiri hanya kalau ekornya masih menunjuk hewannya;
 *  3. selain itu di bawah kartu, dan balon sendiri digeser menjauh dari hewan lawan.
 * Kartu di bagian bawah layar: balon naik ke atasnya.
 */
function placeBubble(el, layer, side, p, sticker) {
  const GAP = 8, TAIL = 10, RISE = 14; // GAP > letupan balon (3% × lebar maks 200px); RISE: balon naik pelan selama tampil
  const box = layer.getBoundingClientRect();
  const W = layer.clientWidth;
  const cards = [...document.querySelectorAll('#battle-hud .zt-bcard')].map((c) => {
    const r = c.getBoundingClientRect();
    return { l: r.left - box.left, r: r.right - box.left, t: r.top - box.top, b: r.bottom - box.top };
  });
  const isTop = (c) => c.t <= box.height / 2;
  let s = { w: el.offsetWidth, h: el.offsetHeight }; // ukuran tata letak: tidak ikut animasi scale
  const clampX = (x) => Math.max(s.w / 2 + GAP, Math.min(W - s.w / 2 - GAP, x));
  const above = () => Math.max(s.h + GAP + RISE, p.y - 26); // tidak terpotong tepi atas layar
  const spans = (cx, c) => cx - s.w / 2 < c.r + GAP && cx + s.w / 2 > c.l - GAP;
  const blockers = (cx, bottom) => cards.filter((c) => spans(cx, c) && bottom - s.h - RISE < c.b + GAP && bottom + TAIL > c.t - GAP);
  let cx = clampX(p.x);
  let bottom = above();
  let over = false; // balon menimpa hewannya sendiri: ekor disembunyikan
  const hit = blockers(cx, bottom);
  const card = hit.find(isTop);
  if (hit.length && !card) {
    bottom = Math.max(s.h + GAP + RISE, Math.min(...hit.map((c) => c.t)) - GAP - TAIL);
  } else if (card) {
    const right = W - GAP - (card.r + GAP), left = card.l - 2 * GAP;
    const room = Math.max(right, left);
    let beside = false;
    if (room >= (sticker ? 72 : 96)) {
      if (room < s.w) { el.style.maxWidth = `${Math.floor(room)}px`; s = { w: el.offsetWidth, h: el.offsetHeight }; }
      const bx = right >= left ? card.r + GAP + s.w / 2 : card.l - GAP - s.w / 2;
      const pointsAtAnimal = Math.abs(p.x - bx) <= s.w / 2 - 16;
      if ((side === 1 || pointsAtAnimal) && !blockers(bx, above()).length) { cx = bx; bottom = above(); beside = true; }
      else if (el.style.maxWidth) { el.style.maxWidth = ''; s = { w: el.offsetWidth, h: el.offsetHeight }; }
    }
    if (!beside) {
      cx = clampX(p.x);
      const other = side === 0 ? world.battleScreenPos(1, { rest: true }) : null;
      if (other) cx = clampX(Math.min(cx, other.x - 34 - s.w / 2));
      const under = cards.filter((c) => isTop(c) && spans(cx, c));
      bottom = Math.max(card.b, ...under.map((c) => c.b)) + GAP + RISE + s.h;
      over = bottom > p.y - 8;
    }
  }
  // Dua balon sekaligus: geser ke samping balon sisi lain, atau turun ke bawahnya, selama tidak menutupi kartu
  const o = layer.querySelector(`.zt-bbubble[data-side="${1 - side}"]`);
  if (o) {
    const ox = parseFloat(o.style.left), ob = parseFloat(o.style.top), ow = o.offsetWidth, oh = o.offsetHeight;
    const touches = (x, b) => x - s.w / 2 < ox + ow / 2 + GAP && x + s.w / 2 > ox - ow / 2 - GAP && b - s.h < ob + TAIL && b + TAIL > ob - oh;
    if (touches(cx, bottom)) {
      const nx = clampX(cx <= ox ? ox - ow / 2 - GAP - s.w / 2 : ox + ow / 2 + GAP + s.w / 2);
      const nb = ob + TAIL + GAP + RISE + s.h;
      if (!touches(nx, bottom) && !blockers(nx, bottom).length) cx = nx;
      else if (!blockers(cx, nb).length) { bottom = nb; over = bottom > p.y - 8; }
    }
  }
  // Apa pun hasilnya, balon utuh di dalam layar (bawah: di atas tepi layar; atas: tetap muat saat naik pelan)
  bottom = Math.min(box.height - GAP, Math.max(s.h + GAP + RISE, bottom));
  el.style.left = `${cx}px`;
  el.style.top = `${bottom}px`;
  const reach = Math.max(0, s.w / 2 - 16);
  el.style.setProperty('--tail', `${Math.max(-reach, Math.min(reach, p.x - cx))}px`);
  el.classList.toggle('is-over', over);
}

/** Kirim chat ({ text }) atau stiker ({ sticker }). @returns {boolean} false kalau terlalu cepat / tidak ada teman */
function sendRoomChat(payload) {
  const r = room;
  if (!r?.alive || !r.view.foe || Date.now() - r.chatAt < CHAT_GAP_MS) return false;
  r.chatAt = Date.now();
  const pokesBefore = pokesSeen(r);
  client.query('roomChat', { pin: r.pin, ...payload, seq: r.got, chatN: r.chatN })
    .then((out) => { expectOwnPoke(r, pokesBefore); if (r.alive) onRoomView(out.room); })
    .catch((err) => {
      if (r.alive && err?.code === 'room_not_found') roomGone();
      else if (err?.code !== 'too_fast') showActionError(err);
    });
  return true;
}

function toggleRoomChat(open = bhEl('chat').classList.contains('hidden')) {
  bhEl('chat').classList.toggle('hidden', !open);
  if (!open) { bhEl('chat-input').blur(); return; }
  if (room) room.unread = 0;
  bhEl('chat-dot').classList.add('hidden');
  const logEl = bhEl('chat-log');
  logEl.scrollTop = logEl.scrollHeight;
  if (!isTouchUI) bhEl('chat-input').focus(); // HP: keyboard baru muncul saat kolomnya disentuh
}

bhEl('chat-stickers').innerHTML = STICKERS
  .map((s) => `<button type="button" class="zt-bchat__sticker" data-sticker="${s.id}" title="${esc(s.label)}" aria-label="${esc(s.label)}">${s.emoji}</button>`).join('');
bhEl('chat-stickers').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sticker]');
  if (b && sendRoomChat({ sticker: b.dataset.sticker })) sfx.playPop();
});
bhEl('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = bhEl('chat-input');
  const text = cleanChat(input.value);
  if (text && sendRoomChat({ text })) input.value = '';
});
// Esc di kolom chat hanya menutup chat (bukan dialog menyerah)
bhEl('chat-input').addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.stopPropagation();
  toggleRoomChat(false);
});
bhEl('chat-btn').onclick = () => { sfx.playPop(); toggleRoomChat(); };
bhEl('chat-close').onclick = () => { sfx.playPop(); toggleRoomChat(false); };
bhEl('chat-mute').onclick = () => {
  if (!room) return;
  sfx.playPop();
  room.muted = !room.muted;
  bhEl('chat-mute').textContent = room.muted ? 'Unmute' : 'Mute';
  showNotice(room.muted ? `MESSAGES FROM ${foeName().toUpperCase()} ARE HIDDEN` : 'CHAT IS ON AGAIN');
};

// ----- Modal Battle: "Play with a friend" -----
/** Bagian room di modal Battle. Hanya digambar ulang saat keadaannya berubah (kolom PIN tidak boleh kehilangan ketikan). */
function renderFriend() {
  const box = document.querySelector('#bt-friend');
  const v = room?.view;
  const waiting = v?.status === 'waiting';
  const key = !ONLINE ? 'local' : waiting ? `wait:${v.pin}` : 'idle';
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  if (!ONLINE) {
    box.innerHTML = '<div class="zt-row__desc">Needs the online game (Hard mode with cloud save).</div>';
    return;
  }
  if (waiting) {
    box.innerHTML = `
      <div class="zt-friend__wait">
        <div class="zt-friend__label">Room PIN</div>
        <div id="fr-pin-show" class="zt-title zt-friend__pin">${esc(formatPin(v.pin))}</div>
        <div class="zt-row__desc">Share it. The battle starts when your friend joins.</div>
        <div class="zt-friend__row">
          <button id="fr-copy" class="zt-btn zt-btn--primary zt-btn--sm">Copy PIN</button>
          <button id="fr-cancel" class="zt-btn zt-btn--plain zt-btn--sm">Cancel room</button>
        </div>
      </div>`;
    box.querySelector('#fr-copy').onclick = async () => {
      sfx.playPop();
      try { await navigator.clipboard.writeText(v.pin); showNotice('PIN COPIED'); } catch { showNotice(`ROOM PIN: ${formatPin(v.pin)}`); }
    };
    box.querySelector('#fr-cancel').onclick = () => { sfx.playPop(); dropRoom(); renderFriend(); };
    return;
  }
  box.innerHTML = `
    <button id="fr-create" class="zt-btn zt-btn--accent">Create room</button>
    <div class="zt-friend__or">or join</div>
    <div class="zt-friend__row">
      <input id="fr-pin" class="zt-friend__input" inputmode="numeric" maxlength="7" placeholder="Friend's PIN" autocomplete="off" aria-label="Room PIN">
      <button id="fr-join" class="zt-btn zt-btn--primary">Join</button>
    </div>`;
  const pinInput = box.querySelector('#fr-pin');
  pinInput.oninput = () => { pinInput.value = cleanPin(pinInput.value); };
  pinInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); joinRoom(); } };
  box.querySelector('#fr-create').onclick = () => createRoom();
  box.querySelector('#fr-join').onclick = () => joinRoom();
}

/** Buat / masuk room dengan tim yang sedang disusun. */
async function openRoom(action, params, btn) {
  if (bt || room) return;
  const uids = currentTeam();
  if (!uids.length) { showNotice(ACTION_ERROR_TEXT.no_team); return; }
  clearTimeout(btSaveTimer);
  sfx.playPop();
  btn.disabled = true;
  try {
    const out = await client.query(action, { ...params, uids });
    if (!bt && !room) setRoom(out.room);
  } catch (err) {
    showActionError(err);
  }
  btn.disabled = false;
}
const createRoom = () => openRoom('roomCreate', {}, document.querySelector('#fr-create'));
function joinRoom() {
  const pin = cleanPin(document.querySelector('#fr-pin')?.value);
  if (!isPin(pin)) { showNotice(ACTION_ERROR_TEXT.bad_pin); return; }
  openRoom('roomJoin', { pin }, document.querySelector('#fr-join'));
}

/** Setelah reload: room yang tadi diikuti dilanjutkan (battle teman langsung kembali ke arena). */
async function resumeRoom() {
  if (!ONLINE || room || bt) return;
  let pin = null;
  try { pin = sessionStorage.getItem(ROOM_PIN_KEY); } catch { /* storage diblokir */ }
  if (!isPin(pin)) return;
  try {
    const out = await client.query('roomState', { pin });
    if (out.room && out.room.status !== 'over' && !room && !bt) setRoom(out.room);
    else rememberRoomPin(null);
  } catch (err) {
    if (err?.code) rememberRoomPin(null); // room sudah tidak ada; jaringan putus = dicoba lagi saat reload berikutnya
  }
}
/**
 * Mint NFT Champion: server memeriksa syarat & menandatangani voucher untuk wallet akun ini, pemain mengirim
 * transaksinya sendiri (gas Base Sepolia), lalu server mencatat token id dari kontrak.
 */
async function mintChampionNft(uid, btn) {
  if (uid === undefined) return;
  if (!ONLINE && (IS_DEMO_MODE || IS_DEV_MODE)) {
    if (!state.nftTokens[uid]) {
      const code = String(Math.floor(1000 + Math.random() * 9000));
      state.nftTokens[uid] = `DEMO-${code}`;
      state.save();
    }
    sfx.playLevelUp();
    confetti({ particleCount: 100, spread: 75, origin: { y: 0.5 } });
    showNotice('PREVIEW · CHAMPION NFT MINTED (LIVE ON-CHAIN IN HARD MODE)');
    renderBattle();
    return;
  }
  const block = web3CreditBlocker();
  if (block === 'signin') {
    const ok = await confirmDialog({
      title: 'Sign in with your wallet',
      html: 'Champion NFTs are minted to the wallet your account is <b>signed in with</b>.<br><br>Sign in first, then mint.',
      okLabel: 'Sign in with Wallet', okClass: 'zt-btn--primary', cancelLabel: 'Not now',
    });
    if (ok) signInWallet();
    return;
  }
  if (!web3Manager.account && !(await web3Manager.connectWallet())) return;
  if (web3CreditBlocker() === 'mismatch') {
    showNotice(`SWITCH METAMASK TO ${shortAddr(cloud.user.wallet)} (YOUR SIGNED-IN WALLET)`);
    return;
  }
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Minting…'; }
  try {
    let voucher;
    try {
      voucher = await client.act('nftVoucher', { uid });
    } catch (err) {
      showActionError(err);
      if (err?.code === 'already_minted') play('nftSync', { uid }, { quiet: true });
      return;
    }
    let tx;
    try {
      tx = await web3Manager.mintChampion(voucher);
    } catch (err) {
      console.warn('[web3] mint failed', err);
      showNotice(MINT_ERROR_TEXT[err.reason] || 'MINT FAILED');
      return;
    }
    if (!tx) return;
    sfx.playLevelUp();
    confetti({ particleCount: 120, spread: 80, origin: { y: 0.5 } });
    showNotice('CHAMPION NFT MINTED!');
    // Token id dibaca server dari kontrak (node RPC bisa telat sebentar setelah konfirmasi)
    for (let i = 0; i < 4; i++) {
      const s = await play('nftSync', { uid }, { quiet: true });
      if (s?.tokenId) break;
      await wait(2500);
    }
  } finally {
    if (btn?.isConnected) { btn.disabled = false; btn.textContent = label; }
    renderBattle();
  }
}

// ---------- Leaderboard global (sejak 0.19.0) ----------
// Sejak 0.21.0 ditulis server game dari progres di server (tidak bisa dikirim dari browser). Hanya mode online.
// SQL: supabase/migrations/20261205130000_leaderboard_errors_cleanup.sql. Tanpa SQL itu bagian ini disembunyikan.
const NICK_KEY = 'zootoss-nickname'; // nama lama (0.19–0.20) di localStorage, dipindah ke server saat tersambung
const LB_UNIT = { catches: '', rebirths: '×', achievements: '★', trophies: ' 🏆' };
let lbBoard = 'catches';
function readNick() { try { return localStorage.getItem(NICK_KEY) || ''; } catch { return ''; } }
async function renderLeaderboard() {
  const box = document.querySelector('#lb-global');
  if (!ONLINE) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const note = document.querySelector('#lb-global-note');
  const list = document.querySelector('#lb-list');
  document.querySelectorAll('#lb-tabs [data-board]').forEach(b => b.classList.toggle('is-on', b.dataset.board === lbBoard));
  const nameInput = document.querySelector('#lb-name');
  if (document.activeElement !== nameInput) nameInput.value = state.nickname || '';
  if (!cloud.user || !serverReady) { note.textContent = 'Connecting…'; list.innerHTML = ''; return; }
  note.textContent = 'Loading…';
  const board = lbBoard;
  const rows = await cloud.getLeaderboard(board, 20);
  if (board !== lbBoard) return; // tab sudah diganti saat menunggu
  if (rows === null) {
    const available = board === 'trophies' ? cloud.trophyBoardAvailable : cloud.leaderboardAvailable;
    note.textContent = available ? 'Leaderboard is offline right now' : 'Leaderboard is not set up yet';
    list.innerHTML = '';
    return;
  }
  note.textContent = 'Top 20 · checked by the server';
  list.innerHTML = rows.length
    ? rows.map(r => `<li class="zt-lb__row ${r.is_me ? 'is-me' : ''}">
        <span class="zt-lb__rank">#${Number(r.rank)}</span>
        <span class="zt-lb__name">${esc(r.name)}${r.is_me ? ' <b>(you)</b>' : ''}</span>
        <span class="zt-lb__value">${formatNum(Number(r.value))}${LB_UNIT[board] || ''}</span></li>`).join('')
    : '<li class="zt-row__desc zt-lb__empty">No scores yet. Be the first!</li>';
}
document.querySelectorAll('#lb-tabs [data-board]').forEach(b => {
  b.onclick = () => { sfx.playPop(); lbBoard = b.dataset.board; renderLeaderboard(); };
});
document.querySelector('#lb-name-save').onclick = async () => {
  const name = document.querySelector('#lb-name').value.trim();
  if (!NICK_RE.test(name)) { showNotice(ACTION_ERROR_TEXT.bad_name); return; }
  if (!(await play('setName', { name }))) return;
  sfx.playPop();
  showNotice('NAME SAVED');
  renderLeaderboard();
};
const openRecords = () => { updateRankModal(); renderLeaderboard(); };

// Angka terbang kecil di atas statistik saat pembayaran per menit masuk
function payoutFly(sel, text) {
  const host = document.querySelector(sel)?.closest('.zt-stat');
  if (!host) return;
  const f = document.createElement('span');
  f.className = 'zt-payfly';
  f.textContent = text;
  host.appendChild(f);
  setTimeout(() => f.remove(), 1400);
}
function payoutFlyCine(text) {
  const host = document.querySelector('#cine-info');
  if (!host) return;
  const f = document.createElement('span');
  f.className = 'zt-payfly zt-payfly--cine';
  f.textContent = text;
  host.appendChild(f);
  setTimeout(() => f.remove(), 1400);
}



// Loop pasif. Uang & Power dikumpulkan per detik, tapi DIBAYAR sekali per menit (gameActions.settle, dari waktu
// yang benar-benar lewat, maks 120 dtk sekaligus). Mode online: perkiraan tampilan dengan jam server; angka resmi
// datang dari server di tiap aksi & detak 30 dtk. Mode lokal: pembayaran sungguhan, disimpan di localStorage.
setInterval(() => {
  if (ONLINE && !serverReady) return;
  const paid = client.predict();
  if (paid.power > 0) {
    setStat('#hud-power', formatNum(state.power));
    payoutFly('#hud-power', `+${formatNum(paid.power)}`);
    payoutFlyCine(`+${formatNum(paid.power)} POWER!`);
    sfx.playLevelUp();
  }
  if (state.isTraining) updateCineInfo();
  const cps = state.getCurrentCps();
  if (paid.income > 0) {
    setStat('#hud-money', `$${formatNum(state.money)}`);
    payoutFly('#hud-money', `+$${formatNum(paid.income)}`);
    sfx.playCoins();
    checkAchievements(); // total penghasilan bisa membuka achievement
    if (!document.querySelector('#modal-food').classList.contains('hidden')) renderFoodBagModal(); // harga ikut berubah saat uang cukup
  }  const pb = document.querySelector('#hud-paybar');
  if (pb) {
    if (state.incomeTick === 0) {
      pb.style.transition = 'none';
      pb.style.width = '0%';
      void pb.offsetWidth;
      pb.style.transition = '';
    } else {
      pb.style.width = `${cps > 0 ? (state.incomeTick / PAYOUT_SECONDS) * 100 : 0}%`;
    }
  }
  document.querySelector('.zt-stat--income')?.setAttribute('title', cps > 0
    ? `Next payout +$${formatNum(state.incomePending)} in ${Math.max(0, Math.ceil(PAYOUT_SECONDS - state.incomeTick))}s` : 'Paid once a minute');
  updateDots();
}, 1000);

updateUI();

// ---------- Dev Mode (?mode=dev) & Demo Mode (?mode=demo) ----------
const STATION_TELEPORTS = {
  throw: () => world.teleport(0, -10, 0),
  gym: () => world.teleport(LAYOUT.gym[0], LAYOUT.gym[1] + 5, Math.PI),
  shop: () => world.teleport(LAYOUT.shop[0], LAYOUT.shop[1] + 5, Math.PI),
  pen: () => world.teleport(0, LAYOUT.penGateZ + 5, Math.PI),
  battle: () => world.teleport(ARENA.x, ARENA.z + 20, Math.PI),
};
function teleportStation(id, { keepTraining = false } = {}) {
  if (world.inBattle) return;
  if (state.isTraining && !keepTraining) togglePullUp();
  if (cineMode && !(keepTraining && state.isTraining)) hideCinematic();
  const fn = STATION_TELEPORTS[id];
  if (fn) fn();
}
function syncModeWorld() {
  world.setPenSize(state.maxBaseSlots);
  world.updatePlotAnimals(state.inventory);
  world.updateEquippedPets(state.inventory, state.equippedPets);
  world.setSkin(state.equippedSkin);
}
function refreshModeUI() {
  updateUI();
  if (!document.querySelector('#modal-plot')?.classList.contains('hidden')) renderPlotAnimals();
  if (!document.querySelector('#modal-battle')?.classList.contains('hidden')) renderBattle();
  if (!document.querySelector('#modal-food')?.classList.contains('hidden')) renderFoodBagModal();
}

var devToolsHandle = null;
if (IS_DEV_MODE) {
  devToolsHandle = createDevMode({
    state,
    world,
    sfx,
    isTouch: isTouchUI,
    refreshAll: refreshModeUI,
    syncWorld: syncModeWorld,
    teleportStation,
    triggerPayout: () => {
      const cps = state.getCurrentCps();
      if (cps > 0) {
        const pay = Math.floor(state.incomePending + cps * Math.max(0, PAYOUT_SECONDS - state.incomeTick) + 1e-6);
        if (pay > 0) {
          state.money += pay;
          state.totalEarned += pay;
          state.incomePending = 0;
          state.incomeTick = 0;
          payoutFly('#hud-money', `+$${formatNum(pay)}`);
          sfx.playCoins();
        }
      }
      if (state.isTraining) {
        const rate = state.getPullUpRate();
        const pwr = Math.floor(state.powerPending + rate * Math.max(0, PAYOUT_SECONDS - state.powerTick) + 1e-6);
        if (pwr > 0) {
          state.power += pwr;
          state.powerPending = 0;
          state.powerTick = 0;
          payoutFly('#hud-power', `+${formatNum(pwr)}`);
          payoutFlyCine(`+${formatNum(pwr)} POWER!`);
          sfx.playLevelUp();
        }
      }
      state.save();
      refreshModeUI();
    },
    showNotice,
    switchMode,
  });
  document.querySelector('#btn-dev-cheats')?.addEventListener('click', () => {
    sfx.playPop();
    devToolsHandle.toggle();
  });
}

if (IS_DEMO_MODE) {
  createDemoMode({
    state,
    sfx,
    isTouch: isTouchUI,
    // tujuan tiap langkah (x, z dunia): panah di atasnya; "sudah sampai" = di dalam radius stasiunnya
    places: { throw: [0, LAYOUT.throwZone.spotZ], gym: LAYOUT.gym, battle: [ARENA.x, ARENA.z] },
    refreshAll: refreshModeUI,
    syncWorld: syncModeWorld,
    isInBattle: () => Boolean(world.inBattle),
    isThrowing: () => Boolean(world.isThrowing || throwPending),
    isCardOpen: () => isShown('#modal-card'),
    atPlace: (id) => {
      const st = world.worldStations.find((x) => x.id === id);
      return Boolean(st && world.avatar.position.distanceTo(st.pos) <= st.radius);
    },
    setMarker: (x, z) => world.setGuideMarker(x, z),
    teleportStart: () => world.teleport(LAYOUT.start[0], LAYOUT.start[1], 0),
    exitThrow: () => { if (cineMode === 'throw') exitThrowMode(); },
    stopTraining: () => { if (state.isTraining) togglePullUp(); },
    // Latihan demo dipersingkat: Power langsung naik ke target, dengan angka melayang seperti gaji latihan biasa
    trainBoost: (target) => {
      const gain = Math.max(0, target - state.power);
      state.power = Math.max(state.power, target);
      state.save();
      payoutFly('#hud-power', `+${formatNum(gain)}`);
      sfx.playLevelUp();
      refreshModeUI();
    },
    closeAllModals: () => { MODALS.forEach((id) => closeModal(id, true)); if (isShown('#modal-card')) closeCardView(true); syncModalState(); },
    switchMode,
    setRig: setDemoRig,
  });
}
