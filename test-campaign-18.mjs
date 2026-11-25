import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Simulation } from './MVP_Web/js/sim.js';
import { serializeBattle, restoreBattle, loadBattle } from './MVP_Web/js/battle-save.js';
// v1 fixtures captured before implementation; continued fixtures generated with
// sim.js/battle-save.js from red-test commit 8327dd2, never with the new runtime.
const snapshot=v=>JSON.stringify(v,(_,x)=>x instanceof Map?{map:[...x]}:x instanceof Set?{set:[...x]}:x);
const make=(chapter=0,objective)=>{const s=new Simulation();s.reset('SP01',{mode:'campaign',chapter,objective});return s;};
const field=(node,key)=>node[2][1].find(([k])=>k===key);
const mutate=(text,path,value)=>{const doc=JSON.parse(text);let n=doc.state;for(const k of path.slice(0,-1))n=field(n,k)[1];field(n,path.at(-1))[1]=value;return JSON.stringify(doc);};
test('six unique chapter contracts and fresh runtime',async()=>{
 const { campaignRules }=await import('./MVP_Web/js/campaign-objectives.js');
 const ids=new Set();
 for(let ch=0;ch<6;ch++){
  const rules=campaignRules(ch),s=make(ch),r=s.campaignRuntime;
  assert.deepEqual(r.definitions,rules);assert.equal(r.chapterId,`ch${ch+1}`);
  assert.equal(r.source,'fresh');assert.equal(r.seq,0);assert.equal(r.echo.status,'pending');
  assert.equal(s.objective.type,'destroy');assert.equal(rules.allowEarlyVictory,true);assert.equal(rules.endPriority,'enemyHQFirst');
  for(const d of [rules.main,...rules.optional]){assert.ok(!ids.has(d.id));ids.add(d.id);assert.ok(d.id.startsWith(r.chapterId+'.'));assert.equal(r.objectives[d.id].status,'active');}
  assert.equal(rules.optional[0].target,[1,100,1,3,1,1][ch]);
  assert.equal(rules.echo.at,s.echo.at);assert.equal(rules.echo.effect,s.echo.type);
 }
 assert.equal(ids.size,12);assert.throws(()=>campaignRules(6));
});
test('v2 preserves frozen rules, progress, evidence and identity',()=>{
 const s=make(2);s.battleId='battle18';s.settlementId='battle18:end';
 const r=s.campaignRuntime;r.seq=17;r.definitions.optional[0].target=2;
 r.objectives['ch3.optional.tower']={value:1,status:'active',reachedAt:null,reasonCode:null};r.evidence.towerIds=[37];
 const text=serializeBattle(s);assert.equal(JSON.parse(text).version,2);
 const restored=restoreBattle(text);assert.equal(serializeBattle(restored),text);
 assert.deepEqual(restored.campaignRuntime,r);assert.equal(restored.battleId,s.battleId);assert.equal(restored.settlementId,s.settlementId);
});
test('real v1 fixtures preserve gameplay and continue without echo replay',()=>{
 for(const objective of ['destroy','survive','harvest','dominate']){
  const text=readFileSync(`tests/fixtures/campaign-18/v1-${objective}.json`,'utf8');const s=restoreBattle(text),r=s.campaignRuntime;
  assert.equal(s.objective.type,objective);assert.equal(r.source,'legacy');assert.equal(r.echo.status,'unknown');
  for(const d of r.definitions.optional){assert.deepEqual(r.objectives[d.id],{value:0,status:'unknown',reachedAt:null,reasonCode:'LEGACY_UNTRACKED'});}
  // Decode the original tagged snapshot independently; compare every old state field.
  const refs=new Map();const decode=n=>{
   if(!Array.isArray(n))return n;const [t,d]=n;
   if(t==='shared'){const v=decode(n[2]);refs.set(d,v);return v;}if(t==='ref')return refs.get(d);
   if(t==='undefined')return undefined;if(t==='infinity')return Infinity;
   if(t==='array')return d.map(decode);if(t==='set')return new Set(d.map(decode));if(t==='map')return new Map(d.map(([k,v])=>[decode(k),decode(v)]));if(t==='bytes')return Uint8Array.from(d);
   return Object.fromEntries(d.map(([k,v])=>[k,decode(v)]));
  };
  const original=decode(JSON.parse(text).state);
  for(const [key,value] of Object.entries(original))assert.equal(snapshot(s[key]),snapshot(value),key);
  const b=restoreBattle(serializeBattle(s));let echoes=0;s.on(t=>{if(t==='echo')echoes++;});
  const fired=s.echoFired;
  for(let i=0;i<20;i++){s.tick(.1);b.tick(.1);}assert.equal(serializeBattle(s),serializeBattle(b));if(fired)assert.equal(echoes,0);
  const oldContinued=restoreBattle(readFileSync(`tests/fixtures/campaign-18/v1-${objective}-continued.json`,'utf8'));
  assert.equal(serializeBattle(s),serializeBattle(oldContinued),`${objective}: old simulator continuation/RNG/echo unchanged`);
 }
});
test('unknown/corrupt versions and campaign data rejected without touching storage',()=>{
 const text=serializeBattle(make());
 const bad=[JSON.stringify({...JSON.parse(text),version:99}),'{',mutate(text,['campaignRuntime','chapterId'],'ch6'),mutate(text,['campaignRuntime','seq'],-1),mutate(text,['campaignRuntime','rulesVersion'],99),mutate(text,['campaignRuntime','definitions','rulesVersion'],99),mutate(text,['campaignRuntime','objectives','ch1.optional.harvest','value'],-1),mutate(text,['campaignRuntime','echo','status'],'bogus')];
 for(const value of bad){let writes=0;const storage={getItem:()=>value,setItem(){writes++;},removeItem(){writes++;}};assert.throws(()=>loadBattle(storage),{code:value===bad[0]||value===bad[4]||value===bad[5]?'UNSUPPORTED_VERSION':'INVALID_DATA'});assert.equal(writes,0);assert.equal(storage.getItem(),value);}
});
test('skirmish and four manual objectives retain original victory and reset isolation',()=>{
 for(const objective of ['destroy','survive','harvest','dominate']){
  const s=new Simulation();s.reset('SP01',{objective});assert.equal(s.campaignRuntime,null);
  const c=make(0,objective);assert.equal(c.objective.type,objective);
  const b=restoreBattle(serializeBattle(s));if(objective==='destroy')b.buildings=b.buildings.filter(x=>x.side!=='E');if(objective==='survive')b.time=b.objective.surviveT;if(objective==='harvest')b.stats.P.harvested=b.objective.harvestGoal;if(objective==='dominate'){b.wells.forEach(w=>w.owner='P');b.objective.holdT=b.objective.dominateHold;}b._checkEnd();assert.equal(b.ended,'win');
 }
 const s=make();const old=s.campaignRuntime;s.reset('SP01',{mode:'campaign',chapter:0});assert.notEqual(s.campaignRuntime,old);s.reset('SP01');assert.equal(s.campaignRuntime,null);
 const s2=make();s2.buildings=[];s2._checkEnd();assert.equal(s2.ended,'win');
});

