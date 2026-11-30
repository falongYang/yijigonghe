import { createCampaignRuntime, validateCampaignRuntime } from './campaign-objectives.js';
import { UNITS, BUILDINGS, CAMPAIGN, MAX_ERA } from './rts.js';
import { SPECIES_BY_ID } from './data.js';
import { Simulation } from './sim.js';
import { ScoutingMemory } from './scouting.js';
import { Navigation } from './navigation.js';
export const BATTLE_SAVE_KEY = 'yijigonghe.battle.v1';
export class BattleSaveError extends Error {
  constructor(code) { super(code); this.code = code; }
}
// Tagged values preserve collections, undefined and the intentional AI Infinity timer.
function pack(v) {
  const seen = new Map();
  const encode = v => {
    if (v && typeof v === 'object') {
      if (seen.has(v)) return ['ref', seen.get(v)];
      const id = seen.size; seen.set(v,id);
      return ['shared',id,body(v)];
    }
    return body(v);
  };
  const body = v => {
  if (v === undefined) return ['undefined'];
  if (typeof v === 'number') {
    if (Number.isNaN(v) || v === -Infinity) throw new BattleSaveError('INVALID_DATA');
    return v === Infinity ? ['infinity'] : v;
  }
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (v instanceof Set) return ['set', [...v].map(encode)];
  if (v instanceof Map) return ['map', [...v].map(([k,x]) => [encode(k),encode(x)])];
  if (v instanceof Uint8Array) return ['bytes', [...v]];
  if (Array.isArray(v)) return ['array', v.map(encode)];
  if (typeof v !== 'object') throw new BattleSaveError('INVALID_DATA');
  return ['object', Object.entries(v).map(([k,x]) => [k,encode(x)])];
  };
  return encode(v);
}
function unpack(v, depth = 0, refs = new Map()) {
  if (depth > 100) throw Error();
  if (!Array.isArray(v)) { if (v !== null && !['number','string','boolean'].includes(typeof v)) throw Error(); return v; }
  const [tag, data] = v;
  const read = x => unpack(x, depth + 1, refs);
  if (tag === 'ref') {
    if (v.length !== 2 || !refs.has(data)) throw Error();
    return refs.get(data);
  }
  if (tag === 'shared') {
    if (v.length !== 3 || !Number.isSafeInteger(data) || data < 0 || refs.has(data)) throw Error();
    const result = read(v[2]);
    if (!result || typeof result !== 'object') throw Error();
    refs.set(data,result); return result;
  }
  if (tag === 'undefined' && v.length === 1) return undefined;
  if (tag === 'infinity' && v.length === 1) return Infinity;
  if (!Array.isArray(data)) throw Error();
  if (tag === 'array') return data.map(read);
  if (tag === 'set') return new Set(data.map(read));
  if (tag === 'map') return new Map(data.map(([k,x]) => [read(k),read(x)]));
  if (tag === 'bytes') { if (data.some(x => x !== 0 && x !== 1)) throw Error(); return Uint8Array.from(data); }
  if (tag !== 'object') throw Error();
  const obj = {};
  for (const [k,x] of data) {
    if (typeof k !== 'string' || ['__proto__','constructor','prototype'].includes(k) || Object.hasOwn(obj,k)) throw Error();
    obj[k] = read(x);
  }
  return obj;
}
function validateState(s) {
  const fail = () => { throw new BattleSaveError('INVALID_DATA'); };
  const finite = x => typeof x === 'number' && Number.isFinite(x);
  const active = new Set();
  const walk = (v, path = '', depth = 0) => {
    if (depth > 80 || (v && typeof v === 'object' && active.has(v))) fail();
    if (typeof v === 'number' && !Number.isFinite(v) && !(v === Infinity && ['._ai.attackTimer','._ai.soldierReq'].includes(path))) fail();
    if (v && typeof v === 'object') {
      active.add(v);
      if (v instanceof Map) for (const [k,x] of v) { walk(k,path,depth+1); walk(x,path,depth+1); }
      else if (v instanceof Set) for (const x of v) walk(x,path,depth+1);
      else for (const [k,x] of Object.entries(v)) walk(x,`${path}.${k}`,depth+1);
      active.delete(v);
    }
  };
  walk(s);
  validateCampaignRuntime(s.campaignRuntime,s.mode,s.chapter);
  if (!['skirmish','campaign'].includes(s.mode) || ![null,'win','lose'].includes(s.ended)) fail();
  if (s.mode === 'campaign' && (!Number.isInteger(s.chapter) || !CAMPAIGN[s.chapter])) fail();
  for (const side of ['P','E']) {
    if (!SPECIES_BY_ID[s.sp?.[side]?.id] || !Number.isInteger(s.era?.[side]) || s.era[side] < 0 || s.era[side] > MAX_ERA) fail();
  }
  if (!Number.isInteger(s._rng) || s._rng <= 0 || s._rng > 4294967295) fail();
  if (!s.objective || !['destroy','survive','harvest','dominate'].includes(s.objective.type)) fail();
  for (const k of ['surviveT','harvestGoal','dominateHold']) if (!finite(s.objective[k]) || s.objective[k] <= 0) fail();
  if (!finite(s.objective.holdT) || s.objective.holdT < 0) fail();
  for (const u of s.units) {
    if (!UNITS[u.type] || !['P','E'].includes(u.side) || !['auto','manual'].includes(u.order) || !['idle','move','attack','attackmove','harvest','return','hold','patrol','repair','build'].includes(u.state)) fail();
    for (const k of ['hp','maxHp','speed','atkTimer','carrying','xp','level']) if (!finite(u[k])) fail();
    if (u.maxHp <= 0 || u.speed < 0 || !Array.isArray(u.waypoints)) fail();
    for (const point of [...u.waypoints,...(u.patrol || []),...(u.target ? [u.target] : [])]) if (!finite(point.x) || !finite(point.z)) fail();
  }
  for (const b of s.buildings) {
    if (!BUILDINGS[b.type] || !['P','E'].includes(b.side) || !finite(b.hp) || !finite(b.maxHp) || b.maxHp <= 0 || !Array.isArray(b.queue)) fail();
    for (const q of b.queue) if (!UNITS[q.type] || !finite(q.t) || q.t < 0) fail();
    if (b.research && (!finite(b.research.t) || b.research.t < 0 || !Number.isInteger(b.research.era) || b.research.era !== s.era[b.side] + 1 || b.research.era > MAX_ERA)) fail();
  }
  if (!s.scouting || s.scouting.cols !== 47 || s.scouting.rows !== 34 || !(s.scouting.buildings instanceof Map)) fail();
  for (const k of ['visible','explored']) if (!(s.scouting[k] instanceof Uint8Array) || s.scouting[k].length !== 47*34) fail();
  if (!Array.isArray(s.projectiles) || !Array.isArray(s.tracers)) fail();
  for (const shot of s.projectiles) {
    if (!Number.isSafeInteger(shot.attackerId) || !Number.isSafeInteger(shot.targetId) || !shot.source || shot.source.id !== shot.attackerId || !['P','E'].includes(shot.source.side)) fail();
    for (const key of ['damage','buffDamage','remaining','fromX','fromZ']) if (!finite(shot[key])) fail();
    if (shot.damage < 0 || shot.buffDamage < 0 || shot.remaining <= 0 || !shot.tracer || !finite(shot.tracer.life)) fail();
    for (const p of [shot.tracer.from,shot.tracer.to]) if (!p || !finite(p.x) || !finite(p.z)) fail();
  }
  if (!(s.navigation?.edges instanceof Map)) fail();
  const baseline = new Simulation();
  baseline.reset(s.sp.P.id, {mode:s.mode,chapter:s.chapter,objective:s.objective.type});
  // Require the runtime's initialized structure, including nested AI/stat counters.
  const shape = (value, example) => {
    if (example == null) return;
    if (typeof example !== 'object') { if (typeof value !== typeof example) fail(); return; }
    if (Array.isArray(example)) { if (!Array.isArray(value)) fail(); return; }
    if (example instanceof Map) { if (!(value instanceof Map)) fail(); return; }
    if (example instanceof Set) { if (!(value instanceof Set)) fail(); return; }
    if (example instanceof Uint8Array) { if (!(value instanceof Uint8Array)) fail(); return; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail();
    for (const key of Object.keys(example)) {
      if (key === 'listeners' || key === 'campaignRuntime' || key === 'battleId' || key === 'settlementId' || key === 'trails') continue;
      if (!Object.hasOwn(value,key)) fail();
      shape(value[key],example[key]);
    }
  };
  shape(s,baseline);
  for (const u of s.units) shape(u,baseline._makeUnit(u.side,u.type,0,0));
  for (const b of s.buildings) shape(b,baseline._makeBuilding(b.side,b.type,0,0,true));

}
export function serializeBattle(sim) {
  if (!(sim instanceof Simulation) || !sim.sp) throw new BattleSaveError('INVALID_DATA');
  const state = {...sim}; delete state.listeners;
  delete state.trails;   // 信息素路线为纯视觉瞬态，不入档；恢复时由 restoreBattle 补空
  validateState(state);
  return JSON.stringify({format:'yijigonghe.battle', version:2, state:pack(state)});
}
export function restoreBattle(text) {
  try {
    if (typeof text !== 'string' || text.length > 20000000) throw Error();
    const doc = JSON.parse(text);
    if (doc.format !== 'yijigonghe.battle') throw Error();
    if (![1,2].includes(doc.version)) throw new BattleSaveError('UNSUPPORTED_VERSION');
    const state = unpack(doc.state), sim = new Simulation();
    // Migrate before constructor completeness and baseline shape validation.
    if (doc.version === 1) {
      if (Object.hasOwn(state,'campaignRuntime')) throw Error();
      state.campaignRuntime = state.mode === 'campaign' ? createCampaignRuntime(state.chapter,'legacy') : null;
    }
    // 纯视觉瞬态字段（信息素路线）不入档；旧存档缺省补空，保证与 baseline 结构对齐。
    if (!Object.hasOwn(state, 'trails')) state.trails = [];
    for (const k of Object.keys(sim)) if (k !== 'listeners' && !Object.hasOwn(state,k)) throw Error();
    for (const k of Object.keys(state)) if (typeof Simulation.prototype[k] === 'function' || k === 'listeners') throw Error();
    if (!state.sp?.P || !state.sp?.E || !Number.isFinite(state.time) || state.time < 0 || !(state.selected instanceof Set)) throw Error();
    for (const side of ['P','E']) for (const key of ['bio','min','ph']) if (!Number.isFinite(state.res?.[side]?.[key]) || state.res[side][key] < 0) throw Error();
    const ids = new Set();
    for (const group of ['units','buildings','nodes']) {
      if (!Array.isArray(state[group])) throw Error();
      for (const entity of state[group]) {
        if (!Number.isSafeInteger(entity.id) || ids.has(entity.id) || !Number.isFinite(entity.x) || !Number.isFinite(entity.z)) throw Error();
        ids.add(entity.id);
      }
    }
    if (!Number.isSafeInteger(state.nextId) || [...ids].some(id => id >= state.nextId)) throw Error();
    validateState(state);
    Object.assign(sim,state);
    Object.setPrototypeOf(sim.scouting, ScoutingMemory.prototype);
    Object.setPrototypeOf(sim.navigation, Navigation.prototype);
    return sim;
  } catch (e) { throw e instanceof BattleSaveError ? e : new BattleSaveError(e.code === 'UNSUPPORTED_VERSION' ? e.code : 'INVALID_DATA'); }
}
export function saveBattle(sim, storage) {
  const text = serializeBattle(sim); restoreBattle(text);
  try { (storage ?? globalThis.localStorage).setItem(BATTLE_SAVE_KEY,text); } catch { throw new BattleSaveError('STORAGE_DENIED'); }
}
export function loadBattle(storage) {
  let text;
  try { text = (storage ?? globalThis.localStorage).getItem(BATTLE_SAVE_KEY); } catch { throw new BattleSaveError('STORAGE_DENIED'); }
  if (text === null) throw new BattleSaveError('NOT_FOUND');
  return restoreBattle(text);
}
