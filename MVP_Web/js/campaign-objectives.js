// Pure campaign contract. No simulation ticks, rewards, effects or random draws.
const OPTIONAL = [
  ['harvest','harvestDelivered',1,'完成首次资源交付'],
  ['harvest','harvestDelivered',100,'累计交付采集资源达到100'],
  ['tower','enemyTowerDestroyed',1,'摧毁敌方防御塔1座'],
  ['era','playerEra',3,'玩家发展至交融纪'],
  ['echo','echoObservedHQAlive',1,'回响发生时我方蚁后巢仍在'],
  ['resonance','resonanceHits',1,'触发高台共振攻击加成'],
];
const ECHO = [[70,'boon'],[80,'boon'],[90,'surge'],[85,'storm'],[95,'storm'],[75,'boon']];
function objective(chapterId, role, name, metric, target, label) {
  const id = `${chapterId}.${role}.${name}`;
  return { id, role, label, metric, target, side:'P', scope:'thisBattle', start:'battleStart', deadline:'battleEnd',
    successTextKey:`${id}.success`, incompleteTextKey:`${id}.incomplete`, failureTextKey:`${id}.failure` };
}
export function campaignRules(chapter) {
  if (!Number.isInteger(chapter) || chapter < 0 || chapter >= OPTIONAL.length) throw new RangeError('Invalid campaign chapter');
  const chapterId = `ch${chapter+1}`, [name,metric,target,label] = OPTIONAL[chapter], [at,effect] = ECHO[chapter];
  return { schemaVersion:1, rulesVersion:1, chapterId, chapterIndex:chapter,
    main:objective(chapterId,'main','destroy','enemyHQDestroyed',1,'摧毁敌方蚁后巢'),
    optional:[objective(chapterId,'optional',name,metric,target,label)], allowEarlyVictory:true, endPriority:'enemyHQFirst',
    echo:{id:`${chapterId}.echo`,at,effect}, rewardPolicy:'existingChapterUnlockOnly' };
}
export function createCampaignRuntime(chapter, source = 'fresh') {
  const definitions = campaignRules(chapter), legacy = source === 'legacy';
  return { schemaVersion:1, rulesVersion:1, chapterId:definitions.chapterId, definitions, source, seq:0,
    objectives:Object.fromEntries([definitions.main,...definitions.optional].map(d=>[d.id,
      {value:0,status:legacy?'unknown':'active',reachedAt:null,reasonCode:legacy?'LEGACY_UNTRACKED':null}])),
    echo:{status:legacy?'unknown':'pending',appliedAt:null,effectSummary:null}, terminal:null,
    evidence:{towerIds:[],hqFatalSource:null} };
}
// Validate a stored snapshot, never substitute today's definitions for its values.
export function validateCampaignRuntime(runtime, mode, chapter) {
  const fail = (code='INVALID_DATA') => { throw Object.assign(new Error(code),{code}); };
  const object = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
  const keys = (v, names) => { if (!object(v) || Object.keys(v).sort().join('|') !== [...names].sort().join('|')) fail(); };
  const finite = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const time = v => v === null || finite(v);
  const nullableObject = v => v === null || object(v);
  if (mode === 'skirmish') { if (runtime !== null) fail(); return; }
  if (!object(runtime)) fail();
  const d=runtime.definitions;
  if (!object(d)) fail();
  if (runtime.schemaVersion !== 1 || runtime.rulesVersion !== 1 || d.schemaVersion !== 1 || d.rulesVersion !== 1) fail('UNSUPPORTED_VERSION');
  keys(runtime,['schemaVersion','rulesVersion','chapterId','definitions','source','seq','objectives','echo','terminal','evidence']);
  keys(d,['schemaVersion','rulesVersion','chapterId','chapterIndex','main','optional','allowEarlyVictory','endPriority','echo','rewardPolicy']);
  if (!Number.isInteger(chapter) || chapter<0 || chapter>5) fail();
  const expected=campaignRules(chapter);
  if (runtime.chapterId !== expected.chapterId || d.chapterId !== runtime.chapterId || d.chapterIndex !== chapter || d.allowEarlyVictory !== true || d.endPriority !== 'enemyHQFirst' || d.rewardPolicy !== 'existingChapterUnlockOnly') fail();
  if (!['fresh','legacy'].includes(runtime.source) || !Number.isSafeInteger(runtime.seq) || runtime.seq<0 || !Array.isArray(d.optional) || d.optional.length !== 1) fail();
  const defs=[d.main,...d.optional], originals=[expected.main,...expected.optional];
  for (let i=0;i<defs.length;i++) {
    const def=defs[i], ref=originals[i];keys(def,Object.keys(ref));
    for (const k of ['id','role','metric','side','scope','start','deadline']) if (def[k] !== ref[k]) fail();
    for (const k of ['label','successTextKey','incompleteTextKey','failureTextKey']) if (typeof def[k] !== 'string' || !def[k].trim()) fail();
    if (!Number.isSafeInteger(def.target) || def.target<=0 || (def.metric==='playerEra' && def.target>5)) fail();
  }
  keys(d.echo,['id','at','effect']);
  if (d.echo.id !== expected.echo.id || !finite(d.echo.at) || d.echo.effect !== expected.echo.effect) fail();
  keys(runtime.objectives,defs.map(x=>x.id));
  for (const def of defs) {
    const p=runtime.objectives[def.id];keys(p,['value','status','reachedAt','reasonCode']);
    if (!finite(p.value) || !['active','succeeded','failed','incomplete','unknown'].includes(p.status) || !time(p.reachedAt) || !(p.reasonCode===null || typeof p.reasonCode==='string')) fail();
    if (def.metric!=='harvestDelivered' && !Number.isSafeInteger(p.value)) fail();
    if (p.status==='succeeded' && (p.value<def.target || p.reachedAt===null)) fail();
    if (p.status==='unknown' && p.reasonCode!=='LEGACY_UNTRACKED') fail();
    if (runtime.source==='legacy' && def.role==='optional' && (p.status!=='unknown' || p.value!==0 || p.reachedAt!==null)) fail();
  }
  keys(runtime.echo,['status','appliedAt','effectSummary']);
  const echo=runtime.echo;
  if (!['pending','applied','notReached','unknown'].includes(echo.status) || !time(echo.appliedAt) || !nullableObject(echo.effectSummary)) fail();
  if (echo.status==='applied' && (echo.appliedAt===null || echo.effectSummary===null)) fail();
  if (echo.status!=='applied' && (echo.appliedAt!==null || echo.effectSummary!==null)) fail();
  if (runtime.terminal!==null) {
    keys(runtime.terminal,['result','reasonCode','at']);
    if (!['win','lose'].includes(runtime.terminal.result) || typeof runtime.terminal.reasonCode!=='string' || !finite(runtime.terminal.at)) fail();
  }
  keys(runtime.evidence,['towerIds','hqFatalSource']);
  const ids=runtime.evidence.towerIds;
  if (!Array.isArray(ids) || ids.some(id=>!Number.isSafeInteger(id)||id<=0) || new Set(ids).size!==ids.length || !nullableObject(runtime.evidence.hqFatalSource)) fail();
}

