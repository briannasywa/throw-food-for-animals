// Zoo Toss — sinematik battle (0.28.0, A3): intro "siapa vs siapa" + line up kedua tim, dan outro juara dengan kartu tim.
// Keduanya bisa di-Skip (tombol, Space / Enter / Esc). Kamera & hewan 3D lewat world (robloxSeamlessWorld.js) dan
// world.battleStage (battleStage.js); anchor stadion (jalur kamera intro, posisi line up) dari battleArena.js (Paket A).
// Desain disetujui AD lewat mockup art-direction/battle/battle-mockup-v1.html (tab Intro & Outro; outro pakai kartu, bukan podium).
import * as THREE from 'three';
import { sampleIntroCam, INTRO_DURATION, shotFor } from './battleArena.js';
import { fighterOf } from './battleRules.js';
import { glyph, elementIcon, mutName } from './battleIcons.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const fmt = (n) => Number(n || 0).toLocaleString('en-US');

// Waktu intro (ms). Kamera menyusuri jalur Paket A (3,6 dtk), VS di tengahnya, line up saat kamera tiba, lalu BATTLE!
const T = { vsIn: 700, vsSlam: 1150, vsOut: 2100, lineup: 2150, lineGap: 190, go: 4050, fighters: 4250, done: 4800 };
// Waktu outro (ms)
const O = { cards: 1300, cardGap: 140, result: 2700 };

/**
 * @param {object} ctx
 * @param {object} ctx.world  RobloxSeamlessWorld
 * @param {HTMLElement} ctx.hud  #battle-hud
 * @param {(id: string) => string} ctx.thumb  gambar kecil hewan / skin (getAnimalThumb)
 * @param {object} ctx.sfx
 * @param {Function} ctx.confetti
 */