test('v2 rejects missing fields, mismatched definitions, duplicate evidence and invalid states',()=>{
 const text=serializeBattle(make(2));
 for(const [path,value] of [
  [['campaignRuntime'],null],
  [['campaignRuntime','definitions','main','metric'],'harvestDelivered'],
  [['campaignRuntime','definitions','main','target'],0],
  [['campaignRuntime','definitions','optional'],['array',[]]],
  [['campaignRuntime','objectives','ch3.optional.tower','status'],'invented'],
  [['campaignRuntime','objectives','ch3.optional.tower','value'],0.5],
  [['campaignRuntime','objectives','ch3.optional.tower','reachedAt'],-1],
  [['campaignRuntime','echo','status'],'applied'],
  [['campaignRuntime','evidence','towerIds'],['array',[7,7]]],
 ]) assert.throws(()=>restoreBattle(mutate(text,path,value)),{code:'INVALID_DATA'});
 const doc=JSON.parse(text);doc.state[2][1]=doc.state[2][1].filter(([k])=>k!=='campaignRuntime');
 assert.throws(()=>restoreBattle(JSON.stringify(doc)),{code:'INVALID_DATA'});
});
test('legacy ended battles stay ended and unfired echo still applies only once',()=>{
 const a=restoreBattle(readFileSync('tests/fixtures/campaign-18/v1-destroy.json','utf8'));
 let echoes=0;a.on(t=>{if(t==='echo')echoes++;});a.time=a.echo.at;a._tickEcho();const resources=snapshot(a.nodes);a._tickEcho();assert.equal(echoes,1);assert.equal(snapshot(a.nodes),resources);
 const doc=JSON.parse(readFileSync('tests/fixtures/campaign-18/v1-survive.json','utf8'));field(doc.state,'ended')[1]='win';
 const ended=restoreBattle(JSON.stringify(doc));const before=serializeBattle(ended);ended.tick(.1);ended._checkEnd();assert.equal(serializeBattle(ended),before);assert.equal(ended.campaignRuntime.objectives['ch2.optional.harvest'].status,'unknown');
});
