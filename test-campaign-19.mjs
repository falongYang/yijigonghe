import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Simulation } from './MVP_Web/js/sim.js';
import { serializeBattle, restoreBattle } from './MVP_Web/js/battle-save.js';
import { baseline, gameplay } from './tests/campaign-19-baseline.mjs';
const make=(chapter=0)=>{const s=new Simulation();s.reset('SP01',{mode:'campaign',chapter});return s;};
const optional=s=>s.campaignRuntime.objectives[s.campaignRuntime.definitions.optional[0].id];
const watch=s=>{const events=[];s.on((type,p)=>{if(p.seq)events.push({type,...structuredClone(p)});});return events;};
const hq=(s,side)=>s.buildings.find(b=>b.side===side&&b.type==='hq');
const deliver=(s,n)=>{const u=s.units.find(u=>u.side==='P'&&u.type==='worker'),b=hq(s,'P');Object.assign(u,{x:b.x,z:b.z,state:'return',carrying:n,carryRes:'bio'});s.tick(.01);};
const kill=(s,b,side='P',opts={})=>s._dealDamage({side},b,1e7,b.x,b.z,false,'bite',opts);
test('real campaign delivery crosses both harvest thresholds once; economic grants do not count',()=>{
 for(const [chapter,target] of [[0,1],[1,100]]){
  const s=make(chapter),events=watch(s);s.gainRes('P','bio',1000);s.tick(.01);assert.equal(optional(s).value,0);
  if(target>1)deliver(s,target-1);assert.equal(optional(s).status,'active');
  deliver(s,1);assert.equal(optional(s).value,target);assert.equal(optional(s).status,'succeeded');const at=optional(s).reachedAt;
  deliver(s,1);assert.equal(optional(s).value,target+1);assert.equal(optional(s).reachedAt,at);
  assert.equal(events.filter(e=>e.type==='objectiveSucceeded').length,1);
  assert.ok(events.some(e=>e.type==='harvestDelivered'&&e.amount===1));
 }
});
test('player completed research updates era before/equal/after 3, enemy research never completes optional',()=>{
 const s=make(3),events=watch(s),b=s._makeBuilding('P','tech',0,40,true),e=s._makeBuilding('E','tech',0,-40,true);
 e.research={t:.01,era:4};s.tick(.01);assert.equal(optional(s).value,0);
 for(let era=1;era<=4;era++){s.res.P.bio=100000;assert.equal(s.research(b.id),true);s.tick(12);assert.equal(optional(s).value,era);assert.equal(optional(s).status,era<3?'active':'succeeded');}
 assert.equal(events.filter(e=>e.type==='playerEraCompleted').length,4);assert.equal(events.filter(e=>e.type==='objectiveSucceeded').length,1);
});
test('only completed enemy towers killed by player count, with fatal source and ID deduplication',()=>{
 const s=make(2),events=watch(s);assert.equal(optional(s).value,0);
 for(const [side,done,opts] of [['E',true,{}],[null,true,{}],['P',false,{}],['P',true,{sourceKind:'terrain'}]]){
  const b=s._makeBuilding('E','tower',60,0,done);kill(s,b,side,opts);s._reap();assert.equal(optional(s).value,0);
 }
 const b=s._makeBuilding('E','tower',60,0,true);kill(s,b);kill(s,b,'E');s._reap();assert.equal(optional(s).value,1);assert.equal(optional(s).status,'succeeded');
 s.buildings.push(b);s._reap();assert.equal(optional(s).value,1);
 const c=s._makeBuilding('E','tower',60,0,true);kill(s,c);s._reap();assert.equal(optional(s).value,2);
 assert.deepEqual(s.campaignRuntime.evidence.towerIds,[b.id,c.id]);assert.equal(events.filter(e=>e.type==='enemyTowerDestroyed').length,2);
});
test('actual resonance damage hook reaches threshold and keeps counting without repeat success',()=>{
 const s=make(5),events=watch(s),q=s.ridgeZones[0];assert.equal(optional(s).value,0);
 s.resonance={bonus:.1};q.resonant=true;const u=s.units.find(u=>u.side==='P');u.x=q.x;u.z=q.z;
 const b=hq(s,'E');s._dealDamage(u,b,1,u.x,u.z,false,'bite');assert.equal(optional(s).value,1);assert.equal(optional(s).status,'succeeded');
 s._dealDamage(u,b,1,u.x,u.z,false,'bite');assert.equal(optional(s).value,2);assert.equal(events.filter(e=>e.type==='objectiveSucceeded').length,1);
});
test('all six echo effects are committed before fact notification; save/restore never replays',()=>{
 for(let chapter=0;chapter<6;chapter++){
  const s=make(chapter),events=watch(s);s.time=s.echo.at-.01;s._tickEcho();assert.equal(s.campaignRuntime.echo.status,'pending');
  for(const n of s.nodes)n.amount=n.max-2;
  const before={bio:s.res.P.bio,ph:s.res.P.ph};
  s.on((t,p)=>{if(t!=='campaignEventApplied')return;assert.equal(s.echoFired,true);if(s.echo.type==='boon')assert.ok(s.nodes.every(n=>n.amount===n.max));if(s.echo.type==='surge'){assert.equal(s.res.P.bio,before.bio+120);assert.equal(s.res.P.ph,before.ph+40);}if(s.echo.type==='storm'){assert.equal(p.effectSummary.hazards.length,4);for(const h of p.effectSummary.hazards)assert.ok(s.hazards.some(x=>x.campaignHazardId===h.id&&x.x===h.x&&x.z===h.z));}});
  s.time=s.echo.at;s._tickEcho();assert.equal(s.campaignRuntime.echo.status,'applied');
  if(chapter===4){assert.equal(optional(s).value,1);assert.equal(optional(s).status,'succeeded');}
  const r=restoreBattle(serializeBattle(s)),seq=r.campaignRuntime.seq,g=gameplay(r);r._tickEcho();r._tickEcho();assert.equal(r.campaignRuntime.seq,seq);assert.equal(gameplay(r),g);
  s.time++;s._tickEcho();assert.equal(events.filter(e=>e.type==='campaignEventApplied').length,1);
 }
 const dead=make(4);hq(dead,'P').hp=0;dead.time=95;dead._tickEcho();assert.equal(optional(dead).status,'active');
});
test('early victory, same-tick double HQ death and optional success followed by loss freeze before end',()=>{
 for(const both of [false,true]){
  const s=make(1),events=watch(s);kill(s,hq(s,'E'));if(both)kill(s,hq(s,'P'),'E');s.tick(.01);
  assert.equal(s.ended,'win');assert.equal(s.campaignRuntime.objectives['ch2.main.destroy'].status,'succeeded');assert.equal(optional(s).reasonCode,'EARLY_VICTORY');assert.equal(s.campaignRuntime.echo.status,'notReached');assert.equal(events.at(-1).type,'campaignSettled');
  const seq=s.campaignRuntime.seq;s.tick(100);s._checkEnd();assert.equal(s.campaignRuntime.seq,seq);
 }
 const s=make(),events=watch(s);deliver(s,1);kill(s,hq(s,'P'),'E');s.on((t)=>{if(t==='end')assert.equal(s.campaignRuntime.terminal.result,'lose');});s.tick(.01);assert.equal(s.ended,'lose');assert.equal(optional(s).status,'succeeded');assert.equal(s.campaignRuntime.objectives['ch1.main.destroy'].reasonCode,'HQ_DESTROYED');
 assert.equal(events.at(-1).settlementId,s.settlementId);
 const failed=make(1);kill(failed,hq(failed,'P'),'E');failed.tick(.01);assert.equal(optional(failed).reasonCode,'BATTLE_LOST_BEFORE_TARGET');
});
test('event envelope and idempotent absolute reduction survive restore, reset creates new identity',async()=>{
 const { reduceCampaign }=await import('./MVP_Web/js/campaign-objectives.js');
 const s=make(1),events=watch(s);deliver(s,20);const r=restoreBattle(serializeBattle(s));assert.equal(r.battleId,s.battleId);assert.deepEqual(r.campaignRuntime,s.campaignRuntime);
 const seq=s.campaignRuntime.seq;assert.deepEqual(reduceCampaign(s.campaignRuntime,{battleId:s.battleId,at:s.time,metrics:{harvestDelivered:20}}),[]);assert.equal(s.campaignRuntime.seq,seq);
 deliver(s,80);for(let i=0;i<events.length;i++){const e=events[i];assert.equal(e.seq,i+1);assert.equal(e.battleId,s.battleId);assert.equal(e.chapterId,'ch2');assert.equal(e.rulesVersion,1);assert.ok(e.at>=0);if(e.type.startsWith('objective'))assert.ok(e.objectiveId);}
 const id=s.battleId;s.reset('SP01',{mode:'campaign',chapter:1});assert.notEqual(s.battleId,id);assert.equal(s.campaignRuntime.seq,0);assert.equal(optional(s).value,0);assert.deepEqual(s.campaignRuntime.evidence.towerIds,[]);
});
test('legacy optional evidence stays unknown, original objectives and fired echoes are preserved',()=>{
 for(const name of ['destroy','survive','harvest','dominate']){
  const s=restoreBattle(readFileSync(`tests/fixtures/campaign-18/v1-${name}.json`,'utf8'));const fired=s.echoFired;s.tick(.1);assert.equal(optional(s).status,'unknown');assert.equal(optional(s).value,0);if(fired)assert.equal(s.campaignRuntime.echo.status,'unknown');assert.equal(s.objective.type,name);
  assert.doesNotThrow(()=>restoreBattle(serializeBattle(s)));
 }
});
test('whole gameplay/RNG state matches pre-M2 simulator at 54 checkpoints across six chapters',()=>{
 assert.deepEqual(baseline(),JSON.parse(readFileSync('tests/fixtures/campaign-19/gameplay-before-m2.json','utf8')));
});

