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
      [930, 2580], [1470, 2580], [700, 2380], [1700, 2380],
      [560, 1830], [1840, 1830], [1040, 2050], [1360, 2050],
      [1030, 1600], [1370, 1600], [1200, 2140],
      [770, 1030], [1630, 1030], [930, 850], [1470, 850],
      [300, 1500], [2100, 2100], [500, 1350], [1900, 1350],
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
      [650, 2070], [1750, 2070], [1030, 2320], [1370, 2320],
      [1030, 1280], [1370, 1280], [700, 850], [1700, 850]
    ].forEach((p, i) => add(p[0], p[1], i < 12 ? Math.floor(i / 2) : -1));
    return list;
  }

  function makeHives() {
    return [
      ['hive0', 1200, 1810, '中央虫巢'],
      ['hive1', 790, 1900, '西侧虫巢'],
      ['hive2', 1610, 1900, '东侧虫巢']
    ].map((h, i) => ({
      id: 'hive:' + h[0], key: h[0], numericId: i, x: h[1], y: h[2], name: h[3],
      entity: 'hive', kind: 'hive', owner: -1, playerId: null, capture: null,
      tier: C.match.hiveTier, alive: true, radius: 48, queue: [],
      upgradeRemaining: 0, upgradingTo: 0, cooldown: 0, hitFlash: 0
    }));
  }

  function makeGates() {
    const defs = [
      ['g0', 1200, 2325, 0, 88, 110, '中央南门', 'south-wall'],
      ['g1', 560, 2325, 0, 82, 130, '西侧南门', 'south-wall'],
      ['g2', 1840, 2325, 0, 82, 150, '东侧南门', 'south-wall'],
      ['g3', 1200, 1350, 0, 88, 170, '中央北门', 'north-wall'],
      ['g4', 520, 1350, 0, 82, 140, '西侧北门', 'north-wall'],
      ['g5', 1880, 1350, 0, 82, 160, '东侧北门', 'north-wall']
    ];
    return defs.map(g => ({
      id: g[0], x: g[1], y: g[2], angle: g[3], halfWidth: g[4], thickness: 26,
      entity: 'gate', cost: g[5], name: g[6], wall: g[7], open: false, openedBy: null
    }));
  }

  function makeBarriers() {
    return [
      { id: 'south-wall', x1: 260, x2: 2140, y: 2325, thickness: 30 },
      { id: 'north-wall', x1: 260, x2: 2140, y: 1350, thickness: 30 }
    ];
  }

  function createMap() {
    const { regions, corridors } = makeWorldGeometry();
    const resources = makeResources();
    const buildPads = makeBuildPads();
    const hives = makeHives();
    const gates = makeGates();
    const barriers = makeBarriers();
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

    function gateBlocks(g, x, y) {
      if (g.open) return false;
      const dx = x - g.x, dy = y - g.y;
      const c = Math.cos(g.angle), s = Math.sin(g.angle);
      // local x follows the gate; local y crosses the passage.
      const along = dx * c + dy * s;
      const across = -dx * s + dy * c;
      return Math.abs(along) <= g.thickness + 12 && Math.abs(across) <= g.halfWidth;
    }

    function barrierBlocks(b, x, y) {
      if (Math.abs(y - b.y) > b.thickness) return false;
      if (x < b.x1 || x > b.x2) return false;
      // 墙上的每个门洞只由对应出口控制；其余岩墙不可绕行穿过。
      for (const g of gates) {
        if (g.wall !== b.id) continue;
        if (Math.abs(x - g.x) <= g.halfWidth && !g.open) return true;
        if (Math.abs(x - g.x) <= g.halfWidth && g.open) return false;
      }
      return true;
    }

    function isWalkable(x, y, ignoreGates) {
      if (x < 25 || y < 25 || x > C.world.width - 25 || y > C.world.height - 25) return false;
      if (!insideOrganic(x, y)) return false;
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
    let regionIds = null;
    function rebuildPathGrid() {
      walkable = new Uint8Array(blocked.length);
      for (let cy = 0; cy < rows; cy++) {
        for (let cx = 0; cx < cols; cx++) {
          const k = cy * cols + cx;
          if (!blocked[k] && isWalkable(cx * CELL + CELL / 2, cy * CELL + CELL / 2)) walkable[k] = 1;
        }
      }
      // 连通区域只依赖当前出口状态；不同区域的目标无需执行全图 A*。
      regionIds = new Int32Array(blocked.length);
      let region = 0;
      const queue = new Int32Array(blocked.length);
      const neighbours = [1, -1, cols, -cols, cols + 1, cols - 1, -cols + 1, -cols - 1];
      for (let start = 0; start < blocked.length; start++) {
        if (!walkable[start] || regionIds[start]) continue;
        regionIds[start] = ++region;
        let head = 0, tail = 0; queue[tail++] = start;
        while (head < tail) {
          const k = queue[head++], x = k % cols, y = Math.floor(k / cols);
          for (const delta of neighbours) {
            const n = k + delta;
            if (n < 0 || n >= blocked.length || !walkable[n] || regionIds[n]) continue;
            const nx = n % cols, ny = Math.floor(n / cols);
            if (Math.abs(nx - x) > 1 || Math.abs(ny - y) > 1) continue;
            if (delta === cols + 1 || delta === cols - 1 || delta === -cols + 1 || delta === -cols - 1) {
              if (!walkable[y * cols + nx] || !walkable[ny * cols + x]) continue;
            }
            regionIds[n] = region; queue[tail++] = n;
          }
        }
      }
    }
    function invalidatePaths() { pathVersion++; pathCache.clear(); rebuildPathGrid(); }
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

    function findPath(sx, sy, tx, ty) {
      let start = nearestPassable(cellAt(sx, sy));
      let goal = nearestPassable(cellAt(tx, ty));
      if (!start || !goal) return [];
      const sk = start.y * cols + start.x, gk = goal.y * cols + goal.x;
      const key = pathVersion + ':' + sk + '>' + gk;
      if (pathCache.has(key)) return pathCache.get(key);
      if (regionIds[sk] !== regionIds[gk]) { pathCache.set(key, []); return []; }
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
        if (cells.length) cells[cells.length - 1] = { x: tx, y: ty };
        path = cells.filter((p, i) => i === cells.length - 1 || i % 2 === 0);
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
      cellAt, worldAt, passable, isWalkable, gateBlocks, barrierBlocks, findPath, invalidatePaths,
      roads: corridors.map(r => r.points), pathVersion: () => pathVersion
    };
  }

  return { createMap, CELL, pointInPolygon, distToSegment };
});
