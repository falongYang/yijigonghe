import { createBattleId, ensureBattleIdentity } from './battle-identity.js';
import { saveBattle, loadBattle } from './battle-save.js';
import { OperationGuide, guideText } from './operation-guide.js';
import { resetTransientInput, clearPendingAction } from './input-state.js';
/* 主入口：装配 sim / world / ui，处理输入、相机、主循环，并把指令回灌给模拟层。 */
import { Simulation } from './sim.js';
import { World } from './world.js';
import { UI } from './ui.js';
import { Sound } from './audio.js';
import { bindTouchInput, isSyntheticMouse, isTouchActive } from './touch.js';
import { groupBounds, createDoubleTap, VIEW_PRESETS, VIEW_PRESET_KEYS } from './camera-focus.js';
import { installBridge } from './bridge.js';
import { MAP, HALF_W, HALF_H, BUILDINGS, SIDES, ABILITIES, UNITS, TERRAIN } from './rts.js';

const canvas = document.getElementById('scene');
let world, ui, sim;
const game = {
  sim: null, world: null, ui: null, running: false, speed: 1, paused: false, tutOpen: false, glLost: false, heat: 0,
  pendingBuild: null, buildValid: false,
  pendingAbility: null,
  pendingPatrol: null,   // 巡逻布点：进行中为 { pts: [{x,z}...] }，落点用绿色 ping 标注
  groups: {},
  nearbySelection: null,
  box: null, shift: false, boxAdditive: false,
};
// 主动能力的地面作用半径（用于落点准星大小）。范围/面积类按实际杀伤半径，
// 自身增益类用其影响半径；a_resonance 为全局增益，仅作落点特效故给 0。
const ABILITY_RADIUS = {
  a_frenzy: 34, a_harden: 34, a_rally: 30, a_resonance: 0,
  a_acidpool: 8, a_whirl: 10, a_venom: 7, a_dive: 7, a_bomb: 9, a_burrow: 7,
};

function boot() {
  try {
    sim = new Simulation();
    world = new World(canvas);
    game.sim = sim; game.world = world;
    const hooks = {
      onStart: (spId, selection) => startGame(spId, selection),
      onBuild: type => beginBuild(type),
      onProduce: (bid, tid) => sim.produce(bid, tid),
      onCancelProduce: (bid, i) => sim.cancelProduce(bid, i),
      onPrioritizeProduce: (bid, i) => sim.prioritizeProduce(bid, i),
      onResearch: bid => sim.research(bid),
      onAbility: key => beginAbility(key),
      onSwitchNearbyUnit: switchNearbyUnit,
      onEvolve: uid => sim.evolve(uid),
      onMinimap: (x, z) => world.focus(x, z, true),   // 小地图拖动需严格跟手，不做缓动
      onMinimapOrder: (x, z, opts) => orderFromMinimap(x, z, opts),
      onRestart: () => {
        const q = new URLSearchParams({
          sp: sim.sp.P.id,
          m: sim.mode,
          c: String(sim.chapter ?? 0),
          a: sim.archetype.id,
          d: sim.difficulty.id,
          mods: (sim.modifiers?.active || []).map(x => x.id).join(','),
        });
        history.replaceState(null, "", "#auto?" + q);
        location.reload();
      },
      onSpeed: n => { if (game.paused) togglePause(); game.speed = n; },
      onPause: () => togglePause(),
      onMenu: () => gotoMenu(),
      onScreenshot: () => takeScreenshot(),
      onRepair: bid => { if (sim.assignRepair(bid)) Sound.play('build'); },
      onPatrolStart: () => beginPatrol(),
      onGroupFocus: d => focusGroup(d),
      onFormation: (ids, type) => applyFormation(ids, type),
      onStop: ids => sim.commandStop(ids),
      onHold: ids => holdUnits(ids),
      onResumeHarvest: ids => resumeHarvest(ids),
    };
    ui = new UI(game, hooks);
    game.ui = ui;
    world._onMapName = cfg => ui.setMapName(cfg);
    installBridge(sim, { game, ui, world, Sound, SIDES });
    const saveButton = document.createElement('button');
    saveButton.id = 'pause-save'; saveButton.textContent = '保存战局到本机';
    document.querySelector('.pause-btns').append(saveButton);
    const continueButton = document.createElement('button');
    continueButton.id = 'btn-continue'; continueButton.textContent = '继续本机存档';
    document.getElementById('btn-start').after(continueButton);
    const saveError = err => ui.toast(({ INVALID_DATA: '存档损坏，无法恢复', UNSUPPORTED_VERSION: '不支持此存档版本', STORAGE_DENIED: '本机存储被拒绝或空间不足', NOT_FOUND: '本机尚无战局存档' })[err.code] || '存档操作失败');
    saveButton.onclick = () => {
      try {
        if (!game.running || sim.ended) { ui.toast('仅可保存进行中的战局'); return; }
        ensureBattleIdentity(sim);
        sim.localUI = { speed: game.speed, groups: game.groups };
        saveBattle(sim); ui.toast('战局已保存到本机');
      } catch (err) { saveError(err); }
    };
    continueButton.onclick = () => {
      try { loadBattle(); location.hash = '#continue'; location.reload(); } catch (err) { saveError(err); }
    };
    if (location.hash === '#continue') {
      history.replaceState(null, '', location.pathname + location.search);
      try {
        const restored = loadBattle();
        if (restored.ended) throw { code: 'INVALID_DATA' };
        if (!restored.battleId || !restored.settlementId) {
          ensureBattleIdentity(restored);
          saveBattle(restored);
        }
        sim.listeners.length = 0;
        sim = restored; game.sim = sim; ui.sim = sim;
        installBridge(sim, { game, ui, world, Sound, SIDES });
        startGame(sim.sp.P.id, { mode: sim.mode, chapter: sim.chapter, restored: true });
      } catch (err) { saveError(err); }
    }
    bindInput();
    bindRuntimeGuards();
    window.__ANT_EPOCH__ = { game, VERSION: '2.1-四域' };
    if (location.hash.startsWith('#auto')) {
      const q = new URLSearchParams(location.hash.slice(5));
      const sp = q.get('sp') || 'SP01';
      const sel = {
        mode: q.get('m') || 'skirmish',
        chapter: +(q.get('c') || 0),
        archetype: q.get('a') || null,
        difficulty: q.get('d') || 'normal',
        modifiers: (q.get('mods') || '').split(',').filter(Boolean),
      };
      setTimeout(() => startGame(sp, sel), 150);
    }
    requestAnimationFrame(loop);
    window.__ANT_BOOT__?.ready();
  } catch (e) {
    showBootError(e);
  }
}
function showBootError(e) {
  game.running=false;
  document.getElementById('hud')?.classList.add('hidden');
  window.__ANT_BOOT__?.fail(e && e.message ? e.message : String(e));
  console.error(e);
}

/**
 * 运行时守卫（纯 B 侧）：显卡上下文中断、标签页切换、未捕获 Promise 异常。
 * 只做提示与节流，不写 sim 状态、不新增任何事件类型或命令签名。
 */
function bindRuntimeGuards() {
  const status = document.getElementById('gl-status');
  const setGlStatus = (msg, on) => {
    if (!status) return;
    status.textContent = msg || '';
    status.classList.toggle('hidden', !on);
  };
  if (canvas && canvas.addEventListener) {
    canvas.addEventListener('webglcontextlost', e => {
      if (e && e.preventDefault) e.preventDefault();   // 允许浏览器后续恢复上下文
      game.glLost = true;
      setGlStatus('显卡上下文暂时中断 · 战局已冻结，正在等待恢复…', true);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      game.glLost = false;
      last = performance.now(); acc = 0;               // 不补算中断期间的时间
      if (world && world.resize) world.resize();
      setGlStatus('', false);
      if (ui && ui.toast) ui.toast('画面已恢复，战局继续');
    });
  }
  document.addEventListener('visibilitychange', () => {
    // 后台标签页 rAF 停摆；回到前台时丢弃积压时间，避免一次性追帧
    last = performance.now(); acc = 0;
  });
  window.addEventListener('unhandledrejection', e => {
    const reason = e && e.reason;
    const msg = reason && reason.message ? reason.message : String(reason || '未知异步错误');
    console.error('[unhandledrejection]', reason);
    if (ui && ui.toast) ui.toast('发生异常：' + msg);
  });
}

