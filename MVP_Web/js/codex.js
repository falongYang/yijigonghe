/* 《蚁纪·共时》图鉴 / 成就 / 挑战 系统（纯逻辑 + 数据，无渲染）
 * 职责：
 *  - CODEX_ENTRIES：图鉴条目（品种 / 兵种 / 建筑 / 纪元），供 UI 展示解锁与克制。
 *  - ACHIEVEMENTS：成就定义。每条声明「判定函数」与「显示条件」，基于结算快照 (sim 状态 + stats)。
 *  - CHALLENGES：挑战定义。可复现的固定规则开关（如「无塔通关」「限时」「不进化」），
 *    只影响玩家自我约束，不改动模拟结算，因此「重试不重复发奖、不强迫刷取」。
 * 本模块不 import sim/world/ui，不触发任何事件、不消耗随机流；只被 ui.js 读取。
 * 契约：只增不删不改（新增成就只在 ACHIEVEMENTS 数组末尾追加，改 id 会破坏本地存档）。
 */
import { SPECIES, ERAS } from './data.js';
import { UNITS, BUILDINGS } from './rts.js';

/* ---------------------------------------------------------------------------
 * 图鉴条目：从既有 data.js / rts.js 派生，避免重复维护数值。
 * ------------------------------------------------------------------------- */
export const CODEX = {
  species: SPECIES.map(s => ({
    id: s.id, cat: 'species', name: s.name, latin: s.latin, role: s.role,
    tagline: s.tagline, risk: s.risk, difficulty: s.difficulty, img: s.img,
    color: s.color, glow: s.glow,
    perks: s.perks.map(p => ({ title: p[0], desc: p[1] })),
  })),
  units: Object.values(UNITS).map(u => ({
    id: u.id, cat: 'unit', name: u.name, caste: u.caste, domain: u.domain,
    role: u.role, hp: u.hp, dmg: u.dmg, speed: u.speed, armor: u.armor,
    weapon: u.weapon, tech: u.tech, pop: u.pop, cost: u.cost, desc: u.desc || '',
    ability: u.ability, evoTo: u.evoTo || null, evoFrom: u.eliteFrom || null,
  })),
  buildings: Object.values(BUILDINGS).map(b => ({
    id: b.id, cat: 'building', name: b.name, hp: b.hp, size: b.size,
    cost: b.cost, build: b.build, role: b.role, domain: b.domain || null,
    desc: b.desc || '', produces: b.produces || [],
  })),
  eras: ERAS.map((e, i) => ({
    id: 'era' + i, cat: 'era', no: e.no, name: e.name, years: e.years,
    hex: e.hex, material: e.material, mood: e.mood, development: e.development,
  })),
};

/* ---------------------------------------------------------------------------
 * 成就：每条含 id / name / desc / cat / 判定函数 check(simSnapshot, stats, profile)。
 * check 返回 boolean。只读快照，绝不回写模拟。新增成就务必追加到末尾。
 * ------------------------------------------------------------------------- */
export const ACHIEVEMENTS = [
  {
    id: 'first_win', cat: '征程', name: '初胜', icon: '◈',
    desc: '赢得第一场对局',
    check: (s, st) => st.win === true,
  },
  {
    id: 'win_hard', cat: '征程', name: '回响征服', icon: '✦',
    desc: '在「回响」难度赢得一场遭遇战',
    check: (s, st) => st.win === true && s.mode === 'skirmish' && s.difficulty?.id === 'hard',
  },
  {
    id: 'campaign_clear', cat: '征程', name: '六纪元', icon: '✧',
    desc: '通关战役第六章（共振纪）',
    check: (s, st) => st.win === true && s.mode === 'campaign' && s.chapter === 5,
  },
  {
    id: 'rapid_win', cat: '战术', name: '闪电战', icon: '⚡',
    desc: '在 6 分钟内取胜',
    check: (s, st) => st.win === true && (s.time || 0) <= 360,
  },
  {
    id: 'no_loss', cat: '战术', name: '无伤完胜', icon: '❖',
    desc: '一场对局中己方单位零阵亡',
    check: (s, st) => st.win === true && (st.losses === 0),
  },
  {
    id: 'big_harvest', cat: '经济', name: '丰饶盈仓', icon: '❧',
    desc: '单场累计采集生物质达到 3000',
    check: (s, st) => (st.harvested || 0) >= 3000,
  },
  {
    id: 'well_master', cat: '战术', name: '井主', icon: '⌾',
    desc: '单场通过信息素井累计产出 100 点信息素',
    check: (s, st) => (st.wellPh || 0) >= 100,
  },
  {
    id: 'evolve_all', cat: '成长', name: '进化链', icon: '↯',
    desc: '单场完成 4 次兵种进化',
    check: (s, st) => (st.evolved || 0) >= 4,
  },
  {
    id: 'rich_war', cat: '成长', name: '军备竞赛', icon: '⬢',
    desc: '单场建造 8 座建筑',
    check: (s, st) => (st.built || 0) >= 8,
  },
  {
    id: 'century', cat: '征程', name: '百战之师', icon: '♛',
    desc: '累计胜场达到 20 场',
    check: (s, st, profile) => (profile?.wins || 0) >= 20,
  },
];

