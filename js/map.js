/* 对称地图与粗网格 A*。无 DOM 依赖。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./config.js'));
  else root.AntMap = factory(root.AntConfig);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C) {
  'use strict';

  const CELL = 40;
  const lanes = [250, 700, 1150];

  function makeResources() {
    const list = [];
    let id = 0;
    function add(x, y, kind, owner) {
      list.push({ id: id++, key: 'r' + id, x, y, kind: kind || 'normal', owner: owner == null ? -1 : owner, building: null, capture: null, firstBonus: owner >= 0, home: owner >= 0 });
    }
    lanes.forEach((x, i) => {
      add(x, 1690, 'home', i);
      add(x, 510, 'home', i + 3);
      add(x, 1400, 'normal', -1);
      add(x, 800, 'normal', -1);
    });
    add(430, 1100, 'rich', -1);
    add(700, 1100, 'rich', -1);
    add(970, 1100, 'rich', -1);
    return list;
  }

  function makeObstacles() {
    const list = [];
    const rocks = [
      [465, 1810, 54, 78], [935, 1810, 54, 78],
      [470, 1510, 62, 92], [930, 1510, 62, 92],
      [465, 1260, 48, 66], [935, 1260, 48, 66],
      [465, 940, 58, 82], [935, 940, 58, 82],
      [470, 690, 62, 88], [930, 690, 62, 88],
      [475, 390, 50, 70], [925, 390, 50, 70],
      [155, 1240, 38, 56], [1245, 960, 38, 56],
      [160, 880, 32, 46], [1240, 1320, 32, 46]
    ];
    rocks.forEach((r, i) => list.push({ id: i, x: r[0], y: r[1], rx: r[2], ry: r[3] }));
    return list;
  }

  function createMap() {
    const resources = makeResources();
    const obstacles = makeObstacles();
    const nests = C.players.map(p => ({ id: 'n' + p.id, playerId: p.id, x: p.x, y: p.y, radius: 54 }));
    const cols = Math.ceil(C.world.width / CELL);
    const rows = Math.ceil(C.world.height / CELL);
    const blocked = new Uint8Array(cols * rows);

    obstacles.forEach(o => {
      const pad = 19;
      const minX = Math.floor((o.x - o.rx - pad) / CELL);
      const maxX = Math.ceil((o.x + o.rx + pad) / CELL);
      const minY = Math.floor((o.y - o.ry - pad) / CELL);
      const maxY = Math.ceil((o.y + o.ry + pad) / CELL);
      for (let y = Math.max(0, minY); y <= Math.min(rows - 1, maxY); y++) {
        for (let x = Math.max(0, minX); x <= Math.min(cols - 1, maxX); x++) {
          const wx = x * CELL + CELL / 2, wy = y * CELL + CELL / 2;
          const dx = (wx - o.x) / (o.rx + pad), dy = (wy - o.y) / (o.ry + pad);
          if (dx * dx + dy * dy <= 1) blocked[y * cols + x] = 1;
        }
      }
    });

    // 巢区、资源点和道路周围始终可行走，避免椭圆障碍误伤关键节点。
    nests.concat(resources).forEach(n => {
      const cx = Math.floor(n.x / CELL), cy = Math.floor(n.y / CELL);
      const rad = n.radius ? Math.ceil((n.radius + 24) / CELL) : 2;
      for (let y = Math.max(0, cy - rad); y <= Math.min(rows - 1, cy + rad); y++) {
        for (let x = Math.max(0, cx - rad); x <= Math.min(cols - 1, cx + rad); x++) {
          const wx = x * CELL + CELL / 2, wy = y * CELL + CELL / 2;
          if (Math.hypot(wx - n.x, wy - n.y) < (n.radius || 58) + 26) blocked[y * cols + x] = 0;
        }
      }
    });

    function cellAt(x, y) {
      return { x: Math.max(0, Math.min(cols - 1, Math.floor(x / CELL))), y: Math.max(0, Math.min(rows - 1, Math.floor(y / CELL))) };
    }
    function worldAt(cx, cy) { return { x: cx * CELL + CELL / 2, y: cy * CELL + CELL / 2 }; }
    function passable(cx, cy) { return cx >= 0 && cy >= 0 && cx < cols && cy < rows && !blocked[cy * cols + cx]; }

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
    function findPath(sx, sy, tx, ty) {
      const start = cellAt(sx, sy), goal = cellAt(tx, ty);
      let sk = start.y * cols + start.x, gk = goal.y * cols + goal.x;
      if (!passable(start.x, start.y)) {
        let best = null, bd = Infinity;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const x = start.x + dx, y = start.y + dy;
          if (passable(x, y)) { const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = { x, y }; } }
        }
        if (!best) return [];
        start.x = best.x; start.y = best.y; sk = start.y * cols + start.x;
      }
      if (!passable(goal.x, goal.y)) {
        let best = null, bd = Infinity;
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
          const x = goal.x + dx, y = goal.y + dy;
          if (passable(x, y)) { const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = { x, y }; } }
        }
        if (!best) return [];
        goal.x = best.x; goal.y = best.y; gk = goal.y * cols + goal.x;
      }
      const key = sk + '>' + gk;
      if (pathCache.has(key)) return pathCache.get(key).map(p => ({ x: p.x, y: p.y }));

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
      while (heap.size && iterations++ < 6000) {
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
        // 每约 2 个格子取一个路点，减少单位转向抖动。
        path = cells.filter((p, i) => i === cells.length - 1 || i % 2 === 0);
      }
      if (pathCache.size > 500) pathCache.clear();
      pathCache.set(key, path);
      return path.map(p => ({ x: p.x, y: p.y }));
    }

    // 从每个巢到所有资源点做连通性检查。
    const connectivity = [];
    const base = nests[0];
    resources.forEach(r => { connectivity.push({ resource: r.id, reachable: findPath(base.x, base.y, r.x, r.y).length > 0 }); });

    return {
      width: C.world.width, height: C.world.height, cellSize: CELL, cols, rows,
      nests, resources, obstacles, lanes, blocked, connectivity,
      cellAt, worldAt, passable, findPath,
      roads: [
        [{ x: 250, y: 1880 }, { x: 250, y: 320 }],
        [{ x: 700, y: 1980 }, { x: 700, y: 220 }],
        [{ x: 1150, y: 1880 }, { x: 1150, y: 320 }],
        [{ x: 250, y: 1100 }, { x: 1150, y: 1100 }]
      ]
    };
  }

  return { createMap, CELL };
});