// Consume absolute counters and committed facts. Repeating a snapshot produces no
// events; only this reducer advances seq. No effects, rewards or random draws.
export function reduceCampaign(runtime, fact) {
  if (!runtime || runtime.terminal) return [];
  const events = [], { battleId, at } = fact;
  const emit = (type, payload = {}) => events.push({type,battleId,seq:++runtime.seq,at,
    chapterId:runtime.chapterId,rulesVersion:runtime.rulesVersion,...payload});
  const defs = [runtime.definitions.main,...runtime.definitions.optional];
  const progress = (metric, value) => {
    if (!Number.isFinite(value) || value < 0) return;
    for (const d of defs) {
      const p = runtime.objectives[d.id];
      if (d.metric !== metric) continue;
      if (d.role === 'main' && p.status === 'unknown' && value >= d.target) {
        p.status = 'active'; p.reasonCode = null;
      }
      if (!['active','succeeded'].includes(p.status)) continue;
      if (value > p.value) {
        p.value = value;
        emit('objectiveProgress',{objectiveId:d.id,value,target:d.target});
      }
      if (p.status === 'active' && p.value >= d.target) {
        p.status = 'succeeded'; p.reachedAt = at;
        emit('objectiveSucceeded',{objectiveId:d.id,value:p.value,target:d.target,reachedAt:at});
      }
    }
  };
  if (fact.tower && runtime.source === 'fresh') {
    const t = fact.tower;
    if (t.side === 'E' && t.completed && t.source?.sourceSide === 'P' && t.source.sourceKind !== 'terrain'
        && !runtime.evidence.towerIds.includes(t.id)) {
      runtime.evidence.towerIds.push(t.id);
      emit('enemyTowerDestroyed',{objectiveId:defs.find(d=>d.metric==='enemyTowerDestroyed')?.id,
        entityId:t.id,source:t.source});
      progress('enemyTowerDestroyed',runtime.evidence.towerIds.length);
    }
  }
  if (fact.hqFatalSource) runtime.evidence.hqFatalSource = {...fact.hqFatalSource};
  if (fact.echo && runtime.echo.status !== 'applied' && runtime.echo.status !== 'notReached') {
    runtime.echo = {status:'applied',appliedAt:at,effectSummary:structuredClone(fact.echo.effectSummary)};
    emit('campaignEventApplied',{eventId:runtime.definitions.echo.id,effectSummary:structuredClone(runtime.echo.effectSummary)});
    if (fact.echo.hqAlive) progress('echoObservedHQAlive',1);
  }
  if (runtime.source === 'fresh') {
    if (fact.delivery?.amount > 0) emit('harvestDelivered',{entityId:fact.delivery.entityId,
      amount:fact.delivery.amount,res:fact.delivery.res,objectiveId:defs.find(d=>d.metric==='harvestDelivered')?.id});
    if (fact.era !== undefined) emit('playerEraCompleted',{era:fact.era,objectiveId:defs.find(d=>d.metric==='playerEra')?.id});
  }
  for (const [metric,value] of Object.entries(fact.metrics || {})) {
    if (runtime.source === 'fresh' || metric === 'enemyHQDestroyed') progress(metric,value);
  }
  if (fact.terminal) {
    const {result,reasonCode,settlementId} = fact.terminal;
    for (const d of defs) {
      const p = runtime.objectives[d.id];
      if (p.status === 'succeeded') continue;
      if (p.status === 'unknown' && !(d.role === 'main' && result === 'lose')) {
        emit('objectiveClosed',{objectiveId:d.id,status:'unknown',reasonCode:'LEGACY_UNTRACKED',value:p.value});
        continue;
      }
      p.status = result === 'lose' ? 'failed' : 'incomplete';
      p.reasonCode = result === 'lose' ? (d.role === 'main' ? 'HQ_DESTROYED' : 'BATTLE_LOST_BEFORE_TARGET')
        : runtime.echo.status === 'pending' ? 'EARLY_VICTORY' : 'TARGET_NOT_MET';
      emit(p.status === 'failed' ? 'objectiveFailed' : 'objectiveClosed',
        {objectiveId:d.id,status:p.status,reasonCode:p.reasonCode,value:p.value,target:d.target});
    }
    if (runtime.echo.status === 'pending') runtime.echo.status = 'notReached';
    runtime.terminal = {result,reasonCode,at};
    emit('campaignSettled',{settlementId,terminal:{...runtime.terminal},
      objectives:structuredClone(runtime.objectives),echo:structuredClone(runtime.echo)});
  }
  return events;
}
