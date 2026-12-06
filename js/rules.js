/* 蚂蚁战争确定性规则核心：无 DOM / Canvas / tt 依赖。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./config.js'), require('./map.js'));
  else root.AntRules = factory(root.AntConfig, root.AntMap);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C, M) {
  'use strict';

  const UNIT_TYPES = Object.keys(C.units);
  const TEAM_OF = C.players.map(p => p.team);
  const WORLD = C.world;

  function rosterFor(playerId) {
    const faction = C.factions[playerId];
    return faction ? faction.roster : [];
  }

  function rosterEntry(playerId, type) {
    return rosterFor(playerId).find(r => r.type === type) || null;
  }

  function levelDef(tier, small) {
    return C.match.levels[Math.max(0, Math.min(2, (tier || 1) - 1))];
  }

  function frontierNests(state) {
    const list = [];
    for (const pad of state.map.buildPads) if (pad.frontierNest) list.push(pad.frontierNest);
    return list;
  }

  function sourceOf(state, sourceId) {
    if (!sourceId || sourceId.indexOf('nest:') === 0) return state.nests[Number((sourceId || 'nest:0').split(':')[1])] || null;
    if (sourceId.indexOf('building:') === 0) return state.buildings.find(b => b.id === sourceId) || null;
    if (sourceId.indexOf('small:') === 0) return state.buildings.find(b => b.padId === Number(sourceId.split(':')[1])) || null;
    if (sourceId.indexOf('hive:') === 0) return (state.map.hives || []).find(h => h.id === sourceId) || null;
    if (sourceId.indexOf('frontier:') === 0) {
      const pad = state.map.buildPads.find(p => p.frontierNest && p.frontierNest.id === sourceId);
      return pad ? pad.frontierNest : null;
    }
    return null;
  }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function dist2(a, b) { const dx = a.x - b.x, dy = a.y - b.y; return dx * dx + dy * dy; }
  function distance(a, b) { return Math.sqrt(dist2(a, b)); }
  function smoothFacing(u, angle, dt, speed) {
    if (!Number.isFinite(angle)) return;
    if (!Number.isFinite(u.facing)) { u.facing = angle; return; }
    let delta = angle - u.facing;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    u.facing += delta * (1 - Math.exp(-(speed || 11) * Math.min(0.1, dt)));
  }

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
      version: 1, seed: options.seed || 20261205, rand, time: 0, status: 'playing', ended: false,
      winnerTeam: -1, endReason: '', frenzy: false, map,
      nextUnitId: 1, nextProjectileId: 1, nextEffectId: 1, nextGateId: 1,
      players: [], nests: [], buildings: [], units: [], projectiles: [], effects: [],
      stats: { kills: {}, nestsDestroyed: {}, buildingsDestroyed: {}, gatesOpened: {}, resourcesCaptured: {}, hivesCaptured: {}, damage: {}, trained: {} },
      events: [], frame: 0, commandSeq: 0,
      // 核心测试默认关闭玩家自动托管；H5/抖音正式对局显式开启。
      autoTrain: options.autoTrain === true
    };

    C.players.forEach((p, i) => {
      state.players.push({
        id: i, name: p.name, short: p.short, team: TEAM_OF[i], ai: !!p.ai,
        color: p.color, badge: p.badge, alive: true,
        honey: C.match.startHoney, pop: 0, popCap: C.match.initialPopCap,
        thinkTimer: rand() * 0.5, decisionTimer: rand() * 2,
        lastSignal: '', signalTime: -99
      });
      state.nests.push({
        id: 'nest:' + i, kind: 'nest', playerId: i, x: p.x, y: p.y,
        radius: 58, hp: C.match.levels[0].nestHp, maxHp: C.match.levels[0].nestHp,
        tier: 1, upgradeRemaining: 0, upgradingTo: 0, queue: [],
        alive: true, cooldown: 0, hitFlash: 0
      });
      state.stats.kills[i] = 0;
      state.stats.nestsDestroyed[i] = 0;
      state.stats.resourcesCaptured[i] = 0;
      state.stats.hivesCaptured[i] = 0;
      state.stats.gatesOpened[i] = 0;
      state.stats.damage[i] = 0;
      state.stats.trained[i] = 0;
      const initialType = rosterFor(i)[0].type;
      for (let n = 0; n < C.match.startingPop; n++) spawnUnit(state, i, initialType, true);
    });

    map.gates.forEach(gate => { gate.open = false; gate.openedBy = null; });
    map.invalidatePaths();
    map.resources.forEach(node => { node.capture = null; });
    map.hives.forEach(node => { node.capture = null; });
    map.buildPads.forEach(pad => {
      pad.buildingId = null;
      if (pad.frontierNest) pad.frontierNest.capture = null;
    });
    return state;
  }

  function playerOf(state, id) { return state.players[id]; }
  function nestOf(state, playerId) { return state.nests[playerId]; }
  function unitOf(state, id) { return state.units.find(u => u.id === id && u.alive); }

  function spawnUnit(state, playerId, type, initial, popAlreadyReserved, source, forcePrototype) {
    const p = state.players[playerId];
    const def = C.units[type];
    // forcePrototype 仅供战斗测试生成其他势力的原型单位；玩家训练走 train() 的 roster 校验。
    if (!p || !p.alive || !def || (!forcePrototype && !rosterEntry(playerId, type))) return null;
    const nest = source || state.nests[playerId];
    const angle = state.rand() * Math.PI * 2;
    const ring = initial ? 78 + state.rand() * 68 : (nest.kind === 'nest' ? 70 : 40) + state.rand() * 26;
    let spawnX = clamp(nest.x + Math.cos(angle) * ring, 30, WORLD.width - 30);
    let spawnY = clamp(nest.y + Math.sin(angle) * ring, 30, WORLD.height - 30);
    const spawnCell = state.map.cellAt(spawnX, spawnY);
    if (!state.map.passable(spawnCell.x, spawnCell.y) || state.map.wallBlockedAt(spawnX, spawnY)) {
      // 前线小巢可能贴近城墙：沿出生环寻找同一侧的合法出口，不把蚂蚁直接生在墙里。
      for (let attempt = 1; attempt < 32; attempt++) {
        const a = angle + attempt * Math.PI * 2 / 32;
        const x = clamp(nest.x + Math.cos(a) * ring, 30, WORLD.width - 30);
        const y = clamp(nest.y + Math.sin(a) * ring, 30, WORLD.height - 30);
        const c = state.map.cellAt(x, y);
        if (state.map.passable(c.x, c.y) && !state.map.wallBlockedAt(x, y)) { spawnX = x; spawnY = y; break; }
      }
      if (state.map.wallBlockedAt(spawnX, spawnY)) {
        const safe = state.map.nearestReachableSafe(spawnX, spawnY);
        if (safe) { spawnX = safe.x; spawnY = safe.y; }
      }
    }
    const u = {
      id: 'unit:' + (state.nextUnitId++), kind: 'unit', playerId, type,
      x: spawnX, y: spawnY,
      hp: def.hp, maxHp: def.hp, radius: def.radius, speed: def.speed,
      cooldown: 0, attackAnim: 0, repath: state.rand() * 0.5, path: [], pathIndex: 0,
      order: { type: 'idle', x: nest.x, y: nest.y, targetId: null },
      targetId: null, facing: playerId < 3 ? -Math.PI / 2 : Math.PI / 2,
      walk: state.rand() * 10, hitFlash: 0, alive: true, deathTime: 0,
      healCooldown: 0, stuckTime: 0, lastX: 0, lastY: 0,
      combatOrder: null, combatAnchor: null, chaseTime: 0
    };
    u.lastX = u.x; u.lastY = u.y;
    u.autoOrder = !initial && !state.players[playerId].ai && state.autoTrain === true;
    u.homeSourceId = source ? source.id : null;
    state.units.push(u);
    if (!popAlreadyReserved) p.pop += def.pop;
    state.stats.trained[playerId]++;
    if (!initial) emit(state, 'train', { playerId, type, sourceId: source && source.id, x: u.x, y: u.y });
    return u;
  }

  function emit(state, type, data) {
    // data.type 可能是兵种/投射物类型，不能覆盖事件自身的事件名。
    state.events.push(Object.assign({ time: state.time }, data || {}, { type }));
    if (state.events.length > 240) state.events.splice(0, state.events.length - 240);
  }

  function finishIfNeeded(state) {
    if (state.status !== 'playing') return;
    for (let team = 0; team < 2; team++) {
      const players = state.players.filter(p => p.team === team);
      if (players.every(p => !p.alive)) {
        state.status = 'won';
        state.ended = true;
        state.winnerTeam = 1 - team;
        state.endReason = 'team-nests-destroyed';
        emit(state, 'match-end', { winnerTeam: state.winnerTeam, loserTeam: team });
        break;
      }
    }
    if (state.status === 'playing' && state.time >= C.match.maxSeconds) {
      const scoreTeam = team => {
        const players = state.players.filter(p => p.team === team);
        const nests = state.nests.filter(n => n.alive && players.some(p => p.id === n.playerId)).length;
        const honey = state.map.resources.filter(n => n.owner >= 0 && state.players[n.owner].team === team).length;
        const army = state.units.filter(u => u.alive && state.players[u.playerId].team === team)
          .reduce((sum, u) => sum + (C.units[u.type].role === 'heavy' ? 3 : C.units[u.type].role === 'ranged' ? 2 : 1), 0);
        return nests * 100 + honey * 8 + army;
      };
      const s0 = scoreTeam(0), s1 = scoreTeam(1);
      state.status = 'won';
      state.ended = true;
      state.winnerTeam = s0 === s1 ? -1 : s0 > s1 ? 0 : 1;
      state.endReason = 'time-decision';
      emit(state, 'match-end', { winnerTeam: state.winnerTeam, reason: 'time-decision', scores: [s0, s1] });
    }
  }

  function refundQueuePopulation(state, source) {
    if (!source || !Array.isArray(source.queue)) return;
    const p = state.players[source.playerId];
    if (p) {
      const reserved = source.queue.reduce((sum, q) => sum + (C.units[q.type] ? C.units[q.type].pop : 0), 0);
      p.pop = Math.max(0, p.pop - reserved);
    }
    source.queue.length = 0;
  }

  function damageTarget(state, target, amount, sourcePlayerId, options) {
    options = options || {};
    if (!target || !target.alive || amount <= 0) return 0;
    // 中央虫巢与前线小巢都是不可摧毁的争夺点，通过占领易主。
    if (target.kind === 'hive' || target.kind === 'frontier') return 0;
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
        refundQueuePopulation(state, target);
        if (sourcePlayerId != null) state.stats.nestsDestroyed[sourcePlayerId] = (state.stats.nestsDestroyed[sourcePlayerId] || 0) + 1;
        state.map.resources.forEach(node => {
          if (node.owner === target.playerId) { node.owner = -1; node.capture = null; }
        });
        state.buildings.forEach(b => {
          if (b.alive && b.playerId === target.playerId) damageTarget(state, b, b.maxHp * 10, sourcePlayerId, { silent: true });
        });
        state.units.forEach(u => { if (u.alive && u.playerId === target.playerId) { u.order = { type: 'idle', x: u.x, y: u.y, targetId: null }; } });
        emit(state, 'nest-destroyed', { x: target.x, y: target.y, playerId: target.playerId, sourcePlayerId });
        finishIfNeeded(state);
      } else if (target.kind === 'building') {
        const b = target;
        refundQueuePopulation(state, b);
        b.pad.buildingId = null;
        if (sourcePlayerId != null) state.stats.buildingsDestroyed[sourcePlayerId] = (state.stats.buildingsDestroyed[sourcePlayerId] || 0) + 1;
        emit(state, 'building-destroyed', { x: b.x, y: b.y, playerId: b.playerId, sourcePlayerId });
      }
    }
    return actual;
  }

  function targetRef(target) {
    if (!target) return null;
    if (target.entity === 'resource' || target.kind === 'resource') return 'resource:' + target.id;
    if (target.entity === 'pad' || target.kind === 'pad') return 'pad:' + target.id;
    if (target.entity === 'gate' || target.kind === 'gate') return 'gate:' + target.id;
    if (target.entity === 'hive' || target.kind === 'hive') return String(target.id).indexOf('hive:') === 0 ? target.id : 'hive:' + target.id;
    if (target.entity === 'frontier' || target.kind === 'frontier') return target.id;
    return String(target.id);
  }

  function getTarget(state, id) {
    if (id == null || id === '') return null;
    id = String(id);
    if (id.indexOf('unit:') === 0) {
      const u = state.units.find(x => x.id === id);
      return u && u.alive ? u : null;
    }
    if (id.indexOf('nest:') === 0) {
      const n = state.nests[Number(id.split(':')[1])];
      return n && n.alive ? n : null;
    }
    if (id.indexOf('building:') === 0) return state.buildings.find(b => b.id === id && b.alive) || null;
    if (id.indexOf('small:') === 0) {
      const b = state.buildings.find(x => x.padId === Number(id.split(':')[1]) && x.alive);
      return b || null;
    }
    if (id.indexOf('resource:') === 0) return state.map.resources[Number(id.split(':')[1])] || null;
    if (id.indexOf('pad:') === 0) return state.map.buildPads[Number(id.split(':')[1])] || null;
    if (id.indexOf('gate:') === 0) return state.map.gates.find(g => g.id === id.slice(5)) || null;
    if (id.indexOf('dig:') === 0) return state.map.gates.find(g => g.id === id) || null;
    if (id.indexOf('hive:') === 0) {
      const hiveId = id.slice(5);
      return (state.map.hives || []).find(h => h.id === id || h.id === hiveId) || null;
    }
    if (id.indexOf('frontier:') === 0) return sourceOf(state, id);
    return null;
  }

  function canControl(state, playerId) {
    const p = state.players[playerId];
    return state.status === 'playing' && p && p.alive;
  }

  function train(state, playerId, type, sourceId) {
    if (!canControl(state, playerId)) return { ok: false, reason: '已淘汰或对局结束' };
    const p = state.players[playerId], def = C.units[type], entry = rosterEntry(playerId, type);
    const source = sourceOf(state, sourceId || 'nest:' + playerId);
    if (!def || !entry) return { ok: false, reason: '本势力不能训练这种蚂蚁' };
    if (!source || !source.alive || source.playerId !== playerId) return { ok: false, reason: '请选择自己的蚁巢' };
    if (source.kind === 'building' && !source.complete) return { ok: false, reason: '小蚁巢还在建造' };
    if (source.upgradeRemaining > 0) return { ok: false, reason: '蚁巢升级完成后才能调兵' };
    if (entry.tier > source.tier) return { ok: false, reason: source.kind === 'hive' ? '虫巢只能生产初、中阶蚁' : `需要 ${entry.tier} 级蚁巢` };
    const totalQueued = state.nests.filter(n => n.playerId === playerId).reduce((s, n) => s + n.queue.length, 0) +
      state.buildings.filter(b => b.alive && b.playerId === playerId).reduce((s, b) => s + b.queue.length, 0) +
      (state.map.hives || []).filter(h => h.owner === playerId).reduce((s, h) => s + h.queue.length, 0) +
      frontierNests(state).filter(h => h.owner === playerId).reduce((s, h) => s + h.queue.length, 0);
    const queueLimit = source.kind === 'hive' || source.kind === 'frontier' ? C.match.hiveMaxQueue : C.match.maxQueuePerSource;
    if (source.queue.length >= queueLimit || totalQueued >= C.match.maxQueuePerPlayer) return { ok: false, reason: '队列已满' };
    if (p.pop + def.pop > p.popCap) return { ok: false, reason: '人口已达上限' };
    if (p.honey + 1e-6 < def.cost) return { ok: false, reason: '蜜露不足' };
    p.honey -= def.cost;
    p.pop += def.pop;
    const q = { type, remaining: def.train, total: def.train, sourceId: source.id };
    source.queue.push(q);
    emit(state, 'queue', { playerId, type, sourceId: source.id });
    return { ok: true, sourceId: source.id };
  }

  function buildAt(state, playerId, padId) {
    if (!canControl(state, playerId)) return { ok: false, reason: '已淘汰或对局结束' };
    const p = state.players[playerId], pad = state.map.buildPads[padId];
    if (!pad) return { ok: false, reason: '没有这个建塔基座' };
    if (pad.frontierNest) return { ok: false, reason: '前线小巢需派兵占领，不能重复建造' };
    if (pad.buildingId) {
      const existing = state.buildings.find(b => b.id === pad.buildingId && b.alive);
      if (existing) return { ok: false, reason: '基座上已有小蚁巢' };
      pad.buildingId = null;
    }
    if (pad.home >= 0 && pad.home !== playerId) return { ok: false, reason: '这是其他势力的基座' };
    if (pad.home < 0) {
      const ownNearby = state.units.some(u => u.alive && u.playerId === playerId && Math.hypot(u.x - pad.x, u.y - pad.y) < 145);
      if (!ownNearby) return { ok: false, reason: '先派兵到基座，再建造小蚁巢' };
    }
    if (p.honey + 1e-6 < C.match.smallNestCost) return { ok: false, reason: '蜜露不足' };
    p.honey -= C.match.smallNestCost;
    const hp = C.match.levels[0].smallHp;
    const b = {
      id: 'building:' + padId + ':' + state.nextUnitId++, kind: 'building', padId, pad,
      buildingType: 'smallNest', playerId, x: pad.x, y: pad.y, radius: 38,
      hp, maxHp: hp, tier: 1, alive: true, complete: false,
      remaining: C.match.smallNestBuildTime, upgradeRemaining: 0, upgradingTo: 0,
      queue: [], cooldown: 0, hitFlash: 0
    };
    state.buildings.push(b);
    pad.buildingId = b.id;
    emit(state, 'build-start', { playerId, padId, buildingType: 'smallNest' });
    return { ok: true, id: b.id };
  }

  function upgradeNest(state, playerId, sourceId) {
    if (!canControl(state, playerId)) return { ok: false, reason: '已淘汰或对局结束' };
    const p = state.players[playerId];
    const n = sourceOf(state, sourceId || 'nest:' + playerId);
    if (!n || !n.alive || n.playerId !== playerId) return { ok: false, reason: '没有可升级的蚁巢' };
    if (n.kind === 'building' && !n.complete) return { ok: false, reason: '小蚁巢还没建好' };
    if (n.tier >= 3) return { ok: false, reason: '蚁巢已满级' };
    if (n.upgradeRemaining > 0) return { ok: false, reason: '升级正在进行' };
    const next = levelDef(n.tier + 1, n.kind !== 'nest');
    if (p.honey < next.upgradeCost) return { ok: false, reason: '蜜露不足' };
    p.honey -= next.upgradeCost;
    n.upgradingTo = n.tier + 1;
    n.upgradeRemaining = next.upgradeTime;
    emit(state, 'nest-upgrade-start', { playerId, sourceId: n.id, tier: n.tier + 1 });
    return { ok: true };
  }

  function unlockGate(state, playerId, gateId) {
    if (!canControl(state, playerId)) return { ok: false, reason: '已淘汰或对局结束' };
    const gate = state.map.gates.find(g => g.id === gateId);
    if (!gate) return { ok: false, reason: '没有这个出口' };
    if (gate.open) return { ok: false, reason: '出口已经开放' };
    const p = state.players[playerId];
    if (p.honey + 1e-6 < gate.cost) return { ok: false, reason: '蜜露不足' };
    p.honey -= gate.cost;
    gate.open = true;
    gate.openedBy = playerId;
    state.map.invalidatePaths(gate);
    // 所有正在该门外等待的单位立即放弃旧接驳路径，重新计算穿门路线。
    for (const u of state.units) {
      if (u.stageGateId === gate.id || (u.order && u.order.targetId === 'gate:' + gate.id)) {
        u.stageGateId = null; u.stageGoalX = null; u.stageGoalY = null;
        u.path = null; u.pathIndex = 0; u.pathCentered = false; u.pathDone = false;
        u.pathOrderKey = null; u.repath = 0;
      }
    }
    state.stats.gatesOpened[playerId] = (state.stats.gatesOpened[playerId] || 0) + 1;
    emit(state, 'gate-opened', { playerId, gateId, x: gate.x, y: gate.y, cost: gate.cost });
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
      if (target.entity === 'resource') {
        return { ok: false, reason: '蜜露点需要派兵占领，不能直接攻击', accepted: 0 };
      } else if (target.entity === 'gate' || target.entity === 'pad' || target.entity === 'hive' || target.entity === 'frontier') {
        return { ok: false, reason: target.entity === 'hive' ? '派兵进入虫巢范围即可占领' : '移动蚁群到此处即可', accepted: 0 };
      } else {
        const targetPlayer = target.playerId != null ? state.players[target.playerId] : null;
        if (!targetPlayer || targetPlayer.team === state.players[playerId].team || !target.alive) {
          return { ok: false, reason: '只能攻击敌方目标', accepted: 0 };
        }
      }
    }
    if (target) { tx = target.x; ty = target.y; }

    const cols = Math.ceil(Math.sqrt(units.length));
    const spacing = 27;
    units.forEach((u, i) => {
      const ox = (i % cols - (cols - 1) / 2) * spacing;
      const oy = (Math.floor(i / cols) - (Math.ceil(units.length / cols) - 1) / 2) * spacing;
      const gx = clamp(tx + ox, 25, WORLD.width - 25), gy = clamp(ty + oy, 25, WORLD.height - 25);
      u.order = { type: order.type, x: gx, y: gy, targetId: targetRef(target) };
      u.targetId = targetRef(target);
      u.combatOrder = null; u.combatAnchor = null; u.chaseTime = 0;
      u.autoOrder = false; u.homeSourceId = null;
      u.disengageAt = 0; u.ignoreTargetId = null;
      // 大量单位同时下令时不能同步执行上百次 A*；在后续帧错峰计算。
      u.path = null;
      u.pathIndex = 0; u.pathCentered = false; u.pathDone = false; u.pathOrderKey = null;
      u.repath = (i % 12) * 0.035;
      u.stuckTime = 0;
    });
    state.commandSeq++;
    emit(state, 'command', { playerId, type: order.type, x: tx, y: ty, targetId: targetRef(target), count: units.length });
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

  function chooseNearbyEnemyUnit(state, u, spatial, radius) {
    let best = null, bd = radius * radius;
    for (const e of neighbors(spatial, u.x, u.y, radius)) {
      if (!e.alive || e.kind !== 'unit' || e.playerId === u.playerId) continue;
      if (state.players[e.playerId].team === state.players[u.playerId].team) continue;
      const d = dist2(u, e);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  function chooseTarget(state, u, spatial) {
    const def = C.units[u.type];
    const old = getTarget(state, u.targetId);
    if (old && old.alive && old.playerId != null && state.players[old.playerId].team !== state.players[u.playerId].team &&
      !(old.id === u.ignoreTargetId && state.time < u.disengageAt) && distance(u, old) <= (def.aggro || 180) * 1.7) return old;
    const candidates = neighbors(spatial, u.x, u.y, def.aggro || 170);
    let best = null, bestD = (def.aggro || 170) ** 2;
    for (const e of candidates) {
      if (!e.alive || e.playerId === u.playerId || state.players[e.playerId].team === state.players[u.playerId].team) continue;
      if (e.kind === 'unit' && e.id === u.ignoreTargetId && state.time < u.disengageAt) continue;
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
    state.buildings.forEach(b => {
      if (!b.alive || state.players[b.playerId].team === state.players[u.playerId].team) return;
      const d = dist2(u, b); if (d < sd) { sd = d; structure = b; }
    });
    // 虫巢是不可摧毁的争夺点，不作为自动攻击建筑；清完守军后由占领逻辑接管。
    return structure;
  }

  function chooseAutoCapture(state, u) {
    const player = state.players[u.playerId];
    if (!player || player.ai) return null;
    let best = null, bestScore = Infinity;
    const consider = node => {
      if (!node) return;
      const contestedByFoe = node.capture && state.players[node.capture.playerId] &&
        state.players[node.capture.playerId].team !== player.team;
      if (node.owner === u.playerId && !contestedByFoe) return;
      const allyOwned = node.owner >= 0 && node.owner !== u.playerId && state.players[node.owner] && state.players[node.owner].team === player.team;
      if (allyOwned && !contestedByFoe) return;
      const hostileOwned = node.owner >= 0 && state.players[node.owner] && state.players[node.owner].team !== player.team;
      const d = distance(u, node);
      const home = u.homeSourceId ? sourceOf(state, u.homeSourceId) : null;
      const homeD = home ? distance(home, node) : d;
      const isHive = node.kind === 'hive' || node.kind === 'frontier';
      const underAttackAtHome = node.owner === u.playerId && contestedByFoe;
      let score = d * 0.45 + homeD * 0.55 + (hostileOwned ? 45 : 0) + (contestedByFoe ? -140 : 0);
      if (underAttackAtHome) score -= 500;
      if (isHive) score += node.kind === 'hive' ? 110 : 35;
      if (score < bestScore) { bestScore = score; best = node; }
    };
    for (const node of state.map.resources) consider(node);
    for (const node of state.map.hives || []) consider(node);
    for (const node of frontierNests(state)) consider(node);
    return best;
  }

  function updateAutoOrders(state, u) {
    if (!u.autoOrder || u.combatOrder) return;
    const goal = getTarget(state, u.order.targetId);
    const goalFoeCapture = goal && goal.capture && state.players[goal.capture.playerId] &&
      state.players[goal.capture.playerId].team !== state.players[u.playerId].team;
    const validGoal = goal && Number.isFinite(goal.x) && goal.kind !== 'unit' &&
      (goal.owner !== u.playerId || goalFoeCapture);
    if (validGoal && u.order.type === 'capture') return;
    if (u.nextAutoScan && state.time < u.nextAutoScan) return;
    u.nextAutoScan = state.time + 1.8 + (Number(u.id.split(':')[1]) || 0) % 7 * 0.15;
    const node = chooseAutoCapture(state, u);
    if (!node) return;
    u.order = { type: 'capture', x: node.x, y: node.y, targetId: targetRef(node), auto: true };
    u.targetId = targetRef(node);
    u.combatOrder = null; u.combatAnchor = null;
    u.path = null; u.pathIndex = 0; u.pathCentered = false; u.pathDone = false; u.pathOrderKey = null;
    u.repath = (Number(u.id.split(':')[1]) || 0) % 10 * 0.04;
  }

  function autoProductionSources(state) {
    const sources = state.nests.filter(n => n.alive);
    for (const b of state.buildings) if (b.alive && b.complete) sources.push(b);
    for (const h of state.map.hives || []) if (h.owner >= 0) sources.push(h);
    for (const h of frontierNests(state)) if (h.owner >= 0) sources.push(h);
    return sources;
  }

  function updateAutoProduction(state, dt) {
    if (!state.autoTrain) return;
    for (const p of state.players) {
      if (!p.alive || p.ai) continue;
      p.autoTrainTimer = Math.max(0, (p.autoTrainTimer || 0) - dt);
      if (p.autoTrainTimer > 0) continue;
      p.autoTrainTimer = C.match.autoTrainInterval;
      const sources = autoProductionSources(state).filter(n => n.playerId === p.id && n.upgradeRemaining <= 0 && n.queue.length < 2);
      if (!sources.length) continue;
      sources.sort((a, b) => (a.autoTrainCursor || 0) - (b.autoTrainCursor || 0));
      let queued = false;
      for (const source of sources) {
        const roster = rosterFor(p.id).filter(e => e.tier <= source.tier);
        if (!roster.length) continue;
        roster.sort((a, b) => a.tier - b.tier);
        const reserve = state.nests.some(n => n.playerId === p.id && n.tier >= 2) ? 220 : 150;
        const spendable = Math.max(0, p.honey - reserve);
        const affordable = roster.filter(e => spendable + 1e-6 >= C.units[e.type].cost && p.pop + C.units[e.type].pop <= p.popCap);
        if (!affordable.length) continue;
        // 高级巢仍以初级兵保持持续补给；存款充裕时才招募已解锁的高阶兵。
        const entry = p.honey > reserve + 140 ? affordable[affordable.length - 1] : affordable[0];
        const result = train(state, p.id, entry.type, source.id);
        if (result.ok) {
          source.autoTrainCursor = state.time + 1 + (source.queue.length || 0) * 0.15;
          queued = true;
          break;
        }
      }
      if (queued) p.autoTrainTimer = Math.min(C.match.autoTrainInterval, 0.35);
    }
  }

  function findPathWithGateFallback(state, u, tx, ty) {
    const direct = state.map.findPath(u.x, u.y, tx, ty);
    if (direct.length) { u.stageGateId = null; u.pathGoalX = tx; u.pathGoalY = ty; return direct; }
    // 全门关闭时，跨区目标的 A* 为空。先找从当前区域可达、且最接近目标的关门，
    // 让部队移动到门前而不是在原地反复寻路；门开后会自动恢复原目标路径。
    let best = null;
    for (const gate of state.map.gates || []) {
      if (gate.open) continue;
      const wall = state.map.barriers.find(b => b.id === gate.wall);
      const geom = wall ? state.map.wallGeometry(wall) : { ux: Math.cos(gate.angle || 0), uy: Math.sin(gate.angle || 0), nx: -Math.sin(gate.angle || 0), ny: Math.cos(gate.angle || 0) };
      const num = Number(String(u.id).split(':').pop()) || 0;
      const lane = num % 5 - 2;
      const across = 62 + (num % 3) * 24;
      const side = (num % 2) ? 1 : -1;
      const along = lane * Math.min(27, (gate.halfWidth || 58) * 0.42);
      let path = [], goal = null;
      const offsets = u.stageGateId === gate.id && Number.isFinite(u.stageGoalX)
        ? [{ x: u.stageGoalX, y: u.stageGoalY }]
        : [
            { across, side }, { across: across + 34, side },
            { across, side: -side }, { across: across + 34, side: -side }
          ];
      // 沿墙方向分出等待队列；同一单位保留原等待点，避免左右反复换线。
      for (const slot of offsets) {
        const x = slot.x != null ? slot.x : gate.x + geom.nx * slot.across * slot.side + geom.ux * along;
        const y = slot.y != null ? slot.y : gate.y + geom.ny * slot.across * slot.side + geom.uy * along;
        const candidate = state.map.findPath(u.x, u.y, x, y);
        if (candidate.length) { path = candidate; goal = { x, y }; break; }
      }
      if (!path.length) continue;
      const score = Math.hypot(u.x - gate.x, u.y - gate.y) * 0.35 + Math.hypot(gate.x - tx, gate.y - ty) * 0.65;
      if (!best || score < best.score) best = { gate, path, goal, score };
    }
    if (!best) return [];
    if (u.stageGateId !== best.gate.id && (!state.gateHintAt || state.time - state.gateHintAt > 10)) {
      state.gateHintAt = state.time;
      emit(state, 'gate-required', { playerId: u.playerId, gateId: best.gate.id, x: best.gate.x, y: best.gate.y });
    }
    u.stageGateId = best.gate.id;
    u.stageGoalX = best.goal.x; u.stageGoalY = best.goal.y;
    u.pathGoalX = tx; u.pathGoalY = ty;
    return best.path;
  }

  function moveAlongPath(state, u, dt) {
    if (!u.path || u.pathIndex >= u.path.length) return false;
    let p = u.path[u.pathIndex];
    let snapping = false;
    // 不再在每次新路径开始时强行回到当前格中心：拥挤分离会让单位持续偏离中心，
    // 强制吸附正是门前来回抽动的来源。只有严重偏离可行走区域时才重新对齐。
    if (!u.pathCentered && state.map.wallBlockedAt(u.x, u.y)) {
      const cell = state.map.cellAt(u.x, u.y);
      const walkableCell = state.map.passable(cell.x, cell.y) ? cell : state.map.nearestPassable(cell);
      if (!walkableCell) { u.path = null; u.pathIndex = 0; u.pathCentered = false; u.repath = 0; return false; }
      const center = state.map.worldAt(walkableCell.x, walkableCell.y);
      if (Math.hypot(center.x - u.x, center.y - u.y) > 5) { p = center; snapping = true; }
      else u.pathCentered = true;
    } else if (!u.pathCentered) {
      u.pathCentered = true;
    }
    if (p && u.pathCentered && !state.map.lineWalkable(u.x, u.y, p.x, p.y)) {
      u.path = null; u.pathIndex = 0; u.pathCentered = false; u.repath = 0; u.stuckTime = 0;
      return false;
    }
    let dx = p.x - u.x, dy = p.y - u.y, d = Math.hypot(dx, dy);
    const step = u.speed * dt;
    if (d <= Math.max(10, step + 4)) {
      if (snapping) {
        u.x = p.x; u.y = p.y; u.pathCentered = true;
        return false;
      }
      u.pathIndex++;
      if (u.pathIndex >= u.path.length) return true;
      p = u.path[u.pathIndex]; dx = p.x - u.x; dy = p.y - u.y; d = Math.hypot(dx, dy);
      if (!state.map.lineWalkable(u.x, u.y, p.x, p.y)) {
        u.path = null; u.pathIndex = 0; u.pathCentered = false; u.repath = 0;
        return false;
      }
    }
    if (d > 0.001) {
      const travel = Math.min(step, d);
      const nx = u.x + dx / d * travel, ny = u.y + dy / d * travel;
      const cell = state.map.cellAt(nx, ny);
      if (state.map.passable(cell.x, cell.y) && state.map.lineWalkable(u.x, u.y, nx, ny)) {
        u.x = nx; u.y = ny;
      } else {
        u.path = null; u.pathIndex = 0; u.pathCentered = false; u.repath = 0; u.stuckTime = 0;
        return false;
      }
      smoothFacing(u, Math.atan2(dy, dx), dt, 10);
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
      const min = u.radius + o.radius + .5;
      const d2 = dx * dx + dy * dy;
      if (d2 > 0.01 && d2 < (min - 1.5) * (min - 1.5)) {
        const d = Math.sqrt(d2);
        const strength = Math.min(1, (min - d) / Math.max(1, min));
        px += dx / d * strength;
        py += dy / d * strength;
        count++;
      }
    }
    if (count) {
      const magnitude = Math.hypot(px, py);
      const waitingAtGate = u.stageGateId && u.pathDone;
      const speed = (waitingAtGate ? 9 : 22) * Math.min(1.8, Math.max(.55, magnitude));
      const blend = 1 - Math.exp(-8 * dt);
      u.separateX = (u.separateX || 0) + (px * speed - (u.separateX || 0)) * blend;
      u.separateY = (u.separateY || 0) + (py * speed - (u.separateY || 0)) * blend;
      const step = Math.min(1.2, Math.hypot(u.separateX, u.separateY) * dt);
      const len = Math.hypot(u.separateX, u.separateY) || 1;
      const nx = clamp(u.x + u.separateX / len * step, 20, WORLD.width - 20);
      const ny = clamp(u.y + u.separateY / len * step, 20, WORLD.height - 20);
      // 与 A* 使用同一网格，避免每只蚂蚁重复做多边形/墙体几何计算。
      const cx = state.map.cellAt(nx, u.y);
      const cy = state.map.cellAt(u.x, ny);
      if (state.map.passable(cx.x, cx.y) && !state.map.wallBlockedAt(nx, u.y)) u.x = nx;
      else u.separateX = 0;
      if (state.map.passable(cy.x, cy.y) && !state.map.wallBlockedAt(u.x, ny)) u.y = ny;
      else u.separateY = 0;
    } else {
      u.separateX = (u.separateX || 0) * Math.max(0, 1 - 10 * dt);
      u.separateY = (u.separateY || 0) * Math.max(0, 1 - 10 * dt);
    }
    const current = state.map.cellAt(u.x, u.y);
    if (!state.map.passable(current.x, current.y) || state.map.wallBlockedAt(u.x, u.y)) {
      const safe = state.map.nearestReachableSafe(u.x, u.y);
      if (safe) {
        u.x = safe.x; u.y = safe.y; u.pathCentered = false; u.pathIndex = 0; u.stuckTime = 0;
      } else if (Number.isFinite(u.safeX) && !state.map.wallBlockedAt(u.safeX, u.safeY)) {
        u.x = u.safeX; u.y = u.safeY; u.path = null; u.pathIndex = 0; u.pathCentered = false;
      }
    } else {
      u.safeX = u.x; u.safeY = u.y;
    }
  }

  function detonateBomber(state, u) {
    if (!u.alive) return;
    const def = C.units[u.type];
    const x = u.fuseTarget ? u.fuseTarget.x : u.x;
    const y = u.fuseTarget ? u.fuseTarget.y : u.y;
    // 只结算一次范围伤害；旧实现先打主目标再把主目标纳入溅射，中心实际承受双倍伤害。
    areaDamage(state, u, x, y, def.splash, def.damage, u.playerId);
    emit(state, 'explosion', { x, y, radius: def.splash || 62, playerId: u.playerId });
    u.fuse = 0; u.fuseTarget = null;
    u.hp = 0; u.alive = false;
    state.players[u.playerId].pop = Math.max(0, state.players[u.playerId].pop - def.pop);
    emit(state, 'unit-death', { x: u.x, y: u.y, playerId: u.playerId, suicide: true });
  }

  function attackOrHeal(state, u, target, dt) {
    const def = C.units[u.type];
    if (!target || !target.alive || target.playerId == null) return false;
    const sameTeam = state.players[target.playerId].team === state.players[u.playerId].team;
    if (def.heal ? !sameTeam : sameTeam) return false;
    u.cooldown = Math.max(0, u.cooldown - dt);
    u.attackAnim = Math.max(0, (u.attackAnim || 0) - dt);
    const reach = def.range + (target.radius || 20);
    const d = distance(u, target);
    smoothFacing(u, Math.atan2(target.y - u.y, target.x - u.x), dt, 13);
    if (d > reach) return false;
    if (u.cooldown <= 0) {
      u.cooldown = def.interval;
      u.attackAnim = 0.24;
      if (def.heal) {
        if (target.hp < target.maxHp) {
          target.hp = Math.min(target.maxHp, target.hp + def.heal);
          emit(state, 'heal', { x: target.x, y: target.y, sourceX: u.x, sourceY: u.y, amount: def.heal });
        }
      } else if (def.suicide) {
        if (!u.fuse || u.fuse <= 0) {
          u.fuse = def.fuse || 0.85;
          u.fuseTarget = { x: target.x, y: target.y };
          u.path = null; u.pathIndex = 0;
          emit(state, 'bomber-fuse', { x: u.x, y: u.y, radius: def.splash || 62, playerId: u.playerId });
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
    state.buildings.forEach(b => {
      if (!b.alive || !b.complete || state.players[b.playerId].team === state.players[playerId].team) return;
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

  function upgradeAndProduce(state, source, dt) {
    // 主巢/自建巢有 alive；虫巢和前线小巢是不可摧毁目标，没有该字段也必须生产。
    if (source.alive === false) return;
    if (source.upgradeRemaining > 0) {
      source.upgradeRemaining -= dt;
      if (source.upgradeRemaining <= 0) {
        source.upgradeRemaining = 0;
        source.tier = source.upgradingTo || source.tier + 1;
        source.upgradingTo = 0;
        const def = levelDef(source.tier, source.kind !== 'nest');
        source.maxHp = source.kind === 'nest' ? def.nestHp : def.smallHp;
        source.hp = source.maxHp; // 升级完成：提高上限并立即回满生命。
        emit(state, 'nest-upgraded', { playerId: source.playerId, sourceId: source.id, tier: source.tier });
      }
    }
    const q = source.queue[0];
    if (q) {
      q.remaining -= dt;
      if (q.remaining <= 0) {
        source.queue.shift();
        spawnUnit(state, source.playerId, q.type, false, true, source);
      }
    }
  }

  function updateProductionAndIncome(state, dt) {
    const frenzy = state.frenzy ? C.match.frenzyIncomeMultiplier : 1;
    for (const p of state.players) {
      if (!p.alive) continue;
      p.honey += C.match.baseIncomePerSecond * dt * frenzy;
      for (const node of state.map.resources) {
        if (node.owner === p.id) p.honey += C.match.resourceIncomePerSecond * dt * frenzy;
      }
    }
    for (const n of state.nests) if (n.alive) upgradeAndProduce(state, n, dt);
    for (const h of state.map.hives || []) {
      if (h.owner >= 0) {
        h.playerId = h.owner;
        upgradeAndProduce(state, h, dt);
      }
    }
    for (const h of frontierNests(state)) {
      if (h.owner >= 0) {
        h.playerId = h.owner;
        upgradeAndProduce(state, h, dt);
      }
    }
    for (const b of state.buildings) {
      if (!b.alive) continue;
      b.hitFlash = Math.max(0, b.hitFlash - dt);
      if (!b.complete) {
        b.remaining -= dt;
        if (b.remaining <= 0) {
          b.complete = true;
          emit(state, 'build-complete', { padId: b.padId, sourceId: b.id, buildingType: b.buildingType, playerId: b.playerId });
        }
      } else upgradeAndProduce(state, b, dt);
    }
  }

  function updateBuildings(state, dt, spatial) {
    // 小蚁巢是生产建筑，仅保留很弱的自卫酸液，不替代爆兵与前线操作。
    for (const b of state.buildings) {
      if (!b.alive || !b.complete || b.upgradeRemaining > 0) continue;
      b.cooldown = Math.max(0, b.cooldown - dt);
      const range = 145, damage = 12 + b.tier * 4;
      let best = null, bd = range * range;
      for (const u of neighbors(spatial, b.x, b.y, range)) {
        if (!u.alive || state.players[u.playerId].team === state.players[b.playerId].team) continue;
        const d = dist2(b, u); if (d < bd) { bd = d; best = u; }
      }
      if (best && b.cooldown <= 0) {
        b.cooldown = 1.5;
        state.projectiles.push({ id: 'proj:' + (state.nextProjectileId++), x: b.x, y: b.y - 18, targetId: best.id, tx: best.x, ty: best.y, speed: 320, damage, sourcePlayerId: b.playerId, type: 'acid', splash: 0, buildingBonus: 1, alive: true });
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

  function capturePoint(state, node, dt, isHive) {
    const radius = C.match.contestRadius + (isHive ? 18 : 0);
    const near = state.units.filter(u => u.alive && Math.hypot(u.x - node.x, u.y - node.y) <= radius);
    const ownerTeam = node.owner >= 0 ? state.players[node.owner].team : null;
    const required = isHive ? C.match.hiveCaptureSeconds : C.match.captureSeconds;

    // 已有占领进度时，任何敌方队伍都能反向清除；多方混战也会让进度倒退。
    // 进度归零前不会易主，归零后必须等争夺者被清空才能由另一方重新推进。
    const teams = new Map();
    for (const u of near) {
      const team = state.players[u.playerId].team;
      if (!teams.has(team)) teams.set(team, { total: 0, players: {} });
      const entry = teams.get(team);
      entry.total++;
      entry.players[u.playerId] = (entry.players[u.playerId] || 0) + 1;
    }
    let leadingTeam = null, leading = 0;
    for (const [team, entry] of teams) {
      if (entry.total > leading) { leading = entry.total; leadingTeam = team; }
    }
    const ownerCount = ownerTeam == null ? 0 : (teams.get(ownerTeam)?.total || 0);
    let attacker = null;
    for (const [team, entry] of teams) {
      if (team !== ownerTeam && (!attacker || entry.total > attacker.total)) attacker = { team, ...entry };
    }

    if (node.capture) {
      const captureTeam = state.players[node.capture.playerId].team;
      const friendly = teams.get(captureTeam)?.total || 0;
      let opposing = 0;
      for (const [team, entry] of teams) if (team !== captureTeam) opposing += entry.total;
      const net = friendly - opposing;
      node.capture.contested = opposing > 0;
      if (net < 0) {
        // 对方人数占优时清除当前进度；净优势越大，回退越快。
        node.capture.progress = Math.max(0, node.capture.progress - dt * Math.min(2.8, 0.85 - net * 0.09));
        if (node.capture.progress <= 0) node.capture = null;
        return;
      }
      if (!friendly && !opposing) return;
      if (!friendly) return;
      const contributors = teams.get(captureTeam).players;
      const ids = Object.keys(contributors).sort((a, b) => contributors[b] - contributors[a]);
      node.capture.playerId = Number(ids[0]);
      node.capture.progress = Math.min(required, node.capture.progress + dt * Math.min(2.2, 0.75 + friendly * 0.075 + Math.max(0, net) * 0.035));
    } else {
      // 已归属点：攻方必须多于守军才能起条；中立点：唯一领先队伍即可起条。
      if (!attacker || attacker.total <= ownerCount) return;
      if (leadingTeam !== attacker.team && leading <= ownerCount) return;
      const ids = Object.keys(attacker.players).sort((a, b) => attacker.players[b] - attacker.players[a]);
      const claimant = Number(ids[0]);
      node.capture = { playerId: claimant, progress: 0, contested: ownerCount > 0 };
      const net = attacker.total - ownerCount;
      node.capture.progress += dt * Math.min(2.2, 0.75 + attacker.total * 0.075 + net * 0.035);
    }
    if (!node.capture || node.capture.progress < required) return;
    const isFrontier = node.kind === 'frontier';
    const claimant = node.capture.playerId;
    const previous = node.owner;
    node.owner = claimant;
    node.capture = null;
    if (isHive || isFrontier) {
      if (previous >= 0 && previous !== claimant) refundQueuePopulation(state, node);
      node.playerId = claimant;
      if (isFrontier) {
        node.tier = 1; node.upgradeRemaining = 0; node.upgradingTo = 0; node.hitFlash = 0;
        emit(state, 'frontier-captured', { playerId: claimant, hiveId: node.id, previous, x: node.x, y: node.y });
      } else {
        state.stats.hivesCaptured[claimant] = (state.stats.hivesCaptured[claimant] || 0) + 1;
        emit(state, 'hive-captured', { playerId: claimant, hiveId: node.id, previous, x: node.x, y: node.y });
      }
    } else {
      state.stats.resourcesCaptured[claimant]++;
      emit(state, 'resource-captured', { playerId: claimant, nodeId: node.id, previous });
    }
  }

  function updateCapture(state, dt) {
    for (const node of state.map.resources) capturePoint(state, node, dt, false);
    for (const hive of state.map.hives || []) capturePoint(state, hive, dt, true);
    for (const hive of frontierNests(state)) capturePoint(state, hive, dt, true);
  }

  function updateUnits(state, dt, spatial) {
    for (const u of state.units) {
      if (!u.alive) continue;
      const p = state.players[u.playerId];
      if (!p.alive) { u.alive = false; if (u.deathTime == null) u.deathTime = state.time; continue; }
      const def = C.units[u.type];
      u.cooldown = Math.max(0, u.cooldown - dt);
      u.attackAnim = Math.max(0, (u.attackAnim || 0) - dt);
      u.hitFlash = Math.max(0, u.hitFlash - dt);
      u.repath -= dt;
      if (u.fuse > 0) {
        u.fuse = Math.max(0, u.fuse - dt);
        u.cooldown = Math.max(u.cooldown, 0.2);
        smoothFacing(u, u.fuseTarget ? Math.atan2(u.fuseTarget.y - u.y, u.fuseTarget.x - u.x) : u.facing, dt, 8);
        if (u.fuse <= 0) detonateBomber(state, u);
        separate(state, u, spatial, dt);
        continue;
      }
      updateAutoOrders(state, u);
      if (def.heal) {
        const friends = neighbors(spatial, u.x, u.y, def.range + 20).filter(e => e.alive && e.playerId != null && state.players[e.playerId].team === state.players[u.playerId].team && e.hp < e.maxHp);
        friends.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
        if (friends.length) { attackOrHeal(state, u, friends[0], dt); separate(state, u, spatial, dt); continue; }
      }
      let target = def.heal ? null : getTarget(state, u.targetId);
      if (target && (!target.alive || target.playerId == null || state.players[target.playerId].team === state.players[u.playerId].team)) target = null;
      if (target && target.kind === 'unit' && target.id === u.ignoreTargetId && state.time < u.disengageAt) target = null;
      const explicitAtStart = getTarget(state, u.order.targetId);
      const explicitEnemyAtStart = explicitAtStart && explicitAtStart.alive && explicitAtStart.playerId != null && state.players[explicitAtStart.playerId].team !== state.players[u.playerId].team ? explicitAtStart : null;
      if (target && target.kind === 'unit' && !u.combatOrder && (!explicitEnemyAtStart || target !== explicitEnemyAtStart) && u.order.type !== 'attack-unit') {
        u.combatOrder = { ...u.order };
        u.combatAnchor = { x: u.x, y: u.y };
      }
      if (def.heal) {
        u.targetId = null;
      } else {
        const explicit = getTarget(state, u.order.targetId);
        const explicitEnemy = explicit && explicit.alive && explicit.playerId != null && state.players[explicit.playerId].team !== state.players[u.playerId].team ? explicit : null;
        const aggro = def.aggro || 180;
        const leash = aggro * 1.7;
        u.aggroScan = (u.aggroScan == null ? 0 : u.aggroScan) - dt;
        const targetIsExplicitUnit = explicitEnemy && explicitEnemy.kind === 'unit' && target === explicitEnemy;
        // 行军/拆建筑时也周期性扫描近敌；明确点杀单位时不被其他目标频繁换走。
        if (u.aggroScan <= 0 && !targetIsExplicitUnit) {
          u.aggroScan = 0.22 + (Number(u.id.split(':')[1]) || 0) % 5 * 0.035;
          const nearby = chooseNearbyEnemyUnit(state, u, spatial, aggro);
          const ignored = nearby && nearby.id === u.ignoreTargetId && state.time < u.disengageAt && distance(u, nearby) > aggro * .62;
          if (nearby && !ignored && (!target || target.kind !== 'unit' || target === explicitEnemy || distance(u, target) > aggro * 1.15)) {
            if (!u.combatOrder) {
              u.combatOrder = { ...u.order };
              u.combatAnchor = { x: u.x, y: u.y };
            }
            target = nearby; u.targetId = nearby.id; u.path = null; u.repath = 0;
          }
        }
        if (target && target.kind === 'unit' && u.combatAnchor && target !== explicitEnemy) {
          if (distance(u, target) > leash || distance(target, u.combatAnchor) > leash * 1.35) {
            u.disengageAt = state.time + 3.5;
            u.ignoreTargetId = target.id;
            target = null; u.targetId = null; u.combatOrder = null; u.combatAnchor = null;
            u.path = null; u.pathIndex = 0; u.pathCentered = false; u.repath = 0;
          }
        }
        if (!target) {
          if (u.combatOrder) {
            u.order = u.combatOrder;
            u.combatOrder = null; u.combatAnchor = null;
            u.path = null; u.pathIndex = 0; u.pathCentered = false; u.pathDone = false; u.pathOrderKey = null; u.repath = 0;
          }
          if (explicitEnemy) target = explicitEnemy;
          else {
            u.targetId = null;
            target = chooseTarget(state, u, spatial);
          }
          if (target) u.targetId = target.id;
        }
      }
      let staticGoal = null;
      if (u.order.type === 'capture') {
        const captureNode = getTarget(state, u.order.targetId);
        if (captureNode && Number.isFinite(captureNode.x)) {
          const isHive = captureNode.kind === 'hive' || captureNode.kind === 'frontier';
          const unitNumber = Number(u.id.split(':')[1]) || 0;
          const angle = unitNumber * 2.399963;
          const ring = (isHive ? 46 : 40) + (unitNumber % 4) * 11;
          staticGoal = { x: captureNode.x + Math.cos(angle) * ring, y: captureNode.y + Math.sin(angle) * ring };
          const nodeDistance = distance(u, captureNode);
          const slotDistance = Math.hypot(u.x - staticGoal.x, u.y - staticGoal.y);
          const stopRadius = C.match.contestRadius - (isHive ? 12 : 20);
          if (slotDistance <= 17 || nodeDistance <= (isHive ? 32 : 26) || (nodeDistance <= stopRadius && (!u.path || u.pathIndex >= u.path.length) && u.pathDone)) {
            u.path = null; u.pathIndex = 0; u.pathCentered = false; u.pathOrderKey = null;
            smoothFacing(u, Math.atan2(captureNode.y - u.y, captureNode.x - u.x), dt, 7);
            separate(state, u, spatial, dt);
            continue;
          }
        }
      }
      if (target && (target.kind === 'hive' || target.kind === 'frontier') && u.order.type === 'capture') {
        target = null; u.targetId = null;
      }
      if (target) {
        const reach = def.range + (target.radius || 18);
        const d = distance(u, target);
        if (d <= reach * 0.94) {
          attackOrHeal(state, u, target, dt);
          separate(state, u, spatial, dt);
          continue;
        }
        const movingTarget = target.kind === 'unit';
        if (u.repath <= 0 && (movingTarget || !u.path || u.pathIndex >= u.path.length || u.pathTargetId !== target.id)) {
          const repathId = Number(u.id.split(':')[1]) || 0;
          u.repath = movingTarget ? (u.path && u.path.length ? 0.9 : 1.6) + (repathId % 7) * 0.07 : 2.4 + (repathId % 7) * 0.1;
          u.path = findPathWithGateFallback(state, u, target.x, target.y);
          u.pathIndex = 0; u.pathCentered = false; u.pathTargetId = target.id;
        }
      } else if (staticGoal || (!target && u.order.type === 'move')) {
        const finalGoal = staticGoal || u.order;
        const goal = u.stageGateId ? { x: u.stageGoalX, y: u.stageGoalY } : finalGoal;
        const orderKey = `${u.order.targetId || u.order.type}:${u.stageGateId || 'final'}:${Math.round(goal.x / 24)}:${Math.round(goal.y / 24)}`;
        const pathDone = u.pathDone && u.pathOrderKey === orderKey;
        const goalDistance = Math.hypot(goal.x - u.x, goal.y - u.y);
        const waitingAtGate = u.stageGateId && pathDone && goalDistance <= 30;
        if (!waitingAtGate && (!u.path || u.pathIndex >= u.path.length) && u.repath <= 0 && (!pathDone || goalDistance > 42)) {
          const od = Math.hypot(goal.x - u.x, goal.y - u.y);
          if (od <= 34) {
            u.path = [{ x: goal.x, y: goal.y }];
            u.pathIndex = 0; u.pathCentered = false; u.pathDone = false; u.pathOrderKey = orderKey;
          } else {
            const repathId = Number(u.id.split(':')[1]) || 0;
            u.repath = (u.path && u.path.length ? 1.1 : 1.8) + (repathId % 7) * 0.08;
            u.path = findPathWithGateFallback(state, u, goal.x, goal.y);
            u.pathIndex = 0; u.pathCentered = false; u.pathDone = false; u.pathOrderKey = orderKey;
          }
        }
      }
      const arrived = moveAlongPath(state, u, dt);
      if (arrived) {
        if (u.stageGateId) {
          // 已到门前等待位：降低探测频率，被挤开后才重新归位，避免原地反复转向。
          u.pathDone = true;
          u.repath = Math.min(u.repath, 1.2);
          if (Number.isFinite(u.stageGoalX) && Math.hypot(u.x - u.stageGoalX, u.y - u.stageGoalY) > 30) {
            u.pathDone = false; u.pathOrderKey = null; u.repath = 0;
          }
        } else if (!target) {
          u.pathDone = true;
          u.pathOrderKey = `${u.order.targetId || u.order.type}:${Math.round((staticGoal || u.order).x / 24)}:${Math.round((staticGoal || u.order).y / 24)}`;
        }
        u.path = null; u.pathIndex = 0;
      }
      if (arrived && !target && u.order.type === 'capture') {
        // 到达资源点后，占领逻辑会自动读取附近友军。
      }
      separate(state, u, spatial, dt);
      if (state.frame % 45 === 0) {
        const moved = Math.hypot(u.x - u.lastX, u.y - u.lastY);
        if (moved < 0.4 && u.path && u.pathIndex < u.path.length) u.stuckTime += 1.5; else u.stuckTime = Math.max(0, u.stuckTime - 1);
        u.lastX = u.x; u.lastY = u.y;
        if (u.stuckTime > 4) { u.path = state.map.findPath(u.x + (state.rand() - 0.5) * 60, u.y + (state.rand() - 0.5) * 60, u.order.x, u.order.y); u.pathIndex = 0; u.pathCentered = false; u.stuckTime = 0; }
      }
    }
  }

  function tick(state, dt) {
    if (state.status !== 'playing') return state.events;
    dt = Math.min(dt || 1 / 30, 0.1);
    // 保留同一个事件队列，返回本步及上一步未取走的事件；不要复制后再覆盖。
    state.time += dt;
    state.frame++;
    if (!state.frenzy && state.time >= C.match.frenzyAt) {
      state.frenzy = true;
      emit(state, 'frenzy', {});
    }
    updateProductionAndIncome(state, dt);
    updateAutoProduction(state, dt);
    const spatial = buildSpatial(state);
    updateBuildings(state, dt, spatial);
    updateUnits(state, dt, spatial);
    updateProjectiles(state, dt);
    updateCapture(state, dt);
    // 死亡单位只保留短时查询兼容；避免长局中数组、索敌和渲染扫描无限增长。
    if (state.frame % 180 === 0 && state.units.length > 140) {
      state.units = state.units.filter(u => u.alive || state.time - (u.deathTime || 0) < 6);
    }
    finishIfNeeded(state);
    const events = state.events;
    state.events = [];
    return events;
  }

  function snapshot(state, full) {
    return {
      time: state.time, status: state.status, ended: state.ended, winnerTeam: state.winnerTeam, endReason: state.endReason, frenzy: state.frenzy,
      players: state.players.map(p => ({
        id: p.id, name: p.name, team: p.team, ai: p.ai, alive: p.alive, honey: Math.floor(p.honey),
        pop: p.pop, popCap: p.popCap,
        lastSignal: p.lastSignal, signalTime: p.signalTime
      })),
      nests: state.nests.map(n => ({ id: n.id, playerId: n.playerId, x: n.x, y: n.y, hp: n.hp, maxHp: n.maxHp, alive: n.alive, tier: n.tier, upgradeRemaining: n.upgradeRemaining, queue: n.queue.map(q => ({ type: q.type, remaining: q.remaining, total: q.total })) })),
      buildings: state.buildings.map(b => ({ id: b.id, padId: b.padId, playerId: b.playerId, x: b.x, y: b.y, hp: b.hp, maxHp: b.maxHp, alive: b.alive, complete: b.complete, remaining: b.remaining, tier: b.tier, upgradeRemaining: b.upgradeRemaining, queue: b.queue.map(q => ({ type: q.type, remaining: q.remaining, total: q.total })) })),
      pads: state.map.buildPads.map(p => ({ id: p.id, x: p.x, y: p.y, home: p.home, buildingId: p.buildingId })),
      gates: state.map.gates.map(g => ({ id: g.id, x: g.x, y: g.y, cost: g.cost, open: g.open, openedBy: g.openedBy })),
      hives: (state.map.hives || []).map(h => ({
        id: h.id, x: h.x, y: h.y, name: h.name, owner: h.owner, playerId: h.playerId,
        tier: h.tier, alive: true, capture: h.capture ? { playerId: h.capture.playerId, progress: h.capture.progress } : null,
        queue: h.queue.map(q => ({ type: q.type, remaining: q.remaining, total: q.total }))
      })),
      resources: state.map.resources.map(n => ({
        id: n.id, x: n.x, y: n.y, entity: n.entity, richness: n.richness, owner: n.owner,
        capture: n.capture ? { playerId: n.capture.playerId, progress: n.capture.progress } : null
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
    createState, tick, spawnUnit, train, buildAt, upgradeNest, unlockGate,
    issueCommand, allOwnIds, getTarget, targetRef, sourceOf, rosterFor, rosterEntry, levelDef,
    damageTarget, destroyNestForTest, snapshot, stateHash, canControl, distance,
    UNIT_TYPES, TEAM_OF, C, M, clamp
  };
});