test('real terrain and player ability damage preserve ownership distinction through save before reap',()=>{
 const s=make(5),h=s.terrainHazards.find(h=>h.type==='acid');assert.ok(h);
 const terrainTower=s._makeBuilding('E','tower',h.x,h.z,true);terrainTower.hp=1;s._tickTerrain(.25);
 assert.ok(terrainTower.hp<=0);assert.equal(terrainTower.campaignFatalSource.sourceKind,'terrain');
 const r=restoreBattle(serializeBattle(s));r._reap();assert.equal(r.campaignRuntime.evidence.towerIds.length,0);
 const abilityTower=r._makeBuilding('E','tower',65,60,true);r._dmgRadius(65,60,2,1e7,'P','bomb');r._reap();assert.equal(r.campaignRuntime.evidence.towerIds.length,1);
 const d=r._makeBuilding('E','tower',65,60,true);d.hp=1;r._addHazard(65,60,2,100,'P','acid',0,3,'acidpool');r._tickHazards(.25);r._reap();assert.equal(r.campaignRuntime.evidence.towerIds.length,2);
});
test('actual storm hazard fatal source names its echo event; resume after effect does not regenerate hazards',()=>{
 const s=make(4);s.time=95;s._tickEcho();const b=hq(s,'P');Object.assign(b,{x:40,z:30,hp:1});
 const r=restoreBattle(serializeBattle(s));r._tickHazards(.25);r._reap();r._checkEnd();
 assert.equal(r.ended,'lose');assert.equal(optional(r).status,'succeeded');
 assert.deepEqual(r.campaignRuntime.evidence.hqFatalSource,{sourceKind:'hazard',sourceId:null,sourceSide:'E',eventId:'ch5.echo'});
});
test('same tick delivery plus HQ victory records optional first, and echo-time victory preserves applied fact',()=>{
 const s=make();const events=watch(s);const b=hq(s,'E');kill(s,b);deliver(s,1);
 assert.equal(s.ended,'win');assert.equal(optional(s).status,'succeeded');assert.equal(s.campaignRuntime.echo.status,'notReached');
 assert.ok(events.findIndex(e=>e.type==='objectiveSucceeded')<events.findIndex(e=>e.type==='campaignSettled'));
 for(const offset of [-.1,0,.1]){
  const t=make(4);t.time=95+offset-.01;kill(t,hq(t,'E'));t.tick(.01);assert.equal(t.ended,'win');
  assert.equal(t.campaignRuntime.echo.status,offset<0?'notReached':'applied');assert.equal(optional(t).status,offset<0?'incomplete':'succeeded');
 }
});
test('legacy unfired echo commits once on continuation and never upgrades unknown optional',()=>{
 const s=restoreBattle(readFileSync('tests/fixtures/campaign-18/v1-destroy.json','utf8'));
 // This fixture is unfired. Advance its real echo hook rather than invent an event.
 assert.equal(s.echoFired,false);s.time=s.echo.at;s._tickEcho();assert.equal(s.campaignRuntime.echo.status,'applied');assert.equal(optional(s).status,'unknown');
 const r=restoreBattle(serializeBattle(s)),seq=r.campaignRuntime.seq;r._tickEcho();assert.equal(r.campaignRuntime.seq,seq);
});
test('legacy terminal uses newly witnessed HQ outcome without inferring historical optional progress',()=>{
 const s=restoreBattle(readFileSync('tests/fixtures/campaign-18/v1-destroy.json','utf8')),events=watch(s);
 delete s.battleId;delete s.settlementId;kill(s,hq(s,'E'));s.tick(.01);
 assert.equal(s.ended,'win');assert.equal(s.campaignRuntime.objectives['ch1.main.destroy'].status,'succeeded');assert.equal(optional(s).status,'unknown');
 assert.ok(s.battleId);assert.ok(events.every(e=>e.battleId===s.battleId));assert.equal(events.at(-1).settlementId,s.battleId+':end');
 const lose=restoreBattle(readFileSync('tests/fixtures/campaign-18/v1-destroy.json','utf8'));kill(lose,hq(lose,'P'),'E');lose.tick(.01);
 assert.equal(lose.campaignRuntime.objectives['ch1.main.destroy'].reasonCode,'HQ_DESTROYED');assert.equal(optional(lose).status,'unknown');
});