/** 系统「减少动态效果」偏好：命中的话跳过入场俯冲运镜与界面装饰动画。 */
function prefersReducedMotion() {
  return !!(typeof window !== 'undefined' && window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function startGame(spId, sel = {}) {
  window.__ANT_BOOT__?.show('正在构建地图…');
  game.running=false;
  try { prepareBattle(spId,sel);window.__ANT_BOOT__?.ready(); }
  catch(error) { showBootError(error); }
}
function prepareBattle(spId, sel = {}) {
  const { mode = 'skirmish', chapter = 0, archetype = null, difficulty = 'normal', modifiers = [] } = sel;
  resetTransientInput(game, world, world.canvas);
  clearPendingAction(game, world, ui);
  world.setHover(null); game._hoverAt = 0;
  ui.disarmMinimapOrder?.();
  document.getElementById('help')?.classList.add('hidden');
  document.getElementById('end')?.classList.add('hidden');
  Sound.init(); // 首次用户手势：解锁音频
  Sound.startAmbient();   // 蚁巢环境氛围音（低音量持续嗡鸣）
  game.nearbySelection = null;
  lastPick = { t: 0, id: null };
  if (!sel.restored) {
    sim.reset(spId, { mode, chapter, archetype, difficulty, modifiers });
    sim.battleId = createBattleId();
    sim.settlementId = sim.battleId + ':end';
  }
  ui._endRecSig = null; ui._endRec = null;
  ui.mapOrderMark = null;
  ui.atlas?.close();
  world.resetBattle();
  world.setSides(sim.sp.P, sim.sp.E);
  world.loadMap(sim.map, sim);   // 第二参数只读消费 A 侧细节八：水域视觉 / 地标 / 地表高程
  world.spawnNodes(sim);
  // 地图装饰点位：A 侧确定性布点（纯视觉，避开资源/水域/巢区/危害），每局重建一次
  world.buildDecor(typeof sim.decorPoints === 'function' ? sim.decorPoints() : null);
  // loadMap 会重设背景/雾/天空，故纪元主题色必须在其后应用；开局直接到位
  world.setEra(sel.restored ? sim.era.P : 0, true);
  ui.setMapName(sim.map);
  // 首次引导为全屏覆盖层，简报卡等引导结束后再弹出，避免被遮挡
  if (mode === 'campaign' && chapter === 0) { game.tutOpen = false; document.getElementById('tutorial')?.classList.add('hidden'); ui.showMapBrief(sim.map); }
  else if (!maybeShowTutorial()) ui.showMapBrief(sim.map);
  // 入场运镜：从高空斜侧俯冲至己方巢区，2.6s 揭示战场；系统开启「减少动态效果」时直接到位
  const introTo = { tx: 0, tz: HALF_H * 0.60, dist: 150, pitch: 0.92, yaw: Math.PI };
  world.setFollow(false);
  if (prefersReducedMotion()) {
    Object.assign(world.cam, introTo);
    world.intro = null;
  } else {
    world.cam.tx = introTo.tx; world.cam.tz = introTo.tz;
    world.cam.dist = 260; world.cam.pitch = 1.24; world.cam.yaw = introTo.yaw + 0.55;
    world.startIntro(introTo);
  }
  game.speed = 1; game.paused = false; acc = 0;
  groupTap.reset(); viewPresetIdx = 0; renderViewPreset(VIEW_PRESET_KEYS[viewPresetIdx]);   // 换局清掉上一局的连击计时与视角预设序号
  document.querySelectorAll('#speeds .tbtn').forEach(x => x.classList.toggle('on', x.dataset.s === '1'));
  ui.hideStart();
  ui.showPause(false);
  ui.clearDamageFloats();
  ui.setBuildHint('');
  ui.setTerrainHint('');
  document.getElementById('hud').classList.remove('hidden');
  ui.showMission();
  const tip = mode === 'campaign'
    ? `战役第 ${chapter + 1} 章 · ${sim.map.name}：摧毁敌方蚁后巢（敌·${sim.archetype.name}）`
    : `战争开始 · ${sim.map.name}：采集 → 建造 → 出兵 → 研究纪元 → 能力 → 进化 → 掠夺（敌·${sim.archetype.name}/${sim.difficulty.name}）`;
  ui.toast(tip);
  game.running = true;
  setupOperationGuide();
  if (sel.restored) {
    game.tutOpen = false;
    document.getElementById('tutorial')?.classList.add('hidden');
    game.speed = sim.localUI?.speed || 1; game.groups = sim.localUI?.groups || {};
    game.paused = true; ui.showPause(true);
    ui.toast('战局已恢复，点击继续游戏后下令');
  }
}

function beginBuild(type) {
  clearPendingAction(game, world, ui);
  game.pendingBuild = type;
  ui.setBuildHint(`已选择${BUILDINGS[type].name}：在己方巢区单击地面放置，Esc 取消`, true);
  Sound.play('select');
  ui.toast(`放置「${BUILDINGS[type].name}」：左键选定位置，Esc 取消`);
}
function beginAbility(key) {
  if (!game.running) return;
  const a = ABILITIES[key];
  if (!a) return;
  if ((sim.cd.P[key] || 0) > 0) { ui.toast(`${a.name} 冷却中（${Math.ceil(sim.cd.P[key])}s）`); return; }
  if (sim.res.P.ph < a.cost) { ui.toast(`信息素不足，施放「${a.name}」需 ${a.cost}`); return; }
  clearPendingAction(game, world, ui);
  game.pendingAbility = key;
  ui.setArmedAbility(key);
  Sound.play('select');
  ui.toast(`「${a.name}」：移动鼠标选落点，左键施放，右键 / Esc 取消`);
}
function castAbilityAt(x, y) {
  const key = game.pendingAbility;
  if (!key) return;
  const g = world.screenToGround(x, y);
  if (!g) return;
  if (sim.castAbility(SIDES.PLAYER, key, g.x, g.z)) {
    Sound.play('ability', { x: g.x, z: g.z });
    game.pendingAbility = null;
    world.hideCursor();
    ui.setArmedAbility(null);
  }
  // 施放失败（如信息素不足）保持瞄准态，便于重试
}
function cancelAbility() {
  if (!game.pendingAbility) return;
  game.pendingAbility = null;
  world.hideCursor();
  ui.setArmedAbility(null);
  ui.toast('已取消施放');
}

/* ----------------------------------------------------- 编队指挥：巡逻 / 阵型 / 驻守 */
// 进入巡逻布点：选中单位后左键依次落点、右键/回车确认、Esc 取消。
function beginPatrol() {
  if (!game.running || game.paused) return;
  const ids = playerSel();
  if (!ids.length) { ui.toast('先选中己方单位，再按 G 设置巡逻路线'); return; }
  clearPendingAction(game, world, ui);
  game.pendingPatrol = { pts: [] };
  ui.toast('巡逻布点：左键依次落点，右键 / 回车确认（至少 2 点），Esc 取消');
}
function commitPatrol() {
  const pp = game.pendingPatrol;
  if (!pp) return;
  if (pp.pts.length < 2) { ui.toast('巡逻至少需要 2 个路径点'); return; }
  const ids = playerSel();
  if (ids.length && sim.commandPatrol(ids, pp.pts)) {
    Sound.play('move');
    ui.toast(`已为 ${ids.length} 个单位设置 ${pp.pts.length} 点巡逻路线`);
  }
  game.pendingPatrol = null;
}
function cancelPatrol() {
  if (!game.pendingPatrol) return;
  game.pendingPatrol = null;
  ui.toast('已取消巡逻布点');
}
// 阵型：spread / line / column / wedge / auto —— 取选中单位质心为锚点。
const FORMATION_ORDER = ['spread', 'line', 'column', 'wedge', 'auto'];
const FORMATION_NAME = { spread: '散开', line: '线', column: '纵列', wedge: '楔形', auto: '自动' };
function applyFormation(ids, type) {
  if (!ids || !ids.length) return;
  let sx = 0, sz = 0, n = 0;
  for (const id of ids) { const u = sim.getUnit(id); if (u) { sx += u.x; sz += u.z; n++; } }
  if (!n) return;
  const ok = sim.commandFormation(ids, type, sx / n, sz / n);
  if (ok) { Sound.play('select'); ui.toast(`阵型：${FORMATION_NAME[type] || type}`); }
}
function cycleFormation() {
  const ids = playerSel();
  if (!ids.length) { ui.toast('先选中单位，再按 V 切换阵型'); return; }
  // 以当前首个单位的阵型为基准向后轮替；auto 视为末位，循环回 spread
  const u0 = sim.getUnit(ids[0]);
  const cur = (u0 && u0.formation) || 'auto';
  const idx = FORMATION_ORDER.indexOf(cur);
  const next = FORMATION_ORDER[(idx + 1) % FORMATION_ORDER.length];
  applyFormation(ids, next);
}
function holdUnits(ids) {
  if (!ids || !ids.length) return;
  sim.commandHold(ids);
  Sound.play('select');
}
function resumeHarvest(ids) {
  const n = sim.resumeHarvest(ids);
  if (n) { Sound.play('move'); ui.toast(`${n} 只工蚁已返回就近资源点采集`); }
  else ui.toast('先选中己方工蚁，再续采');
}

/* ---------------------------------------------------------------- 输入 */
function bindInput() {
  let down = false, downX = 0, downY = 0, button = 0;
  // 单击延迟到 mouseup 判定：按住拖动即「抓取地图」平移镜头，不再误触发点选 / 指令。
  // 中键仍保持原有旋转；Alt+左键标记、Shift 框选、建造/能力瞄准等立即分支不受影响。
  let pendingClick = null, dragging = false, lastX = 0, lastY = 0;
  const DRAG_THRESHOLD = 5;
  const releaseInput = () => {
    down = false; pendingClick = null; dragging = false;
    resetTransientInput(game, world, canvas);
    clearBox();
  };
  window.addEventListener('blur', releaseInput);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseInput();
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('mousedown', e => {
    if (isSyntheticMouse(e)) return;   // 触屏手势补发的兼容鼠标事件，不重复点选 / 下令
    down = true; button = e.button; downX = lastX = e.clientX; downY = lastY = e.clientY;
    pendingClick = null; dragging = false;
    if (button === 1) return; // 中键旋转由 move 处理
    if (game.pendingAbility && button === 0) { castAbilityAt(e.clientX, e.clientY); return; }
    if (game.pendingBuild && button === 0) { placeBuild(e.clientX, e.clientY); return; }
    if (button === 2 && game.pendingAbility) { cancelAbility(); return; }
    // 巡逻布点中：左键落点、右键确认，阻止常规点选 / 移动指令
    if (game.pendingPatrol) {
      if (button === 0) {
        const g = world.screenToGround(e.clientX, e.clientY);
        if (g) { game.pendingPatrol.pts.push({ x: g.x, z: g.z }); world.addPing(g.x, g.z, 0x7ef0c8, { dur: 2.2 }); ui.toast(`已落第 ${game.pendingPatrol.pts.length} 个点`); }
        return;
      }
      if (button === 2) { commitPatrol(); return; }
    }
    // Alt + 左键：在地面放置战术标记（小地图同步显示，3.2s 后消失）
    if (button === 0 && e.altKey) { placePing(e.clientX, e.clientY); return; }
    if (button === 0 && game.shift) { game.box = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY }; game.boxAdditive = true; return; }
    if (button === 0 || button === 2) pendingClick = { x: e.clientX, y: e.clientY, button };
  });
  // 拖拽监听挂在 window：鼠标滑出画布（滑到 HUD 上）时仍能连续跟手平移。
  window.addEventListener('mousemove', e => {
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    if (!down || game.box || !(pendingClick || dragging)) return;
    const total = Math.hypot(e.clientX - downX, e.clientY - downY);
    if (!dragging && total > DRAG_THRESHOLD) {
      dragging = true; pendingClick = null;
      world.setDragPan(true);
      canvas.classList.add('grabbing');
    }
    if (dragging) world.panByPixels(dx, dy);
  });
  canvas.addEventListener('mousemove', e => {
    // 触屏没有 hover：手势期间浏览器补发的兼容 mousemove 不能触发贴边滚屏 / 地貌提示，
    // 否则镜头会在手指离开后自己漂走。此处只查询活跃窗口，不消费合成事件标记。
    if (isTouchActive()) { world.setEdge(0, 0, false); return; }
    // 屏幕边缘滚屏：仅在战场进行中生效（暂停/引导/选种页不平移，拖拽时也不叠加）
    world.setEdge(e.clientX, e.clientY, game.running && !game.paused && !game.tutOpen && !dragging);
    if (game.pendingAbility) {
      const g = world.screenToGround(e.clientX, e.clientY);
      if (g) { const key = game.pendingAbility; world.setCursor(g.x, g.z, 0xffb04a, ABILITY_RADIUS[key] || 6); }
    }
    if (game.pendingBuild) {
      const g = world.screenToGround(e.clientX, e.clientY);
      if (g) {
        const size = BUILDINGS[game.pendingBuild].size;
        const chk = sim.checkBuild(game.pendingBuild, g.x, g.z);
        world.setCursor(g.x, g.z, chk.ok ? 0x7ef0a0 : 0xff6a5a, size);
        world.setBuildPreview(g.x, g.z, size, chk.ok);
        ui.setBuildHint(chk.reason, chk.ok);
      }
    }
    // 鼠标所指地貌：在小地图图例条显示名称与效果，帮助判断行军 / 站位
    if (game.running) {
      const g = world.screenToGround(e.clientX, e.clientY);
      const q = g ? sim.zoneAt(g.x, g.z) : null;
      const t = q ? TERRAIN[q.type] : null;
      ui.setTerrainHint(t ? `${t.name} · ${t.desc}` : '平地 · 无地形修正');
    }
    // 悬停高亮：90ms 节流拾取，只在自由观察时生效（拖拽 / 建造 / 能力瞄准由各自光标预览接管）
    if (game.running && !game.paused && !game.tutOpen && !down && !game.pendingBuild && !game.pendingAbility) {
      const nowT = performance.now();
      if (nowT - (game._hoverAt || 0) > 90) {
        game._hoverAt = nowT;
        world.setHover(world.pickEntity(e.clientX, e.clientY, 14), sim);
      }
    } else {
      world.setHover(null);
    }
    if (down && button === 1) {
      const dx = e.movementX || 0, dy = e.movementY || 0;
      world.rotate(dx, dy);
    }
    if (down && game.box) { game.box.x1 = e.clientX; game.box.y1 = e.clientY; drawBox(); }
  });
  canvas.addEventListener('mouseleave', () => { world.setEdge(0, 0, false); ui.setTerrainHint(''); world.setHover(null); });
  window.addEventListener('mouseup', e => {
    if (game.box) {
      const b = game.box;
      const moved = Math.hypot(b.x1 - b.x0, b.y1 - b.y0);
      // Shift 轻点（几乎无位移）= 加选/减选单只；Shift 拖框 = 把框内单位并入现有选择
      if (game.boxAdditive && moved < 4) pickAt(b.x1, b.y1, true);
      else finishBox(!!game.boxAdditive);
      game.box = null; game.boxAdditive = false; clearBox();
    }
    if (dragging) {
      dragging = false;
      world.setDragPan(false);
      canvas.classList.remove('grabbing');
    } else if (pendingClick && e.target === canvas) {
      // 未发生拖拽：还原原本的单击语义（左键点选 / 右键指令）
      if (pendingClick.button === 0) pickAt(pendingClick.x, pendingClick.y);
      else if (pendingClick.button === 2) commandAt(pendingClick.x, pendingClick.y);
    }
    pendingClick = null;
    down = false;
  });
  canvas.addEventListener('wheel', e => {
    if (isSyntheticMouse(e)) return;
    e.preventDefault(); world.zoom(e.deltaY, e.clientX, e.clientY);
  }, { passive: false });
  // 触屏 / 触控笔：点选、长按、拖动、双指捏合与旋转（鼠标仍走上面的原生路径）
  bindTouchInput(canvas, {
    enabled: () => game.running && !game.paused && !game.tutOpen && !game.glLost,
    tap: (x, y) => touchPrimary(x, y),
    longPress: (x, y) => touchSecondary(x, y),
    pan: (dx, dy) => world.panByPixels(dx, dy),
    // 连续捏合只推距离目标；锚点补偿若逐帧重算会让镜头漂移（双指平移另走 pan）
    zoom: (d, px, py) => {
      if (typeof world.pinchZoom === 'function') world.pinchZoom(d);
      else world.zoom(d, px, py);
    },
    rotate: (dyaw, dpitch) => world.rotate(dyaw, dpitch),
    drag: on => { world.setDragPan(on); canvas.classList.toggle('grabbing', !!on); },
    firstTouch: () => showTouchHint(),
  });
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', e => {
    const k = e.key.toLowerCase();
    if (world) world.keys[k] = false;
    if (e.key === 'Shift') game.shift = false;
  });
  document.addEventListener('mousemove', e => { if (game.box) { game.box.x1 = e.clientX; game.box.y1 = e.clientY; drawBox(); } });
  // 双击单位/建筑：镜头快速聚焦；双击己方单位自动开启跟随，一步进入追踪视角
  canvas.addEventListener('dblclick', e => {
    if (isSyntheticMouse(e) || game.paused || game.glLost) return;
    const hit = world.pickEntity(e.clientX, e.clientY);
    if (!hit) return;
    if (hit.kind === 'unit') {
      const u = sim.getUnit(hit.id);
      if (!u) return;
      world.focus(u.x, u.z);
      if (u.side === SIDES.PLAYER) {
        sim.selected.clear(); sim.selectedBuilding = null; sim.selected.add(u.id);
        world.setFollow(true);
        ui.toast('镜头追踪该单位（手动移动镜头即退出）');
      }
    } else if (hit.kind === 'building') {
      const b = sim.getBuilding(hit.id);
      if (b) world.focus(b.x, b.z);
    }
  });
}

