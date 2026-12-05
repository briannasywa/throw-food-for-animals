// Audio Synthesizer using Web Audio API + CC0 Background Music Loop
const AUDIO_PREF_KEY = 'zootoss-audio-v1';

class SoundFX {
  constructor() {
    this.ctx = null;
    this.sfxEnabled = true;
    this.bgmEnabled = true;
    try {
      const saved = JSON.parse(localStorage.getItem(AUDIO_PREF_KEY) || 'null');
      if (saved) {
        if (typeof saved.sfx === 'boolean') this.sfxEnabled = saved.sfx;
        if (typeof saved.bgm === 'boolean') this.bgmEnabled = saved.bgm;
      }
    } catch { /* ignore */ }
    this.bgm = null;
    this.bgmVolume = 0.25;
    this.bgmSrc = `${import.meta.env.BASE_URL}audio/bgm-happy-clappy.mp3`;
  }

  get enabled() {
    return this.sfxEnabled || this.bgmEnabled;
  }

  _savePrefs() {
    try { localStorage.setItem(AUDIO_PREF_KEY, JSON.stringify({ sfx: this.sfxEnabled, bgm: this.bgmEnabled })); } catch { /* ignore */ }
  }

  startBgm() {
    if (!this.bgmEnabled) return;
    if (!this.bgm) {
      this.bgm = new Audio(this.bgmSrc);
      this.bgm.loop = true;
      this.bgm.volume = this.bgmVolume;
      this.bgm.preload = 'auto';
    }
    if (this.bgm.paused) {
      return this.bgm.play().catch(() => { /* browser blocks autoplay until user gesture */ });
    }
  }

  pauseBgm() {
    if (this.bgm && !this.bgm.paused) this.bgm.pause();
  }

  setSfx(on) {
    this.sfxEnabled = !!on;
    this._savePrefs();
  }

  setBgm(on) {
    this.bgmEnabled = !!on;
    this._savePrefs();
    if (this.bgmEnabled) this.startBgm();
    else this.pauseBgm();
  }

  setEnabled(on) {
    const v = !!on;
    this.sfxEnabled = v;
    this.bgmEnabled = v;
    this._savePrefs();
    if (v) this.startBgm();
    else this.pauseBgm();
  }

  bindAutoStart() {
    const unlock = () => {
      if (!this.bgmEnabled) return;
      Promise.resolve(this.startBgm()).then(() => {
        if (this.bgm && !this.bgm.paused) {
          window.removeEventListener('pointerdown', unlock);
          window.removeEventListener('keydown', unlock);
        }
      });
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pauseBgm();
      else if (this.bgmEnabled && this.bgm) this.startBgm();
    });
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  playPop() {
    if (!this.sfxEnabled) return;
    this.init();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const now = this.ctx.currentTime;
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(750, now + 0.08);
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.08);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  playThrow(score) {
    if (!this.sfxEnabled) return;
    this.init();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const now = this.ctx.currentTime;
    const baseFreq = 200 + score * 30;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 2.5, now + 0.22);
    gain.gain.setValueAtTime(0.25, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.22);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  playCatch(rarity, mutation) {
    if (!this.sfxEnabled) return;
    this.init();
    if (!this.ctx) return;
    const notes = [440, 554, 659, 880];
    if (rarity === 'Legendary' || rarity === 'Mythic' || mutation !== 'Normal') {
      notes.push(1108, 1318);
    }
    notes.forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = mutation !== 'Normal' ? 'sawtooth' : 'sine';
      const start = this.ctx.currentTime + i * 0.08;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.2, start);
      gain.gain.exponentialRampToValueAtTime(0.01, start + 0.2);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.2);
    });
  }

  playCoins() {
    if (!this.sfxEnabled) return;
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    [987.77, 1318.51].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const start = now + idx * 0.07;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.18, start);
      gain.gain.exponentialRampToValueAtTime(0.01, start + 0.15);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.15);
    });
  }

  playLevelUp() {
    if (!this.sfxEnabled) return;
    this.init();
    if (!this.ctx) return;
    const freqs = [392, 523.25, 659.25, 783.99, 1046.5];
    const now = this.ctx.currentTime;
    freqs.forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const start = now + i * 0.06;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.22, start);
      gain.gain.exponentialRampToValueAtTime(0.01, start + 0.2);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.2);
    });
  }

  playFall() {
    if (!this.sfxEnabled) return;
    this.init();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const now = this.ctx.currentTime;
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.45);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.45);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.45);
  }
}

export const sfx = new SoundFX();

