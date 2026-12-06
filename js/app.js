/* H5 控制器：真实视口、单一上下文托盘、三兵种与蚁巢成长。 */
(function () {
  'use strict';
  const C = window.AntConfig, R = window.AntRules, AI = window.AntAI, Renderer = window.AntRenderer, Input = window.AntInput, Audio = window.AntAudio;
  const $ = id => document.getElementById(id);
  const TEAM = C.players.map(p => p.team);
  const AVATARS = C.factions.map(f => f.avatar);
  let state = null, renderer = null, input = null, audio = null;
  let running = false, paused = false, playerId = 0, last = 0, acc = 0, simTime = 0;
  let selected = new Set(), context = null, panelCollapsed = false, minimapOpen = false;
  let tutorialSeen = false, lastHud = 0, lastPanelKey = '', lastContextKey = '', resultShown = false;
  let digMode = false, digPreview = null;
  const SETTINGS_KEY = 'ant-war-single-unit-select';
  const settings = { singleUnitSelect: loadSingleUnitSelect() };

  function loadSingleUnitSelect() {
    try { return window.localStorage.getItem(SETTINGS_KEY) !== '0'; } catch (e) { return true; }
  }
  function saveSingleUnitSelect() {
    try { window.localStorage.setItem(SETTINGS_KEY, settings.singleUnitSelect ? '1' : '0'); } catch (e) {}
  }

  function resizeStage() {
    const w = Math.min(window.innerWidth, 520), h = window.innerHeight;
    const stage = $('stage');
    stage.style.width = w + 'px'; stage.style.height = h + 'px';
    if (renderer) renderer.resize();
  }

  function init() {
    let storage = null;
    try { storage = window.localStorage; } catch (e) {}
    audio = new Audio(storage);
    renderer = new Renderer($('game'), { onMinimap: handleMinimap });
    resizeStage();
    input = new Input($('game'), renderer, {
      getState: () => state, getPlayerId: () => playerId, hasSelection: () => selected.size > 0,
      isSingleSelected: id => selected.size === 1 && selected.has(id),
      onWorldTap: worldTap,
      onBoxSelect: (rect, meta) => boxSelect(rect, meta),
      onBoxMode: active => {
        $('btn-box').classList.toggle('active', active);
        $('btn-box').setAttribute('aria-pressed', active ? 'true' : 'false');
        $('btn-box').textContent = active ? '框选中' : '框选';
        syncCancelButton();
      },
      onBoxModeHint: () => toast('在地图上拖出矩形，松手选中；完成后自动退出框选'),
      onCamera: () => { if (minimapOpen) drawMinimap(); }
    });
    window.addEventListener('resize', resizeStage);
    window.addEventListener('orientationchange', () => setTimeout(resizeStage, 120));
    bindUi();
    resetGame(true);
    window.__gameReady = true;
    requestAnimationFrame(frame);
  }

  function bind(id, fn) {
    const el = typeof id === 'string' ? $(id) : id;
    if (!el) throw new Error('缺少界面元素: ' + id);
    el.addEventListener('pointerdown', e => e.stopPropagation());
    el.addEventListener('click', e => { e.stopPropagation(); audio.unlock(); fn(e); });
  }
  function bindUi() {
    bind('btn-start', startGame);
    bind('btn-help-menu', () => showHelp(true));
    bind('btn-help-pause', () => showHelp(true));
    bind('btn-close-help', closeHelp);
    bind('btn-pause', pauseGame);
    bind('btn-resume', resumeGame);
    bind('btn-restart-pause', () => resetGame(false));
    bind('btn-again', () => resetGame(false));
    bind('btn-menu-pause', backToMenu);
    bind('btn-menu-result', backToMenu);
    bind('btn-mute', () => {
      const muted = audio.toggleSfx();
      $('btn-mute').textContent = '音效：' + (muted ? '关' : '开');
      syncAudioButtons();
    });
    bind('btn-bgm', () => { audio.toggleBgm(); syncAudioButtons(); });
    bind('btn-sfx', () => { audio.toggleSfx(); syncAudioButtons(); });
    bind('btn-settings', () => setSettingsOpen($('settings-panel').classList.contains('hidden')));
    bind('btn-settings-close', () => setSettingsOpen(false));
    bind('btn-help-game', () => { setSettingsOpen(false); showHelp(false); });
    bind('btn-single-select', toggleSingleUnitSelect);
    bind('btn-all', selectAll);
    bind('btn-box', () => {
      input.toggleBoxMode();
      if (input.boxMode) { setDigMode(false); dismissTutorial(); }
      setSettingsOpen(false);
    });
    bind('btn-dig', () => { setDigMode(!digMode); setSettingsOpen(false); });
    bind('btn-cancel', cancelSelection);
    bind('selection-summary', togglePanel);
    bind('focus-home', () => focusSource(state && state.nests[playerId], true));
    bind('btn-minimap', () => {
      minimapOpen = !minimapOpen;
      $('minimap').classList.toggle('hidden', !minimapOpen);
      $('btn-minimap').textContent = minimapOpen ? '收起小地图' : '小地图';
      $('btn-minimap').setAttribute('aria-pressed', minimapOpen ? 'true' : 'false');
      $('btn-minimap').setAttribute('aria-label', minimapOpen ? '收起小地图' : '展开小地图');
      setSettingsOpen(false);
      drawMinimap();
    });
    bind('panel-collapse', () => setPanelCollapsed(!panelCollapsed));
    bind('btn-upgrade', upgradeSelected);
    bind('close-tutorial', () => { $('tutorial').classList.add('hidden'); tutorialSeen = true; });
    $('team-blue').addEventListener('click', chipFocus);
    $('team-red').addEventListener('click', chipFocus);
    document.addEventListener('visibilitychange', () => { if (document.hidden && running && !paused && state && !state.ended) pauseGame(); });
  }

  function setSettingsOpen(open) {
    const panel = $('settings-panel');
    panel.classList.toggle('hidden', !open);
    $('btn-settings').setAttribute('aria-expanded', open ? 'true' : 'false');
    $('btn-settings').textContent = open ? '收起' : '更多';
    if (open && minimapOpen) {
      minimapOpen = false;
      $('minimap').classList.add('hidden');
      $('btn-minimap').textContent = '小地图';
      $('btn-minimap').setAttribute('aria-pressed', 'false');
      $('btn-minimap').setAttribute('aria-label', '展开小地图');
    }
  }
  function syncSingleSelect() {
    const on = settings.singleUnitSelect;
    $('btn-single-select').setAttribute('aria-checked', on ? 'true' : 'false');
    $('single-select-state').textContent = on ? '开' : '关';
    $('btn-single-select').setAttribute('aria-label', '单点选蚁：' + (on ? '开，点击关闭' : '关，点击开启'));
  }
  function toggleSingleUnitSelect() {
    settings.singleUnitSelect = !settings.singleUnitSelect;
    saveSingleUnitSelect(); syncSingleSelect();
    toast(settings.singleUnitSelect ? '已开启单点选蚁；交互目标仍优先' : '已关闭单点选蚁；仍可框选或全军选择');
  }

  function chipFocus(e) {
    const chip = e.target.closest('.player-chip'); if (!chip || !state) return;
    const n = state.nests[Number(chip.dataset.player)]; if (n) renderer.focus(n.x, n.y, false, .38);
  }

  function resetGame(toMenu) {
    state = R.createState({ seed: (Date.now() % 100000) + Math.floor(Math.random() * 999) });
    selected = new Set(); context = null; panelCollapsed = false; paused = false; running = !toMenu; simTime = 0; acc = 0; lastPanelKey = ''; lastContextKey = ''; resultShown = false;
    digMode = false; digPreview = null;
    setSettingsOpen(false);
    minimapOpen = false;
    $('minimap').classList.add('hidden');
    $('btn-minimap').textContent = '小地图';
    $('btn-minimap').setAttribute('aria-pressed', 'false');
    syncSingleSelect();
    renderer.setState(state);
    renderer.selected = selected;
    renderer.events = [];
    $('menu').classList.toggle('hidden', !toMenu);
    $('pause-modal').classList.add('hidden'); $('result-modal').classList.add('hidden'); $('help-modal').classList.add('hidden');
    $('bottom-panel').classList.add('hidden'); $('army-tools').classList.toggle('hidden', toMenu);
    setPanelCollapsed(false);
    syncAudioButtons();
    if (input) input.setBoxMode(false);
    if (!toMenu && running) audio.startBgm(); else audio.pauseBgm();
    const inGameHud = !toMenu;
    ['top-hud', 'economy', 'right-tools'].forEach(id => $(id).classList.toggle('hidden', !inGameHud));
    $('tutorial').classList.toggle('hidden', toMenu || tutorialSeen);
    if (input) { input.enabled = inGameHud; input.cancel(); }
    if (!toMenu) {
      renderer.camera = { x: state.nests[playerId].x, y: state.nests[playerId].y - 260, zoom: mobileZoom() };
      renderer.clampCamera();
      selectNest(state.nests[playerId]);
      toast('占领蜜露点，再到圆形基座建小蚁巢');
    }
    updateHud(true);
  }

  function mobileZoom() {
    const h = renderer ? renderer.H : window.innerHeight;
    return Math.max(.48, Math.min(.68, h / 1250));
  }

  function syncAudioButtons() {
    $('btn-bgm').classList.toggle('off', audio.bgmMuted);
    $('btn-sfx').classList.toggle('off', audio.muted);
    $('btn-bgm').setAttribute('aria-pressed', audio.bgmMuted ? 'false' : 'true');
    $('btn-sfx').setAttribute('aria-pressed', audio.muted ? 'false' : 'true');
    $('btn-bgm').setAttribute('aria-label', '背景音乐：' + (audio.bgmMuted ? '关，点击开启' : '开，点击关闭'));
    $('btn-sfx').setAttribute('aria-label', '音效：' + (audio.muted ? '关，点击开启' : '开，点击关闭'));
    $('btn-mute').textContent = '音效：' + (audio.muted ? '关' : '开');
  }
  function startGame() { audio.unlock(); audio.startBgm(); resetGame(false); }
  function backToMenu() { running = false; audio.pauseBgm(); resetGame(true); }
  function pauseGame() { if (!running || paused || state.ended) return; paused = true; setSettingsOpen(false); audio.pauseBgm(); input.setBoxMode(false); input.cancel(); $('pause-modal').classList.remove('hidden'); }
  function resumeGame() { if (state.ended) return; paused = false; audio.startBgm(); $('pause-modal').classList.add('hidden'); input.enabled = true; last = performance.now(); }
  function showHelp(fromPause) { setSettingsOpen(false); $('help-modal').classList.remove('hidden'); $('help-modal').dataset.pause = fromPause ? '1' : '0'; }
  function closeHelp() { $('help-modal').classList.add('hidden'); }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(.1, (now - (last || now)) / 1000); last = now;
    if (running && !paused && state && !state.ended) {
      acc += dt;
      while (acc >= 1 / 30) {
        const events = R.tick(state, 1 / 30);
        AI.step(state, 1 / 30);
        audio.events(events);
        handleEvents(events);
        simTime = state.time;
        renderer.addEvents(events);
        acc -= 1 / 30;
        if (state.ended) { showResult(events); break; }
      }
    } else if (running && state && state.ended && !resultShown) {
      // 调试跳时或外部推进可能已取走 match-end 事件；以状态为准兜底显示。
      showResult([]);
    }
    if (renderer) { renderer.frame(dt); renderer.draw(); if (minimapOpen && now - lastHud > 120) drawMinimap(); }
    if (running && now - lastHud > 100) { updateHud(false); lastHud = now; }
  }

  function handleEvents(events) {
    for (const e of events) {
      if (e.type === 'resource-captured' && e.playerId === playerId) toast('蜜露点已占领 · 持续产蜜露');
      if (e.type === 'hive-captured') toast(e.playerId === playerId ? '虫巢已占领 · 可生产初/中阶蚁' : `${C.players[e.playerId].name}占领了虫巢`);
      if (e.type === 'build-complete' && e.playerId === playerId) toast('小蚁巢建成 · 可以出兵了');
      if (e.type === 'nest-upgraded' && e.playerId === playerId) toast(`${e.tier}级蚁巢完成 · 生命回满，新兵种解锁`);
      if (e.type === 'gate-opened' && e.playerId === playerId) toast('出口已打开');
      if (e.type === 'nest-destroyed') toast(`${C.players[e.playerId].name}主巢被摧毁`);
      if (e.type === 'match-end') setTimeout(() => showResult([]), 300);
    }
  }

  function toast(text) { const el = $('toast'); el.textContent = text; el.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add('hidden'), 2200); }

  function syncCancelButton() {
    const active = selected.size > 0;
    $('btn-cancel').classList.toggle('hidden', !active);
    $('btn-cancel').setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  function cancelSelection() {
    selected.clear(); context = null;
    if (input) input.setBoxMode(false);
    syncSelection(); syncCancelButton(); updateHud(true);
    toast('已取消选中');
  }
  function setPanelCollapsed(collapsed) {
    panelCollapsed = !!collapsed;
    $('bottom-panel').classList.toggle('collapsed', panelCollapsed);
    $('panel-collapse').setAttribute('aria-label', panelCollapsed ? '展开面板' : '收起面板');
    $('panel-collapse').textContent = panelCollapsed ? '⌃' : '⌄';
    $('selection-summary').setAttribute('aria-expanded', panelCollapsed ? 'false' : 'true');
    $('army-tools').classList.toggle('panel-collapsed', panelCollapsed);
  }
  function togglePanel() { setPanelCollapsed(!panelCollapsed); }
  function syncSelection() { if (renderer) renderer.selected = selected; }
  function dismissTutorial() { if (!tutorialSeen) { tutorialSeen = true; $('tutorial').classList.add('hidden'); } }
  function selectAll() {
    if (!state || state.ended) return;
    dismissTutorial();
    selected = new Set(R.allOwnIds(state, playerId)); context = null; setPanelCollapsed(false); syncSelection(); syncCancelButton(); updateHud(true); audio.beep('click');
    toast(`已选择 ${selected.size} 只蚂蚁 · 点地面移动，点敌人进攻`);
  }
  function selectNest(n) {
    if (!n) return;
    selected.clear(); context = { type: 'nest', id: n.id };
    setPanelCollapsed(false); syncSelection(); syncCancelButton(); updateHud(true);
  }
  function sourceFromContext() { return context && context.type === 'nest' ? R.sourceOf(state, context.id) : null; }

  function boxSelect(rect, meta) {
    if (!state) return;
    const ids = [];
    const left = rect.left ?? rect.x1, right = rect.right ?? rect.x2;
    const top = rect.top ?? rect.y1, bottom = rect.bottom ?? rect.y2;
    for (const u of state.units) if (u.alive && u.playerId === playerId && u.x >= left && u.x <= right && u.y >= top && u.y <= bottom) ids.push(u.id);
    if (!ids.length) toast('没有框到己方蚂蚁；点“全军”可直接选择全部');
    selected = new Set(ids.slice(0, C.match.maxSelection)); context = null; setPanelCollapsed(false); syncSelection(); syncCancelButton(); updateHud(true);
    if (ids.length) { audio.beep('click'); toast(`已框选 ${ids.length} 只 · 点地面移动，点敌人进攻`); }
  }

  function pickWorld(w, forCommand) {
    if (!state) return null;
    const near = (x, y, r) => Math.hypot(w.x - x, w.y - y) <= r;
    const unitAt = u => u.alive && near(u.x, u.y, (u.radius || 12) + 10);
    // 无选择时交互目标先于蚂蚁；有选择时保留原有命令目标顺序与语义。
    if (forCommand) {
      for (let i = state.units.length - 1; i >= 0; i--) {
        const u = state.units[i];
        if (u.playerId !== playerId && unitAt(u)) return u;
      }
      for (const h of state.map.hives || []) if (near(h.x, h.y, 66)) return h;
      for (const p of state.map.buildPads) if (p.frontierNest && near(p.x, p.y, 58)) return p.frontierNest;
      for (const r of state.map.resources) if (near(r.x, r.y, 56)) return r;
      for (const g of state.map.gates) if (near(g.x, g.y, 68)) return g;
      for (const p of state.map.buildPads) {
        const b = state.buildings.find(x => x.id === p.buildingId && x.alive);
        if (!b && !p.frontierNest && near(p.x, p.y, 48)) return p;
      }
    } else {
      for (const b of state.buildings) if (b.alive && near(b.x, b.y, b.radius + 14)) return b;
      for (const n of state.nests) if (n.alive && near(n.x, n.y, n.radius + 12)) return n;
      for (const h of state.map.hives || []) if (near(h.x, h.y, 66)) return h;
      for (const p of state.map.buildPads) if (p.frontierNest && near(p.x, p.y, 58)) return p.frontierNest;
      for (const g of state.map.gates) if (near(g.x, g.y, 68)) return g;
      for (const p of state.map.buildPads) {
        const b = state.buildings.find(x => x.id === p.buildingId && x.alive);
        if (!b && !p.frontierNest && near(p.x, p.y, 48)) return p;
      }
      for (const r of state.map.resources) if (near(r.x, r.y, 56)) return r;
    }
    for (let i = state.units.length - 1; i >= 0; i--) {
      const u = state.units[i];
      if (unitAt(u)) return u;
    }
    if (forCommand) {
      for (const b of state.buildings) if (b.alive && near(b.x, b.y, b.radius + 14)) return b;
      for (const n of state.nests) if (n.alive && near(n.x, n.y, n.radius + 12)) return n;
      for (const h of state.map.hives || []) if (near(h.x, h.y, 66)) return h;
      for (const p of state.map.buildPads) if (p.frontierNest && near(p.x, p.y, 58)) return p.frontierNest;
      for (const g of state.map.gates) if (near(g.x, g.y, 68)) return g;
      for (const p of state.map.buildPads) {
        const b = state.buildings.find(x => x.id === p.buildingId && x.alive);
        if (!b && !p.frontierNest && near(p.x, p.y, 48)) return p;
      }
      for (const r of state.map.resources) if (near(r.x, r.y, 56)) return r;
    }
    return null;
  }

  function setDigMode(active) {
    digMode = !!active;
    digPreview = null;
    if (digMode && input.boxMode) input.setBoxMode(false);
    $('btn-dig').classList.toggle('active', digMode);
    $('btn-dig').setAttribute('aria-pressed', digMode ? 'true' : 'false');
    $('btn-dig').textContent = digMode ? '取消凿门' : '凿门';
    if (renderer) renderer.digPreview = null;
    if (digMode) {
      context = { type: 'dig-help' };
      selected.clear();
      toast('点城墙选择位置；绿色可凿，红色不可凿');
    } else if (context && context.type === 'dig-help') context = null;
    syncSelection(); syncCancelButton(); updateHud(true);
  }

  function updateDigPreview(w) {
    const nearest = state.map.nearestWall(w.x, w.y, 105);
    const result = nearest ? R.previewGateAt(state, w.x, w.y, nearest.wall.id) : { ok: false, reason: '请点击城墙' };
    digPreview = result.ok ? result : { ...result, x: w.x, y: w.y, angle: nearest ? Math.atan2(nearest.wall.y2 - nearest.wall.y1, nearest.wall.x2 - nearest.wall.x1) : 0 };
    renderer.digPreview = digPreview;
    context = { type: 'dig-preview' };
    updateHud(true);
  }

  function confirmDig() {
    if (!digPreview || !digPreview.ok) { toast(digPreview && digPreview.reason || '请先选择有效墙点'); return; }
    const r = R.digGateAt(state, playerId, digPreview.x, digPreview.y, digPreview.wall.id);
    toast(r.ok ? `通道已开凿 · -${r.cost}蜜露` : r.reason);
    if (r.ok) {
      audio.beep('build');
      const gate = r.gate;
      setDigMode(false);
      context = { type: 'gate', id: gate.id };
      renderer.addMarker(gate.x, gate.y, 'build');
    }
    updateHud(true);
  }

  function worldTap(w, target) {
    if (!state || state.ended || paused) return;
    if (digMode) { updateDigPreview(w); return; }
    target = pickWorld(w, selected.size > 0);
    const ownSource = target && (target.kind === 'nest' || target.kind === 'building' || target.kind === 'hive' || target.kind === 'frontier') && target.playerId === playerId ? target : null;
    if (ownSource && !selected.size) { selectNest(ownSource); focusSource(ownSource, false); return; }
    if (ownSource && selected.size) { commandAt(w, null); return; }
    if (target && (target.entity === 'hive' || target.entity === 'frontier')) {
      if (selected.size) commandAt(w, target);
      else { context = { type: target.entity === 'frontier' ? 'frontier' : 'hive', id: target.id }; setPanelCollapsed(false); syncSelection(); syncCancelButton(); updateHud(true); }
      return;
    }
    if (target && (target.entity === 'resource' || target.entity === 'pad' || target.entity === 'gate')) {
      if (selected.size) { commandAt(w, target); return; }
      context = { type: target.entity, id: target.id };
      setPanelCollapsed(false); syncSelection(); syncCancelButton(); updateHud(true); return;
    }
    if (target && target.kind === 'nest') {
      if (selected.size) commandAt(w, target); else { context = { type: 'inspect', id: target.id }; selected.clear(); updateHud(true); }
      return;
    }
    if (target && target.kind === 'building' && target.playerId !== playerId) {
      if (selected.size) commandAt(w, target); else { context = { type: 'inspectBuilding', id: target.id }; selected.clear(); updateHud(true); }
      return;
    }
    if (target && target.kind === 'unit') {
      if (target.playerId === playerId) {
        // 已有选中部队时点己方蚂蚁下令；只有最终独立命中已选单体时再次点击才取消。
        if (selected.size === 1 && selected.has(target.id)) { cancelSelection(); return; }
        if (selected.size) commandAt(w, null);
        else if (settings.singleUnitSelect) {
          selected = new Set([target.id]); context = null; setPanelCollapsed(false); syncSelection(); syncCancelButton(); updateHud(true);
        } else {
          context = null; syncSelection(); syncCancelButton(); updateHud(true);
        }
        return;
      }
      if (selected.size) { commandAt(w, target); return; }
    }
    if (selected.size) commandAt(w, target);
    else { context = null; selected.clear(); syncSelection(); updateHud(true); }
  }

  function commandAt(w, target) {
    dismissTutorial();
    const ids = [...selected];
    const enemyResource = target && target.entity === 'resource' && target.owner >= 0 &&
      state.players[target.owner] && state.players[target.owner].team !== state.players[playerId].team;
    const attack = target && (target.kind === 'unit' || target.kind === 'nest' || target.kind === 'building' || enemyResource);
    const type = target && (target.entity === 'resource' && !enemyResource || target.entity === 'hive' || target.entity === 'frontier') ? 'capture' : attack ? 'attack' : 'move';
    const r = R.issueCommand(state, playerId, ids, { x: w.x, y: w.y, targetId: target ? R.targetRef(target) : null, type });
    if (!r.ok) toast(r.reason || '无法到达'); else audio.beep('command');
    renderer.addMarker(w.x, w.y, attack ? 'attack' : 'move');
  }

  function focusSource(s, immediate) {
    if (!s || !renderer) return;
    renderer.focus(s.x, s.y, immediate !== false, .4);
  }

  function upgradeSelected() {
    const s = sourceFromContext(); if (!s) return;
    const r = R.upgradeNest(state, playerId, s.id);
    toast(r.ok ? '开始升级 · 完成后回满血并解锁新兵种' : r.reason); audio.beep(r.ok ? 'build' : 'click'); updateHud(true);
  }

  function train(type) {
    dismissTutorial();
    const s = sourceFromContext(); if (!s) return;
    const r = R.train(state, playerId, type, s.id);
    toast(r.ok ? `${C.units[type].name}进入队列` : r.reason); audio.beep(r.ok ? 'train' : 'click'); updateHud(true);
  }

  function contextAction(action) {
    if (!context) return;
    if (action === 'dig-confirm') { confirmDig(); return; }
    if (action === 'dig-cancel') { setDigMode(false); return; }
    if (action === 'capture' || action === 'visit') {
      const hive = (context.type === 'hive' || context.type === 'frontier') ? R.sourceOf(state, context.id) : null;
      const node = hive || state.map.resources[context.id] || state.map.buildPads[context.id];
      if (!node) return;
      if (!selected.size) selectAll();
      const r = R.issueCommand(state, playerId, [...selected], { x: node.x, y: node.y, targetId: action === 'capture' || hive ? R.targetRef(node) : null, type: action === 'capture' || hive ? 'capture' : 'move' });
      toast(r.ok ? (hive ? '蚁群正在前往虫巢争夺' : action === 'capture' ? '蚁群正在前往占领' : '蚁群正在前往基座') : r.reason);
      if (r.ok) renderer.addMarker(node.x, node.y, 'move');
    } else if (action === 'build') {
      const r = R.buildAt(state, playerId, context.id);
      toast(r.ok ? '开始建造小蚁巢' : r.reason); audio.beep(r.ok ? 'build' : 'click');
      if (r.ok) {
        const b = state.buildings.find(x => x.id === r.id);
        if (b) selectNest(b);
      }
    } else if (action === 'gate') {
      const g = state.map.gates.find(x => x.id === context.id); if (!g) return;
      const r = R.unlockGate(state, playerId, g.id); toast(r.ok ? '出口已永久开放' : r.reason);
    } else if (action === 'focus') {
      const n = context.type === 'gate' ? state.map.gates.find(g => g.id === context.id) :
        context.type === 'hive' || context.type === 'frontier' ? R.sourceOf(state, context.id) :
        state.map.resources[context.id] || state.map.buildPads[context.id];
      if (n) renderer.focus(n.x, n.y, false, .4);
    }
    updateHud(true);
  }

  function updateHud(force) {
    if (!state) return;
    const p = state.players[playerId];
    $('honey').textContent = Math.floor(p.honey);
    $('pop').textContent = `${p.pop}/${p.popCap}`;
    const owned = state.map.resources.filter(n => n.owner === playerId).length;
    $('income').textContent = `+${(C.match.baseIncomePerSecond + owned * C.match.resourceIncomePerSecond).toFixed(1)}/秒`;
    const t = Math.floor(state.time); $('match-clock').textContent = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    if (force || !$('team-blue').children.length) renderTeams();
    else updateTeams();
    $('frenzy-banner').classList.toggle('hidden', !state.frenzy);
    if (!running) return;
    const panel = $('bottom-panel');
    if (selected.size) {
      for (const id of selected) {
        const u = state.units.find(x => x.id === id);
        if (!u || !u.alive || u.playerId !== playerId) selected.delete(id);
      }
      syncSelection();
    }
    syncCancelButton();
    if (selected.size) {
      lastPanelKey = ''; lastContextKey = '';
      panel.classList.remove('hidden'); $('army-tools').classList.remove('hidden');
      const counts = {};
      selected.forEach(id => { const u = state.units.find(x => x.id === id); if (u) counts[u.type] = (counts[u.type] || 0) + 1; });
      const summary = Object.entries(counts).map(([type, n]) => `${C.units[type].name}×${n}`).join(' · ');
      $('selection-title').textContent = `已选 ${selected.size} 只蚂蚁`;
      $('selection-detail').textContent = summary || '点地面移动 · 点敌人进攻';
      $('selection-count').textContent = `${selected.size}`;
      $('selection-orders').classList.remove('hidden');
      $('selection-orders').innerHTML = '<b>连续下令：</b>点地面移动，点敌人进攻，点蜜露/小巢/虫巢占领；再次点击会替换为新的目标。右侧“取消选中”后不再接受指挥。';
      $('nest-growth').classList.add('hidden'); $('train-grid').classList.add('hidden'); $('queue-line').classList.add('hidden'); $('context-actions').classList.add('hidden');
      return;
    }
    $('selection-orders').classList.add('hidden');
    if (!context) { panel.classList.add('hidden'); return; }
    panel.classList.remove('hidden');
    const contextKey = `${context.type}:${context.id}`;
    if (contextKey !== lastContextKey) setPanelCollapsed(false);
    if (context.type === 'nest') renderNestPanel();
    else if (context.type === 'hive' || context.type === 'frontier') renderHivePanel();
    else if (context.type === 'resource') renderResourcePanel();
    else if (context.type === 'pad') renderPadPanel();
    else if (context.type === 'gate') renderGatePanel();
    else if (context.type === 'dig-help' || context.type === 'dig-preview') renderDigPanel();
    else renderInspectPanel();
    lastContextKey = contextKey;
  }

  function renderTeams() {
    ['blue', 'red'].forEach((team, ti) => {
      const el = $('team-' + team); el.innerHTML = '';
      C.players.filter(p => p.team === ti).forEach(p => {
        const n = state.nests[p.id], b = document.createElement('button');
        b.className = 'player-chip' + (!n.alive ? ' dead' : ''); b.dataset.player = p.id; b.style.setProperty('--pc', p.color);
        b.innerHTML = `<div class="pc-top"><img class="pc-avatar" src="${AVATARS[p.id]}" alt=""><span class="pc-name">${p.name}</span></div><div class="pc-hp"><i style="width:${Math.max(0, n.hp / n.maxHp * 100)}%"></i></div>`;
        el.appendChild(b);
      });
    });
  }
  function updateTeams() {
    document.querySelectorAll('.player-chip').forEach(el => {
      const n = state.nests[Number(el.dataset.player)]; if (!n) return;
      el.classList.toggle('dead', !n.alive); const bar = el.querySelector('.pc-hp i'); if (bar) bar.style.width = Math.max(0, n.hp / n.maxHp * 100) + '%';
    });
  }

  function renderNestPanel() {
    const n = sourceFromContext();
    if (n && (n.kind === 'hive' || n.kind === 'frontier') && n.owner !== playerId) {
      context = { type: n.kind, id: n.id };
      renderHivePanel(); return;
    }
    if (!n || !n.alive || n.playerId !== playerId) { context = null; updateHud(true); return; }
    const isHive = n.kind === 'hive';
    const isFrontier = n.kind === 'frontier';
    const canUpgrade = !isHive;
    $('selection-title').textContent = `${isHive ? '中央虫巢' : isFrontier ? '前线小巢' : n.kind === 'nest' ? '主巢' : '小蚁巢'} · ${n.tier}级`;
    $('selection-detail').textContent = isHive ? `前线生产点 · 队列 ${n.queue.length}/${C.match.hiveMaxQueue} · 不可升级` :
      n.upgradeRemaining > 0 ? `升级中 ${n.upgradeRemaining.toFixed(1)} 秒 · 完成回满血` : `生命 ${Math.ceil(n.hp)}/${n.maxHp} · 升级解锁高阶蚁`;
    $('selection-count').textContent = `${n.tier}级`;
    $('nest-growth').classList.toggle('hidden', isHive); $('context-actions').classList.add('hidden'); $('train-grid').classList.remove('hidden');
    $('nest-hp-bar').style.width = isHive ? '100%' : Math.max(0, n.hp / n.maxHp * 100) + '%';
    const next = canUpgrade && n.tier < 3 ? R.levelDef(n.tier + 1, n.kind === 'building') : null;
    const up = $('btn-upgrade');
    up.textContent = isHive ? '不可升级' : n.tier >= 3 ? '已满级' : n.upgradeRemaining > 0 ? `${Math.ceil(n.upgradeRemaining)}秒` : `升级 ${next.upgradeCost}`;
    up.disabled = !canUpgrade || n.tier >= 3 || n.upgradeRemaining > 0 || state.players[playerId].honey < (next ? next.upgradeCost : 0);
    const roster = R.rosterFor(playerId);
    const panelKey = `${n.id}:${n.tier}:${n.kind}`;
    if (panelKey !== lastPanelKey) {
      lastPanelKey = panelKey;
      $('train-grid').innerHTML = roster.map(entry => {
        const def = C.units[entry.type];
        return `<button class="unit-btn ${entry.tier > n.tier ? 'locked' : ''}" data-train="${entry.type}" ${entry.tier > n.tier ? 'disabled' : ''} title="${isHive && entry.tier > 1 ? '虫巢只能生产初、中阶兵' : ''}">
          <span class="unit-tier">${entry.tier}阶</span><span class="unit-portrait"><img src="${AVATARS[playerId]}" alt=""></span>
          <span class="unit-name">${entry.name}</span><span class="unit-cost">${def.cost} 蜜露</span>
          <span class="lock-note hidden">${entry.tier}级巢</span></button>`;
      }).join('');
      $('train-grid').querySelectorAll('[data-train]').forEach(btn => bind(btn, () => train(btn.dataset.train)));
    }
    const honey = state.players[playerId].honey;
    $('train-grid').querySelectorAll('[data-train]').forEach(btn => {
      const entry = roster.find(x => x.type === btn.dataset.train);
      const locked = entry.tier > n.tier;
      btn.disabled = locked || honey < C.units[entry.type].cost || n.upgradeRemaining > 0;
      btn.classList.toggle('locked', locked);
      const note = btn.querySelector('.lock-note');
      note.classList.toggle('hidden', !locked);
      note.textContent = locked ? (isHive ? '不可生产高阶' : `${entry.tier}级巢`) : '';
    });
    const q = n.queue[0];
    $('queue-line').classList.remove('hidden');
    $('queue-line').textContent = q ? `生产中 ${C.units[q.type].name} ${Math.ceil(q.remaining)}秒 · 本巢队列 ${n.queue.length}/${isHive ? C.match.hiveMaxQueue : 5}` : isHive ? '点卡片从虫巢出兵 · 失守会清空本巢队列' : '点卡片生产 · 蚂蚁会从当前蚁巢走出';
  }

  function renderHivePanel() {
    const h = R.sourceOf(state, context.id);
    if (!h) { context = null; updateHud(true); return; }
    if (h.owner !== playerId) {
      const frontier = h.kind === 'frontier';
      const owner = h.owner < 0 ? (frontier ? '中立小巢' : '中立无人占领') : `${C.players[h.owner].name}控制`;
      const cap = h.capture ? ` · 争夺 ${Math.floor(h.capture.progress / C.match.hiveCaptureSeconds * 100)}%` : '';
      setContext(frontier ? `前线小巢 · ${h.tier}级` : h.name, `${owner}${cap} · 不可摧毁，守军在场时暂停争夺`, `${h.tier}级`,
        contextButton('派兵争夺', frontier ? '占领后可升级、生产；可反复易主' : '打退守军后驻留占领；可反复易主', 'capture', false) +
        contextButton('定位', frontier ? '移动镜头到前线小巢' : '移动镜头到虫巢', 'focus', false));
      return;
    }
    // 已占领虫巢复用生产卡片，但不显示主巢升级条。
    context.type = 'nest'; context.id = h.id;
    renderNestPanel();
  }

  function contextButton(label, detail, action, disabled) { return `<button data-action="${action}" ${disabled ? 'disabled' : ''}>${label}<small>${detail}</small></button>`; }
  function setContext(title, detail, count, buttons) {
    $('selection-title').textContent = title; $('selection-detail').textContent = detail; $('selection-count').textContent = count;
    $('nest-growth').classList.add('hidden'); $('train-grid').classList.add('hidden'); $('queue-line').classList.add('hidden');
    const row = $('context-actions'); row.classList.remove('hidden'); row.innerHTML = buttons;
    row.querySelectorAll('[data-action]').forEach(btn => bind(btn, () => contextAction(btn.dataset.action)));
  }
  function renderResourcePanel() {
    const n = state.map.resources[context.id]; if (!n) return;
    const owner = n.owner < 0 ? '中立蜜露' : C.players[n.owner].name;
    const cap = n.capture ? ` · 占领 ${Math.floor(n.capture.progress * 100)}%` : '';
    setContext('蜜露点', `${owner}${cap} · 每秒产蜜露`, `+${C.match.resourceIncomePerSecond}/秒`,
      contextButton(selected.size ? '派兵到这里' : '全军前往', '占领后持续产蜜露；不能建塔', 'capture', false) + contextButton('定位', '移动镜头到蜜露点', 'focus', false));
  }
  function renderPadPanel() {
    const pad = state.map.buildPads[context.id]; if (!pad) return;
    const b = state.buildings.find(x => x.id === pad.buildingId && x.alive);
    if (b) { selectNest(b); return; }
    const allowed = pad.home < 0 || pad.home === playerId;
    setContext('建塔基座', '建小蚁巢后可出兵、升级和解锁高阶蚁', C.match.smallNestCost + '蜜露',
      contextButton('建小蚁巢', `${C.match.smallNestCost}蜜露 · 建成约${C.match.smallNestBuildTime}秒`, 'build', !allowed) + contextButton('派兵前往', pad.home < 0 ? '非我方基座需先派蚁群靠近' : '派遣蚁群保护', 'visit', false));
  }
  function renderGatePanel() {
    const g = state.map.gates.find(x => x.id === context.id); if (!g) return;
    setContext(g.buddy ? '队友隔离门' : g.dug ? '新凿通道' : g.name,
      g.open ? '已永久开放 · 双方均可通行' : g.buddy ? '关闭时阻挡队友直接穿行；开门后可支援或借道' : '花蜜露打开石门，打开后永久通行',
      g.open ? '已开' : g.cost + '蜜露',
      g.open ? contextButton('定位', '查看已开放的通道', 'focus', false) : contextButton('解锁出口', `${g.cost}蜜露 · 只扣费一次`, 'gate', state.players[playerId].honey < g.cost) + contextButton('定位', '移动镜头到出口', 'focus', false));
  }
  function renderDigPanel() {
    const preview = digPreview;
    const ok = !!(preview && preview.ok);
    const enough = ok && state.players[playerId].honey >= preview.cost;
    setContext(ok ? `可凿：${preview.wall.kind === 'buddy' ? '队友隔离墙' : '外墙'}` : '选择城墙位置',
      ok ? `门洞两侧可通行 · 永久开放` : preview && preview.reason || '点附近城墙吸附选点；不会在虚空开门',
      ok ? preview.cost + '蜜露' : '凿门',
      (ok ? contextButton('确认开凿', `${preview.cost}蜜露 · 开放后永久通行`, 'dig-confirm', !enough) : '') +
      contextButton('取消', '退出凿门模式，不扣费', 'dig-cancel', false));
  }
  function renderInspectPanel() {
    const n = context.type === 'nest' ? state.nests.find(x => x.id === context.id) : state.buildings.find(x => x.id === context.id);
    if (!n) return;
    setContext(`${C.players[n.playerId].name}的${n.kind === 'nest' ? '主巢' : '小蚁巢'}`, `${n.tier}级 · 生命${Math.ceil(n.hp)}/${n.maxHp}`, '敌方', contextButton('定位', '查看目标', 'focus', false));
  }

  function drawMinimap() {
    if (!minimapOpen || !renderer) return;
    const canvas = $('minimap'), rect = canvas.getBoundingClientRect();
    if (canvas.width !== Math.round(rect.width * 1.5) || canvas.height !== Math.round(rect.height * 1.5)) { canvas.width = Math.round(rect.width * 1.5); canvas.height = Math.round(rect.height * 1.5); }
    const ctx = canvas.getContext('2d');
    renderer.drawMinimap(ctx, canvas.width, canvas.height);
  }
  function handleMinimap(wx, wy) { if (renderer) renderer.focus(wx, wy, false, .42); }

  function showResult() {
    if (!state || !state.ended || resultShown) return;
    resultShown = true;
    const winTeam = state.winnerTeam;
    const draw = winTeam < 0;
    const timeDecision = state.endReason === 'time-decision';
    $('result-kicker').textContent = draw ? '势均力敌' : winTeam === TEAM[playerId] ? '蓝方胜利' : '战斗结束';
    $('result-title').textContent = draw ? '限时平局' : timeDecision ? '限时结算' : winTeam === TEAM[playerId] ? '蚁群横扫战场' : '主巢已经失守';
    $('result-sub').textContent = `坚持 ${Math.floor(state.time / 60)} 分 ${Math.floor(state.time % 60)} 秒 · ${timeDecision ? '按幸存主巢、蜜露点和军力判定' : '摧毁敌方全部主巢获胜'}`;
    $('result-players').innerHTML = C.players.map(p => {
      const n = state.nests[p.id];
      return `<div class="result-player" style="color:${p.color}">${p.name}<small>${n.alive ? '主巢幸存' : '主巢摧毁'} · 击杀 ${state.stats.kills[p.id] || 0}</small></div>`;
    }).join('');
    const kills = selected.size ? [...selected].filter(id => { const u = state.units.find(x => x.id === id); return u && !u.alive; }).length : 0;
    $('result-stats').innerHTML = `<div><b>${state.stats.resourcesCaptured[playerId] || 0}</b><span>占领蜜露点</span></div><div><b>${state.stats.nestsDestroyed[playerId] || 0}</b><span>摧毁主巢</span></div><div><b>${state.stats.buildingsDestroyed[playerId] || 0}</b><span>摧毁小蚁巢</span></div><div><b>${state.stats.trained[playerId] || 0}</b><span>训练蚂蚁</span></div>`;
    $('result-modal').classList.remove('hidden'); input.cancel(); setSettingsOpen(false);
  }

  window.__ant = {
    get state() { return state; }, get selected() { return [...selected]; }, get context() { return context; },
    get settings() { return settings; },
    get settingsOpen() { return !$('settings-panel').classList.contains('hidden'); },
    setSettingsOpen,
    worldTap: (x, y) => worldTap({ x, y }),
    pickWorld: (x, y, forCommand) => pickWorld({ x, y }, !!forCommand),
    get renderer() { return renderer; }, get input() { return input; }, get running() { return running; }, get paused() { return paused; },
    selectAll, selectNest: id => selectNest(R.sourceOf(state, id)), train, upgrade: upgradeSelected,
    build: padId => contextActionForTest('build', padId), unlockGate: id => R.unlockGate(state, playerId, id),
    issue: (x, y, targetId) => { const target = R.getTarget(state, targetId); commandAt({ x, y }, target); },
    tick: seconds => { for (let i = 0; i < seconds * 30; i++) { const ev = R.tick(state, 1 / 30); AI.step(state, 1 / 30); handleEvents(ev); } updateHud(true); },
    setHoney: n => { state.players[playerId].honey = n; updateHud(true); },
    openGate: id => { context = { type: 'gate', id }; updateHud(true); },
    openPad: id => { context = { type: 'pad', id }; updateHud(true); },
    openResource: id => { context = { type: 'resource', id }; updateHud(true); },
    openHive: id => { context = { type: 'hive', id: String(id).indexOf('hive:') === 0 ? id : 'hive:' + id }; updateHud(true); },
    boxMode: active => input.setBoxMode(active === undefined ? !input.boxMode : active),
    setZoom: z => { renderer.camera.zoom = z; renderer.clampCamera(); },
    spawn: (playerId, type, x, y) => {
      const u = R.spawnUnit(state, playerId, type, false, false, null, true);
      if (u) { u.x = x; u.y = y; u.path = []; u.order = { type: 'idle', x, y, targetId: null }; }
      return u ? [u.id] : [];
    },
    focus: (x, y, immediate) => renderer.focus(x, y, immediate),
    step: seconds => { for (let i = 0; i < Math.round(seconds * 30); i++) { const ev = R.tick(state, 1 / 30); AI.step(state, 1 / 30); renderer.addEvents(ev); } },
    minimap: () => { setSettingsOpen(true); $('btn-minimap').click(); },
    reset: () => resetGame(false), start: startGame, pause: pauseGame, resume: resumeGame
  };
  function contextActionForTest(action, id) { context = { type: 'pad', id }; contextAction(action); }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
