/* 原创软糖绘本风 Canvas 渲染；世界坐标与屏幕坐标分离。 */
(function (global, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./config.js'));
  else global.AntRenderer = factory(global.AntConfig);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C) {
  'use strict';
  const global = typeof globalThis !== 'undefined' ? globalThis : this;
  const W = 390, H = 844;
  const FONT = '"PingFang SC","Microsoft YaHei",system-ui,sans-serif';

  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
  function circle(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function hexA(hex, a) {
    const h = hex.replace('#', ''); const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`;
  }

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas; this.ctx = canvas.getContext('2d');
      this.W = W; this.H = H; this.dpr = 1; this.scale = 1;
      this.camera = { x: 250, y: 1740, zoom: C.input.defaultZoom };
      this.time = 0; this.state = null; this.selected = new Set(); this.box = null;
      this.markers = []; this.effects = []; this.fps = 60; this.frames = 0; this.fpsTime = 0; this.samples = [];
      this.lowDetail = false; this.lastMinimap = 0;
      this.resize();
      if (global.addEventListener) {
        global.addEventListener('resize', () => this.resize());
        global.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 120));
      }
    }

    resize() {
      const vw = Math.max(320, global.innerWidth || 390), vh = Math.max(480, global.innerHeight || 844);
      this.scale = Math.min(vw / W, vh / H);
      this.dpr = Math.min(global.devicePixelRatio || 1, 1.75);
      const stage = global.document && global.document.getElementById('stage');
      if (stage) {
        stage.style.width = W + 'px'; stage.style.height = H + 'px';
        const left = (vw - W * this.scale) / 2;
        const top = (vh - H * this.scale) / 2;
        stage.style.transform = `scale(${this.scale})`;
        stage.style.left = left + 'px'; stage.style.top = top + 'px';
        this.view = { left, top, scale: this.scale };
      } else {
        this.view = { left: (vw - W * this.scale) / 2, top: (vh - H * this.scale) / 2, scale: this.scale };
      }
      this.canvas.width = Math.round(W * this.dpr); this.canvas.height = Math.round(H * this.dpr);
      if (this.canvas.style) { this.canvas.style.width = W + 'px'; this.canvas.style.height = H + 'px'; }
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.clampCamera();
      this.buildTerrain();
      if (this.onResize) this.onResize();
    }

    setState(state) { this.state = state; this.buildTerrain(); this.clampCamera(); }
    worldToScreen(x, y) { return { x: (x - this.camera.x) * this.camera.zoom + W / 2, y: (y - this.camera.y) * this.camera.zoom + H / 2 }; }
    screenToWorld(x, y) { return { x: (x - W / 2) / this.camera.zoom + this.camera.x, y: (y - H / 2) / this.camera.zoom + this.camera.y }; }
    viewWorld() { return { w: W / this.camera.zoom, h: H / this.camera.zoom, left: this.camera.x - W / this.camera.zoom / 2, top: this.camera.y - H / this.camera.zoom / 2 }; }

    clampCamera() {
      const z = this.camera.zoom, viewW = W / z, viewH = H / z;
      if (C.world.width <= viewW) this.camera.x = C.world.width / 2;
      else this.camera.x = clamp(this.camera.x, viewW / 2, C.world.width - viewW / 2);
      if (C.world.height <= viewH) this.camera.y = C.world.height / 2;
      else this.camera.y = clamp(this.camera.y, viewH / 2, C.world.height - viewH / 2);
    }

    pan(dxScreen, dyScreen) { this.camera.x -= dxScreen / this.camera.zoom; this.camera.y -= dyScreen / this.camera.zoom; this.clampCamera(); }
    zoomAt(factor, sx, sy) {
      const before = this.screenToWorld(sx == null ? W / 2 : sx, sy == null ? H / 2 : sy);
      this.camera.zoom = clamp(this.camera.zoom * factor, C.input.minZoom, C.input.maxZoom);
      const after = this.screenToWorld(sx == null ? W / 2 : sx, sy == null ? H / 2 : sy);
      this.camera.x += before.x - after.x; this.camera.y += before.y - after.y;
      this.clampCamera();
    }
    focus(x, y, immediate) {
      this.camera.x = x; this.camera.y = y - 55;
      this.clampCamera();
    }
    focusPlayer(id) { const n = this.state && this.state.nests[id]; if (n) this.focus(n.x, n.y, true); }

    makeCanvas(w, h) {
      const canvas = global.document && global.document.createElement ? global.document.createElement('canvas') : (global.tt && global.tt.createCanvas ? global.tt.createCanvas() : null);
      if (!canvas) return null;
      canvas.width = w; canvas.height = h;
      return canvas;
    }

    buildTerrain() {
      const canvas = this.makeCanvas(C.world.width, C.world.height);
      if (!canvas) return;
      canvas.width = C.world.width; canvas.height = C.world.height;
      const ctx = canvas.getContext('2d');
      const grad = ctx.createLinearGradient(0, 0, 0, C.world.height);
      grad.addColorStop(0, '#302535'); grad.addColorStop(.45, '#4a343d'); grad.addColorStop(1, '#382932');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, canvas.width, canvas.height);

      // 柔和土壤斑块。
      let seed = 91827;
      const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      for (let i = 0; i < 190; i++) {
        const x = rand() * C.world.width, y = rand() * C.world.height, r = 25 + rand() * 110;
        ctx.fillStyle = i % 3 ? 'rgba(116,79,76,.075)' : 'rgba(24,17,28,.09)';
        ctx.beginPath(); ctx.ellipse(x, y, r, r * (.4 + rand() * .7), rand() * 3, 0, Math.PI * 2); ctx.fill();
      }

      // 三条主通道与横向连接，边缘像被蚁群长期打磨过的土路。
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const roads = this.state ? this.state.map.roads : global.AntMap.createMap().roads;
      for (const road of roads) {
        ctx.beginPath(); road.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
        ctx.strokeStyle = 'rgba(28,20,27,.5)'; ctx.lineWidth = 164; ctx.stroke();
        ctx.strokeStyle = '#66504a'; ctx.lineWidth = 142; ctx.stroke();
        ctx.strokeStyle = 'rgba(132,102,79,.24)'; ctx.lineWidth = 118; ctx.stroke();
        ctx.setLineDash([5, 28]); ctx.strokeStyle = 'rgba(238,199,139,.13)'; ctx.lineWidth = 3; ctx.stroke(); ctx.setLineDash([]);
      }

      // 小石子与菌丝，全部程序化。
      for (let i = 0; i < 520; i++) {
        const x = rand() * C.world.width, y = rand() * C.world.height;
        if (rand() < .55) {
          ctx.fillStyle = rand() < .5 ? 'rgba(20,15,23,.25)' : 'rgba(202,164,124,.16)';
          ctx.beginPath(); ctx.ellipse(x, y, 1 + rand() * 4, 1 + rand() * 2.5, rand() * 3, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.strokeStyle = 'rgba(193,164,189,.08)'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 8, y - 9, x + 17, y - 3); ctx.stroke();
        }
      }

      if (this.state) {
        for (const o of this.state.map.obstacles) this.drawRock(ctx, o, true);
        for (const n of this.state.map.nests) {
          const p = C.players[n.playerId];
          const g = ctx.createRadialGradient(n.x, n.y, 20, n.x, n.y, 145);
          g.addColorStop(0, hexA(p.color, .2)); g.addColorStop(1, hexA(p.color, 0));
          ctx.fillStyle = g; circle(ctx, n.x, n.y, 145); ctx.fill();
        }
      }
      this.terrain = canvas;
    }

    drawRock(ctx, o, world) {
      ctx.save(); ctx.translate(o.x, o.y);
      ctx.fillStyle = 'rgba(16,12,20,.35)'; ctx.beginPath(); ctx.ellipse(8, 15, o.rx * 1.05, o.ry * .85, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#302a3b'; ctx.strokeStyle = '#211b29'; ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(-o.rx * .7, o.ry * .65); ctx.lineTo(-o.rx, -o.ry * .1); ctx.lineTo(-o.rx * .45, -o.ry * .8);
      ctx.lineTo(o.rx * .35, -o.ry); ctx.lineTo(o.rx, -o.ry * .2); ctx.lineTo(o.rx * .65, o.ry * .7); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(135,126,154,.18)';
      ctx.beginPath(); ctx.moveTo(-o.rx * .45, -o.ry * .65); ctx.lineTo(o.rx * .25, -o.ry * .8); ctx.lineTo(o.rx * .55, -o.ry * .15); ctx.lineTo(-o.rx * .2, -o.ry * .1); ctx.closePath(); ctx.fill();
      ctx.restore();
    }

    addEvents(events) {
      if (!events) return;
      for (const e of events) {
        if (e.type === 'command') this.markers.push({ x: e.x, y: e.y, life: .85, max: .85, type: e.targetId ? 'attack' : 'move' });
        if (['resource-captured', 'build-complete', 'nest-destroyed', 'frenzy', 'explosion', 'heal'].includes(e.type) || (e.type === 'projectile-hit' && e.splash > 0)) {
          this.effects.push({ ...e, life: e.type === 'heal' ? .45 : e.type === 'explosion' ? .7 : 1.2, max: e.type === 'heal' ? .45 : e.type === 'explosion' ? .7 : 1.2, color: e.type === 'heal' ? '#a9ffe0' : e.type === 'explosion' ? '#ffb35c' : e.playerId != null ? C.players[e.playerId].color : '#ffd45c' });
        }
      }
      if (this.markers.length > 30) this.markers.shift();
    }

    frame(dt) {
      this.time += dt;
      this.frames++; this.fpsTime += dt;
      if (this.fpsTime >= .5) { this.fps = Math.round(this.frames / this.fpsTime); this.samples.push(this.fps); if (this.samples.length > 120) this.samples.shift(); this.frames = 0; this.fpsTime = 0; }
      for (const m of this.markers) m.life -= dt;
      this.markers = this.markers.filter(m => m.life > 0);
      for (const e of this.effects) e.life -= dt;
      this.effects = this.effects.filter(e => e.life > 0);
    }

    draw() {
      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#17101d'; ctx.fillRect(0, 0, W, H);
      if (!this.state) return;
      const z = this.camera.zoom;
      ctx.save();
      ctx.translate(W / 2, H / 2); ctx.scale(z, z); ctx.translate(-this.camera.x, -this.camera.y);
      const view = this.viewWorld();
      if (this.terrain) ctx.drawImage(this.terrain, 0, 0);
      this.drawTerritory(ctx, view);
      this.drawResources(ctx, view);
      this.drawNests(ctx, view);
      this.drawBuildings(ctx, view);
      this.drawUnits(ctx, view);
      this.drawProjectiles(ctx);
      this.drawMarkers(ctx);
      ctx.restore();
      this.drawSelectionBox(ctx);
      this.drawEdgeHints(ctx);
    }

    drawTerritory(ctx, view) {
      if (this.lowDetail) return;
      ctx.save(); ctx.lineCap = 'round';
      for (const n of this.state.map.resources) {
        if (n.owner < 0) continue;
        const p = this.state.players[n.owner];
        if (!p || !p.alive) continue;
        const nest = this.state.nests[n.owner];
        ctx.strokeStyle = hexA(p.color, .13); ctx.lineWidth = 18;
        ctx.beginPath(); ctx.moveTo(n.x, n.y); ctx.quadraticCurveTo((n.x + nest.x) / 2 + 25, (n.y + nest.y) / 2, nest.x, nest.y); ctx.stroke();
        const pulse = 1 + Math.sin(this.time * 2 + n.id) * .04;
        ctx.strokeStyle = hexA(p.color, .5); ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(n.x, n.y + 8, 61 * pulse, 38 * pulse, 0, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }

    isVisible(x, y, pad) {
      const v = this.viewWorld(); pad = pad || 100;
      return x > v.left - pad && x < v.left + v.w + pad && y > v.top - pad && y < v.top + v.h + pad;
    }

    drawResources(ctx, view) {
      for (const n of this.state.map.resources) {
        if (!this.isVisible(n.x, n.y, 100)) continue;
        const owner = n.owner >= 0 ? this.state.players[n.owner] : null;
        const color = owner ? owner.color : '#a89a83';
        ctx.save(); ctx.translate(n.x, n.y);
        ctx.fillStyle = 'rgba(15,10,18,.3)'; ctx.beginPath(); ctx.ellipse(0, 20, 55, 25, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = owner ? hexA(owner.color, .13) : 'rgba(190,174,133,.07)';
        circle(ctx, 0, 0, 57); ctx.fill();
        ctx.strokeStyle = hexA(color, n.capture ? .9 : .45); ctx.lineWidth = 3;
        ctx.setLineDash(n.owner < 0 ? [7, 7] : []); ctx.beginPath(); ctx.ellipse(0, 10, 52, 31, 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);

        // 蜜露晶体 / 蚜虫。
        const rich = n.kind === 'rich';
        for (let i = 0; i < (rich ? 5 : 3); i++) {
          const a = i * 2.2 + n.id, x = Math.cos(a) * (17 + i * 4), y = Math.sin(a) * 11 - 8;
          ctx.save(); ctx.translate(x, y); ctx.rotate(-.3 + i * .2);
          ctx.fillStyle = i % 2 ? '#a9e866' : '#72cf58'; ctx.strokeStyle = '#28452c'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.ellipse(0, 0, 10, 7, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          circle(ctx, 7, -2, 4); ctx.fill(); ctx.stroke();
          ctx.strokeStyle = '#d9ffb0'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(-4, -4); ctx.lineTo(1, -6); ctx.stroke();
          ctx.restore();
        }
        ctx.fillStyle = '#ffd85c'; ctx.strokeStyle = '#6f4c25'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-19, 10); ctx.lineTo(-11, -3); ctx.lineTo(-3, 10); ctx.closePath(); ctx.fill(); ctx.stroke();
        if (rich) {
          ctx.font = `900 12px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = '#fff0a7'; ctx.strokeStyle = '#3c2a21'; ctx.lineWidth = 3;
          ctx.strokeText('富蜜', 0, -42); ctx.fillText('富蜜', 0, -42);
        }
        if (n.capture) this.worldBar(ctx, 0, -52, 70, n.capture.progress / C.match.captureSeconds, C.players[n.capture.playerId].color, 7);
        else {
          ctx.font = `800 11px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = owner ? '#fff5e6' : '#c9bda9';
          ctx.strokeStyle = '#241a25'; ctx.lineWidth = 3;
          const label = owner ? `${owner.short} · +${(C.match.resourceIncomePerSecond + (n.building && n.building.type === 'ranch' ? C.match.ranchIncomePerSecond : 0)).toFixed(1)}/s` : '中立蜜露点';
          ctx.strokeText(label, 0, 43); ctx.fillText(label, 0, 43);
        }
        if (n.building && n.building.type === 'ranch') {
          ctx.fillStyle = '#8f6745'; ctx.strokeStyle = '#3b2a24'; ctx.lineWidth = 3;
          rr(ctx, -24, 20, 48, 24, 9); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#a9e468'; for (let i = 0; i < 3; i++) { circle(ctx, -13 + i * 12, 29, 5); ctx.fill(); }
        }
        ctx.restore();
      }
    }

    drawNests(ctx, view) {
      for (const n of this.state.nests) {
        if (!this.isVisible(n.x, n.y, 150)) continue;
        const p = this.state.players[n.playerId];
        ctx.save(); ctx.translate(n.x, n.y);
        if (!n.alive) {
          ctx.globalAlpha = .55; ctx.fillStyle = '#211923'; ctx.strokeStyle = '#120e15'; ctx.lineWidth = 7;
          ctx.beginPath(); ctx.ellipse(0, 15, 67, 44, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#0b080e'; ctx.beginPath(); ctx.ellipse(0, 13, 32, 22, 0, 0, Math.PI * 2); ctx.fill();
          ctx.font = `900 13px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = '#b8a7b6'; ctx.fillText('已失守', 0, -38);
          ctx.restore(); continue;
        }
        const pulse = 1 + Math.sin(this.time * 2.4 + n.playerId) * .025; ctx.scale(pulse, pulse);
        const g = ctx.createRadialGradient(0, 5, 20, 0, 5, 80); g.addColorStop(0, '#8b624b'); g.addColorStop(1, '#49333a');
        ctx.fillStyle = 'rgba(15,10,18,.35)'; ctx.beginPath(); ctx.ellipse(5, 31, 76, 41, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = g; ctx.strokeStyle = '#261b24'; ctx.lineWidth = 7;
        ctx.beginPath(); ctx.moveTo(-67, 24); ctx.bezierCurveTo(-78, -28, -38, -61, 0, -61); ctx.bezierCurveTo(43, -61, 78, -24, 67, 24); ctx.bezierCurveTo(48, 51, -48, 51, -67, 24); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#1a121b'; ctx.beginPath(); ctx.ellipse(0, 20, 35, 25, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = hexA(p.color, .8); ctx.lineWidth = 4; ctx.stroke();

        // 巢内蚁后：可爱大头、触角和小皇冠。
        ctx.save(); ctx.translate(0, 4);
        ctx.fillStyle = p.color; ctx.strokeStyle = '#2a1d26'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.ellipse(0, 9, 20, 15, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        circle(ctx, 0, -9, 17); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = '#2a1d26'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-8, -22); ctx.quadraticCurveTo(-17, -35, -20, -29); ctx.moveTo(8, -22); ctx.quadraticCurveTo(17, -35, 20, -29); ctx.stroke();
        ctx.fillStyle = '#fff'; circle(ctx, -6, -10, 4); ctx.fill(); circle(ctx, 6, -10, 4); ctx.fill();
        ctx.fillStyle = '#251824'; circle(ctx, -5, -9, 2); ctx.fill(); circle(ctx, 7, -9, 2); ctx.fill();
        ctx.fillStyle = '#ffd45c'; ctx.beginPath(); ctx.moveTo(-11, -26); ctx.lineTo(-14, -38); ctx.lineTo(-4, -32); ctx.lineTo(1, -42); ctx.lineTo(7, -32); ctx.lineTo(16, -38); ctx.lineTo(12, -25); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.restore();

        // 巢徽和玩家编号。
        ctx.fillStyle = p.color; ctx.strokeStyle = '#251a24'; ctx.lineWidth = 3;
        circle(ctx, -57, -44, 18); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#1e1720'; ctx.font = `1000 13px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p.short, -57, -43);
        ctx.textBaseline = 'alphabetic';
        if (n.hp < n.maxHp) this.worldBar(ctx, 0, -82, 95, n.hp / n.maxHp, p.color, 8, `${Math.ceil(n.hp / 10) / 10}`);
        else {
          ctx.font = `900 12px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = '#fff1df'; ctx.strokeStyle = '#251a24'; ctx.lineWidth = 3;
          ctx.strokeText(`${p.name}的蚁后巢`, 0, -77); ctx.fillText(`${p.name}的蚁后巢`, 0, -77);
        }
        if (n.hitFlash > 0) { ctx.globalAlpha = n.hitFlash * 3; ctx.fillStyle = '#fff'; circle(ctx, 0, 0, 68); ctx.fill(); ctx.globalAlpha = 1; }
        ctx.restore();
      }
    }

    drawBuildings(ctx, view) {
      for (const node of this.state.map.resources) {
        const b = node.building;
        if (!b || !this.isVisible(b.x, b.y, 80)) continue;
        const p = this.state.players[node.owner];
        ctx.save(); ctx.translate(b.x, b.y);
        if (!b.complete) {
          ctx.strokeStyle = '#e6c184'; ctx.lineWidth = 4; ctx.setLineDash([6, 6]); circle(ctx, 0, 0, 25); ctx.stroke(); ctx.setLineDash([]);
          this.worldBar(ctx, 0, -39, 52, 1 - b.remaining / C.match.buildTime, '#ffd45c', 6);
          ctx.restore(); continue;
        }
        ctx.fillStyle = '#3b2a31'; ctx.strokeStyle = '#211820'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(-25, 19); ctx.lineTo(-18, -13); ctx.quadraticCurveTo(0, -30, 18, -13); ctx.lineTo(25, 19); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#72523e'; ctx.beginPath(); ctx.ellipse(0, 15, 26, 12, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = p ? p.color : '#a99782'; ctx.strokeStyle = '#251b24'; ctx.lineWidth = 3;
        circle(ctx, 0, -9, 12); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#1a131c'; ctx.beginPath(); ctx.ellipse(0, -8, 6, 5, 0, 0, Math.PI * 2); ctx.fill();
        if (b.tier) { ctx.fillStyle = '#ffd45c'; for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(i * 9, -23); ctx.lineTo(i * 9 + 3, -31); ctx.lineTo(i * 9 + 6, -23); ctx.fill(); } }
        if (b.hp < b.maxHp) this.worldBar(ctx, 0, -43, 48, b.hp / b.maxHp, '#ffb05c', 5);
        ctx.restore();
      }
    }

    drawAnt(ctx, u, selected) {
      const p = this.state.players[u.playerId];
      const def = C.units[u.type];
      const size = u.type === 'major' ? 1.28 : u.type === 'archer' || u.type === 'medic' ? .9 : 1;
      ctx.save(); ctx.translate(u.x, u.y);
      if (selected) {
        ctx.strokeStyle = '#baffdf'; ctx.lineWidth = 2.5; ctx.globalAlpha = .95;
        ctx.beginPath(); ctx.ellipse(0, 5, u.radius + 8, (u.radius + 8) * .62, 0, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
      }
      ctx.fillStyle = 'rgba(10,7,13,.28)'; ctx.beginPath(); ctx.ellipse(1, 7, 12 * size, 6 * size, 0, 0, Math.PI * 2); ctx.fill();
      ctx.rotate(u.facing + Math.PI / 2); // 素材默认头朝上。
      const walk = Math.sin(u.walk + Number(String(u.id).split(':')[1] || 0)) * 2.5;
      ctx.scale(size, size);
      ctx.strokeStyle = '#2a1b22'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
      for (let side = -1; side <= 1; side += 2) {
        for (let i = 0; i < 3; i++) {
          const y = -5 + i * 6, swing = i % 2 ? walk : -walk;
          ctx.beginPath(); ctx.moveTo(side * 4, y); ctx.lineTo(side * (10 + Math.abs(swing) * .3), y + swing * .5); ctx.lineTo(side * 15, y + 5 + swing); ctx.stroke();
        }
      }
      // 腹部、胸、头。
      ctx.fillStyle = p.color; ctx.strokeStyle = '#2a1b22'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.ellipse(0, 10, u.type === 'major' ? 10 : 8, 12, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = u.type === 'acid' ? '#b9e957' : '#704637';
      ctx.beginPath(); ctx.ellipse(0, 0, 6.5, 7, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const headR = u.type === 'major' ? 11 : 8;
      ctx.fillStyle = u.hitFlash > 0 ? '#ffffff' : def.color;
      circle(ctx, 0, -10, headR); ctx.fill(); ctx.stroke();
      // 触角。
      ctx.strokeStyle = '#2a1b22'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(-4, -17); ctx.quadraticCurveTo(-11, -24, -9, -28); ctx.moveTo(4, -17); ctx.quadraticCurveTo(11, -24, 9, -28); ctx.stroke();
      // 眼睛。
      ctx.fillStyle = '#fff'; circle(ctx, -3.5, -12, 2.5); ctx.fill(); circle(ctx, 3.5, -12, 2.5); ctx.fill();
      ctx.fillStyle = '#1d141d'; circle(ctx, -3, -11.5, 1.2); ctx.fill(); circle(ctx, 4, -11.5, 1.2); ctx.fill();
      if (u.type === 'major') {
        ctx.strokeStyle = '#fff0c2'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(-7, -17); ctx.lineTo(-12, -22); ctx.moveTo(7, -17); ctx.lineTo(12, -22); ctx.stroke();
      } else if (u.type === 'archer') {
        ctx.strokeStyle = '#d8f4a0'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, -8, 13, -1.1, 1.1); ctx.stroke();
      } else if (u.type === 'acid') {
        ctx.fillStyle = '#e8ff8a'; circle(ctx, 0, 12, 3 + Math.sin(this.time * 5) * .6); ctx.fill();
      } else if (u.type === 'medic') {
        ctx.fillStyle = '#f4fff8'; rr(ctx, -2, -14, 4, 10, 1); ctx.fill(); rr(ctx, -5, -11, 10, 4, 1); ctx.fill();
      } else if (u.type === 'bomber') {
        ctx.strokeStyle = '#3a2520'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, -20); ctx.quadraticCurveTo(7, -27, 9, -22); ctx.stroke();
        ctx.fillStyle = Math.sin(this.time * 10) > 0 ? '#ffeb69' : '#ff745c'; circle(ctx, 9, -23, 2.5); ctx.fill();
      }
      ctx.restore();
      if (u.hp < u.maxHp || selected) this.worldBar(ctx, u.x, u.y - u.radius - 12, 29, u.hp / u.maxHp, p.color, 4);
    }

    buildAntSprites() {
      if (this.antSprites || !this.makeCanvas(76, 76)) return;
      this.antSprites = {};
      const oldTime = this.time;
      for (let playerId = 0; playerId < 6; playerId++) {
        for (const type of Object.keys(C.units)) {
          const canvas = this.makeCanvas(76, 76);
          const ctx = canvas.getContext('2d');
          const fake = { id: 'sprite:1', type, playerId, x: 38, y: 38, radius: 16, facing: 0, walk: 0, hp: 100, maxHp: 100, hitFlash: 0 };
          const oldState = this.state, oldSelected = this.selected;
          this.state = { players: C.players }; this.selected = new Set(); this.time = 0;
          // 以 38,38 为中心烘焙；血条不烘焙，仍按实时状态绘制。
          this.drawAnt(ctx, fake, false);
          this.state = oldState; this.selected = oldSelected;
          this.antSprites[playerId + ':' + type] = canvas;
        }
      }
      this.time = oldTime;
    }

    drawUnits(ctx, view) {
      const selected = this.selected;
      const v = this.viewWorld();
      let visible = 0;
      for (const u of this.state.units) if (u.alive && u.x > v.left - 50 && u.x < v.left + v.w + 50 && u.y > v.top - 50 && u.y < v.top + v.h + 50) visible++;
      const useSprites = visible > 65;
      if (useSprites) this.buildAntSprites();
      for (const u of this.state.units) {
        if (!u.alive || u.x < v.left - 50 || u.x > v.left + v.w + 50 || u.y < v.top - 50 || u.y > v.top + v.h + 50) continue;
        if (useSprites && this.antSprites) this.drawAntSprite(ctx, u, selected.has(u.id));
        else this.drawAnt(ctx, u, selected.has(u.id));
      }
    }

    drawAntSprite(ctx, u, selected) {
      const def = C.units[u.type];
      const size = u.type === 'major' ? 1.28 : u.type === 'archer' || u.type === 'medic' ? .9 : 1;
      if (selected) {
        ctx.strokeStyle = '#baffdf'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.ellipse(u.x, u.y + 5, u.radius + 8, (u.radius + 8) * .62, 0, 0, Math.PI * 2); ctx.stroke();
      }
      const sprite = this.antSprites[u.playerId + ':' + u.type];
      if (sprite) {
        ctx.save(); ctx.translate(u.x, u.y); ctx.rotate(u.facing + Math.PI / 2);
        const drawSize = 76;
        if (u.hitFlash > 0) ctx.globalAlpha = .72;
        ctx.drawImage(sprite, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
        ctx.restore();
      }
      // 密集 LOD 仍保留兵种轮廓标识，避免六兵种只剩颜色和血量差异。
      const glyph = { archer: '弓', major: '巨', acid: '酸', medic: '十', bomber: '爆' }[u.type];
      if (glyph) {
        ctx.font = '900 8px "Microsoft YaHei",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 2.5; ctx.strokeStyle = 'rgba(25,16,24,.9)';
        ctx.strokeText(glyph, u.x + 12, u.y - 13);
        ctx.fillStyle = u.type === 'medic' ? '#eafff5' : u.type === 'acid' ? '#d9ff78' : u.type === 'bomber' ? '#ffb06e' : '#fff3d2';
        ctx.fillText(glyph, u.x + 12, u.y - 13);
      }
      if (u.hp < u.maxHp || selected) this.worldBar(ctx, u.x, u.y - u.radius - 12, 29, u.hp / u.maxHp, this.state.players[u.playerId].color, 4);
    }

    drawProjectiles(ctx) {
      for (const p of this.state.projectiles) {
        ctx.fillStyle = p.type === 'acid' ? '#c8f56b' : p.type === 'tower' ? '#8ff0df' : '#ffe08a';
        ctx.strokeStyle = '#30202a'; ctx.lineWidth = 1.5;
        circle(ctx, p.x, p.y, p.type === 'acid' ? 6 : 4); ctx.fill(); ctx.stroke();
      }
    }

    drawMarkers(ctx) {
      for (const m of this.markers) {
        const t = m.life / m.max, r = 15 + (1 - t) * 24;
        ctx.globalAlpha = t; ctx.strokeStyle = m.type === 'attack' ? '#ff9a83' : '#a8ffe0'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(m.x, m.y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(m.x, m.y, 4, 0, Math.PI * 2); ctx.fillStyle = ctx.strokeStyle; ctx.fill();
        ctx.globalAlpha = 1;
      }
      for (const e of this.effects) {
        const t = 1 - e.life / e.max;
        ctx.globalAlpha = 1 - t; ctx.strokeStyle = e.color; ctx.lineWidth = 5 * (1 - t) + 1;
        if (e.type === 'heal' && e.sourceX != null) {
          ctx.beginPath(); ctx.moveTo(e.sourceX, e.sourceY); ctx.lineTo(e.x, e.y); ctx.stroke();
          ctx.fillStyle = e.color; ctx.font = '900 13px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText('+' + Math.round(e.amount || 0), e.x, e.y - 22 - t * 12);
        } else if (e.type === 'explosion' || (e.type === 'projectile-hit' && e.splash > 0)) {
          const radius = e.type === 'explosion' ? (e.radius || 80) : (e.splash || 45);
          ctx.fillStyle = e.color; ctx.globalAlpha = (1 - t) * .18;
          circle(ctx, e.x, e.y, radius * (.35 + t * .65)); ctx.fill();
          ctx.globalAlpha = 1 - t;
          circle(ctx, e.x, e.y, radius * (.35 + t * .65)); ctx.stroke();
        } else {
          circle(ctx, e.x, e.y, 20 + t * (e.type === 'nest-destroyed' ? 150 : 70)); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }

    worldBar(ctx, x, y, w, ratio, color, h, text) {
      ratio = clamp(ratio, 0, 1); h = h || 5;
      ctx.fillStyle = 'rgba(15,10,20,.85)'; rr(ctx, x - w / 2 - 2, y - 2, w + 4, h + 4, h / 2 + 2); ctx.fill();
      ctx.fillStyle = '#332839'; rr(ctx, x - w / 2, y, w, h, h / 2); ctx.fill();
      if (ratio > 0) { ctx.fillStyle = color; rr(ctx, x - w / 2, y, Math.max(h, w * ratio), h, h / 2); ctx.fill(); }
      if (text) { ctx.font = `900 10px ${FONT}`; textAlignCenter(ctx, x, y - 5, text, '#fff4e3'); }
    }

    drawSelectionBox(ctx) {
      if (!this.box) return;
      const b = this.box;
      ctx.save(); ctx.fillStyle = 'rgba(103,235,199,.13)'; ctx.strokeStyle = '#8dffe0'; ctx.lineWidth = 1.5;
      const x = Math.min(b.x0, b.x1), y = Math.min(b.y0, b.y1), w = Math.abs(b.x1 - b.x0), h = Math.abs(b.y1 - b.y0);
      ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = '#d8fff3'; ctx.font = `900 11px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText('松开框选蚁群', x + w / 2, y - 8); ctx.restore();
    }

    drawEdgeHints(ctx) {
      // 屏幕边缘的巢遇袭提示，帮助玩家在看其他路时回防。
      const nest = this.state.nests[0];
      if (!nest.alive) return;
      const s = this.worldToScreen(nest.x, nest.y);
      if (s.x > 20 && s.x < W - 20 && s.y > 100 && s.y < H - 210) return;
      const x = clamp(s.x, 22, W - 22), y = clamp(s.y, 110, H - 220);
      ctx.save(); ctx.translate(x, y); ctx.fillStyle = '#ff827c'; ctx.strokeStyle = '#351b25'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(11, 8); ctx.lineTo(-11, 8); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = `1000 12px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText('!', 0, 5); ctx.restore();
    }

    drawMinimap(canvas) {
      if (!this.state || !canvas) return;
      const ctx = canvas.getContext('2d'); const w = canvas.width, h = canvas.height;
      const sx = w / C.world.width, sy = h / C.world.height;
      ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#211728'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#6a5263'; ctx.lineWidth = 10; ctx.lineCap = 'round';
      for (const road of this.state.map.roads) { ctx.beginPath(); road.forEach((p, i) => i ? ctx.lineTo(p.x * sx, p.y * sy) : ctx.moveTo(p.x * sx, p.y * sy)); ctx.stroke(); }
      for (const n of this.state.map.resources) {
        ctx.fillStyle = n.owner >= 0 ? this.state.players[n.owner].color : '#8f806e';
        circle(ctx, n.x * sx, n.y * sy, n.kind === 'rich' ? 5 : 3.5); ctx.fill();
      }
      for (const n of this.state.nests) {
        if (!n.alive) continue;
        ctx.fillStyle = this.state.players[n.playerId].color; ctx.strokeStyle = '#1c1420'; ctx.lineWidth = 3;
        roundRectCenter(ctx, n.x * sx, n.y * sy, 15, 15, 4); ctx.fill(); ctx.stroke();
      }
      for (const u of this.state.units) {
        if (!u.alive) continue;
        ctx.fillStyle = this.state.players[u.playerId].color; ctx.fillRect(u.x * sx - 1, u.y * sy - 1, 2.4, 2.4);
      }
      const v = this.viewWorld();
      ctx.strokeStyle = '#e9fff7'; ctx.lineWidth = 2; ctx.strokeRect(v.left * sx, v.top * sy, v.w * sx, v.h * sy);
    }
  }

  function textAlignCenter(ctx, x, y, text, color) {
    ctx.font = `900 10px ${FONT}`; ctx.textAlign = 'center'; ctx.strokeStyle = '#241a25'; ctx.lineWidth = 3;
    ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
  }
  function roundRectCenter(ctx, x, y, w, h, r) { rr(ctx, x - w / 2, y - h / 2, w, h, r); }

  return Renderer;
});