/* ------------------------------------------------- 触屏手势的语义落点（B 侧） */
/** 轻点 = 左键：瞄准态优先放置 / 施放 / 巡逻落点，其余按点选处理。 */
function touchPrimary(x, y) {
  lastMouse.x = x; lastMouse.y = y;
  if (game.pendingAbility) { castAbilityAt(x, y); return; }
  if (game.pendingBuild) { placeBuild(x, y); return; }
  if (game.pendingPatrol) {
    const g = world.screenToGround(x, y);
    if (g) {
      game.pendingPatrol.pts.push({ x: g.x, z: g.z });
      world.addPing(g.x, g.z, 0x7ef0c8, { dur: 2.2 });
      ui.toast(`已落第 ${game.pendingPatrol.pts.length} 个点`);
    }
    return;
  }
  pickAt(x, y);
}
/** 长按 = 右键：巡逻确认 / 取消瞄准 / 下发移动或攻击指令；附带轻微触觉反馈。 */
function touchSecondary(x, y) {
  try { if (navigator.vibrate) navigator.vibrate(12); } catch { /* 不支持则忽略 */ }
  if (game.pendingPatrol) { commitPatrol(); return; }
  if (game.pendingAbility) { cancelAbility(); return; }
  if (game.pendingBuild) { game.pendingBuild = null; world.hideCursor(); ui.setBuildHint(''); return; }
  const hasSel = playerSel().length > 0 || sim.selectedBuilding != null;
  commandAt(x, y);
  if (!hasSel) ui.toast('长按可下令：先轻点选中己方单位或生产建筑');
}
let touchHintShown = false;
/** 首次在该设备触屏进入战场时给一条操作提示，之后不再打扰（存储不可用时只在本次会话提示）。 */
function showTouchHint() {
  if (touchHintShown) return;
  touchHintShown = true;
  try {
    if (localStorage.getItem('ant_epoch_touch_hint_v1')) return;
    localStorage.setItem('ant_epoch_touch_hint_v1', '1');
  } catch { /* 隐私模式：退化为本次会话一次 */ }
  if (ui && ui.toast) ui.toast('触屏操作 · 轻点点选 / 长按下令 / 单指拖动平移 / 双指缩放与旋转', { life: 5200, priority: 1 });
}
/** Esc 按浮层层级由顶至底依次收起；返回 true 表示本次按键已被消费。 */
const ESC_OVERLAYS = ['help', 'era-panel'];
function closeTopOverlay() {
  for (const id of ESC_OVERLAYS) {
    const box = document.getElementById(id);
    if (box && !box.classList.contains('hidden')) { box.classList.add('hidden'); return true; }
  }
  return false;
}

