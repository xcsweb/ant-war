/* 原创软糖绘本风 Canvas 渲染；世界坐标与真实 CSS 屏幕坐标分离。 */
(function (global, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./config.js'));
  else global.AntRenderer = factory(global.AntConfig);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C) {
  'use strict';
  const global = typeof globalThis !== 'undefined' ? globalThis : this;
  const FONT = '"PingFang SC","Microsoft YaHei",system-ui,sans-serif';
  const WORLD_W = C.world.width;
  const WORLD_H = C.world.height;
  const MAX_STAGE_W = 520;
  const FALLBACK_H = 844;

  function rr(ctx, x, y, w, h, r) {
    r = Math.min(Math.max(0, r), w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
  function circle(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); }
  function ellipse(ctx, x, y, rx, ry, rotation) { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rotation || 0, 0, Math.PI * 2); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function hexA(hex, a) {
    const h = String(hex || '#ffffff').replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    if (!Number.isFinite(n)) return `rgba(255,255,255,${a})`;
    return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`;
  }
  function playerColor(state, id, fallback) {
    const p = state && state.players && state.players[id];
    if (p && p.color) return p.color;
    const cp = C.players[id];
    return cp ? cp.color : (fallback || '#a99b86');
  }
  function seeded(seed) {
    let s = (seed >>> 0) || 1;
    return function () {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  function polygonPath(ctx, points) {
    if (!points || !points.length) return false;
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.closePath();
    return true;
  }
  function corridorPath(ctx, points) {
    if (!points || !points.length) return false;
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    return true;
  }

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.W = 390; this.H = 844; this.dpr = 1; this.scale = 1;
      this.view = { left: 0, top: 0, scale: 1 };
      this.camera = { x: C.players[0].x, y: C.players[0].y, zoom: C.input.defaultZoom };
      this.time = 0; this.state = null; this.selected = new Set(); this.box = null;
      this.markers = []; this.effects = []; this.fps = 60; this.frames = 0; this.fpsTime = 0; this.samples = [];
      this.lowDetail = false; this.lastMinimap = 0;
      this.terrain = null; this.terrainMap = null; this.antSprites = null;
      this.resize();
      if (global.addEventListener) {
        global.addEventListener('resize', () => this.resize());
        global.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 120));
      }
    }

    resize() {
      const vw = global.innerWidth || 390;
      const vh = global.innerHeight || FALLBACK_H;
      // 手机使用实际 CSS 宽；桌面舞台最宽 520，但高度仍为真实视口高。
      this.W = Math.min(vw, MAX_STAGE_W);
      this.H = vh;
      this.dpr = Math.min(global.devicePixelRatio || 1, 1.75);
      this.scale = 1;
      // 小游戏 canvas 使用真实窗口逻辑像素；H5 桌面则居中显示手机舞台。
      this.nativeFullscreen = !global.document && !!(global.tt && global.tt.createCanvas);
      const left = this.nativeFullscreen ? 0 : Math.max(0, (vw - this.W) / 2);
      const top = this.nativeFullscreen ? 0 : Math.max(0, (vh - this.H) / 2);
      if (this.nativeFullscreen) { this.W = vw; this.H = vh; }
      const stage = global.document && global.document.getElementById('stage');
      if (stage) {
        stage.style.width = this.W + 'px'; stage.style.height = this.H + 'px';
        stage.style.transform = 'none';
        stage.style.left = left + 'px'; stage.style.top = top + 'px';
      }
      this.view = { left, top, scale: 1 };
      this.canvas.width = Math.round(this.W * this.dpr);
      this.canvas.height = Math.round(this.H * this.dpr);
      if (this.canvas.style) {
        this.canvas.style.width = this.W + 'px'; this.canvas.style.height = this.H + 'px';
      }
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.clampCamera();
      this.buildTerrain();
      if (this.onResize) this.onResize();
    }

    setState(state) {
      this.state = state;
      this.buildTerrain();
      this.clampCamera();
    }

    worldToScreen(x, y) {
      return {
        x: (x - this.camera.x) * this.camera.zoom + this.W / 2,
        // 焦点位于 H*0.42；其余世界点沿用同一投影中心偏移。
        y: (y - this.camera.y) * this.camera.zoom + this.H * 0.42
      };
    }

    screenToWorld(x, y) {
      return {
        x: (x - this.W / 2) / this.camera.zoom + this.camera.x,
        y: (y - this.H * 0.42) / this.camera.zoom + this.camera.y
      };
    }

    viewWorld() {
      const zw = this.W / this.camera.zoom;
      const zh = this.H / this.camera.zoom;
      const centerScreenY = this.H * 0.42;
      const centerOffset = centerScreenY - this.H / 2;
      return {
        w: zw, h: zh,
        left: this.camera.x - zw / 2,
        top: this.camera.y - centerScreenY / this.camera.zoom,
        right: this.camera.x + zw / 2,
        bottom: this.camera.y + (this.H - centerScreenY) / this.camera.zoom,
        screenCenterY: centerScreenY,
        centerOffset
      };
    }

    clampCamera() {
      const z = this.camera.zoom;
      const viewW = this.W / z;
      const view = this.viewWorld();
      const topPad = view.top - this.camera.y;
      const bottomPad = view.bottom - this.camera.y;
      if (WORLD_W <= viewW) this.camera.x = WORLD_W / 2;
      else this.camera.x = clamp(this.camera.x, viewW / 2, WORLD_W - viewW / 2);
      // view 上下不对称：camera.y 的可用区间由屏幕焦点位置决定。
      const minY = -topPad + 24;
      const maxY = WORLD_H - bottomPad - 24;
      if (minY > maxY) this.camera.y = WORLD_H / 2;
      else this.camera.y = clamp(this.camera.y, minY, maxY);
    }

    pan(dxScreen, dyScreen) {
      this.camera.x -= dxScreen / this.camera.zoom;
      this.camera.y -= dyScreen / this.camera.zoom;
      this.clampCamera();
    }

    zoomAt(factor, sx, sy) {
      sx = sx == null ? this.W / 2 : sx;
      sy = sy == null ? this.H / 2 : sy;
      const before = this.screenToWorld(sx, sy);
      this.camera.zoom = clamp(this.camera.zoom * factor, C.input.minZoom, C.input.maxZoom);
      const after = this.screenToWorld(sx, sy);
      this.camera.x += before.x - after.x;
      this.camera.y += before.y - after.y;
      this.clampCamera();
    }

    focus(x, y, immediate) {
      // immediate 保留给接口兼容；当前镜头无插值状态，两种调用均立即定位。
      this.camera.x = x;
      this.camera.y = y;
      this.clampCamera();
      return { x: this.camera.x, y: this.camera.y, immediate: !!immediate };
    }

    focusPlayer(id) {
      const n = this.state && this.state.nests ? this.state.nests[id] : C.players[id];
      if (n) this.focus(n.x, n.y, true);
    }

    makeCanvas(w, h) {
      let canvas = null;
      if (global.document && global.document.createElement) canvas = global.document.createElement('canvas');
      else if (global.tt && global.tt.createCanvas) canvas = global.tt.createCanvas();
      if (!canvas) return null;
      canvas.width = w; canvas.height = h;
      return canvas;
    }

    buildTerrain() {
      if (!this.ctx || !this.state || !this.state.map) return;
      const map = this.state.map;
      if (this.terrain && this.terrainMap === map) return;
      this.terrain = null;
      const canvas = this.makeCanvas(WORLD_W, WORLD_H);
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      const rand = seeded(731942);

      const bg = ctx.createLinearGradient(0, 0, WORLD_W * .35, WORLD_H);
      bg.addColorStop(0, '#090b16'); bg.addColorStop(.36, '#111020'); bg.addColorStop(.7, '#0b0c17'); bg.addColorStop(1, '#070811');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, WORLD_W, WORLD_H);

      // 深空背景中的微尘与远处岩层，不作为可行走地面。
      for (let i = 0; i < 1500; i++) {
        const x = rand() * WORLD_W, y = rand() * WORLD_H;
        const r = .5 + rand() * 2.4;
        ctx.fillStyle = rand() < .55 ? `rgba(153,123,157,${.025 + rand() * .07})` : `rgba(5,4,9,${.08 + rand() * .16})`;
        circle(ctx, x, y, r); ctx.fill();
      }
      for (let i = 0; i < 80; i++) {
        const x = rand() * WORLD_W, y = rand() * WORLD_H;
        ctx.strokeStyle = `rgba(114,83,121,${.035 + rand() * .04})`;
        ctx.lineWidth = 1 + rand() * 3;
        ctx.beginPath(); ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + 35 + rand() * 90, y - 20 + rand() * 40, x + 100 + rand() * 150, y + 10 - rand() * 30);
        ctx.stroke();
      }

      const regions = map.regions || [];
      const corridors = map.corridors || [];
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';

      // 悬崖：落地阴影、深色外壁、岩灰截面和亮沿，明确区分虚空与可行走地面。
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 28; ctx.shadowOffsetY = 22;
      for (const road of corridors) this.strokeCorridor(ctx, road, 30, '#05060d');
      for (const region of regions) this.fillRegion(ctx, region, 32, '#05060d');
      ctx.restore();
      for (const road of corridors) this.strokeCorridor(ctx, road, 22, '#151827');
      for (const region of regions) this.fillRegion(ctx, region, 24, '#151827');
      for (const road of corridors) this.strokeCorridor(ctx, road, 13, '#34364b');
      for (const region of regions) this.fillRegion(ctx, region, 15, '#34364b');
      for (const road of corridors) this.strokeCorridor(ctx, road, 6, '#55536a');
      for (const region of regions) this.fillRegion(ctx, region, 7, '#55536a');

      // 可行走地面：冷紫灰主色，与深色悬崖和绿色蜜露拉开色相。
      for (const road of corridors) this.strokeCorridor(ctx, road, 0, '#65617b');
      for (const region of regions) this.fillRegion(ctx, region, 0, '#65617b');
      for (const road of corridors) this.strokeCorridor(ctx, road, -15, 'rgba(87,86,111,.62)');
      for (const region of regions) this.fillRegion(ctx, region, -10, 'rgba(87,86,111,.62)');

      ctx.save();
      for (const region of regions) {
        const g = ctx.createRadialGradient(region.x, region.y, 20, region.x, region.y, Math.max(region.rx || 200, region.ry || 200) * 1.15);
        g.addColorStop(0, 'rgba(126,119,153,.25)');
        g.addColorStop(.68, 'rgba(83,78,108,.12)');
        g.addColorStop(1, 'rgba(35,34,54,0)');
        this.fillRegion(ctx, region, -16, g);
      }
      ctx.restore();

      for (const road of corridors) this.strokeCorridor(ctx, road, -Math.min(24, road.width * .16), 'rgba(173,164,207,.12)');
      for (const region of regions) this.strokeRegion(ctx, region, -18, 'rgba(202,192,232,.12)', 3);
      for (const region of regions) this.strokeRegion(ctx, region, 3, 'rgba(193,183,224,.28)', 2);

      this.drawCliffFacets(ctx, map);
      this.drawTerrainTexture(ctx, map, rand);

      // 主巢附近的势力色菌毯，只在地表层绘制。
      for (const n of map.nests || []) {
        const color = playerColor(this.state, n.playerId);
        const g = ctx.createRadialGradient(n.x, n.y, 16, n.x, n.y, 150);
        g.addColorStop(0, hexA(color, .18)); g.addColorStop(.65, hexA(color, .06)); g.addColorStop(1, hexA(color, 0));
        ctx.fillStyle = g; circle(ctx, n.x, n.y, 150); ctx.fill();
      }
      this.terrain = canvas;
      this.terrainMap = map;
    }

    strokeCorridor(ctx, road, inset, style) {
      const pts = road.points || [];
      if (pts.length < 2) return;
      const width = Math.max(12, (road.width || 150) + inset * 2);
      ctx.beginPath(); corridorPath(ctx, pts);
      ctx.strokeStyle = style; ctx.lineWidth = width; ctx.stroke();
    }

    regionTrace(ctx, region, inset) {
      const poly = region.polygon || [];
      if (!poly.length) return false;
      if (!inset) return polygonPath(ctx, poly);
      // 以区域中心收缩/扩张路径；polygon 本身仍是命中与小地图的真实边界。
      const cx = region.x != null ? region.x : poly.reduce((s, p) => s + p.x, 0) / poly.length;
      const cy = region.y != null ? region.y : poly.reduce((s, p) => s + p.y, 0) / poly.length;
      const scale = Math.max(.45, 1 + inset / Math.max(80, Math.min(region.rx || 240, region.ry || 240)));
      const pts = poly.map(p => ({ x: cx + (p.x - cx) * scale, y: cy + (p.y - cy) * scale }));
      return polygonPath(ctx, pts);
    }

    fillRegion(ctx, region, inset, style) {
      ctx.beginPath();
      if (!this.regionTrace(ctx, region, inset)) return;
      ctx.fillStyle = style; ctx.fill();
    }

    strokeRegion(ctx, region, inset, style, width) {
      ctx.beginPath();
      if (!this.regionTrace(ctx, region, inset)) return;
      ctx.strokeStyle = style; ctx.lineWidth = width || 2; ctx.stroke();
    }

    drawCliffFacets(ctx, map) {
      // 沿真实多边形外缘画岩块的受光面与断面；只在离屏地形缓存中执行一次。
      for (const region of map.regions || []) {
        const poly = region.polygon || [];
        for (let i = 0; i < poly.length; i += 2) {
          const a = poly[i], b = poly[(i + 1) % poly.length];
          const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
          const nx = dy / len, ny = -dx / len;
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          const outward = (mx - region.x) * nx + (my - region.y) * ny > 0 ? 1 : -1;
          const x = mx + nx * outward * 15, y = my + ny * outward * 15;
          const height = 12 + (i % 3) * 5;
          ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan2(dy, dx));
          ctx.fillStyle = '#25283b'; ctx.strokeStyle = '#0b0c15'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(-len * .36, -4); ctx.lineTo(len * .34, -3);
          ctx.lineTo(len * .28, height); ctx.lineTo(-len * .25, height + 3); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.fillStyle = 'rgba(130,132,166,.18)';
          ctx.fillRect(-len * .3, -3, len * .58, 3);
          ctx.restore();
        }
      }
    }

    drawTerrainTexture(ctx, map, rand) {
      const all = (map.regions || []).concat(map.corridors || []);
      // 沿真实 polygon / 路径撒装饰，避免在深空背景上遍布石子。
      for (let i = 0; i < 1500; i++) {
        const item = all[Math.floor(rand() * all.length)];
        let x, y;
        if (item.polygon) {
          const a = item.polygon[Math.floor(rand() * item.polygon.length)];
          const cx = item.x, cy = item.y;
          const t = Math.sqrt(rand()) * .88;
          x = lerp(cx, a.x, t) + (rand() - .5) * 45;
          y = lerp(cy, a.y, t) + (rand() - .5) * 45;
        } else if (item.points && item.points.length > 1) {
          const seg = 1 + Math.floor(rand() * (item.points.length - 1));
          const a = item.points[seg - 1], b = item.points[seg];
          const t = rand(), normal = Math.atan2(b.y - a.y, b.x - a.x) + Math.PI / 2;
          const off = (rand() - .5) * (item.width || 140) * .8;
          x = lerp(a.x, b.x, t) + Math.cos(normal) * off;
          y = lerp(a.y, b.y, t) + Math.sin(normal) * off;
        } else continue;

        if (rand() < .56) {
          const r = .8 + rand() * 4.2;
          ctx.fillStyle = rand() < .5 ? 'rgba(22,15,25,.3)' : 'rgba(202,169,133,.16)';
          ellipse(ctx, x, y, r * (1 + rand()), r * .65, rand() * Math.PI); ctx.fill();
          if (r > 3) {
            ctx.strokeStyle = 'rgba(226,196,158,.1)'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(x - r * .5, y - r * .4); ctx.lineTo(x + r * .3, y - r * .7); ctx.stroke();
          }
        } else if (rand() < .78) {
          // 菌丝有分叉与微光，不使用旧道路虚线。
          ctx.strokeStyle = `rgba(194,164,201,${.055 + rand() * .08})`;
          ctx.lineWidth = .8 + rand() * 1.1;
          ctx.beginPath(); ctx.moveTo(x, y);
          ctx.quadraticCurveTo(x + 7 + rand() * 8, y - 8 - rand() * 8, x + 17 + rand() * 14, y - 4 - rand() * 12);
          ctx.stroke();
          if (rand() < .35) {
            ctx.beginPath(); ctx.moveTo(x + 10, y - 7); ctx.lineTo(x + 14 + rand() * 6, y - 15); ctx.stroke();
          }
        } else {
          this.drawSmallRock(ctx, x, y, 4 + rand() * 12, rand() * Math.PI);
        }
      }

      // 较大的岩石轮廓集中在区域边缘附近。
      for (const region of map.regions || []) {
        for (let i = 0; i < 7; i++) {
          const p = region.polygon[Math.floor(rand() * region.polygon.length)];
          if (!p) continue;
          const x = lerp(region.x, p.x, .88 + rand() * .08);
          const y = lerp(region.y, p.y, .88 + rand() * .08);
          this.drawRock(ctx, { x, y, rx: 12 + rand() * 25, ry: 8 + rand() * 18 }, true);
        }
      }
    }

    drawSmallRock(ctx, x, y, r, angle) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
      ctx.fillStyle = 'rgba(32,26,40,.5)'; ctx.strokeStyle = 'rgba(16,12,22,.45)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-r, r * .45); ctx.lineTo(-r * .65, -r * .55); ctx.lineTo(r * .15, -r); ctx.lineTo(r, -r * .15); ctx.lineTo(r * .55, r * .7); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(157,142,164,.12)';
      ctx.beginPath(); ctx.moveTo(-r * .55, -r * .45); ctx.lineTo(r * .1, -r * .8); ctx.lineTo(r * .45, -r * .15); ctx.lineTo(-r * .1, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
    }

    drawRock(ctx, o, world) {
      if (!o || !Number.isFinite(o.x) || !Number.isFinite(o.y)) return;
      const rx = o.rx || o.radius || 18, ry = o.ry || rx * .7;
      this.drawSmallRock(ctx, o.x, o.y, Math.max(rx, ry), world ? .2 : 0);
    }

    addMarker(x, y, type) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      this.markers.push({ x, y, life: .85, max: .85, type: type === 'attack' ? 'attack' : 'move' });
      if (this.markers.length > 30) this.markers.shift();
    }

    addEvents(events) {
      if (!events) return;
      for (const e of events) {
        if (e.type === 'command') this.markers.push({ x: e.x, y: e.y, life: .85, max: .85, type: e.targetId ? 'attack' : 'move' });
        if (['resource-captured', 'build-complete', 'nest-destroyed', 'frenzy', 'explosion', 'heal', 'gate-opened'].includes(e.type) || (e.type === 'projectile-hit' && e.splash > 0)) {
          const life = e.type === 'heal' ? .45 : e.type === 'explosion' ? .7 : 1.2;
          this.effects.push({
            ...e, life, max: life,
            color: e.type === 'heal' ? '#a9ffe0' : e.type === 'explosion' ? '#ffb35c' : e.playerId != null ? playerColor(this.state, e.playerId) : '#ffd45c'
          });
        }
      }
      if (this.markers.length > 30) this.markers.shift();
    }

    frame(dt) {
      this.time += dt;
      this.frames++; this.fpsTime += dt;
      if (this.fpsTime >= .5) {
        this.fps = Math.round(this.frames / this.fpsTime);
        this.samples.push(this.fps);
        if (this.samples.length > 120) this.samples.shift();
        this.frames = 0; this.fpsTime = 0;
      }
      for (const m of this.markers) m.life -= dt;
      this.markers = this.markers.filter(m => m.life > 0);
      for (const e of this.effects) e.life -= dt;
      this.effects = this.effects.filter(e => e.life > 0);
    }

    draw() {
      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.W, this.H);
      ctx.fillStyle = '#100b16'; ctx.fillRect(0, 0, this.W, this.H);
      if (!this.state) return;
      const z = this.camera.zoom;
      const cy = this.H * .42;
      ctx.save();
      ctx.translate(this.W / 2, cy); ctx.scale(z, z); ctx.translate(-this.camera.x, -this.camera.y);
      const view = this.viewWorld();
      if (this.terrain) ctx.drawImage(this.terrain, 0, 0);
      this.drawTerritory(ctx, view);
      this.drawPads(ctx, view);
      this.drawResources(ctx, view);
      this.drawHives(ctx, view);
      this.drawGates(ctx, view);
      this.drawNests(ctx, view);
      this.drawBuildings(ctx, view);
      this.drawUnits(ctx, view);
      this.drawProjectiles(ctx, view);
      this.drawMarkers(ctx, view);
      ctx.restore();
      this.drawSelectionBox(ctx);
      this.drawEdgeHints(ctx);
    }

    drawTerritory(ctx, view) {
      const state = this.state;
      ctx.save(); ctx.lineCap = 'round';
      for (const n of state.map.resources || []) {
        if (n.owner < 0 || !this.isVisible(n.x, n.y, 100)) continue;
        const p = state.players[n.owner];
        if (!p || !p.alive) continue;
        const pulse = 1 + Math.sin(this.time * 2 + n.id) * .04;
        ctx.strokeStyle = hexA(p.color, .48); ctx.lineWidth = 3;
        ellipse(ctx, n.x, n.y + 8, 59 * pulse, 36 * pulse); ctx.stroke();
      }
      ctx.restore();
    }

    isVisible(x, y, pad) {
      const v = this.viewWorld(); pad = pad || 100;
      return x > v.left - pad && x < v.right + pad && y > v.top - pad && y < v.bottom + pad;
    }

    drawResources(ctx, view) {
      const state = this.state;
      for (const n of state.map.resources || []) {
        if (!this.isVisible(n.x, n.y, 105)) continue;
        const owner = n.owner >= 0 ? state.players[n.owner] : null;
        const color = owner ? owner.color : '#a89a83';
        const rich = n.richness === 'rich';
        const home = n.richness === 'home' || n.home;
        ctx.save(); ctx.translate(n.x, n.y);
        ctx.fillStyle = 'rgba(10,7,14,.34)'; ellipse(ctx, 2, 20, rich ? 62 : 53, 24); ctx.fill();
        const glow = ctx.createRadialGradient(0, 0, 8, 0, 0, 60);
        glow.addColorStop(0, owner ? hexA(color, .19) : 'rgba(207,187,132,.1)'); glow.addColorStop(1, hexA(color, 0));
        ctx.fillStyle = glow; circle(ctx, 0, 0, 62); ctx.fill();

        // 归属环：实线为已占领，虚线为中立；争夺进度另行显示。
        ctx.strokeStyle = hexA(color, n.capture ? .95 : .5); ctx.lineWidth = 3;
        if (n.owner < 0) ctx.setLineDash([7, 7]);
        ellipse(ctx, 0, 10, rich ? 59 : 51, rich ? 36 : 31); ctx.stroke();
        ctx.setLineDash([]);
        if (owner) {
          ctx.fillStyle = hexA(color, .13); ellipse(ctx, 0, 10, rich ? 59 : 51, rich ? 36 : 31); ctx.fill();
          ctx.fillStyle = color; circle(ctx, -47, -19, 8); ctx.fill();
          ctx.strokeStyle = '#251a24'; ctx.lineWidth = 2; ctx.stroke();
        }

        // 蜜露晶簇：多切面、高光与悬浮蜜滴。
        const count = rich ? 5 : 3;
        for (let i = 0; i < count; i++) {
          const a = i * 2.15 + n.id * .37;
          const x = Math.cos(a) * (12 + i * 5);
          const y = Math.sin(a) * 8 + 3;
          const h = (rich ? 25 : 18) + (i % 2) * 6;
          this.drawHoneyCrystal(ctx, x, y, 8 + (i % 2) * 2, h, -.3 + i * .19);
        }

        // 蚜虫与蜜露：小虫有头胸腹、触角和腿，而非旧牧场建筑。
        const aphids = home ? 2 : rich ? 3 : 2;
        for (let i = 0; i < aphids; i++) {
          const a = -1.1 + i * 1.15 + Math.sin(n.id) * .2;
          this.drawAphid(ctx, Math.cos(a) * 31, 14 + Math.sin(a) * 8, .72 + (i % 2) * .1, a);
        }
        const bob = Math.sin(this.time * 2.8 + n.id) * 2;
        ctx.fillStyle = '#ffe88c'; ctx.shadowColor = '#ffd45c'; ctx.shadowBlur = 10;
        ctx.beginPath(); ctx.moveTo(0, -37 + bob); ctx.quadraticCurveTo(7, -27 + bob, 0, -23 + bob); ctx.quadraticCurveTo(-7, -27 + bob, 0, -37 + bob); ctx.fill();
        ctx.shadowBlur = 0;

        if (rich) this.label(ctx, '富蜜', 0, -49, '#fff0a7', 12);
        if (n.capture) {
          const claimant = playerColor(state, n.capture.playerId, '#ffd45c');
          this.worldBar(ctx, 0, -58, 72, n.capture.progress / C.match.captureSeconds, claimant, 7);
          this.label(ctx, '占领中', 0, -66, '#fff4df', 10);
        } else {
          const rate = C.match.resourceIncomePerSecond;
          const label = owner ? `${owner.short} · +${rate.toFixed(2)}/s` : `${home ? '巢区蜜露' : '中立蜜露'} +${rate.toFixed(2)}/s`;
          this.label(ctx, label, 0, 47, owner ? '#fff5e6' : '#c9bda9', 10.5);
        }
        ctx.restore();
      }
    }

    drawHives(ctx, view) {
      for (const h of this.state.map.hives || []) {
        if (!this.isVisible(h.x, h.y, 130)) continue;
        const owner = h.owner >= 0 ? this.state.players[h.owner] : null;
        const color = owner ? owner.color : '#c4a16b';
        ctx.save(); ctx.translate(h.x, h.y);
        const pulse = 1 + Math.sin(this.time * 2.2 + h.numericId) * .025;
        ctx.scale(pulse, pulse);
        ctx.fillStyle = 'rgba(9,6,12,.4)'; ellipse(ctx, 4, 26, 61, 31); ctx.fill();
        const glow = ctx.createRadialGradient(0, 0, 10, 0, 0, 72);
        glow.addColorStop(0, hexA(color, .2)); glow.addColorStop(1, hexA(color, 0));
        ctx.fillStyle = glow; circle(ctx, 0, 0, 72); ctx.fill();
        ctx.strokeStyle = hexA(color, h.capture ? .95 : .58); ctx.lineWidth = 3;
        if (!owner) ctx.setLineDash([8, 7]);
        ellipse(ctx, 0, 13, 57, 34); ctx.stroke(); ctx.setLineDash([]);
        if (owner) { ctx.fillStyle = hexA(color, .1); ellipse(ctx, 0, 13, 57, 34); ctx.fill(); }

        // 野外蜂巢：多层蜡质六边形与狭小入口，不是可建造的圆形基座。
        const comb = (x, y, r, fill) => {
          ctx.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = Math.PI / 6 + i * Math.PI / 3;
            const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
            if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
          ctx.strokeStyle = '#3b2922'; ctx.lineWidth = 3; ctx.stroke();
          ctx.strokeStyle = 'rgba(255,225,147,.28)'; ctx.lineWidth = 1.4;
          ctx.beginPath(); ctx.moveTo(x - r * .45, y - r * .35); ctx.lineTo(x, y - r * .62); ctx.lineTo(x + r * .42, y - r * .34); ctx.stroke();
        };
        comb(-25, 5, 22, '#765033'); comb(24, 4, 23, '#8a5c35'); comb(0, -13, 31, '#a66f38');
        comb(-17, -19, 12, '#c18a45'); comb(18, -18, 11, '#b77d3e');
        ctx.fillStyle = '#24171b'; ellipse(ctx, 0, 5, 13, 10); ctx.fill();
        ctx.strokeStyle = hexA(color, .8); ctx.lineWidth = 2; ctx.stroke();
        // 兵蚁在入口进出的微小剪影。
        const bob = Math.sin(this.time * 4 + h.numericId) * 2;
        ctx.fillStyle = '#2b1b20'; ellipse(ctx, 0, 9 + bob, 5, 8); ctx.fill();
        circle(ctx, 0, 1 + bob, 4); ctx.fill();
        if (owner) {
          ctx.fillStyle = color; circle(ctx, -44, -28, 7); ctx.fill();
          ctx.strokeStyle = '#241923'; ctx.lineWidth = 2; ctx.stroke();
        }
        this.drawNestTier(ctx, h.tier || 1, color, true);
        this.label(ctx, `${h.tier || 1}级`, 43, -38, '#ffe3a3', 10, true);
        if (h.upgradeRemaining > 0) this.worldBar(ctx, 0, -73, 76, 1 - h.upgradeRemaining / this.upgradeTotal(h, true), '#8fc8ff', 5);
        if (h.capture) {
          const claimant = playerColor(this.state, h.capture.playerId, '#ffd45c');
          this.worldBar(ctx, 0, -61, 82, h.capture.progress / C.match.hiveCaptureSeconds, claimant, 7);
          this.label(ctx, '争夺中 ' + Math.floor(h.capture.progress / C.match.hiveCaptureSeconds * 100) + '%', 0, -71, '#fff4df', 10);
        } else {
          this.label(ctx, owner ? `${owner.short}·虫巢 ${h.tier || 1}级` : `中立虫巢 · ${h.tier || 1}级`, 0, 51, owner ? '#fff2dc' : '#d8c49d', 10.5);
          if (h.queue.length) this.label(ctx, `生产 ${h.queue.length}`, 0, -50, hexA(color, .95), 9);
        }
        ctx.restore();
      }
    }

    drawHoneyCrystal(ctx, x, y, w, h, rotation) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(rotation);
      ctx.fillStyle = '#8c5928'; ctx.strokeStyle = '#4d3222'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-w * .7, h * .35); ctx.lineTo(-w, -h * .25); ctx.lineTo(-w * .2, -h); ctx.lineTo(w * .65, -h * .35); ctx.lineTo(w * .8, h * .3); ctx.closePath(); ctx.fill(); ctx.stroke();
      const g = ctx.createLinearGradient(-w, -h, w, h * .4);
      g.addColorStop(0, '#fff4a4'); g.addColorStop(.38, '#ffd45c'); g.addColorStop(1, '#d88932');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(-w * .55, h * .28); ctx.lineTo(-w * .72, -h * .23); ctx.lineTo(-w * .16, -h * .82); ctx.lineTo(w * .45, -h * .28); ctx.lineTo(w * .55, h * .25); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,221,.65)';
      ctx.beginPath(); ctx.moveTo(-w * .16, -h * .8); ctx.lineTo(-w * .3, -h * .15); ctx.lineTo(-w * .55, h * .22); ctx.lineTo(-w * .42, -h * .28); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,246,177,.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(-w * .12, -h * .62); ctx.lineTo(-w * .18, h * .1); ctx.stroke();
      ctx.restore();
    }

    drawAphid(ctx, x, y, scale, facing) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(facing + Math.PI / 2); ctx.scale(scale, scale);
      ctx.strokeStyle = '#314526'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      for (let side = -1; side <= 1; side += 2) {
        ctx.beginPath(); ctx.moveTo(side * 4, 1); ctx.lineTo(side * 10, 6); ctx.moveTo(side * 4, 5); ctx.lineTo(side * 9, 11); ctx.stroke();
      }
      ctx.fillStyle = '#8fdb62'; ctx.strokeStyle = '#2c492b'; ctx.lineWidth = 1.8;
      ellipse(ctx, 0, 4, 8, 10); ctx.fill(); ctx.stroke();
      circle(ctx, 0, -6, 5); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#d9ffb0'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(-4, 0); ctx.quadraticCurveTo(0, -3, 4, 0); ctx.stroke();
      ctx.restore();
    }

    drawPads(ctx, view) {
      const state = this.state;
      for (const pad of state.map.buildPads || []) {
        if (!this.isVisible(pad.x, pad.y, 80)) continue;
        const linked = pad.buildingId && state.buildings.find(b => b.id === pad.buildingId && b.alive);
        if (linked) continue;
        if (pad.frontierNest) { this.drawFrontierNest(ctx, pad.frontierNest); continue; }
        const own = pad.home >= 0 ? playerColor(state, pad.home) : '#b8a58d';
        ctx.save(); ctx.translate(pad.x, pad.y);
        ctx.fillStyle = 'rgba(10,7,14,.35)'; ellipse(ctx, 3, 14, 43, 23); ctx.fill();
        ctx.fillStyle = 'rgba(55,44,51,.85)'; ctx.strokeStyle = '#281e29'; ctx.lineWidth = 6;
        ellipse(ctx, 0, 6, 36, 23); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#5d5154'; ctx.strokeStyle = hexA(own, .55); ctx.lineWidth = 2.5;
        ellipse(ctx, 0, 3, 29, 18); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = 'rgba(224,202,171,.25)'; ctx.lineWidth = 2;
        for (let i = 0; i < 6; i++) {
          const a = i / 6 * Math.PI * 2;
          ctx.beginPath(); ctx.moveTo(Math.cos(a) * 23, 3 + Math.sin(a) * 14); ctx.lineTo(Math.cos(a) * 30, 3 + Math.sin(a) * 20); ctx.stroke();
        }
        // 空基座的锤子提示，独立于资源点。
        const bob = Math.sin(this.time * 3 + pad.id) * 2;
        ctx.translate(0, -35 + bob);
        ctx.fillStyle = '#f3c778'; ctx.strokeStyle = '#3c2b28'; ctx.lineWidth = 2;
        ctx.save(); ctx.rotate(-.55); rr(ctx, -3, -2, 6, 20, 2); ctx.fill(); ctx.stroke(); ctx.restore();
        rr(ctx, -12, -12, 23, 9, 3); ctx.fill(); ctx.stroke();
        ctx.restore();
      }
    }

    drawFrontierNest(ctx, h) {
      const state = this.state;
      const owner = h.owner >= 0 ? state.players[h.owner] : null;
      const color = owner ? owner.color : '#b8a58d';
      ctx.save(); ctx.translate(h.x, h.y);
      ctx.fillStyle = 'rgba(10,7,14,.38)'; ellipse(ctx, 3, 15, 47, 25); ctx.fill();
      const glow = ctx.createRadialGradient(0, 0, 5, 0, 0, 58);
      glow.addColorStop(0, hexA(color, .16)); glow.addColorStop(1, hexA(color, 0));
      ctx.fillStyle = glow; circle(ctx, 0, 0, 58); ctx.fill();
      ctx.strokeStyle = hexA(color, h.capture ? .95 : .6); ctx.lineWidth = 3;
      if (!owner) ctx.setLineDash([7, 7]);
      ellipse(ctx, 0, 6, 43, 27); ctx.stroke(); ctx.setLineDash([]);
      if (owner) { ctx.fillStyle = hexA(color, .1); ellipse(ctx, 0, 6, 43, 27); ctx.fill(); }
      ctx.fillStyle = '#594438'; ctx.strokeStyle = '#241a22'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(-30, 9); ctx.quadraticCurveTo(-34, -23, 0, -28); ctx.quadraticCurveTo(34, -23, 30, 9); ctx.quadraticCurveTo(0, 24, -30, 9); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#241820'; ellipse(ctx, 0, 7, 13, 10); ctx.fill();
      ctx.strokeStyle = hexA(color, .8); ctx.lineWidth = 2; ctx.stroke();
      for (const x of [-19, 19]) { ctx.fillStyle = hexA(color, .5); circle(ctx, x, -8, 4); ctx.fill(); }
      this.drawNestTier(ctx, h.tier || 1, color, true);
      this.label(ctx, `${h.tier || 1}级`, 31, -34, '#ffe3a3', 9.5, true);
      if (owner) { ctx.fillStyle = color; circle(ctx, -36, -22, 6); ctx.fill(); ctx.strokeStyle = '#241923'; ctx.lineWidth = 2; ctx.stroke(); }
      if (h.capture) {
        const claimant = playerColor(state, h.capture.playerId, '#ffd45c');
        this.worldBar(ctx, 0, -48, 68, h.capture.progress / C.match.hiveCaptureSeconds, claimant, 6);
        this.label(ctx, '占领中', 0, -56, '#fff4df', 10);
      } else {
        this.label(ctx, owner ? `${owner.short}·小巢 ${h.tier}级` : '中立小巢 · 占领升级', 0, 43, owner ? '#fff2dc' : '#d8c49d', 10.5);
        if (h.queue.length) this.label(ctx, `生产 ${h.queue.length}`, 0, -43, color, 9);
      }
      if (h.upgradeRemaining > 0) this.worldBar(ctx, 0, -48, 68, 1 - h.upgradeRemaining / 6, '#e6c184', 5);
      ctx.restore();
    }

    drawGates(ctx, view) {
      const state = this.state;
      // 与 map.barrierBlocks 同源：沿墙方向计算门洞区间，支持外墙和斜向队友墙。
      for (const wall of state.map.barriers || []) {
        if (!this.isVisible((wall.x1 + wall.x2) / 2, (wall.y1 + wall.y2) / 2, 700)) continue;
        const geom = state.map.wallGeometry(wall);
        const wallGates = (state.map.gates || []).filter(g => g.wall === wall.id);
        ctx.save(); ctx.lineCap = 'round';
        const intervals = wallGates.map(g => {
          const center = g.along == null ? state.map.projectOnWall(wall, g.x, g.y).along : g.along;
          return { a: center - g.halfWidth, b: center + g.halfWidth, open: g.open };
        }).sort((a, b) => a.a - b.a);
        let cursor = 0;
        const segments = [];
        const point = along => ({ x: wall.x1 + geom.ux * along, y: wall.y1 + geom.uy * along });
        for (const hole of intervals) {
          if (hole.a > cursor) segments.push([cursor, Math.max(cursor, hole.a)]);
          // 开放区间是缺口，不能再作为实体墙段绘制。
          cursor = Math.max(cursor, hole.b);
        }
        if (cursor < geom.length) segments.push([cursor, geom.length]);
        for (const [a, b] of segments) {
          if (b - a < 8) continue;
          const p1 = point(a), p2 = point(b);
          ctx.strokeStyle = '#080910'; ctx.lineWidth = wall.kind === 'buddy' ? 60 : 68;
          ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
          ctx.strokeStyle = wall.kind === 'buddy' ? '#292d43' : '#333044'; ctx.lineWidth = wall.kind === 'buddy' ? 43 : 50;
          ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
          ctx.strokeStyle = wall.kind === 'buddy' ? '#65739d' : '#79718b'; ctx.lineWidth = 3;
          const edgeOffset = -(wall.thickness || 28) * .72;
          ctx.beginPath();
          ctx.moveTo(p1.x + geom.nx * edgeOffset, p1.y + geom.ny * edgeOffset);
          ctx.lineTo(p2.x + geom.nx * edgeOffset, p2.y + geom.ny * edgeOffset); ctx.stroke();
          for (let along = a + 45; along < b; along += 95) {
            const p = point(along);
            ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(geom.uy, geom.ux));
            ctx.fillStyle = '#29222f'; ctx.strokeStyle = '#17111d'; ctx.lineWidth = 3;
            ctx.beginPath(); ctx.moveTo(-24, -20); ctx.lineTo(-5, -36); ctx.lineTo(23, -18); ctx.lineTo(14, 20); ctx.lineTo(-18, 22); ctx.closePath(); ctx.fill(); ctx.stroke();
            ctx.restore();
          }
        }
        ctx.restore();
      }
      for (const gate of state.map.gates || []) {
        if (!this.isVisible(gate.x, gate.y, 170)) continue;
        const openedBy = gate.openedBy == null ? null : state.players[gate.openedBy];
        ctx.save(); ctx.translate(gate.x, gate.y); ctx.rotate(gate.angle || 0);
        const hw = gate.halfWidth || 90;
        const thick = gate.thickness || 24;
        const buddy = !!gate.buddy;
        const accent = buddy ? '#82bfff' : '#ffd45c';
        if (gate.open) {
          // 开放：残缺石门框 + 通道光，不再用实体路障封住。
          ctx.fillStyle = '#45445c'; ctx.strokeStyle = '#0b0912'; ctx.lineWidth = 5;
          for (const side of [-1, 1]) {
            ctx.save(); ctx.translate(side * hw * .9, 0); ctx.rotate(side * .08);
            ctx.beginPath(); ctx.moveTo(-18, -thick - 10); ctx.lineTo(16, -thick - 6); ctx.lineTo(13, thick + 8); ctx.lineTo(-15, thick + 4); ctx.closePath(); ctx.fill(); ctx.stroke();
            ctx.fillStyle = 'rgba(190,166,202,.2)'; ctx.fillRect(-9, -thick * .7, 6, thick * 1.2);
            ctx.restore();
          }
          const beam = ctx.createLinearGradient(-hw, 0, hw, 0);
          beam.addColorStop(0, 'rgba(113,234,204,0)'); beam.addColorStop(.5, 'rgba(143,255,220,.24)'); beam.addColorStop(1, 'rgba(113,234,204,0)');
          ctx.fillStyle = beam; ctx.fillRect(-hw * .8, -thick * .55, hw * 1.6, thick * 1.1);
          ctx.strokeStyle = 'rgba(164,255,224,.5)'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(-hw * .6, 0); ctx.lineTo(hw * .6, 0); ctx.stroke();
        } else {
          // 封闭：石门、晶簇与木刺共同构成路障。
          ctx.fillStyle = 'rgba(8,6,12,.45)'; ellipse(ctx, 5, 12, hw + 16, thick + 15); ctx.fill();
          ctx.fillStyle = '#3b354d'; ctx.strokeStyle = '#0b0912'; ctx.lineWidth = 6;
          ctx.beginPath(); ctx.moveTo(-hw, -thick); ctx.lineTo(hw * .88, -thick * .85); ctx.lineTo(hw, thick * .7); ctx.lineTo(-hw * .92, thick); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.strokeStyle = hexA(accent, .58); ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(-hw * .86, -thick + 5); ctx.lineTo(hw * .78, -thick * .76 + 5); ctx.stroke();
          ctx.strokeStyle = 'rgba(206,198,228,.22)'; ctx.lineWidth = 2;
          for (let i = -2; i <= 2; i++) {
            ctx.beginPath(); ctx.moveTo(i * hw * .32, -thick * .7); ctx.lineTo(i * hw * .27 + 9, thick * .65); ctx.stroke();
          }
          for (let i = 0; i < 5; i++) {
            const x = -hw * .7 + i * hw * .34;
            ctx.fillStyle = i % 2 ? '#6b536f' : '#80647d'; ctx.strokeStyle = '#211724'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(x - 9, -thick * .65); ctx.lineTo(x, -thick - 17 - (i % 3) * 5); ctx.lineTo(x + 10, -thick * .55); ctx.closePath(); ctx.fill(); ctx.stroke();
          }
          ctx.strokeStyle = '#8a6041'; ctx.lineWidth = 6; ctx.lineCap = 'round';
          for (let i = 0; i < 4; i++) {
            const x = -hw * .55 + i * hw * .35;
            ctx.beginPath(); ctx.moveTo(x - 13, thick + 7); ctx.lineTo(x + 7, -thick - 10); ctx.stroke();
          }
          ctx.fillStyle = '#d7b36d'; circle(ctx, 0, 0, 12); ctx.fill(); ctx.strokeStyle = '#4a3425'; ctx.lineWidth = 3; ctx.stroke();
          ctx.fillStyle = '#3c2a25'; ctx.font = `1000 13px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('×', 0, 1); ctx.textBaseline = 'alphabetic';
        }
        ctx.restore();

        const labelY = gate.y - (gate.thickness || 24) - 40;
        const label = !gate.open
          ? `${gate.buddy ? '队友门' : gate.name || '隘口'}  ${gate.cost}蜜露`
          : openedBy ? `${gate.name || '隘口'} · ${openedBy.short}已开启` : `${gate.name || '隘口'} · 已开启`;
        ctx.save();
        ctx.font = `1000 ${gate.open ? 10 : 11}px ${FONT}`;
        const width = Math.min(230, ctx.measureText(label).width + 18);
        ctx.fillStyle = 'rgba(8,8,15,.88)'; ctx.strokeStyle = gate.open ? 'rgba(111,231,196,.55)' : hexA(accent, .7);
        ctx.lineWidth = 1.5;
        rr(ctx, gate.x - width / 2, labelY - 12, width, 24, 8); ctx.fill(); ctx.stroke();
        ctx.restore();
        this.label(ctx, label, gate.x, labelY + 4, gate.open ? '#a9f5dc' : accent, gate.open ? 10 : 11, false);
      }
    }

    drawNests(ctx, view) {
      for (const n of this.state.nests || []) {
        if (!this.isVisible(n.x, n.y, 160)) continue;
        const p = this.state.players[n.playerId] || C.players[n.playerId];
        const color = p ? p.color : '#a99b86';
        ctx.save(); ctx.translate(n.x, n.y);
        if (!n.alive) {
          ctx.globalAlpha = .55; ctx.fillStyle = '#211923'; ctx.strokeStyle = '#120e15'; ctx.lineWidth = 7;
          ellipse(ctx, 0, 15, 67, 44); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#0b080e'; ellipse(ctx, 0, 13, 32, 22); ctx.fill();
          this.label(ctx, '已失守', 0, -38, '#b8a7b6', 13);
          ctx.restore(); continue;
        }
        const pulse = 1 + Math.sin(this.time * 2.4 + n.playerId) * .025; ctx.scale(pulse, pulse);
        const g = ctx.createRadialGradient(0, 5, 20, 0, 5, 88); g.addColorStop(0, '#946a50'); g.addColorStop(1, '#49333a');
        ctx.fillStyle = 'rgba(15,10,18,.35)'; ellipse(ctx, 5, 31, 76, 41); ctx.fill();
        ctx.fillStyle = g; ctx.strokeStyle = '#261b24'; ctx.lineWidth = 7;
        ctx.beginPath(); ctx.moveTo(-67, 24); ctx.bezierCurveTo(-78, -28, -38, -61, 0, -61); ctx.bezierCurveTo(43, -61, 78, -24, 67, 24); ctx.bezierCurveTo(48, 51, -48, 51, -67, 24); ctx.closePath(); ctx.fill(); ctx.stroke();

        // 阶位通过外层石环、角与刻纹体现，而不仅是颜色。
        this.drawNestTier(ctx, n.tier || 1, color, false);
        ctx.fillStyle = '#1a121b'; ellipse(ctx, 0, 20, 35, 25); ctx.fill();
        ctx.strokeStyle = hexA(color, .85); ctx.lineWidth = 4; ctx.stroke();
        ctx.save(); ctx.translate(0, 4);
        ctx.fillStyle = color; ctx.strokeStyle = '#2a1d26'; ctx.lineWidth = 2.5;
        ellipse(ctx, 0, 9, 20, 15); ctx.fill(); ctx.stroke();
        circle(ctx, 0, -9, 17); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = '#2a1d26'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-8, -22); ctx.quadraticCurveTo(-17, -35, -20, -29); ctx.moveTo(8, -22); ctx.quadraticCurveTo(17, -35, 20, -29); ctx.stroke();
        ctx.fillStyle = '#fff'; circle(ctx, -6, -10, 4); ctx.fill(); circle(ctx, 6, -10, 4); ctx.fill();
        ctx.fillStyle = '#251824'; circle(ctx, -5, -9, 2); ctx.fill(); circle(ctx, 7, -9, 2); ctx.fill();
        if ((n.tier || 1) >= 2) {
          ctx.fillStyle = '#ffd45c'; ctx.strokeStyle = '#5b3b25'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(-13, -25); ctx.lineTo(-16, -38); ctx.lineTo(-5, -31); ctx.lineTo(0, -43); ctx.lineTo(6, -31); ctx.lineTo(17, -38); ctx.lineTo(13, -25); ctx.closePath(); ctx.fill(); ctx.stroke();
        }
        ctx.restore();

        ctx.fillStyle = color; ctx.strokeStyle = '#251a24'; ctx.lineWidth = 3;
        circle(ctx, -57, -44, 18); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#1e1720'; ctx.font = `1000 13px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p ? p.short : '', -57, -43); ctx.textBaseline = 'alphabetic';
        if (n.hp < n.maxHp) this.worldBar(ctx, 0, -88, 100, n.hp / n.maxHp, color, 8, `${Math.ceil(n.hp)}`);
        else this.label(ctx, `${p ? p.name : '蚁后巢'} · ${n.tier || 1}级`, 0, -82, '#fff1df', 12);
        if (n.upgradeRemaining > 0) {
          const total = this.upgradeTotal(n, false);
          this.worldBar(ctx, 0, -108, 78, 1 - n.upgradeRemaining / total, '#8fc8ff', 5);
          this.label(ctx, `升级至 ${n.upgradingTo} 级`, 0, -115, '#c7e6ff', 9.5);
        }
        if (n.hitFlash > 0) { ctx.globalAlpha = Math.min(.65, n.hitFlash * 3); ctx.fillStyle = '#fff'; circle(ctx, 0, 0, 68); ctx.fill(); ctx.globalAlpha = 1; }
        ctx.restore();
      }
    }

    drawNestTier(ctx, tier, color, small) {
      tier = clamp(tier || 1, 1, 3);
      const scale = small ? .62 : 1;
      ctx.save(); ctx.scale(scale, scale);
      ctx.strokeStyle = tier >= 2 ? '#d3b078' : '#79604e';
      ctx.lineWidth = tier >= 3 ? 4 : 2.5;
      for (let i = 0; i < tier + 1; i++) {
        const a = Math.PI * (.15 + i * .7 / Math.max(1, tier));
        const x = Math.cos(a) * 58, y = Math.sin(a) * 33 + 8;
        ctx.beginPath(); ctx.moveTo(x - 5, y + 3); ctx.lineTo(x, y - (tier >= 3 ? 12 : 8)); ctx.lineTo(x + 5, y + 3); ctx.stroke();
      }
      if (tier >= 2) {
        ctx.strokeStyle = hexA(color, .7); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 8, 46, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
      }
      if (tier >= 3) {
        ctx.fillStyle = '#ffd45c';
        for (const x of [-34, 0, 34]) {
          ctx.beginPath(); ctx.moveTo(x - 4, -52); ctx.lineTo(x, -64); ctx.lineTo(x + 4, -52); ctx.closePath(); ctx.fill();
        }
      }
      ctx.restore();
    }

    upgradeTotal(n, small) {
      const def = C.match.levels[clamp((n.upgradingTo || n.tier || 1) - 1, 0, 2)];
      return Math.max(.1, def.upgradeTime || 1);
    }

    drawBuildings(ctx, view) {
      const state = this.state;
      for (const b of state.buildings || []) {
        if (!b.alive || !this.isVisible(b.x, b.y, 100)) continue;
        const p = state.players[b.playerId];
        const color = p ? p.color : '#a99782';
        ctx.save(); ctx.translate(b.x, b.y);
        if (!b.complete) {
          const progress = clamp(1 - b.remaining / Math.max(.1, C.match.smallNestBuildTime), 0, 1);
          ctx.strokeStyle = '#e6c184'; ctx.lineWidth = 4; ctx.setLineDash([6, 6]);
          ellipse(ctx, 0, 5, 34, 22); ctx.stroke(); ctx.setLineDash([]);
          ctx.globalAlpha = .45 + progress * .55;
          ctx.fillStyle = '#6d5141'; ctx.strokeStyle = '#2b1d25'; ctx.lineWidth = 4;
          ctx.beginPath(); ctx.moveTo(-25, 19); ctx.lineTo(-18, -13 * progress); ctx.quadraticCurveTo(0, -30 * progress, 18, -13 * progress); ctx.lineTo(25, 19); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.globalAlpha = 1;
          this.worldBar(ctx, 0, -43, 62, progress, '#ffd45c', 6);
          this.label(ctx, `建造 ${Math.floor(progress * 100)}%`, 0, -51, '#ffe5a8', 10);
          ctx.restore(); continue;
        }

        ctx.fillStyle = 'rgba(10,7,14,.35)'; ellipse(ctx, 4, 20, 43, 23); ctx.fill();
        ctx.fillStyle = '#3b2a31'; ctx.strokeStyle = '#211820'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(-29, 19); ctx.lineTo(-21, -15); ctx.quadraticCurveTo(0, -35, 21, -15); ctx.lineTo(29, 19); ctx.closePath(); ctx.fill(); ctx.stroke();
        const nestGrad = ctx.createRadialGradient(-7, -8, 3, 0, 4, 34);
        nestGrad.addColorStop(0, '#9a7254'); nestGrad.addColorStop(1, '#5b403a');
        ctx.fillStyle = nestGrad;
        ctx.beginPath(); ctx.moveTo(-23, 17); ctx.lineTo(-16, -11); ctx.quadraticCurveTo(0, -26, 16, -11); ctx.lineTo(23, 17); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#1a131c'; ellipse(ctx, 0, 11, 13, 10); ctx.fill();
        ctx.strokeStyle = hexA(color, .9); ctx.lineWidth = 2.5; ctx.stroke();
        ctx.fillStyle = color; circle(ctx, -20, -17, 6); ctx.fill(); ctx.strokeStyle = '#251b24'; ctx.lineWidth = 2; ctx.stroke();
        this.drawNestTier(ctx, b.tier || 1, color, true);

        if (b.upgradeRemaining > 0) {
          this.worldBar(ctx, 0, -52, 58, 1 - b.upgradeRemaining / this.upgradeTotal(b, true), '#8fc8ff', 5);
        } else if (b.queue && b.queue.length && b.queue[0].total) {
          const q = b.queue[0];
          this.worldBar(ctx, 0, -52, 58, 1 - q.remaining / q.total, color, 4);
        }
        if (b.hp < b.maxHp) this.worldBar(ctx, 0, -61, 60, b.hp / b.maxHp, '#ffb05c', 5, `${Math.ceil(b.hp)}`);
        else this.label(ctx, `小蚁巢 ${b.tier || 1}级`, 0, -57, '#f6e7d4', 9.5);
        if (b.hitFlash > 0) { ctx.globalAlpha = Math.min(.55, b.hitFlash * 3); ctx.fillStyle = '#fff'; circle(ctx, 0, 0, 38); ctx.fill(); ctx.globalAlpha = 1; }
        ctx.restore();
      }
    }

    antGeometry(u) {
      const trait = C.players[u.playerId] ? C.players[u.playerId].trait : 'round';
      const tier = this.unitTier(u);
      let size = u.type === 'major' ? 1.2 : u.type === 'archer' || u.type === 'medic' ? .9 : 1;
      if (tier >= 3) size *= 1.1;
      if (trait === 'long') size *= 1.04;
      if (trait === 'double') size *= .96;
      const head = u.type === 'major' ? 11.5 : 8;
      return { trait, tier, size, head, abdomen: u.type === 'bomber' ? 12 : u.type === 'acid' ? 10.5 : 8 };
    }

    unitTier(u) {
      if (u.tier) return clamp(u.tier, 1, 3);
      const roster = C.factions[u.playerId] && C.factions[u.playerId].roster;
      const entry = roster && roster.find(r => r.type === u.type);
      return entry ? entry.tier : 1;
    }

    drawAnt(ctx, u, selected) {
      const p = this.state.players[u.playerId] || C.players[u.playerId];
      const def = C.units[u.type];
      const geo = this.antGeometry(u);
      const { trait, tier, size, head, abdomen } = geo;
      ctx.save(); ctx.translate(u.x, u.y);
      if (u.fuse > 0) {
        const fuseTotal = def.fuse || .85;
        const progress = 1 - clamp(u.fuse / fuseTotal, 0, 1);
        const radius = (def.splash || 62) * (.72 + progress * .28);
        ctx.fillStyle = `rgba(255,74,58,${.08 + progress * .16})`;
        ctx.strokeStyle = `rgba(255,196,87,${.55 + progress * .45})`;
        ctx.lineWidth = 2 + progress * 2.5;
        ctx.setLineDash([8, 5]); circle(ctx, 0, 0, radius); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
        ctx.strokeStyle = '#fff0b0'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 0, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress); ctx.stroke();
      }
      if (selected) {
        ctx.strokeStyle = '#baffdf'; ctx.lineWidth = 2.5; ctx.globalAlpha = .95;
        ellipse(ctx, 0, 5, u.radius + 8, (u.radius + 8) * .62); ctx.stroke(); ctx.globalAlpha = 1;
      }
      ctx.fillStyle = 'rgba(10,7,13,.3)'; ellipse(ctx, 1, 7, 12 * size, 6 * size); ctx.fill();
      ctx.rotate((u.facing == null ? 0 : u.facing) + Math.PI / 2); // 素材默认头朝上。
      const walk = Math.sin(u.walk + Number(String(u.id).split(':')[1] || 0)) * 2.5;
      ctx.scale(size, size);
      ctx.lineCap = 'round'; ctx.strokeStyle = '#2a1b22'; ctx.lineWidth = 2.2;
      for (let side = -1; side <= 1; side += 2) {
        for (let i = 0; i < 3; i++) {
          const y = -5 + i * 6, swing = i % 2 ? walk : -walk;
          ctx.beginPath(); ctx.moveTo(side * 4, y); ctx.lineTo(side * (10 + Math.abs(swing) * .3), y + swing * .5); ctx.lineTo(side * (trait === 'long' ? 18 : 15), y + 5 + swing); ctx.stroke();
        }
      }

      // 腹部因势力与兵种变化；高阶增加背纹、尖刺和体积。
      ctx.fillStyle = p.color; ctx.strokeStyle = '#2a1b22'; ctx.lineWidth = 2.2;
      ellipse(ctx, 0, 10, trait === 'double' ? abdomen * .82 : abdomen, trait === 'long' ? 14 : 12); ctx.fill(); ctx.stroke();
      if (trait === 'double') {
        ellipse(ctx, -5, 13, abdomen * .48, 9); ctx.fill(); ctx.stroke();
        ellipse(ctx, 5, 13, abdomen * .48, 9); ctx.fill(); ctx.stroke();
      }
      ctx.strokeStyle = hexA(p.dark || '#2a1b22', .85); ctx.lineWidth = 1.3;
      for (let i = 0; i < Math.min(3, tier); i++) {
        ctx.beginPath(); ctx.moveTo(-abdomen * .55, 7 + i * 4); ctx.quadraticCurveTo(0, 10 + i * 3, abdomen * .55, 7 + i * 4); ctx.stroke();
      }
      if (tier >= 3) {
        ctx.fillStyle = '#f6d28a';
        for (const side of [-1, 1]) {
          ctx.beginPath(); ctx.moveTo(side * abdomen * .7, 8); ctx.lineTo(side * (abdomen + 5), 4); ctx.lineTo(side * abdomen * .8, 13); ctx.closePath(); ctx.fill();
        }
      }

      ctx.fillStyle = u.type === 'acid' ? '#a9d957' : '#704637';
      ellipse(ctx, 0, 0, 6.5, 7); ctx.fill(); ctx.stroke();
      if (tier >= 2) {
        ctx.strokeStyle = '#e6c28a'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(-5, -2); ctx.lineTo(0, -5); ctx.lineTo(5, -2); ctx.stroke();
      }

      // 头型：round 圆润、long 细长、double 宽头；tier 决定角/巨颚。
      ctx.fillStyle = u.hitFlash > 0 ? '#ffffff' : def.color;
      if (trait === 'long') ellipse(ctx, 0, -11, head * .82, head * 1.12);
      else if (trait === 'double') ellipse(ctx, 0, -10, head * 1.18, head * .86);
      else circle(ctx, 0, -10, head);
      ctx.fill(); ctx.stroke();
      if (tier >= 2 || u.type === 'major') {
        ctx.strokeStyle = tier >= 3 ? '#fff0c2' : '#d6b17a'; ctx.lineWidth = tier >= 3 ? 3 : 2.3;
        ctx.beginPath(); ctx.moveTo(-head * .65, -17); ctx.quadraticCurveTo(-head * 1.05, -23, -head * .9, -26);
        ctx.moveTo(head * .65, -17); ctx.quadraticCurveTo(head * 1.05, -23, head * .9, -26); ctx.stroke();
      }
      if (tier >= 3 && u.type !== 'major') {
        ctx.fillStyle = '#ffe0a0';
        ctx.beginPath(); ctx.moveTo(-3, -20); ctx.lineTo(0, -29); ctx.lineTo(3, -20); ctx.closePath(); ctx.fill();
      }

      // 触角、眼睛、上颚。
      ctx.strokeStyle = '#2a1b22'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(-4, -17); ctx.quadraticCurveTo(-11, -24, -9, -28); ctx.moveTo(4, -17); ctx.quadraticCurveTo(11, -24, 9, -28); ctx.stroke();
      ctx.fillStyle = '#fff'; circle(ctx, -3.5, -12, 2.5); ctx.fill(); circle(ctx, 3.5, -12, 2.5); ctx.fill();
      ctx.fillStyle = '#1d141d'; circle(ctx, -3, -11.5, 1.2); ctx.fill(); circle(ctx, 4, -11.5, 1.2); ctx.fill();
      const mandible = trait === 'mandible' || u.type === 'major' ? 5.5 : 3;
      const attackPulse = u.attackAnim > 0 ? Math.sin((1 - u.attackAnim / .24) * Math.PI) : 0;
      const chomp = Math.max(0, Math.sin(u.walk * 1.7 + (Number(String(u.id).split(':')[1]) || 0) * .71)) * .3 + attackPulse;
      const spread = 1 + chomp * .9, reach = mandible * (1 + attackPulse * .22);
      ctx.strokeStyle = '#3a2420'; ctx.lineWidth = u.type === 'major' ? 2.6 : 2;
      ctx.beginPath();
      ctx.moveTo(-3, -19); ctx.quadraticCurveTo(-4 - chomp * 3, -20 - reach * .55, -4 * spread, -20 - reach);
      ctx.lineTo(-1 - chomp * 2, -21 - reach * .72);
      ctx.moveTo(3, -19); ctx.quadraticCurveTo(4 + chomp * 3, -20 - reach * .55, 4 * spread, -20 - reach);
      ctx.lineTo(1 + chomp * 2, -21 - reach * .72); ctx.stroke();

      if (u.type === 'archer') {
        ctx.strokeStyle = '#e1f7ad'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, -7, 13, -1.1, 1.1); ctx.stroke();
      } else if (u.type === 'acid') {
        ctx.fillStyle = '#e8ff8a'; circle(ctx, 0, 12, 3 + Math.sin(this.time * 5) * .6); ctx.fill();
      } else if (u.type === 'medic') {
        ctx.fillStyle = '#f4fff8'; rr(ctx, -2, -14, 4, 10, 1); ctx.fill(); rr(ctx, -5, -11, 10, 4, 1); ctx.fill();
      } else if (u.type === 'bomber') {
        ctx.strokeStyle = '#3a2520'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, -20); ctx.quadraticCurveTo(7, -27, 9, -22); ctx.stroke();
        ctx.fillStyle = u.fuse > 0 || Math.sin(this.time * 10) > 0 ? '#ffeb69' : '#ff745c'; circle(ctx, 9, -23, u.fuse > 0 ? 4.5 : 2.5); ctx.fill();
      }
      ctx.restore();
      if (u.hp < u.maxHp || selected) this.worldBar(ctx, u.x, u.y - u.radius - 14, 29, u.hp / u.maxHp, p.color, 4);
    }

    buildAntSprites() {
      if (this.antSprites || !this.makeCanvas(84, 84)) return;
      this.antSprites = {};
      const oldTime = this.time;
      const types = new Set();
      for (const faction of C.factions || []) for (const entry of faction.roster || []) types.add(entry.type);
      if (!types.size) Object.keys(C.units).forEach(t => types.add(t));
      for (let playerId = 0; playerId < C.players.length; playerId++) {
        for (const type of types) {
          const canvas = this.makeCanvas(84, 84);
          const ctx = canvas.getContext('2d');
          const fake = { id: 'sprite:1', type, playerId, x: 42, y: 42, radius: 16, facing: 0, walk: 0, hp: 100, maxHp: 100, hitFlash: 0 };
          const oldState = this.state, oldSelected = this.selected;
          this.state = { players: C.players }; this.selected = new Set(); this.time = 0;
          this.drawAnt(ctx, fake, false);
          this.state = oldState; this.selected = oldSelected;
          this.antSprites[playerId + ':' + type] = canvas;
        }
      }
      this.time = oldTime;
    }

    drawUnits(ctx, view) {
      const v = this.viewWorld();
      let visible = 0;
      for (const u of this.state.units) {
        if (u.alive && u.x > v.left - 55 && u.x < v.right + 55 && u.y > v.top - 55 && u.y < v.bottom + 55) visible++;
      }
      const useSprites = visible > 65;
      if (useSprites) this.buildAntSprites();
      for (const u of this.state.units) {
        if (!u.alive || u.x < v.left - 55 || u.x > v.right + 55 || u.y < v.top - 55 || u.y > v.bottom + 55) continue;
        if (useSprites && this.antSprites) this.drawAntSprite(ctx, u, this.selected.has(u.id));
        else this.drawAnt(ctx, u, this.selected.has(u.id));
      }
    }

    drawAntSprite(ctx, u, selected) {
      const p = this.state.players[u.playerId] || C.players[u.playerId];
      if (selected) {
        ctx.strokeStyle = '#baffdf'; ctx.lineWidth = 2.5;
        ellipse(ctx, u.x, u.y + 5, u.radius + 8, (u.radius + 8) * .62); ctx.stroke();
      }
      const sprite = this.antSprites[u.playerId + ':' + u.type];
      if (sprite) {
        ctx.save(); ctx.translate(u.x, u.y); ctx.rotate((u.facing == null ? 0 : u.facing) + Math.PI / 2);
        if (u.hitFlash > 0) ctx.globalAlpha = .72;
        // 精灵烘焙时已经应用体型，这里按原尺寸绘制，避免二次放大。
        ctx.drawImage(sprite, -42, -42, 84, 84);
        const attackPulse = u.attackAnim > 0 ? Math.sin((1 - u.attackAnim / .24) * Math.PI) : 0;
        const chomp = Math.max(0, Math.sin(u.walk * 1.7)) * .35 + attackPulse;
        const big = u.type === 'major' ? 1.25 : 1;
        ctx.strokeStyle = '#3a2420'; ctx.lineWidth = 2; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-3, -19); ctx.lineTo(-4 - chomp * 3, -23 - chomp * 2); ctx.lineTo(-1, -22);
        ctx.moveTo(3, -19); ctx.lineTo(4 + chomp * 3, -23 - chomp * 2); ctx.lineTo(1, -22); ctx.stroke();
        if (big > 1) { /* 巨颚长度已在烘焙精灵中体现，这里只保留动态尖端。 */ }
        ctx.restore();
      }
      const def = C.units[u.type];
      const glyph = def ? def.glyph : ({ archer: '弓', major: '巨', acid: '酸', medic: '十', bomber: '爆' }[u.type]);
      if (glyph) {
        ctx.font = `900 8px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 2.5; ctx.strokeStyle = 'rgba(25,16,24,.9)';
        ctx.strokeText(glyph, u.x + 12, u.y - 13);
        ctx.fillStyle = '#fff3d2'; ctx.fillText(glyph, u.x + 12, u.y - 13);
      }
      if (u.hp < u.maxHp || selected) this.worldBar(ctx, u.x, u.y - u.radius - 14, 29, u.hp / u.maxHp, p.color, 4);
    }

    drawProjectiles(ctx, view) {
      for (const p of this.state.projectiles || []) {
        if (view && !this.isVisible(p.x, p.y, 40)) continue;
        ctx.fillStyle = p.type === 'acid' ? '#c8f56b' : p.type === 'nest' ? '#8ff0df' : '#ffe08a';
        ctx.strokeStyle = '#30202a'; ctx.lineWidth = 1.5;
        circle(ctx, p.x, p.y, p.type === 'acid' ? 6 : 4); ctx.fill(); ctx.stroke();
      }
    }

    drawMarkers(ctx, view) {
      for (const m of this.markers) {
        if (view && !this.isVisible(m.x, m.y, 100)) continue;
        const t = m.life / m.max, r = 15 + (1 - t) * 24;
        ctx.globalAlpha = t; ctx.strokeStyle = m.type === 'attack' ? '#ff9a83' : '#a8ffe0'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(m.x, m.y, r, 0, Math.PI * 2); ctx.stroke();
        circle(ctx, m.x, m.y, 4); ctx.fillStyle = ctx.strokeStyle; ctx.fill();
        ctx.globalAlpha = 1;
      }
      for (const e of this.effects) {
        if (view && !this.isVisible(e.x, e.y, 180)) continue;
        const t = 1 - e.life / e.max;
        ctx.globalAlpha = 1 - t; ctx.strokeStyle = e.color; ctx.lineWidth = 5 * (1 - t) + 1;
        if (e.type === 'heal' && e.sourceX != null) {
          ctx.beginPath(); ctx.moveTo(e.sourceX, e.sourceY); ctx.lineTo(e.x, e.y); ctx.stroke();
          ctx.fillStyle = e.color; ctx.font = `900 13px ${FONT}`; ctx.textAlign = 'center';
          ctx.fillText('+' + Math.round(e.amount || 0), e.x, e.y - 22 - t * 12);
        } else if (e.type === 'explosion' || (e.type === 'projectile-hit' && e.splash > 0)) {
          const radius = e.type === 'explosion' ? (e.radius || 80) : (e.splash || 45);
          ctx.fillStyle = e.color; ctx.globalAlpha = (1 - t) * .18;
          circle(ctx, e.x, e.y, radius * (.35 + t * .65)); ctx.fill();
          ctx.globalAlpha = 1 - t;
          ctx.beginPath(); ctx.arc(e.x, e.y, radius * (.35 + t * .65), 0, Math.PI * 2); ctx.stroke();
        } else {
          ctx.beginPath(); ctx.arc(e.x, e.y, 20 + t * (e.type === 'nest-destroyed' ? 150 : 70), 0, Math.PI * 2); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }

    worldBar(ctx, x, y, w, ratio, color, h, text) {
      ratio = clamp(ratio, 0, 1); h = h || 5;
      ctx.fillStyle = 'rgba(15,10,20,.85)'; rr(ctx, x - w / 2 - 2, y - 2, w + 4, h + 4, h / 2 + 2); ctx.fill();
      ctx.fillStyle = '#332839'; rr(ctx, x - w / 2, y, w, h, h / 2); ctx.fill();
      if (ratio > 0) { ctx.fillStyle = color; rr(ctx, x - w / 2, y, Math.max(h, w * ratio), h, h / 2); ctx.fill(); }
      if (text) this.label(ctx, text, x, y - 5, '#fff4e3', 10);
    }

    label(ctx, text, x, y, color, size, stroke) {
      ctx.save(); ctx.font = `900 ${size || 11}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      if (stroke !== false) { ctx.strokeStyle = 'rgba(30,20,31,.92)'; ctx.lineWidth = 3.5; ctx.lineJoin = 'round'; ctx.strokeText(text, x, y); }
      ctx.fillStyle = color || '#fff5e6'; ctx.fillText(text, x, y);
      ctx.restore();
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
      const nest = this.state.nests[0];
      if (!nest || !nest.alive) return;
      const s = this.worldToScreen(nest.x, nest.y);
      const top = 100, bottom = this.H - Math.min(220, this.H * .28);
      if (s.x > 20 && s.x < this.W - 20 && s.y > top && s.y < bottom) return;
      const x = clamp(s.x, 22, this.W - 22), y = clamp(s.y, top, Math.max(top + 1, bottom));
      ctx.save(); ctx.translate(x, y); ctx.fillStyle = '#ff827c'; ctx.strokeStyle = '#351b25'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(11, 8); ctx.lineTo(-11, 8); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = `1000 12px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText('!', 0, 5); ctx.restore();
    }

    drawMinimap(canvasOrCtx, widthArg, heightArg) {
      if (!this.state || !canvasOrCtx) return;
      const isContext = typeof canvasOrCtx.getContext !== 'function';
      const ctx = isContext ? canvasOrCtx : canvasOrCtx.getContext('2d');
      const w = widthArg || (isContext ? canvasOrCtx.canvas.width : canvasOrCtx.width);
      const h = heightArg || (isContext ? canvasOrCtx.canvas.height : canvasOrCtx.height);
      const sx = w / WORLD_W, sy = h / WORLD_H;
      const map = this.state.map;
      ctx.clearRect(0, 0, w, h);
      const bg = ctx.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, '#17111e'); bg.addColorStop(1, '#251a2a');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

      // regions / corridors 的真实有机轮廓。
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.fillStyle = '#493642'; ctx.strokeStyle = '#735866'; ctx.lineWidth = Math.max(2, 8 * sx);
      for (const r of map.regions || []) {
        ctx.beginPath();
        const poly = r.polygon || [];
        if (!poly.length) continue;
        ctx.moveTo(poly[0].x * sx, poly[0].y * sy);
        for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x * sx, poly[i].y * sy);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      ctx.strokeStyle = '#5d464b';
      for (const road of map.corridors || []) {
        const pts = road.points || [];
        if (pts.length < 2) continue;
        ctx.beginPath(); ctx.moveTo(pts[0].x * sx, pts[0].y * sy);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x * sx, pts[i].y * sy);
        ctx.lineWidth = Math.max(1.5, (road.width || 140) * sx * .72); ctx.stroke();
      }

      for (const gate of map.gates || []) {
        ctx.save(); ctx.translate(gate.x * sx, gate.y * sy); ctx.rotate(gate.angle || 0);
        ctx.fillStyle = gate.open ? '#76e8c7' : '#d3a35f';
        ctx.fillRect(-4 * sx, -7 * sy, 8 * sx, 14 * sy); ctx.restore();
      }
      for (const pad of map.buildPads || []) {
        ctx.fillStyle = pad.buildingId ? '#c19a6b' : '#8d7b83';
        ctx.strokeStyle = '#1b1320'; ctx.lineWidth = 1;
        circle(ctx, pad.x * sx, pad.y * sy, 2.2); ctx.fill(); ctx.stroke();
      }
      for (const n of map.resources || []) {
        const color = n.owner >= 0 ? playerColor(this.state, n.owner) : '#a6977f';
        ctx.fillStyle = color;
        if (n.richness === 'rich') {
          ctx.save(); ctx.translate(n.x * sx, n.y * sy); ctx.rotate(Math.PI / 4); ctx.fillRect(-3, -3, 6, 6); ctx.restore();
        } else { circle(ctx, n.x * sx, n.y * sy, 2.6); ctx.fill(); }
      }
      for (const b of this.state.buildings || []) {
        if (!b.alive) continue;
        ctx.fillStyle = playerColor(this.state, b.playerId);
        ctx.fillRect(b.x * sx - 2.5, b.y * sy - 2.5, 5, 5);
      }
      for (const h of map.hives || []) {
        ctx.fillStyle = h.owner >= 0 ? playerColor(this.state, h.owner) : '#e1b86e';
        ctx.strokeStyle = '#241923'; ctx.lineWidth = 1;
        circle(ctx, h.x * sx, h.y * sy, 4.2); ctx.fill(); ctx.stroke();
      }
      for (const n of this.state.nests || []) {
        if (!n.alive) continue;
        ctx.fillStyle = playerColor(this.state, n.playerId); ctx.strokeStyle = '#1c1420'; ctx.lineWidth = 2;
        roundRectCenter(ctx, n.x * sx, n.y * sy, n.tier >= 3 ? 13 : 11, n.tier >= 3 ? 13 : 11, 3); ctx.fill(); ctx.stroke();
      }
      for (const u of this.state.units) {
        if (!u.alive) continue;
        ctx.fillStyle = playerColor(this.state, u.playerId);
        ctx.fillRect(u.x * sx - .8, u.y * sy - .8, 1.8, 1.8);
      }
      const v = this.viewWorld();
      ctx.strokeStyle = '#e9fff7'; ctx.lineWidth = 1.6;
      ctx.strokeRect(v.left * sx, v.top * sy, v.w * sx, v.h * sy);
    }
  }

  function roundRectCenter(ctx, x, y, w, h, r) { rr(ctx, x - w / 2, y - h / 2, w, h, r); }

  return Renderer;
});
