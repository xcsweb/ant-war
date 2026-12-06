/* 移动端手势状态机：点击 / 拖图 / 框选 / 双指镜头，使用真实 CSS 视口坐标。 */
(function (global) {
  'use strict';
  const C = global.AntConfig;

  class InputController {
    constructor(canvas, renderer, callbacks) {
      this.canvas = canvas; this.renderer = renderer; this.cb = callbacks || {};
      this.pointers = new Map(); this.gesture = null; this.pinch = null; this.longTimer = null;
      this.enabled = true; this.boxMode = false; this.keyboard = true;
      this.bind();
    }

    stagePoint(e) {
      const r = this.canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    bind() {
      this.onDown = e => this.pointerDown(e);
      this.onMove = e => this.pointerMove(e);
      this.onUp = e => this.pointerUp(e);
      this.onCancel = e => this.cancelPointer(e);
      this.canvas.addEventListener('pointerdown', this.onDown);
      this.canvas.addEventListener('pointermove', this.onMove);
      this.canvas.addEventListener('pointerup', this.onUp);
      this.canvas.addEventListener('pointercancel', this.onCancel);
      this.canvas.addEventListener('lostpointercapture', this.onCancel);
      this.canvas.addEventListener('contextmenu', e => e.preventDefault());
      this.canvas.addEventListener('wheel', e => {
        if (!this.enabled) return;
        e.preventDefault();
        const p = this.stagePoint(e);
        this.renderer.zoomAt(e.deltaY > 0 ? .92 : 1.08, p.x, p.y);
      }, { passive: false });
      global.addEventListener('blur', () => this.reset());
      document.addEventListener('visibilitychange', () => { if (document.hidden) this.reset(); });
      if (this.cb.onKey) global.addEventListener('keydown', e => this.cb.onKey(e));

      const mm = document.getElementById('minimap');
      if (mm) {
        let down = false;
        const jump = e => {
          const r = mm.getBoundingClientRect();
          const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
          const ny = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
          this.renderer.focus(nx * C.world.width, ny * C.world.height, true);
          if (this.cb.onCamera) this.cb.onCamera();
        };
        mm.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); down = true; mm.setPointerCapture(e.pointerId); jump(e); });
        mm.addEventListener('pointermove', e => { if (down) { e.preventDefault(); e.stopPropagation(); jump(e); } });
        mm.addEventListener('pointerup', e => { down = false; e.stopPropagation(); });
        mm.addEventListener('pointercancel', () => { down = false; });
      }
    }

    reset() {
      clearTimeout(this.longTimer); this.longTimer = null;
      this.pointers.clear(); this.gesture = null; this.pinch = null;
      this.renderer.box = null;
    }

    cancel() { this.reset(); }

    setBoxMode(active) {
      this.boxMode = !!active;
      this.canvas.classList.toggle('box-mode', this.boxMode);
      if (!this.boxMode) this.renderer.box = null;
      if (this.cb.onBoxMode) this.cb.onBoxMode(this.boxMode);
    }

    toggleBoxMode() {
      this.setBoxMode(!this.boxMode);
      if (this.boxMode && this.cb.onBoxModeHint) this.cb.onBoxModeHint();
      return this.boxMode;
    }

    hitOwnUnit(p) {
      if (!this.cb.getState || !this.cb.getPlayerId) return null;
      const state = this.cb.getState(), pid = this.cb.getPlayerId();
      if (!state) return null;
      const w = this.renderer.screenToWorld(p.x, p.y);
      const r = 25 / this.renderer.camera.zoom;
      let best = null, bd = r * r;
      for (const u of state.units) {
        if (!u.alive || u.playerId !== pid) continue;
        const d = (u.x - w.x) ** 2 + (u.y - w.y) ** 2;
        if (d < bd) { bd = d; best = u; }
      }
      return best;
    }

    pointerDown(e) {
      if (!this.enabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      try { this.canvas.setPointerCapture(e.pointerId); } catch (err) {}
      const p = this.stagePoint(e);
      this.pointers.set(e.pointerId, p);
      if (this.pointers.size >= 2) {
        clearTimeout(this.longTimer); this.longTimer = null;
        this.finishBox(false); this.gesture = null;
        const pts = Array.from(this.pointers.values());
        this.pinch = { dist: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)), mid: midpoint(pts[0], pts[1]) };
        return;
      }
      const own = this.hitOwnUnit(p);
      // 只有显式“框选”模式才画框；普通模式从蚂蚁身上起拖也用于拖图，避免误框。
      this.gesture = {
        id: e.pointerId, start: p, last: p, moved: 0, mode: this.boxMode ? 'box-pending' : 'pan-pending',
        ownId: own ? own.id : null, longPress: false, pan: false, box: false
      };
      clearTimeout(this.longTimer);
    }

    pointerMove(e) {
      if (!this.enabled) return;
      const p = this.stagePoint(e);
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p);
      if (this.pointers.size >= 2 && this.pinch) {
        e.preventDefault();
        const pts = Array.from(this.pointers.values());
        const mid = midpoint(pts[0], pts[1]);
        const dist = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
        this.renderer.pan(this.pinch.mid.x - mid.x, this.pinch.mid.y - mid.y);
        this.renderer.zoomAt(dist / this.pinch.dist, mid.x, mid.y);
        this.pinch = { dist, mid };
        if (this.cb.onCamera) this.cb.onCamera();
        return;
      }
      const g = this.gesture;
      if (!g || g.id !== e.pointerId) return;
      const dx = p.x - g.last.x, dy = p.y - g.last.y;
      const total = Math.hypot(p.x - g.start.x, p.y - g.start.y);
      g.moved = Math.max(g.moved, total);
      if (!g.pan && !g.box && total > C.input.tapPixels) {
        clearTimeout(this.longTimer); this.longTimer = null;
        if (g.mode === 'box-pending') { g.box = true; g.mode = 'box'; }
        else { g.pan = true; g.mode = 'pan'; }
      }
      if (g.pan) {
        this.renderer.pan(dx, dy);
        if (this.cb.onCamera) this.cb.onCamera();
      } else if (g.box || g.longPress) {
        g.box = true;
        this.renderer.box = { x0: g.start.x, y0: g.start.y, x1: p.x, y1: p.y };
      }
      g.last = p;
      e.preventDefault();
    }

    pointerUp(e) {
      if (!this.enabled) return;
      const p = this.stagePoint(e);
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      const g = this.gesture;
      if (!g || g.id !== e.pointerId) return;
      clearTimeout(this.longTimer); this.longTimer = null;
      if (g.box || this.boxMode) {
        this.finishBox(true, g, p);
        this.setBoxMode(false);
      } else if (!g.pan && g.moved <= C.input.tapPixels) {
        const commanding = this.cb.hasSelection && this.cb.hasSelection();
        if (g.ownId && (!commanding || (this.cb.isSingleSelected && this.cb.isSingleSelected(g.ownId)))) {
          if (this.cb.onSelectUnit) this.cb.onSelectUnit(g.ownId);
        } else if (this.cb.onWorldTap) {
          const w = this.renderer.screenToWorld(p.x, p.y);
          this.cb.onWorldTap(w, p);
        }
      }
      this.gesture = null;
      try { this.canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    }

    finishBox(apply, g, p) {
      clearTimeout(this.longTimer); this.longTimer = null;
      if (apply && g) {
        const x0 = Math.min(g.start.x, p ? p.x : g.last.x), x1 = Math.max(g.start.x, p ? p.x : g.last.x);
        const y0 = Math.min(g.start.y, p ? p.y : g.last.y), y1 = Math.max(g.start.y, p ? p.y : g.last.y);
        const screenRect = { left: x0, right: x1, top: y0, bottom: y1 };
        const a = this.renderer.screenToWorld(x0, y0), b = this.renderer.screenToWorld(x1, y1);
        const worldRect = { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) };
        const tiny = x1 - x0 < 10 && y1 - y0 < 10;
        if (this.cb.onBoxSelect) this.cb.onBoxSelect(worldRect, { tiny, screenRect, longPress: g.longPress });
      }
      this.renderer.box = null;
      this.gesture = null;
    }

    cancelPointer(e) {
      if (e && e.pointerId != null) this.pointers.delete(e.pointerId);
      if (this.gesture && (!e || this.gesture.id === e.pointerId)) this.reset();
      if (this.pointers.size < 2) this.pinch = null;
    }
  }

  function midpoint(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }

  global.AntInput = InputController;
})(typeof globalThis !== 'undefined' ? globalThis : this);
