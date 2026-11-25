import assert from 'node:assert/strict';
import { Simulation } from './MVP_Web/js/sim.js';
import { serializeBattle, restoreBattle, saveBattle, loadBattle } from './MVP_Web/js/battle-save.js';
const a = new Simulation(); a.reset('SP01');
for(let i=0;i<100;i++) a.tick(.1);
const text = serializeBattle(a), b = restoreBattle(text);
assert.equal(serializeBattle(b),text);
for(let i=0;i<200;i++){a.tick(.1);b.tick(.1);}
assert.equal(serializeBattle(a),serializeBattle(b));
let value=text;
const storage={setItem(k,v){value=v;},getItem(){return value;}};
saveBattle(a,storage); assert.equal(serializeBattle(loadBattle(storage)),serializeBattle(a));
assert.throws(()=>restoreBattle(text.replace('"version":2','"version":9')), {code:'UNSUPPORTED_VERSION'});
assert.throws(()=>restoreBattle('{}'),{code:'INVALID_DATA'});
assert.throws(()=>saveBattle(a,{setItem(){throw Error();}}),{code:'STORAGE_DENIED'});
console.log('PASS battle roundtrip, deterministic continuation, storage and rejection');
// Every campaign/map and objective: preserve progress and emit the terminal event once.
for (let chapter=0;chapter<6;chapter++) for (const objective of ['destroy','survive','harvest','dominate']) {
  const original=new Simulation(); original.reset('SP01',{mode:'campaign',chapter,objective});
  original.objective.holdT=3;
  original.objective._lastCheckT=original.time;
  const hq=original.buildings.find(x=>x.side==='P' && x.type==='hq');
  hq.queue.push({type:'worker',t:2});
  const restored=restoreBattle(serializeBattle(original));
  for(let i=0;i<10;i++){original.tick(.1);restored.tick(.1);}
  assert.equal(serializeBattle(original),serializeBattle(restored));
  let ends=0;restored.on(type=>{if(type==='end') ends++;});
  if(objective==='destroy') restored.buildings=restored.buildings.filter(x=>x.side!=='E'||x.type!=='hq');
  if(objective==='survive') restored.time=restored.objective.surviveT;
  if(objective==='harvest') restored.stats.P.harvested=restored.objective.harvestGoal;
  if(objective==='dominate') {restored.wells.forEach(w=>w.owner='P');restored.objective.holdT=restored.objective.dominateHold;}
  restored._checkEnd(); assert.equal(restored.ended,'win');assert.equal(ends,1);
  restored._checkEnd();restored.tick(.1);assert.equal(ends,1);
  const ended=restoreBattle(serializeBattle(restored));let replay=0;ended.on(type=>{if(type==='end')replay++;});
  ended._checkEnd();ended.tick(.1);assert.equal(replay,0);
}
const loss=new Simulation();loss.reset('SP01');loss.buildings=loss.buildings.filter(x=>x.side!=='P');
let losses=0;loss.on(t=>{if(t==='end')losses++;});loss._checkEnd();loss._checkEnd();assert.equal(losses,1);
for(const change of [s=>s.units[0].type='missing',s=>s._rng=0,s=>s.res.P.bio=Infinity,s=>s.objective.type='unknown',s=>s.buildings[0].queue=[{type:'missing',t:1}],s=>s.units[0].target={x:'bad',z:0},s=>s.scouting.visible=new Uint8Array(1)]) {
 const s=new Simulation();s.reset('SP01');change(s);assert.throws(()=>saveBattle(s,storage),{code:'INVALID_DATA'});
}
const flying=new Simulation();flying.reset('SP01');flying.projectiles=[{}];assert.throws(()=>serializeBattle(flying),{code:'INVALID_DATA'});
console.log('PASS 24 campaign/objective roundtrips, queues, terminal event idempotency, semantic rejection');
// Flight snapshots must preserve aliases, launch-time buffs and delayed damage exactly once.
for (const scenario of ['live','attacker-dead','target-dead','target-missing','buff-expired','multiple','windup']) {
 const s=new Simulation();s.reset('SP01');s.units=[];s.obstacles=[];
 const attacker=s._makeUnit('P','s2',0,0), target=s._makeUnit('E','s3',8,0);
 attacker.state='attack';attacker.order='manual';attacker.target={id:target.id,x:target.x,z:target.z};
 attacker.critChance=0;attacker.flankBonus=0;target.hp=1000;target.maxHp=1000;
 attacker.buff.dmg=1.6;
 if(scenario==='windup') s._attack(attacker,.05);
 else s._launchStrike(attacker,target,10,attacker.dtype,true);
 if(scenario==='multiple') s._launchStrike(attacker,target,10,attacker.dtype,true);
 if(scenario==='attacker-dead') {attacker.hp=0;s.units=s.units.filter(x=>x!==attacker);}
 if(scenario==='target-dead') target.hp=0;
 if(scenario==='target-missing') s.units=s.units.filter(x=>x!==target);
 if(scenario==='buff-expired') attacker.buff.dmg=1;
 const r=restoreBattle(serializeBattle(s));
 if(s.projectiles.length) assert.equal(r.projectiles[0].tracer,r.tracers[0]);
 if(scenario==='multiple') assert.equal(r.projectiles[0].source.feel,r.units[0].feel);
 const step=x=>{x.time+=.05;const t=x.getUnit(target.id);if(t)t.z+=.01;x._tickProjectiles(.05);if(scenario==='windup'){const a=x.getUnit(attacker.id);if(a?.strike)x._tickUnit(a,.05);}x._tickTracers(.05);};
 for(let i=0;i<30;i++){step(s);step(r);assert.equal(serializeBattle(r),serializeBattle(s),`${scenario} step ${i}`);}
 assert.equal(r.projectiles.length,0);
 if(!['target-dead','target-missing','windup'].includes(scenario)) {assert.ok(r.getUnit(target.id).hp<1000);const hp=r.getUnit(target.id).hp;for(let i=0;i<10;i++)r._tickProjectiles(.05);assert.equal(r.getUnit(target.id).hp,hp);}
}
console.log('PASS 7 flight/windup scenarios, shared references, moving/dead targets, launch buffs and exactly-once impact');