let lastPick = { t: 0, id: null };
function pickAt(x, y, additive = false) {
  const nearbyIds = [];
  game.nearbySelection = null;
  const hit = world.pickEntity(x, y, isTouchActive() ? 24 : 12, nearbyIds);
  const now = performance.now();
  let keepPick = null;
  if (hit && hit.kind === 'unit') {
    const u = sim.getUnit(hit.id);
    if (u && u.side === SIDES.PLAYER) {
      sim.selectedBuilding = null;
      if (additive) {
        // Shift 加选：已选则取消、未选则加入；不改建筑选择，也不触发双击全选
        if (sim.selected.has(u.id)) sim.selected.delete(u.id); else sim.selected.add(u.id);
        Sound.play('select');
        lastPick = { t: 0, id: null };
        return;
      }
      sim.selected.clear(); sim.selected.add(u.id); Sound.play('select');
    }
    else if (u) { sim.selected.clear(); sim.selected.add(u.id); sim.selectedBuilding = null; }
    // 双击己方单位 → 全图选中同兵种，便于成批调度
    if (u && u.side === SIDES.PLAYER && lastPick.id === u.id && now - lastPick.t < 340) {
      sim.selected.clear();
      let n = 0;
      for (const a of sim.units) {
        if (a.side === SIDES.PLAYER && a.type === u.type) { sim.selected.add(a.id); n++; }
      }
      sim.selectedBuilding = null;
      ui.toast(`已全选「${UNITS[u.type].name}」×${n}`);
    } else {
      keepPick = { t: now, id: u ? u.id : null };
      if (u?.side === SIDES.PLAYER && nearbyIds.some(id => id !== u.id)) {
        if (!nearbyIds.includes(u.id)) nearbyIds.unshift(u.id);
        game.nearbySelection = { selectedId: u.id, ids: nearbyIds };
      }
    }
  } else if (hit && hit.kind === 'building') {
    const b = sim.getBuilding(hit.id);
    sim.selectedBuilding = (b && b.side === SIDES.PLAYER) ? b.id : (b ? b.id : null);
    sim.selected.clear();
  } else {
    sim.selected.clear(); sim.selectedBuilding = null;
  }
  lastPick = keepPick || { t: 0, id: null };
}
function switchNearbyUnit(fromId, toId) {
  const nearby = game.nearbySelection;
  if (!game.running || game.paused || game.tutOpen || !nearby || nearby.selectedId !== fromId ||
      sim.selectedBuilding != null || sim.selected.size !== 1 || !sim.selected.has(fromId) ||
      !nearby.ids.includes(toId) || sim.getUnit(toId)?.side !== SIDES.PLAYER) return;
  clearPendingAction(game, world, ui);
  sim.selected.clear();
  sim.selected.add(toId);
  nearby.selectedId = toId;
  lastPick = { t: 0, id: null };
  Sound.play('select');
}
/** 指令落点标记：移动=指向箭头、攻击=准星、维修=十字、集结=菱形；
 *  颜色沿用青=移动 / 橙=攻击 / 蓝=集结 / 金=追加路径点与维修。 */
