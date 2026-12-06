/* 轻量 AI：感知 -> 每 2 秒决策 -> 生产/经济/指令。无 DOM 依赖。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rules.js'));
  else root.AntAI = factory(root.AntRules);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (R) {
  'use strict';

  const C = R.C;
  const TEAM_OF = R.TEAM_OF;
  const THINK_INTERVAL = 2;
  const MAX_GATES_PER_PLAYER = 4;
  const GATE_RESERVE = 120;
  const SMALL_NEST_COST = C.match.smallNestCost;

  function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  function asPlayer(state, p) {
    return typeof p === 'number' ? state.players[p] : p;
  }

  function isEnemy(state, playerId, target) {
    return target && target.alive && target.playerId != null &&
      TEAM_OF[target.playerId] !== TEAM_OF[playerId];
  }

  function nearestEnemy(state, playerId, x, y, radius) {
    let best = null, bd = radius * radius;
    for (const u of state.units) {
      if (!isEnemy(state, playerId, u)) continue;
      const d = (u.x - x) ** 2 + (u.y - y) ** 2;
      if (d < bd) { bd = d; best = u; }
    }
    for (const n of state.nests) {
      if (!isEnemy(state, playerId, n)) continue;
      const d = (n.x - x) ** 2 + (n.y - y) ** 2;
      if (d < bd) { bd = d; best = n; }
    }
    for (const b of state.buildings) {
      if (!isEnemy(state, playerId, b)) continue;
      const d = (b.x - x) ** 2 + (b.y - y) ** 2;
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  function ownArmy(state, playerId) {
    const id = typeof playerId === 'object' ? playerId.id : playerId;
    return state.units.filter(u => u.alive && u.playerId === id);
  }

  function ownSources(state, playerId, readyOnly) {
    const sources = [];
    const main = state.nests[playerId];
    if (main && main.alive) sources.push(main);
    for (const b of state.buildings) {
      if (!b.alive || b.playerId !== playerId) continue;
      if (readyOnly && (!b.complete || b.upgradeRemaining > 0)) continue;
      sources.push(b);
    }
    for (const h of state.map.hives || []) {
      if (h.owner === playerId && (!readyOnly || h.upgradeRemaining <= 0)) sources.push(h);
    }
    for (const pad of state.map.buildPads) {
      const h = pad.frontierNest;
      if (h && h.owner === playerId && (!readyOnly || h.upgradeRemaining <= 0)) sources.push(h);
    }
    return sources;
  }

  function totalQueue(state, playerId) {
    let n = 0;
    for (const source of ownSources(state, playerId, false)) n += source.queue.length;
    return n;
  }

  function unitCounts(state, playerId, army) {
    const counts = {};
    for (const u of army || ownArmy(state, playerId)) counts[u.type] = (counts[u.type] || 0) + 1;
    for (const source of ownSources(state, playerId, false)) {
      for (const q of source.queue) counts[q.type] = (counts[q.type] || 0) + 1;
    }
    return counts;
  }

  function chooseUnitType(state, p, source, army, counts, budget) {
    const roster = R.rosterFor(p.id).filter(entry => entry.tier <= source.tier);
    roster.sort((a, b) => b.tier - a.tier || (C.units[b.type].cost - C.units[a.type].cost));
    const affordableHoney = budget == null ? p.honey : budget;
    for (const entry of roster) {
      const type = entry.type;
      const def = C.units[type];
      if (!def || affordableHoney + 1e-6 < def.cost) continue;
      if (p.pop + def.pop > p.popCap) continue;
      const count = counts[type] || 0;
      // 医护与一次性爆腹蚁需要保留比例，否则高阶列表会挤掉全部输出。
      if (type === 'medic' && count >= Math.min(2, Math.floor((army.length + 4) / 10))) continue;
      // 初始阶就是爆腹蚁的势力不能因为比例上限停产；高级爆腹蚁才限制数量。
      if (type === 'bomber' && entry.tier > 1 &&
        count >= Math.max(1, Math.min(4, Math.floor((army.length + 6) / 9)))) continue;
      return type;
    }
    return null;
  }

  function canAffordOrder(state, p, type, spendable) {
    const def = C.units[type];
    return def && spendable + 1e-6 >= def.cost && p.pop + def.pop <= p.popCap;
  }

  function siegeGateGoal(state, p, emergency) {
    if (emergency || state.time < 24 || (p.aiGatesOpened || 0) >= MAX_GATES_PER_PLAYER) return 0;
    if ((p.aiGatesOpened || 0) === 0) {
      const firstGate = state.map.gates.find(g => !g.open && !g.buddy && !g.dug) || state.map.gates.find(g => !g.open);
      return firstGate ? firstGate.cost + 25 : 0;
    }
    if (p.aiPathBlocked !== true && !(p.aiAttacking && state.time > 45)) return 0;
    const target = state.nests.find(n => n.id === p.aiTargetNest);
    const main = state.nests[p.id];
    if (!target || !target.alive || !main) return 0;
    let cheapest = Infinity;
    for (const gate of state.map.gates) {
      if (gate.open) continue;
      if (pointSegmentDistance(gate, main, target).d <= 480) cheapest = Math.min(cheapest, gate.cost);
    }
    return Number.isFinite(cheapest) ? cheapest + GATE_RESERVE : 0;
  }

  function siegeHoneyReserve(state, p, emergency) {
    const goal = siegeGateGoal(state, p, emergency);
    return goal > 0 ? Math.min(p.honey, goal) : 0;
  }

  function upgradeHoneyReserve(state, p, army, emergency) {
    if (emergency) return 0;
    const main = state.nests[p.id];
    if (!main || !main.alive || main.tier >= 3 || main.upgradeRemaining > 0) return 0;
    const roster = R.rosterFor(p.id);
    const maxRosterTier = roster.reduce((m, e) => Math.max(m, e.tier), 1);
    const nextTier = main.tier + 1;
    const cost = C.match.levels[nextTier - 1].upgradeCost;
    const popPressure = p.pop >= p.popCap - 8;
    const wantsTier = state.time >= 48 && main.tier < maxRosterTier && army.length >= 8;
    const damaged = main.hp / main.maxHp < 0.7;
    if (!popPressure && !wantsTier && !damaged) return 0;
    // 只冻结约两成升级预算；其余蜜露仍可训练，避免为升级长期停兵。
    return Math.min(p.honey * 0.2, Math.max(25, cost * 0.22));
  }

  function produce(state, playerOrP, emergency) {
    const p = asPlayer(state, playerOrP);
    if (!p || !p.alive || state.status !== 'playing') return [];
    const army = ownArmy(state, p.id);
    const counts = unitCounts(state, p.id, army);
    const sources = ownSources(state, p.id, true)
      .filter(source => source.upgradeRemaining <= 0 && source.queue.length < 5)
      .sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'nest' ? -1 : 1;
        return b.tier - a.tier;
      });
    if (!sources.length) return [];

    const queued = totalQueue(state, p.id);
    if (queued >= C.match.maxQueuePerPlayer) return [];
    let orders = p.honey > 300 ? 3 : p.honey > 150 ? 2 : 1;
    if (queued >= C.match.maxQueuePerPlayer - 2) orders = Math.min(orders, 1);
    // 常规留少量流动资金；升级/破门蓄力只冻结部分蜜露，不停兵。
    const reserve = Math.max(35,
      upgradeHoneyReserve(state, p, army, emergency),
      siegeHoneyReserve(state, p, emergency));
    let spendable = p.honey - reserve;
    const results = [];

    // 先让每座小巢都获得订单，再处理主巢；不能因主巢排序靠前而让分巢永久闲置。
    const orderedSources = sources.filter(s => s.kind === 'hive' || s.kind === 'frontier')
      .concat(sources.filter(s => s.kind === 'building'))
      .concat(sources.filter(s => s.kind === 'nest'));
    const servedThisStep = new Set();
    for (let round = 0; round < orders; round++) {
      let trained = false;
      for (const source of orderedSources) {
        if (round > 0 && servedThisStep.has(source.id)) continue;
        if (!source.alive || source.upgradeRemaining > 0) continue;
        const targetQueue = source.kind === 'nest' ? 3 : source.kind === 'hive' || source.kind === 'frontier' ? C.match.hiveMaxQueue : 2;
        if (source.queue.length >= targetQueue) continue;
        if (totalQueue(state, p.id) >= C.match.maxQueuePerPlayer) continue;
        const type = chooseUnitType(state, p, source, army, counts, spendable);
        if (!type) continue;
        if (!canAffordOrder(state, p, type, spendable)) continue;
        const def = C.units[type];
        const result = R.train(state, p.id, type, source.id);
        if (result.ok) {
          spendable -= def.cost;
          counts[type] = (counts[type] || 0) + 1;
          results.push({ ok: true, type, sourceId: source.id });
          servedThisStep.add(source.id);
          trained = true;
          break;
        }
        results.push({ ok: false, type, sourceId: source.id, reason: result.reason });
      }
      if (!trained) break;
    }
    return results;
  }

  function padOccupied(state, pad) {
    if (!pad.buildingId) return false;
    const building = state.buildings.find(b => b.id === pad.buildingId && b.alive);
    return !!building;
  }

  function nearbyOwnCount(army, pad, radius) {
    let n = 0;
    for (const u of army) if (distance(u, pad) <= radius) n++;
    return n;
  }

  function nearbyEnemyCount(state, playerId, x, y, radius) {
    let n = 0;
    for (const u of state.units) {
      if (isEnemy(state, playerId, u) && distance(u, { x, y }) <= radius) n++;
    }
    return n;
  }

  function chooseForwardPad(state, p, army, rally) {
    const main = state.nests[p.id];
    const current = p.aiPlanTarget != null ? state.map.resources[p.aiPlanTarget] : null;
    let best = null, bestScore = Infinity;
    for (const pad of state.map.buildPads) {
      if (pad.home >= 0 || pad.frontierNest || padOccupied(state, pad)) continue;
      const ownNear = nearbyOwnCount(army, pad, rally ? 190 : 145);
      if (!rally && ownNear < 1) continue;
      const enemyNear = nearbyEnemyCount(state, p.id, pad.x, pad.y, 230);
      if (!rally && enemyNear > ownNear + 1) continue;
      const front = current || main;
      const distFront = distance(pad, front);
      const distHome = distance(pad, main);
      // 优先已推进到当前资源点附近的基座；征召时也考虑从主巢出发的距离。
      let score = distFront * 0.72 + distHome * 0.2 + enemyNear * 190 - ownNear * 45;
      if (rally) {
        const ownedNear = state.map.resources.filter(n => n.owner === p.id && distance(n, pad) < 430).length;
        score -= ownedNear * 90;
        if (enemyNear > 2) score += 500;
      }
      if (score < bestScore) { bestScore = score; best = pad; }
    }
    return best;
  }

  function chooseUpgrade(state, p, army, protectedHoney) {
    const sources = ownSources(state, p.id, true);
    if (!sources.length) return null;
    const roster = R.rosterFor(p.id);
    const maxRosterTier = roster.reduce((m, e) => Math.max(m, e.tier), 1);
    const highestTier = sources.reduce((m, s) => Math.max(m, s.tier), 1);
    let best = null, bestScore = -Infinity;
    for (const source of sources) {
      if (source.tier >= 3 || source.upgradeRemaining > 0) continue;
      const nextTier = source.tier + 1;
      const cost = C.match.levels[nextTier - 1].upgradeCost;
      const hpRatio = source.hp / source.maxHp;
      const damaged = hpRatio < 0.7;
      const popPressure = p.pop >= p.popCap - 8;
      const wantsTier = state.time >= 52 && source.tier < maxRosterTier && army.length >= 8 &&
        (source.kind === 'nest' || (state.time > 90 && highestTier >= 2));
      const rich = p.honey >= cost + 120 && (p.pop >= 20 || totalQueue(state, p.id) >= 4);
      let threshold = cost + 65;
      if (damaged) threshold = cost + 35;
      if (popPressure) threshold = Math.min(threshold, cost + 20);
      if (wantsTier) threshold = Math.min(threshold, cost + 5);
      if ((source.kind === 'building' || source.kind === 'frontier') && !wantsTier) threshold += 20;
      if (source.kind === 'frontier' && state.time < 100) continue;
      if (!(damaged || popPressure || wantsTier || rich) || p.honey < threshold) continue;
      if (protectedHoney > 0 && p.honey < cost + 45 && !damaged && !popPressure && !wantsTier) continue;
      let score = 0;
      if (damaged) score += 500 + (1 - hpRatio) * 300;
      if (popPressure) score += 260;
      if (wantsTier) score += 200 + nextTier * 20;
      if (source.kind === 'nest') score += 80;
      score -= cost * 0.15;
      if (score > bestScore) { bestScore = score; best = { source, cost }; }
    }
    return best;
  }

  function buildEconomy(state, playerOrP, armyArg, emergency, protectedHoney) {
    const p = asPlayer(state, playerOrP);
    if (!p || !p.alive || state.status !== 'playing') return [];
    const army = armyArg || ownArmy(state, p.id);
    const actions = [];
    const smallNests = state.buildings.filter(b => b.alive && b.playerId === p.id).length;
    const gateSaving = protectedHoney > 0 && !emergency && smallNests > 0;

    // 第一座主巢旁分巢是开局经济的一部分，优先于囤兵；之后不再为等建造耽误开门。
    let buildPad = null;
    if (smallNests === 0 && !emergency) {
      const homePad = state.map.buildPads.find(pad => pad.home === p.id && !padOccupied(state, pad));
      if (homePad && p.honey >= SMALL_NEST_COST) buildPad = homePad;
    } else if (smallNests < 3 && !gateSaving && state.time > 45) {
      const homePads = state.map.buildPads.filter(pad => pad.home === p.id && !padOccupied(state, pad));
      if (homePads.length && p.honey >= SMALL_NEST_COST + 45) buildPad = homePads[0];
    }
    if (buildPad) {
      const result = R.buildAt(state, p.id, buildPad.id);
      if (result.ok) actions.push({ type: 'build', padId: buildPad.id, id: result.id });
    }

    // 建造后若仍充裕，立刻满足一次受损/人口/高阶升级需求；否则等后续收入。
    const upgrade = chooseUpgrade(state, p, army, protectedHoney || 0);
    if (upgrade) {
      const result = R.upgradeNest(state, p.id, upgrade.source.id);
      if (result.ok) actions.push({ type: 'upgrade', sourceId: upgrade.source.id, tier: upgrade.source.tier + 1 });
    }
    return actions;
  }

  function chooseResource(state, playerOrP) {
    const p = asPlayer(state, playerOrP);
    const main = state.nests[p.id];
    if (!main || !main.alive) return null;
    const owned = state.map.resources.filter(n => n.owner === p.id).length;
    let best = null, bestScore = Infinity;
    for (const n of state.map.resources) {
      if (n.owner === p.id) continue;
      const allyOwned = n.owner >= 0 && TEAM_OF[n.owner] === p.team && n.owner !== p.id;
      const allyContested = allyOwned && n.capture && n.capture.playerId != null && TEAM_OF[n.capture.playerId] !== p.team;
      // 不抢队友的点；只有队友点正在被争夺时才作为回防目标。
      if (allyOwned && !allyContested) continue;
      const d = distance(n, main);
      const enemyOwned = n.owner >= 0 && TEAM_OF[n.owner] !== p.team;
      const contested = n.capture && n.capture.playerId !== p.id;
      const danger = nearestEnemy(state, p.id, n.x, n.y, 250);
      let score = d + (n.richness === 'rich' ? -135 : 0) + (enemyOwned ? 95 : 0) +
        (contested ? 55 : 0) + (danger ? 110 : 0) - owned * 3;
      // 稳定的小差异避免所有势力在同距离时选择完全相同的点。
      score += ((n.id * 17 + p.id * 13) % 29);
      if (score < bestScore) { bestScore = score; best = n; }
    }
    return best;
  }

  function chooseEnemyNest(state, p) {
    const main = state.nests[p.id];
    if (!main) return null;
    const targets = state.nests.filter(n => n.alive && TEAM_OF[n.playerId] !== p.team);
    targets.sort((a, b) => {
      const da = distance(a, main), db = distance(b, main);
      const ha = a.hp / a.maxHp, hb = b.hp / b.maxHp;
      return da * (0.72 + ha * 0.42) - db * (0.72 + hb * 0.42);
    });
    return targets[0] || null;
  }

  function issueIfNeeded(state, p, units, order, role, targetKey, force) {
    if (!units.length) return null;
    const stale = units.filter(u => {
      if (force || u.aiRole !== role || u.aiTarget !== targetKey || !u.aiOrderTime) return true;
      // 攻击/回防/征召目标未变时，规则会自动追击、索敌与重算路径；重复下令反而会重置路径。
      if (role !== 'capture' && role !== 'hive') return false;
      if (distance(u, order) <= (role === 'hive' ? C.match.contestRadius * 0.88 : C.match.captureRadius * 0.82)) return false;
      // 新规则用 path=null 表示等待错峰 A*，此时绝不能重下指令重置 repath。
      if (u.path == null) return false;
      if (u.path.length === 0) return true;
      return u.pathIndex >= u.path.length;
    });
    units.forEach(u => { u.aiRole = role; u.aiTarget = targetKey; });
    if (!stale.length) return null;
    const result = R.issueCommand(state, p.id, stale.map(u => u.id), order);
    if (result.ok) {
      for (const u of stale) u.aiOrderTime = state.time;
      return result;
    }
    return result;
  }

  function defendHome(state, p, army) {
    const main = state.nests[p.id];
    p.aiDefenseGoal = null;
    if (!main || !main.alive) return false;
    let defenseNest = main;
    let threat = nearestEnemy(state, p.id, main.x, main.y, C.ai.defenseRadius + 150);
    // 3v3 中队友主巢被围时，邻近 AI 必须支援，否则每条边路都会被逐个击破。
    if (!threat || distance(threat, main) >= C.ai.defenseRadius + 100) {
      const allyNests = state.nests.filter(n => n.alive && n.playerId !== p.id && TEAM_OF[n.playerId] === p.team);
      for (const ally of allyNests) {
        const enemy = nearestEnemy(state, p.id, ally.x, ally.y, 520);
        const allyUnderAttack = enemy && distance(enemy, ally) < 430;
        const allyLow = ally.hp / ally.maxHp < .82;
        if (allyUnderAttack && (allyLow || !threat || distance(enemy, ally) < 280)) {
          defenseNest = ally; threat = enemy;
        }
      }
    }
    // 队友的分巢/虫巢正在被争夺时，附近部队也应回防，不能只看队友主巢血量。
    if (!threat) {
      const alliedNodes = captureNodes(state).filter(n => n.owner >= 0 && n.owner !== p.id && TEAM_OF[n.owner] === p.team);
      for (const node of alliedNodes) {
        if (!node.capture || !node.capture.playerId || TEAM_OF[node.capture.playerId] === p.team) continue;
        const enemy = nearestEnemy(state, p.id, node.x, node.y, 360);
        if (enemy && distance(enemy, node) < C.match.contestRadius + 90) {
          defenseNest = node; threat = enemy; p.aiDefenseGoal = node.id; break;
        }
      }
    }
    const sources = ownSources(state, p.id, false);
    const defendingAlly = defenseNest !== main;
    let urgent = threat && distance(threat, defenseNest) < (defendingAlly ? 460 : C.ai.defenseRadius + 100);
    let target = threat;
    if (!urgent) {
      for (const source of sources) {
        if (source === main) continue;
        const enemy = nearestEnemy(state, p.id, source.x, source.y, 390);
        if (enemy) { urgent = true; target = enemy; break; }
      }
    }
    if (!urgent || !target) return false;
    if (defenseNest !== main) p.aiDefenseGoal = defenseNest.id;
    const allRecall = defendingAlly || defenseNest.hp / defenseNest.maxHp < 0.62 || distance(target, defenseNest) < 300;
    let defenders = army.filter(u => allRecall || distance(u, defenseNest) < 760 || distance(u, target) < 360);
    if (!defenders.length) return false;
    defenders = defenders.sort((a, b) => distance(a, target) - distance(b, target)).slice(0, 30);
    p.aiAttacking = false;
    p.aiTargetNest = null;
    issueIfNeeded(state, p, defenders,
      { type: 'attack', x: target.x, y: target.y, targetId: target.id || null },
      'defense', target.id || ('enemy:' + target.id), false);
    return true;
  }

  function updateCapture(state, p, army) {
    let node = p.aiPlanTarget != null ? state.map.resources[p.aiPlanTarget] : null;
    if (node && node.owner === p.id) {
      army.filter(u => u.aiRole === 'capture' && u.aiTarget === 'resource:' + node.id).forEach(u => {
        u.aiRole = null; u.aiTarget = null; u.aiOrderTime = 0;
      });
      p.aiPlanTarget = null;
      p.aiCaptureCycles = (p.aiCaptureCycles || 0) + 1;
      node = null;
    }
    if (!node) {
      node = chooseResource(state, p);
      p.aiPlanTarget = node ? node.id : null;
      p.aiOrderTime = 0;
    }
    if (!node) return;
    const key = 'resource:' + node.id;
    let group = army.filter(u => u.aiRole === 'capture' && u.aiTarget === key);
    const desired = Math.min(10, Math.max(3, army.length - 1));
    if (group.length < desired) {
      const selected = new Set(group.map(u => u.id));
      const extras = army.filter(u => !selected.has(u.id) && (!u.aiRole || u.aiRole === 'capture'))
        .sort((a, b) => distance(a, node) - distance(b, node));
      group = group.concat(extras.slice(0, desired - group.length));
    }
    if (!group.length) return;
    issueIfNeeded(state, p, group, { type: 'capture', x: node.x, y: node.y },
      'capture', key, false);
  }

  function captureNodes(state) {
    return [...(state.map.hives || []), ...state.map.buildPads.filter(p => p.frontierNest).map(p => p.frontierNest)];
  }

  function chooseHive(state, p, army) {
    const main = state.nests[p.id];
    let best = null, bestScore = Infinity;
    for (const h of captureNodes(state)) {
      if (h.owner === p.id) continue;
      const allyOwned = h.owner >= 0 && TEAM_OF[h.owner] === p.team && h.owner !== p.id;
      const allyContested = allyOwned && h.capture && h.capture.playerId != null && TEAM_OF[h.capture.playerId] !== p.team;
      if (allyOwned && !allyContested) continue;
      const enemyOwned = h.owner >= 0 && TEAM_OF[h.owner] !== p.team;
      const danger = nearbyEnemyCount(state, p.id, h.x, h.y, 260);
      const numericId = typeof h.padId === 'number' ? 100 + h.padId : h.numericId;
      const score = distance(h, main) * .52 + danger * 150 - (enemyOwned ? 130 : 70) +
        (h.kind === 'frontier' ? -45 : 0) + ((numericId * 31 + p.id * 17) % 43);
      if (score < bestScore) { bestScore = score; best = h; }
    }
    return best;
  }

  function updateHiveCapture(state, p, army) {
    let hive = p.aiHiveTarget ? captureNodes(state).find(h => h.id === p.aiHiveTarget) : null;
    if (hive && hive.owner === p.id) {
      const veterans = army.filter(u => u.aiRole === 'hive' && u.aiTarget === hive.id);
      veterans.forEach((u, i) => {
        if (i >= 2) { u.aiRole = null; u.aiTarget = null; u.aiOrderTime = 0; }
      });
      p.aiHiveTarget = null; hive = null;
    }
    const enemyOwned = captureNodes(state).some(h => h.owner >= 0 && TEAM_OF[h.owner] !== p.team);
    if (!hive && ((state.time > 32 && army.length >= 4) || enemyOwned)) {
      hive = chooseHive(state, p, army);
      p.aiHiveTarget = hive ? hive.id : null;
    }
    if (!hive) return false;
    const key = hive.id;
    let group = army.filter(u => u.aiRole === 'hive' && u.aiTarget === key);
    const desired = hive.owner >= 0 ? 7 : 5;
    if (group.length < desired) {
      const chosen = new Set(group.map(u => u.id));
      const extras = army.filter(u => !chosen.has(u.id) && (!u.aiRole || u.aiRole === 'hive'))
        .sort((a, b) => distance(a, hive) - distance(b, hive));
      group = group.concat(extras.slice(0, desired - group.length));
    }
    if (!group.length) return false;
    issueIfNeeded(state, p, group,
      { type: 'capture', x: hive.x, y: hive.y, targetId: R.targetRef(hive) },
      'hive', key, false);
    return true;
  }

  function updatePadRally(state, p, army) {
    let pad = p.aiRallyPad != null ? state.map.buildPads[p.aiRallyPad] : null;
    if (pad && padOccupied(state, pad)) {
      p.aiRallyPad = null;
      pad = null;
    }
    if (!pad) return false;
    if (nearbyOwnCount(army, pad, 145) >= 1) return true;
    const key = 'pad:' + pad.id;
    let group = army.filter(u => u.aiRole === 'rally' && u.aiTarget === key);
    if (group.length < 3) {
      const ids = new Set(group.map(u => u.id));
      const extras = army.filter(u => !ids.has(u.id)).sort((a, b) => distance(a, pad) - distance(b, pad));
      group = group.concat(extras.slice(0, 3 - group.length));
    }
    issueIfNeeded(state, p, group.slice(0, 3), { type: 'move', x: pad.x, y: pad.y },
      'rally', key, false);
    return true;
  }

  function pointSegmentDistance(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    const x = a.x + dx * t, y = a.y + dy * t;
    return { d: Math.hypot(p.x - x, p.y - y), t };
  }

  function maybeOpenGate(state, p, target, pathBlocked) {
    if (!target) return null;
    // 开局保留短暂的完整无门地图体验；25 秒后允许 AI 主动开门，玩家手动操作不受限。
    if (state.time < 25) return null;
    const opened = p.aiGatesOpened || 0;
    if (opened >= MAX_GATES_PER_PLAYER) return null;
    const main = state.nests[p.id];
    if (!main) return null;
    let best = null, bestScore = Infinity;
    for (const gate of state.map.gates) {
      if (gate.open) continue;
      if (p.honey < gate.cost + 25) continue;
      const projection = pointSegmentDistance(gate, main, target);
      if (!pathBlocked && (projection.t < 0.06 || projection.t > 1.05 || projection.d > 370)) continue;
      let score = projection.d + Math.abs(projection.t - 0.48) * 90 + gate.cost * 0.18;
      // 队友门只用于确实被隔离墙阻断的支援/借道；进攻敌方主巢优先外门。
      if (gate.buddy && !pathBlocked) score += 260;
      if (pathBlocked) score -= 420;
      if (score < bestScore) { bestScore = score; best = gate; }
    }
    if (!best) return null;
    const result = R.unlockGate(state, p.id, best.id);
    if (result.ok) {
      p.aiGatesOpened = opened + 1;
      return best;
    }
    return null;
  }

  function attackPower(army) {
    let power = 0;
    for (const u of army) {
      if (u.type === 'major') power += 3;
      else if (u.type === 'acid' || u.type === 'bomber') power += 2.2;
      else if (u.type === 'archer') power += 1.2;
      else if (u.type === 'soldier') power += 1;
    }
    return power;
  }

  function updateAttack(state, p, army, enemyNest) {
    if (!enemyNest) return false;
    const combatants = army.filter(u => u.type !== 'medic');
    const power = attackPower(combatants);
    const count = combatants.length;
    const weakTarget = enemyNest.hp / enemyNest.maxHp < 0.42;
    let shouldAttack = count >= 8 || power >= 12 ||
      (state.time > 55 && count >= 5) ||
      (state.time > 150 && count >= 4) ||
      (state.time > 300 && count >= 3) ||
      (weakTarget && count >= 4);
    if (p.aiAttacking && count >= 3) shouldAttack = true;
    if (!shouldAttack) {
      p.aiAttacking = false;
      p.aiTargetNest = null;
      return false;
    }
    const changedTarget = p.aiTargetNest !== enemyNest.id;
    p.aiAttacking = true;
    p.aiTargetNest = enemyNest.id;
    const main = state.nests[p.id];
    // A* 不便宜：目标变化或每 12 秒检查一次即可，无需每 2 秒为每个势力寻路。
    const pathCheckInterval = p.aiPathBlocked ? 3 : 12;
    const due = changedTarget || p.aiPathCheckTime == null || state.time - p.aiPathCheckTime >= pathCheckInterval;
    // 多个势力的首次/开门后 A* 分到不同决策帧，避免同一帧叠加成长暂停。
    const slot = Math.floor(state.time * 30) % 6 === p.id;
    if (due && slot) {
      const path = main ? state.map.findPath(main.x, main.y, enemyNest.x, enemyNest.y) : [];
      p.aiPathBlocked = !path || path.length === 0;
      p.aiPathCheckTime = state.time;
    }
    maybeOpenGate(state, p, enemyNest, !!p.aiPathBlocked);
    // 已分派到资源/小巢的小队继续执行占点，不能被同帧总攻反复覆盖。
    const attackers = army.filter(u => (u.type !== 'medic' || army.length >= 12) &&
      u.aiRole !== 'capture' && u.aiRole !== 'hive');
    if (attackers.length >= 3) {
      issueIfNeeded(state, p, attackers,
        { type: 'attack', x: enemyNest.x, y: enemyNest.y, targetId: enemyNest.id },
        'attack', enemyNest.id, changedTarget);
    }
    return true;
  }

  function thinkPlayer(state, playerOrP) {
    const p = asPlayer(state, playerOrP);
    if (!p || !p.alive || state.status !== 'playing') return null;
    const army = ownArmy(state, p.id);

    // 先处理家园威胁，再做经济和生产；即使正在交战也保持补充。
    const defending = defendHome(state, p, army);
    const gateGoal = siegeGateGoal(state, p, defending);
    const economy = buildEconomy(state, p, army, defending, gateGoal);
    const production = produce(state, p, defending);

    const enemyNest = chooseEnemyNest(state, p);
    const allyGoal = p.aiDefenseGoal != null ? state.nests.find(n => n.id === p.aiDefenseGoal) : null;
    if (allyGoal && p.aiGatesOpened < MAX_GATES_PER_PLAYER) {
      const main = state.nests[p.id];
      const allyDue = p.aiAllyPathTime == null || state.time - p.aiAllyPathTime >= 4 || p.aiAllyPathTarget !== allyGoal.id;
      if (allyDue && Math.floor(state.time * 30) % 6 === (p.id + 3) % 6) {
        p.aiAllyPathBlocked = !main || state.map.findPath(main.x, main.y, allyGoal.x, allyGoal.y).length === 0;
        p.aiAllyPathTime = state.time; p.aiAllyPathTarget = allyGoal.id;
      }
      const blocked = p.aiAllyPathBlocked;
      if (blocked && p.honey >= 115) {
        const gate = maybeOpenGate(state, p, allyGoal, true);
        if (gate) return { mode: 'gate', gateId: gate.id, economy, production };
      }
    }
    if (gateGoal > 0 && ((p.aiGatesOpened || 0) === 0 || p.aiPathBlocked)) {
      const gate = maybeOpenGate(state, p, enemyNest, true);
      if (gate) return { mode: 'gate', gateId: gate.id, economy, production };
    }
    if (defending) return { mode: 'defense', economy, production };

    updateHiveCapture(state, p, army);
    if (updateAttack(state, p, army, enemyNest)) {
      p.aiRallyPad = null;
      return { mode: 'attack', target: enemyNest.id, economy, production };
    }

    // 每完成一轮占点后，选择一个前线基座征召小队，到达后由 buildEconomy 建造。
    if (!p.aiRallyPad && (p.aiCaptureCycles || 0) >= 1) {
      const pad = chooseForwardPad(state, p, army, true);
      if (pad && state.time > 40 && state.map.resources.filter(n => n.owner === p.id).length >= 3) {
        p.aiRallyPad = pad.id;
        p.aiCaptureCycles = 0;
      }
    }
    if (updatePadRally(state, p, army)) {
      p.aiPlanTarget = null;
      return { mode: 'pad', padId: p.aiRallyPad, economy, production };
    }
    updateCapture(state, p, army);
    return { mode: 'capture', resourceId: p.aiPlanTarget, economy, production };
  }

  function step(state, dt) {
    const decisions = [];
    if (state.status !== 'playing') return decisions;
    for (const p of state.players) {
      if (!p.ai || !p.alive) continue;
      if (p.aiThinkTimer == null) p.aiThinkTimer = 0.1 + p.id * 0.18;
      p.aiThinkTimer -= dt;
      if (p.aiThinkTimer > 0) continue;
      p.aiThinkTimer = THINK_INTERVAL;
      const decision = thinkPlayer(state, p);
      if (decision) decisions.push(Object.assign({ playerId: p.id }, decision));
    }
    return decisions;
  }

  return {
    step, thinkPlayer, chooseResource, ownArmy, nearestEnemy,
    produce, buildEconomy,
    // 额外导出便于测试观察策略，不改变游戏规则。
    chooseEnemyNest, chooseForwardPad, ownSources, chooseUnitType, maybeOpenGate
  };
});
