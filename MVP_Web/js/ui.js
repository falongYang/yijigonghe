import { campaignRules } from './campaign-objectives.js';
/* RTS 界面层 v2：三资源栏、四域建造、能力/进化、选中信息、小地图、提示、选种/帮助/结局。
 * 仅负责 DOM 与渲染反馈；游戏指令通过 hooks 回调交给 main.js 执行。
 */
import { SPECIES, ERAS } from './data.js';
import {
  BUILDINGS, BUILD_ORDER, UNITS, ERA_NAMES, MAX_ERA, ABILITIES,
  effectiveUnit, effectiveCost, effectiveBuildingCost, researchCost, RESOURCES, RES_ORDER, specialtyOf, DOMAINS,
  DETECTION, combatTags, WEAPONS, ARMOR_MULT, XP_PER_LEVEL, MAX_LEVEL,
  ENEMY_ARCHETYPES, DIFFICULTY, CAMPAIGN, DIFFICULTY_ORDER, CAMPAIGN_SAVE_KEY,
  TERRAIN, HALF_W, HALF_H, mapZones, mapWells, terrainNoise, SKIRMISH_MODIFIERS,
} from './rts.js';
import { SIDES, UNIT_INTENT } from './rts.js';
import { Sound } from './audio.js';
import { drawScouting } from './scouting.js';
import { BattlefieldAtlas } from './atlas.js';
import {unitVisualVisible,DOMAIN_MARKS} from './domain-visuals.js';
import {CompactHUD} from './compact-hud.js';
export function costShortfall(resources,cost) { return RES_ORDER.filter(r=>(cost[r]||0)>(resources[r]||0)).map(r=>`${RESOURCES[r].name}${Math.ceil(cost[r]-(resources[r]||0))}`).join('、'); }
import { campaignSnapshot, campaignLines, campaignReason, objectiveLine } from './campaign-presentation.js';
import { timelineHTML, timelineOverviewHTML, victoryReason, escapeHTML } from './battle-report.js';
import { Profile, cleanName, fmtTime, summary } from './profile.js';
import { Codex, ACHIEVEMENTS, CHALLENGES, CODEX } from './codex.js';

const $ = sel => document.querySelector(sel);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

function costStr(cost) { return RES_ORDER.filter(r => cost[r]).map(r => `${cost[r]}${RESOURCES[r].short}`).join('·'); }
function canAfford(res, cost) { for (const r of RES_ORDER) if (cost[r] && (res[r] || 0) < cost[r]) return false; return true; }
const resHex = r => '#' + ((RESOURCES[r] || RESOURCES.bio).hex).toString(16).padStart(6, '0');

// 天气图标 / 强调色（与昼夜时段图标风格一致的字形；读 A 侧 sim.weather 只读，不新增事件）
const WEATHER_ICON = { clear: '☼', rain: '☂', wind: '❀', mist: '≋', storm: '⚡', resonance: '❂' };
const WEATHER_COLOR = { clear: '#ffe9a8', rain: '#8fb4c8', wind: '#9fe0c0', mist: '#cfe2f0', storm: '#8a9bd0', resonance: '#c7b3ff' };

export class UI {
  constructor(game, hooks) {
    this.game = game;
    this.sim = game.sim;
    this.world = game.world;
    this.hooks = hooks;
    this.selSig = '';
    this._unitKey = null;
    this.sel = { mode: 'skirmish', chapter: 0, difficulty: 'normal', archetype: 'aggressive', modifiers: [] };
    this._campaignProgress = this._loadCampaign();
    this._grpSig = '';
    this._dmgLayer = document.getElementById('dmg-layer');
    this._dmgWindow = 0; this._dmgInWindow = 0;
    // 资源净速率：1s 滑动窗口结算 + 指数平滑，开局首窗跳过避免初始资源发放造成尖峰
    this._rateWin = null; this._rateShown = { bio: 0, min: 0, ph: 0 };
    // 小地图交战图层：dmg / death 事件聚合的短寿热点与消散圈
    this._combatMarks = []; this._deathMarks = [];
    this._suppressCarouselClick = false;
    this._restoreMute();
    this.settings = this._loadSettings();
    this._raidAt = 0;
    this._buildStartSpores();
    this._initTooltip();
    this._buildSpeciesGrid();
    this._buildModeTabs();
    this._buildChapters();
    this._buildDifficulty();
    this._buildArchTabs();
    this._buildModTabs();
    this._buildButtons();
    this._wire();
    this._buildDomainHelp();
    this._initMinimap();
    this._initSettings();
    this.atlas = new BattlefieldAtlas(this);
    this.compact = new CompactHUD(this);
    // 指挥官档案：本机身份 + 战绩（开始页档案卡 / HUD 徽记 / 结算页写回）
    this._profile = Profile.get();
    this._profileNew = this._profile.isNew;
    this._endRecSig = '';
    this._initProfile();
  }

