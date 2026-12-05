/* 轻量合成音效；浏览器可用，抖音无 WebAudio 时自动静音。 */
(function (root) {
  'use strict';
  function AntAudio(storage) {
    this.ctx = null; this.muted = false; this.bgmMuted = false; this.last = {};
    this.bgm = null; this.bgmWanted = false; this.bgmUrl = 'assets/audio/ant-march.mp3';
    this.storage = storage || null;
    try {
      this.muted = storage ? storage.getItem('ant-war-sfx') === '0' || storage.getItem('ant-war-muted') === '1' : false;
      this.bgmMuted = storage ? storage.getItem('ant-war-bgm') === '0' || storage.getItem('ant-war-muted') === '1' : false;
    } catch (e) {}
  }
  AntAudio.prototype.applyBgm = function () {
    if (!this.bgm) return;
    const shouldPlay = this.bgmWanted && !this.bgmMuted;
    this.bgm.volume = .34;
    if (shouldPlay) {
      const promise = this.bgm.play();
      if (promise && promise.catch) promise.catch(() => {});
    } else {
      try { this.bgm.pause(); } catch (e) {}
    }
  };
  AntAudio.prototype.startBgm = function () {
    this.bgmWanted = true;
    if (!this.bgm) {
      try {
        if (root.Audio) {
          this.bgm = new root.Audio(this.bgmUrl);
          this.bgm.loop = true; this.bgm.preload = 'auto'; this.bgm.volume = .34;
          this.bgm.addEventListener('error', () => { this.bgmUnavailable = true; });
        } else if (root.tt && root.tt.createInnerAudioContext) {
          this.bgm = root.tt.createInnerAudioContext();
          this.bgm.src = this.bgmUrl; this.bgm.loop = true; this.bgm.volume = .34;
          if (this.bgm.onError) this.bgm.onError(() => { this.bgmUnavailable = true; });
        }
      } catch (e) { this.bgm = null; }
    }
    this.applyBgm();
  };
  AntAudio.prototype.pauseBgm = function () {
    this.bgmWanted = false;
    if (this.bgm) { try { this.bgm.pause(); } catch (e) {} }
  };
  AntAudio.prototype.toggleBgm = function () {
    this.bgmMuted = !this.bgmMuted;
    try { this.storage.setItem('ant-war-bgm', this.bgmMuted ? '0' : '1'); } catch (e) {}
    if (!this.bgmMuted) this.startBgm(); else this.applyBgm();
    return this.bgmMuted;
  };
  AntAudio.prototype.toggleSfx = function () {
    this.muted = !this.muted;
    try {
      this.storage.setItem('ant-war-sfx', this.muted ? '0' : '1');
      this.storage.setItem('ant-war-muted', this.muted && this.bgmMuted ? '1' : '0');
    } catch (e) {}
    if (this.muted && this.ctx) { try { this.ctx.suspend(); } catch (e) {} }
    else { this.unlock(); this.beep('click'); }
    return this.muted;
  };
  AntAudio.prototype.unlock = function () {
    if (this.muted) return;
    try {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!this.ctx) {
        if (AC) this.ctx = new AC();
        else if (root.tt && root.tt.getAudioContext) this.ctx = root.tt.getAudioContext();
      }
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) { this.ctx = null; }
  };
  AntAudio.prototype.toggle = AntAudio.prototype.toggleSfx;
  AntAudio.prototype.beep = function (type) {
    if (this.muted || !this.ctx) return;
    const now = performance.now();
    const throttle = { click: 45, command: 90, shoot: 90, hit: 110, capture: 160, win: 300 };
    if (now - (this.last[type] || 0) < (throttle[type] || 100)) return;
    this.last[type] = now;
    const notes = {
      click: [420, 0.035, 'sine', 0.025], command: [620, 0.08, 'triangle', 0.04],
      train: [520, 0.07, 'sine', 0.025], shoot: [280, 0.035, 'square', 0.009],
      hit: [150, 0.04, 'sawtooth', 0.008], explosion: [90, 0.16, 'sawtooth', 0.035],
      capture: [740, 0.16, 'sine', 0.04], build: [480, 0.12, 'triangle', 0.035],
      win: [660, 0.35, 'triangle', 0.05], lose: [180, 0.4, 'sine', 0.04]
    };
    const n = notes[type] || notes.click;
    try {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = n[2]; o.frequency.setValueAtTime(n[0], this.ctx.currentTime);
      o.frequency.exponentialRampToValueAtTime(Math.max(45, n[0] * 0.72), this.ctx.currentTime + n[1]);
      g.gain.setValueAtTime(n[3], this.ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + n[1]);
      o.connect(g); g.connect(this.ctx.destination); o.start(); o.stop(this.ctx.currentTime + n[1]);
    } catch (e) {}
  };
  AntAudio.prototype.events = function (events) {
    if (!events) return;
    for (const e of events) {
      if (e.type === 'command') this.beep('command');
      else if (e.type === 'train' || e.type === 'build-complete') this.beep('train');
      else if (e.type === 'resource-captured' || e.type === 'hive-captured') this.beep('capture');
      else if (e.type === 'projectile-hit') this.beep('hit');
      else if (e.type === 'nest-destroyed' || e.type === 'unit-death' && e.unitType === 'bomber') this.beep('explosion');
      else if (e.type === 'match-end') this.beep('win');
    }
  };
  root.AntAudio = AntAudio;
  if (typeof module !== 'undefined' && module.exports) module.exports = AntAudio;
})(typeof globalThis !== 'undefined' ? globalThis : this);
