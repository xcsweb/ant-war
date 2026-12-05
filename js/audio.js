/* 轻量合成音效；浏览器可用，抖音无 WebAudio 时自动静音。 */
(function (root) {
  'use strict';
  function AntAudio(storage) {
    this.ctx = null; this.muted = false; this.last = {};
    try { this.muted = !!(storage && storage.getItem('ant-war-muted') === '1'); } catch (e) {}
  }
  AntAudio.prototype.unlock = function () {
    if (this.muted) return;
    try {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return;
      if (!this.ctx) this.ctx = new AC();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) { this.ctx = null; }
  };
  AntAudio.prototype.toggle = function () {
    this.muted = !this.muted;
    try { root.localStorage.setItem('ant-war-muted', this.muted ? '1' : '0'); } catch (e) {}
    if (this.muted && this.ctx) { try { this.ctx.suspend(); } catch (e) {} }
    else this.unlock();
    return this.muted;
  };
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
      else if (e.type === 'resource-captured') this.beep('capture');
      else if (e.type === 'projectile-hit') this.beep('hit');
      else if (e.type === 'nest-destroyed' || e.type === 'unit-death' && e.unitType === 'bomber') this.beep('explosion');
      else if (e.type === 'match-end') this.beep('win');
    }
  };
  root.AntAudio = AntAudio;
})(typeof globalThis !== 'undefined' ? globalThis : this);