  // ------------------------------------------------- 指挥官档案（本地身份 / 战绩）
  _initProfile() {
    const input = document.getElementById('cc-name');
    const fold = document.getElementById('cc-toggle');
    const body = document.getElementById('cc-body');
    const reset = document.getElementById('cc-reset');
    const hint = document.getElementById('cc-hint');
    if (input) {
      input.value = this._profile.name;
      const commit = () => this._saveProfileName(input.value);
      // 打字时阻断冒泡：避免代号里的 w/a/s/d/f 等字符被当成战场快捷键
      input.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); input.blur(); }
        else if (e.key === 'Escape') { e.preventDefault(); input.value = this._profile.name; input.blur(); }
      });
      input.addEventListener('blur', commit);
      input.addEventListener('input', () => {
        if (!hint) return;
        const v = cleanName(input.value);
        const filtered = v !== input.value.trim();
        const valid = v.length >= 2 && !filtered;
        hint.textContent = v.length < 2
          ? `代号至少 2 个字符 · ${v.length}/12`
          : filtered ? `已过滤特殊字符 · ${v.length}/12 · 按 Enter 保存`
            : `按 Enter 或点击别处保存 · ${v.length}/12`;
        hint.classList.toggle('cc-invalid', !valid);
      });
    }
    // 多标签页同步：另一标签页改了代号或打完一局，本页档案卡 / HUD 徽记即时刷新
    window.addEventListener('storage', e => {
      if (!e || (e.key && e.key !== 'ant_epoch_profile_v1')) return;
      try {
        this._profile = Profile.get();
        this._profileNew = false;
        this._renderProfile();
        if (input) input.value = this._profile.name;
        if (hint) hint.classList.remove('cc-invalid');
      } catch (_) { /* 存储异常时保持当前档案，绝不打断游戏 */ }
    });
    if (fold && body) {
      // 展开 / 收起状态持久化：刷新页面、换标签页都保留上次查看战绩的习惯
      let folded = true;
      try { folded = localStorage.getItem('ant_epoch_cc_fold_v1') !== '0'; } catch { /* 存储不可用 */ }
      body.classList.toggle('hidden', folded);
      fold.setAttribute('aria-expanded', String(!folded));
      fold.textContent = folded ? '⌄' : '⌃';
      fold.onclick = () => {
        const on = body.classList.contains('hidden');
        body.classList.toggle('hidden', !on);
        fold.setAttribute('aria-expanded', String(on));
        fold.textContent = on ? '⌃' : '⌄';
        try { localStorage.setItem('ant_epoch_cc_fold_v1', on ? '0' : '1'); } catch { /* ignore */ }
        Sound.play('select');
      };
    }
    // 档案备份 / 迁移：导出为 JSON 文件（并尽量复制到剪贴板），导入时逐字段校验
    const expBtn = document.getElementById('cc-export');
    const impBtn = document.getElementById('cc-import');
    const file = document.getElementById('cc-file');
    if (expBtn) expBtn.onclick = () => this._exportProfile();
    if (impBtn && file) {
      let importGeneration = 0;
      let pendingReader = null;
      impBtn.onclick = () => { try { file.click(); } catch { this._profileFeedback('当前浏览器不支持读取本地文件', true); } };
      file.onchange = () => {
        const f = file.files && file.files[0];
        if (!f) return;
        const generation = ++importGeneration;
        if (pendingReader) { try { pendingReader.abort(); } catch { /* already finished */ } }
        pendingReader = null;
        try { file.value = ''; } catch { /* allow selecting the same file again */ }
        if (f.size > 65536) {
          this._profileFeedback('导入失败：档案文件过大（上限 64 KB）', true);
          return;
        }
        let reader = null;
        try { reader = new FileReader(); } catch { this._profileFeedback('当前浏览器不支持读取本地文件', true); return; }
        pendingReader = reader;
        reader.onload = () => {
          if (generation !== importGeneration) return;
          pendingReader = null;
          const r = Profile.importText(reader.result);
          if (!r.ok) { this._profileFeedback('导入失败：' + r.error, true); return; }
          this._profile = r.profile;
          this._profileNew = false;
          this._renderProfile();
          const nameInput = document.getElementById('cc-name');
          if (nameInput) nameInput.value = r.profile.name;
          this._profileFeedback(`档案已导入：${r.profile.name} · ${r.profile.games} 局战绩`);
          Sound.play('select');
        };
        reader.onerror = () => {
          if (generation !== importGeneration) return;
          pendingReader = null;
          this._profileFeedback('档案文件读取失败', true);
        };
        try { reader.readAsText(f); } catch { pendingReader = null; this._profileFeedback('档案文件读取失败', true); }
        try { file.value = ''; } catch { /* 允许再次导入同一文件 */ }
      };
    }
    if (reset) {
      reset.onclick = () => {
        if (!this._resetArmed) {
          this._resetArmed = true;
          reset.textContent = '确认重置？再点一次';
          reset.classList.add('armed');
          clearTimeout(this._resetT);
          this._resetT = setTimeout(() => {
            this._resetArmed = false; reset.textContent = '重置战绩'; reset.classList.remove('armed');
          }, 4000);
          return;
        }
        clearTimeout(this._resetT);
        this._resetArmed = false;
        reset.textContent = '重置战绩'; reset.classList.remove('armed');
        this._profile = Profile.reset();
        this._renderProfile();
        this._profileFeedback('战绩已重置，指挥官代号保留');
      };
    }
    this._renderProfile();
  }

  _saveProfileName(raw) {
    const input = document.getElementById('cc-name');
    const hint = document.getElementById('cc-hint');
    if (hint) { hint.textContent = ''; hint.classList.remove('cc-invalid'); }
    if (cleanName(raw) === this._profile.name) { if (input) input.value = this._profile.name; return; }
    const r = Profile.setName(raw);
    if (!r.ok) {
      if (input) input.value = this._profile.name;      // 非法输入回滚，不写盘
      if (hint) { hint.textContent = r.error; hint.classList.add('cc-invalid'); }
      this.toast(r.error);
    } else {
      this._profile = r.profile;
      this._profileNew = false;
      this._profileFeedback((Profile.isSessionOnly() ? '代号已更新：' : '代号已保存：') + r.name);
      Sound.play('select');
    }
    this._renderProfile();
  }

  _renderProfile() {
    const p = this._profile && this._profile.name ? this._profile : (this._profile = Profile.get());
    const s = summary(p), b = s.badge;
    const storage = document.getElementById('cc-storage');
    if (storage) {
      const sessionOnly = Profile.isSessionOnly();
      const message = sessionOnly ? '档案仅在本次会话保留 · 刷新前可导出备份' : '档案已保存到本机';
      if (storage.textContent !== message) storage.textContent = message;
      storage.classList.toggle('is-session', sessionOnly);
    }
    const setVar = (node, v) => { if (node && node.style && node.style.setProperty) node.style.setProperty('--cc-color', v); };
    setVar(document.getElementById('commander-card'), b.color);
    const badge = document.getElementById('cc-badge');
    if (badge) { badge.textContent = b.glyph; badge.title = `${b.label} · 累计 ${b.wins} 胜`; }
    const input = document.getElementById('cc-name');
    if (input && document.activeElement !== input) input.value = p.name;
    const welcome = document.getElementById('cc-welcome');
    if (welcome) welcome.textContent = this._profileNew
      ? '新指挥官 · 已生成临时代号，点击上方即可修改'
      : (p.games ? `欢迎回来 · 已征战 ${p.games} 局 · 胜率 ${s.winRate}%` : '欢迎回来 · 首战即将开始');
    const rank = document.getElementById('cc-rank');
    if (rank) rank.textContent = b.next
      ? `${b.label} · 再赢 ${b.next.min - b.wins} 局晋升${b.next.label}`
      : `${b.label} · 最高徽记`;
    const stats = document.getElementById('cc-stats');
    if (stats) stats.innerHTML =
      `<div><b>${s.games}</b><span>场次</span></div><div><b>${s.winRate}%</b><span>胜率</span></div>` +
      `<div><b>${s.bestWin}</b><span>最快取胜</span></div><div><b>${s.kills}</b><span>累计击杀</span></div>`;
    const recent = document.getElementById('cc-recent');
    if (recent) {
      // 最近 8 局胜负迷你条：一眼看出连胜 / 连败走势，纯展示、不改任何档案字段
      const spark = p.recent.length
        ? '<div class="cc-rh">胜负走势（左旧右新）</div><div class="cc-spark">' +
          p.recent.slice(0, 8).reverse().map(r =>
            `<i class="cc-sp ${r.win ? 'win' : 'lose'}" title="${r.win ? '胜' : '负'} · ${fmtTime(r.sec)}"><span>${r.win ? '胜' : '负'}</span></i>`).join('') +
          '</div>'
        : '';
      recent.innerHTML = spark + (p.recent.length
        ? '<div class="cc-rh">最近对局</div>' + p.recent.slice(0, 3).map(r =>
          `<div class="cc-r"><i class="cc-dot ${r.win ? 'win' : 'lose'}"></i>` +
          `<span>${r.win ? '胜' : '负'} · ${r.mode === 'campaign' ? `第${r.chapter + 1}章` : '遭遇战'} · ${r.species || '—'}</span>` +
          `<b>${fmtTime(r.sec)}</b></div>` + (r.mode === 'campaign' ? `<div class="cc-campaign">${campaignLines(r.campaignResult).map(escapeHTML).join('<br>')}</div>` : '')).join('')
        : '<div class="cc-empty">暂无对局记录 · 打完一局自动写入</div>');
    }
    const chip = document.getElementById('cmd-chip');
    if (chip) {
      chip.textContent = `${b.glyph} ${p.name}`;
      chip.title = `${b.label} · ${p.games} 局 / 胜率 ${s.winRate}%（本机档案，可在开始页修改代号）`;
      setVar(chip, b.color);
    }
    const pp = document.getElementById('pause-profile');
    if (pp) {
      setVar(pp, b.color);
      pp.innerHTML = `<span class="pp-badge">${b.glyph}</span> 指挥官 <b>${p.name}</b>` +
        ` · ${b.label} · ${p.games} 局 / ${s.winRate}% 胜率 <small>（返回菜单可修改代号）</small>`;
    }
  }

  _profileFeedback(message, error = false) {
    const hint = document.getElementById('cc-hint');
    if (hint) {
      hint.textContent = message;
      hint.classList.toggle('cc-invalid', error);
    }
    this.toast(message);
  }

  /** 导出本机指挥官档案为 JSON 备份文件；下载不可用时退化为剪贴板文本。 */
  async _exportProfile() {
    let text = '';
    try { text = Profile.exportText(); } catch { this._profileFeedback('档案导出失败', true); return; }
    const stamp = new Date().toISOString().slice(0, 10);
    try {
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `yijigonghe-profile-${stamp}.json`;
      if (document.body && document.body.appendChild) document.body.appendChild(a);
      a.click();
      if (a.remove) a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 2000);
      this._profileFeedback('已发起 JSON 备份下载');
    } catch {
      try {
        await navigator.clipboard.writeText(text);
        this._profileFeedback('档案 JSON 已复制到剪贴板');
      } catch {
        this._profileFeedback('无法下载或复制档案，请重试', true);
        return;
      }
    }
    Sound.play('select');
  }

  /** 结算写回档案：返回本局是否刷新纪录 / 晋升徽记，供结算页展示。 */
  _recordMatch(s, win, st) {
    const sig = s.settlementId || `${s.battleId}|${s.time}|${win}`;
    if (this._endRecSig === sig && this._endRec?.persisted !== false && this._endRec) return this._endRec;
    const rec = Profile.record({
      settlementId: s.settlementId,
      campaignResult: campaignSnapshot(s.campaignRuntime, s.echoFired),
      win,
      seconds: Math.round(Number(s.time) || 0),
      kills: Math.round(Number(st && st.kills) || 0),
      mode: String(s.mode || 'skirmish'),
      chapter: Math.max(0, Math.round(Number(s.chapter) || 0)),
      species: String((s.sp && s.sp.P && (s.sp.P.name || s.sp.P.id)) || ''),
      difficulty: String((s.difficulty && s.difficulty.name) || ''),
    });
    if (rec.persisted === false) this.toast('战绩存储失败，本次仅保留于当前页面；请检查本机存储权限或空间');
    // 图鉴 / 成就 / 挑战判定：只读快照，解锁状态独立持久化，绝不影响档案与结算。
    try {
      const ev = Codex.evaluate(s, st, win, this._profile);
      if (ev.newAch.length || ev.doneCh.length) rec.unlocks = ev;
    } catch (_) { /* 判定异常绝不阻断结算 */ }
    this._endRecSig = sig;
    this._endRec = rec;
    this._profile = rec.profile;
    this._profileNew = false;
    if (typeof this._renderProfile === 'function') this._renderProfile();
    return rec;
  }

  /** 静音偏好持久化：刷新页面后仍保持用户上次的选择。 */
  _restoreMute() {
    let want = false;
    try { want = localStorage.getItem('ant_epoch_mute') === '1'; } catch { /* ignore */ }
    if (want !== Sound.muted) Sound.toggleMute();
    const b = $('#btn-mute');
    if (b) { b.textContent = Sound.muted ? '♪̸' : '♪'; b.classList.toggle('off', Sound.muted); }
  }

  // ----------------------------------------------------------- 设置（暂停菜单内）
  _loadSettings() {
    const def = { volume: 0.5, edgePan: true, floats: true, fps: true, qAuto: true, quality: 2,
      cues: true, intelDefault: false };
    try {
      const v = JSON.parse(localStorage.getItem('ant_epoch_settings') || 'null');
      return v && typeof v === 'object' ? { ...def, ...v } : def;
    } catch { return def; }
  }
  _saveSettings() {
    try { localStorage.setItem('ant_epoch_settings', JSON.stringify(this.settings)); } catch { /* ignore */ }
  }
  _initSettings() {
    const S = this.settings, pick = id => document.getElementById(id);
    const vol = pick('set-volume');
    if (vol) {
      vol.value = String(Math.round(S.volume * 100));
      const val = pick('set-volume-val');
      if (val) val.textContent = vol.value + '%';
      vol.oninput = () => {
        S.volume = (+vol.value) / 100;
        Sound.setVolume(S.volume);
        if (val) val.textContent = vol.value + '%';
        this._saveSettings();
      };
    }
    for (const [id, key] of [['set-edgepan', 'edgePan'], ['set-floats', 'floats'], ['set-fps', 'fps'],
      ['set-qauto', 'qAuto'], ['set-cues', 'cues'], ['set-intel', 'intelDefault']]) {
      const c = pick(id);
      if (!c) continue;
      c.checked = !!S[key];
      c.onchange = () => {
        S[key] = c.checked; this._applySettings(); this._saveSettings();
        // 「默认开启情报图层」即时生效（取消勾选时也立刻收起，避免设置与实际画面不一致）
        if (key === 'intelDefault' && typeof this._setIntelLayer === 'function') this._setIntelLayer(c.checked);
      };
    }
    const q = pick('set-quality');
    if (q) {
      q.value = String(S.quality);
      q.onchange = () => { S.quality = +q.value; this._applySettings(); this._saveSettings(); };
    }
    this._applySettings();
  }
  _applySettings() {
    const S = this.settings, w = this.world;
    Sound.setVolume(S.volume);
    if (w) {
      if (w.setEdgePan) w.setEdgePan(S.edgePan);
      if (w.setQualityMode) w.setQualityMode(S.qAuto, S.quality);
    }
    const q = document.getElementById('set-quality');
    if (q) q.disabled = !!S.qAuto;
    const perf = document.querySelector('.res-chip.perf');
    if (perf) perf.style.display = S.fps ? '' : 'none';
  }

  /** 建造放置提示：跟随校验结果显示可建 / 不可建原因。 */
  setBuildHint(text, ok = true) {
    const box = document.getElementById('build-hint');
    if (!box) return;
    if (!text) { box.classList.add('hidden'); return; }
    box.textContent = text;
    box.classList.toggle('bad', !ok);
    box.classList.remove('hidden');
  }

  /** 鼠标所指地形：复用小地图图例条显示地貌名与效果。 */
  setTerrainHint(text) {
    const e = document.getElementById('mm-tip');
    if (!e) return;
    const next = text || '白框 视野 · 黄圈 标记 · 金圈 井';
    if (e.textContent !== next) e.textContent = next;
  }

  /** 资源栏信息素井归属：中立 / 我方 / 敌方 / 争夺中。 */
  setWellStatus(wells) {
    const e = document.getElementById('res-well');
    if (!e) return;
    let own = 0, enemy = 0, contest = 0;
    for (const w of wells || []) {
      if (w.contest) contest++;
      if (w.owner === SIDES.PLAYER) own++;
      else if (w.owner === SIDES.ENEMY) enemy++;
    }
    const txt = own && enemy ? `我${own}/敌${enemy}` : own ? `我方 ${own}` : enemy ? `敌方 ${enemy}` : '中立';
    if (e.textContent !== txt) e.textContent = txt;
    e.classList.toggle('own', own > 0 && enemy === 0);
    e.classList.toggle('enemy', enemy > 0 && own === 0);
    e.classList.toggle('contest', contest > 0);
    const chip = e.parentElement;
    if (chip) chip.title = `信息素井：驻兵占领后持续产出信息素（${(wells || []).length} 处）${contest ? ` · ${contest} 处正在争夺` : ''}`;
  }

  /** 敌方进攻波次警报：顶部警告条 + 小地图红闪 + 日志（8s 冷却防刷屏）。 */
  alertRaid() {
    const now = performance.now();
    if (now - this._raidAt < 8000) return;
    this._raidAt = now;
    const bar = document.getElementById('raid-alert');
    if (bar) {
      bar.classList.remove('hidden', 'show');
      void bar.offsetWidth;
      bar.classList.add('show');
      clearTimeout(this._raidT);
      this._raidT = setTimeout(() => bar.classList.add('hidden'), 3600);
    }
    const mm = document.getElementById('minimap-wrap');
    if (mm) {
      mm.classList.remove('raid');
      void mm.offsetWidth;
      mm.classList.add('raid');
      clearTimeout(this._raidMmT);
      this._raidMmT = setTimeout(() => mm.classList.remove('raid'), 2600);
    }
    // 警告条与 #toast 都固定在顶部居中（64px / 56px），且警告条 z-index 116 > toast 60，
    // 同时出现时会直接盖住「敌方能力 / 巢室告急」等高危 toast。突袭期间把 toast 下移到
    // 警告条下方，让两条预警各占一层、互不遮挡；与警告条同寿命（3.6s）后自动复位。
    const toastEl = document.getElementById('toast');
    if (toastEl) {
      toastEl.classList.add('under-raid');
      clearTimeout(this._raidToastT);
      this._raidToastT = setTimeout(() => toastEl.classList.remove('under-raid'), 3600);
    }
    this.addLog({ text: '警报：敌方进攻波次逼近己方巢区，准备迎击！', kind: 'bad' });
  }

  _loadCampaign() {
    try { const n = Number(localStorage.getItem(CAMPAIGN_SAVE_KEY) || 1); return Number.isFinite(n) ? Math.max(1, Math.min(CAMPAIGN.length, Math.floor(n))) : 1; } catch { return 1; }
  }
  _saveCampaign(unlocked) {
    try {
      const raw = Number(localStorage.getItem(CAMPAIGN_SAVE_KEY) || 1);
      const previous = Number.isSafeInteger(raw) && raw > 0 ? raw : 1;
      const next = Math.max(previous, this._campaignProgress, unlocked);
      localStorage.setItem(CAMPAIGN_SAVE_KEY, String(next));
      this._campaignProgress = Math.min(CAMPAIGN.length, next); return true;
    } catch { return false; }
  }

  // ----------------------------------------------------------- 模式
  _buildModeTabs() {
    document.querySelectorAll('.mtab').forEach(t => {
      t.onclick = () => {
        document.querySelectorAll('.mtab').forEach(x => x.classList.remove('on'));
        t.classList.add('on');
        this.sel.mode = t.dataset.mode;
        $('#campaign-opts').classList.toggle('hidden', this.sel.mode !== 'campaign');
        $('#arch-opts').classList.toggle('hidden', this.sel.mode !== 'skirmish');
        $('#mod-opts').classList.toggle('hidden', this.sel.mode !== 'skirmish');
        if (this.sel.mode === 'campaign') this.centerChapterCarousel();
        this._refreshStartBtn();
      };
    });
    // 首屏同步：默认遭遇战，性格与修饰符面板应与模式一致（此前只在点击模式页签后才显隐）
    $('#arch-opts').classList.toggle('hidden', this.sel.mode !== 'skirmish');
    $('#mod-opts').classList.toggle('hidden', this.sel.mode !== 'skirmish');
  }

  // 对局修饰符（仅遭遇战，可多选）：按钮由 SKIRMISH_MODIFIERS 生成，避免文案两处维护。
  _buildModTabs() {
    const wrap = $('#mod-tabs');
    if (!wrap) return;
    wrap.innerHTML = '';
    for (const m of SKIRMISH_MODIFIERS) {
      const b = el('button', 'modtab');
      b.dataset.mod = m.id;
      b.textContent = m.name;
      b.title = m.desc;
      b.setAttribute('aria-pressed', 'false');
      b.onclick = () => {
        const on = !this.sel.modifiers.includes(m.id);
        this.sel.modifiers = on ? [...this.sel.modifiers, m.id] : this.sel.modifiers.filter(id => id !== m.id);
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
        const hint = $('#mod-hint');
        if (hint) {
          const names = this.sel.modifiers.map(id => SKIRMISH_MODIFIERS.find(x => x.id === id)?.name).filter(Boolean);
          hint.textContent = names.length ? `已启用 ${names.length} 项：${names.join(' · ')}` : '不选则按标准规则开局';
        }
        Sound.play('select');
      };
      wrap.appendChild(b);
    }
  }

  /** 战场 HUD 修饰符徽章：只在启用时显示，悬停可看完整说明。 */
  _updateModBadges(s) {
    const box = document.getElementById('mod-badges');
    if (!box) return;
    const active = (s.modifiers && s.modifiers.active) || [];
    const html = active.map(m => `<span class="mod-badge" style="color:${m.color}" title="${SKIRMISH_MODIFIERS.find(x => x.id === m.id)?.desc || ''}">${m.name}</span>`).join('');
    if (box._yjHTML !== html) { box._yjHTML = html; box.innerHTML = html; }
    box.classList.toggle('hidden', !active.length);
  }

  // ----------------------------------------------------------- 战役章节（封面流轮播，参照蚁种选种）
  _buildChapters() {
    const track = $('#ch-track');
    track.innerHTML = '';
    this._chCards = [];
    CAMPAIGN.forEach((ch, i) => {
      const locked = i > this._campaignProgress - 1;
      const card = el('div', 'ch-card' + (locked ? ' locked' : ''));
      card.dataset.ch = i;
      const arch = ENEMY_ARCHETYPES[ch.archetype];
      const mech = ch.mechanic;
      const mechHtml = mech
        ? `<div class="ch-mech" style="border-color:#${mech.color.toString(16).padStart(6, '0')}55">
             <span class="ch-mech-badge" style="background:#${mech.color.toString(16).padStart(6, '0')}22;color:#${mech.color.toString(16).padStart(6, '0')}">◈ ${escapeHTML(mech.label)}</span>
             <span class="ch-mech-desc">${escapeHTML(mech.desc)}</span>
           </div>
           ${mech.bonusObjective ? `<div class="ch-bonus">额外目标：${escapeHTML(mech.bonusObjective.label)}</div>` : ''}`
        : '';
      card.innerHTML = `
        <div class="ch-no">第 ${i + 1} 章</div>
        <div class="ch-era">${ERAS[i].name}</div>
        <div class="ch-time">${ch.time}</div>
        <div class="ch-arch" style="color:#${arch.color.toString(16).padStart(6, '0')}">敌·${arch.name}</div>
        ${mechHtml}
        <div class="ch-obj">主目标：${escapeHTML(mech ? mech.objective.label : ch.objective)}<br>支线：${escapeHTML(campaignRules(i).optional[0].label)}</div>
        ${locked ? '<div class="ch-lock">🔒 未解锁</div>' : ''}`;
      if (!locked) card.onclick = () => this.selectChapter(i);
      track.appendChild(card);
      this._chCards.push(card);
    });
    // 默认选中当前进度内（已解锁）的章节，并居中
    this._chIndex = Math.max(0, Math.min(this._campaignProgress - 1, this.sel.chapter));
    this._wireChapterCarousel();
    this.centerChapterCarousel();
    this.paintChapters();
    requestAnimationFrame(() => this.centerChapterCarousel());
  }

  /** 轮播「跟手拖动」：pointer 捕获 + 实时 translate，抬手按位移吸附到相邻卡。
   *  原先只在 pointerup 判断一次位移（卡片全程不动、移出即失效），拖动感很弱；
   *  这里让卡片实时跟手，并在拖动后抑制那次 click，避免误选章节 / 蚁种。 */
  _wireDragCarousel(grid, track, stepFn, centerFn) {
    if (!grid || !track) return;
    let active = false, sx = 0, base = 0, moved = false, pid = null;
    let suppressClick = false;
    let resetClick;
    const offNow = () => {
      const m = /translateX\(([-\d.]+)px\)/.exec(track.style.transform || '');
      return m ? parseFloat(m[1]) : 0;
    };
    grid.addEventListener('pointerdown', e => {
      if (active || e.isPrimary === false || (e.pointerType === 'mouse' && e.button !== 0)) return;
      active = true; moved = false; sx = e.clientX; base = offNow(); pid = e.pointerId;
      // 原地点击保留卡片作为 click 目标；确定为拖动后才捕获指针。
    });
    grid.addEventListener('pointermove', e => {
      if (!active || e.pointerId !== pid) return;
      const dx = e.clientX - sx;
      if (!moved && Math.abs(dx) > 5) {
        moved = true; grid.classList.add('dragging');
        try { grid.setPointerCapture(pid); } catch { /* 老浏览器忽略 */ }
      }
      if (moved) {
        track.style.transform = `translateX(${base + dx}px)`;
        if (e.cancelable && typeof e.preventDefault === 'function') e.preventDefault();
      }
    });
    const end = e => {
      if (!active || e.pointerId !== pid) return;
      active = false;
      grid.classList.remove('dragging');
      try { if (pid != null) grid.releasePointerCapture(pid); } catch { /* ignore */ }
      pid = null;
      const cancelled = e.type !== 'pointerup';
      const dx = Number.isFinite(e.clientX) ? e.clientX - sx : 0;
      const cardW = (track.firstElementChild && track.firstElementChild.offsetWidth) || 240;
      if (moved && !cancelled && Math.abs(dx) > 18) {
        const n = Math.max(1, Math.min(3, Math.round(Math.abs(dx) / (cardW * 0.6))));
        stepFn(dx < 0 ? n : -n);   // centerFn 由 stepFn 内部的 select* 触发
      } else centerFn();           // 轻拖 / 原地点击：回弹到当前卡
      if (moved) {
        suppressClick = !cancelled;
        clearTimeout(resetClick);
        resetClick = setTimeout(() => { suppressClick = false; }, 150);
      }
      moved = false;
    };
    grid.addEventListener('pointerup', end);
    grid.addEventListener('pointercancel', end);
    grid.addEventListener('lostpointercapture', end);
    grid.addEventListener('pointerleave', e => { if (!moved) end(e); });
    grid.addEventListener('dragstart', e => e.preventDefault());
    // 拖动后的那次 click 不应选中卡片（capture 阶段拦截，避免 drag 结束时误触）
    grid.addEventListener('click', e => {
      if (suppressClick) {
        suppressClick = false;
        e.preventDefault(); e.stopPropagation();
      }
    }, true);
  }

  _wireChapterCarousel() {
    const grid = $('#ch-carousel');
    $('#ch-prev').onclick = () => this.stepCh(-1);
    $('#ch-next').onclick = () => this.stepCh(1);
    grid.tabIndex = 0;
    grid.onkeydown = e => { if (e.key === 'ArrowUp') this.stepCh(-1); else if (e.key === 'ArrowDown') this.stepCh(1); };
    this._wireDragCarousel(grid, $('#ch-track'), d => this.stepCh(d), () => this.centerChapterCarousel());
    window.addEventListener('resize', () => this.centerChapterCarousel());
  }

  selectChapter(i) {
    const frontier = this._campaignProgress - 1;   // 已解锁的最高章节
    i = Math.max(0, Math.min(frontier, i));
    this._chIndex = i;
    this.sel.chapter = i;
    this.centerChapterCarousel();
    this.paintChapters();
    this._refreshStartBtn();
  }

  stepCh(d) {
    const frontier = this._campaignProgress - 1;
    let i = this._chIndex + d;
    if (i < 0) i = 0;
    if (i > frontier) i = frontier;
    this.selectChapter(i);
  }

  centerChapterCarousel() {
    const grid = $('#ch-carousel');
    const track = $('#ch-track');
    if (!grid || !track || !this._chCards || !this._chCards.length) return;
    const cardW = this._chCards[0].offsetWidth || 230;
    const step = cardW + 18;
    const cs = getComputedStyle(grid);
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const avail = grid.clientWidth - padL - padR;
    const off = padL + avail / 2 - cardW / 2 - this._chIndex * step;
    track.style.transform = `translateX(${off}px)`;
  }

  paintChapters() {
    this._chCards.forEach((c, idx) => {
      c.classList.remove('on', 'prev', 'next', 'far');
      const d = idx - this._chIndex;
      if (idx === this.sel.chapter) c.classList.add('on');
      else if (d === -1) c.classList.add('prev');
      else if (d === 1) c.classList.add('next');
      else if (d !== 0) c.classList.add('far');
    });
    const prev = $('#ch-prev'), next = $('#ch-next');
    if (prev) prev.disabled = this._chIndex <= 0;
    if (next) next.disabled = this._chIndex >= this._campaignProgress - 1;
  }

  // ----------------------------------------------------------- 难度
  /** 把 A 侧 DIFFICULTY 的战术系数翻译成玩家可读的情报（只读常量，不改 A 侧数据）。
   *  三档共用同一种分组结构，切换难度时 chip 数量稳定、不产生布局跳动。 */
  _diffIntel(d) {
    const num = v => Number(v || 0).toFixed(2).replace(/\.00$/, '');
    const pct = v => Math.round(Number(v || 0) * 100) + '%';
    const groups = [{
      cls: '', text: `经济 ×${num(d.ecoMul)} · 兵力 ×${num(d.armyMul)} · 决策间隔 ×${num(d.thinkMul)}`,
    }];
    const ai = [];
    if (d.targeting > 0) ai.push(`索敌 ${pct(d.targeting)}`);
    if (d.defense > 0) ai.push(`回防 ${pct(d.defense)}`);
    if (d.repair > 0) ai.push(`维修 ${pct(d.repair)}`);
    if (d.abilitySmart > 0) ai.push('智能施法');
    if (d.waveReinforce > 0) ai.push('波次增援');
    groups.push({ cls: 'db-ai', text: ai.length ? 'AI ' + ai.join(' · ') : 'AI 基础行为（无战术强化）' });
    const extras = (d.aiAbilities || []).map(k => (ABILITIES[k] && ABILITIES[k].name) || k);
    groups.push({ cls: extras.length ? 'db-extra' : '', text: extras.length ? '额外能力：' + extras.join('、') : '额外能力：无' });
    return groups;
  }
  _buildDifficulty() {
    const hint = $('#diff-hint');
    const brief = $('#diff-brief');
    const set = (id) => {
      this.sel.difficulty = id;
      document.querySelectorAll('.dtab').forEach(tab => {
        const selected = tab.dataset.diff === id;
        tab.classList.toggle('on', selected);
        tab.setAttribute('aria-pressed', String(selected));
      });
      const d = DIFFICULTY[id];
      hint.textContent = d.desc;
      if (brief) {
        brief.innerHTML = '';
        for (const g of this._diffIntel(d)) {
          const chip = el('span', 'db-chip' + (g.cls ? ' ' + g.cls : ''));
          chip.textContent = g.text;            // 走 textContent，不把常量拼进 innerHTML
          brief.appendChild(chip);
        }
      }
    };
    document.querySelectorAll('.dtab').forEach(t => {
      const d = DIFFICULTY[t.dataset.diff];
      if (d) t.title = `${d.name}：${d.desc}\n` + this._diffIntel(d).map(g => g.text).join('\n');
      t.onclick = () => set(t.dataset.diff);
    });
    set('normal');
  }


  // ----------------------------------------------------------- 选种（立体封面流轮播）
  _buildSpeciesGrid() {
    const track = $('#sp-track');
    track.innerHTML = '';
    this._picked = null;
    this._spCards = [];
    SPECIES.forEach((sp, i) => {
      const card = el('div', 'sp-card');
      card.dataset.id = sp.id;
      const spec = DOMAINS[specialtyOf(sp.id)].key;
      const accent = sp.glow || sp.color;
      card.innerHTML = `
        <img src="${sp.img}" alt="${sp.name}" loading="lazy">
        <div class="sp-meta">
          <b>${sp.name}</b><small>${sp.latin}</small>
          <span class="sp-role" style="background:${accent}">专长·${spec}</span>
        </div>
        <div class="sp-perk">${(sp.perks[0] || ['', ''])[0]}</div>`;
      card.onclick = () => this.selectSpecies(i);
      track.appendChild(card);
      this._spCards.push(card);
    });
    this._spIndex = 0;
    this._wireCarousel();
    this.centerCarousel();
    this.paintCards();
  }

  _wireCarousel() {
    const grid = $('#species-carousel');
    $('#sp-prev').onclick = () => this.stepSp(-1);
    $('#sp-next').onclick = () => this.stepSp(1);
    grid.tabIndex = 0;
    grid.onkeydown = e => { if (e.key === 'ArrowLeft') this.stepSp(-1); else if (e.key === 'ArrowRight') this.stepSp(1); };
    this._wireDragCarousel(grid, $('#sp-track'), d => this.stepSp(d), () => this.centerCarousel());
    window.addEventListener('resize', () => this.centerCarousel());
  }

  selectSpecies(i) {
    i = Math.max(0, Math.min(this._spCards.length - 1, i));
    this._spIndex = i;
    const sp = SPECIES[i];
    this._picked = sp.id;
    this.sel.species = sp.id;
    this.centerCarousel();
    this.paintCards();
    $('#pick-hint').textContent = `${sp.name} · ${sp.tagline}（专长 ${DOMAINS[specialtyOf(sp.id)].key}）`;
    $('#btn-start').classList.add('ready');
    this._refreshStartBtn();
    // +增量 hook: 渲染 4 域热力图 + 胜率匹配徽章（只追加一行，不改既有）
    this._ensureSpeciesOverlayHosts(); this._renderHeatmap(sp); this._renderMatchBadge(sp);
  }

  stepSp(d) {
    const n = this._spCards.length;
    let i = this._spIndex + d;
    if (i < 0) i = 0; if (i > n - 1) i = n - 1;
    this.selectSpecies(i);
  }

  centerCarousel() {
    const grid = $('#species-carousel');
    const track = $('#sp-track');
    if (!grid || !track || !this._spCards.length) return;
    const cardW = this._spCards[0].offsetWidth || 250;
    const step = cardW + 20;
    // 计入左右内边距（轮播框 padding），把选中卡精确居中到内容区而非边框，
    // 这样选中卡与相邻卡都不会被屏幕边缘裁切，左右箭头也落在留白槽里、不压图片
    const cs = getComputedStyle(grid);
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const avail = grid.clientWidth - padL - padR;
    const off = padL + avail / 2 - cardW / 2 - this._spIndex * step;
    track.style.transform = `translateX(${off}px)`;
  }

  paintCards() {
    this._spCards.forEach((c, idx) => {
      c.classList.remove('on', 'prev', 'next', 'far');
      const d = idx - this._spIndex;
      if (d === 0) c.classList.add('on');
      else if (d === -1) c.classList.add('prev');
      else if (d === 1) c.classList.add('next');
      else c.classList.add('far');
    });
    const prev = $('#sp-prev'), next = $('#sp-next');
    if (prev) prev.disabled = this._spIndex <= 0;
    if (next) next.disabled = this._spIndex >= this._spCards.length - 1;
  }

  // 敌方性格（仅遭遇战可选）
  _buildArchTabs() {
    document.querySelectorAll('.atab').forEach(t => {
      t.onclick = () => {
        document.querySelectorAll('.atab').forEach(x => x.classList.remove('on'));
        t.classList.add('on');
        this.sel.archetype = t.dataset.arch;
        // +增量 hook: 性格变更时重绘匹配徽章（只追加一行，不改既有）
        const pickedIdx = SPECIES.findIndex(s => s.id === this._picked);
        if (pickedIdx >= 0) this._renderMatchBadge(SPECIES[pickedIdx]);
      };
    });
  }

  _refreshStartBtn() {
    $('#btn-start').disabled = !(this._picked && (this.sel.mode !== 'campaign' || this.sel.chapter <= this._campaignProgress - 1));
  }
  showStart() {
    $('#start').classList.remove('hidden');
    this._buildChapters();
    this._campaignProgress = this._loadCampaign();
    if (this._picked) {
      const idx = SPECIES.findIndex(s => s.id === this._picked);
      this.selectSpecies(idx >= 0 ? idx : 0);
    } else {
      this.selectSpecies(0);   // 默认选中首个蚁种，使「进入战场」按钮默认可用
    }
    this._refreshStartBtn();
    this._endRecSig = ''; this._endRec = null;   // 新一局允许再次结算写回
    this._renderProfile();                        // 返回菜单时刷新档案卡最新战绩
  }
  hideStart() { $('#start').classList.add('hidden'); }

  // ----------------------------------------------------------- 建造按钮
  _buildButtons() {
    const row = $('#build-buttons');
    row.innerHTML = '';
    this._bbtns = {};
    this._bcost = {};   // 缓存造价文本，避免每帧重排
    for (const type of BUILD_ORDER) {
      const b = BUILDINGS[type];
      const btn = el('button', 'bbtn');
      btn.innerHTML = `<b>${b.name}</b><small></small>`;
      btn.title = b.desc;
      btn.onclick = () => {
        if(this.game.paused)return;
        const shortage=costShortfall(this.sim.res.P,effectiveBuildingCost(type,this.sim.sp.P,this.sim.era.P));
        if(shortage){this.toast('缺少：'+shortage);return;}
        this.hooks.onBuild(type);
      };
      row.appendChild(btn);
      this._bbtns[type] = btn;
      this._bcost[type] = null;
      // 悬浮 tooltip：实时造价 + 专长域折扣提示
      this.attachTip(btn, () => {
        const cost = effectiveBuildingCost(type, this.sim.sp.P, this.sim.era.P);
        const spec = specialtyOf(this.sim.sp.P.id);
        const disc = (b.domain && b.domain === spec) ? ' <span class="tip-disc">专长域·造价−25%</span>' : '';
        return `<b>${b.name}</b><br><span class="tip-desc">${b.desc}</span><br><span class="tip-cost">造价 ${costStr(cost)}</span>${disc}`;
      });
    }
  }

  // 能力进入瞄准态时高亮对应按钮（由 main.js 在 beginAbility/cancelAbility 调用）
  setArmedAbility(key) {
    for (const [id, k] of [['#ab-rally', 'a_rally'], ['#ab-reso', 'a_resonance'], ['#ab-unit', this._unitKey]]) {
      const btn = $(id); if (!btn) continue;
      btn.classList.toggle('armed', !!key && k === key);
    }
  }

  _wire() {
    $('#btn-start').onclick = () => { if (this._picked) this.hooks.onStart(this._picked, this.sel); };
    $('#btn-mute').onclick = () => {
      const muted = Sound.toggleMute();
      try { localStorage.setItem('ant_epoch_mute', muted ? '1' : '0'); } catch { /* ignore */ }
      $('#btn-mute').textContent = muted ? '♪̸' : '♪';
      $('#btn-mute').classList.toggle('off', muted);
    };
    $('#btn-shot').onclick = () => { if (this.hooks.onScreenshot) this.hooks.onScreenshot(); };
    $('#btn-fullscreen').onclick = () => {
      const d = document.documentElement;
      if (!document.fullscreenElement) {
        const p = d.requestFullscreen && d.requestFullscreen();
        if (p && p.catch) p.catch(() => this.toast('当前浏览器未允许全屏'));
      } else if (document.exitFullscreen) document.exitFullscreen();
      setTimeout(() => { if (this.world && this.world.resize) this.world.resize(); }, 180);
    };
    document.addEventListener('fullscreenchange', () => { if (this.world && this.world.resize) this.world.resize(); });
    // 生产队列：点 × 取消并退还资源；点 ↑ 置顶插队（事件委托，避免进度刷新重绘时丢失监听）
    $('#sel-body').addEventListener('click', e => {
      const b = this.sim.selectedBuilding != null ? this.sim.getBuilding(this.sim.selectedBuilding) : null;
      const top = e.target.closest('.q-top');
      if (top) { if (b && this.hooks.onPrioritizeProduce) { this.hooks.onPrioritizeProduce(b.id, +top.dataset.q); this.selSig = ''; } return; }
      const btn = e.target.closest('.q-cancel');
      if (!btn) return;
      if (b && this.hooks.onCancelProduce) { this.hooks.onCancelProduce(b.id, +btn.dataset.q); this.selSig = ''; }
    });
    $('#btn-help').onclick = () => $('#help').classList.remove('hidden');
    $('#btn-help-hud').onclick = () => $('#help').classList.remove('hidden');
    $('#btn-help-close').onclick = () => $('#help').classList.add('hidden');
    $('#btn-restart').onclick = () => this.hooks.onRestart();
    $('#btn-menu').onclick = () => this.hooks.onPause();
    $('#btn-era').onclick = () => this.toggleEraPanel();
    $('#btn-era-close').onclick = () => $('#era-panel').classList.add('hidden');
    $('#btn-codex').onclick = () => this.toggleCodexPanel();
    $('#btn-codex-hud').onclick = () => this.toggleCodexPanel();
    $('#btn-codex-close').onclick = () => $('#codex-panel').classList.add('hidden');
    document.querySelectorAll('.cx-tab').forEach(t => {
      t.onclick = () => this._switchCodexTab(t.dataset.cx);
    });
    $('#pause-resume').onclick = () => this.hooks.onPause();
    $('#pause-help').onclick = () => $('#help').classList.remove('hidden');
    $('#pause-restart').onclick = () => this.hooks.onRestart();
    $('#pause-menu').onclick = () => this.hooks.onMenu();
    $('#btn-end-restart').onclick = () => this.hooks.onRestart();
    $('#btn-end-menu').onclick = () => { $('#end').classList.add('hidden'); this.showStart(); };
    const endCopy = $('#btn-end-copy');
    if (endCopy) endCopy.onclick = () => this._copyBattleReport();
    $('#speeds').onclick = e => {
      const b = e.target.closest('.tbtn'); if (!b) return;
      document.querySelectorAll('#speeds .tbtn').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      this.hooks.onSpeed(+b.dataset.s);
    };
    $('#ab-rally').onclick = () => this.hooks.onAbility('a_rally');
    $('#ab-reso').onclick = () => this.hooks.onAbility('a_resonance');
    $('#ab-unit').onclick = () => { if (this._unitKey) this.hooks.onAbility(this._unitKey); };
    $('#ab-evo').onclick = () => { const id = this._soloUnit(); if (id != null) this.hooks.onEvolve(id); };
    // 能力按钮悬浮 tooltip
    this.attachTip($('#ab-rally'), () => this._abilityTip('a_rally'));
    this.attachTip($('#ab-reso'), () => this._abilityTip('a_resonance'));
    this.attachTip($('#ab-unit'), () => this._abilityTip(this._unitKey));
    this.attachTip($('#ab-evo'), () => {
      const id = this._soloUnit();
      if (id == null) return '<b>进化(T)</b><br><span class="tip-desc">选中单个可进化的作战单位后可用。</span>';
      const u = this.sim.getUnit(id);
      const to = UNITS[UNITS[u.type].evolveTo].name;
      return `<b>进化 → ${to}(T)</b><br><span class="tip-desc">作战升级，达等级/纪元/矿物条件后可进化，大幅强化属性。</span>`;
    });
  }

  _soloUnit() {
    const s = this.sim;
    if (s.selected.size === 1) { const id = [...s.selected][0]; const u = s.getUnit(id); if (u && u.side === SIDES.PLAYER) return id; }
    return null;
  }

  _abilityTip(key) {
    if (!key) return '<b>兵种能力(Q)</b><br><span class="tip-desc">选中作战兵种后显示其专属能力。</span>';
    const a = ABILITIES[key];
    const hot = { a_rally: 'E', a_resonance: 'R' }[key] || 'Q';
    return `<b>${a.name}</b> <span class="tip-hot">[${hot}]</span><br><span class="tip-desc">${a.desc}</span><br><span class="tip-cost">消耗 ${a.cost} 素 · 冷却 ${a.cd}s</span>`;
  }

  // 编队指示：根据 main.js 维护的 game.groups 渲染快捷编队芯片（实时存活数量 + 点击重选 + 空编队自动清理）
  _refreshGroups() {
    const g = this.game.groups || {};
    // 清理已全灭的编队，并把每个编队裁剪为仍存活的己方单位 id
    for (const k of Object.keys(g)) {
      const alive = (g[k] || []).filter(id => { const u = this.sim.getUnit(id); return u && u.side === SIDES.PLAYER; });
      if (!alive.length) delete g[k]; else g[k] = alive;
    }
    const sig = Object.keys(g).sort().map(k => k + ':' + g[k].length).join(',');
    if (sig === this._grpSig) return;
    this._grpSig = sig;
    const box = document.getElementById('groups');
    if (!box) return;
    box.innerHTML = '';
    for (const k of Object.keys(g)) {
      if (!g[k] || !g[k].length) continue;
      const chip = el('div', 'grp-chip', `${k}<small>×${g[k].length}</small>`);
      chip.title = `编队 ${k} · 按 ${k} 快速选中 · 连按两次或点 ◎ 聚焦镜头（${g[k].length} 只存活）`;
      chip.onclick = () => {
        const ids = g[k]; if (!ids || !ids.length) return;
        this.sim.selected.clear(); this.sim.selectedBuilding = null;
        ids.forEach(id => this.sim.selected.add(id));
        this.toast(`选中编队 ${k}（${ids.length} 只）`);
      };
      // 双击（桌面）与 ◎ 小按钮（触屏/鼠标）共用 main 的统一聚焦入口：
      // 同时选中、平滑跳到队伍质心，并按队伍散布自适应视距。
      const focusBtn = el('span', 'grp-focus', '◎');
      focusBtn.title = `聚焦编队 ${k} 的镜头`;
      focusBtn.onclick = ev => {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        if (this.hooks && typeof this.hooks.onGroupFocus === 'function') this.hooks.onGroupFocus(k);
      };
      chip.appendChild(focusBtn);
      chip.ondblclick = () => {
        if (this.hooks && typeof this.hooks.onGroupFocus === 'function') this.hooks.onGroupFocus(k);
      };
      box.appendChild(chip);
    }
  }

  // ----------------------------------------------------------- 小地图
  _initMinimap() {
    this.mm = $('#minimap');
    this.mmx = this.mm.getContext('2d');
    this._mmBase = null; this._mmBaseName = '';   // 地形底图缓存（换地图时重建）
    // 点击 / 拖拽小地图跳转镜头（与 _drawMinimap 的 HW/HH 映射对应）
    const HW = HALF_W, HH = HALF_H;
    // 屏幕像素 → 战术坐标：钳制到 0..1，避免指针滑出画布时算出图外坐标
    const mapPoint = e => {
      const rect = this.mm.getBoundingClientRect();
      const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / (rect.width || 1)));
      const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / (rect.height || 1)));
      return { x: px * 2 * HW - HW, z: py * 2 * HH - HH };
    };
    const jump = e => {
      const p = mapPoint(e);
      if (this.hooks.onMinimap) this.hooks.onMinimap(p.x, p.z);
    };
    /** 战术指令：与镜头跳转分开，右键 / 下令按钮共用，镜头保持原地。 */
    const issue = e => {
      if (this._mmOrderArmed) this.setMinimapOrderArmed(false);
      const p = mapPoint(e);
      if (this.hooks.onMinimapOrder) {
        this.hooks.onMinimapOrder(p.x, p.z, { append: !!e.shiftKey, attackMove: !!e.altKey });
      }
    };
    // 统一走 Pointer Events：鼠标点击 / 拖动照旧，触屏点按与拖动小地图同样能跳转镜头。
    // pointerdown 上 preventDefault 可抑制浏览器补发的兼容鼠标事件，避免一次点击跳两次。
    this._mmDrag = false; this._mmPid = null;
    this.mm.addEventListener('pointerdown', e => {
      if (e.isPrimary === false || this._mmDrag) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.cancelable && typeof e.preventDefault === 'function') e.preventDefault();
      // 下令态：一次点按 = 给选中单位下达移动指令，用完即收，避免后续拖图被误判为指令
      if (this._mmOrderArmed) {
        issue(e);
        return;
      }
      this._mmDrag = true; this._mmPid = e.pointerId;
      try { this.mm.setPointerCapture(e.pointerId); } catch { /* 老浏览器忽略 */ }
      jump(e);
    });
    window.addEventListener('pointermove', e => {
      if (!this._mmDrag) return;
      if (this._mmPid != null && e.pointerId != null && e.pointerId !== this._mmPid) return;
      jump(e);
    });
    const endDrag = e => {
      if (e.pointerId !== this._mmPid) return;
      this._mmDrag = false;
      this._mmPid = null;
    };
    this.mm.addEventListener('lostpointercapture', endDrag);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    // 桌面右键 = 小地图下令（Shift 追加路径点 / Alt 攻击移动）。
    // pointerdown 已忽略非左键，因此右键不会顺带把镜头跳走。
    this.mm.addEventListener('contextmenu', e => {
      if (e.cancelable && typeof e.preventDefault === 'function') e.preventDefault();
      if (e.pointerType && e.pointerType !== 'mouse') return;
      issue(e);
    });
    this.mm.style.cursor = 'crosshair';
    const tip = $('#mm-tip');
    if (tip) tip.textContent = '白框 视野 · 红晕 交战 · 黄圈 标记 · 金圈 井 · 右键 下令';
    // 情报图层开关（读 A 侧 intelBlips()/minimapSpec() 只读汇总）
    this.intelLayer = false;
    const intelBtn = document.getElementById('mm-intel');
    if (intelBtn) intelBtn.onclick = () => this.toggleIntelLayer();
    // 小地图战术图层：0 关闭 / 1 敌军密度 / 2 我军密度 / 3 资源储量 / 4 侦察覆盖 / 5 指令队列
    this.mmLayer = 0;
    const layerBtn = document.getElementById('mm-layer');
    if (layerBtn) layerBtn.onclick = () => this.cycleMinimapLayer();
    // 触屏 / 平板没有右键：点「下令」进入一次性下令态，再轻点小地图即可下达指令
    const orderBtn = document.getElementById('mm-order');
    if (orderBtn) orderBtn.onclick = () => {
      const on = this.setMinimapOrderArmed(!this._mmOrderArmed);
      this.toast(on ? '小地图下令已开启：点一下地图给选中单位下令（Esc 取消）' : '已退出小地图下令模式');
    };
    this.setMinimapOrderArmed(false);
    // 偏好「默认开启情报图层」在构造时即生效（不依赖设置面板被打开过）
    this._setIntelLayer(!!(this.settings && this.settings.intelDefault));
  }

  /** 小地图下令态开关：按钮高亮、aria-pressed 与指针样式同步。 */
  setMinimapOrderArmed(on) {
    this._mmOrderArmed = !!on;
    const btn = document.getElementById('mm-order');
    if (btn) {
      if (btn.classList && typeof btn.classList.toggle === 'function') btn.classList.toggle('on', this._mmOrderArmed);
      if (typeof btn.setAttribute === 'function') btn.setAttribute('aria-pressed', String(this._mmOrderArmed));
      btn.title = this._mmOrderArmed
        ? '小地图下令已开启：点击/轻点小地图下达移动指令（Esc 取消）'
        : '小地图下令：开启后点击小地图给选中单位下令（桌面也可直接右键）';
    }
    if (this.mm && this.mm.style) this.mm.style.cursor = this._mmOrderArmed ? 'cell' : 'crosshair';
    return this._mmOrderArmed;
  }
  /** Esc 逐层收起时优先退出下令态；返回是否确实取消了待下指令。 */
  disarmMinimapOrder() {
    if (!this._mmOrderArmed) return false;
    this.setMinimapOrderArmed(false);
    this.toast('已退出小地图下令模式');
    return true;
  }

  /** 直接设定情报图层状态（供快捷键、按钮与设置项共用）。 */
  _setIntelLayer(on) {
    this.intelLayer = !!on;
    const btn = document.getElementById('mm-intel');
    if (btn) btn.classList.toggle('on', this.intelLayer);
    const lg = document.getElementById('mm-intel-legend');
    if (lg) {
      lg.classList.toggle('hidden', !this.intelLayer);
      if (this.intelLayer) this._renderIntelLegend();
    }
    const tip = document.getElementById('mm-tip');
    if (tip) tip.textContent = this.intelLayer
      ? '情报层：敌方聚簇热区 · 危害 / 共振 / 事件点标'
      : '白框 视野 · 红晕 交战 · 黄圈 标记 · 金圈 井';
    return this.intelLayer;
  }

  /** 切换小地图情报图层：敌方聚簇热区 + 危害/共振/事件点标 + 类别图例。 */
  toggleIntelLayer() {
    const on = this._setIntelLayer(!this.intelLayer);
    // 同步「默认开启」偏好，让下一次开局保持当前选择
    if (this.settings) { this.settings.intelDefault = on; this._saveSettings(); }
    const box = document.getElementById('set-intel');
    if (box) box.checked = on;
    return on;
  }

  /** 循环切换小地图战术图层：0 关闭 → 1 敌军 → 2 我军 → 3 资源 → 4 侦察 → 5 指令 → 0。 */
  cycleMinimapLayer() {
    this.mmLayer = (this.mmLayer + 1) % 6;
    return this._setMinimapLayer(this.mmLayer);
  }
  _setMinimapLayer(n) {
    this.mmLayer = Math.max(0, Math.min(5, n | 0));
    const names = ['', '敌军密度', '我军密度', '资源储量', '侦察覆盖', '指令队列'];
    const btn = document.getElementById('mm-layer');
    if (btn) {
      btn.classList.toggle('on', this.mmLayer > 0);
      btn.textContent = this.mmLayer > 0 ? names[this.mmLayer] : '图层 L';
    }
    const tip = document.getElementById('mm-tip');
    if (tip && this.mmLayer > 0) tip.textContent = `战术图层：${names[this.mmLayer]}`;
    return this.mmLayer;
  }

  /** 图层叠加绘制：在主小地图上按当前 mmLayer 叠加一层态势信息。 */
  _drawMinimapLayer(g, s, toX, toY, W, H) {
    const L = this.mmLayer;
    if (!L) return;
    const HW = HALF_W, HH = HALF_H;
    const cols = 10, rows = 7, cw = W / cols, ch = H / rows;
    if (L === 1 || L === 2) {
      // 敌军 / 我军密度热区
      const side = L === 1 ? SIDES.ENEMY : SIDES.PLAYER;
      const col = L === 1 ? '255,110,80' : '126,240,160';
      const heat = new Float32Array(cols * rows);
      let max = 1;
      for (const u of (s.units || [])) {
        if (u.hp <= 0 || u.side !== side) continue;
        const i = Math.min(cols - 1, Math.max(0, Math.floor((u.x + HW) / (2 * HW) * cols)));
        const j = Math.min(rows - 1, Math.max(0, Math.floor((u.z + HH) / (2 * HH) * rows)));
        heat[j * cols + i] += 1; if (heat[j * cols + i] > max) max = heat[j * cols + i];
      }
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const v = heat[j * cols + i]; if (v <= 0) continue;
        g.fillStyle = `rgba(${col},${(0.12 + 0.5 * (v / max)).toFixed(2)})`;
        g.fillRect(i * cw + 1, j * ch + 1, cw - 2, ch - 2);
      }
      return;
    }
    if (L === 3) {
      // 资源储量：按剩余比例着色的圆点，大小随储量
      for (const n of (s.nodes || [])) {
        const k = Math.max(0.2, Math.min(1, n.amount / n.max));
        const col = resHex(n.res);
        const r = 1.5 + k * 3.5;
        g.globalAlpha = 0.85; g.fillStyle = col;
        g.beginPath(); g.arc(toX(n.x), toY(n.z), r, 0, 6.28); g.fill();
        g.globalAlpha = 1;
      }
      return;
    }
    if (L === 4) {
      // 侦察覆盖：白框=当前视野，灰=已探索，虚线=最后目击
      for (const u of (s.units || [])) {
        if (u.side !== SIDES.PLAYER || u.hp <= 0) continue;
        const rr = (u.domain === 'air' ? 42 : 30) / (2 * HW) * W;
        g.strokeStyle = 'rgba(230,240,220,0.20)'; g.lineWidth = 1;
        g.setLineDash([2, 3]);
        g.beginPath(); g.arc(toX(u.x), toY(u.z), rr, 0, 6.28); g.stroke();
        g.setLineDash([]);
      }
      // 最后目击/敌方建筑：红点
      for (const b of (s.buildings || [])) {
        if (b.side !== SIDES.ENEMY || b.hp <= 0) continue;
        g.fillStyle = 'rgba(255,120,90,0.8)';
        g.beginPath(); g.arc(toX(b.x), toY(b.z), 2.6, 0, 6.28); g.fill();
      }
      return;
    }
    if (L === 5) {
      // 指令队列：选中单位的当前目标点，黄色箭头
      const sel = (s.selected && s.selected.size) ? [...s.selected] : [];
      for (const id of sel) {
        const u = (typeof s.getUnit === 'function') ? s.getUnit(id) : (s.units || []).find(x => x.id === id);
        if (!u || u.hp <= 0 || !u.target) continue;
        const tx = u.target.x, tz = u.target.z;
        if (u.side !== SIDES.PLAYER) continue;
        if (!Number.isFinite(tx) || !Number.isFinite(tz)) continue;
        const x0 = toX(u.x), y0 = toY(u.z), x1 = toX(tx), y1 = toY(tz);
        g.strokeStyle = 'rgba(255,215,120,0.85)'; g.lineWidth = 1.6;
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
        g.fillStyle = 'rgba(255,215,120,0.95)';
        g.beginPath(); g.arc(x1, y1, 2.4, 0, 6.28); g.fill();
      }
      return;
    }
  }

  /** 来袭预警：敌方单位逼近我方建筑（阈值内）时，在小地图对应位置绘制红色脉冲点，
   *   并在顶边画一条脉冲告警条。纯读取 sim 状态，不做任何写入。 */
  _drawIncomingWarning(g, s, toX, toY, W, H) {
    const pb = (s.buildings || []).filter(b => b.side === SIDES.PLAYER && b.hp > 0);
    if (!pb.length) return;
    const now = performance.now() / 1000;
    const R2 = 34 * 34;               // 世界距离阈值平方：敌单位进入此范围触发预警
    let warned = false;
    for (const e of (s.units || [])) {
      if (e.side !== SIDES.ENEMY || e.hp <= 0) continue;
      for (const b of pb) {
        const dx = e.x - b.x, dz = e.z - b.z;
        if (dx * dx + dz * dz <= R2) {
          const pulse = 0.5 + 0.5 * Math.sin(now * 8 + (e.id || 0));
          g.fillStyle = `rgba(255,80,64,${(0.30 + 0.45 * pulse).toFixed(2)})`;
          g.beginPath(); g.arc(toX(e.x), toY(e.z), 2.6 + pulse * 2.2, 0, 6.28); g.fill();
          warned = true;
          break;
        }
      }
    }
    if (warned) {
      const pulse = 0.35 + 0.4 * Math.sin(now * 6);
      g.fillStyle = `rgba(255,70,54,${pulse.toFixed(2)})`;
      g.fillRect(0, 0, W, 2);
      g.fillRect(0, H - 2, W, 2);
    }
  }

  /** 图例按 A 侧 minimapSpec() 的中文 label / 配色生成，不硬编码类别名。 */
  _renderIntelLegend() {    const el = document.getElementById('mm-intel-legend');
    if (!el) return;
    let spec = null;
    try { if (this.sim && typeof this.sim.minimapSpec === 'function') spec = this.sim.minimapSpec(); } catch (_) { spec = null; }
    if (!spec) { el.innerHTML = ''; return; }
    const order = ['unit', 'building', 'node', 'hazard', 'resonance', 'event'];
    el.innerHTML = order.map(k => {
      const sp = spec[k] || {};
      const col = sp.bySide ? 0x9fe8ff : (Number(sp.color) || 0xffffff);
      return `<span><i style="background:#${col.toString(16).padStart(6, '0')}"></i>${sp.label || k}</span>`;
    }).join('');
  }

  // ----------------------------------------------------------- 启动页飘浮孢子
  _buildStartSpores() {
    const field = document.getElementById('start-fx');
    if (!field) return;
    field.innerHTML = '';
    for (let i = 0; i < 22; i++) {
      const s = el('i', 'spore');
      const size = 3 + Math.random() * 9;
      s.style.width = size.toFixed(1) + 'px';
      s.style.height = size.toFixed(1) + 'px';
      s.style.left = (Math.random() * 100).toFixed(2) + '%';
      s.style.animationDuration = (11 + Math.random() * 14).toFixed(1) + 's';
      s.style.animationDelay = (-Math.random() * 22).toFixed(1) + 's';
      field.appendChild(s);
    }
  }

  // ----------------------------------------------------------- 浮动伤害数字
  /** sim 的 dmg 事件 → 命中处上飘数字。按窗口节流 + 总量上限，避免大规模会战刷屏。 */
  damageFloat(p) {
    const layer = this._dmgLayer;
    if (!layer || !this.world || !p || !this.settings.floats) return;
    const now = performance.now();
    if (now - this._dmgWindow > 80) { this._dmgWindow = now; this._dmgInWindow = 0; }
    if (this._dmgInWindow >= 8 || layer.children.length > 40) return;
    this._dmgInWindow++;
    const pt = this.world.worldToScreen(p.x, p.y || 4, p.z);
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)
      || pt.x < 0 || pt.x > window.innerWidth || pt.y < 0 || pt.y > window.innerHeight) return;
    const mine = p.victim === SIDES.PLAYER;
    const big = p.amount >= 40;
    // 武器克制 / 护甲抗性：把「为什么这一下疼/不疼」直接写在命中处
    const eff = (p.mult || 1) >= 1.15, res = (p.mult || 1) <= 0.85;
    const cls = 'dmg-float ' + (mine ? 'player' : big ? 'crit' : 'enemy')
      + (eff ? ' eff' : '') + (res ? ' res' : '');
    const tag = eff ? '<i>克制</i> ' : res ? '<i>抗性</i> ' : '';
    const d = el('div', cls, tag + (mine ? '-' : '') + p.amount);
    d.style.left = (pt.x + (Math.random() - 0.5) * 18).toFixed(1) + 'px';
    d.style.top = (pt.y - 6).toFixed(1) + 'px';
    layer.appendChild(d);
    d.addEventListener('animationend', () => d.remove(), { once: true });
  }
  /** 采集入账飘字：在卸货点上浮 "+N 生/矿/素"，颜色与资源一致（与伤害飘字共用节流层）。 */
  resourceFloat(p) {
    const layer = this._dmgLayer;
    if (!layer || !this.world || !p || !this.settings.floats) return;
    if (layer.children.length > 40) return;
    const pt = this.world.worldToScreen(p.x, p.y || 7, p.z);
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)
      || pt.x < 0 || pt.x > window.innerWidth || pt.y < 0 || pt.y > window.innerHeight) return;
    const label = { bio: '生', min: '矿', ph: '素' }[p.res] || '生';
    const d = el('div', 'res-float ' + (p.res || 'bio'), '+' + p.amount + ' ' + label);
    d.style.left = (pt.x + (Math.random() - 0.5) * 26).toFixed(1) + 'px';
    d.style.top = (pt.y - 4).toFixed(1) + 'px';
    layer.appendChild(d);
    d.addEventListener('animationend', () => d.remove(), { once: true });
  }
  clearDamageFloats() {
    if (this._dmgLayer) this._dmgLayer.innerHTML = '';
    this._combatMarks = []; this._deathMarks = [];
  }

  /** 小地图交战图层：把密集的 dmg 事件按 14 单位网格聚合为短寿热点。
   *  克制命中 / 重创加权更亮，连续交火叠加增强，1.4s 内自然冷却。 */
  markCombat(p) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) return;
    const now = performance.now();
    const crit = (p.mult || 1) >= 1.15 || (p.amount || 0) >= 40;
    const key = `${Math.round(p.x / 14)}_${Math.round(p.z / 14)}`;
    let m = this._combatMarks.find(q => q.key === key && now - q.t < 900);
    if (m) {
      m.hits++;
      m.power = Math.min(3.4, m.power + 0.3 + (crit ? 0.35 : 0));
      m.t = now;
      if (p.victim === SIDES.PLAYER) m.mine = true;
    } else {
      this._combatMarks.push({ key, x: p.x, z: p.z, t: now, hits: 1,
        power: crit ? 1.4 : 0.8, mine: p.victim === SIDES.PLAYER });
      if (this._combatMarks.length > 64) this._combatMarks.shift();
    }
  }

  /** 阵亡标记：小地图一圈短促扩散，与 3D 残骸 / 消散环同步。 */
  markDeath(p) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) return;
    this._deathMarks.push({ x: p.x, z: p.z, t: performance.now(), building: p.kind === 'building' });
    if (this._deathMarks.length > 24) this._deathMarks.shift();
  }

  // ----------------------------------------------------------- 暂停菜单
  showPause(on) {
    const ov = document.getElementById('pause');
    if (!ov) return;
    ov.classList.toggle('hidden', !on);
    if (on) {
      const s = this.sim, box = document.getElementById('pause-stats');
      if (box && s && s.sp) {
        const st = s.stats && s.stats.P;
        box.innerHTML = `<span>纪元<b>${s.era.P + 1}</b></span><span>存活<b>${Math.floor(s.time)}s</b></span><span>兵力<b>${s.pop(SIDES.PLAYER)}</b></span>`
          + (st ? `<span>击杀<b>${st.kills}</b></span><span>损失<b>${st.losses}</b></span><span>采集<b>${st.harvested}</b></span>`
            + `<span>造成伤害<b>${Math.round(st.dmgDealt || 0)}</b></span><span>承受伤害<b>${Math.round(st.dmgTaken || 0)}</b></span>`
            + `<span>维修耐久<b>${Math.round(st.repaired || 0)}</b></span><span>井产信息素<b>${Math.round(st.wellPh || 0)}</b></span>` : '')
          + `<span>环境<b>${s.climate?.name || '—'}</b></span>`;
      }
      if (this.tip) this.tip.classList.add('hidden');
    }
  }

  // ----------------------------------------------------------- 悬浮 tooltip
  _initTooltip() {
    this.tip = el('div', 'hud-tip hidden');
    document.body.appendChild(this.tip);
  }
  attachTip(element, getHtml) {
    if (!element) return;
    element.addEventListener('mouseenter', () => { this.tip.innerHTML = getHtml(); this.tip.classList.remove('hidden'); });
    element.addEventListener('mousemove', e => {
      const x = Math.min(e.clientX + 16, window.innerWidth - 280);
      const y = Math.min(e.clientY + 16, window.innerHeight - 150);
      this.tip.style.left = x + 'px'; this.tip.style.top = y + 'px';
    });
    element.addEventListener('mouseleave', () => { this.tip.classList.add('hidden'); });
  }

  // ----------------------------------------------------------- 提示/日志
  /** 顶部提示。opts.priority：0 普通 / 1 我方重要 / >=2 高危预警；opts.life 自定义停留毫秒。
   *  规则：同文本在显示有效期内不重复弹（避免连发把提示一直顶在屏幕上）；
   *  低优先级不覆盖仍在有效期内的高优先级预警；高优先级可立即覆盖并在超时后清除分级。
   *  不传 opts 时与原行为一致（单次显示 2.6s）。 */
  toast(text, opts = {}) {
    const t = $('#toast');
    const now = performance.now();
    const prio = opts.priority || 0;
    const active = now < (this._toastUntil || 0);
    if (active && this._toastText === text && prio <= (this._toastPrio || 0)) return;
    if (active && prio < (this._toastPrio || 0)) return;
    const life = opts.life || 2600;
    this._toastText = text; this._toastUntil = now + life; this._toastPrio = prio;
    t.textContent = text;
    if (t.classList.toggle) t.classList.toggle('warn', prio >= 2);
    t.classList.add('show');
    clearTimeout(this._tt);
    this._tt = setTimeout(() => {
      t.classList.remove('show');
      this._toastUntil = 0; this._toastPrio = 0; this._toastText = '';
    }, life);
  }
  addLog({ text, kind }) {
    const log = $('#log');
    const item = el('div', 'log-item ' + (kind || 'info'), text);
    log.prepend(item);
    while (log.children.length > 40) log.removeChild(log.lastChild);
  }
  /** 纪元事件卡：纪元推进时在屏幕中央弹出电影感提示（含纪元叙事与主题色）。 */
  showEraCard(side, era) {
    const e = ERAS[era];
    if (!e) return;
    const card = document.getElementById('era-card');
    if (!card) return;
    const hex = '#' + (e.hex || 0x7ef0a0).toString(16).padStart(6, '0');
    card.style.setProperty('--era', hex);
    card.innerHTML = `
      <div class="era-kicker">${side === SIDES.PLAYER ? '我方蚁群' : '敌方蚁群'} · 纪元推进</div>
      <div class="era-no">${e.no}</div>
      <div class="era-name">${e.name}</div>
      <div class="era-years">${e.years}</div>
      <div class="era-mood">${e.mood}</div>
      <div class="era-dev">${e.development}</div>
      <div class="era-material">纪元材质 · ${e.material}</div>`;
    card.classList.remove('hidden');
    card.classList.remove('show');
    void card.offsetWidth;   // 重启动画
    card.classList.add('show');
    clearTimeout(this._eraT);
    this._eraT = setTimeout(() => card.classList.add('hidden'), 3600);
  }

  showEnd(payload) {
    const type = payload.type;
    const win = type === 'win';
    const s = this.sim;
    $('#end-kicker').textContent = win ? '胜利' : '战败';
    let title, desc;
    if (s.mode === 'campaign') {
      const ch = CAMPAIGN[s.chapter];
      if (win) {
        const last = s.chapter >= CAMPAIGN.length - 1;
        title = last ? '纪元共振 · 终章胜利' : `第 ${s.chapter + 1} 章「${ERAS[s.chapter].name}」攻克`;
        desc = last
          ? '所有回响在此刻叠合——胜者书写纪元，败者沉入土层。史卷第一次由你的意志书写。'
          : `你以战争与掠夺碾碎了「${ch.archetype === 'aggressive' ? '掠食' : ch.archetype === 'expansionist' ? '拓殖' : '守城'}型」敌群。`;
      } else {
        title = `第 ${s.chapter + 1} 章「${ERAS[s.chapter].name}」失守`;
        desc = '蚁后巢倾覆，失去指挥的工蚁四散奔逃，纪元的故事在此断层。重整旗鼓，再战此章。';
      }
    } else {
      title = win ? '敌巢崩塌，菌群归于你的意志' : '蚁后巢倾覆，菌群散入土层';
      desc = win
        ? '你以战争与掠夺碾碎了对手的核心，六纪元的回响中，史卷第一次由单一意志书写。'
        : '核心被攻破，失去指挥的工蚁四散奔逃，纪元的故事在此断层。';
    }
    $('#end-title').textContent = title;
    const campaign = campaignSnapshot(s.campaignRuntime, s.echoFired);
    $('#end-desc').textContent = (campaignReason(campaign) || victoryReason(payload, s.objective)) + (campaign ? '' : ' ' + (win && payload.objective && payload.objective !== 'destroy' ? '蚁群以另一种方式赢得了这一纪元。' : desc));
    let goals = document.getElementById('end-campaign');
    if (!goals) { goals = document.createElement('div'); goals.id = 'end-campaign'; $('#end-desc').after(goals); }
    goals.innerHTML = campaign ? campaignLines(campaign).map(line => `<p>${escapeHTML(line)}</p>`).join('') : '';
    const highlights = document.getElementById('end-highlights');
    if (highlights) highlights.innerHTML = '<h3>本局高光</h3><ol>' + timelineHTML(typeof s.timelineHighlights === 'function' ? s.timelineHighlights(5).sort((a,b)=>a.at-b.at) : [], true) + '</ol>';
    const st0 = s.stats && s.stats.P;
    const stE = s.stats && s.stats.E;
    const climName = s.climate?.name || '—';
    const climDesc = String(s.climate?.desc || '').replace(/"/g, '&quot;');
    // 战局统计：在原有基础项之外，补上战术索敌/调度与掠夺抑制的可观测数据；
    // 再单列「敌方动态」，把 AI 波次节奏、智能能力、后勤维修与基地回防的计数呈现出来。
    const statRows = st0 ? `
      <div class="end-stat-sep">战局统计</div>
      <div><span>击杀 / 损失</span><b>${st0.kills} / ${st0.losses}</b></div>
      <div><span>建造 / 进化</span><b>${st0.built} / ${st0.evolved}</b></div>
      <div><span>累计采集</span><b>${st0.harvested}</b></div>
      <div><span>能力 / 掠夺</span><b>${st0.abilities} / ${st0.raided}</b></div>
      <div><span>造成伤害 / 承受伤害</span><b>${Math.round(st0.dmgDealt || 0)} / ${Math.round(st0.dmgTaken || 0)}</b></div>
      <div><span>维修耐久 / 井产信息素</span><b>${Math.round(st0.repaired || 0)} / ${Math.round(st0.wellPh || 0)}</b></div>
      <div><span>克制命中 / 掠夺突袭</span><b>${st0.critHits || 0} / ${st0.raids || 0}</b></div>
      <div><span>节点调度 / 伤害抑制</span><b>${st0.nodeSwitches || 0} / ${st0.overkillSaved || 0}</b></div>
      <div class="end-stat-sep">战斗细节 · 状态与地形</div>
      <div><span>暴击掷骰 / 破甲 / 侧翼</span><b>${st0.critRolls || 0} / ${st0.pierceHits || 0} / ${st0.flankHits || 0}</b></div>
      <div><span>吸血回复 / 中毒跳伤</span><b>${Math.round(st0.lifestealHp || 0)} / ${st0.poisonTicks || 0}</b></div>
      <div><span>腐蚀 / 减速 / 眩晕</span><b>${st0.corrodeHits || 0} / ${st0.slowHits || 0} / ${st0.stunTicks || 0}</b></div>
      <div><span>地形灼烧 / 状态击杀</span><b>${st0.terrainTicks || 0} / ${st0.statusKills || 0}</b></div>`
      + (stE ? `
      <div class="end-stat-sep">敌方动态 · AI 行为</div>
      <div><span>进攻波次 / 智能能力</span><b>${stE.waves || 0} / ${stE.smartCasts || 0}</b></div>
      <div><span>后勤维修 / 基地回防</span><b>${stE.repairs || 0} / ${stE.defenses || 0}</b></div>
      <div><span>敌方损失</span><b>${stE.losses || 0}</b></div>` : '') : '';
    // 战场叙事战报（读 A 侧 battleSummary() 只读聚合，缺接口时整段跳过）
    // bs 提升到外层：可视化战报与复制文本都复用同一份快照，避免二次调用只读查询
    const bs = (typeof s.battleSummary === 'function' && s.battleSummary()) || {};
    let battleHtml = '';
    if (typeof s.battleSummary === 'function') {
      const trade = bs.tradeRatio ? bs.tradeRatio.P : 0;
      battleHtml = `
      <div class="end-stat-sep">战场叙事 · 战报</div>
      <div><span>总时长 / 实战时长</span><b>${Math.floor(bs.duration || s.time || 0)}s / ${Math.floor(bs.battleTime || 0)}s</b></div>
      <div><span>交换比 / 峰值兵力</span><b>${trade} / ${bs.peakArmy || 0}</b></div>
      <div><span>累计出兵 / 老兵晋升</span><b>${(bs.born && bs.born.P) || 0} / ${bs.veterans || 0}</b></div>
      <div><span>精英击杀 / 共振命中</span><b>${bs.eliteKills || 0} / ${bs.resonanceHits || 0}</b></div>
      <div><span>气象转变 / 场景异象</span><b>${bs.weatherShifts || 0} / ${bs.sceneEvents || 0}</b></div>
      <div><span>里程碑 / 累计采集</span><b>${bs.milestones || 0} / ${Math.round(bs.harvested || 0)}</b></div>`;
    }
    // 可视化战报 + 可复制文本：缺 battleSummary / stats 时自动回落到基础统计，绝不阻断结算
    this._battleReportText = this._buildBattleText(s, win, st0, bs);
    const chartBox = document.getElementById('end-chart');
    if (chartBox) this._setHTML(chartBox, this._battleChart(bs, st0, s));
    // 战局时间线总览：整局事件按真实时长摊到一条时间轴，补足「列表能看到顺序、看不到节奏」的盲区
    const tlBox = document.getElementById('end-timeline');
    if (tlBox) this._setHTML(tlBox, timelineOverviewHTML(s.timeline || [], s.time));
    $('#end-stats').innerHTML = `
      <div><span>模式</span><b>${s.mode === 'campaign' ? '战役·第' + (s.chapter + 1) + '章' : '遭遇战'}</b></div>
      <div><span>我方纪元</span><b>${ERA_NAMES[s.era.P]}</b></div>
      <div><span>敌方纪元</span><b>${ERA_NAMES[s.era.E]}</b></div>
      <div><span>我方兵力</span><b>${s.pop(SIDES.PLAYER)}</b></div>
      <div><span>敌方兵力</span><b>${s.pop(SIDES.ENEMY)}</b></div>
      <div><span>我方峰值兵力</span><b>${s.peakPop[SIDES.PLAYER]}</b></div>
      <div><span>敌方峰值兵力</span><b>${s.peakPop[SIDES.ENEMY]}</b></div>
      <div><span>存活时长</span><b>${Math.floor(s.time)}s</b></div>
      <div><span>难度</span><b>${s.difficulty?.name || '标准'}</b></div>
      <div title="${climDesc}"><span>战场环境</span><b>${climName}</b></div>${statRows}${battleHtml}`;
    // 本机指挥官档案：本局战绩写回 + 新纪录 / 徽记晋升提示
    // 容错：极简上下文（无原型方法）或存储异常时不阻断结算面板，并清掉上一局回执
    const rec = typeof this._recordMatch === 'function' ? this._recordMatch(s, win, st0) : null;
    const unlockOK = s.mode !== 'campaign' || !win ? true : rec?.persisted === false ? null : this._saveCampaign(s.chapter + 2);
    const ep = document.getElementById('end-profile');
    if (ep) {
      if (!rec) { ep.innerHTML = ''; }
      else {
        const bits = [`<span class="ep-cc">${rec.badge.glyph} ${rec.profile.name}</span>`,
          `${rec.persisted === false ? (s.mode === 'campaign' ? '战绩与目标摘要未持久化' : '战绩未持久化') : (s.mode === 'campaign' ? '战绩与摘要已保存' : '战绩已保存')} · ${rec.summary.games} 局 / 胜率 ${rec.summary.winRate}%`];
        if (Profile.isSessionOnly()) bits.push('本次会话保留，返回菜单可导出');
        if (s.mode === 'campaign' && win) bits.push(unlockOK === true ? (s.chapter === 5 ? '六章通关记录已保存' : '下一章解锁已保存') : '章节解锁未持久化');
        if (rec.newBestWin) bits.push('<span class="ep-hl">★ 最快取胜新纪录</span>');
        if (rec.rankUp) bits.push(`<span class="ep-hl">✦ 徽记晋升 · ${rec.badge.label}</span>`);
        if (rec.unlocks) {
          const byId = id => ACHIEVEMENTS.find(a => a.id === id);
          for (const id of rec.unlocks.newAch) { const a = byId(id); if (a) bits.push(`<span class="ep-hl">${a.icon} 成就解锁 · ${a.name}</span>`); }
          for (const id of rec.unlocks.doneCh) { const c = CHALLENGES.find(x => x.id === id); if (c) bits.push(`<span class="ep-hl">${c.icon} 挑战达成 · ${c.name}</span>`); }
        }
        ep.innerHTML = bits.join('<span class="ep-sep">·</span>');
        if (rec.persisted === false || unlockOK !== true) {
          const retry = document.createElement('button'); retry.id = 'end-save-retry'; retry.textContent = '重试保存';
          retry.onclick = () => this.showEnd(payload); ep.append(retry);
        }
      }
    }
    $('#end').classList.remove('hidden');
  }

  /** 结算可视化战报：把 A 侧只读聚合数据画成 4 组对比条（内联 SVG、无外部依赖、无动画）。
   *  所有数值经 Number / 有限性清洗，标签是固定文案，绝不把外部字符串拼进 HTML。 */
  _battleChart(bs, st, s) {
    const num = v => { const x = Number(v); return Number.isFinite(x) ? Math.max(0, x) : 0; };
    const safe = (bs && typeof bs === 'object') ? bs : {};
    const pop = (s && typeof s.pop === 'function') ? num(s.pop(SIDES.PLAYER)) : 0;
    const total = num(safe.duration) || num(s && s.time);
    const peak = num(safe.peakArmy) || num(s && s.peakPop && s.peakPop[SIDES.PLAYER]) || pop;
    const rows = [
      { label: '击杀 / 损失',     a: num(st && st.kills),     b: num(st && st.losses),    ca: '#7ef0a0', cb: '#ff7a6a', unit: '' },
      { label: '输出 / 承受伤害', a: num(st && st.dmgDealt),  b: num(st && st.dmgTaken),  ca: '#ffd27f', cb: '#b9a0c8', unit: '' },
      { label: '实战 / 总时长',   a: num(safe.battleTime),    b: total,                   ca: '#7fd0e0', cb: '#6f7a60', unit: 's' },
      { label: '峰值 / 存活兵力', a: peak,                     b: pop,                     ca: '#9fe0a0', cb: '#8fa8c8', unit: '' },
    ];
    const X = 124, W = 250;
    let bars = '';
    rows.forEach((r, i) => {
      const y = 30 + i * 36;
      const max = Math.max(1, r.a, r.b);
      const wa = Math.max(2, Math.round(W * r.a / max));
      const wb = Math.max(2, Math.round(W * r.b / max));
      const fa = Math.round(r.a) + r.unit, fb = Math.round(r.b) + r.unit;
      bars += `<text x="8" y="${y + 13}" class="ec-label">${r.label}</text>`
        + `<rect x="${X}" y="${y}" width="${W}" height="9" rx="4" class="ec-track"/>`
        + `<rect x="${X}" y="${y + 14}" width="${W}" height="9" rx="4" class="ec-track"/>`
        + `<rect x="${X}" y="${y}" width="${wa}" height="9" rx="4" fill="${r.ca}" class="ec-bar" style="animation-delay:${i * 90}ms"/>`
        + `<rect x="${X}" y="${y + 14}" width="${wb}" height="9" rx="4" fill="${r.cb}" class="ec-bar" style="animation-delay:${i * 90 + 45}ms"/>`
        + `<text x="436" y="${y + 8}" text-anchor="end" class="ec-val">${fa}</text>`
        + `<text x="436" y="${y + 22}" text-anchor="end" class="ec-val">${fb}</text>`;
    });
    const meta = `交换比 ${num(safe.tradeRatio && safe.tradeRatio.P).toFixed(2)} · 精英击杀 ${Math.round(num(safe.eliteKills))} · 老兵晋升 ${Math.round(num(safe.veterans))}`;
    return '<div class="end-chart"><div class="ec-h">战局对比 · 可视化战报</div>'
      + `<svg viewBox="0 0 440 176" role="img" aria-label="结算战报对比图：${meta}">${bars}</svg>`
      + `<div class="ec-meta">${meta}</div></div>`;
  }

  /** 复制战报用的纯文本（与结算页数字同口径，便于贴到群聊 / 复盘文档）。 */
  _buildBattleText(s, win, st, bs) {
    const num = v => { const x = Number(v); return Number.isFinite(x) ? Math.max(0, Math.round(x)) : 0; };
    const safe = (bs && typeof bs === 'object') ? bs : {};
    const era = ERA_NAMES[s.era && s.era.P] || '—';
    return [
      `【蚁纪·共时】战报 · ${win ? '胜利' : '战败'}`,
      ...(s.campaignRuntime ? [campaignReason(campaignSnapshot(s.campaignRuntime, s.echoFired)), ...campaignLines(campaignSnapshot(s.campaignRuntime, s.echoFired))] : []),
      `模式：${s.mode === 'campaign' ? '战役 第' + (num(s.chapter) + 1) + '章' : '遭遇战'} · 我方纪元：${era} · 难度：${String((s.difficulty && s.difficulty.name) || '标准')}`,
      `战场环境：${String((s.climate && s.climate.name) || '—')}`,
      `总时长：${num(safe.duration || s.time)}s · 实战时长：${num(safe.battleTime)}s`,
      `击杀 / 损失：${num(st && st.kills)} / ${num(st && st.losses)}`,
      `造成伤害 / 承受伤害：${num(st && st.dmgDealt)} / ${num(st && st.dmgTaken)}`,
      `累计采集 / 建造 / 进化：${num(st && st.harvested)} / ${num(st && st.built)} / ${num(st && st.evolved)}`,
      `交换比：${(Number(safe.tradeRatio && safe.tradeRatio.P) || 0).toFixed(2)} · 峰值兵力：${num(safe.peakArmy)} · 累计出兵：${num(safe.born && safe.born.P)}`,
      `精英击杀：${num(safe.eliteKills)} · 老兵晋升：${num(safe.veterans)} · 共振命中：${num(safe.resonanceHits)}`,
      `气象转变：${num(safe.weatherShifts)} · 场景异象：${num(safe.sceneEvents)} · 里程碑：${num(safe.milestones)}`,
      ...(safe.highlights || []).map(e => `高光 ${fmtTime(e.at)} · ${e.label} · ${e.text}`),
    ].join('\n');
  }

  /** 一键复制战报：优先 Clipboard API，失败回落到 execCommand，再失败给出手动提示。 */
  _copyBattleReport() {
    const text = this._battleReportText;
    if (!text) { this.toast('本局暂无可复制的战报'); return; }
    const done = () => { this.toast('战报已复制到剪贴板'); Sound.play('select'); };
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;left:-9999px;top:0';
        document.body.appendChild(ta); ta.select();
        const copied = !!(document.execCommand && document.execCommand('copy'));
        if (ta.remove) ta.remove();
        if (copied) { done(); return; }
      } catch { /* 隐私模式 / 无权限：走最终提示 */ }
      this.toast('剪贴板不可用，请在结算页手动选取战报文本', { life: 4200 });
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        const p = navigator.clipboard.writeText(text);
        if (p && p.then) { p.then(done).catch(fallback); return; }
      }
    } catch { /* 走降级 */ }
    fallback();
  }

  // 战役读取权威运行态；遭遇战保留原单目标面板。
  showMission() {
    const s = this.sim;
    const m = $('#mission');
    const o = s.objective;
    if (!s.campaignRuntime && (!o || o.type === 'destroy')) { m.classList.add('hidden'); return; }
    m.classList.remove('hidden');
    const title = $('#mission-title');
    const badge = $('#enemy-badge');
    if (s.mode === 'campaign' && CAMPAIGN[s.chapter]) {
      const ch = CAMPAIGN[s.chapter];
      title.textContent = `第 ${s.chapter + 1} 章 · ${ERAS[s.chapter].name}`;
      const arch = ENEMY_ARCHETYPES[ch.archetype];
      badge.innerHTML = `敌方性格：<b style="color:#${arch.color.toString(16).padStart(6,'0')}">${arch.name}</b> · 难度：${s.difficulty.name} <span class="muted sm">${arch.desc}</span>`;
    } else {
      title.textContent = '作战目标';
      badge.innerHTML = '';
    }
    $('#mission-obj').textContent = s.campaignRuntime ? '主目标：' + s.campaignRuntime.definitions.main.label + (s.campaignRuntime.source === 'legacy' ? `（旧局原目标：${o.label}）` : '') : '目标：' + (o.label || '');
    this._updateObjective(s);   // 立即渲染首帧进度，避免开局面板空白
    this._updateWeather(s);     // 立即渲染天气 HUD，避免开局面板空白
    this._updateScene(s);       // 立即渲染场景事件横幅（无事件时隐藏）
  }

  /**
   * HUD 写入去重：refresh() 每帧调用，状态条的 html / 数字在多数帧里并不变化。
   * 无条件写 innerHTML 会每帧销毁重建子树（丢失悬停/焦点态、触发额外布局），
   * 这里用节点上的轻量缓存比对，只在内容真正变化时落盘。
   * 缓存与 DOM 内容始终由同一方法维护，换局 / 隐藏后再显示也保持正确。
   */
  _setHTML(node, html) {
    if (!node) return false;
    const v = String(html);
    if (node._yjHTML === v) return false;
    node._yjHTML = v;
    node.innerHTML = v;
    return true;
  }
  _setText(node, text) {
    if (!node) return false;
    const v = String(text);
    if (node.textContent === v) return false;
    node.textContent = v;
    return true;
  }

  /** 目标实时进度：读 A 侧 sim.objectiveProgress()（只读，不新增事件），按类型呈现倒计时 / 采集量 / 占井守时。 */
  _updateObjective(s) {
    const el = document.getElementById('mission-prog');
    if (!el) return;
    const o = s.objective;
    // 章节机制状态（六章差异化专属机制，只读 chapterInfo）
    let mechHtml = '';
    if (typeof s.chapterInfo === 'function') {
      const ci = s.chapterInfo();
      if (ci) {
        let mRow = `<div class="mp-mech-row"><span class="mp-mech" style="color:#${ci.color.toString(16).padStart(6,'0')}">◈ ${ci.label}</span>`;
        if (ci.id === 'ch0_sandstorm') {
          if (ci.active) mRow += `<b class="mp-warn">⚠ 沙尘风暴中 · 剩余 ${ci.remaining.toFixed(1)}s</b>`;
          else mRow += `<small>下次风暴倒计时 ${Math.max(0, ci.interval).toFixed(0)}s</small>`;
        } else if (ci.id === 'ch1_fungus') {
          mRow += `<small>菌圃产能 ${Math.round(ci.fungusProgress * 100)}%</small>`;
        } else if (ci.id === 'ch2_resonance_lock') {
          mRow += `<small>高台占领进度 ${Math.round((ci.ridgeProgress || 0) * 100)}%</small>`;
        } else if (ci.id === 'ch3_bridge') {
          mRow += `<small>浮桥标记 ${ci.bridgeMarkers || 0} 个</small>`;
        } else if (ci.id === 'ch4_tide') {
          if (ci.tideFlooded) mRow += `<b class="mp-warn">⚠ 潮汐淹没中 · 信息素井不可占领</b>`;
          else mRow += `<small>下次大潮倒计时 ${Math.round((1 - (ci.tideProgress || 0)) * 100)}%</small>`;
        } else if (ci.id === 'ch5_interfere') {
          mRow += ci.interfered ? `<b style="color:#c7b3ff">◉ 敌方被地脉干扰中</b>` : `<small>下次干扰机会 ${Math.round((1 - (ci.interferenceProgress || 0)) * 100)}%</small>`;
        }
        if (ci.bonus && ci.bonus.label) {
          mRow += ` · <span class="${ci.bonus.done ? 'mp-bonus-done' : 'mp-bonus'}">${ci.bonus.done ? '✓ ' : ''}额外目标：${ci.bonus.label}</span>`;
        }
        mRow += '</div>';
        mechHtml = mRow;
      }
    }
    if (s.campaignRuntime) {
      const r = campaignSnapshot(s.campaignRuntime, s.echoFired);
      const legacy = s.campaignRuntime.source === 'legacy' ? [`旧局原目标：${o.label} · ${Math.round((s.objectiveProgress?.().ratio || 0) * 100)}%`] : [];
      this._setHTML(el, mechHtml + [...legacy, objectiveLine(r.main, '主目标'), ...r.optional.map(d => objectiveLine(d, '支线')), '支线不阻止胜利，不增加奖励'].map(line => `<div>${escapeHTML(line)}</div>`).join(''));
      return;
    }
    if (!o || o.type === 'destroy') { this._setHTML(el, mechHtml); return; }
    const pr = (typeof s.objectiveProgress === 'function') ? s.objectiveProgress() : { type: o.type, ratio: 0 };
    let txt = '', sub = '';
    if (o.type === 'survive') {
      const left = Math.max(0, Math.ceil(o.surviveT - s.time));
      txt = `守住防线 · 剩余 ${left}s`; sub = `已坚守 ${Math.floor(s.time)}/${o.surviveT}s`;
    } else if (o.type === 'harvest') {
      const got = s.stats ? (s.stats.P.harvested || 0) : 0;
      txt = `累计采集 ${Math.round(got)} / ${o.harvestGoal}`;
    } else if (o.type === 'dominate') {
      const holding = (s.wells && s.wells.length > 0 && s.wells.every(w => w.owner === SIDES.PLAYER));
      txt = `占领并守住全部信息素井 · ${Math.floor(o.holdT || 0)}/${o.dominateHold}s`;
      sub = holding ? '守住中…' : '尚未占满全部井';
    } else if (o.type === 'hold_ridge') {
      txt = `占住中心高台 · ${Math.round((pr.ratio || 0) * 100)}%`;
      sub = '敌方也在争夺中';
    } else if (o.type === 'defend_wells') {
      const mine = (s.wells || []).filter(w => w.owner === SIDES.PLAYER).length;
      txt = `守住信息素井 ${mine}/${o.defendWellCount || 2}`;
    } else if (o.type === 'drive_enemy_berserk') {
      txt = `让敌方进入狂暴 · ${Math.round((pr.ratio || 0) * 100)}%`;
      sub = '连续挫败敌方';
    }
    const pct = Math.max(0, Math.min(100, Math.round((pr.ratio || 0) * 100)));
    this._setHTML(el, mechHtml + `<div class="mp-row"><b>${txt}</b>${sub ? `<small>${sub}</small>` : ''}</div>
      <div class="mp-bar"><i style="width:${pct}%"></i></div>`);
  }

  /** 经济/状态浮标：精炼巢室（全军 +8% 伤害）与资源贸易次数，战斗进行中常驻提示。 */
  _updateEconStatus(s) {
    const el = document.getElementById('econ-status');
    if (!el) return;
    const bits = [];
    if (s.refined && s.refined[SIDES.PLAYER]) bits.push('<span class="es-chip es-refine">✦ 精炼巢室 · 全军伤害 +8%</span>');
    if (s.tradeDone && s.tradeDone > 0) bits.push(`<span class="es-chip es-trade">⇄ 资源贸易 ×${s.tradeDone}</span>`);
    if (bits.length) { this._setHTML(el, bits.join('')); el.classList.remove('hidden'); }
    else el.classList.add('hidden');
  }

  /** 天气 HUD：当前气象 + 视野/远程修正 + 预报（读 A 侧 sim.weather / weatherTimeline / weatherIdx，只读，不新增事件）。 */
  _updateWeather(s) {
    const el = document.getElementById('weather-hud');
    if (!el) return;
    const w = s.weather;                 // {id,name,desc,visionMul,hitMul}
    if (!w) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const vis = (w.visionMul != null) ? w.visionMul : 1;
    const hit = (w.hitMul != null) ? w.hitMul : 1;
    const pct = v => (v >= 1 ? '+' + Math.round((v - 1) * 100) : Math.round((v - 1) * 100)) + '%';
    const visCls = vis >= 1 ? 'up' : 'down';
    const hitCls = hit >= 1 ? 'up' : 'down';
    const ic = WEATHER_ICON[w.id] || '☼';
    const col = WEATHER_COLOR[w.id] || '#cfe0ff';
    // 预报：A 侧天气时间线（战役专属；遭遇战恒空 → 显示「气象稳定」）
    const tl = s.weatherTimeline, idx = s.weatherIdx || 0;
    let fc;
    if (tl && tl.length > idx) {
      const step = tl[idx];
      const left = Math.max(0, Math.ceil(step.at - s.time));
      const nm = (step.next && step.next.name) || '未知';
      fc = `<span class="wh-fc">${left}s 后转 <b>${nm}</b></span>`;
    } else {
      fc = `<span class="wh-fc dim">气象稳定</span>`;
    }
    this._setHTML(el,
      `<div class="wh-row"><span class="wh-ic" style="color:${col}">${ic}</span><b>${w.name}</b></div>` +
      `<div class="wh-mods"><span class="${visCls}">视野 ${pct(vis)}</span><span class="${hitCls}">远程 ${pct(hit)}</span></div>` +
      fc);
  }

  /** 场景周期事件横幅：读 A 侧 sceneEvent()（战役专属，纯氛围播报；遭遇战恒空）。 */
  _updateScene(s) {
    const el = document.getElementById('scene-event');
    if (!el) return;
    let ev = null;
    try {
      if (typeof s.sceneEvent === 'function') ev = s.sceneEvent();
      else if (typeof s.sceneInfo === 'function') { const info = s.sceneInfo(); ev = info && info.event; }
    } catch (_) { ev = null; }
    if (!ev) { el.classList.add('hidden'); return; }
    const col = (typeof ev.color === 'number')
      ? '#' + ev.color.toString(16).padStart(6, '0') : (ev.color || '#ffe14a');
    const dur = ev.dur || 0, left = Math.max(0, Number(ev.remaining) || 0);
    const pct = dur > 0 ? Math.max(0, Math.min(100, left / dur * 100)) : 0;
    el.classList.remove('hidden');
    el.style.setProperty('--se-color', col);
    this._setHTML(el,
      `<div class="se-row"><span class="se-tag">场景异象</span><b>${ev.label || '异象'}</b><small>${left.toFixed(1)}s</small></div>` +
      (ev.text ? `<div class="se-text">${ev.text}</div>` : '') +
      `<div class="se-bar"><i style="width:${pct.toFixed(1)}%"></i></div>`);
  }

  /** A 侧细节十只读态势（主循环 6 帧一次调用）：危险晕影 + 态势条取样。
   *  晕影透明度只在数值变化时写入，避免每帧触发布局；缺 DOM 节点时静默跳过。 */
  setThreat(value, pulse = 0) {
    const t = Number(value), p = Number(pulse);
    this._threat = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 0;
    this._pulse = Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : 0;
    const veil = document.getElementById('threat-veil');
    if (veil && veil.style) {
      const op = (this._threat * 0.42 + this._pulse * 0.10).toFixed(2);
      if (this._threatOp !== op) { this._threatOp = op; veil.style.opacity = op; }
    }
  }

  /** 阵营态势条：读 A 侧 factionDensity()（只读存活数 / 平均聚簇密度），
   *  500ms 降频采样 + 去重写入，窄屏由 CSS 隐藏。 */
  _updateFrontStatus(s) {
    const el = document.getElementById('front-status');
    if (!el || typeof s.factionDensity !== 'function') return;
    const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    if (this._frontAt && now - this._frontAt < 500) return;
    this._frontAt = now;
    let acc;
    try { acc = s.factionDensity(); } catch (_) { return; }
    const P = acc && acc[SIDES.PLAYER], E = acc && acc[SIDES.ENEMY];
    if (!P || !E) return;
    const pc = Math.max(0, Number(P.count) || 0), ec = Math.max(0, Number(E.count) || 0);
    const tot = pc + ec, pp = tot > 0 ? Math.round(pc / tot * 100) : 50;
    const pd = Number(P.avgDensity) || 0, ed = Number(E.avgDensity) || 0;
    // 细节十：同一份只读态势（threatAt / battlePulse）追加威胁压强条与脉冲读数
    const tp = Math.round((Number(this._threat) || 0) * 100);
    const bp = Math.round((Number(this._pulse) || 0) * 100);
    this._setHTML(el,
      `<div class="fs-row"><span class="fs-p">我方 <b>${pc}</b></span><span class="fs-e"><b>${ec}</b> 敌方</span></div>` +
      `<div class="fs-bar"><i style="width:${pp}%"></i></div>` +
      `<div class="fs-sub">聚簇均密度 ${pd.toFixed(2)} / ${ed.toFixed(2)} · 威胁 ${tp}%${bp > 5 ? ` · 脉冲 ${bp}%` : ''}</div>` +
      `<div class="fs-threat"><i style="width:${tp}%"></i></div>`);
    el.classList.remove('hidden');
  }

  /** 战场叙事字幕：消费 A 侧 cue 的 tag / mag（只读），只播报重大事件并节流，避免混战刷屏。
   *  同帧多条取强度最高者；0.9s 内不重复、1.6s 后自动收起。 */
  pushCueSubtitles(cues) {
    const el = document.getElementById('cue-subtitle');
    if (!el || !Array.isArray(cues) || !cues.length) return;
    let best = null, bestMag = 0;
    for (const c of cues) {
      if (!c) continue;
      const mag = Number(c.mag != null ? c.mag : (Number(c.intensity) || 0) / 3);
      if (mag > bestMag) { bestMag = mag; best = c; }
    }
    if (!best || bestMag < 0.42) return;
    const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    // 首次播报不能被「进程刚启动 performance.now() 还很小」误判为节流窗口内
    const last = (this._cueLastAt != null) ? this._cueLastAt : -Infinity;
    if (now - last < 900) return;
    this._cueLastAt = now;
    const tag = String(best.tag || '战场动态');
    const col = bestMag >= 0.8 ? '#ff8a5a' : bestMag >= 0.55 ? '#ffd27f' : '#9fe0a0';
    this._setHTML(el, `<b style="color:${col}">${tag}</b><small>战场播报</small>`);
    el.classList.remove('hidden');
    if (this._cueTimer) clearTimeout(this._cueTimer);
    this._cueTimer = setTimeout(() => { el.classList.add('hidden'); }, 1600);
  }

  // 战场地图名（六章差异化地图）：传入配置对象时附带主题 tooltip，点击可重看简报
  setMapName(cfg) {
    const e = document.getElementById('map-name');
    if (!e) return;
    const name = typeof cfg === 'string' ? cfg : (cfg && cfg.name) || '战场';
    e.textContent = name;
    if (cfg && typeof cfg !== 'string') {
      const chip = e.parentElement;
      chip.title = `${cfg.tag || ''} · ${cfg.desc || ''}\n战术：${cfg.brief || ''}\n（点击重看地图简报）`;
      chip.style.cursor = 'pointer';
      chip.onclick = () => this.showMapBrief(cfg);
      this._mapCfg = cfg;
    }
  }

  /** 开局地图简报卡：地貌、战术提示与四域资源分布，4.2s 自动收起。 */
  showMapBrief(cfg) {
    const box = document.getElementById('map-brief');
    if (!box || !cfg) return;
    const counts = { land: 0, sea: 0, air: 0, underground: 0 };
    for (const n of (cfg.nodes || [])) if (counts[n.domain] != null) counts[n.domain]++;
    const total = (cfg.nodes || []).length, water = (cfg.water || []).length;
    const zc = { ridge: 0, mire: 0, water: 0 };
    for (const q of mapZones(cfg)) if (zc[q.type] != null) zc[q.type]++;
    const wells = mapWells(cfg).length;
    // A 侧新增场景条件：逐章天气（视野/远程命中系数）、静态危害地块、作战目标。
    // 全部容错读取，旧存档 / 遭遇战缺字段时该段自动省略，不改变既有简报布局。
    const sC = this.sim || {};
    const wea = sC.weather, thz = sC.terrainHazards || [];
    const objLabel = sC.objective && sC.objective.label;
    const condRows = [];
    if (wea && wea.id !== 'clear') {
      condRows.push(`<span>天气 · <b>${wea.name}</b> ${wea.desc || ''}<em>视野 ×${(wea.visionMul || 1).toFixed(2)} · 远程命中 ×${(wea.hitMul || 1).toFixed(2)}</em></span>`);
    }
    if (thz.length) condRows.push(`<span class="mb-hazard">⚠ 地形危害 · <b>${thz.length}</b> 处熔岩/酸池，驻留其中持续受损</span>`);
    if (objLabel) condRows.push(`<span>作战目标 · <b>${objLabel}</b></span>`);
    const condHtml = condRows.length ? `<div class="mb-cond">${condRows.join('<br>')}</div>` : '';
    box.innerHTML = `<div class="mb-kicker">战场侦察 · BATTLEFIELD BRIEF</div>
      <div class="mb-title">${cfg.name || '未知战场'}</div>
      <span class="mb-tag">${cfg.tag || '四域战场'}</span>
      <div class="mb-desc">${cfg.desc || ''}</div>
      <div class="mb-brief">战术提示：${cfg.brief || '按地形选择主战域。'}</div>
      <div class="mb-stats"><span>资源点 <b>${total}</b></span><span>陆 <b>${counts.land}</b></span>
        <span>海 <b>${counts.sea}</b></span><span>空 <b>${counts.air}</b></span>
        <span>地下 <b>${counts.underground}</b></span><span>水域 <b>${water}</b></span></div>
      <div class="mb-terrain">战术地形：高台 <b>${zc.ridge}</b> · 泥沼 <b>${zc.mire}</b> · 浅滩 <b>${zc.water}</b> · 信息素井 <b>${wells}</b><br>
        <span>高台远程射程 +18% · 泥沼 / 浅滩拖慢地面行军（空 / 地下 / 水域免疫）· 驻兵占井持续产信息素</span></div>
      ${condHtml}
      <div class="mb-reslegend"><span>资源点颜色</span>
        <i style="background:${resHex('bio')}"></i>生物质<i style="background:${resHex('min')}"></i>矿物<i style="background:${resHex('ph')}"></i>信息素
        <span class="mb-reslegend-note">环上刻度 = 剩余储量，采空后自动再生</span></div>`;
    box.classList.remove('hidden');
    requestAnimationFrame(() => box.classList.add('show'));
    clearTimeout(this._briefT);
    clearTimeout(this._briefHideT);
    this._briefT = setTimeout(() => {
      box.classList.remove('show');
      this._briefHideT = setTimeout(() => box.classList.add('hidden'), 480);
    }, 4200);
  }

  // 巨人回响提示
  echoToast(text) {
    this.toast('⚡ ' + text);
  }

  /** 纪元演进面板：六纪元轨道 + 当前纪元可生产兵种 + 场上进化潜力。 */
  toggleEraPanel() {
    const box = document.getElementById('era-panel');
    if (!box) return;
    if (box.classList.contains('hidden')) this._buildEraPanel();
    box.classList.toggle('hidden');
  }
  _buildEraPanel() {
    const s = this.sim; if (!s.sp) return;
    const track = document.getElementById('ep-track');
    if (track) track.innerHTML = ERAS.map((e, i) => {
      const cls = i === s.era.P ? 'on' : (i < s.era.P ? 'past' : '');
      return `<div class="ep-node ${cls}"><b>${i + 1}</b><span>${e.name}</span></div>`;
    }).join('<span class="ep-arrow">›</span>');
    // 本纪元可生产（tech <= 当前纪元、战斗/侦察/运输/攻城兵种 — 排除 worker 采集兵）
    const byDomain = { land: [], sea: [], air: [], underground: [] };
    for (const key in UNITS) {
      const u = UNITS[key];
      if (u.role === 'worker' || u.tech > s.era.P) continue;
      byDomain[u.domain].push(u);
    }
    const dlabel = { land: '陆', sea: '海', air: '空', underground: '地' };
    let html = '';
    for (const d of ['land', 'sea', 'air', 'underground']) {
      if (!byDomain[d].length) continue;
      html += `<div class="ep-row"><span class="ep-dom ${d}">${dlabel[d]}</span>` +
        byDomain[d].map(u => `<i class="ep-u">${u.name}</i>`).join('') + '</div>';
    }
    const unitsEl = document.getElementById('ep-units');
    if (unitsEl) unitsEl.innerHTML = html || '<i class="ep-u muted">（本纪元暂无作战兵种）</i>';
    // 进化潜力：统计场上满足条件的己方单位
    let canEvo = 0;
    for (const u of s.units) {
      if (u.side !== SIDES.PLAYER) continue;
      if (UNITS[u.type].evolveTo && s.canEvolve(u)) canEvo++;
    }
    const evoEl = document.getElementById('ep-evo');
    if (evoEl) evoEl.innerHTML = canEvo > 0
      ? `当前场上 <b>${canEvo}</b> 个单位已满足进化条件（等级 / 纪元 / 矿物），选中后按 <b>T</b> 进化。`
      : `尚无可进化的单位——让单位作战升级、推进纪元或积累矿物后即可进化（按 <b>T</b>）。`;
  }

  _buildDomainHelp() {
    const target = document.getElementById('domain-rules');
    if (!target) return;
    const antiAir = [...Object.values(UNITS), ...Object.values(BUILDINGS)].filter(u => combatTags(u).includes('对空')).map(u => u.name);
    const detectors = Object.values(BUILDINGS).filter(b => b.detectRadius).map(b => `${b.name} ${b.detectRadius}`);
    target.textContent = `对空：${antiAir.join('、')}；其他武器只能对地。侦测：${detectors.join('、')}；非潜行单位贴身 ${DETECTION.contact} 距离嗅探。离开侦测后 ${DETECTION.linger} 秒撤销揭示；出手解除潜行。`;
  }

  // ----------------------------------------------------------- 图鉴 / 成就 / 挑战
  toggleCodexPanel() {
    const box = document.getElementById('codex-panel');
    if (!box) return;
    if (box.classList.contains('hidden')) this._buildCodexPanel();
    box.classList.toggle('hidden');
  }
  _switchCodexTab(key) {
    document.querySelectorAll('.cx-tab').forEach(t => t.classList.toggle('on', t.dataset.cx === key));
    document.getElementById('cx-codex').classList.toggle('hidden', key !== 'codex');
    document.getElementById('cx-achieve').classList.toggle('hidden', key !== 'achieve');
    document.getElementById('cx-challenge').classList.toggle('hidden', key !== 'challenge');
  }
  _buildCodexPanel() {
    const st = Codex.get();
    const has = (cat, id) => ({ species: st.seenSpecies, unit: st.seenUnits, building: st.seenBuildings, era: st.seenEras })[cat].includes(id);
    // —— 图鉴页 ——
    const sec = (title, list, render) => {
      const seen = list.filter(x => render(x).seen).length;
      return `<div class="cx-sec"><div class="cx-sec-h">${title} <span class="cx-count">${seen}/${list.length}</span></div>` +
        `<div class="cx-grid">${list.map(x => render(x).html).join('')}</div></div>`;
    };
    const lock = (seen, html) => `<div class="cx-cell ${seen ? '' : 'locked'}">${html}</div>`;
    const codexHtml =
      sec('蚁种', CODEX.species, s => ({
        seen: has('species', s.id),
        html: lock(has('species', s.id), `<b>${escapeHTML(s.name)}</b><small>${escapeHTML(s.role)}</small>`) ,
      })) +
      sec('兵种', CODEX.units, u => ({
        seen: has('unit', u.id),
        html: lock(has('unit', u.id), `<b>${escapeHTML(u.name)}</b><small>${escapeHTML({ land: '陆', sea: '海', air: '空', underground: '地' }[u.domain])} · ${escapeHTML(u.role)}</small>`),
      })) +
      sec('建筑', CODEX.buildings, b => ({
        seen: has('building', b.id),
        html: lock(has('building', b.id), `<b>${escapeHTML(b.name)}</b><small>${escapeHTML(b.role)}</small>`),
      })) +
      sec('纪元', CODEX.eras, e => ({
        seen: has('era', e.id),
        html: lock(has('era', e.id), `<b>${escapeHTML(e.no)} ${escapeHTML(e.name)}</b><small>${escapeHTML(e.years)}</small>`),
      }));
    const codexBox = document.getElementById('cx-codex');
    if (codexBox) this._setHTML(codexBox, codexHtml);
    // —— 成就页 ——
    const achHtml = ACHIEVEMENTS.map(a => {
      const on = st.achievements.includes(a.id);
      return `<div class="cx-ach ${on ? 'on' : ''}"><i class="cx-ach-icon">${a.icon}</i>` +
        `<div class="cx-ach-body"><b>${escapeHTML(a.name)}</b><small>${escapeHTML(a.desc)}</small></div>` +
        `<span class="cx-ach-cat">${escapeHTML(a.cat)}</span></div>`;
    }).join('');
    const achBox = document.getElementById('cx-achieve');
    if (achBox) this._setHTML(achBox, `<div class="cx-sec-h">已解锁 ${st.achievements.length} / ${ACHIEVEMENTS.length}</div>` + achHtml);
    // —— 挑战页 ——
    const chHtml = CHALLENGES.map(c => {
      const on = st.challenges.includes(c.id);
      return `<div class="cx-ach ${on ? 'on' : ''}"><i class="cx-ach-icon">${c.icon}</i>` +
        `<div class="cx-ach-body"><b>${escapeHTML(c.name)}</b><small>${escapeHTML(c.desc)}</small></div>` +
        `<span class="cx-ach-cat">${on ? '已达成' : '未达成'}</span></div>`;
    }).join('');
    const chBox = document.getElementById('cx-challenge');
    if (chBox) this._setHTML(chBox, `<div class="cx-sec-h">挑战是自我约束的可复现规则，不影响对局结算。</div>` + chHtml);
  }

  // ----------------------------------------------------------- 每帧刷新
  refresh() {
    const s = this.sim;
    if (!s.sp) return;
    this._setText($('#res-bio'), Math.floor(s.res.P.bio));
    this._setText($('#res-min'), Math.floor(s.res.P.min));
    this._setText($('#res-ph'), Math.floor(s.res.P.ph));
    this._updateResRate(s);
    this._setText($('#res-pop'), `${s.pop(SIDES.PLAYER)}/110`);
    this._setText($('#res-era'), s.era.P + 1);
    this._setText($('#res-era-name'), ERAS[s.era.P].name);
    this.setWellStatus(s.wells);
    this._updateModBadges(s);
    const perf = $('#res-fps');
    if (perf && this.world) {
      const txt = `${this.world.fps}fps · ${this.world.qualityLabel}`;
      if (perf.textContent !== txt) perf.textContent = txt;
    }
    // 昼夜循环：HUD 时段图标/名称 + 夜间暗化蒙版
    if (this.world && this.world.dayPhase) {
      const ci = $('#clock-icon'), cn = $('#clock-name');
      if (ci && ci.textContent !== this.world.dayIcon) ci.textContent = this.world.dayIcon;
      if (cn && cn.textContent !== this.world.dayPhase) cn.textContent = this.world.dayPhase;
    }
    const nv = document.getElementById('night-veil');
    if (nv && this.world && this.world.dayFactor != null) nv.style.opacity = ((1 - this.world.dayFactor) * 0.5).toFixed(3);

    const spec = specialtyOf(s.sp.P.id);
    for (const type of BUILD_ORDER) {
      const b = BUILDINGS[type];
      const cost = effectiveBuildingCost(type, s.sp.P, s.era.P);   // 含专长域折扣 + 纪元折扣
      const txt = costStr(cost);
      if (this._bcost[type] !== txt) { this._bbtns[type].querySelector('small').textContent = txt; this._bcost[type] = txt; }
      this._bbtns[type].classList.toggle('disabled', !canAfford(s.res.P, cost));
      this._bbtns[type].classList.toggle('armed', this.game.pendingBuild === type);
      this._bbtns[type].setAttribute('aria-pressed', String(this.game.pendingBuild === type));
      const disc = (b.domain && b.domain === spec) ? '（专长域·造价−25%）' : '';
      if (this._bbtns[type].title !== b.desc + disc) this._bbtns[type].title = b.desc + disc;
    }
    this._updateAb('#ab-rally', 'a_rally');
    this._updateAb('#ab-reso', 'a_resonance');
    this._updateAb('#ab-unit', this._unitKey);
    this._updateEvo();

    this._updateObjective(s);
    this._updateEconStatus(s);
    this._updateWeather(s);
    this._updateScene(s);
    this._updateFrontStatus(s);

    this._refreshSelection();
    this._drawMinimap();
    this._refreshGroups();
    this.atlas?.render();
    this.compact?.refresh();
    // +增量 hook: 资源栏 sparkline（只追加一行，不改既有）
    this._refreshAllSparklines();
    this._sampleCodex(s);
  }

  /** 图鉴解锁采样（1s 节流）：把玩家已见品种/兵种/建筑/纪元标记进本地图鉴，纯只读。 */
  _sampleCodex(s) {
    const now = performance.now();
    if (this._codexAt && now - this._codexAt < 1000) return;
    this._codexAt = now;
    try {
      if (s.sp && s.sp.P) Codex.see('species', s.sp.P.id);
      if (s.sp && s.sp.E) Codex.see('species', s.sp.E.id);
      const era = Number(s.era && s.era.P);
      if (Number.isInteger(era) && era >= 0) Codex.see('era', 'era' + era);
      for (const u of s.units) if (u.side === 'P') Codex.see('unit', u.type);
      for (const b of s.buildings) if (b.side === 'P') Codex.see('building', b.type);
    } catch (_) { /* 采样异常绝不影响 HUD */ }
  }

  /** 资源净速率：每 1 秒窗口结算一次，显示每秒入账/支出的实时净值（正绿 / 负橙）。
   *  用指数平滑抑制单帧抖动；开局首窗仅建立基线、不显示，避免初始资源发放造成速率尖峰。 */
  _updateResRate(s) {
    const now = performance.now();
    const cur = s.res.P;
    if (!this._rateWin) { this._rateWin = { bio: cur.bio, min: cur.min, ph: cur.ph, t0: now }; return; }
    const w = this._rateWin;
    const elapse = (now - w.t0) / 1000;
    if (elapse < 1) return;                       // 攒够 1 秒窗口再结算
    for (const r of RES_ORDER) {
      const inst = (cur[r] - w[r]) / elapse;
      this._rateShown[r] = this._rateShown[r] * 0.6 + inst * 0.4;
      const v = this._rateShown[r];
      const elr = document.getElementById('rate-' + r);
      if (!elr) continue;
      if (Math.abs(v) < 0.05) { elr.textContent = '0/s'; elr.className = 'res-rate zero'; }
      else {
        elr.textContent = `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}/s`;
        elr.className = 'res-rate ' + (v > 0 ? 'pos' : 'neg');
      }
    }
    w.bio = cur.bio; w.min = cur.min; w.ph = cur.ph; w.t0 = now;   // 重置窗口基线
  }

  _updateAb(id, key) {
    const btn = $(id);
    if (!key) { btn.classList.add('hidden'); return; }
    btn.classList.remove('hidden');
    const a = ABILITIES[key]; const s = this.sim;
    const cd = s.cd.P[key] || 0;
    const phOk = s.res.P.ph >= a.cost;
    btn.disabled = cd > 0 || !phOk;
    const hot = { a_rally: 'E', a_resonance: 'R' }[key] || 'Q';
    btn.textContent = cd > 0 ? `${a.name} ${Math.ceil(cd)}s` : `${a.name}(${hot})`;
    btn.classList.toggle('noph', !phOk && cd <= 0);
    // 冷却环形遮罩：剩余冷却越多遮罩越满，倒计时结束自动消退
    if (cd > 0) { btn.classList.add('cooling'); btn.style.setProperty('--cd', Math.max(0, Math.min(1, cd / a.cd))); }
    else btn.classList.remove('cooling');
  }

  _updateEvo() {
    const btn = $('#ab-evo');
    const id = this._soloUnit();
    if (id == null) { btn.classList.add('hidden'); return; }
    const u = this.sim.getUnit(id);
    const chk = this.sim.canEvolve(u);
    if (chk !== true) { btn.classList.add('hidden'); return; }
    btn.classList.remove('hidden');
    btn.disabled = false;
    btn.textContent = `进化(T)→${UNITS[UNITS[u.type].evolveTo].name}`;
  }

  _refreshSelection() {
    const s = this.sim;
    const b = s.selectedBuilding != null ? s.getBuilding(s.selectedBuilding) : null;
    const nearby = this.game.nearbySelection;
    if (nearby && (b || s.selected.size !== 1 || !s.selected.has(nearby.selectedId))) {
      this.game.nearbySelection = null;
    }
    const candidates = this.game.nearbySelection?.ids.filter(id => s.getUnit(id)?.side === SIDES.PLAYER) || [];
    const currentId = this.game.nearbySelection?.selectedId;
    const currentIndex = candidates.indexOf(currentId);
    const nextId = candidates.length > 1 && currentIndex >= 0 ? candidates[(currentIndex + 1) % candidates.length] : null;
    let sig;
    if (b) sig = `B${b.id}:${b.queue.length}:${b.queue.map(it => Math.ceil(it.t * 2)).join('.')}:${b.research ? 1 : 0}:${b.state}:${Math.round((b.buildProg || 0) * 20)}:${b.rally ? Math.round(b.rally.x) + ',' + Math.round(b.rally.z) : '-'}:${Math.ceil(b.hp / 8)}:${s.units.filter(u => u.repairId === b.id).length}:${Math.round((b.broodPulse || 0) * 2)}`;
    else {
      const ids = [...s.selected];
      const wp = ids.reduce((a, id) => { const u = s.getUnit(id); return a + (u && u.waypoints ? u.waypoints.length : 0); }, 0);
      // 单体详情卡需要随血量/经验/状态变化刷新（量化以减少重绘）
      const one = ids.length === 1 ? s.getUnit(ids[0]) : null;
      const detail = one ? `:${Math.ceil(one.hp / 8)}:${Math.floor((one.xp || 0) / 10)}:${one.level}:${one.state}:${one.elite ? 1 : 0}:${one.burrowed ? 1 : 0}:${one.revealed ? 1 : 0}:${(s.zoneAt(one.x, one.z) || {}).id || '-'}` : '';
      // 多选汇总（整队耐久 / 等级 / 精英 / 编队归属）也需随战斗变化刷新，量化后并入签名，
      // 否则整队血条会一直停在选中那一刻。
      let squad = '';
      if (ids.length > 1) {
        let hp = 0, maxHp = 0, lvl = 0, elite = 0;
        for (const id of ids) {
          const u = s.getUnit(id);
          if (!u) continue;
          hp += Math.max(0, u.hp); maxHp += u.maxHp || 0;
          lvl += u.level || 1; if (u.elite) elite++;
        }
        const grp = Object.keys(this.game.groups || {})
          .filter(k => (this.game.groups[k] || []).some(id => s.selected.has(id)))
          .sort().join('/');
        squad = `:${Math.round(hp / 8)}:${Math.round(maxHp / 8)}:${lvl}:${elite}:${grp}`;
      }
      sig = `U${ids.slice().sort().join(',')}:${s.pop(SIDES.PLAYER)}:${wp}${detail}${squad}`;
    }
    sig += `:${candidates.join(',')}`;
    if (sig === this.selSig) return;
    this.selSig = sig;

    const title = $('#sel-title');
    const body = $('#sel-body');
    const ctx = $('#ctx-actions');
    ctx.innerHTML = '';

    if (b && b.side === SIDES.PLAYER) {
      title.textContent = BUILDINGS[b.type].name;
      const hp = Math.round(b.hp / b.maxHp * 100);
      const queueHtml = b.queue.length
        ? `<div class="queue-title">生产队列（点 × 取消并退还）</div><div class="queue-list">${b.queue.map((it, i) => {
          const total = UNITS[it.type].build || 1;
          const pct = Math.max(0, Math.min(100, (1 - it.t / total) * 100));
          return `<div class="queue-item${i === 0 ? ' producing' : ''}"><span>${UNITS[it.type].name}<small>${Math.max(0, Math.ceil(it.t))}s</small></span>
              <div class="qbar"><i style="width:${pct.toFixed(0)}%"></i></div>
              ${i > 0 ? `<button class="q-top" data-q="${i}" title="置顶该项（插队优先生产）">↑</button>` : ''}
              <button class="q-cancel" data-q="${i}" title="取消该项并退还资源">×</button></div>`;
        }).join('')}</div>`
        : (BUILDINGS[b.type].produces ? '<div class="muted">暂无生产</div>' : '');
      const repairers = s.units.filter(u => u.repairId === b.id).length;
      const damaged = b.state !== 'constructing' && b.hp < b.maxHp - 0.5;
      body.innerHTML = `<div class="hpbar"><i style="width:${hp}%"></i></div>
        <div class="kv"><span>耐久</span><b>${Math.ceil(b.hp)}/${b.maxHp}</b></div>
        <div class="kv"><span>状态</span><b>${b.state === 'constructing' ? '施工中 ' + Math.round(b.buildProg * 100) + '%' : (b.research ? '研究中' : '就绪')}</b></div>
        <div class="kv"><span>维修</span><b>${repairers ? `${repairers} 只工蚁维修中` : (damaged ? '受损 · 可派工蚁维修' : '完好')}</b></div>
        ${b.type === 'nursery' ? `<div class="kv"><span>育幼</span><b>${(b.broodPulse || 0) > 0 ? `孵化潮 · 工蚁产能 +20%（${Math.ceil(b.broodPulse)}s）` : '孵化中 · 周期性提升工蚁产能'}</b></div>` : ''}
        ${BUILDINGS[b.type].produces ? `<div class="rally-info">集结点：<b>${b.rally ? `(${Math.round(b.rally.x)}, ${Math.round(b.rally.z)})` : '未设置'}</b><br>选中建筑后右键地面设置，新出作战单位自动前往。</div>` : ''}${queueHtml}<div class="unit-weapon">${combatTags(BUILDINGS[b.type]).join(" / ")}</div>`;
      const role = BUILDINGS[b.type];
      if (damaged) this._addCtx(ctx, '派工蚁维修 (耗矿)', () => { if (this.hooks.onRepair) this.hooks.onRepair(b.id); }, s.res.P.min < 1);
      if (role.produces) {
        for (const tid of role.produces) {
          if (s.era.P < UNITS[tid].tech) continue;
          const e = effectiveUnit(tid, s.sp.P, s.era.P);
          const label = (UNITS[tid].role === 'econ' ? '生产' : '生产') + UNITS[tid].name + ` (${costStr(e.cost)})`;
          const shortage=costShortfall(s.res.P,e.cost);
          this._addCtx(ctx, label, () => this.hooks.onProduce(b.id, tid), shortage ? '缺少：'+shortage : false);
        }
      }
      if (role.research && !b.research) {
        const cost = researchCost(s.sp.P, s.era.P);
        this._addCtx(ctx, `研究纪元 (${cost}生)`, () => this.hooks.onResearch(b.id), s.era.P >= MAX_ERA || s.res.P.bio < cost);
      }
    } else if (b) {
      title.textContent = BUILDINGS[b.type].name + '（敌方）';
      body.innerHTML = `<div class="kv"><span>耐久</span><b>${Math.ceil(b.hp)}/${b.maxHp}</b></div>`;
    } else if (s.selected.size > 0) {
      const units = [...s.selected].map(id => s.getUnit(id)).filter(u=>u&&unitVisualVisible(u));
      if(!units.length) {
        title.textContent='目标已失去视野';body.innerHTML='<div class="muted">重新发现目标后可查看状态。</div>';this._unitKey=null;return;
      }
      const counts = {};
      for (const u of units) counts[u.type] = (counts[u.type] || 0) + 1;
      // 兵种能力键（取第一个战斗单位的 ability）
      this._unitKey = null;
      for (const u of units) { if (u.type !== 'worker' && UNITS[u.type].ability) { this._unitKey = UNITS[u.type].ability; break; } }
      const wp = units.reduce((a, u) => a + (u.waypoints ? u.waypoints.length : 0), 0);
      if (units.length === 1) {
        const u0 = units[0];
        title.textContent = `${UNITS[u0.type].name}${u0.side === SIDES.PLAYER ? '' : '（敌方）'}${u0.elite ? ' · 精英' : ''}`;
        body.innerHTML = this._unitDetail(u0);
        if (nextId != null) {
          const next = s.getUnit(nextId);
          this._addCtx(ctx, `切换附近单位 · ${UNITS[next.type].name}（${currentIndex + 1}/${candidates.length}）`,
            () => this.hooks.onSwitchNearbyUnit(currentId, nextId));
        }
      } else {
        title.textContent = `已选择 ${units.length} 个单位`;
        // 多选指挥视图：整队耐久 / 等级与精英汇总 / 域分布 / 编队归属，再列兵种构成
        let hp = 0, maxHp = 0, lvlSum = 0, lvlMax = 0, elites = 0;
        const domCounts = {};
        for (const u of units) {
          hp += Math.max(0, u.hp); maxHp += u.maxHp || 0;
          const lv = u.level || 1; lvlSum += lv; if (lv > lvlMax) lvlMax = lv;
          if (u.elite) elites++;
          const d = DOMAINS[UNITS[u.type].domain]
            ? DOMAINS[UNITS[u.type].domain].key : (UNITS[u.type].domain || '—');
          domCounts[d] = (domCounts[d] || 0) + 1;
        }
        const hpPct = maxHp ? Math.max(0, Math.min(100, Math.round(hp / maxHp * 100))) : 0;
        const groups = Object.keys(this.game.groups || {})
          .filter(k => (this.game.groups[k] || []).some(id => s.selected.has(id)))
          .sort();
        const domStr = Object.entries(domCounts).map(([d, n]) => `${d}×${n}`).join(' · ');
        body.innerHTML = `<div class="hpbar"><i style="width:${hpPct}%"></i></div>
          <div class="kv"><span>整队耐久</span><b>${Math.ceil(hp)} / ${Math.ceil(maxHp)}（${hpPct}%）</b></div>
          <div class="kv"><span>等级</span><b>均 Lv${(lvlSum / units.length).toFixed(1)} · 最高 Lv${lvlMax}${elites ? ` · 精英 ${elites}` : ''}</b></div>
          <div class="kv"><span>域分布</span><b>${domStr || '—'}</b></div>
          ${groups.length ? `<div class="kv"><span>所属编队</span><b>${groups.map(k => '#' + k).join(' · ')}</b></div>` : ''}`
          + Object.entries(counts).map(([t, n]) => {
            const u0 = units.find(u => u.type === t);
            const dom = DOMAINS[UNITS[t].domain] ? DOMAINS[UNITS[t].domain].key : (UNITS[t].domain || '—');
            return `<div class="kv"><span>${UNITS[t].name}·${dom}·Lv${u0.level || 1}</span><b>×${n}</b></div>`;
          }).join('')
          + `<div class="muted sm">右键移动/攻击（多选自动阵型散开）· Shift+右键 追加路径点 · A 攻击移动 · S 停止 · H 驻守 · Q 能力 · T 进化</div>`
          + (wp ? `<div class="muted sm">已排队 ${wp} 段路径点 · 按 S 可清空</div>` : '');
      }
      // 选中己方单位时的快捷指挥按钮：鼠标流玩家也能下达巡逻 / 阵型 / 停止 / 驻守 / 续采
      const pIds = [...s.selected].filter(id => { const u = s.getUnit(id); return u && u.side === SIDES.PLAYER; });
      if (pIds.length) {
        const hasWorker = pIds.some(id => { const u = s.getUnit(id); return u && u.type === 'worker'; });
        if (hasWorker) {
          this._addCtx(ctx, '就近续采 (C)', () => { if (this.hooks.onResumeHarvest) this.hooks.onResumeHarvest(pIds); }, false);
        }
        this._addCtx(ctx, '巡逻 (G)', () => { if (this.hooks.onPatrolStart) this.hooks.onPatrolStart(); }, false);
        this._addCtx(ctx, '阵型·散开 (V)', () => { if (this.hooks.onFormation) this.hooks.onFormation(pIds, 'spread'); }, false);
        this._addCtx(ctx, '阵型·线', () => { if (this.hooks.onFormation) this.hooks.onFormation(pIds, 'line'); }, false);
        this._addCtx(ctx, '阵型·纵', () => { if (this.hooks.onFormation) this.hooks.onFormation(pIds, 'column'); }, false);
        this._addCtx(ctx, '阵型·楔形', () => { if (this.hooks.onFormation) this.hooks.onFormation(pIds, 'wedge'); }, false);
        this._addCtx(ctx, '停止 (S)', () => { if (this.hooks.onStop) this.hooks.onStop(pIds); }, false);
        this._addCtx(ctx, '驻守 (H)', () => { if (this.hooks.onHold) this.hooks.onHold(pIds); }, false);
      }
    } else {
      title.textContent = '未选择';
      body.innerHTML = `<div class="muted">点选单位或建筑查看详情与指令。框选可多选。</div>`;
      this._unitKey = null;
    }
  }

  /** 选中单个单位时的完整属性卡（含敌方单位）：等级经验 / 攻防 / 武器克制 / 状态。 */
  _unitDetail(u) {
    const s = this.sim, def = UNITS[u.type];
    const e = effectiveUnit(u.type, s.sp[u.side], s.era[u.side], { level: u.level || 1, elite: !!u.elite });
    const w = WEAPONS[def.weapon] || {};
    const armorCN = { soft: '软甲', chitin: '几丁', armored: '重甲', flying: '飞行', shell: '甲壳' };
    const dtypeCN = { bite: '撕咬', acid: '酸液', sting: '毒针', pierce: '穿刺', bomb: '轰炸', psi: '灵能' };
    const stateCN = { idle: '待命', move: '移动', attack: '交战', attackmove: '攻击移动', harvest: '采集中', return: '返巢卸货', repair: '维修中' };
    const dom = DOMAIN_MARKS[u.domain]?.label || u.domain;
    const lv = u.level || 1;
    const need = lv < MAX_LEVEL ? (XP_PER_LEVEL[lv + 1] || 0) : 0;
    const xpPct = need ? Math.min(100, Math.round((u.xp || 0) / need * 100)) : 100;
    const hpPct = Math.max(0, Math.min(100, Math.round(u.hp / u.maxHp * 100)));
    const mult = ARMOR_MULT[e.dtype] || {};
    let best = null, worst = null;
    for (const [a, m] of Object.entries(mult)) {
      if (!best || m > best.m) best = { a, m };
      if (!worst || m < worst.m) worst = { a, m };
    }
    const counter = best && worst
      ? `<div class="unit-counter">克制 <b>${armorCN[best.a]} ×${best.m.toFixed(2)}</b> · 被 <b>${armorCN[worst.a]} ×${worst.m.toFixed(2)}</b> 抵抗</div>` : '';
    const q = s.zoneAt(u.x, u.z), tq = q && TERRAIN[q.type];
    let terrainHtml = '<div class="kv"><span>所处地形</span><b>平地</b></div>';
    if (tq) {
      const immune = (q.type === 'mire' && (u.domain === 'air' || u.domain === 'underground'))
        || (q.type === 'water' && u.domain !== 'land');
      const note = q.type === 'ridge' ? (u.melee ? '（近战无加成）' : '（射程 +18%）')
        : immune ? '（本域免疫减速）' : '（行军减速）';
      terrainHtml = `<div class="kv unit-terrain"><span>所处地形</span><b style="color:${tq.css}">${tq.name} · ${tq.desc}${note}</b></div>`;
    }
    // 临时增益/减益：与 3D 单位脚下的状态环同口径，选中即可读出处境
    const bf = u.buff || {}, buffTags = [];
    if ((bf.dmg || 1) > 1.01) buffTags.push('<b style="color:#ff9a72">攻击 ×' + bf.dmg.toFixed(2) + '</b>');
    if ((bf.tank || 1) < 0.99) buffTags.push('<b style="color:#ffd166">受伤 ×' + bf.tank.toFixed(2) + '</b>');
    if ((bf.spd || 1) > 1.01) buffTags.push('<b style="color:#7ef0ff">移速 ×' + bf.spd.toFixed(2) + '</b>');
    if ((bf.spd || 1) < 0.99) buffTags.push('<b style="color:#a9c0d8">移速 ×' + bf.spd.toFixed(2) + '</b>');
    const buffHtml = buffTags.length ? `<div class="kv"><span>临时效果</span><b>${buffTags.join(' · ')}</b></div>` : '';
    // 战斗特性：暴击/暴伤/破甲/侧翼/吸血/淬毒/命中减速。优先读单位当前值（A 侧 _syncTraits 会随
    // 升级/进化/纪元同步），缺失时回退 effectiveUnit 的理论值；全为加性字段，旧对局自动省略。
    const tv = (k, dflt) => Number(u[k] != null ? u[k] : (e[k] != null ? e[k] : dflt)) || 0;
    const cc = tv('critChance', 0), cm = tv('critMul', 0), pc = tv('pierce', 0);
    const fb = tv('flankBonus', 0), ls = tv('lifesteal', 0);
    const ps = tv('poisonOnHit', 0), sl = tv('slowOnHit', 0);
    const traitTags = [];
    if (cc > 0) traitTags.push(`暴击 <b>${(cc * 100).toFixed(0)}%</b>`);
    // effectiveUnit 对无暴击单位也会给 critMul 默认 1.5，只有真有暴击概率时暴伤才有意义
    if (cc > 0 && cm > 1) traitTags.push(`暴伤 <b>×${cm.toFixed(2)}</b>`);
    if (pc > 0) traitTags.push(`破甲 <b>${(pc * 100).toFixed(0)}%</b>`);
    if (fb > 0) traitTags.push(`侧翼 <b>+${(fb * 100).toFixed(0)}%</b>`);
    if (ls > 0) traitTags.push(`吸血 <b>${(ls * 100).toFixed(0)}%</b>`);
    if (ps > 0) traitTags.push(`淬毒 <b>${ps.toFixed(2)}/s</b>`);
    if (sl > 0) traitTags.push(`减速 <b>${(sl * 100).toFixed(0)}%</b>`);
    const traitsHtml = traitTags.length
      ? `<div class="kv unit-traits"><span>战斗特性</span><b>${traitTags.join(' · ')}</b></div>` : '';
    // 当前状态效果：与 3D 状态环同口径（中毒叠层/腐蚀/减速/眩晕），选中即可读出剩余秒数。
    const stTags = [];
    const poi = u.poison && u.poison.stacks;
    if (poi) stTags.push(`<b style="color:#9fe06a">中毒 ×${poi}（${(u.poison.t || 0).toFixed(1)}s）</b>`);
    if ((u.corrodeT || 0) > 0) stTags.push(`<b style="color:#ffb070">腐蚀 ${u.corrodeT.toFixed(1)}s</b>`);
    if ((u.slowT || 0) > 0) stTags.push(`<b style="color:#8fa8c8">减速 ${u.slowT.toFixed(1)}s</b>`);
    if ((u.stunT || 0) > 0) stTags.push(`<b style="color:#e8eef6">眩晕 ${u.stunT.toFixed(1)}s</b>`);
    const statusHtml = stTags.length ? `<div class="kv"><span>状态效果</span><b>${stTags.join(' · ')}</b></div>` : '';
    // 战术机动意图与受击反馈（A 侧细节九只读面）：与 3D 选中环 / 威胁环同口径，
    // 颜色与标签全部取自常量规格表，单位字段只用于查表，不直接拼进 HTML。
    const intent = typeof u.moveIntent === 'string' ? UNIT_INTENT[u.moveIntent] : null;
    const intentCol = intent ? '#' + intent.color.toString(16).padStart(6, '0') : '';
    const intentHtml = intent
      ? `<div class="kv"><span>机动意图</span><b class="ui-intent" style="--ic:${intentCol}">${intent.label}</b></div>` : '';
    const fbTags = [];
    if ((Number(u.underFire) || 0) > 0) fbTags.push('<b style="color:#ff7a6a">被火力压制</b>');
    if ((Number(u.flankMark) || 0) > 0) fbTags.push('<b style="color:#ff8a4a">侧翼包抄中</b>');
    if (u.lowMorale) fbTags.push('<b style="color:#b9a0c8">低士气</b>');
    const feedbackHtml = fbTags.length
      ? `<div class="kv"><span>战场反馈</span><b>${fbTags.join(' · ')}</b></div>` : '';
    // 老兵阶梯（读 A 侧 u.vetTier / u.kills，纯外观成长）：击杀数 + 称号 + 下一阶进度
    const vt = u.vetTier;
    const kills = Math.max(0, Number(u.kills) || 0);
    let vetHtml = '';
    if (vt && Number(vt.tier) > 0) {
      const glow = Number(vt.glow) || 0x6cf0ff;
      const col = '#' + glow.toString(16).padStart(6, '0');
      const prog = Math.max(0, Math.min(100, Math.round((Number(vt.prog) || 0) * 100)));
      vetHtml = `<div class="kv"><span>战绩</span><b style="color:${col}">${vt.name || '老兵'} · ${kills} 击杀</b></div>
        <div class="xpbar vetbar"><i style="width:${prog}%;background:${col}"></i></div>`;
    }
    const dens = Number(u.density) || 0;
    const densityHtml = dens >= 4 ? `<div class="muted sm">周围单位 ${dens} · 密集队形</div>` : '';
    // 细节十 densityBreakdown()：按阵营 / 状态细分周边聚簇；全表扫描按 350ms + 单位 id 缓存
    let crowdHtml = '';
    if (this.sim && typeof this.sim.densityBreakdown === 'function') {
      const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      if (!this._crowd || this._crowd.id !== u.id || now - this._crowd.t > 350) {
        let c = null;
        try { c = this.sim.densityBreakdown(u.id); } catch (_) { c = null; }
        this._crowd = { id: u.id, t: now, c };
      }
      const c = this._crowd && this._crowd.c;
      if (c && Number(c.total) > 0) {
        const states = Object.entries(c.byState || {}).sort((a, b) => b[1] - a[1]).slice(0, 2)
          .map(([k, v]) => `${stateCN[k] || String(k).replace(/[<>&"']/g, '')} ${Math.max(0, Number(v) || 0)}`).join(' · ');
        crowdHtml = `<div class="kv unit-crowd"><span>周边聚簇</span><b>我方 ${Math.max(0, Number(c.allies) || 0)} · 敌方 ${Math.max(0, Number(c.enemies) || 0)}${states ? ' · ' + states : ''}</b></div>`;
      }
    }
    return `<div class="unit-tag">${u.side === SIDES.PLAYER ? '我方' : '敌方'} · ${dom} · ${def.role === 'econ' ? '采集单位' : '作战单位'}</div>
      <div class="hpbar"><i style="width:${hpPct}%"></i></div>
      <div class="kv"><span>耐久</span><b>${Math.ceil(Math.max(0, u.hp))} / ${u.maxHp}</b></div>
      <div class="kv"><span>等级</span><b>Lv${lv}${u.elite ? ' · 精英' : ''}</b></div>
      <div class="xpbar"><i style="width:${xpPct}%"></i></div>
      <div class="kv"><span>经验</span><b>${need ? `${Math.floor(u.xp || 0)} / ${need}` : '已满级'}</b></div>
      ${vetHtml}${densityHtml}${crowdHtml}
      <div class="unit-grid">
        <div><span>攻击</span><b>${e.dmg}</b></div><div><span>射程</span><b>${e.range}</b></div>
        <div><span>攻速</span><b>${(1 / (e.atkcd || 1)).toFixed(1)}/s</b></div><div><span>移速</span><b>${e.speed}</b></div>
        <div><span>护甲</span><b>${armorCN[e.armor] || e.armor}</b></div><div><span>携带</span><b>${e.carry || '—'}</b></div>
      </div>
      <div class="unit-weapon">${combatTags(def).join(' / ')} · ${w.name || '—'} · ${dtypeCN[e.dtype] || e.dtype}${e.splash ? ` · 溅射 ${e.splash}` : ''}</div>
      <div class="kv"><span>采集权限</span><b>${def.role==='econ' ? `${DOMAINS[u.domain]?.key || u.domain}资源` : '不可采集'}</b></div>
      <div class="kv"><span>武器对空</span><b>${w.air ? '可对空' : '不可对空（武器无对空权限）'}</b></div>
      ${counter}
      ${traitsHtml}
      ${terrainHtml}
      <div class="kv"><span>状态</span><b>${stateCN[u.state] || u.state || '待命'}${u.burrowed ? (u.revealed ? ' · 潜行已揭示' : ' · 潜行') : ''}</b></div>
      ${buffHtml}
      ${statusHtml}
      ${intentHtml}${feedbackHtml}
      <div class="kv"><span>能力</span><b>${def.ability ? ABILITIES[def.ability].name : '—'}</b></div>
      ${u.waypoints && u.waypoints.length ? `<div class="muted sm">已排队 ${u.waypoints.length} 段路径点 · 按 S 清空</div>` : ''}
      <div class="muted sm">右键移动/攻击 · A 攻击移动 · S 停止 · H 驻守 · Q 能力 · T 进化</div>`;
  }

  _addCtx(parent, label, fn, disabled = false) {
    const btn = el('button', 'ctx-btn' + (disabled ? ' disabled' : ''), label);
    if (!disabled) btn.onclick = fn;
    parent.appendChild(btn);
    if(typeof disabled==='string') { const reason=el('div','muted ctx-reason',disabled);parent.appendChild(reason);btn.title=disabled;btn.setAttribute('aria-disabled','true'); }
  }

  // ----------------------------------------------------------- 小地图绘制
  /** 生成战术底图：地形明暗 / 网格 / 水域 / 巢区环，仅在换地图时重算一次。 */
  _buildMinimapBase(cfg, size = null) {
    const W = size ? size.width : this.mm.width, H = size ? size.height : this.mm.height, HW = HALF_W, HH = HALF_H;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    const pal = cfg.pal || { low: 0x6e6647, mid: 0x8a7f56, high: 0x9fa86a };
    const mix = (a, b, t) => {
      const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
      const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
      return `rgb(${Math.round(ar + (br - ar) * t)},${Math.round(ag + (bg - ag) * t)},${Math.round(ab + (bb - ab) * t)})`;
    };
    const rgba = (hex, a) => `rgba(${(hex >> 16) & 255},${(hex >> 8) & 255},${hex & 255},${a})`;
    for (let py = 0; py < H; py += 2) {
      for (let px = 0; px < W; px += 2) {
        const x = (px / W * 2 - 1) * HW, z = (py / H * 2 - 1) * HH;
        const t = Math.max(0, Math.min(1, (terrainNoise(x, z) + 1.4) / 2.8));
        g.fillStyle = t < 0.5 ? mix(pal.low, pal.mid, t * 2) : mix(pal.mid, pal.high, (t - 0.5) * 2);
        g.fillRect(px, py, 2, 2);
      }
    }
    // 边缘暗角
    const vg = g.createRadialGradient(W / 2, H / 2, H * 0.2, W / 2, H / 2, W * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.45)');
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
    // 主 / 次坐标网格：每 4 格一条主线，与 3D 地面战术网格的疏密相呼应
    for (let i = 1; i < 16; i++) {
      const x = W * i / 16;
      g.strokeStyle = i % 4 === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.055)';
      g.lineWidth = i % 4 === 0 ? 1.1 : 1;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    }
    for (let i = 1; i < 12; i++) {
      const y = H * i / 12;
      g.strokeStyle = i % 3 === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.055)';
      g.lineWidth = i % 3 === 0 ? 1.1 : 1;
      g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
    }
    // 中轴十字 + 边缘坐标刻度 / 列行标号（A–H / 1–6），报点与判距有参照
    g.strokeStyle = 'rgba(255,255,255,0.1)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W / 2, H); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
    g.fillStyle = 'rgba(235,242,220,0.5)'; g.font = '7px ui-monospace, monospace';
    for (let i = 0; i < 8; i++) {
      const x = W * (i + 0.5) / 8;
      g.fillText(String.fromCharCode(65 + i), x - 2, 8);
      g.fillRect(x - 0.5, H - 3, 1, 3);
    }
    for (let i = 0; i < 6; i++) {
      const y = H * (i + 0.5) / 6;
      g.fillText(String(i + 1), 2, y + 2.5);
      g.fillRect(W - 3, y - 0.5, 3, 1);
    }
    // 水域与浅滩
    const toX = x => (x + HW) / (2 * HW) * W, toY = z => (z + HH) / (2 * HH) * H;
    for (const w of (cfg.water || [])) {
      const rx = w.r / (2 * HW) * W, ry = w.r / (2 * HH) * H;
      g.beginPath(); g.ellipse(toX(w.x), toY(w.z), rx * 1.14, ry * 1.14, 0, 0, 6.28);
      g.fillStyle = 'rgba(190,225,235,0.22)'; g.fill();
      g.beginPath(); g.ellipse(toX(w.x), toY(w.z), rx, ry, 0, 0, 6.28);
      g.fillStyle = 'rgba(45,110,145,0.66)'; g.fill();
      g.strokeStyle = 'rgba(190,230,240,0.4)'; g.lineWidth = 1; g.stroke();
    }
    // 战术地形：高台 / 泥沼半透明色斑（浅滩即水域，已在上面绘制）
    for (const q of mapZones(cfg)) {
      const t = TERRAIN[q.type];
      if (!t || q.type === 'water') continue;
      g.beginPath();
      g.ellipse(toX(q.x), toY(q.z), q.rx / (2 * HW) * W, q.rz / (2 * HH) * H, q.rot || 0, 0, 6.28);
      g.fillStyle = rgba(t.hex, q.type === 'ridge' ? 0.15 : 0.19); g.fill();
      g.strokeStyle = rgba(t.hex, 0.55); g.lineWidth = 1; g.stroke();
    }
    // 信息素井：金色菱形与占领圈（动态归属在 _drawMinimap 叠加）
    for (const w of mapWells(cfg)) {
      const cx = toX(w.x), cy = toY(w.z);
      g.beginPath(); g.ellipse(cx, cy, w.r / (2 * HW) * W, w.r / (2 * HH) * H, 0, 0, 6.28);
      g.strokeStyle = 'rgba(255,210,127,0.5)'; g.lineWidth = 1; g.stroke();
      g.beginPath(); g.moveTo(cx, cy - 3.4); g.lineTo(cx + 3.4, cy);
      g.lineTo(cx, cy + 3.4); g.lineTo(cx - 3.4, cy); g.closePath();
      g.fillStyle = 'rgba(255,210,127,0.9)'; g.fill();
    }
    // 双方巢区环
    for (const [z, col] of [[HH * 0.62, 'rgba(126,240,160,0.55)'], [-HH * 0.62, 'rgba(255,160,100,0.55)']]) {
      g.strokeStyle = col; g.lineWidth = 1.4;
      g.beginPath(); g.ellipse(toX(0), toY(z), 13 / (2 * HW) * W, 13 / (2 * HH) * H, 0, 0, 6.28); g.stroke();
    }
    // 章节地标：与 3D 场景同一套确定性哈希，小地图上标一个金色菱形便于定位
    if (cfg.landmark) {
      let h = 2166136261;
      for (const ch of String(cfg.name || 'x')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
      const corners = [[0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
      const c = corners[h >>> 0 & 3];
      const lx = toX(c[0] * HW), ly = toY(c[1] * HH);
      g.beginPath(); g.moveTo(lx, ly - 4); g.lineTo(lx + 4, ly); g.lineTo(lx, ly + 4); g.lineTo(lx - 4, ly); g.closePath();
      g.fillStyle = 'rgba(255,225,150,0.85)'; g.fill();
      g.strokeStyle = 'rgba(90,60,20,0.8)'; g.lineWidth = 1; g.stroke();
    }
    // A 侧 minimapZones() 静态底图图层：边界 / 静态危害 / 大尺度地形地标。
    // 只画一次并随底图缓存；动态单位、建筑、资源仍由 _drawMinimap 叠加，互不混淆。
    let zones = null;
    try {
      zones = (this.sim && typeof this.sim.minimapZones === 'function') ? this.sim.minimapZones() : null;
    } catch { zones = null; }
    if (zones && typeof zones === 'object') {
      if (zones.edge && Number.isFinite(zones.edge.w) && Number.isFinite(zones.edge.h)) {
        const x0 = Math.max(0, toX(-zones.edge.w / 2)), x1 = Math.min(W, toX(zones.edge.w / 2));
        const y0 = Math.max(0, toY(-zones.edge.h / 2)), y1 = Math.min(H, toY(zones.edge.h / 2));
        g.strokeStyle = 'rgba(205,225,185,0.20)'; g.lineWidth = 1;
        g.setLineDash([3, 3]);
        g.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(0, x1 - x0 - 1), Math.max(0, y1 - y0 - 1));
        g.setLineDash([]);
      }
      for (const h of (Array.isArray(zones.hazards) ? zones.hazards : [])) {
        if (!h || !Number.isFinite(h.x) || !Number.isFinite(h.z)) continue;
        const rx = Math.max(1.5, (Number(h.r) || 3) / (2 * HW) * W);
        const ry = Math.max(1.5, (Number(h.r) || 3) / (2 * HH) * H);
        g.beginPath(); g.ellipse(toX(h.x), toY(h.z), rx, ry, 0, 0, 6.28);
        g.fillStyle = 'rgba(255,90,60,0.10)'; g.fill();
        g.strokeStyle = 'rgba(255,110,70,0.55)'; g.lineWidth = 1;
        g.setLineDash([2, 2]); g.stroke(); g.setLineDash([]);
      }
      for (const f of (Array.isArray(zones.features) ? zones.features : [])) {
        if (!f || !Number.isFinite(f.x) || !Number.isFinite(f.z)) continue;
        const cx = toX(f.x), cy = toY(f.z);
        const r = Math.max(1.4, Math.min(3.2, (Number(f.r) || 3) / (2 * HW) * W));
        g.beginPath();
        g.moveTo(cx, cy - r); g.lineTo(cx + r, cy); g.lineTo(cx, cy + r); g.lineTo(cx - r, cy); g.closePath();
        g.fillStyle = 'rgba(226,214,180,0.55)'; g.fill();
        g.strokeStyle = 'rgba(60,50,35,0.65)'; g.lineWidth = 0.7; g.stroke();
      }
      // zones.water 与 cfg.water 同源，浅滩 / 水体已在上面绘制，不重复叠色。
    }
    if (size) return cv;
    this._mmBase = cv; this._mmBaseName = cfg.name || '';
  }

  /** 情报图层（读 A 侧 intelBlips() / minimapSpec()，只读）：
   *  敌方单位按 10×7 网格聚合成热区，危害 / 共振 / 场景事件按规格配色与重要度画点标。
   *  单位 / 建筑 / 资源仍由原有更精细的图层绘制，避免重复叠画。 */
  _drawIntelLayer(g, s, toX, toY, W, H) {
    // A 侧 intelBlips() 会遍历全场对象，每帧调用过于昂贵；180ms 窗口内复用快照，
    // 小地图热区/点标仍足够跟手。换图或重新开局时按地图名强制失效。
    const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const mapName = (s.map && s.map.name) || '';
    let cache = this._intelCache;
    if (!cache || now - cache.at > 180 || cache.map !== mapName) {
      let blips = null, spec = null;
      try {
        if (typeof s.intelBlips === 'function') blips = s.intelBlips();
        if (typeof s.minimapSpec === 'function') spec = s.minimapSpec();
      } catch (_) { blips = null; }
      cache = { at: now, map: mapName, blips, spec };
      this._intelCache = cache;
    }
    const blips = cache.blips, spec = cache.spec;
    if (!Array.isArray(blips)) return;
    const HW = HALF_W, HH = HALF_H, cols = 10, rows = 7, cw = W / cols, ch = H / rows;
    const heat = new Float32Array(cols * rows);
    for (const b of blips) {
      if (!b || b.kind !== 'unit' || b.side !== SIDES.ENEMY) continue;
      const i = Math.min(cols - 1, Math.max(0, Math.floor((b.x + HW) / (2 * HW) * cols)));
      const j = Math.min(rows - 1, Math.max(0, Math.floor((b.z + HH) / (2 * HH) * rows)));
      heat[j * cols + i] += 1;
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const v = heat[j * cols + i];
      if (v < 2) continue;
      g.fillStyle = `rgba(255,90,60,${Math.min(0.34, 0.07 + v * 0.045).toFixed(2)})`;
      g.fillRect(i * cw, j * ch, cw, ch);
    }
    for (const b of blips) {
      if (!b || (b.kind !== 'hazard' && b.kind !== 'resonance' && b.kind !== 'event')) continue;
      const sp = spec && spec[b.kind] ? spec[b.kind] : null;
      const col = sp && sp.color != null ? Number(sp.color)
        : (b.kind === 'hazard' ? 0xff5a3a : b.kind === 'resonance' ? 0x9a6cff : 0xffe14a);
      const hex = '#' + col.toString(16).padStart(6, '0');
      const wgt = sp && Number.isFinite(sp.weight) ? sp.weight : 1;
      const cx = toX(b.x), cy = toY(b.z);
      const r = Math.max(2.5, (Number(b.r) || 3) * 0.9 + wgt * 1.4);
      g.strokeStyle = hex; g.globalAlpha = 0.78; g.lineWidth = 1 + wgt * 0.35;
      g.beginPath(); g.arc(cx, cy, r, 0, 6.28); g.stroke();
      g.globalAlpha = 0.35; g.fillStyle = hex;
      g.beginPath(); g.arc(cx, cy, r * 0.45, 0, 6.28); g.fill();
      g.globalAlpha = 1;
    }
  }

  markMapOrder(x, z, kind) {
    this.mapOrderMark = { x, z, kind, time: performance.now() };
  }

  drawMapOrderMark(g, toX, toY, radius) {
    const mark = this.mapOrderMark;
    if (!mark) return;
    const age = (performance.now() - mark.time) / 1200;
    if (age >= 1) return;
    const x = toX(mark.x), y = toY(mark.z);
    const size = radius * (1 + age * 0.35);
    const colors = { move: '#7ef0c8', append: '#ffd27f', attack: '#ffb070' };
    g.save();
    g.globalAlpha = 1 - age;
    g.lineWidth = 3;
    g.strokeStyle = '#172016';
    g.beginPath();
    g.moveTo(x, y - size);
    g.lineTo(x + size, y);
    g.lineTo(x, y + size);
    g.lineTo(x - size, y);
    g.closePath();
    g.stroke();
    g.lineWidth = 1.5;
    g.strokeStyle = colors[mark.kind];
    g.stroke();
    g.restore();
  }

  _drawMinimap() {
    const s = this.sim, g = this.mmx, W = this.mm.width, H = this.mm.height;
    if (!s.sp) return;
    const HW = HALF_W, HH = HALF_H;
    const toX = x => (x + HW) / (2 * HW) * W;
    const toY = z => (z + HH) / (2 * HH) * H;
    if (s.map && (!this._mmBase || this._mmBaseName !== s.map.name)) this._buildMinimapBase(s.map);
    if (this._mmBase) g.drawImage(this._mmBase, 0, 0);
    else { g.fillStyle = '#22241c'; g.fillRect(0, 0, W, H); }

    drawScouting(g, s.scouting?.snapshot(), W, H);

    // 战术掩体：岩石/断木按 kind 区分，受损按 hp/maxHp 变暗，受击 flash 加白边；
    // 被摧毁后 sim 从 obstacles 移除，小地图同步消失（动态层而非静态底图）
    for (const ob of (s.obstacles || [])) {
      if (ob.alive === false || (ob.maxHp && ob.hp <= 0)) continue;
      const cx = toX(ob.x), cy = toY(ob.z);
      const rr = Math.max(2.2, ob.r / (2 * HW) * W);
      const hpK = ob.maxHp ? Math.max(0.25, Math.min(1, ob.hp / ob.maxHp)) : 1;
      if (ob.kind === 'log') {
        const dx = Math.cos(ob.rot || 0) * rr * 1.5, dy = Math.sin(ob.rot || 0) * rr * 1.5;
        g.strokeStyle = `rgba(184,132,76,${(0.35 + 0.5 * hpK).toFixed(2)})`; g.lineWidth = 2.2;
        g.beginPath(); g.moveTo(cx - dx, cy - dy); g.lineTo(cx + dx, cy + dy); g.stroke();
      } else {
        g.beginPath(); g.arc(cx, cy, rr, 0, 6.28);
        g.fillStyle = `rgba(150,152,142,${(0.3 + 0.5 * hpK).toFixed(2)})`; g.fill();
        g.strokeStyle = 'rgba(210,214,200,0.5)'; g.lineWidth = 1; g.stroke();
      }
      if (ob.flash > 0) {
        g.strokeStyle = `rgba(255,255,255,${Math.min(0.9, 0.4 + ob.flash * 2).toFixed(2)})`; g.lineWidth = 1.4;
        g.beginPath(); g.arc(cx, cy, rr + 2.2, 0, 6.28); g.stroke();
      }
    }
    // 危险区（范围技能残留）
    // 延时埋伏（钻地突袭）：sim 在 h.delay>0 期间不造成任何持续伤害，破土瞬间才结算一次，
    // 故不能画成红色掉血区——改用琥珀虚线预警圈 + 中心破土点十字，与 3D _syncHazards 的 ambush 配色一致；
    // 亮度随剩余时间递减而升高（1/(1+delay)），无需假设总埋伏时长
    for (const h of (s.hazards || [])) {
      const cx = toX(h.x), cy = toY(h.z);
      const R = Math.max(1.5, h.r / (2 * HW) * W);
      if (h.delay > 0) {
        const urg = 1 / (1 + h.delay);
        const a = Math.min(1, 0.45 + 0.5 * urg + 0.08 * Math.sin((s.time || 0) * 8)).toFixed(2);
        g.setLineDash([2.5, 2.5]);
        g.strokeStyle = `rgba(214,180,112,${a})`; g.lineWidth = 1.2;
        g.beginPath(); g.arc(cx, cy, R, 0, 6.28); g.stroke();
        g.setLineDash([]);   // 复位，避免影响后续图层
        g.strokeStyle = `rgba(255,215,140,${a})`; g.lineWidth = 1;
        g.beginPath();
        g.moveTo(cx - 2.5, cy); g.lineTo(cx + 2.5, cy);
        g.moveTo(cx, cy - 2.5); g.lineTo(cx, cy + 2.5);
        g.stroke();
        continue;
      }
      // 破土后的 0.5s 残留同样是无持续伤害的一次性突袭（h.dmg 只有该类型有），保持琥珀系
      g.fillStyle = h.dmg != null ? 'rgba(214,180,112,0.22)' : 'rgba(255,130,95,0.2)';
      g.beginPath(); g.arc(cx, cy, R, 0, 6.28); g.fill();
    }
    // 信息素井：归属色圈 + 占领进度弧（双方同时在场时加粗表示争夺）
    for (const w of (s.wells || [])) {
      const cx = toX(w.x), cy = toY(w.z);
      const col = w.owner === SIDES.PLAYER ? '#7ef0a0' : w.owner === SIDES.ENEMY ? '#ff9a5a' : '#ffd27f';
      g.strokeStyle = col; g.lineWidth = w.contest ? 2.2 : 1.3;
      g.beginPath(); g.ellipse(cx, cy, w.r / (2 * HW) * W, w.r / (2 * HH) * H, 0, 0, 6.28); g.stroke();
      const k = Math.abs(w.progress || 0);
      if (k > 0.02) {
        g.strokeStyle = w.progress < 0 ? '#ff9a5a' : '#7ef0a0'; g.lineWidth = 2;
        g.beginPath(); g.arc(cx, cy, 7, -Math.PI / 2, -Math.PI / 2 + 6.28 * k); g.stroke();
      }
    }
    // 资源点：按「资源类型」着色（与 3D 场景一致：生=翠绿/矿=琥珀/素=品紫）
    // + 储量决定大小/亮度 + 外圈刻度弧表示剩余比例 + 采集归属描边
    for (const n of s.nodes) {
      const k = Math.max(0.15, Math.min(1, n.amount / n.max));
      const cx = toX(n.x), cy = toY(n.z);
      const col = resHex(n.res);
      g.globalAlpha = 0.35 + 0.65 * k;
      g.fillStyle = col;
      g.beginPath(); g.arc(cx, cy, 1.8 + 2.2 * k, 0, 6.28); g.fill();
      g.globalAlpha = 1;
      // 储量刻度弧：满储量=整圈，枯竭时只剩一小段
      g.strokeStyle = col; g.lineWidth = 1; g.globalAlpha = 0.7;
      g.beginPath(); g.arc(cx, cy, 4.1, -Math.PI / 2, -Math.PI / 2 + 6.28 * k); g.stroke();
      g.globalAlpha = 1;
      if (n.glow > 0) {
        g.strokeStyle = n.owner === SIDES.ENEMY ? '#ff9a5a' : '#7ef0a0';
        g.lineWidth = 1.2;
        g.beginPath(); g.arc(cx, cy, 5.6, 0, 6.28); g.stroke();
      }
    }
    // 集结点
    for (const b of s.buildings) {
      if (!b.rally || b.side !== SIDES.PLAYER) continue;
      g.strokeStyle = '#7ef0ff'; g.lineWidth = 1;
      g.strokeRect(toX(b.rally.x) - 2, toY(b.rally.z) - 2, 4, 4);
    }
    for (const b of s.buildings) {
      if (b.side === SIDES.ENEMY && b.type !== 'hq' && !b.visible) continue;
      g.fillStyle = b.side === SIDES.PLAYER ? '#5fd0e0' : '#ff8a4a';
      const sz = Math.max(3, b.size * 0.8);
      g.fillRect(toX(b.x) - sz / 2, toY(b.z) - sz / 2, sz, sz);
    }
    for (const u of s.units) {
      if (!unitVisualVisible(u)) continue;
      g.fillStyle = u.side === SIDES.PLAYER
        ? (s.selected.has(u.id) ? '#ffffff' : '#9fe8ff')
        : '#ff5a3a';
      g.fillRect(toX(u.x) - 1, toY(u.z) - 1, 2, 2);
    }
    // 选中部队行军路线：当前位置 → target → Shift+右键排队的 waypoints
    // 只画手动指令（自动索敌不画，避免刷屏），攻击类用橙色、其余用青色，最多 24 条
    let drawnPaths = 0;
    if (s.selected && s.selected.size) {
      g.setLineDash([2.5, 2.5]);
      for (const u of s.units) {
        if (u.side !== SIDES.PLAYER || !s.selected.has(u.id) || u.order !== 'manual' || drawnPaths >= 24) continue;
        const t = u.target, wps = u.waypoints || [];
        const hasT = t && Number.isFinite(t.x) && Number.isFinite(t.z);
        if (!hasT && !wps.length) continue;
        const pts = [];
        if (hasT) pts.push([toX(t.x), toY(t.z)]);
        for (const w of wps) if (w && Number.isFinite(w.x) && Number.isFinite(w.z)) pts.push([toX(w.x), toY(w.z)]);
        if (!pts.length) continue;
        const hostile = u.state === 'attack' || u.state === 'attackmove';
        const col = hostile ? '255,154,90' : '126,240,255';
        g.strokeStyle = `rgba(${col},0.55)`; g.lineWidth = 1;
        g.beginPath(); g.moveTo(toX(u.x), toY(u.z));
        for (const [px, py] of pts) g.lineTo(px, py);
        g.stroke();
        // 标记用 fill（不受虚线影响）：当前目标菱形，后续路径点小方块
        pts.forEach(([px, py], i) => {
          g.fillStyle = `rgba(${col},${i === 0 ? 0.9 : 0.75})`;
          if (i === 0) {
            g.beginPath(); g.moveTo(px, py - 2.6); g.lineTo(px + 2.6, py);
            g.lineTo(px, py + 2.6); g.lineTo(px - 2.6, py); g.closePath(); g.fill();
          } else g.fillRect(px - 1.5, py - 1.5, 3, 3);
        });
        drawnPaths++;
      }
      g.setLineDash([]);   // 复位，避免影响后续 ping 与相机视口框
    }
    // 战术标记 / 敌方预警 ping（按各自 color 着色：玩家金、敌方红/橙）
    // priority>=2 的高危 ping 多画一圈外环、更粗且衰减更慢，避免与普通战术标记混在一起看不出威胁
    for (const p of (this.world.pings || [])) {
      const k = Math.min(1, p.t / p.dur);
      const hex = '#' + (p.color || 0xffd27f).toString(16).padStart(6, '0');
      const hi = (p.priority || 0) >= 2;
      g.strokeStyle = hex;
      g.globalAlpha = hi ? 1 - k * 0.65 : 1 - k;
      g.lineWidth = hi ? 2 : 1.5;
      g.beginPath(); g.arc(toX(p.x), toY(p.z), 3 + k * 7, 0, 6.28); g.stroke();
      if (hi) {
        g.globalAlpha = (1 - k) * 0.5; g.lineWidth = 1;
        g.beginPath(); g.arc(toX(p.x), toY(p.z), 7 + k * 10, 0, 6.28); g.stroke();
      }
      g.globalAlpha = 1;
    }
    // 交战热点：按位置聚合的短寿红橙光晕 + 命中十字，让「哪里在打」一眼可见
    const nowMs = performance.now();
    this._combatMarks = this._combatMarks.filter(m => nowMs - m.t < 1400);
    for (const m of this._combatMarks) {
      const age = (nowMs - m.t) / 1400;
      const cx = toX(m.x), cy = toY(m.z);
      const r = 3 + m.power * 2.6 + age * 5;
      const col = m.mine ? '255,90,80' : '255,170,90';
      const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r + 3);
      grad.addColorStop(0, `rgba(${col},${(0.5 * (1 - age) * Math.min(1, m.power / 1.4)).toFixed(2)})`);
      grad.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = grad;
      g.beginPath(); g.arc(cx, cy, r + 3, 0, 6.28); g.fill();
      if (age < 0.4) {
        g.strokeStyle = `rgba(255,235,190,${(0.8 * (1 - age / 0.4)).toFixed(2)})`;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(cx - 2.4, cy); g.lineTo(cx + 2.4, cy);
        g.moveTo(cx, cy - 2.4); g.lineTo(cx, cy + 2.4);
        g.stroke();
      }
    }
    // 阵亡消散圈：建筑损毁圈更大，便于分辨战损量级
    this._deathMarks = this._deathMarks.filter(m => nowMs - m.t < 900);
    for (const m of this._deathMarks) {
      const k = (nowMs - m.t) / 900;
      g.strokeStyle = `rgba(220,220,200,${(0.65 * (1 - k)).toFixed(2)})`;
      g.lineWidth = m.building ? 1.6 : 1;
      g.beginPath(); g.arc(toX(m.x), toY(m.z), 2 + k * (m.building ? 9 : 5), 0, 6.28); g.stroke();
    }
    // 情报图层（可选开关）：敌方聚簇热区 + 危害/共振/事件点标
    if (this.intelLayer) this._drawIntelLayer(g, s, toX, toY, W, H);
    // 战术图层（敌军/我军/资源/侦察/指令）：按 mmLayer 叠加
    this._drawMinimapLayer(g, s, toX, toY, W, H);
    // 来袭预警：敌方单位逼近我方建筑时，小地图对应位置红点脉冲 + 顶边告警条
    this._drawIncomingWarning(g, s, toX, toY, W, H);
    // 相机视野矩形（比原来的圆更贴近实际可视范围）
    const c = this.world.cam;
    const vw = Math.min(W * 0.96, (c.dist * 0.9) / (2 * HW) * W);
    const vh = Math.min(H * 0.96, (c.dist * 0.62) / (2 * HH) * H);
    g.strokeStyle = 'rgba(255,255,255,0.78)'; g.lineWidth = 1;
    g.strokeRect(toX(c.tx) - vw / 2, toY(c.tz) - vh / 2, vw, vh);
    this.drawMapOrderMark(g, toX, toY, 5);
  }

  /* ==========================================================
   * 以下为增量功能：全部新方法 / 新字段，不改既有
   * ========================================================== */

  // ---------- 改动 1a: 选种页 4 域 × N 属性热力图 ----------
  /** 品种 mods(10 维) → 四域系数的映射表：
   *   land       = dig + trail     （挖掘 + 路径 = 陆面基础设施）
   *   sea        = forage + budget （采集 + 预算 = 水域经济）
   *   air        = alarm + mobility（警戒 + 机动 = 空域远程）
   *   underground= defend + hardiness（防御 + 耐受 = 地下工事）
   *  专长域额外 +0.12（对应 rtsMods 里的 specMul 加成）。 */
  _domainModFromSpecies(sp) {
    const m = (sp && sp.mods) || {};
    const base = {
      land:        ((m.dig || 1.0) + (m.trail || 1.0)) / 2,
      sea:         ((m.forage || 1.0) + (m.budget || 1.0)) / 2,
      air:         ((m.alarm || 1.0) + (m.mobility || 1.0)) / 2,
      underground: ((m.defend || 1.0) + (m.hardiness || 1.0)) / 2,
    };
    const spec = specialtyOf(sp.id);
    base[spec] = (base[spec] || 1.0) * 1.12;   // 专长域加成
    return base;
  }
  /** 色阶：值 0.5→红, 0.8→黄, 1.0→绿, 1.3→紫；
   *   线性插值到 #ff3a3a, #ffe24a, #7ef0a0, #c7b3ff */
  _heatColor(v) {
    const stops = [
      { v: 0.5, c: [0xff, 0x3a, 0x3a] },
      { v: 0.8, c: [0xff, 0xe2, 0x4a] },
      { v: 1.0, c: [0x7e, 0xf0, 0xa0] },
      { v: 1.3, c: [0xc7, 0xb3, 0xff] },
    ];
    if (v <= stops[0].v) return `rgb(${stops[0].c.join(',')})`;
    if (v >= stops[3].v) return `rgb(${stops[3].c.join(',')})`;
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i], b = stops[i + 1];
      if (v >= a.v && v <= b.v) {
        const k = (v - a.v) / (b.v - a.v);
        const rgb = a.c.map((c, j) => Math.round(c + (b.c[j] - c) * k));
        return `rgb(${rgb.join(',')})`;
      }
    }
    return 'rgb(200,200,200)';
  }
  /** 选种时渲染 4 域热力图：挂在 #pick-hint 旁边，选中后每次切换都重绘。
   *   DOM 只创建一次，后续更新 textContent / style。 */
  _renderHeatmap(sp) {
    const host = document.getElementById('sp-heatmap-host');
    if (!sp || !host) return;
    host.innerHTML = '';
    const mods = this._domainModFromSpecies(sp);
    // 域顺序固定为 DOMAIN_ORDER，与游戏内其他地方一致
    const domainRows = ['land', 'sea', 'air', 'underground'];
    const domainLabels = { land: '陆', sea: '海', air: '空', underground: '地' };
    // 每域下展示：综合系数 + 两个来源 mod（dig+trail 这类），共 3 格 → 4×3
    const rowSources = {
      land:        ['dig', 'trail'],
      sea:         ['forage', 'budget'],
      air:         ['alarm', 'mobility'],
      underground: ['defend', 'hardiness'],
    };
    const spTag = document.createElement('div');
    spTag.className = 'sp-heatmap';
    for (const d of domainRows) {
      const row = document.createElement('div');
      row.className = 'sp-heatmap-row';
      const lbl = document.createElement('span');
      lbl.className = 'sp-heatmap-label';
      lbl.textContent = domainLabels[d];
      row.appendChild(lbl);
      // 第 1 格：域综合系数（加粗边框）
      const c0 = document.createElement('span');
      c0.className = 'heatmap-cell';
      const v0 = Math.max(0.4, Math.min(1.4, mods[d] || 1.0));
      c0.style.background = this._heatColor(v0);
      c0.style.boxShadow = 'inset 0 0 0 1px rgba(255,255,255,0.25)';
      c0.title = `${domainLabels[d]}域 综合系数 ${v0.toFixed(2)}${specialtyOf(sp.id) === d ? ' · 专长域 +12%' : ''}`;
      row.appendChild(c0);
      // 第 2/3 格：来源 mod 原始值
      const m = sp.mods || {};
      for (const key of rowSources[d]) {
        const c = document.createElement('span');
        c.className = 'heatmap-cell';
        const v = Math.max(0.4, Math.min(1.4, m[key] != null ? m[key] : 1.0));
        c.style.background = this._heatColor(v);
        c.title = `${key} = ${v.toFixed(2)}`;
        row.appendChild(c);
      }
      spTag.appendChild(row);
    }
    host.appendChild(spTag);
  }

  // ---------- 改动 1b: 胜率 / 匹配徽章 ----------
  /** 敌方性格 → 域权重表：
   *   弱项域 = 我方专长域若命中则「推荐」；强项域 = 我方专长域若命中则「克制」。
   *   基于任务描述：rusher 怕远程(air)，turtle 怕爆破(underground)，aggressive 怕稳(sea)，defensive 怕钻(underground)。 */
  _ARCHETYPE_DOMAIN = {
    aggressive:   { weak: ['air'],         strong: ['land'] },
    expansionist: { weak: ['sea'],         strong: ['sea'] },
    defensive:    { weak: ['underground'], strong: ['land'] },
    rusher:       { weak: ['air'],         strong: ['land'] },
    turtle:       { weak: ['underground'], strong: ['sea', 'land'] },
    balanced:     { weak: [],              strong: [] },
  };
  /** 计算「己方品种 × 敌方性格」匹配徽章；返回 { cls, text, hint }。
   *   playerDomain 从 specialtyOf(spId) 读，archId 为遭遇战 / 战役章节的敌方性格 key。 */
  _calcMatchBadge(spId, archId) {
    const playerDomain = specialtyOf(spId);
    const archInfo = this._ARCHETYPE_DOMAIN[archId] || this._ARCHETYPE_DOMAIN.balanced;
    if (archInfo.weak && archInfo.weak.includes(playerDomain)) {
      return { cls: 'match-recommend', text: '推荐',
        hint: `我方专长域「${playerDomain}」克制 ${archId} 的弱项域` };
    }
    if (archInfo.strong && archInfo.strong.includes(playerDomain)) {
      return { cls: 'match-counter', text: '克制',
        hint: `我方专长域「${playerDomain}」正好撞在 ${archId} 的强项域上` };
    }
    return { cls: 'match-even', text: '五五开',
      hint: `专长域「${playerDomain}」与 ${archId} 无明显克制关系` };
  }
  /** 渲染匹配徽章：挂在 #pick-hint 旁边；archId 从 sel.archetype 读，
   *   战役模式下从 CAMPAIGN[sel.chapter].archetype 读。 */
  _renderMatchBadge(sp) {
    const host = document.getElementById('sp-match-host');
    if (!sp || !host) return;
    host.innerHTML = '';
    // 遭遇战用用户选的 arch tab，战役用当前章节 arch
    let archId;
    if (this.sel.mode === 'campaign' && CAMPAIGN[this.sel.chapter]) {
      archId = CAMPAIGN[this.sel.chapter].archetype;
    } else {
      archId = this.sel.archetype || 'balanced';
    }
    const badge = this._calcMatchBadge(sp.id, archId);
    const b = document.createElement('span');
    b.className = 'match-badge ' + badge.cls;
    b.textContent = badge.text;
    b.title = badge.hint;
    host.appendChild(b);
    // 胜率预测条：由匹配关系折算为本局预估胜率（推荐 62% / 克制 40% / 五五开 50%），仅供参考
    const rate = badge.cls === 'match-recommend' ? 62 : badge.cls === 'match-counter' ? 40 : 50;
    const bar = document.createElement('span');
    bar.className = 'match-rate match-' + (badge.cls.split('-')[1] || 'even');
    bar.title = `按「专长域 × 敌方性格」习惯对比，预估本局胜率约 ${rate}%（仅供参考）`;
    const fill = document.createElement('i'); fill.style.width = rate + '%';
    const em = document.createElement('em'); em.textContent = rate + '%';
    bar.appendChild(fill); bar.appendChild(em);
    host.appendChild(bar);
  }

  /** 把热力图 / 匹配徽章挂到选种页。只在 showStart() 第一次调用时挂载 DOM，
   *   后续 selectSpecies / arch tab 切换时只重绘内容。 */
  _ensureSpeciesOverlayHosts() {
    const hint = document.getElementById('pick-hint');
    if (!hint) return;
    // 热力图 host
    if (!document.getElementById('sp-heatmap-host')) {
      const h = document.createElement('span');
      h.id = 'sp-heatmap-host';
      hint.parentElement.appendChild(h);
    }
    // 匹配徽章 host
    if (!document.getElementById('sp-match-host')) {
      const h = document.createElement('span');
      h.id = 'sp-match-host';
      hint.parentElement.appendChild(h);
    }
  }

  // ---------- 改动 2: 资源栏 Sparkline ----------
  /** 构造函数里初始化：30 点滑窗，每 500ms 采一次样 ≈ 15s。 */
  _initResourceBuffer() {
    if (this._resBuffer) return;
    this._resBuffer = { bio: [], min: [], ph: [] };
    this._resLastTick = 0;
    // 首次采样写入初始基线，避免开局全 0 造成误导
    const c = this.sim && this.sim.res && this.sim.res.P ? this.sim.res.P : { bio: 0, min: 0, ph: 0 };
    for (const r of RES_ORDER) {
      for (let i = 0; i < 30; i++) this._resBuffer[r].push(c[r] || 0);
    }
  }
  /** 每次 refresh() 采样一次；30 点已满时 shift 最旧。 */
  _sampleResourceBuffer() {
    if (!this._resBuffer) this._initResourceBuffer();
    const now = performance.now();
    if (now - (this._resLastTick || 0) < 500) return;   // 500ms 节流
    this._resLastTick = now;
    const c = this.sim.res.P;
    for (const r of RES_ORDER) {
      this._resBuffer[r].push(c[r] || 0);
      if (this._resBuffer[r].length > 30) this._resBuffer[r].shift();
    }
  }
  /** 渲染单条 sparkline：80×20 SVG，折线按「上升绿、下降红」分段着色。
   *   挂在 res-chip 数字容器旁边；复用已有 DOM 避免每帧重创建。 */
  _renderSparkline(resKey) {
    const slotId = 'spark-' + resKey;
    let svg = document.getElementById(slotId);
    if (!svg) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = slotId;
      svg.setAttribute('class', 'sparkline');
      svg.setAttribute('viewBox', '0 0 80 20');
      svg.setAttribute('width', '80');
      svg.setAttribute('height', '20');
      svg.setAttribute('preserveAspectRatio', 'none');
      const host = document.getElementById('res-' + resKey);
      if (host && host.parentElement) host.parentElement.appendChild(svg);
    }
    const data = this._resBuffer && this._resBuffer[resKey] || [];
    if (data.length < 2) { svg.innerHTML = ''; return; }
    // 做归一化，避免不同资源量级差过大
    let mn = Infinity, mx = -Infinity;
    for (const v of data) { if (v < mn) mn = v; if (v > mx) mx = v; }
    if (mn === mx) mn = mx - 1;   // 避免除零
    const W = 80, H = 20, N = data.length;
    const pt = (v, i) => {
      const x = (i / (N - 1)) * W;
      const y = H - ((v - mn) / (mx - mn)) * H;
      return [x, y];
    };
    // 按相邻两点涨跌着色：升段绿 / 降段红
    const segs = [];
    for (let i = 0; i < N - 1; i++) {
      const [x1, y1] = pt(data[i], i);
      const [x2, y2] = pt(data[i + 1], i + 1);
      const up = data[i + 1] >= data[i];
      const col = up ? '#7ef0a0' : '#ff6a6a';
      segs.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${col}" stroke-width="1.2" />`);
    }
    // 背景淡灰底线 + 路径
    svg.innerHTML = `<rect width="80" height="20" fill="rgba(0,0,0,0.05)"/>` + segs.join('')
      + `<circle cx="${pt(data[N - 1], N - 1)[0].toFixed(1)}" cy="${pt(data[N - 1], N - 1)[1].toFixed(1)}" r="1.8" fill="#ffffff"/>`;
  }
  /** 刷新三种资源 sparkline；在 refresh() 末尾调一次。 */
  _refreshAllSparklines() {
    if (!this._resBuffer) this._initResourceBuffer();
    this._sampleResourceBuffer();
    for (const r of RES_ORDER) this._renderSparkline(r);
  }

  // ---------- 改动 3: 建造按钮造价 Tooltip ----------
  /** 叠加到 _buildButtons 里 attachTip 的悬浮层：除了原有造价，
   *   再追加「总成本数字汇总 + 回本期估算 ≈ cost_bio / 4 秒」。
   *   任务约定 worker 采集速率 ≈ 4/s/bio（经验常量，直接硬编码，不改既有数据）。 */
  _buildCostTip(type) {
    const b = BUILDINGS[type];
    if (!b) return '';
    const cost = b.cost || {};
    const parts = [];
    for (const r of RES_ORDER) {
      if (cost[r]) parts.push(`${RESOURCES[r].name} ${cost[r]}`);
    }
    const bioCost = cost.bio || 0;
    const PAYRATE = 4;   // 每 worker 生物质采集速率（经验值）
    const paybackSec = Math.round(bioCost / PAYRATE);
    return `<br><span class="tip-cost">造价：${parts.join(' · ') || '无'}</span>`
      + `<br><span class="tip-cost" style="color:#cfe2b0">回本期 ≈ ${paybackSec}s</span>`;
  }

  // ---------- 改动 4: 小地图 5 层图层切换 ----------
  // 注：图层切换的 DOM 按钮与绘制逻辑已统一到 index.html 的 #mm-layer 单按钮 +
  //     cycleMinimapLayer()/_setMinimapLayer()/_drawMinimapLayer()，此处不再保留重复实现。
}
