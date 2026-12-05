/* 蚂蚁战争确定性规则核心：无 DOM / Canvas / tt 依赖。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./config.js'), require('./map.js'));
  else root.AntRules = factory(root.AntConfig, root.AntMap);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C, M) {
  'use strict';

  const UNIT_TYPES = Object.keys(C.units);
  const TEAM_OF = [0, 0, 0, 1, 1, 1];
  const WORLD = C.world;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function dist2(a, b) { const dx = a.x - b.x, dy = a.y - b.y; return dx * dx + dy * dy; }
  function distance(a, b) { return Math.sqrt(dist2(a, b)); }

  function rngFactory(seed) {
    let s = (seed >>> 0) || 1;
    return function () {
      s += 0x6D2B79F5;
      let t = s;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function createState(options) {
    options = options || {};
    const map = options.map || M.createMap();
    const rand = rngFactory(options.seed == null ? 20261205 : options.seed);
    const state = {
      version: 1, seed: options.seed || 20261205, rand, time: 0, status: 'playing',
      winnerTeam: -1, endReason: '', frenzy: false, map,
      nextUnitId: 1, nextProjectileId: 1, nextEffectId: 1,
      players: [], nests: [], units: [], projectiles: [], effects: [],
      stats: { kills: {}, nestsDestroyed: {}, buildingsDestroyed: {}, resourcesCaptured: {}, damage: {}, trained: {} },
      events: [], frame: 0, commandSeq: 0
    };

    C.players.forEach((p, i) => {
      state.players.push({
        id: i, name: p.name, short: p.short, team: TEAM_OF[i], ai: !!p.ai,
        color: p.color, badge: p.badge, alive: true,
        honey: C.match.startHoney, pop: 0, popCap: C.match.initialPopCap,
        nestUpgrade: false, upgradeRemaining: 0,
        trainQueue: [], thinkTimer: rand() * 0.5, decisionTimer: rand() * 2,
        lastSignal: '', signalTime: -99
      });
      state.nests.push({
        id: 'nest:' + i, kind: 'nest', playerId: i, x: p.x, y: p.y,
        radius: 52, hp: C.match.nestHp, maxHp: C.match.nestHp,
        alive: true, cooldown: 0, hitFlash: 0
      });
      state.stats.kills[i] = 0;
      state.stats.nestsDestroyed[i] = 0;
      state.stats.resourcesCaptured[i] = 0;
      state.stats.damage[i] = 0;
      state.stats.trained[i] = 0;
      for (let n = 0; n < C.match.startingPop; n++) spawnUnit(state, i, n === 0 ? 'major' : (n % 4 === 0 ? 'archer' : 'soldier'), true);
    });

    map.resources.forEach(node => {
      node.capture = null;
      node.building = null;
      node.firstBonus = !node.home;
    });
    return state;
  }

  function playerOf(state, id) { return state.players[id]; }
  function nestOf(state, playerId) { return state.nests[playerId]; }
  function unitOf(state, id) { return state.units.find(u => u.id === id && u.alive); }

  function spawnUnit(state, playerId, type, initial, popAlreadyReserved) {
    const p = state.players[playerId];
    const def = C.units[type];
    if (!p || !p.alive || !def) return null;
    const nest = state.nests[playerId];
    const angle = state.rand() * Math.PI * 2;
    const ring = initial ? 75 + state.rand() * 60 : 62 + state.rand() * 24;
    const u = {
      id: 'unit:' + (state.nextUnitId++), kind: 'unit', playerId, type,
      x: clamp(nest.x + Math.cos(angle) * ring, 30, WORLD.width - 30),
      y: clamp(nest.y + Math.sin(angle) * ring, 30, WORLD.height - 30),
      hp: def.hp, maxHp: def.hp, radius: def.radius, speed: def.speed,
      cooldown: 0, repath: state.rand() * 0.5, path: [], pathIndex: 0,
      order: { type: 'idle', x: nest.x, y: nest.y, targetId: null },
      targetId: null, facing: playerId < 3 ? -Math.PI / 2 : Math.PI / 2,
      walk: state.rand() * 10, hitFlash: 0, alive: true, deathTime: 0,
      healCooldown: 0, stuckTime: 0, lastX: 0, lastY: 0
    };
    u.lastX = u.x; u.lastY = u.y;
    state.units.push(u);
    if (!popAlreadyReserved) p.pop += def.pop;
    state.stats.trained[playerId]++;
    if (!initial) emit(state, 'train', { playerId, type, x: u.x, y: u.y });
    return u;
  }

  function emit(state, type, data) {
    state.events.push(Object.assign({ type, time: state.time }, data || {}));
    if (state.events.length > 240) state.events.splice(0, state.events.length - 240);
  }

  function finishIfNeeded(state) {
    if (state.status !== 'playing') return;
    for (let team = 0; team < 2; team++) {
      const players = state.players.filter(p => p.team === team);
      if (players.every(p => !p.alive)) {
        state.status = 'won';
        state.winnerTeam = 1 - team;
        state.endReason = 'team-nests-destroyed';
        emit(state, 'match-end', { winnerTeam: state.winnerTeam, loserTeam: team });
        break;
      }
    }
  }

  function damageTarget(state, target, amount, sourcePlayerId, options) {
    options = options || {};
    if (!target || !target.alive || amount <= 0) return 0;
    let actual = amount;
    if (target.kind === 'nest') actual *= (1 - C.match.nestArmor) * (state.frenzy ? C.match.frenzyNestDamageMultiplier : 1);
    if (target.kind === 'building' && target.buildingType === 'tower' && options.buildingBonus) actual *= options.buildingBonus;
    target.hp -= actual;
    target.hitFlash = 0.14;
    if (sourcePlayerId != null && state.stats.damage[sourcePlayerId] != null) state.stats.damage[sourcePlayerId] += actual;
    if (target.kind === 'unit') emit(state, 'hit', { x: target.x, y: target.y, playerId: target.playerId, amount: actual });
    if (target.hp <= 0) {
      target.hp = 0; target.alive = false;
      if (target.kind === 'unit') {
        const p = state.players[target.playerId];
        p.pop = Math.max(0, p.pop - C.units[target.type].pop);
        target.deathTime = state.time;
        if (sourcePlayerId != null && state.stats.kills[sourcePlayerId] != null) state.stats.kills[sourcePlayerId]++;
        emit(state, 'unit-death', { x: target.x, y: target.y, playerId: target.playerId, sourcePlayerId, unitType: target.type });
      } else if (target.kind === 'nest') {
        const p = state.players[target.playerId];
        target.alive = false;
        p.alive = false;
        p.trainQueue.length = 0;
        if (sourcePlayerId != null) state.stats.nestsDestroyed[sourcePlayerId] = (state.stats.nestsDestroyed[sourcePlayerId] || 0) + 1;
        state.map.resources.forEach(node => {
          if (node.owner === target.playerId) {
            node.owner = -1; node.capture = null;
            if (node.building && sourcePlayerId != null) state.stats.buildingsDestroyed[sourcePlayerId] = (state.stats.buildingsDestroyed[sourcePlayerId] || 0) + 1;
            destroyBuilding(state, node, true);
          }
        });
        state.units.forEach(u => { if (u.alive && u.playerId === target.playerId) { u.order = { type: 'idle', x: u.x, y: u.y, targetId: null }; } });
        emit(state, 'nest-destroyed', { x: target.x, y: target.y, playerId: target.playerId, sourcePlayerId });
        finishIfNeeded(state);
      } else if (target.kind === 'building') {
        const node = target.node;
        if (sourcePlayerId != null) state.stats.buildingsDestroyed[sourcePlayerId] = (state.stats.buildingsDestroyed[sourcePlayerId] || 0) + 1;
        emit(state, 'tower-destroyed', { x: node.x, y: node.y, playerId: node.owner, sourcePlayerId });
        node.building = null;
      }
    }
    return actual;
  }

  function destroyBuilding(state, node, silent) {
    if (node.building && !silent) emit(state, 'building-destroyed', { x: node.x, y: node.y });
    node.building = null;
  }

  function getTarget(state, id) {
    if (!id) return null;
    if (id.indexOf('unit:') === 0) {
      const u = state.units.find(x => x.id === id);
      return u && u.alive ? u : null;
    }
    if (id.indexOf('nest:') === 0) {
      const n = state.nests[Number(id.split(':')[1])];
      return n && n.alive ? n : null;
    }
    if (id.indexOf('tower:') === 0) {
      const node = state.map.resources[Number(id.split(':')[1])];
      const building = node && node.building && node.building.alive ? node.building : null;
      if (building && building.playerId == null) building.playerId = node.owner;
      return building;
    }
    return null;
  }

  function canControl(state, playerId) {
    const p = state.players[playerId];
    return state.status === 'playing' && p && p.alive;
  }

  function train(state, playerId, type) {
    if (!canControl(state, playerId)) return { ok: false, reason: '已淘汰或对局结束' };
    const p = state.players[playerId], def = C.units[type];
    if (!def) return { ok: false, reason: '未知兵种' };
    if (p.trainQueue.length >= 5) return { ok: false, reason: '训练队列已满' };
    if (p.pop + def.pop > p.popCap) return { ok: false, reason: '人口不足，请升级蚁巢' };
    if (p.honey + 1e-6 < def.cost) return { ok: false, reason: '蜜露不足' };
    p.honey -= def.cost;
    p.pop += def.pop;
    p.trainQueue.push({ type, remaining: def.train, total: def.train });
    emit(state, 'queue', { playerId, type });
    return { ok: true };
  }

  function buildAt(state, playerId, nodeId, type) {
    if (!canControl(state, playerId)) return { ok: false, reason: '已淘汰或对局结束' };
    const p = state.players[playerId], node = state.map.resources[nodeId];
    if (!node || node.owner !== playerId) return { ok: false, reason: '只能在自己的资源点建造' };
    if (node.building) return { ok: false, reason: '该点已有建筑' };
    const def = C.build[type];
    if (!def) return { ok: false, reason: '未知建筑' };
    if (p.honey + 1e-6 < def.cost) return { ok: false, reason: '蜜露不足' };
    p.honey -= def.cost;
    const hp = type === 'tower' ? C.match.towerHp : 260;
    node.building = {
      id: 'tower:' + nodeId, kind: 'building', node, buildingType: type, type, playerId,
      x: node.x + 30, y: node.y - 18, hp, maxHp: hp, alive: true,
      complete: false, remaining: C.match.buildTime, cooldown: 0, tier: 0, hitFlash: 0
    };
    emit(state, 'build-start', { playerId, nodeId, type });
    return { ok: true };
  }

  function upgradeTower(state, playerId, nodeId) {
    if (!canControl(state, playerId)) return { ok: false, reason: '已淘汰或对局结束' };
    const p = state.players[playerId], node = state.map.resources[nodeId], b = node && node.building;
    if (!b || b.type !== 'tower' || node.owner !== playerId || !b.complete) return { ok: false, reason: '没有可升级的哨塔' };
    if (b.tier >= 1) return { ok: false, reason: '哨塔已满级' };
    if (p.honey < C.match.towerUpgradeCost) return { ok: false, reason: '蜜露不足' };
    p.honey -= C.match.towerUpgradeCost;
    p.popCap += 0; // 保持升级费用与效果集中在建筑上。
    b.tier = 1; b.maxHp = C.match.towerUpgradeHp; b.hp = b.maxHp;
    emit(state, 'tower-upgrade', { playerId, nodeId });
    return { ok: true };
  }

  function upgradeNest(state, playerId) {
    if (!canControl(state, playerId)) return { ok: false, reason: '已淘汰或对局结束' };
    const p = state.players[playerId];
    if (p.nestUpgrade) return { ok: false, reason: '蚁巢已经升级' };
    if (p.upgradeRemaining > 0) return { ok: false, reason: '升级正在进行' };
    if (p.honey < C.match.nestUpgradeCost) return { ok: false, reason: '蜜露不足' };
    p.honey -= C.match.nestUpgradeCost;
    p.upgradeRemaining = C.match.nestUpgradeTime;
    emit(state, 'nest-upgrade-start', { playerId });
    return { ok: true };
  }

  function issueCommand(state, playerId, unitIds, order) {
    if (!canControl(state, playerId)) return { ok: false, reason: '已淘汰或对局结束', accepted: 0 };
    if (!order || !['move', 'attack', 'capture', 'retreat'].includes(order.type)) return { ok: false, reason: '未知指令', accepted: 0 };
    if (Array.isArray(unitIds) && unitIds.length === 0) return { ok: false, reason: '没有选中的蚂蚁', accepted: 0 };
    const ids = Array.isArray(unitIds) ? unitIds : [];
    let units = state.units.filter(u => u.alive && u.playerId === playerId && (unitIds == null || ids.includes(u.id)));
    if (!units.length) return { ok: false, reason: '没有选中的蚂蚁', accepted: 0 };
    if (units.length > C.match.maxSelection) units = units.slice(0, C.match.maxSelection);
    let tx = clamp(Number(order.x), 20, WORLD.width - 20);
    let ty = clamp(Number(order.y), 20, WORLD.height - 20);
    let target = order.targetId ? getTarget(state, order.targetId) : null;
    if (order.targetId && !target) return { ok: false, reason: '目标已不存在', accepted: 0 };
    if (target && order.type === 'attack') {
      const targetPlayer = target.playerId != null ? state.players[target.playerId] : null;
      if (!targetPlayer || targetPlayer.team === state.players[playerId].team || !target.alive) {
        return { ok: false, reason: '只能攻击敌方目标', accepted: 0 };
      }
    }
    if (target) { tx = target.x; ty = target.y; }

    const cols = Math.ceil(Math.sqrt(units.length));
    const spacing = 27;
    units.forEach((u, i) => {
      const ox = (i % cols - (cols - 1) / 2) * spacing;
      const oy = (Math.floor(i / cols) - (Math.ceil(units.length / cols) - 1) / 2) * spacing;
      const gx = clamp(tx + ox, 25, WORLD.width - 25), gy = clamp(ty + oy, 25, WORLD.height - 25);
      u.order = { type: order.type, x: gx, y: gy, targetId: target ? target.id : null };
      u.targetId = target ? target.id : null;
      u.path = state.map.findPath(u.x, u.y, gx, gy);
      u.pathIndex = 0;
      u.repath = 0.2 + (i % 8) * 0.04;
      u.stuckTime = 0;
    });
    state.commandSeq++;
    emit(state, 'command', { playerId, type: order.type, x: tx, y: ty, targetId: target ? target.id : null, count: units.length });
    return { ok: true, accepted: units.length, x: tx, y: ty };
  }

  function allOwnIds(state, playerId) {
    return state.units.filter(u => u.alive && u.playerId === playerId).map(u => u.id);
  }

  function buildSpatial(state) {
    const cell = 150;
    const map = new Map();
    for (const u of state.units) {
      if (!u.alive) continue;
      const k = Math.floor(u.x / cell) + ',' + Math.floor(u.y / cell);
      let a = map.get(k); if (!a) map.set(k, a = []); a.push(u);
    }
    return { cell, map };
  }

  function neighbors(spatial, x, y, radius) {
    const cell = spatial.cell, range = Math.ceil(radius / cell);
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), out = [];
    for (let yy = cy - range; yy <= cy + range; yy++) for (let xx = cx - range; xx <= cx + range; xx++) {
      const a = spatial.map.get(xx + ',' + yy); if (a) for (const u of a) out.push(u);
    }
    return out;
  }

  function chooseTarget(state, u, spatial) {
    const def = C.units[u.type];
    const old = getTarget(state, u.targetId);
    if (old && old.alive && old.playerId != null && state.players[old.playerId].team !== state.players[u.playerId].team && distance(u, old) <= (def.aggro || 180) * 1.45) return old;
    const candidates = neighbors(spatial, u.x, u.y, def.aggro || 170);
    let best = null, bestD = (def.aggro || 170) ** 2;
    for (const e of candidates) {
      if (!e.alive || e.playerId === u.playerId || state.players[e.playerId].team === state.players[u.playerId].team) continue;
      const d = dist2(u, e);
      if (d < bestD) { bestD = d; best = e; }
    }
    if (best) return best;
    // 行军途中只主动攻击很近的建筑，避免全体被远处塔吸住。
    let structure = null, sd = (def.aggro * 0.8) ** 2;
    for (const n of state.nests) {
      if (!n.alive || n.playerId === u.playerId || state.players[n.playerId].team === state.players[u.playerId].team) continue;
      const d = dist2(u, n); if (d < sd) { sd = d; structure = n; }
    }
    state.map.resources.forEach(node => {
      const b = node.building;
      if (!b || !b.alive || node.owner < 0 || state.players[node.owner].team === state.players[u.playerId].team) return;
      if (b.playerId == null) b.playerId = node.owner;
      const d = (u.x - b.x) ** 2 + (u.y - b.y) ** 2; if (d < sd) { sd = d; structure = b; }
    });
    return structure;
  }

  function moveAlongPath(state, u, dt) {
    if (!u.path || u.pathIndex >= u.path.length) return false;
    let p = u.path[u.pathIndex];
    let dx = p.x - u.x, dy = p.y - u.y, d = Math.hypot(dx, dy);
    const speedMultiplier = state.players[u.playerId].nestUpgrade ? C.match.nestUpgradeSpeedMultiplier : 1;
    const step = u.speed * speedMultiplier * dt;
    if (d <= Math.max(10, step + 4)) {
      u.pathIndex++;
      if (u.pathIndex >= u.path.length) return true;
      p = u.path[u.pathIndex]; dx = p.x - u.x; dy = p.y - u.y; d = Math.hypot(dx, dy);
    }
    if (d > 0.001) {
      u.x += dx / d * Math.min(step, d);
      u.y += dy / d * Math.min(step, d);
      u.facing = Math.atan2(dy, dx);
      u.walk += dt * 9;
    }
    return false;
  }

  function separate(state, u, spatial, dt) {
    const near = neighbors(spatial, u.x, u.y, 30);
    let px = 0, py = 0, count = 0;
    for (const o of near) {
      if (o === u || !o.alive) continue;
      const dx = u.x - o.x, dy = u.y - o.y;
      const min = u.radius + o.radius + 2;
      const d2 = dx * dx + dy * dy;
      if (d2 > 0.01 && d2 < min * min) {
        const d = Math.sqrt(d2);
        px += dx / d * (min - d) / min;
        py += dy / d * (min - d) / min;
        count++;
      }
    }
    if (count) {
      u.x += px * 42 * dt; u.y += py * 42 * dt;
      u.x = clamp(u.x, 20, WORLD.width - 20); u.y = clamp(u.y, 20, WORLD.height - 20);
    }
  }

  function attackOrHeal(state, u, target, dt) {
    const def = C.units[u.type];
    if (!target || !target.alive || target.playerId == null) return false;
    const sameTeam = state.players[target.playerId].team === state.players[u.playerId].team;
    if (def.heal ? !sameTeam : sameTeam) return false;
    u.cooldown = Math.max(0, u.cooldown - dt);
    const reach = def.range + (target.radius || 20);
    const d = distance(u, target);
    u.facing = Math.atan2(target.y - u.y, target.x - u.x);
    if (d > reach) return false;
    if (u.cooldown <= 0) {
      u.cooldown = def.interval;
      if (def.heal) {
        if (target.hp < target.maxHp) {
          target.hp = Math.min(target.maxHp, target.hp + def.heal);
          emit(state, 'heal', { x: target.x, y: target.y, sourceX: u.x, sourceY: u.y, amount: def.heal });
        }
      } else if (def.projectile) {
        state.projectiles.push({
          id: 'proj:' + (state.nextProjectileId++), x: u.x, y: u.y,
          targetId: target.id, tx: target.x, ty: target.y, speed: u.type === 'acid' ? 280 : 360,
          damage: def.damage, sourcePlayerId: u.playerId, type: u.type,
          splash: def.splash || 0, buildingBonus: def.buildingBonus || 1, alive: true
        });
        emit(state, 'shoot', { x: u.x, y: u.y, type: u.type });
      } else {
        const options = { buildingBonus: def.buildingBonus || 1 };
        damageTarget(state, target, def.damage, u.playerId, options);
        if (def.splash) areaDamage(state, u, target.x, target.y, def.splash, def.damage, u.playerId, true);
        if (def.suicide) {
          emit(state, 'explosion', { x: target.x, y: target.y, radius: def.splash || 80, playerId: u.playerId });
          u.hp = 0; u.alive = false; state.players[u.playerId].pop = Math.max(0, state.players[u.playerId].pop - def.pop); emit(state, 'unit-death', { x: u.x, y: u.y, playerId: u.playerId, suicide: true });
        }
        emit(state, 'melee', { x: target.x, y: target.y, type: u.type });
      }
    }
    return true;
  }

  function areaDamage(state, source, x, y, radius, damage, playerId, includeTarget) {
    state.units.forEach(e => {
      if (!e.alive || e === source || state.players[e.playerId].team === state.players[playerId].team) return;
      const d = Math.hypot(e.x - x, e.y - y);
      if (d <= radius) damageTarget(state, e, damage * (1 - 0.35 * d / radius), playerId);
    });
    state.map.resources.forEach(node => {
      const b = node.building;
      if (!b || !b.alive || !b.complete || node.owner < 0 || state.players[node.owner].team === state.players[playerId].team) return;
      if (Math.hypot(b.x - x, b.y - y) <= radius + 20) damageTarget(state, b, damage, playerId, { buildingBonus: 1.2 });
    });
  }

  function updateProjectiles(state, dt) {
    for (const p of state.projectiles) {
      if (!p.alive) continue;
      const target = getTarget(state, p.targetId);
      if (target) { p.tx = target.x; p.ty = target.y; }
      const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy), step = p.speed * dt;
      if (d <= step + 8) {
        p.alive = false;
        if (target) {
          damageTarget(state, target, p.damage, p.sourcePlayerId, { buildingBonus: p.buildingBonus });
          if (p.splash) areaDamage(state, null, target.x, target.y, p.splash, p.damage * 0.65, p.sourcePlayerId, true);
        }
        emit(state, 'projectile-hit', { x: p.tx, y: p.ty, type: p.type, splash: p.splash || 0 });
      } else { p.x += dx / d * step; p.y += dy / d * step; }
    }
    if (state.frame % 30 === 0) state.projectiles = state.projectiles.filter(p => p.alive);
  }

  function updateProductionAndIncome(state, dt) {
    const frenzy = state.frenzy ? C.match.frenzyIncomeMultiplier : 1;
    for (const p of state.players) {
      if (!p.alive) continue;
      p.honey += C.match.baseIncomePerSecond * dt * frenzy;
      for (const node of state.map.resources) {
        if (node.owner !== p.id) continue;
        p.honey += C.match.resourceIncomePerSecond * dt * frenzy;
        if (node.building && node.building.type === 'ranch' && node.building.complete) p.honey += C.match.ranchIncomePerSecond * dt * frenzy;
      }
      if (p.upgradeRemaining > 0) {
        p.upgradeRemaining -= dt;
        if (p.upgradeRemaining <= 0) {
          p.upgradeRemaining = 0; p.nestUpgrade = true; p.popCap = C.match.upgradedPopCap;
          emit(state, 'nest-upgraded', { playerId: p.id });
        }
      }
      const q = p.trainQueue[0];
      if (q) {
        q.remaining -= dt;
        if (q.remaining <= 0) {
          p.trainQueue.shift();
          spawnUnit(state, p.id, q.type, false, true);
        }
      }
    }
  }

  function updateBuildings(state, dt, spatial) {
    for (const node of state.map.resources) {
      const b = node.building;
      if (!b || !b.alive) continue;
      b.hitFlash = Math.max(0, b.hitFlash - dt);
      if (!b.complete) {
        b.remaining -= dt;
        if (b.remaining <= 0) { b.complete = true; emit(state, 'build-complete', { nodeId: node.id, buildingType: b.type, playerId: node.owner }); }
        continue;
      }
      if (b.type !== 'tower') continue;
      b.cooldown = Math.max(0, b.cooldown - dt);
      const range = C.match.towerRange + (b.tier ? 18 : 0);
      let best = null, bd = range * range;
      for (const u of neighbors(spatial, b.x, b.y, range)) {
        if (!u.alive || u.playerId === node.owner || state.players[u.playerId].team === state.players[node.owner].team) continue;
        const d = dist2(b, u); if (d < bd) { bd = d; best = u; }
      }
      if (best && b.cooldown <= 0) {
        b.cooldown = b.tier ? C.match.towerInterval * 0.82 : C.match.towerInterval;
        state.projectiles.push({ id: 'proj:' + (state.nextProjectileId++), x: b.x, y: b.y, targetId: best.id, tx: best.x, ty: best.y, speed: 330, damage: b.tier ? C.match.towerUpgradeDamage : C.match.towerDamage, sourcePlayerId: node.owner, type: 'tower', splash: 0, buildingBonus: 1, alive: true });
      }
    }
    for (const n of state.nests) {
      if (!n.alive) continue;
      n.hitFlash = Math.max(0, n.hitFlash - dt);
      n.cooldown = Math.max(0, n.cooldown - dt);
      if (n.cooldown > 0) continue;
      let best = null, bd = C.match.nestRange ** 2;
      for (const u of state.units) {
        if (!u.alive || state.players[u.playerId].team === state.players[n.playerId].team) continue;
        const d = dist2(n, u); if (d < bd) { bd = d; best = u; }
      }
      if (best) {
        n.cooldown = C.match.nestInterval;
        state.projectiles.push({ id: 'proj:' + (state.nextProjectileId++), x: n.x, y: n.y - 30, targetId: best.id, tx: best.x, ty: best.y, speed: 340, damage: C.match.nestDamage, sourcePlayerId: n.playerId, type: 'nest', alive: true });
      }
    }
  }

  function updateCapture(state, dt) {
    for (const node of state.map.resources) {
      const near = state.units.filter(u => u.alive && Math.hypot(u.x - node.x, u.y - node.y) <= C.match.contestRadius);
      const hostileTeams = new Set();
      const ownerTeam = node.owner >= 0 ? state.players[node.owner].team : null;
      near.forEach(u => { if (ownerTeam == null || state.players[u.playerId].team !== ownerTeam) hostileTeams.add(state.players[u.playerId].team); });
      const hasOwnerDefenders = ownerTeam != null && near.some(u => state.players[u.playerId].team === ownerTeam);
      // 已归属点有守军与敌方争夺者共存时暂停；守军清空后允许占领。
      if (hasOwnerDefenders && hostileTeams.size > 0) continue;
      const contributors = {};
      near.forEach(u => {
        if (ownerTeam != null && state.players[u.playerId].team === ownerTeam) return;
        contributors[u.playerId] = (contributors[u.playerId] || 0) + 1;
      });
      const ids = Object.keys(contributors);
      if (!ids.length) continue;
      ids.sort((a, b) => contributors[b] - contributors[a]);
      const claimant = Number(ids[0]);
      if (hostileTeams.size > 1 || (node.capture && node.capture.playerId !== claimant)) {
        if (node.capture && node.capture.playerId !== claimant) node.capture = { playerId: claimant, progress: 0 };
        continue;
      }
      if (!node.capture || node.capture.playerId !== claimant) node.capture = { playerId: claimant, progress: 0 };
      node.capture.progress += dt * Math.min(2.2, 0.75 + contributors[claimant] * 0.09);
      if (node.capture.progress >= C.match.captureSeconds) {
        const previous = node.owner;
        node.owner = claimant;
        node.capture = null;
        if (previous !== claimant && node.building) {
          state.stats.buildingsDestroyed[claimant] = (state.stats.buildingsDestroyed[claimant] || 0) + 1;
        }
        if (previous !== claimant) destroyBuilding(state, node, true);
        state.stats.resourcesCaptured[claimant]++;
        if (node.firstBonus) {
          node.firstBonus = false;
          state.players[claimant].honey += C.match.firstCaptureBonus;
          emit(state, 'resource-bonus', { playerId: claimant, nodeId: node.id, amount: C.match.firstCaptureBonus });
        }
        emit(state, 'resource-captured', { playerId: claimant, nodeId: node.id, previous });
      }
    }
  }

  function updateUnits(state, dt, spatial) {
    for (const u of state.units) {
      if (!u.alive) continue;
      const p = state.players[u.playerId];
      if (!p.alive) { u.alive = false; continue; }
      const def = C.units[u.type];
      u.cooldown = Math.max(0, u.cooldown - dt);
      u.hitFlash = Math.max(0, u.hitFlash - dt);
      u.repath -= dt;
      if (def.heal) {
        const friends = neighbors(spatial, u.x, u.y, def.range + 20).filter(e => e.alive && e.playerId != null && state.players[e.playerId].team === state.players[u.playerId].team && e.hp < e.maxHp);
        friends.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
        if (friends.length) { attackOrHeal(state, u, friends[0], dt); separate(state, u, spatial, dt); continue; }
      }
      let target = def.heal ? null : getTarget(state, u.targetId);
      if (target && (target.playerId == null || state.players[target.playerId].team === state.players[u.playerId].team)) target = null;
      if (def.heal) {
        u.targetId = null;
      } else if (!target || !target.alive) {
        const explicit = getTarget(state, u.order.targetId);
        if (explicit && explicit.alive && explicit.playerId != null && state.players[explicit.playerId].team !== state.players[u.playerId].team) target = explicit;
        else {
          u.targetId = null;
          target = chooseTarget(state, u, spatial);
        }
        if (target) u.targetId = target.id;
      }
      if (target) {
        const reach = def.range + (target.radius || 18);
        const d = distance(u, target);
        if (d <= reach * 0.94) {
          attackOrHeal(state, u, target, dt);
          separate(state, u, spatial, dt);
          continue;
        }
        if (u.repath <= 0) {
          u.repath = 0.55 + (Number(u.id.split(':')[1]) % 7) * 0.045;
          u.path = state.map.findPath(u.x, u.y, target.x, target.y);
          u.pathIndex = 0;
        }
      }
      const arrived = moveAlongPath(state, u, dt);
      if (arrived && !target && u.order.type === 'capture') {
        // 到达资源点后，占领逻辑会自动读取附近友军。
      }
      separate(state, u, spatial, dt);
      if (state.frame % 45 === 0) {
        const moved = Math.hypot(u.x - u.lastX, u.y - u.lastY);
        if (moved < 0.4 && u.pathIndex < u.path.length) u.stuckTime += 1.5; else u.stuckTime = Math.max(0, u.stuckTime - 1);
        u.lastX = u.x; u.lastY = u.y;
        if (u.stuckTime > 4) { u.path = state.map.findPath(u.x + (state.rand() - 0.5) * 60, u.y + (state.rand() - 0.5) * 60, u.order.x, u.order.y); u.pathIndex = 0; u.stuckTime = 0; }
      }
    }
  }

  function tick(state, dt) {
    if (state.status !== 'playing') return state.events;
    dt = Math.min(dt || 1 / 30, 0.1);
    const pendingEvents = state.events;
    state.events = pendingEvents.length ? pendingEvents.slice() : [];
    state.time += dt;
    state.frame++;
    if (!state.frenzy && state.time >= C.match.frenzyAt) {
      state.frenzy = true;
      emit(state, 'frenzy', {});
    }
    updateProductionAndIncome(state, dt);
    const spatial = buildSpatial(state);
    updateBuildings(state, dt, spatial);
    updateUnits(state, dt, spatial);
    updateProjectiles(state, dt);
    updateCapture(state, dt);
    finishIfNeeded(state);
    const events = state.events;
    state.events = [];
    return events;
  }

  function snapshot(state, full) {
    return {
      time: state.time, status: state.status, winnerTeam: state.winnerTeam, frenzy: state.frenzy,
      players: state.players.map(p => ({
        id: p.id, name: p.name, team: p.team, ai: p.ai, alive: p.alive, honey: Math.floor(p.honey),
        pop: p.pop, popCap: p.popCap, nestUpgrade: p.nestUpgrade, upgradeRemaining: p.upgradeRemaining,
        queue: p.trainQueue.map(q => ({ type: q.type, remaining: q.remaining, total: q.total })),
        lastSignal: p.lastSignal, signalTime: p.signalTime
      })),
      nests: state.nests.map(n => ({ id: n.id, playerId: n.playerId, x: n.x, y: n.y, hp: n.hp, maxHp: n.maxHp, alive: n.alive })),
      resources: state.map.resources.map(n => ({
        id: n.id, x: n.x, y: n.y, kind: n.kind, owner: n.owner,
        capture: n.capture ? { playerId: n.capture.playerId, progress: n.capture.progress } : null,
        building: n.building ? { type: n.building.type, hp: n.building.hp, maxHp: n.building.maxHp, complete: n.building.complete, remaining: n.building.remaining, tier: n.building.tier } : null
      })),
      units: state.units.filter(u => u.alive || full).map(u => ({
        id: u.id, playerId: u.playerId, type: u.type, x: u.x, y: u.y, hp: u.hp, maxHp: u.maxHp,
        alive: u.alive, targetId: u.targetId, order: u.order, facing: u.facing
      })),
      projectiles: state.projectiles.filter(p => p.alive).map(p => ({ id: p.id, x: p.x, y: p.y, type: p.type })),
      stats: JSON.parse(JSON.stringify(Object.assign({ buildingsDestroyed: {} }, state.stats))),
      commandSeq: state.commandSeq
    };
  }

  function stateHash(state) {
    const s = snapshot(state, true);
    return JSON.stringify({ time: Math.round(s.time * 1000), players: s.players, nests: s.nests.map(n => ({ id: n.id, hp: n.hp, alive: n.alive })), resources: s.resources, units: s.units.map(u => [u.id, u.x.toFixed(3), u.y.toFixed(3), u.hp.toFixed(3), u.alive]), stats: s.stats, status: s.status });
  }

  function destroyNestForTest(state, playerId, sourceId) {
    const n = state.nests[playerId];
    if (n && n.alive) damageTarget(state, n, n.maxHp * 10, sourceId == null ? 0 : sourceId);
    finishIfNeeded(state);
  }

  return {
    createState, tick, spawnUnit, train, buildAt, upgradeTower, upgradeNest,
    issueCommand, allOwnIds, getTarget, damageTarget, destroyNestForTest,
    snapshot, stateHash, canControl, distance, UNIT_TYPES, TEAM_OF,
    C, M, clamp, getTarget
  };
});