export function createBattleCine({ world, hud, thumb, sfx, confetti }) {
  const reduce = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const root = document.createElement('div');
  root.className = 'zt-cin hidden';
  root.innerHTML = `
    <div class="zt-cin__lb t"></div><div class="zt-cin__lb b"></div>
    <div class="zt-cin__flash"></div>
    <div class="zt-cin__stage"></div>
    <button class="zt-cin__skip" type="button" aria-label="Skip">${glyph('skip')}<span>Skip</span></button>`;
  hud.appendChild(root);
  const stageEl = root.querySelector('.zt-cin__stage');
  const skipBtn = root.querySelector('.zt-cin__skip');

  let run = null; // { kind, timers, raf, finish, labels }
  let idleWaiters = [];

  const later = (ms, fn) => run.timers.push(setTimeout(fn, ms));
  const flash = () => { const f = root.querySelector('.zt-cin__flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); };
  const stamp = (text, cls) => {
    const el = document.createElement('div');
    el.className = `zt-stamp ${cls}`;
    el.textContent = text;
    stageEl.appendChild(el);
    requestAnimationFrame(() => el.classList.add('in'));
    return el;
  };
  const shake = () => {
    if (reduce()) return;
    root.classList.remove('s-shake'); void root.offsetWidth; root.classList.add('s-shake');
    world.battleShake(0.5);
  };

  function stopRun() {
    if (!run) return;
    run.timers.forEach(clearTimeout);
    cancelAnimationFrame(run.raf);
    clearInterval(run.loop);
    run = null;
  }

  function hide() {
    // Intro yang dipotong sinematik lain (mis. battle teman berakhir saat intro: outro langsung diputar) atau reset:
    // rapikan panggungnya & beri tahu pemanggil, seperti saat intro selesai. Tanpa ini hewan petarung tetap
    // tersembunyi, line up tetap berdiri, dan onDone tidak pernah dipanggil (bt.intro tetap true → wheel terkunci).
    if (run?.kind === 'intro' && !run.skipped) {
      const r = run;
      r.skipped = true;
      stopRun();
      r.abort?.();
    }
    stopRun();
    root.className = 'zt-cin hidden';
    stageEl.replaceChildren();
    hud.classList.remove('is-intro', 'is-outro');
    const ids = idleWaiters; idleWaiters = [];
    ids.forEach((r) => r());
  }

  /** Selesaikan sinematik yang sedang jalan langsung ke frame terakhirnya. */
  function skip() {
    if (!run) return;
    sfx.playPop();
    run.finish();
  }
  skipBtn.addEventListener('click', (e) => { e.stopPropagation(); skip(); });
  // Space / Enter / Esc = Skip selama sinematik (bukan saat mengetik di kolom chat)
  window.addEventListener('keydown', (e) => {
    if (!run || run.skipped || !['Escape', ' ', 'Enter'].includes(e.key)) return;
    if (e.target?.closest?.('input, textarea')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    skip();
  }, true);

  // ---------------------------------------------------------------- intro
  /**
   * @param {object} o
   * @param {object[][]} o.teams  hewan (unit) tiap sisi, indeks 0 = lead
   * @param {{ name: string, skin: string, trophies: number }} o.me
   * @param {{ name: string, trophies: number, bot: boolean, friend: boolean }} o.foe
   * @param {() => void} o.onDone  dipanggil saat intro selesai atau di-Skip (HUD & wheel muncul)
   */
  function intro({ teams, me, foe, onDone }) {
    hide();
    const stage = world.battleStage;
    stage.hideFighters();
    stage.showLineup(teams);
    hud.classList.add('is-intro');
    root.className = 'zt-cin is-intro';
    const t0 = performance.now();
    const pos = new THREE.Vector3(), look = new THREE.Vector3(), head = new THREE.Vector3();
    const shot = { pos, look };

    const meta = (f) => f.friend ? 'Friend match' : f.bot ? 'Wild team' : `${glyph('trophy', '#FFC21A')}<b>${fmt(f.trophies)}</b>`;
    const portrait = (skin, cls) => `<div class="zt-vs__kp ${cls}"><img src="${thumb(`skin_${skin || 'classic'}`)}" alt=""></div>`;
    stageEl.innerHTML = `
      <div class="zt-vs">
        <div class="zt-vs__side zt-vs__side--me">${portrait(me.skin, '')}<div class="zt-vs__who">${esc(me.name)}</div><div class="zt-vs__meta">${meta(me)}</div></div>
        <div class="zt-vs__side zt-vs__side--foe">${portrait('classic', foe.bot ? 'is-wild' : '')}<div class="zt-vs__who">${esc(foe.name)}</div><div class="zt-vs__meta">${meta(foe)}</div></div>
        <div class="zt-vs__mark">VS</div>
      </div>
      <div class="zt-lu"></div>`;
    const luEl = stageEl.querySelector('.zt-lu');
    const labels = [];
    teams.forEach((team, side) => team.slice(0, 3).forEach((u, i) => {
      const f = fighterOf(u);
      const el = document.createElement('div');
      el.className = `zt-lu__tag${i === 0 ? ' is-lead' : ''}${side ? ' is-foe' : ''}`;
      el.innerHTML = `${i === 0 ? '<span class="zt-lu__lead">Lead</span>' : ''}<span class="zt-lu__name">${elementIcon(f.element)}${mutName(f.name, f.mutation)}</span>`;
      luEl.appendChild(el);
      labels.push({ el, side, i, on: false });
    }));

    run = { kind: 'intro', timers: [], raf: 0, skipped: false };
    let camDone = false;
    const frame = () => {
      if (!run || run.kind !== 'intro') return;
      const t = (performance.now() - t0) / 1000;
      if (!camDone) {
        if (t <= INTRO_DURATION) {
          sampleIntroCam(t, pos, look);
          // layar potret: di ruas terakhir kamera mundur pelan-pelan supaya 6 hewan line up muat
          // (tidak di sepanjang jalur: di ruas tribun kiri kamera akan masuk ke tribun)
          const back = world.camera.aspect < 1 ? Math.min(2.2, 1 / Math.max(0.42, world.camera.aspect)) : 1;
          const w = THREE.MathUtils.smoothstep(t, INTRO_DURATION - 1, INTRO_DURATION);
          if (back > 1) pos.sub(look).multiplyScalar(1 + (back - 1) * w).add(look);
          world.setBattleShot(shot, { cut: true });
        } else {
          camDone = true;
          world.setBattleShot(shotFor('lineup', world.camera.aspect), { speed: 6 });
        }
      }
      // label nama di bawah kaki tiap hewan line up
      for (const lb of labels) {
        const p = lb.on && stage.lineupAnchor(lb.side, lb.i, head);
        const sp = p && world.battleScreenPoint(p);
        lb.el.classList.toggle('in', Boolean(sp));
        if (sp) lb.el.style.transform = `translate(${sp.x}px, ${sp.y}px) translate(-50%, -100%)`;
      }
      run.raf = requestAnimationFrame(frame);
    };
    run.raf = requestAnimationFrame(frame);

    const finish = () => {
      if (!run) return;
      run.skipped = true;
      stopRun();
      stage.clearLineup();
      stage.enterFighters();
      world.setBattleShot(null, { cut: true });
      hide();
      onDone?.();
    };
    run.finish = finish;
    run.abort = () => { // dipanggil hide() saat intro dipotong (lihat di sana)
      stage.clearLineup();
      stage.enterFighters();
      root.classList.remove('is-lb');
      onDone?.();
    };

    requestAnimationFrame(() => root.classList.add('is-lb'));
    sfx.playPop();
    later(T.vsIn, () => root.classList.add('s-vs'));
    later(T.vsSlam, () => { root.classList.add('s-vsmark'); flash(); shake(); sfx.playThrow?.(18); });
    later(T.vsOut, () => root.classList.remove('s-vs', 's-vsmark'));
    // hewan muncul bergantian: kita, lawan, kita, …
    const order = [];
    for (let i = 0; i < 3; i++) for (let side = 0; side < 2; side++) if (teams[side][i]) order.push([side, i]);
    order.forEach(([side, i], n) => later(T.lineup + n * T.lineGap, () => {
      stage.popLineup(side, i);
      sfx.playPop();
      const lb = labels.find((x) => x.side === side && x.i === i);
      if (lb) lb.on = true;
    }));
    later(T.go, () => {
      labels.forEach((lb) => { lb.on = false; });
      stamp('Battle!', 'zt-stamp--go');
      flash();
      shake();
      stage.clearLineup();
      camDone = true;
      world.setBattleShot(null, { speed: 3 });
    });
    later(T.fighters, () => stage.enterFighters());
    later(T.done, () => {
      if (!run) return;
      run.skipped = true;
      stopRun();
      root.classList.remove('is-lb');
      hud.classList.remove('is-intro');
      hide();
      onDone?.();
    });
  }

  // ---------------------------------------------------------------- outro
  /**
   * @param {object} o
   * @param {boolean} o.win
   * @param {string} o.title  teks stempel (Victory! / Defeat / …)
   * @param {object[]} o.team  hewan (unit) tim yang ditampilkan (pemenang), dengan hp tersisa
   * @param {{ name: string, skin: string, label: string, foe: boolean, wild?: boolean }} o.keeper
   * @param {() => void} o.onResult  kartu hasil (#bh-result) ditampilkan
   */
  function outro({ win, title, team, keeper, onResult }) {
    hide();
    const stage = world.battleStage;
    hud.classList.add('is-outro');
    root.className = `zt-cin is-outro ${win ? 'is-win' : 'is-lose'}`;
    run = { kind: 'outro', timers: [], raf: 0, skipped: false };

    const cards = [`<div class="zt-wcard zt-wcard--kp${keeper.foe ? ' is-foe' : ''}">
        <div class="zt-wcard__kp${keeper.wild ? ' is-wild' : ''}"><img src="${thumb(`skin_${keeper.skin || 'classic'}`)}" alt=""></div>
        <div class="zt-wcard__who">${esc(keeper.name)}</div><div class="zt-wcard__st">${keeper.label}</div></div>`];
    team.slice(0, 3).forEach((u, i) => {
      const f = fighterOf(u);
      const ko = u.hp <= 0;
      cards.push(`<div class="zt-wcard zt-wcard--${String(f.rarity || 'common').toLowerCase()}${ko ? ' is-ko' : ' hop'}" style="--rot:${[2, -2, 3][i]}deg">
        <img src="${thumb(f.id)}" alt=""><div class="zt-wcard__name">${elementIcon(f.element)}${mutName(f.name, f.mutation)}</div>
        <div class="zt-wcard__st">${ko ? 'KO' : `<s>HP</s>${fmt(u.hp)}`}</div></div>`);
    });
    stageEl.innerHTML = `<div class="zt-wteam">${cards.join('')}</div>`;
    const cardEls = [...stageEl.querySelectorAll('.zt-wcard')];

    // kamera: menang = mengitari zookeeper kita yang berselebrasi; kalah = dekat ke hewan lawan yang berselebrasi
    const t0 = performance.now();
    const frame = () => {
      if (!run || run.kind !== 'outro') return;
      const t = (performance.now() - t0) / 1000;
      // mengayun ±30° di depan zookeeper (sisi arena), supaya kamera tidak masuk ke tribun
      if (win) world.setBattleShot(stage.shot('orbit', 0, world.camera.aspect, { ang: Math.PI - 0.35 + Math.sin(t * 0.4) * 0.5 }), { speed: 3 });
      run.raf = requestAnimationFrame(frame);
    };
    if (win) {
      world.keeperAct('cheer');
      stage.anim(0, 'cheer');
      run.loop = setInterval(() => stage.anim(0, 'cheer'), 1700);
      run.raf = requestAnimationFrame(frame);
      confetti({ particleCount: 90, spread: 80, origin: { y: 0.45 }, colors: ['#FF7A1A', '#3CCB5A', '#FF3D7F', '#7CCBFF', '#FFC21A'] });
    } else {
      world.keeperAct('slump');
      world.setBattleShot(null, { speed: 2.5 }); // bidikan lebar: lawan berselebrasi, zookeeper kita menunduk
      stage.anim(1, 'cheer');
      run.loop = setInterval(() => stage.anim(1, 'cheer'), 1700);
    }

    const showResult = () => {
      root.classList.add('s-res');
      skipBtn.classList.add('hidden');
      onResult?.();
    };
    const finish = () => {
      if (!run) return;
      run.skipped = true;
      run.timers.forEach(clearTimeout);
      run.timers = [];
      root.classList.add('is-lb');
      root.querySelector('.zt-stamp')?.classList.add('in');
      cardEls.forEach((c) => c.classList.add('in'));
      showResult();
    };
    run.finish = finish;

    requestAnimationFrame(() => root.classList.add('is-lb'));
    stamp(title, win ? 'zt-stamp--win' : 'zt-stamp--lose');
    flash();
    cardEls.forEach((c, i) => later(O.cards + i * O.cardGap, () => { c.classList.add('in'); sfx.playPop(); }));
    later(O.result, () => { run.skipped = true; showResult(); });
  }

  /** Tutup sinematik apa pun (keluar dari battle, rematch). */
  function reset() {
    hide();
    world.keeperAct(null);
    world.setBattleShot(null);
  }

  return {
    intro, outro, skip, reset,
    get active() { return Boolean(run); },
    get introActive() { return run?.kind === 'intro'; },
    /** Selesai saat intro (kalau ada) selesai: kejadian giliran baru diputar setelahnya. */
    idle() { return run?.kind === 'intro' ? new Promise((r) => idleWaiters.push(r)) : Promise.resolve(); },
  };
}
