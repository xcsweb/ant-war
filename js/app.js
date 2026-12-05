/* H5 应用层：菜单、HUD、主循环与调试接口。 */
(function (global) {
  'use strict';
  const R = global.AntRules, AI = global.AntAI, Renderer = global.AntRenderer, Input = global.AntInput;
  const C = R.C;
  const $ = id => document.getElementById(id);

  class GameApp {
    constructor() {
      this.state = R.createState({ seed: 20261205 });
      this.renderer = new Renderer($('game'));
      this.renderer.setState(this.state);
      this.audio = new global.AntAudio(global.localStorage);
      this.input = new Input($('game'), this.renderer, {
        getState: () => this.state,
        getPlayerId: () => 0,
        onWorldTap: (w, p) => this.worldTap(w, p),
        onSelectUnit: id => this.selectUnits([id], false),
        onBoxSelect: (rect, info) => this.boxSelect(rect, info),
        onLongPress: () => this.toast('已进入框选，拖动后松开'),
        onCamera: () => { this.uiDirty = true; },
        onKey: e => this.key(e)
      });
      this.selected = new Set();
      this.selectedNode = null;
      this.paused = false;
      this.mode = 'menu';
      this.accumulator = 0;
      this.lastTime = performance.now();
      this.uiTimer = 0;
      this.toastTimer = 0;
      this.resultShown = false;
      this.uiDirty = true;
      this.bindUI();
      this.buildTrainButtons();
      this.renderer.focusPlayer(0);
      this.selectNest(0);
      this.resizeHUD();
      global.addEventListener('resize', () => this.resizeHUD());
      this.loop = this.loop.bind(this);
      requestAnimationFrame(this.loop);
      global.__antWar = this.debugApi();
      global.__gameReady = true;
    }

    resizeHUD() {
      const scale = Math.min(innerWidth / 390, innerHeight / 844);
      const stageW = 390 * scale, stageH = 844 * scale;
      const padTop = Math.max(0, (innerHeight - stageH) / 2);
      const padBottom = padTop;
      document.documentElement.style.setProperty('--safe-top', (8 + padTop / scale * .15) + 'px');
      document.documentElement.style.setProperty('--safe-bottom', (6 + padBottom / scale * .08) + 'px');
    }

    bindUI() {
      $('btn-start').onclick = () => this.start();
      $('btn-help-menu').onclick = () => this.showHelp('menu');
      $('btn-help-pause').onclick = () => this.showHelp('pause');
      $('btn-close-help').onclick = () => this.closeHelp();
      $('btn-pause').onclick = () => this.pause();
      $('btn-resume').onclick = () => this.resume();
      $('btn-restart-pause').onclick = () => this.start();
      $('btn-menu-pause').onclick = () => this.backMenu();
      $('btn-again').onclick = () => this.start();
      $('btn-menu-result').onclick = () => this.backMenu();
      $('btn-all').onclick = () => {
        this.audio.unlock(); this.audio.beep('click');
        const ids = R.allOwnIds(this.state, 0);
        this.selectUnits(ids, true);
        this.toast(`已选中 ${ids.length} 只蚂蚁`);
      };
      $('btn-box').onclick = () => {
        this.input.boxMode = !this.input.boxMode;
        $('btn-box').classList.toggle('active', this.input.boxMode);
        this.toast(this.input.boxMode ? '框选模式：拖动屏幕选择蚂蚁' : '已切换为拖地图模式');
      };
      $('close-tutorial').onclick = () => {
        $('tutorial').classList.add('hidden');
        try { localStorage.setItem('ant-war-tutorial', '1'); } catch (e) {}
      };
      $('zoom-in').onclick = () => this.renderer.zoomAt(1.15);
      $('zoom-out').onclick = () => this.renderer.zoomAt(1 / 1.15);
      $('focus-home').onclick = () => { this.renderer.focusPlayer(0); this.selectNest(0); };
      const updateMute = () => { $('btn-mute').textContent = this.audio.muted ? '×' : '♪'; $('btn-mute').classList.toggle('active', this.audio.muted); $('btn-mute').setAttribute('aria-pressed', String(this.audio.muted)); };
      $('btn-mute').onclick = () => { this.audio.unlock(); this.audio.toggle(); updateMute(); };
      updateMute();
      this.topHTML();
    }

    unitSVG(type, color) {
      const def = C.units[type];
      const feature = type === 'medic' ? '<path d="M15 5h4v5h5v4h-5v5h-4v-5h-5v-4h5z" fill="#effff8"/>' :
        type === 'bomber' ? '<circle cx="25" cy="7" r="4" fill="#ffdf58"/><path d="M22 10q5-8 8-4" stroke="#42251d" stroke-width="2" fill="none"/>' :
        type === 'major' ? '<path d="M7 10L2 5M25 10l5-5" stroke="#fff1c4" stroke-width="3" stroke-linecap="round"/>' :
        type === 'archer' ? '<path d="M28 8q9 9 0 18" stroke="#d9f5a2" stroke-width="2" fill="none"/>' :
        type === 'acid' ? '<circle cx="16" cy="27" r="5" fill="#d9ff72"/>' : '';
      return `<svg viewBox="0 0 32 34" aria-hidden="true"><g stroke="#2b1c25" stroke-width="1.7" stroke-linecap="round"><path d="M10 17l-6 5M10 21l-6 3M22 17l6 5M22 21l6 3M11 12L5 8M21 12l6-4" fill="none"/></g><ellipse cx="16" cy="25" rx="8" ry="8" fill="${color}" stroke="#2b1c25" stroke-width="2"/><circle cx="16" cy="16" r="6" fill="#704637" stroke="#2b1c25" stroke-width="2"/><circle cx="16" cy="9" r="${type === 'major' ? 9 : 7}" fill="${def.color}" stroke="#2b1c25" stroke-width="2"/><circle cx="13" cy="8" r="1.8" fill="#fff"/><circle cx="19" cy="8" r="1.8" fill="#fff"/>${feature}</svg>`;
    }

    buildTrainButtons() {
      const grid = $('train-grid');
      grid.innerHTML = '';
      for (const type of R.UNIT_TYPES) {
        const d = C.units[type];
        const b = document.createElement('button');
        b.className = 'unit-btn'; b.dataset.type = type;
        b.innerHTML = `<span class="unit-pop">${d.pop}人口</span><span class="unit-portrait">${this.unitSVG(type, '#54d7c3')}</span><span class="unit-name">${d.name}</span><span class="unit-cost">◈ ${d.cost}</span>`;
        b.title = d.desc;
        b.onclick = () => {
          this.audio.unlock();
          const result = R.train(this.state, 0, type);
          if (!result.ok) this.toast(result.reason);
          else { this.audio.beep('click'); this.uiDirty = true; }
        };
        grid.appendChild(b);
      }
    }

    topHTML() {
      for (const team of [0, 1]) {
        const el = $('team-' + (team === 0 ? 'blue' : 'red'));
        el.innerHTML = '';
        this.state.players.filter(p => p.team === team).forEach(p => {
          const n = this.state.nests[p.id];
          const chip = document.createElement('div'); chip.className = 'player-chip'; chip.dataset.player = p.id;
          chip.style.setProperty('--pc', p.color);
          chip.innerHTML = `<div class="pc-top"><i class="pc-dot"></i><span class="pc-name">${p.id === 0 ? '你' : p.name}</span>${p.ai ? '<span class="pc-ai">AI</span>' : ''}</div><div class="pc-hp"><i style="width:${Math.max(0, n.hp / n.maxHp * 100)}%"></i></div>`;
          chip.onclick = (event) => { event.stopPropagation(); if (n.alive) { this.renderer.focus(n.x, n.y); this.selectNest(n.playerId); } };
          el.appendChild(chip);
        });
      }
    }

    start() {
      this.audio.unlock();
      const seed = 20261205 + Math.floor(Math.random() * 100000);
      this.state = R.createState({ seed });
      this.renderer.setState(this.state);
      this.selected.clear(); this.syncSelection(); this.selectedNode = null; this.paused = false; this.mode = 'playing';
      this.resultShown = false; this.accumulator = 0; this.lastTime = performance.now();
      this.input.enabled = true; this.input.reset();
      $('help-modal').classList.add('hidden'); $('tutorial').classList.add('hidden');
      $('menu').classList.add('hidden'); $('result-modal').classList.add('hidden'); $('pause-modal').classList.add('hidden');
      this.setHUD(true);
      this.renderer.camera.zoom = C.input.defaultZoom;
      this.renderer.focusPlayer(0);
      this.selectNest(0);
      this.topHTML();
      try { if (!localStorage.getItem('ant-war-tutorial')) $('tutorial').classList.remove('hidden'); } catch (e) { $('tutorial').classList.remove('hidden'); }
      this.toast('先抢占附近蜜露点，再爆兵进攻');
      this.uiDirty = true;
    }

    backMenu() {
      this.mode = 'menu'; this.paused = false;
      $('pause-modal').classList.add('hidden'); $('result-modal').classList.add('hidden'); $('help-modal').classList.add('hidden');
      $('menu').classList.remove('hidden'); this.setHUD(false);
      this.state = R.createState({ seed: 20261205 }); this.renderer.setState(this.state);
      this.selected.clear(); this.syncSelection(); this.selectedNode = null;
    }

    setHUD(show) {
      ['top-hud', 'economy', 'right-tools', 'army-tools', 'bottom-panel'].forEach(id => $(id).classList.toggle('hidden', !show));
      if (!show) { $('tutorial').classList.add('hidden'); $('frenzy-banner').classList.add('hidden'); }
    }

    pause() {
      if (this.mode !== 'playing' || this.state.status !== 'playing') return;
      this.paused = true; this.input.enabled = false; this.input.reset();
      $('pause-modal').classList.remove('hidden');
    }
    resume() {
      if (this.mode !== 'playing') return;
      this.paused = false; this.input.enabled = true; this.lastTime = performance.now();
      $('pause-modal').classList.add('hidden'); $('help-modal').classList.add('hidden');
    }
    showHelp(from) {
      this.helpFrom = from;
      if (from === 'pause') { this.paused = true; this.input.enabled = false; $('pause-modal').classList.add('hidden'); }
      $('help-modal').classList.remove('hidden');
    }
    closeHelp() {
      $('help-modal').classList.add('hidden');
      if (this.helpFrom === 'pause') $('pause-modal').classList.remove('hidden');
    }

    key(e) {
      if (this.mode !== 'playing') return;
      if (e.code === 'Space') { e.preventDefault(); this.paused ? this.resume() : this.pause(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); this.selectUnits(R.allOwnIds(this.state, 0), true); }
      if (e.key === 'Escape') { this.input.boxMode = false; $('btn-box').classList.remove('active'); this.selected.clear(); this.syncSelection(); this.selectedNode = null; this.uiDirty = true; }
      const pan = 28;
      if (e.key === 'ArrowLeft' || e.key === 'a') this.renderer.pan(pan, 0);
      if (e.key === 'ArrowRight' || e.key === 'd') this.renderer.pan(-pan, 0);
      if (e.key === 'ArrowUp' || e.key === 'w') this.renderer.pan(0, pan);
      if (e.key === 'ArrowDown' || e.key === 's') this.renderer.pan(0, -pan);
    }

    toast(text, duration) {
      const el = $('toast'); el.textContent = text; el.classList.remove('hidden');
      this.toastTimer = duration || 1.8;
    }

    syncSelection() { this.renderer.selected = new Set(this.selected); }
    selectUnits(ids, feedback) {
      this.selected = new Set(ids); this.selectedNode = null; this.selectedNest = null; this.syncSelection(); this.uiDirty = true;
      if (feedback) this.audio.beep('click');
    }
    selectNest(id) {
      this.selected.clear(); this.syncSelection(); this.selectedNode = null; this.selectedNest = id == null ? 0 : id; this.uiDirty = true;
    }
    selectNode(id) {
      this.selected.clear(); this.syncSelection(); this.selectedNest = null; this.selectedNode = id; this.uiDirty = true;
    }
    boxSelect(rect, info) {
      if (info.tiny && !info.longPress) return;
      const ids = [];
      for (const u of this.state.units) {
        if (!u.alive || u.playerId !== 0) continue;
        if (u.x >= rect.left && u.x <= rect.right && u.y >= rect.top && u.y <= rect.bottom) ids.push(u.id);
      }
      this.selectUnits(ids, ids.length > 0);
      if (!ids.length) this.toast('框内没有己方蚂蚁');
      this.input.boxMode = false; $('btn-box').classList.remove('active');
    }

    findTarget(w) {
      let best = null, bd = 42 * 42;
      for (const u of this.state.units) {
        if (!u.alive || u.playerId === 0) continue;
        const d = (u.x - w.x) ** 2 + (u.y - w.y) ** 2; if (d < bd) { bd = d; best = u; }
      }
      for (const n of this.state.nests) {
        if (!n.alive) continue;
        const d = (n.x - w.x) ** 2 + (n.y - w.y) ** 2; if (d < (n.radius + 20) ** 2 && d < bd + 5000) best = n;
      }
      for (const node of this.state.map.resources) {
        const b = node.building;
        if (b && b.alive) {
          const d = (b.x - w.x) ** 2 + (b.y - w.y) ** 2; if (d < 45 ** 2) best = b;
        }
      }
      return best;
    }

    worldTap(w) {
      if (this.mode !== 'playing' || this.paused || this.state.status !== 'playing') return;
      const own = this.state.units.find(u => u.alive && u.playerId === 0 && Math.hypot(u.x - w.x, u.y - w.y) < 26);
      if (own) { this.selectUnits([own.id], true); return; }
      const target = this.findTarget(w);
      if (this.selected.size) {
        const ids = Array.from(this.selected).filter(id => R.getTarget(this.state, id));
        if (!ids.length) { this.selected.clear(); this.syncSelection(); this.toast('选中的蚂蚁已阵亡'); return; }
        const enemyTarget = target && target.playerId != null && this.state.players[target.playerId].team !== 0 ? target : null;
        const result = R.issueCommand(this.state, 0, ids, { type: enemyTarget ? 'attack' : 'move', x: w.x, y: w.y, targetId: enemyTarget ? enemyTarget.id : null });
        if (result.ok) {
          this.audio.unlock(); this.audio.beep('command');
          this.renderer.markers.push({ x: result.x, y: result.y, life: .85, max: .85, type: enemyTarget ? 'attack' : 'move' });
          this.toast(`${result.accepted} 只蚂蚁${enemyTarget ? '发起攻击' : '移动'}`);
        } else this.toast(result.reason);
        return;
      }
      let node = null, nd = 65 * 65;
      for (const n of this.state.map.resources) {
        const d = (n.x - w.x) ** 2 + (n.y - w.y) ** 2; if (d < nd) { nd = d; node = n; }
      }
      if (node) { this.selectNode(node.id); this.audio.beep('click'); return; }
      const nest = this.state.nests.find(n => Math.hypot(n.x - w.x, n.y - w.y) < n.radius + 24);
      if (nest) { this.selectNest(nest.playerId); this.renderer.focus(nest.x, nest.y); return; }
    }

    updateUI(dt) {
      const p = this.state.players[0];
      $('honey').textContent = Math.floor(p.honey);
      $('income').textContent = `+${(C.match.baseIncomePerSecond + this.state.map.resources.filter(n => n.owner === 0).reduce((s, n) => s + C.match.resourceIncomePerSecond + (n.building && n.building.type === 'ranch' && n.building.complete ? C.match.ranchIncomePerSecond : 0), 0)).toFixed(1)}/秒`;
      $('pop').textContent = `${p.pop}/${p.popCap}`;
      $('pop').style.color = p.pop >= p.popCap ? '#ff8b82' : '#fff3c4';
      const t = Math.floor(this.state.time);
      $('match-clock').textContent = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
      document.querySelectorAll('.player-chip').forEach(chip => {
        const id = Number(chip.dataset.player), n = this.state.nests[id];
        chip.classList.toggle('dead', !n.alive);
        const bar = chip.querySelector('.pc-hp i'); if (bar) bar.style.width = Math.max(0, n.hp / n.maxHp * 100) + '%';
      });
      document.querySelectorAll('.unit-btn').forEach(b => {
        const d = C.units[b.dataset.type];
        const noPop = p.pop + d.pop > p.popCap, noMoney = p.honey < d.cost;
        b.disabled = noPop || noMoney || p.trainQueue.length >= 5 || !p.alive;
        b.classList.toggle('unavailable', b.disabled);
        b.title = noPop ? '人口不足，升级蚁巢' : noMoney ? '蜜露不足' : d.desc;
      });
      const q = p.trainQueue;
      $('queue-line').textContent = q.length ? q.map(x => `${C.units[x.type].name} ${Math.ceil(x.remaining)}s`).join(' · ') : (p.upgradeRemaining > 0 ? `蚁巢升级中 ${Math.ceil(p.upgradeRemaining)}s` : '生产队列空 · 点击兵种训练');

      const summaryTitle = $('selection-title'), detail = $('selection-detail'), count = $('selection-count');
      const context = $('context-actions');
      context.innerHTML = '';
      let showTrain = false;
      if (this.selected.size) {
        showTrain = p.alive;
        const alive = this.state.units.filter(u => u.alive && this.selected.has(u.id));
        const counts = {}; alive.forEach(u => counts[u.type] = (counts[u.type] || 0) + 1);
        summaryTitle.textContent = `选中 ${alive.length} 只蚂蚁`;
        detail.textContent = Object.keys(counts).map(t => `${C.units[t].name}×${counts[t]}`).join(' · ') || '已阵亡';
        count.textContent = alive.length;
        context.classList.remove('hidden');
        this.contextButton(context, '集合回巢', '撤回己方蚁后巢', () => {
          const n = this.state.nests[0];
          R.issueCommand(this.state, 0, alive.map(u => u.id), { type: 'retreat', x: n.x, y: n.y });
          this.toast('正在撤回蚁后巢');
        });
        this.contextButton(context, '进攻最近目标', '向当前位置附近推进', () => {
          if (!alive.length) return;
          let target = null, bd = Infinity;
          for (const u of this.state.units) {
            if (!u.alive || u.playerId === 0) continue;
            const d = (u.x - alive[0].x) ** 2 + (u.y - alive[0].y) ** 2; if (d < bd) { bd = d; target = u; }
          }
          if (!target) { this.toast('附近没有敌军，可点击小地图寻找'); return; }
          R.issueCommand(this.state, 0, alive.map(u => u.id), { type: 'attack', x: target.x, y: target.y, targetId: target.id });
        });
        this.contextButton(context, '取消选择', '查看蚁巢生产', () => this.selectNest(0));
      } else if (this.selectedNode != null) {
        showTrain = p.alive;
        const n = this.state.map.resources[this.selectedNode];
        const owner = n.owner >= 0 ? this.state.players[n.owner].name : '中立';
        summaryTitle.textContent = `${n.kind === 'rich' ? '富蜜资源点' : '蜜露丛'} · ${owner}`;
        detail.textContent = n.capture ? `占领中 ${Math.floor(n.capture.progress / C.match.captureSeconds * 100)}%` : `产出 +${(C.match.resourceIncomePerSecond).toFixed(1)}/秒 · 每个点可建一个建筑`;
        count.textContent = n.owner === 0 ? '我方' : n.owner < 0 ? '中立' : '敌方';
        context.classList.remove('hidden');
        if (n.owner === 0) {
          if (!n.building) {
            this.contextButton(context, `${C.build.ranch.name} · ${C.match.ranchCost}`, C.build.ranch.desc, () => this.build(n.id, 'ranch'));
            this.contextButton(context, `酸液塔 · ${C.match.towerCost}`, '自动防守', () => this.build(n.id, 'tower'));
          } else if (n.building.type === 'tower' && n.building.complete && !n.building.tier) {
            this.contextButton(context, `哨塔升级 · ${C.match.towerUpgradeCost}`, '提升生命与伤害', () => this.upgradeTower(n.id));
          }
          this.contextButton(context, '定位此处', '镜头移到资源点', () => this.renderer.focus(n.x, n.y));
        } else {
          this.contextButton(context, '派兵占领', '先清空守军再停留', () => this.attackNode(n));
          this.contextButton(context, '定位此处', '查看战场', () => this.renderer.focus(n.x, n.y));
        }
        this.contextButton(context, '返回蚁巢', '生产蚂蚁', () => this.selectNest(0));
      } else {
        const n = this.state.nests[this.selectedNest || 0];
        const np = this.state.players[n.playerId];
        summaryTitle.textContent = `${np.name}的蚁后巢${n.playerId === 0 ? '' : '（观战）'}`;
        detail.textContent = n.alive ? `巢血 ${Math.ceil(n.hp)} / ${n.maxHp} · 人口 ${np.pop}/${np.popCap}` : '这座蚁后巢已失守';
        count.textContent = np.team === 0 ? '蓝方' : '红方';
        showTrain = n.playerId === 0 && n.alive;
        context.classList.remove('hidden');
        if (n.playerId === 0) {
          this.contextButton(context, np.nestUpgrade ? '蚁巢已扩建' : `扩建蚁巢 · ${C.match.nestUpgradeCost}`, np.nestUpgrade ? `人口 ${np.popCap} · 行军 +15%` : `人口 ${C.match.upgradedPopCap} · 行军 +15%`, () => {
            const r = R.upgradeNest(this.state, 0); if (!r.ok) this.toast(r.reason); else this.audio.beep('build');
          }, np.nestUpgrade || np.upgradeRemaining > 0);
          this.contextButton(context, '全选蚁群', `${R.allOwnIds(this.state, 0).length} 只可指挥`, () => { const ids = R.allOwnIds(this.state, 0); this.selectUnits(ids, true); });
          this.contextButton(context, '回到巢区', '镜头定位', () => this.renderer.focus(n.x, n.y));
        } else {
          this.contextButton(context, '定位巢穴', '查看前线', () => this.renderer.focus(n.x, n.y));
        }
      }
      $('train-grid').classList.toggle('hidden', !showTrain);
      $('queue-line').classList.toggle('hidden', !showTrain);
    }

    contextButton(parent, title, sub, fn, disabled) {
      const b = document.createElement('button'); b.innerHTML = `${title}<small>${sub}</small>`; b.disabled = !!disabled; b.onclick = fn; parent.appendChild(b);
    }

    build(nodeId, type) {
      const r = R.buildAt(this.state, 0, nodeId, type);
      if (!r.ok) this.toast(r.reason); else { this.toast(type === 'tower' ? '酸液哨塔开始建造' : '蚜虫牧场开始建造'); this.audio.beep('build'); }
      this.uiDirty = true;
    }
    upgradeTower(nodeId) {
      const r = R.upgradeTower(this.state, 0, nodeId); if (!r.ok) this.toast(r.reason); else this.toast('哨塔已升级');
    }
    attackNode(n) {
      const ids = this.selected.size ? Array.from(this.selected) : R.allOwnIds(this.state, 0).slice(0, 24);
      if (!ids.length) { this.toast('还没有蚂蚁，先在蚁后巢生产'); return; }
      const r = R.issueCommand(this.state, 0, ids, { type: 'attack', x: n.x, y: n.y });
      if (r.ok) this.toast('部队已出发，清除守军后自动占领');
    }

    handleEvents(events) {
      this.audio.events(events);
      this.renderer.addEvents(events);
      for (const e of events) {
        if (e.type === 'resource-captured' && e.playerId === 0) this.toast('占领蜜露点 · 获得首次奖励');
        if (e.type === 'nest-destroyed') {
          const p = this.state.players[e.playerId];
          this.toast(`${p.name}的蚁后巢被摧毁`, 2.6);
          if (e.playerId === 0) this.pause();
        }
        if (e.type === 'ai-signal' && e.playerId !== 0 && e.playerId < 3) {
          const el = document.createElement('div'); el.className = 'signal'; el.textContent = `${this.state.players[e.playerId].name}：${e.text}`;
          $('signals').appendChild(el); setTimeout(() => el.remove(), 4500);
        }
        if (e.type === 'frenzy') {
          $('frenzy-banner').classList.remove('hidden');
          setTimeout(() => $('frenzy-banner').classList.add('hidden'), 3500);
        }
        if (e.type === 'match-end') this.showResult();
      }
    }

    showResult() {
      if (this.resultShown) return;
      this.resultShown = true;
      const win = this.state.winnerTeam === 0;
      $('result-kicker').textContent = win ? '蓝方获胜 · 三巢破敌' : '红方获胜 · 蓝方三巢失守';
      $('result-title').textContent = win ? '蚁群万岁！' : '防线告破';
      $('result-sub').textContent = `战斗 ${Math.floor(this.state.time / 60)} 分 ${Math.floor(this.state.time % 60)} 秒 · ${this.state.endReason === 'team-nests-destroyed' ? '敌方三座蚁后巢全部被毁' : '战斗结束'}`;
      const list = $('result-players'); list.innerHTML = '';
      this.state.players.forEach(p => {
        const n = this.state.nests[p.id];
        const d = document.createElement('div'); d.className = 'result-player' + (n.alive ? '' : ' dead');
        d.innerHTML = `${p.team === 0 ? '蓝' : '红'} · ${p.name}<small>${n.alive ? `巢血 ${Math.ceil(n.hp)}` : '蚁后巢失守'} · 摧毁 ${this.state.stats.nestsDestroyed[p.id] || 0}</small>`;
        list.appendChild(d);
      });
      const kills = this.state.stats.kills[0] || 0, caps = this.state.stats.resourcesCaptured[0] || 0;
      const nests = this.state.stats.nestsDestroyed[0] || 0;
      const buildings = (this.state.stats.buildingsDestroyed && this.state.stats.buildingsDestroyed[0]) || 0;
      $('result-stats').innerHTML = `<div><b>${kills}</b><span>你的击杀</span></div><div><b>${caps}</b><span>占领资源点</span></div><div><b>${nests}</b><span>摧毁蚁后巢</span></div><div><b>${buildings}</b><span>摧毁建筑</span></div><div><b>${this.state.units.filter(u => u.alive && u.playerId === 0).length}</b><span>幸存蚂蚁</span></div>`;
      setTimeout(() => { if (this.mode === 'playing') $('result-modal').classList.remove('hidden'); }, 800);
    }

    loop(now) {
      const dt = Math.min(.1, (now - this.lastTime) / 1000 || 0); this.lastTime = now;
      if (this.mode === 'playing' && !this.paused) {
        this.accumulator += dt;
        const step = 1 / 30; let n = 0;
        while (this.accumulator >= step && n++ < 6) {
          AI.step(this.state, step);
          const events = R.tick(this.state, step);
          this.handleEvents(events);
          this.accumulator -= step;
        }
      }
      this.renderer.frame(dt);
      this.renderer.lowDetail = this.renderer.samples.length > 8 && this.renderer.fps < 38;
      this.renderer.draw();
      this.uiTimer += dt;
      if (this.mode === 'playing' && this.uiTimer > .12) { this.updateUI(dt); this.uiTimer = 0; }
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) $('toast').classList.add('hidden');
      if (now - (this.lastMapDraw || 0) > 140) { this.renderer.drawMinimap($('minimap')); this.lastMapDraw = now; }
      requestAnimationFrame(this.loop);
    }

    debugApi() {
      const app = this;
      return {
        ready: true,
        get state() { return app.state; },
        get renderer() { return app.renderer; },
        get input() { return app.input; },
        get paused() { return app.paused; },
        get mode() { return app.mode; },
        get selected() { return Array.from(app.selected); },
        get selectedNest() { return app.selectedNest; },
        get audio() { return app.audio; },
        R, AI, C,
        finish: (winnerTeam, reason) => { app.finish(winnerTeam, reason); app.showResult(); },
        snapshot: () => R.snapshot(this.state),
        start: () => this.start(),
        pause: () => this.pause(),
        resume: () => this.resume(),
        selectAll: () => { this.selectUnits(R.allOwnIds(this.state, 0), true); return this.selected.size; },
        select: ids => this.selectUnits(ids, false),
        selectNest: id => this.selectNest(id),
        selectNode: id => this.selectNode(id),
        updateUI: () => this.updateUI(0),
        command: (x, y, targetId) => {
          const ids = this.selected.size ? Array.from(this.selected) : R.allOwnIds(this.state, 0);
          return R.issueCommand(this.state, 0, ids, { type: 'attack', x, y, targetId });
        },
        step: seconds => {
          const count = Math.round(seconds * 30);
          for (let i = 0; i < count; i++) { AI.step(this.state, 1 / 30); this.handleEvents(R.tick(this.state, 1 / 30)); }
          this.updateUI(0);
          return R.snapshot(this.state);
        },
        spawn: (playerId, type, x, y, count) => {
          const out = [];
          for (let i = 0; i < (count || 1); i++) {
            const u = R.spawnUnit(this.state, playerId, type || 'soldier', false);
            if (u && x != null) { u.x = x + (i % 6) * 24; u.y = y + Math.floor(i / 6) * 24; }
            if (u) out.push(u.id);
          }
          return out;
        },
        focus: (x, y) => this.renderer.focus(x, y, true),
        screenToWorld: (x, y) => this.renderer.screenToWorld(x, y),
        worldToScreen: (x, y) => this.renderer.worldToScreen(x, y),
        finish: () => { R.destroyNestForTest(this.state, 3, 0); R.destroyNestForTest(this.state, 4, 0); R.destroyNestForTest(this.state, 5, 0); this.showResult(); this.updateUI(0); return this.state.status; },
        version: 'ant-war-demo-v1'
      };
    }
  }

  global.addEventListener('DOMContentLoaded', () => new GameApp());
})(typeof globalThis !== 'undefined' ? globalThis : this);
