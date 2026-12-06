/* 有机区域 + 走廊网格 A*。无 DOM 依赖，渲染与命中共用几何。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./config.js'));
  else root.AntMap = factory(root.AntConfig);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C) {
  'use strict';

  const CELL = 32;

  function polygon(cx, cy, rx, ry, seed, points, irregularity) {
    const out = [];
    for (let i = 0; i < points; i++) {
      const a = i / points * Math.PI * 2;
      const wave = Math.sin(a * 3 + seed * 1.7) * 0.55 + Math.sin(a * 5 - seed) * 0.25;
      const r = 1 + wave * irregularity;
      out.push({ x: cx + Math.cos(a) * rx * r, y: cy + Math.sin(a) * ry * r });
    }
    return out;
  }

  function pointInPolygon(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if (((a.y > y) !== (b.y > y)) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }

  function distToSegment(x, y, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2));
    return Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t));
  }

  function makeWorldGeometry() {
    const regions = [];
    const addRegion = (id, x, y, rx, ry, seed, irregularity) => {
      regions.push({ id, polygon: polygon(x, y, rx, ry, seed || 1, 22, irregularity == null ? 0.13 : irregularity), x, y, rx, ry });
    };
    C.players.forEach((p, i) => addRegion('home' + i, p.x, p.y, 285, 245, i + 2, .12));
    addRegion('bottom-hub', 1200, 2600, 340, 285, 8, .16);
    addRegion('top-hub', 1200, 1000, 340, 280, 9, .16);
    addRegion('central', 1200, 1800, 470, 570, 10, .17);
    addRegion('left-mid', 500, 1900, 280, 390, 11, .18);
    addRegion('right-mid', 1900, 1900, 280, 390, 12, .18);
    addRegion('left-low', 610, 2820, 225, 250, 13, .16);
    addRegion('right-low', 1790, 2820, 225, 250, 14, .16);
    addRegion('left-high', 610, 790, 230, 260, 15, .16);
    addRegion('right-high', 1790, 790, 230, 260, 16, .16);
    addRegion('left-cave', 230, 1500, 185, 235, 17, .2);
    addRegion('right-cave', 2170, 2100, 185, 235, 18, .2);

    const corridors = [];
    const road = (id, points, width) => corridors.push({ id, points, width: width || 150 });
    road('r0', [{ x: 360, y: 3150 }, { x: 500, y: 2960 }, { x: 610, y: 2820 }], 165);
    road('r1', [{ x: 1200, y: 3300 }, { x: 1200, y: 2600 }], 175);
    road('r2', [{ x: 2040, y: 3150 }, { x: 1900, y: 2960 }, { x: 1790, y: 2820 }], 165);
    road('r3', [{ x: 610, y: 2820 }, { x: 900, y: 2630 }, { x: 1200, y: 2600 }], 155);
    road('r4', [{ x: 1790, y: 2820 }, { x: 1500, y: 2630 }, { x: 1200, y: 2600 }], 155);
    road('r5', [{ x: 610, y: 2820 }, { x: 480, y: 2350 }, { x: 500, y: 1900 }], 150);
    road('r6', [{ x: 1790, y: 2820 }, { x: 1920, y: 2350 }, { x: 1900, y: 1900 }], 150);
    road('r7', [{ x: 1200, y: 2600 }, { x: 1200, y: 2180 }, { x: 1200, y: 1800 }], 180);
    road('r8', [{ x: 500, y: 1900 }, { x: 800, y: 1800 }, { x: 1200, y: 1800 }], 165);
    road('r9', [{ x: 1900, y: 1900 }, { x: 1600, y: 1800 }, { x: 1200, y: 1800 }], 165);
    road('r10', [{ x: 500, y: 1900 }, { x: 470, y: 1300 }, { x: 610, y: 790 }], 150);
    road('r11', [{ x: 1900, y: 1900 }, { x: 1930, y: 1300 }, { x: 1790, y: 790 }], 150);
    road('r12', [{ x: 1200, y: 1800 }, { x: 1200, y: 1350 }, { x: 1200, y: 1000 }], 180);
    road('r13', [{ x: 610, y: 790 }, { x: 900, y: 980 }, { x: 1200, y: 1000 }], 155);
    road('r14', [{ x: 1790, y: 790 }, { x: 1500, y: 980 }, { x: 1200, y: 1000 }], 155);
    road('r15', [{ x: 360, y: 450 }, { x: 500, y: 620 }, { x: 610, y: 790 }], 165);
    road('r16', [{ x: 1200, y: 300 }, { x: 1200, y: 620 }, { x: 1200, y: 1000 }], 175);
    road('r17', [{ x: 2040, y: 450 }, { x: 1900, y: 620 }, { x: 1790, y: 790 }], 165);
    road('r18', [{ x: 500, y: 1900 }, { x: 300, y: 1660 }, { x: 230, y: 1500 }], 125);
    road('r19', [{ x: 1900, y: 1900 }, { x: 2100, y: 2020 }, { x: 2170, y: 2100 }], 125);
    return { regions, corridors };
  }

  function makeResources() {
    const list = [];
    const add = (x, y, owner, richness) => list.push({
      id: list.length, key: 'r' + list.length, x, y,
      entity: 'resource', richness: richness || 'normal', owner: owner == null ? -1 : owner,
      capture: null, home: owner >= 0
    });
    const homes = [
      [360, 3150], [1200, 3300], [2040, 3150],
      [2040, 450], [1200, 300], [360, 450]
    ];
    homes.forEach((h, i) => {
      add(h[0] - 145, h[1] + 90, i, 'home');
      add(h[0] + 155, h[1] + 75, -1, 'normal');
      add(h[0], h[1] - 175, -1, 'normal');
    });
    [
      [930, 2580], [1470, 2580], [638, 2604], [1500, 2580],
      [560, 1830], [1840, 1830], [1040, 2050], [1360, 2050],
      [1030, 1600], [1370, 1600], [1200, 2140],
      [950, 1050], [1450, 1080], [930, 910], [1470, 910],
      [300, 1500], [2100, 2100], [500, 1420], [1900, 1420],
      [420, 2770], [1980, 2770], [420, 820], [1980, 820]
    ].forEach((p, i) => add(p[0], p[1], -1, i === 10 ? 'rich' : 'normal'));
    list.forEach(n => { if (n.richness === 'home') n.home = true; });
    return list;
  }

  function makeBuildPads() {
    const list = [];
    const add = (x, y, home) => list.push({ id: list.length, key: 'pad' + list.length, entity: 'pad', x, y, home: home == null ? -1 : home });
    [
      [225, 3030], [495, 3030], [1050, 3150], [1350, 3150], [1905, 3030], [2175, 3030],
      [2175, 570], [1905, 570], [1350, 450], [1050, 450], [495, 570], [225, 570],
      [650, 2070], [1750, 2070], [1030, 2400], [1370, 2400],
      [1030, 1210], [1370, 1280], [700, 850], [1700, 850]
    ].forEach((p, i) => add(p[0], p[1], i < 12 ? Math.floor(i / 2) : -1));
    // 后八个公共基座同时是可占领的前线小巢；pad 保留原编号供建造/测试引用。
    list.forEach(pad => {
      if (pad.home >= 0) return;
      pad.frontierNest = {
        id: 'frontier:' + pad.id, kind: 'frontier', entity: 'frontier', padId: pad.id,
        x: pad.x, y: pad.y, radius: 40, name: '前线小巢',
        owner: -1, playerId: null, capture: null, tier: 1, alive: true,
        hp: C.match.levels[0].smallHp, maxHp: C.match.levels[0].smallHp,
        upgradeRemaining: 0, upgradingTo: 0, queue: [], cooldown: 0, hitFlash: 0
      };
    });
    return list;
  }

  function makeHives() {
    return [
      ['hive0', 1200, 1810, '中央虫巢'],
      ['hive1', 790, 1900, '西侧虫巢'],
      ['hive2', 1560, 1900, '东侧虫巢']
    ].map((h, i) => ({
      id: 'hive:' + h[0], key: h[0], numericId: i, x: h[1], y: h[2], name: h[3],
      entity: 'hive', kind: 'hive', owner: -1, playerId: null, capture: null,
      tier: C.match.hiveTier, alive: true, radius: 48, queue: [],
      upgradeRemaining: 0, upgradingTo: 0, cooldown: 0, hitFlash: 0
    }));
  }

  const OUTER_GATE_DEFS = [
    { id: 'g0', road: 'r7', y: 2325, cost: 110, name: '中央南门', wall: 'south-wall', length: 640 },
    { id: 'g1', road: 'r5', y: 2325, cost: 130, name: '西侧南门', wall: 'south-west-wall', length: 470 },
    { id: 'g2', road: 'r6', y: 2325, cost: 150, name: '东侧南门', wall: 'south-east-wall', length: 470 },
    { id: 'g3', road: 'r12', y: 1350, cost: 170, name: '中央北门', wall: 'north-wall', length: 640 },
    { id: 'g4', road: 'r10', y: 1350, cost: 140, name: '西侧北门', wall: 'north-west-wall', length: 470 },
    { id: 'g5', road: 'r11', y: 1350, cost: 160, name: '东侧北门', wall: 'north-east-wall', length: 470 }
  ];

  function roadCrossing(road, y) {
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1], b = road.points[i];
      if (y < Math.min(a.y, b.y) || y > Math.max(a.y, b.y) || Math.abs(b.y - a.y) < 1e-6) continue;
      const t = (y - a.y) / (b.y - a.y);
      if (t < 0 || t > 1) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      return { x: a.x + dx * t, y, angle: Math.atan2(dy, dx) + Math.PI / 2, width: road.width };
    }
    return null;
  }

  function wallAcrossPassage(id, center, length, thickness, kind, extra) {
    const ux = Math.cos(center.angle), uy = Math.sin(center.angle);
    return {
      id, x1: center.x - ux * length / 2, y1: center.y - uy * length / 2,
      x2: center.x + ux * length / 2, y2: center.y + uy * length / 2,
      y: center.y, thickness, kind, ...(extra || {})
    };
  }

  function createMap() {
    const { regions, corridors } = makeWorldGeometry();
    const resources = makeResources();
    const buildPads = makeBuildPads();
    const hives = makeHives();
    const barriers = [];
    const gates = [];
    for (const def of OUTER_GATE_DEFS) {
      const road = corridors.find(r => r.id === def.road);
      const crossing = roadCrossing(road, def.y);
      if (!crossing) throw new Error('外门找不到走廊截面: ' + def.id);
      const wall = wallAcrossPassage(def.wall, crossing, def.length, 30, 'outer', { road: def.road });
      barriers.push(wall);
      gates.push({
        id: def.id, wall: wall.id, x: crossing.x, y: crossing.y, along: def.length / 2,
        angle: crossing.angle, halfWidth: Math.min(88, crossing.width * .52), thickness: 30,
        entity: 'gate', cost: def.cost, name: def.name, open: false, openedBy: null, road: def.road
      });
    }
    const buddyDefs = [
      ['b01', 'r3', 2745, 'buddy-south-01', '下左队友门', 0],
      ['b12', 'r4', 2745, 'buddy-south-12', '下右队友门', 0],
      ['b43', 'r14', 955, 'buddy-north-43', '上右队友门', 1],
      ['b54', 'r13', 955, 'buddy-north-54', '上左队友门', 1]
    ];
    for (const [id, roadId, y, wallId, name, team] of buddyDefs) {
      const road = corridors.find(r => r.id === roadId);
      const crossing = roadCrossing(road, y);
      if (!crossing) throw new Error('队友门找不到走廊截面: ' + id);
      const wall = wallAcrossPassage(wallId, crossing, Math.max(300, road.width * 2.1), 27, 'buddy', { team, road: roadId });
      barriers.push(wall);
      gates.push({
        id, wall: wallId, x: crossing.x, y: crossing.y, along: Math.max(300, road.width * 2.1) / 2,
        angle: crossing.angle, halfWidth: Math.min(58, road.width * .43), thickness: 27,
        entity: 'gate', cost: 90, name, open: false, openedBy: null, buddy: true, road: roadId
      });
    }
    const nests = C.players.map(p => ({ id: 'nest:' + p.id, playerId: p.id, x: p.x, y: p.y, radius: 58 }));
    const cols = Math.ceil(C.world.width / CELL);
    const rows = Math.ceil(C.world.height / CELL);

    function insideOrganic(x, y) {
      for (const r of regions) if (pointInPolygon(x, y, r.polygon)) return true;
      for (const road of corridors) {
        for (let i = 1; i < road.points.length; i++) {
          if (distToSegment(x, y, road.points[i - 1], road.points[i]) <= road.width / 2) return true;
        }
      }
      return false;
    }

    function wallGeometry(wall) {
      const dx = wall.x2 - wall.x1, dy = wall.y2 - wall.y1;
      const length = Math.hypot(dx, dy) || 1;
      const ux = dx / length, uy = dy / length;
      return { dx, dy, length, ux, uy, nx: -uy, ny: ux };
    }

    function projectOnWall(wall, x, y) {
      const g = wallGeometry(wall);
      const t = ((x - wall.x1) * g.ux + (y - wall.y1) * g.uy) / g.length;
      const along = t * g.length;
      const across = (x - wall.x1) * g.nx + (y - wall.y1) * g.ny;
      return { ...g, t, along, across, x: wall.x1 + g.ux * along, y: wall.y1 + g.uy * along };
    }

    function gateBlocks(g, x, y) {
      if (g.open) return false;
      const wall = barriers.find(b => b.id === g.wall);
      if (wall) {
        const p = projectOnWall(wall, x, y);
        return p.t >= 0 && p.t <= 1 && Math.abs(p.along - (g.along == null ? projectOnWall(wall, g.x, g.y).along : g.along)) <= g.halfWidth && Math.abs(p.across) <= (g.thickness || 26) + 10;
      }
      const dx = x - g.x, dy = y - g.y;
      const c = Math.cos(g.angle || 0), s = Math.sin(g.angle || 0);
      const along = dx * c + dy * s, across = -dx * s + dy * c;
      return Math.abs(along) <= (g.thickness || 26) + 12 && Math.abs(across) <= g.halfWidth;
    }

    function barrierBlocks(b, x, y) {
      const p = projectOnWall(b, x, y);
      if (p.t < 0 || p.t > 1 || Math.abs(p.across) > b.thickness + 8) return false;
      // 门洞内：开着的门放行，关闭的门由 gateBlocks 负责；墙体其他部分始终封闭。
      for (const g of gates) {
        if (g.wall !== b.id) continue;
        const center = g.along == null ? projectOnWall(b, g.x, g.y).along : g.along;
        if (Math.abs(p.along - center) <= g.halfWidth) return !g.open;
      }
      return true;
    }

    function nearestWall(x, y, maxDistance) {
      let best = null, bestDistance = maxDistance == null ? 90 : maxDistance;
      for (const wall of barriers) {
        const p = projectOnWall(wall, x, y);
        if (p.t < 0 || p.t > 1) continue;
        const d = Math.abs(p.across);
        if (d <= bestDistance) { bestDistance = d; best = { wall, projection: p }; }
      }
      return best;
    }

    function gateCandidate(wallId, x, y) {
      const wall = barriers.find(b => b.id === wallId);
      if (!wall) return { ok: false, reason: '没有这段城墙' };
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: '墙点坐标无效' };
      const p = projectOnWall(wall, x, y);
      const halfWidth = wall.kind === 'buddy' ? 54 : 62;
      if (p.t < 0 || p.t > 1) return { ok: false, reason: '只能在城墙两端之间凿门' };
      if (p.along < halfWidth + 8 || p.along > p.length - halfWidth - 8) return { ok: false, reason: '离墙角太近，换一段墙体' };
      const center = { x: p.x, y: p.y };
      for (const g of gates) {
        if (g.wall !== wall.id) continue;
        const other = g.along == null ? projectOnWall(wall, g.x, g.y).along : g.along;
        if (Math.abs(p.along - other) < halfWidth + g.halfWidth + 16) return { ok: false, reason: '这里离另一个门洞太近' };
      }
      // 两侧各采样两个位置；必须都在有机地形内，避免向黑虚空开门。
      const offset = (wall.thickness || 28) + 24;
      const sides = [-1, 1].map(sign => ({
        x: center.x + p.nx * offset * sign,
        y: center.y + p.ny * offset * sign
      }));
      if (!sides.every(pt => baseWalkable(pt.x, pt.y))) return { ok: false, reason: '门洞两侧必须连接可通行地面' };
      const baseCost = wall.kind === 'buddy' ? 90 : 110;
      const cost = baseCost + Math.round(Math.abs(p.t - .5) * 40 / 10) * 10;
      return {
        ok: true, wall, x: center.x, y: center.y, angle: Math.atan2(p.uy, p.ux), along: p.along,
        halfWidth, thickness: wall.thickness || 26, cost,
        name: wall.kind === 'buddy' ? '队友通道' : '新建出口'
      };
    }

    function canTraverseCandidate(candidate) {
      if (!candidate || !candidate.ok) return false;
      const gate = {
        id: '__preview_dig', wall: candidate.wall.id, x: candidate.x, y: candidate.y, along: candidate.along,
        angle: candidate.angle, halfWidth: candidate.halfWidth, thickness: candidate.thickness, open: true
      };
      gates.push(gate);
      invalidatePaths();
      const offset = candidate.thickness + 42;
      const ax = candidate.x - Math.sin(candidate.angle) * offset, ay = candidate.y + Math.cos(candidate.angle) * offset;
      const bx = candidate.x + Math.sin(candidate.angle) * offset, by = candidate.y - Math.cos(candidate.angle) * offset;
      let result = false;
      try { result = findPath(ax, ay, bx, by).length > 0; } catch (_) { result = false; }
      const index = gates.lastIndexOf(gate);
      if (index >= 0) gates.splice(index, 1);
      invalidatePaths();
      return result;
    }

    function inOpenGate(x, y) {
      for (const g of gates) {
        if (!g.open) continue;
        const wall = barriers.find(b => b.id === g.wall);
        if (!wall) continue;
        const p = projectOnWall(wall, x, y);
        const center = g.along == null ? projectOnWall(wall, g.x, g.y).along : g.along;
        if (Math.abs(p.along - center) <= g.halfWidth - 5 && Math.abs(p.across) <= (g.thickness || 28) + 20) return true;
      }
      return false;
    }

    function isWalkable(x, y, ignoreGates) {
      if (x < 25 || y < 25 || x > C.world.width - 25 || y > C.world.height - 25) return false;
      // 门洞是在岩墙边缘开出的通道；允许覆盖原有机地形边缘，但不能延伸到墙外虚空。
      if (!insideOrganic(x, y) && !inOpenGate(x, y)) return false;
      if (!ignoreGates) {
        for (const b of barriers) if (barrierBlocks(b, x, y)) return false;
        for (const g of gates) if (gateBlocks(g, x, y)) return false;
      }
      return true;
    }

    const blocked = new Uint8Array(cols * rows);
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        if (!insideOrganic(cx * CELL + CELL / 2, cy * CELL + CELL / 2)) blocked[cy * cols + cx] = 1;
      }
    }

    // 主巢、资源点和基座附近清理出圆形安全区，避免网格边缘卡住出兵。
    nests.concat(resources, buildPads, hives).forEach(n => {
      const rad = n.radius ? Math.ceil((n.radius + 30) / CELL) : 3;
      const ccx = Math.floor(n.x / CELL), ccy = Math.floor(n.y / CELL);
      for (let y = Math.max(0, ccy - rad); y <= Math.min(rows - 1, ccy + rad); y++) {
        for (let x = Math.max(0, ccx - rad); x <= Math.min(cols - 1, ccx + rad); x++) {
          if (Math.hypot(x * CELL + CELL / 2 - n.x, y * CELL + CELL / 2 - n.y) < (n.radius || 62) + 22) blocked[y * cols + x] = 0;
        }
      }
    });

    function cellAt(x, y) {
      return { x: Math.max(0, Math.min(cols - 1, Math.floor(x / CELL))), y: Math.max(0, Math.min(rows - 1, Math.floor(y / CELL))) };
    }
    function worldAt(cx, cy) { return { x: cx * CELL + CELL / 2, y: cy * CELL + CELL / 2 }; }
    function passable(cx, cy) {
      return cx >= 0 && cy >= 0 && cx < cols && cy < rows && !!walkable[cy * cols + cx];
    }
    function baseWalkable(x, y) {
      if (x < 25 || y < 25 || x > C.world.width - 25 || y > C.world.height - 25) return false;
      const c = cellAt(x, y);
      return !blocked[c.y * cols + c.x];
    }

    class MinHeap {
      constructor() { this.a = []; }
      push(node) {
        const a = this.a; a.push(node); let i = a.length - 1;
        while (i > 0) { const p = (i - 1) >> 1; if (a[p].f <= a[i].f) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
      }
      pop() {
        const a = this.a, top = a[0], last = a.pop();
        if (a.length) { a[0] = last; let i = 0; for (;;) { let l = i * 2 + 1, r = l + 1, m = i; if (l < a.length && a[l].f < a[m].f) m = l; if (r < a.length && a[r].f < a[m].f) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
        return top;
      }
      get size() { return this.a.length; }
    }

    const pathCache = new Map();
    let pathVersion = 0;
    let walkable = blocked;
    let regionIds = null, regionSerial = 0;
    const regionQueue = new Int32Array(blocked.length);
    function rebuildPathGrid() {
      walkable = new Uint8Array(blocked.length);
      for (let cy = 0; cy < rows; cy++) {
        for (let cx = 0; cx < cols; cx++) {
          const k = cy * cols + cx;
          const wx = cx * CELL + CELL / 2, wy = cy * CELL + CELL / 2;
          if ((!blocked[k] || inOpenGate(wx, wy)) && isWalkable(wx, wy)) walkable[k] = 1;
        }
      }
      regionIds = null; regionSerial = 0;
    }
    function markRegion(start) {
      if (regionIds[start]) return regionIds[start];
      const id = ++regionSerial;
      regionIds[start] = id;
      let head = 0, tail = 0; regionQueue[tail++] = start;
      const neighbours = [1, -1, cols, -cols, cols + 1, cols - 1, -cols + 1, -cols - 1];
      while (head < tail) {
        const k = regionQueue[head++], x = k % cols, y = Math.floor(k / cols);
        for (const delta of neighbours) {
          const n = k + delta;
          if (n < 0 || n >= blocked.length || !walkable[n] || regionIds[n]) continue;
          const nx = n % cols, ny = Math.floor(n / cols);
          if (Math.abs(nx - x) > 1 || Math.abs(ny - y) > 1) continue;
          if (delta === cols + 1 || delta === cols - 1 || delta === -cols + 1 || delta === -cols - 1) {
            if (!walkable[y * cols + nx] || !walkable[ny * cols + x]) continue;
          }
          regionIds[n] = id; regionQueue[tail++] = n;
        }
      }
      return id;
    }
    function regionsDiffer(a, b) {
      if (!regionIds) regionIds = new Int32Array(blocked.length);
      return markRegion(a) !== markRegion(b);
    }
    function refreshGateArea(gate) {
      const wall = barriers.find(b => b.id === gate.wall);
      if (!wall) { rebuildPathGrid(); return; }
      const p = projectOnWall(wall, gate.x, gate.y);
      const reach = gate.halfWidth + (wall.thickness || 28) + CELL * 2;
      const minX = Math.max(0, Math.floor((p.x - reach) / CELL));
      const maxX = Math.min(cols - 1, Math.floor((p.x + reach) / CELL));
      const minY = Math.max(0, Math.floor((p.y - reach) / CELL));
      const maxY = Math.min(rows - 1, Math.floor((p.y + reach) / CELL));
      for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const k = y * cols + x, wx = x * CELL + CELL / 2, wy = y * CELL + CELL / 2;
        walkable[k] = (!blocked[k] || inOpenGate(wx, wy)) && isWalkable(wx, wy) ? 1 : 0;
      }
      regionIds = null; regionSerial = 0;
    }
    function invalidatePaths(gate) {
      pathVersion++; pathCache.clear();
      if (gate && gate.wall) refreshGateArea(gate);
      else rebuildPathGrid();
    }
    function nearestPassable(cell) {
      if (passable(cell.x, cell.y)) return cell;
      for (let r = 1; r <= 5; r++) {
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const x = cell.x + dx, y = cell.y + dy;
          if (passable(x, y)) return { x, y };
        }
      }
      return null;
    }

    function segmentCrossesClosedWall(wall, x1, y1, x2, y2) {
      const g = wallGeometry(wall);
      const minX = Math.min(x1, x2), maxX = Math.max(x1, x2), minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
      if (maxX < Math.min(wall.x1, wall.x2) - 45 || minX > Math.max(wall.x1, wall.x2) + 45 ||
        maxY < Math.min(wall.y1, wall.y2) - 45 || minY > Math.max(wall.y1, wall.y2) + 45) return false;
      const length = g.length, halfThick = (wall.thickness || 28) + 8;
      const ax = (x1 - wall.x1) * g.ux + (y1 - wall.y1) * g.uy;
      const ay = (x1 - wall.x1) * g.nx + (y1 - wall.y1) * g.ny;
      const bx = (x2 - wall.x1) * g.ux + (y2 - wall.y1) * g.uy;
      const by = (x2 - wall.x1) * g.nx + (y2 - wall.y1) * g.ny;
      const dx = bx - ax, dy = by - ay;
      let enter = 0, exit = 1;
      for (const [origin, delta, min, max] of [[ax, dx, 0, length], [ay, dy, -halfThick, halfThick]]) {
        if (Math.abs(delta) < 1e-9) { if (origin < min || origin > max) return false; continue; }
        let t0 = (min - origin) / delta, t1 = (max - origin) / delta;
        if (t0 > t1) [t0, t1] = [t1, t0];
        enter = Math.max(enter, t0); exit = Math.min(exit, t1);
        if (enter > exit) return false;
      }
      if (exit < 0 || enter > 1) return false;
      const lo = Math.max(0, enter), hi = Math.min(1, exit);
      if (hi < lo) return false;
      // 只允许整段墙体交集落在同一个已开放门洞内；擦到门洞边缘仍视为撞墙。
      for (const gate of gates) {
        if (gate.wall !== wall.id || !gate.open) continue;
        const center = gate.along == null ? projectOnWall(wall, gate.x, gate.y).along : gate.along;
        const half = gate.halfWidth - 3;
        const a = ax + dx * lo, b = ax + dx * hi;
        if (a >= center - half && a <= center + half && b >= center - half && b <= center + half) return false;
      }
      return true;
    }

    function wallSegmentClear(x1, y1, x2, y2) {
      for (const wall of barriers) if (segmentCrossesClosedWall(wall, x1, y1, x2, y2)) return false;
      return true;
    }
    function wallBlockedAt(x, y) {
      for (const wall of barriers) {
        if (x < Math.min(wall.x1, wall.x2) - 50 || x > Math.max(wall.x1, wall.x2) + 50 ||
          y < Math.min(wall.y1, wall.y2) - 50 || y > Math.max(wall.y1, wall.y2) + 50) continue;
        if (barrierBlocks(wall, x, y)) return true;
      }
      return false;
    }
    function nearestReachableSafe(x, y) {
      const cell = cellAt(x, y);
      for (let r = 0; r <= 5; r++) {
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          if (r && Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const cx = cell.x + dx, cy = cell.y + dy;
          if (!passable(cx, cy)) continue;
          const p = worldAt(cx, cy);
          if (wallSegmentClear(x, y, p.x, p.y)) return p;
        }
      }
      return null;
    }

    function lineWalkable(x1, y1, x2, y2) {
      if (![x1, y1, x2, y2].every(Number.isFinite)) return false;
      if (!wallSegmentClear(x1, y1, x2, y2)) return false;
      const dx = x2 - x1, dy = y2 - y1;
      let x = Math.floor(x1 / CELL), y = Math.floor(y1 / CELL);
      const endX = Math.floor(x2 / CELL), endY = Math.floor(y2 / CELL);
      const stepX = Math.sign(dx), stepY = Math.sign(dy);
      if (stepX < 0 && Math.abs(x1 - x * CELL) < 1e-7) x--;
      if (stepY < 0 && Math.abs(y1 - y * CELL) < 1e-7) y--;
      if (!passable(x, y)) return false;
      if (x === endX && y === endY) return passable(endX, endY);
      const inf = Infinity;
      let tMaxX = stepX ? ((x + (stepX > 0 ? 1 : 0)) * CELL - x1) / dx : inf;
      let tMaxY = stepY ? ((y + (stepY > 0 ? 1 : 0)) * CELL - y1) / dy : inf;
      const tDeltaX = stepX ? Math.abs(CELL / dx) : inf;
      const tDeltaY = stepY ? Math.abs(CELL / dy) : inf;
      let guard = 0;
      while ((x !== endX || y !== endY) && guard++ < 4096) {
        if (Math.abs(tMaxX - tMaxY) <= 1e-9) {
          // 同时跨过横、纵网格线：两个侧向格都必须可走，禁止贴角斜穿。
          if (!passable(x + stepX, y) || !passable(x, y + stepY)) return false;
          x += stepX; y += stepY;
          tMaxX += tDeltaX; tMaxY += tDeltaY;
        } else if (tMaxX < tMaxY) {
          x += stepX; tMaxX += tDeltaX;
        } else {
          y += stepY; tMaxY += tDeltaY;
        }
        if (!passable(x, y)) return false;
      }
      return x === endX && y === endY && passable(endX, endY);
    }

    function smoothPath(points, startWorld, goalWorld) {
      if (!points.length) return points;
      const anchors = [startWorld].concat(points);
      const result = [];
      let current = 0;
      while (current < anchors.length - 1) {
        let next = current + 1;
        for (let candidate = anchors.length - 1; candidate > current + 1; candidate--) {
          if (lineWalkable(anchors[current].x, anchors[current].y, anchors[candidate].x, anchors[candidate].y)) {
            next = candidate;
            break;
          }
        }
        result.push({ x: anchors[next].x, y: anchors[next].y });
        current = next;
      }
      if (goalWorld && isWalkable(goalWorld.x, goalWorld.y)) {
        const last = result[result.length - 1];
        if (!last || Math.hypot(last.x - goalWorld.x, last.y - goalWorld.y) > 1 ||
          !lineWalkable(last.x, last.y, goalWorld.x, goalWorld.y)) result.push({ x: goalWorld.x, y: goalWorld.y });
        else result[result.length - 1] = { x: goalWorld.x, y: goalWorld.y };
      }
      return result;
    }

    function findPath(sx, sy, tx, ty) {
      if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(tx) || !Number.isFinite(ty)) return [];
      let start = nearestPassable(cellAt(sx, sy));
      let goal = nearestPassable(cellAt(tx, ty));
      if (!start || !goal) return [];
      const startWorld = worldAt(start.x, start.y), goalCellWorld = worldAt(goal.x, goal.y);
      const sk = start.y * cols + start.x, gk = goal.y * cols + goal.x;
      const key = pathVersion + ':' + sk + '>' + gk + ':' + Math.round(tx) + ',' + Math.round(ty);
      if (pathCache.has(key)) return pathCache.get(key);
      if (regionsDiffer(sk, gk)) { pathCache.set(key, []); return []; }
      const total = cols * rows;
      const g = new Float32Array(total); g.fill(Infinity);
      const came = new Int32Array(total); came.fill(-1);
      const closed = new Uint8Array(total);
      const heap = new MinHeap();
      g[sk] = 0;
      const heuristic = (x, y) => Math.hypot(x - goal.x, y - goal.y);
      heap.push({ k: sk, x: start.x, y: start.y, f: heuristic(start.x, start.y) });
      let found = false, iterations = 0;
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
      while (heap.size && iterations++ < 14000) {
        const cur = heap.pop();
        if (closed[cur.k]) continue;
        closed[cur.k] = 1;
        if (cur.k === gk) { found = true; break; }
        for (const d of dirs) {
          const x = cur.x + d[0], y = cur.y + d[1];
          if (!passable(x, y)) continue;
          if (d[0] && d[1] && (!passable(cur.x + d[0], cur.y) || !passable(cur.x, cur.y + d[1]))) continue;
          const k = y * cols + x;
          if (closed[k]) continue;
          const step = d[0] && d[1] ? 1.414 : 1;
          const ng = g[cur.k] + step;
          if (ng >= g[k]) continue;
          g[k] = ng; came[k] = cur.k;
          heap.push({ k, x, y, f: ng + heuristic(x, y) });
        }
      }
      let path = [];
      if (found) {
        const cells = [];
        let k = gk;
        while (k !== sk && k >= 0) {
          cells.push(worldAt(k % cols, Math.floor(k / cols)));
          k = came[k];
        }
        cells.reverse();
        path = cells;
        // 只做贪心前视合并：每段都从最后保留点重新检查，避免连续跳过锚点累积穿墙。
        if (cells.length > 2) {
          const simplified = [];
          let anchor = startWorld, i = 0;
          while (i < cells.length) {
            let furthest = i;
            const maxLookahead = Math.min(cells.length - 1, i + 10);
            for (let j = maxLookahead; j > i; j--) {
              if (lineWalkable(anchor.x, anchor.y, cells[j].x, cells[j].y)) { furthest = j; break; }
            }
            const next = cells[furthest];
            simplified.push(next);
            anchor = next;
            i = furthest + 1;
          }
          path = simplified;
        }
        if (goalCellWorld && (!path.length || Math.hypot(path[path.length - 1].x - goalCellWorld.x, path[path.length - 1].y - goalCellWorld.y) > 1)) path.push(goalCellWorld);
      }
      if (pathCache.size > 700) pathCache.clear();
      pathCache.set(key, path);
      return path;
    }

    rebuildPathGrid();
    // 开放全部出口后检查主巢到资源和基座的连通性。
    gates.forEach(g => { g.open = true; });
    rebuildPathGrid();
    const connectivity = [];
    resources.forEach(r => connectivity.push({ resource: r.id, reachable: findPath(nests[0].x, nests[0].y, r.x, r.y).length > 0 }));
    buildPads.forEach(p => connectivity.push({ pad: p.id, reachable: findPath(nests[0].x, nests[0].y, p.x, p.y).length > 0 }));
    hives.forEach(h => connectivity.push({ hive: h.key, reachable: findPath(nests[0].x, nests[0].y, h.x, h.y).length > 0 }));
    gates.forEach(g => { g.open = false; });
    invalidatePaths();

    return {
      width: C.world.width, height: C.world.height, cellSize: CELL, cols, rows,
      nests, resources, buildPads, hives, gates, barriers, regions, corridors, obstacles: [], blocked, connectivity,
      cellAt, worldAt, passable, nearestPassable, nearestReachableSafe, isWalkable, lineWalkable, wallBlockedAt, gateBlocks, barrierBlocks, gateCandidate, canTraverseCandidate, nearestWall, projectOnWall, wallGeometry, findPath, invalidatePaths,
      roads: corridors.map(r => r.points), pathVersion: () => pathVersion
    };
  }

  return { createMap, CELL, pointInPolygon, distToSegment };
});