function orderFx(x, z, color, kind = 'move', dir = 0) {
  world.addEffect('order' + kind[0].toUpperCase() + kind.slice(1), { x, y: 0.4, z }, { color, dir });
}
/** 按本次实际接收指令的单位显示确认，地图与场景共用。 */
function confirmBattleOrder(ids, x, z, action, dir = 0) {
  if (!ids.length) return false;
  const { label, color, effect } = {
    move: { label: '移动', color: 0x7ef0c8, effect: 'move' },
    append: { label: '追加路径点', color: 0xffd27f, effect: 'move' },
    attackMove: { label: '攻击移动', color: 0xffb070, effect: 'move' },
    attack: { label: '攻击', color: 0xffb070, effect: 'attack' },
  }[action];
  game.operationGuide?.confirmOrder(sim, UNITS, ids);
  ui.toast(`${label} · ${ids.length} 只单位已接令`);
  orderFx(x, z, color, effect, dir);
  // 主视图下令也同步小地图标记，让玩家在小地图上看到指令落点（原先仅小地图下令才标记）
  if (ui.markMapOrder) ui.markMapOrder(x, z, action === 'attack' ? 'attack' : action);
  if (action !== 'attack') Sound.play('move', { x, z });
  return true;
}
function attackTarget(ids, target) {
  if (!confirmBattleOrder(sim.commandAttack(ids, target.id), target.x, target.z, 'attack')) {
    ui.toast('所选单位无法攻击此目标');
  }
}
/** 战术标记：Alt + 左键点地面，地面脉冲环 + 光柱，小地图同步。 */
function placePing(x, y) {
  if (!game.running || game.paused || game.tutOpen) return;
  const g = world.screenToGround(x, y);
  if (!g) return;
  world.addPing(g.x, g.z, 0xffd27f);
  Sound.play('select', { x: g.x, z: g.z });
  ui.toast(`战术标记已放置 (${Math.round(g.x)}, ${Math.round(g.z)})`);
}
function commandAt(x, y) {
  // 选中己方生产建筑时，右键地面设置集结点（新出作战单位自动前往）
  if (sim.selectedBuilding != null) {
    const b = sim.getBuilding(sim.selectedBuilding);
    if (b && b.side === SIDES.PLAYER && BUILDINGS[b.type].produces) {
      const g = world.screenToGround(x, y);
      if (g && sim.setRally(b.id, g.x, g.z)) { Sound.play('move', { x: g.x, z: g.z }); orderFx(g.x, g.z, 0x7ef0ff, 'rally'); }
      return;
    }
  }
  const hit = world.pickEntity(x, y);
  const ids = [...sim.selected].filter(id => { const u = sim.getUnit(id); return u && u.side === SIDES.PLAYER; });
  if (!ids.length) return;
  if (hit && hit.kind === 'unit') {
    const t = sim.getUnit(hit.id);
    if (t && t.side !== SIDES.PLAYER) { attackTarget(ids, t); return; }
  }
  if (hit && hit.kind === 'building') {
    const t = sim.getBuilding(hit.id);
    if (t && t.side !== SIDES.PLAYER) { attackTarget(ids, t); return; }
    // 选中工蚁右键己方受损巢室 → 派去维修（消耗矿物）
    if (t && t.side === SIDES.PLAYER && t.hp < t.maxHp - 0.5) {
      if (sim.commandRepair(ids, t.id)) { Sound.play('build'); orderFx(t.x, t.z, 0xffd27f, 'repair'); }
      else ui.toast('无法维修此建筑，请选中工蚁并确认建筑已完工');
      return;
    }
  }
  if (hit && hit.kind === 'obstacle') {        // 右键战术掩体 → 下令攻击（清除通路/获取视野）
    const t = sim.getObstacle(hit.id);
    if (t) { attackTarget(ids, t); return; }
  }
  const g = world.screenToGround(x, y);
  if (g) {
    const lead = sim.getUnit(ids[0]);
    const dir = lead ? Math.atan2(g.z - lead.z, g.x - lead.x) : 0;
    const accepted = sim.commandMove(ids, g.x, g.z, { append: game.shift });
    confirmBattleOrder(accepted, g.x, g.z, game.shift ? 'append' : 'move', dir);
  }
}
/** 小地图战术指令：右键 / 一次性「下令」态共用。
 *  与镜头跳转刻意分离——下令后镜头留在原处，便于边看主战场边调度远处部队。
 *  坐标钳制到战场范围，非法输入直接忽略，绝不把指令写到地图外。 */
function orderFromMinimap(x, z, opts = {}) {
  const wx = Number(x), wz = Number(z);
  if (!Number.isFinite(wx) || !Number.isFinite(wz)) return;
  const tx = Math.max(-HALF_W, Math.min(HALF_W, wx));
  const tz = Math.max(-HALF_H, Math.min(HALF_H, wz));
  if (!game.running || game.paused || game.tutOpen || sim.ended) { ui.toast('战局未进行，无法从地图下令'); return; }
  const ids = playerSel();
  if (!ids.length) { ui.toast('先选中单位，再从小地图下令'); return; }
  const append = !!opts?.append;
  const attackMove = !!opts?.attackMove;
  const accepted = attackMove
    ? sim.commandAttackMove(ids, tx, tz)
    : sim.commandMove(ids, tx, tz, { append });
  const action = attackMove ? 'attackMove' : append ? 'append' : 'move';
  if (confirmBattleOrder(accepted, tx, tz, action)) {
    ui.markMapOrder(tx, tz, attackMove ? 'attack' : action);
  }
}
function placeBuild(x, y) {
  const g = world.screenToGround(x, y);
  if (!g) {
    ui.setBuildHint('未选中地面：请在画面中的战场地面单击，Esc 取消', false);
    ui.toast('未选中地面，请在战场地面单击');
    return;
  }
  if (sim.startBuild(game.pendingBuild, g.x, g.z)) { game.pendingBuild = null; world.hideCursor(); ui.setBuildHint(''); }
}
function finishBox(additive = false) {
  const ids = [];
  for (const u of sim.units) {
    if (u.side !== SIDES.PLAYER) continue;
    const p = world.worldToScreen(u.x, u.domain === 'air' ? 9 : 4, u.z);
    const b = game.box;
    if (p.x >= Math.min(b.x0, b.x1) && p.x <= Math.max(b.x0, b.x1) && p.y >= Math.min(b.y0, b.y1) && p.y <= Math.max(b.y0, b.y1)) ids.push(u.id);
  }
  if (!additive) sim.selected.clear();
  sim.selectedBuilding = null;
  ids.forEach(id => sim.selected.add(id));
  if (!ids.length) sim.selectedBuilding = null;
}
let boxDiv = null;
function drawBox() {
  if (!boxDiv) {
    boxDiv = document.createElement('div'); boxDiv.id = 'boxsel'; document.body.appendChild(boxDiv);
  }
  const b = game.box;
  const x = Math.min(b.x0, b.x1), y = Math.min(b.y0, b.y1), w = Math.abs(b.x1 - b.x0), h = Math.abs(b.y1 - b.y0);
  // 实时统计框内我方单位数量，跟随鼠标显示，让玩家框选前就知道会选中几只
  let cnt = 0;
  if (sim && sim.units) {
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1);
    const y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    for (const u of sim.units) {
      if (u.side !== SIDES.PLAYER || u.hp <= 0) continue;
      const p = world.worldToScreen(u.x, u.domain === 'air' ? 9 : 4, u.z);
      if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) cnt++;
    }
  }
  const add = !!game.boxAdditive;
  boxDiv.classList.toggle('additive', add);
  boxDiv.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:${w}px;height:${h}px;border:1px ${add ? 'dashed' : 'solid'} ${add ? '#ffd27f' : '#7ef0ff'};background:${add ? 'rgba(255,210,127,0.10)' : 'rgba(126,240,255,0.12)'};pointer-events:none;z-index:50;display:flex;align-items:flex-end;justify-content:flex-end;padding:3px;font:700 12px/1 ui-monospace,monospace;color:${add ? '#ffe6b0' : '#bff4ff'};text-shadow:0 1px 2px #000;`;
  boxDiv.textContent = cnt > 0 ? (add ? `追加 ${cnt}` : String(cnt)) : (add ? '追加框选' : '');
}
function clearBox() { if (boxDiv) { boxDiv.remove(); boxDiv = null; } }

