/* 轻量 AI：感知 -> 评分决策 -> 共用指令接口。无 DOM 依赖。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rules.js'));
  else root.AntAI = factory(root.AntRules);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (R) {
  'use strict';

  const C = R.C;
  const TEAM_OF = R.TEAM_OF;

  function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  function nearestEnemy(state, playerId, x, y, radius) {
    let best = null, bd = radius * radius;
    for (const u of state.units) {
      if (!u.alive || TEAM_OF[u.playerId] === TEAM_OF[playerId]) continue;
      const d = (u.x - x) ** 2 + (u.y - y) ** 2;
      if (d < bd) { bd = d; best = u; }
    }
    for (const n of state.nests) {
      if (!n.alive || TEAM_OF[n.playerId] === TEAM_OF[playerId]) continue;
      const d = (n.x - x) ** 2 + (n.y - y) ** 2;
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  function ownArmy(state, playerId) {
    return state.units.filter(u => u.alive && u.playerId === playerId);
  }

  function produce(state, p) {
    if (p.trainQueue.length >= 3) return;
    const army = ownArmy(state, p.id);
    const plannedBuild = state.map.resources.find(n => n.owner === p.id && !n.building);
    const buildReserve = plannedBuild ? (nearestEnemy(state, p.id, plannedBuild.x, plannedBuild.y, 230) ? C.match.towerCost : C.match.ranchCost + 45) : 0;
    if (plannedBuild && p.honey < buildReserve + C.units.soldier.cost) return;
    const counts = { soldier: 0, archer: 0, major: 0, acid: 0, medic: 0, bomber: 0 };
    army.forEach(u => counts[u.type]++);
    if (p.pop >= p.popCap - 3 && !p.nestUpgrade && p.honey >= C.match.nestUpgradeCost) {
      R.upgradeNest(state, p.id);
      return;
    }
    let type = 'soldier';
    const roll = state.rand();
    if (counts.major < Math.max(2, army.length * 0.12) && p.honey >= C.units.major.cost && roll < 0.32) type = 'major';
    else if (counts.medic < Math.max(1, Math.floor(army.length / 14)) && p.honey >= C.units.medic.cost && army.length > 8 && roll < 0.48) type = 'medic';
    else if (counts.acid < Math.max(1, Math.floor(army.length / 12)) && p.honey >= C.units.acid.cost && roll < 0.65) type = 'acid';
    else if (counts.archer < Math.max(2, army.length * 0.25) && p.honey >= C.units.archer.cost && roll < 0.84) type = 'archer';
    else if (army.length > 16 && counts.bomber < 3 && p.honey >= C.units.bomber.cost && roll > 0.9) type = 'bomber';
    if (p.honey >= C.units[type].cost && p.pop + C.units[type].pop <= p.popCap) R.train(state, p.id, type);
    else R.train(state, p.id, 'soldier');
  }

  function chooseResource(state, p) {
    const nest = state.nests[p.id];
    const owned = state.map.resources.filter(n => n.owner === p.id).length;
    let best = null, bestScore = Infinity;
    for (const n of state.map.resources) {
      if (n.owner === p.id) continue;
      const d = distance(n, nest);
      const enemyOwned = n.owner >= 0 && TEAM_OF[n.owner] !== p.team;
      const contest = n.capture && n.capture.playerId !== p.id;
      let score = d + (n.kind === 'rich' ? -120 : 0) + (enemyOwned ? 170 : 0) + (contest ? 90 : 0);
      score -= owned * 4;
      // 优先最近的未占领点，避免三支 AI 全部横穿地图抢同一个富矿。
      score += (n.id % 3) * 12;
      if (score < bestScore) { bestScore = score; best = n; }
    }
    return best;
  }

  function sendToNode(state, p, node, army) {
    const assigned = army.filter(u => u.aiTarget === node.id && u.aiRole === 'capture');
    const idleOrOther = army.filter(u => u.aiTarget !== node.id || u.aiRole !== 'capture');
    const near = assigned.filter(u => distance(u, node) < C.match.captureRadius * .85);
    // 已接近目标的守军不再重复下令，避免每 2 秒重置路径和卡位。
    if (near.length >= 2 && assigned.length >= 2) {
      p.aiPlanTarget = node.id;
      return;
    }
    let group = idleOrOther.sort((a, b) => distance(a, node) - distance(b, node)).slice(0, Math.max(2, 8 - assigned.length));
    if (!group.length) return;
    group.forEach(u => { u.aiRole = 'capture'; u.aiTarget = node.id; });
    R.issueCommand(state, p.id, group.map(u => u.id), { type: 'attack', x: node.x, y: node.y });
    p.aiPlanTarget = node.id;
  }

  function buildEconomy(state, p, army) {
    for (const n of state.map.resources) {
      if (n.owner !== p.id || n.building) continue;
      const nearEnemy = nearestEnemy(state, p.id, n.x, n.y, 230);
      if (nearEnemy && p.honey >= C.match.towerCost) {
        R.buildAt(state, p.id, n.id, 'tower');
        return;
      }
      if (p.honey >= C.match.ranchCost + 45 && n.kind !== 'home') {
        R.buildAt(state, p.id, n.id, 'ranch');
        return;
      }
    }
    const tower = state.map.resources.find(n => n.owner === p.id && n.building && n.building.type === 'tower' && n.building.complete && !n.building.upgraded);
    if (tower && p.honey > 300) R.upgradeTower(state, p.id, tower.id);
  }

  function chooseEnemyNest(state, p) {
    const targets = state.nests.filter(n => n.alive && TEAM_OF[n.playerId] !== p.team);
    targets.sort((a, b) => {
      const da = distance(a, state.nests[p.id]), db = distance(b, state.nests[p.id]);
      const ha = a.hp / a.maxHp, hb = b.hp / b.maxHp;
      return (da * (0.7 + ha * 0.5)) - (db * (0.7 + hb * 0.5));
    });
    return targets[0] || null;
  }

  function signal(state, p, text, force) {
    const interval = force ? 10 : 24;
    if (!force && state.time - p.signalTime < interval) return;
    if (!force && p.lastSignal === text && state.time - p.signalTime < 45) return;
    p.lastSignal = text; p.signalTime = state.time;
    R.emit ? R.emit(state, 'ai-signal', { playerId: p.id, text }) : state.events.push({ type: 'ai-signal', playerId: p.id, text, time: state.time });
  }

  function thinkPlayer(state, p) {
    const army = ownArmy(state, p.id);
    const nest = state.nests[p.id];
    const threat = nearestEnemy(state, p.id, nest.x, nest.y, C.ai.defenseRadius + 90);
    const nestUnderAttack = threat && distance(threat, nest) < C.ai.defenseRadius;

    if (nestUnderAttack) {
      const defenders = army.filter(u => distance(u, nest) < 620).sort((a, b) => distance(a, threat) - distance(b, threat));
      if (defenders.length >= 2) {
        defenders.forEach(u => { u.aiRole = 'defense'; u.aiTarget = threat.id || null; });
        R.issueCommand(state, p.id, defenders.slice(0, 24).map(u => u.id), { type: 'attack', x: threat.x, y: threat.y, targetId: threat.id || null });
        if (p.team === 0) signal(state, p, '回防蚁后巢');
        buildEconomy(state, p, army);
        p.aiAttacking = false; p.aiTargetNest = null;
        return;
      }
    }

    if (p.aiAttacking && army.length < 4) p.aiAttacking = false;
    const enemyNest = chooseEnemyNest(state, p);
    const attackPower = army.reduce((sum, u) => sum + (u.type === 'major' ? 3 : u.type === 'acid' ? 2 : 1), 0);
    const shouldAttack = enemyNest && (p.aiAttacking || attackPower >= C.ai.attackArmy + 4 || (state.time > C.ai.attackAfterSeconds && attackPower >= 10) || (state.time > 280 && attackPower >= 7));
    if (shouldAttack) {
      const changedTarget = p.aiTargetNest !== enemyNest.id;
      p.aiAttacking = true; p.aiTargetNest = enemyNest.id;
      const attackers = army.filter(u => u.type !== 'medic' || army.length > 10);
      if (attackers.length >= 5) {
        attackers.forEach(u => { u.aiRole = 'attack'; u.aiTarget = enemyNest.id; });
        R.issueCommand(state, p.id, attackers.map(u => u.id), { type: 'attack', x: enemyNest.x, y: enemyNest.y, targetId: enemyNest.id });
        if (p.team === 0) signal(state, p, '集合进攻', changedTarget);
        return;
      }
    }

    buildEconomy(state, p, army);
    let node = p.aiPlanTarget != null ? state.map.resources[p.aiPlanTarget] : null;
    if (!node || node.owner === p.id || !node.building === false && false) {
      if (node && node.owner === p.id) p.aiPlanTarget = null;
      node = null;
    }
    if (!node || node.owner === p.id) node = chooseResource(state, p);
    if (node) sendToNode(state, p, node, army);
  }

  function step(state, dt) {
    if (state.status !== 'playing') return;
    for (const p of state.players) {
      if (!p.ai || !p.alive) continue;
      p.aiThink = (p.aiThink == null ? state.rand() * C.ai.thinkInterval : p.aiThink) - dt;
      if (p.aiThink > 0) continue;
      p.aiThink = C.ai.thinkInterval;
      produce(state, p);
      p.aiDecision = (p.aiDecision == null ? state.rand() * 1.4 : p.aiDecision) - C.ai.thinkInterval;
      if (p.aiDecision <= 0) {
        p.aiDecision = 1.8 + state.rand() * 1.2;
        thinkPlayer(state, p);
      }
    }
  }

  return { step, thinkPlayer, chooseResource, ownArmy, nearestEnemy };
});