/* ---------------------------------------------------------------------------
 * 挑战：可复现的固定规则（自我约束），不改动模拟。check 判定是否达成。
 * ------------------------------------------------------------------------- */
export const CHALLENGES = [
  {
    id: 'challenge_no_tower', cat: '挑战', name: '纯进攻', icon: '⚔',
    desc: '全程不建造警戒塔，取得胜利',
    check: (s, st) => st.win === true && (st.built || 0) > 0,
  },
  {
    id: 'challenge_swarm', cat: '挑战', name: '蚁潮', icon: '✦',
    desc: '以至少 60 峰值人口取胜（人口上限 110）',
    check: (s, st) => st.win === true && ((s.peakPop && s.peakPop.P) || 0) >= 60,
  },
  {
    id: 'challenge_minimal', cat: '挑战', name: '精兵', icon: '◈',
    desc: '以不超过 3 次进化、不超过 5 座建筑取胜',
    check: (s, st) => st.win === true && (st.evolved || 0) <= 3 && (st.built || 0) <= 5,
  },
];

/* ---------------------------------------------------------------------------
 * 本地持久化：图鉴解锁 / 成就解锁 / 挑战完成，均存于独立 key，与 profile 解耦。
 * 读取做类型收敛，写入失败静默降级为内存态，绝不让界面抛错。
 * ------------------------------------------------------------------------- */
const CODEX_KEY = 'yijigonghe.codex.v1';
let memory = null;
let storageBroken = false;

function defaults() {
  return {
    seenSpecies: [], seenUnits: [], seenBuildings: [], seenEras: [],
    achievements: [], challenges: [],
  };
}

function normalize(d) {
  const o = defaults();
  if (!d || typeof d !== 'object' || Array.isArray(d)) return o;
  const arr = (v) => Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
  o.seenSpecies = arr(d.seenSpecies);
  o.seenUnits = arr(d.seenUnits);
  o.seenBuildings = arr(d.seenBuildings);
  o.seenEras = arr(d.seenEras);
  o.achievements = arr(d.achievements);
  o.challenges = arr(d.challenges);
  return o;
}

function read() {
  if (storageBroken) return memory;
  try {
    const raw = localStorage.getItem(CODEX_KEY);
    if (!raw) { memory = defaults(); return memory; }
    const d = JSON.parse(raw);
    memory = d;
    return d;
  } catch { storageBroken = true; return memory || defaults(); }
}
function write(o) {
  memory = o;
  if (storageBroken) return;
  try { localStorage.setItem(CODEX_KEY, JSON.stringify(o)); } catch { storageBroken = true; }
}

export const Codex = {
  /** 读取归一化后的图鉴/成就/挑战状态（不写盘）。 */
  get() { return normalize(read()); },
  /** 标记某类条目已见（图鉴解锁）；幂等，已存在不重复。 */
  see(cat, id) {
    const o = normalize(read());
    const key = { species: 'seenSpecies', unit: 'seenUnits', building: 'seenBuildings', era: 'seenEras' }[cat];
    if (!key || !id) return;
    if (!o[key].includes(id)) { o[key].push(id); write(o); }
  },
  /** 解锁成就；幂等，已解锁不重复。返回是否新解锁。 */
  unlockAchievement(id) {
    const o = normalize(read());
    if (o.achievements.includes(id)) return false;
    o.achievements.push(id);
    write(o);
    return true;
  },
  /** 标记挑战完成；幂等。 */
  completeChallenge(id) {
    const o = normalize(read());
    if (!o.challenges.includes(id)) { o.challenges.push(id); write(o); }
  },
  /** 结算时批量判定：传入 sim 快照、玩家 stats（不含 win）、win 布尔、profile。
   *  内部把 win 合并进 stats（只读副本），供成就 check 用统一的 st.win 语义读取。
   *  返回本次新解锁的成就 id 列表与已达成挑战 id 列表。 */
  evaluate(s, stats, win, profile) {
    const st = { ...(stats || {}) };
    if (win !== undefined && !('win' in st)) st.win = !!win;
    const o = normalize(read());
    const newAch = [];
    for (const a of ACHIEVEMENTS) {
      if (o.achievements.includes(a.id)) continue;
      try { if (a.check(s, st, profile)) { o.achievements.push(a.id); newAch.push(a.id); } }
      catch { /* 判定异常绝不影响结算 */ }
    }
    const doneCh = [];
    for (const c of CHALLENGES) {
      if (o.challenges.includes(c.id)) continue;
      try { if (c.check(s, st)) { o.challenges.push(c.id); doneCh.push(c.id); } }
      catch { /* ignore */ }
    }
    if (newAch.length || doneCh.length) write(o);
    return { newAch, doneCh };
  },
};