// A=攻击移动、S=停止，二者让给战场指令；相机平移改用方向键 + W/D + 屏幕边缘滚屏
const CAM_KEYS = ['w', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'];
/** 焦点在输入框 / 可编辑区域时，键盘应交给输入控件，不触发战场快捷键或相机平移。 */
function isTextEntry(target) {
  const n = target && (target.nodeType === 3 ? target.parentElement : target);
  if (!n || !n.tagName) return false;
  const tag = String(n.tagName).toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || n.isContentEditable === true;
}
function onKey(e) {
  if (isTextEntry(e.target) || sim.ended) return;
  const k = e.key.toLowerCase();
  if (k === 'shift') game.shift = true;
  if (k === 'escape') {
    // 先收起最上层浮层（帮助 / 纪元谱），避免暂停中开着帮助时按 Esc 直接恢复战局
    if (ui?.atlas?.open) { ui.atlas.close(); return; }
    if (closeTopOverlay()) return;
    if (ui && typeof ui.disarmMinimapOrder === 'function' && ui.disarmMinimapOrder()) return;
    if (game.pendingPatrol) { cancelPatrol(); return; }
    if (game.paused) { togglePause(); return; }
    clearPendingAction(game, world, ui);
  }
  if (!game.running) return;
  if (game.tutOpen) return;  // 引导期间屏蔽战场快捷键
  if (ui.atlas?.open && k !== 'l') return; // Map dialog owns input while open.
  if (k === 'enter' && game.pendingPatrol) { commitPatrol(); return; }
  if (k === 'p') { e.preventDefault(); togglePause(); return; }
  if (k === 'l') { e.preventDefault(); ui.atlas?.toggle(); return; }
  if (k === 'y') { ui.toggleEraPanel(); return; }
  // M：切换小地图情报图层（暂停时也可用，方便复盘查看敌方聚簇）
  if (k === 'm') { ui.toggleIntelLayer(); Sound.play('select'); return; }
  // L：循环切换小地图战术图层（敌军 / 我军 / 资源 / 侦察 / 指令）
  if (k === 'l') { const l = ui.cycleMinimapLayer(); Sound.play('select'); if (l > 0) ui.toast(`小地图层：${['','敌军密度','我军密度','资源储量','侦察覆盖','指令队列'][l]}`); return; }
  if (game.paused) return;   // 暂停时屏蔽战场指令，仅 P / Esc / Y / 回车(确认巡逻) 可恢复
  // G：进入巡逻布点；V：循环切换阵型
  if (k === 'g') { e.preventDefault(); beginPatrol(); return; }
  if (k === 'v') { e.preventDefault(); cycleFormation(); return; }
  // 相机平移键（此前 world.keys 从未被写入，WASD / 方向键平移实际不生效）
  if (CAM_KEYS.includes(k)) world.keys[k] = true;
  // 空格：镜头回到己方巢区；F：切换跟随选中单位
  if (k === ' ') {
    e.preventDefault();
    // Shift + 空格：循环视角预设（标准 → 俯瞰 → 低角），只改角度/距离目标，不改镜头落点
    if (e.shiftKey) {
      cycleViewPreset();
      return;
    }
    world.setFollow(false); world.focus(0, HALF_H * 0.62);
    ui.toast('镜头回到己方巢区'); return;
  }
  if (k === 'f') {
    if (world.follow) { world.setFollow(false); ui.toast('已退出镜头跟随'); }
    else if (playerSel().length) { world.setFollow(true); ui.toast('镜头跟随：跟随选中单位（手动移动镜头即退出）'); }
    else ui.toast('先选中单位，再按 F 开启镜头跟随');
    return;
  }
  // I：选中闲置工蚁（无闲置则全选工蚁）；C：让选中工蚁就近续采
  if (k === 'i') {
    const idle = sim.idleWorkers();
    const all = idle.length ? idle : sim.units
      .filter(u => u.side === SIDES.PLAYER && UNITS[u.type].role === 'econ').map(u => u.id);
    if (!all.length) { ui.toast('暂无工蚁'); return; }
    sim.selected.clear(); sim.selectedBuilding = null;
    all.forEach(id => sim.selected.add(id));
    Sound.play('select');
    ui.toast(idle.length
      ? `已选中 ${idle.length} 只闲置工蚁（按 C 就近续采）`
      : `无闲置工蚁，已选中全部 ${all.length} 只工蚁`);
    return;
  }
  if (k === 'c') {
    const n = sim.resumeHarvest(playerSel());
    if (n) { Sound.play('move'); ui.toast(`${n} 只工蚁已返回就近资源点采集`); }
    else ui.toast('先选中己方工蚁（按 I 快速选取），再按 C 续采');
    return;
  }
  // 编队：Ctrl/⌘ + 数字 保存当前选中；纯数字 快速选中编队
  const mod = e.ctrlKey || e.metaKey;
  if (mod && /^[0-9]$/.test(k)) { e.preventDefault(); setGroup(k); return; }
  if (!mod && /^[1-9]$/.test(k)) { recallGroup(k); return; }
  const cam = world.cam;
  if (k === 'a') {
    const ids = playerSel(), g = world.screenToGround(lastMouse.x, lastMouse.y);
    if (ids.length && g) confirmBattleOrder(sim.commandAttackMove(ids, g.x, g.z), g.x, g.z, 'attackMove');
  }
  if (k === 's') sim.commandStop(playerSel());
  if (k === 'h') holdUnits(playerSel());
  if (k === 'q') { if (game.ui._unitKey) beginAbility(game.ui._unitKey); }
  if (k === 'e') beginAbility('a_rally');
  if (k === 'r') beginAbility('a_resonance');
  if (k === 't') { const id = game.ui._soloUnit(); if (id != null) sim.evolve(id); }
}
const lastMouse = { x: 0, y: 0 };
canvas.addEventListener('mousemove', e => { lastMouse.x = e.clientX; lastMouse.y = e.clientY; });
function playerSel() { return [...sim.selected].filter(id => { const u = sim.getUnit(id); return u && u.side === SIDES.PLAYER; }); }

/** 编队连按计时与视角预设序号：纯 B 侧状态，不写模拟层。 */
const groupTap = createDoubleTap();
let viewPresetIdx = 0;
const cameraViewButton = document.getElementById('btn-camera-view');
const cameraViewLabel = document.getElementById('camera-view-label');
cameraViewButton.onclick = cycleViewPreset;

function renderViewPreset(key) {
  cameraViewLabel.textContent = VIEW_PRESETS[key].label;
}

function cycleViewPreset() {
  if (!game.running || game.paused || game.tutOpen || sim.ended) return;
  viewPresetIdx = (viewPresetIdx + 1) % VIEW_PRESET_KEYS.length;
  const key = VIEW_PRESET_KEYS[viewPresetIdx];
  world.setViewPreset(key);
  const label = VIEW_PRESETS[key].label;
  renderViewPreset(key);
  ui.toast(`镜头视角：${label}（Shift + 空格继续切换）`);
}


/* ---------------------------------------------------------------- 编队 */
function setGroup(d) {
  const ids = playerSel();
  if (!ids.length) { ui.toast('先选择单位再编队（Ctrl/⌘+数字）'); return; }
  game.groups[d] = ids.slice();
  groupTap.reset();   // 刚编完队，避免上一次数字键的计时串到新编队上
  ui.toast(`编队 ${d} 已保存（${ids.length} 个单位）· 连按 ${d} 聚焦镜头`);
}
function recallGroup(d) {
  const ids = game.groups[d];
  if (!ids || !ids.length) return;
  const valid = ids.filter(id => { const u = sim.getUnit(id); return u && u.side === SIDES.PLAYER; });
  if (!valid.length) return;
  sim.selected.clear(); sim.selectedBuilding = null;
  valid.forEach(id => sim.selected.add(id));
  Sound.play('select');
  // 短间隔内连按同一个数字 = 聚焦该编队（与「双击全选同类单位」的手感一致）
  if (groupTap.tap(d, Date.now())) focusGroup(d);
  else ui.toast(`选中编队 ${d}（${valid.length} 个单位）· 连按两次聚焦镜头`);
}
/** 选中并平滑聚焦编队：键盘连按与编队芯片的「◎」按钮共用同一入口。 */
function focusGroup(d) {
  const ids = (game.groups[d] || []).filter(id => { const u = sim.getUnit(id); return u && u.side === SIDES.PLAYER; });
  if (!ids.length) { ui.toast(`编队 ${d} 暂无存活单位`); return; }
  const bounds = groupBounds(ids.map(id => sim.getUnit(id)));
  if (!bounds) return;   // 坐标异常时不动相机，避免镜头跳到原点
  sim.selected.clear(); sim.selectedBuilding = null;
  ids.forEach(id => sim.selected.add(id));
  const dist = world.focusGroup(bounds.x, bounds.z, bounds.spread);
  ui.toast(`镜头聚焦编队 ${d}（${bounds.count} 只 · 视距 ${Math.round(dist || world.cam.dist)}）`);
}

/* First chapter: non-blocking guidance driven by observed player actions. */
function setupOperationGuide() {
  document.getElementById('operation-guide')?.remove();
  document.getElementById('placement-cancel')?.remove();
  game.operationGuide = sim.mode === 'campaign' && sim.chapter === 0 ? new OperationGuide(sim) : null;
  if (game.operationGuide) {
    const mission = document.getElementById('mission'); mission.classList.remove('hidden');
    document.getElementById('mission-title').textContent = '第一章 · 建立蚁群';
    document.getElementById('mission-obj').textContent = '目标：摧毁敌方蚁后巢；保护己方蚁后巢。';
    const panel = document.createElement('div'); panel.id = 'operation-guide';
    const text = document.createElement('span'); text.id = 'operation-guide-text'; text.setAttribute('role', 'status');
    const close = document.createElement('button'); close.textContent = '收起教学';
    close.onclick = () => { game.operationGuide = null; panel.remove(); };
    panel.append(text, close); document.getElementById('mission').append(panel);
  }
  const cancel = document.createElement('button'); cancel.id = 'placement-cancel'; cancel.textContent = '取消操作';
  cancel.hidden = true;
  cancel.onclick = () => {
    const label = game.pendingBuild ? '建造放置' : game.pendingAbility ? '技能瞄准' : game.pendingPatrol ? '巡逻布点' : null;
    if (!label) return;
    clearPendingAction(game, world, ui);
    cancel.hidden = true;
    ui.toast(`已取消${label}`);
  };
  document.getElementById('hud').append(cancel);
}
function refreshOperationGuide() {
  const cancel = document.getElementById('placement-cancel');
  if (cancel) {
    cancel.hidden = !game.running || game.paused || !!sim.ended || !(game.pendingBuild || game.pendingAbility || game.pendingPatrol);
    cancel.textContent = game.pendingBuild ? '取消建造' : game.pendingAbility ? '取消技能' : '取消巡逻';
  }
  const guide = game.operationGuide, text = document.getElementById('operation-guide-text');
  if (!guide || !text || !game.running || sim.ended) {
    if (text) text.parentElement.hidden = true;
    return;
  }
  const step = guide.observe(sim, UNITS);
  const value = `${step < 4 ? `操作 ${step + 1}/4 · ` : ''}${guideText(step, isTouchActive())}`;
  if (text.textContent !== value) text.textContent = value;
}

/* ---------------------------------------------------------------- 首次引导 */
const TUT_STEPS = [
  { t: '镜头操作', d: '按住左键或右键在地图上拖动即可跟手平移视角（单击仍是点选 / 下令，拖动超过 5px 自动切换为平移，不会误发指令）；中键拖动旋转视角，滚轮缩放远近，方向键 / W·D 平移镜头，鼠标贴近屏幕边缘也会自动平移（可在暂停菜单设置中关闭）。点击或拖动右下角小地图可快速跳转；在小地图上右键可给选中单位直接下令（Shift 追加路径点、Alt 攻击移动），触屏则点「下令」后再轻点地图，下令时镜头不会跟着跳走。空格回到己方巢区，F 跟随选中单位（手动平移即退出），Shift + 空格循环切换标准 / 俯瞰 / 低角视角预设。地面贴有战术坐标网格、中轴基准线与边缘刻度，拉近镜头更清晰；小地图带主次网格、坐标刻度、地形、水域与白框视野，交战处会亮起短寿红橙热点。开局会弹出战场简报（点资源栏地图名可重看），Alt + 左键可在地面放战术标记。地面高台 / 泥沼 / 浅滩有发光描边与标签，鼠标所指地形显示在图例条；金色信息素井可驻兵占领、持续产信息素。A / S 专用于战场指令。' },
  { t: '选择单位', d: '左键点选单个单位（左侧显示完整属性、经验、武器克制与所处地形，敌方也可查看）；双击己方单位全选同兵种；按住 Shift 拖拽可框选多个。右键命令移动或攻击（多选自动按阵型散开）；Shift + 右键追加路径点。A 攻击移动、S 停止、H 驻守。I 可选中闲置工蚁，C 让选中工蚁就近续采；选中受损巢室点「派工蚁维修」或选中工蚁右键该建筑，工蚁会耗矿修复。' },
  { t: '建造', d: '点击下方「建造」按钮，移动鼠标会实时显示占地预览与可建原因（绿色可建 / 红色不可建；深水与陡坡不可建），在己方巢区附近左键放置（Esc 取消）。蚁后巢会自动缓慢补充工蚁；生产队列可点 × 取消并退还资源。' },
  { t: '出兵与纪元', d: '选中蚁后巢 / 巢室，在右侧点兵种生产。研究史官堂推进纪元，解锁更强兵种并全族群属性成长。选中生产建筑后右键地面可设集结点。' },
  { t: '主动能力', d: '选中作战兵种后按 Q 放兵种能力；或点能力栏按钮 → 移动鼠标选落点、左键施放、右键取消。E 号令、R 纪元共鸣（均消耗信息素）。' },
  { t: '进化与编队 · 胜利条件', d: '单位作战升级；达条件按 T 进化（如兵蚁→巨颚卫）。Ctrl/⌘+数字 编队、数字键快速选中编队，短间隔连按两次同一数字（或点编队芯片上的 ◎）可平滑聚焦该编队并按队伍范围自动调整视距。P 暂停可看战局统计，并调整音量、边缘滚屏、伤害数字与画质档位（自动保存）；右上可全屏与保存截图。敌方进攻时顶部会发出警报。摧毁敌方蚁后巢即获胜！' },
];
let tutIdx = 0;
function maybeShowTutorial() {
  let seen = false;
  try { seen = localStorage.getItem('ant_epoch_tut_v1') === '1'; } catch { /* ignore */ }
  if (seen) return false;
  const ov = document.getElementById('tutorial');
  const step = document.getElementById('tut-step');
  if (!ov || !step) return false;
  tutIdx = 0;
  game.tutOpen = true;      // 引导期间冻结战场，避免边读边被打
  world.setEdge(0, 0, false);
  ov.classList.remove('hidden');
  const render = () => {
    const s = TUT_STEPS[tutIdx];
    step.innerHTML = `<div class="tut-no">${tutIdx + 1} / ${TUT_STEPS.length}</div><h2>${s.t}</h2><p>${s.d}</p>`;
    document.getElementById('tut-prev').disabled = tutIdx === 0;
    document.getElementById('tut-next').textContent = tutIdx === TUT_STEPS.length - 1 ? '开始游戏' : '下一步';
  };
  document.getElementById('tut-next').onclick = () => {
    if (tutIdx === TUT_STEPS.length - 1) endTutorial();
    else { tutIdx++; render(); }
  };
  document.getElementById('tut-prev').onclick = () => { if (tutIdx > 0) { tutIdx--; render(); } };
  document.getElementById('tut-skip').onclick = () => endTutorial();
  render();
  return true;
}
function endTutorial() {
  const ov = document.getElementById('tutorial');
  if (ov) ov.classList.add('hidden');
  game.tutOpen = false; acc = 0; last = performance.now();
  try { localStorage.setItem('ant_epoch_tut_v1', '1'); } catch { /* ignore */ }
  if (game.sim && game.sim.map) ui.showMapBrief(game.sim.map);   // 引导结束后补上战场简报
}

/* ---------------------------------------------------------------- 流程控制 */
function togglePause() {
  if (!game.running) return;
  const tut = document.getElementById('tutorial');
  if (tut && !tut.classList.contains('hidden')) return;   // 引导进行中不弹出暂停层
  game.paused = !game.paused;
  ui.showPause(game.paused);
  if (game.paused) {
    resetTransientInput(game, world, world.canvas);
    // 暂停时清掉尚未确认的放置/瞄准态，避免恢复后误触发
    clearPendingAction(game, world, ui);
    ui.disarmMinimapOrder?.();
  } else { acc = 0; last = performance.now(); }
  Sound.play('select');
}
function gotoMenu() {
  resetTransientInput(game, world, world.canvas);
  game.tutOpen = false;
  document.getElementById('tutorial')?.classList.add('hidden');
  ui.atlas?.close();
  Sound.stopAmbient();
  clearPendingAction(game, world, ui);
  ui.disarmMinimapOrder?.();
  game.paused = false; game.running = false;
  world.setFollow(false);
  world.setEdge(0, 0, false);
  world.hideCursor();
  world.setHover(null);
  ui.showPause(false);
  ui.setBuildHint('');
  ui.setTerrainHint('');
  ui.clearDamageFloats();
  document.getElementById('hud').classList.add('hidden');
  document.getElementById('end').classList.add('hidden');
  document.getElementById('help').classList.add('hidden');
  const mb = document.getElementById('map-brief');
  if (mb) { mb.classList.remove('show'); mb.classList.add('hidden'); }
  ui.showStart();
  Sound.play('select');
}

/* ---------------------------------------------------------------- 画布拓展 */
function takeScreenshot() {
  try {
    // 先同步渲染一帧，确保 WebGL 绘图缓冲内有内容（renderer 未开 preserveDrawingBuffer）
    world.renderer.render(world.scene, world.camera);
    const url = world.canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ant-epoch_' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.png';
    document.body.appendChild(a); a.click(); a.remove();
    ui.toast('战场截图已保存');
  } catch (err) {
    ui.toast('截图失败：' + (err && err.message ? err.message : err));
  }
}

/* ---------------------------------------------------------------- 主循环 */
let acc = 0, last = performance.now(), frameNo = 0;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (game.running && !game.paused && !game.tutOpen && !game.glLost && game.speed > 0) {
    acc += dt * game.speed;
    const step = 1 / 30;
    let n = 0;
    while (acc >= step && n < 8) { sim.tick(step); acc -= step; n++; }
    world.consumeEffects(sim); // 渲染当帧战斗/技能特效
  }
  // 镜头跟随：把当前选中单位的质心交给渲染层平滑跟随
  if (world.follow && !game.paused) {
    const ids = playerSel();
    if (!ids.length) world.setFollow(false);
    else {
      let x = 0, z = 0, n = 0;
      for (const id of ids) { const u = sim.getUnit(id); if (u) { x += u.x; z += u.z; n++; } }
      if (n) world.setFollowPoint(x / n, z / n);
    }
  }
  // A 侧镜头/音效提示（只读，drainCues 一次性取走）：分发到镜头冲击、战场字幕与程序化音效。
  // 放在主循环单点消费，避免多处 drain 丢提示；无该接口时整段静默跳过（向后兼容）。
  if (game.running && typeof sim.drainCues === 'function') {
    const cues = sim.drainCues();
    if (cues && cues.length && !(ui.settings && ui.settings.cues === false)) {
      world.applyCues(cues);
      ui.pushCueSubtitles(cues);
      Sound.applyCues(cues);
    }
  }
  // 局部战斗热度（A 侧 battleIntensityAt 只读聚合）：6 帧采样一次，驱动镜头持续微推近与环境音压低。
  // 以相机中心为取样点，让「画面里正在打大仗」时氛围自动收紧；无该接口时整段静默跳过。
  if (game.running && !game.glLost && typeof sim.battleIntensityAt === 'function' && world.setBattleHeat) {
    if (frameNo % 6 === 0) {
      let heat = 0;
      try { heat = sim.battleIntensityAt(world.cam.tx, world.cam.tz, 34); } catch (_) { heat = 0; }
      game.heat = Number.isFinite(Number(heat)) ? Math.max(0, Math.min(1, Number(heat))) : 0;
      world.setBattleHeat(game.heat);
    }
  } else if (world.setBattleHeat) {
    game.heat = 0; world.setBattleHeat(0);
  }
  // A 侧细节十只读态势（6 帧采样，与热度同拍）：以镜头中心取样敌方威胁压强，
  // 再取全局战斗能量脉冲；单点分发给 3D 镜头、HUD 晕影 / 态势条与程序化音频，
  // 任一接口缺失或抛错都按 0 回落，绝不打断主循环。
  if (frameNo % 6 === 0) {
    let threat = 0, pulse = 0;
    if (game.running && !game.glLost && typeof sim.threatAt === 'function') {
      try {
        threat = sim.threatAt(world.cam.tx, world.cam.tz, SIDES.PLAYER, 18);
        pulse = typeof sim.battlePulse === 'function' ? sim.battlePulse() : 0;
      } catch (_) { threat = 0; pulse = 0; }
    }
    const cl = v => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0; };
    game.threat = cl(threat); game.pulse = cl(pulse);
    if (world.setThreat) world.setThreat(game.threat, game.pulse);
    if (ui.setThreat) ui.setThreat(game.threat, game.pulse);
    if (Sound.setThreat) Sound.setThreat(game.threat, game.pulse);
    // 空间音频听者：与态势同拍降频更新，镜头平移/旋转后声像跟着变，不增加每帧开销
    if (Sound.setListener) Sound.setListener(world.cam.tx, world.cam.tz, world.cam.yaw, world.cam.dist);
  }
  frameNo++;
  world.syncFrame(sim, game.paused);
  ui.refresh();
  refreshOperationGuide();
  world.update(game.paused ? 0 : dt, dt);   // 暂停冻结场景时间，但相机阻尼仍用真实帧时间推进
  // 昼夜明暗驱动蚁巢环境音起伏；会战处按热度轻微压低底噪，让战斗音效更清晰
  Sound.setAmbient(world.dayFactor * (1 - 0.35 * game.heat));
  requestAnimationFrame(loop);
}

boot();
