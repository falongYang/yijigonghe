import assert from 'node:assert/strict';
import {Simulation} from './MVP_Web/js/sim.js';
import {tickWellTactics} from './MVP_Web/js/ai-wells.js';
import {serializeBattle,restoreBattle} from './MVP_Web/js/battle-save.js';
const make=(n=8,side='E')=>{
 const s=new Simulation();s.reset('SP01',{chapter:6,difficulty:'normal'});s.time=80;s._rng=17;
 const h=s.buildings.find(b=>b.side===side&&b.type==='hq');
 for(let i=0;i<n;i++)s._makeUnit(side,'s1',h.x+i*.1,h.z);
 const events=[];s.on((t,p)=>{if(t==='aiWell')events.push(p);});
 return {s,h,side,events,run:(dt=.05)=>tickWellTactics(s,s._ai,side,dt)};
};
let checks=0;const test=(name,fn)=>{fn();checks++;console.log('PASS',name);};
test('healthy surplus scouts unknown well; keeps home reserve and economy',()=>{
 const {s,run,events}=make();s.wells[0].x=70;const before=JSON.stringify(s.res),rng=s._rng;
 const assigned=run();assert.ok(assigned.size>=1&&assigned.size<=3);assert.equal(events[0].action,'scout');
 for(const id of assigned){assert.equal(s.getUnit(id).state,'move');assert.equal(s.getUnit(id).target.x,70);}
 assert.ok(s.units.filter(u=>u.side==='E'&&u.type==='s1'&&!assigned.has(u.id)).length>=3);
 assert.ok(s.units.filter(u=>u.type==='worker').every(u=>!assigned.has(u.id)));
 assert.equal(JSON.stringify(s.res),before);assert.equal(s._rng,rng);
});
for(const scenario of ['early','few','hurt','manual','defending','no-wells','dead-hq'])test(`no dispatch: ${scenario}`,()=>{
 const {s,h,run}=make(scenario==='few'?2:8);
 if(scenario==='early')s.time=10;
 if(scenario==='hurt')h.hp=h.maxHp*.5;
 if(scenario==='manual')s.units.filter(u=>u.type==='s1').forEach(u=>u.order='manual');
 if(scenario==='defending')s._makeUnit('P','s1',h.x,h.z+6);
 if(scenario==='no-wells')s.wells=[];
 if(scenario==='dead-hq')h.hp=0;
 assert.equal(run().size,0);
});
test('without a viable expedition, unit orders and HQ wave pool are unchanged',()=>{
 const {s,run}=make();s.time=10;
 const before=JSON.stringify(s.units);run();
 assert.ok(JSON.stringify(s.units)===before,'unit orders changed without an expedition');assert.deepEqual(s._ai.wellTactics.reserve,[]);
});
test('failed strength evaluation does not strand troops in HQ hold',()=>{
 const {s,run}=make();for(let i=0;i<8;i++)s._makeUnit('P','s3',14+i*.1,0);
 const before=JSON.stringify(s.units);assert.equal(run().size,0);
 assert.ok(JSON.stringify(s.units)===before,'unit orders changed without an expedition');assert.deepEqual(s._ai.wellTactics.reserve,[]);
});
test('unseen ownership and enemy changes do not affect decisions',()=>{
 const a=make(),b=make();a.s.wells[0].x=70;b.s.wells[0].x=70;b.s.wells[0].owner='P';b.s.wells[0].progress=1;
 b.s._makeUnit('P','s3',100,65);
 a.run();b.run();assert.deepEqual(a.s._ai.wellTactics,b.s._ai.wellTactics);assert.deepEqual(a.events,b.events);
});
test('visible enemy well creates contest; loss creates recapture',()=>{
 const {s,run,events}=make();const w=s.wells[0];
 const scout=s.units.find(u=>u.side==='E'&&u.type==='worker');scout.x=w.x;scout.z=w.z-15;
 w.owner='E';run();w.owner='P';s.time+=5;run(6);
 assert.equal(events.at(-1).action,'recapture');
});
test('visible superior force prevents suicidal dispatch',()=>{
 const {s,run}=make();const w=s.wells[0];
 s.units.find(u=>u.side==='E').x=w.x;s.units.find(u=>u.side==='E').z=w.z;
 for(let i=0;i<8;i++)s._makeUnit('P','s3',w.x+i*.1,w.z);
 assert.equal(run().size,0);
});
test('home threat cancels expedition; manual command survives cancellation',()=>{
 const {s,h,run,events}=make();const ids=run();const u=s.getUnit([...ids][0]);u.order='manual';u.target={x:70,z:30};
 s._makeUnit('P','s1',h.x,h.z+5);s.time+=5;assert.equal(run(6).size,0);
 assert.deepEqual(u.target,{x:70,z:30});assert.equal(events.at(-1).action,'withdraw');
});
test('task survives save/restore without interface changes',()=>{
 const {s,run}=make();run();const restored=restoreBattle(serializeBattle(s));
 assert.deepEqual(restored._ai.wellTactics,s._ai.wellTactics);
});
test('two home guards allow a single surplus soldier, never a two-soldier empty base',()=>{
 const a=make(3);assert.equal(a.run().size,1);assert.equal(a.s._ai.wellTactics.reserve.length,2);
 const b=make(2);assert.equal(b.run().size,0);assert.equal(b.s._ai.wellTactics.reserve.length,0);
});
test('HQ wave cannot overwrite expedition or home guards',()=>{
 const {s,run}=make();const assigned=run();s._ai.attackTimer=0;s._ai.soldierReq=1;
 const targets=[...assigned].map(id=>[id,{...s.getUnit(id).target}]);s._tickAI(.05);
 for(const [id,target] of targets)assert.deepEqual(s.getUnit(id).target,target);
 for(const id of s._ai.wellTactics.reserve)assert.equal(s.getUnit(id).state,'hold');
 assert.ok(s.units.some(u=>u.side==='E'&&u.type==='s1'&&u.target?.z>40),'HQ attack continues with free soldiers');
});
test('manual, economic, dead, wounded and defense-locked soldiers are never dispatched',()=>{
 const {s,run}=make(12);const soldiers=s.units.filter(u=>u.side==='E'&&u.type==='s1');
 soldiers[0].order='manual';soldiers[1].hp=0;soldiers[2].hp=1;soldiers[3].defendUntil=100;
 const ids=run();for(const u of soldiers.slice(0,4))assert.ok(!ids.has(u.id));
});
test('unseen ownership is never read, including during a live scouting expedition',()=>{
 const {s,run}=make();const w=s.wells[0];w.x=90;
 Object.defineProperty(w,'owner',{get(){throw Error('hidden owner read');}});
 assert.ok(run().size>0);s.time+=6;run(6);
});
test('expired task withdraws, has a retry cooldown, and wounded members return home',()=>{
 const {s,h,run}=make();const ids=run(),u=s.getUnit([...ids][0]);u.hp=1;
 run();assert.equal(u.target.z,h.z);assert.equal(u.state,'attackmove');
 s.time+=80;assert.equal(run(80).size,0);assert.ok(s._ai.wellTactics.retryAt>s.time);
});
test('loss of home guards cancels rather than empties defense',()=>{
 const {s,run,events}=make();run();for(const id of s._ai.wellTactics.reserve)s.getUnit(id).hp=0;
 s.time+=6;assert.equal(run(6).size,0);assert.equal(events.at(-1).reason,'reserve');
});
test('expiry restores guard commands and frees the HQ attack pool',()=>{
 const {s,run}=make();const before=new Map(s.units.map(u=>[u.id,{state:u.state,target:u.target,holdX:u.holdX,holdZ:u.holdZ}]));
 run();const guards=[...s._ai.wellTactics.reserve];s.time+=80;run(80);
 for(const id of guards){const u=s.getUnit(id);const old=before.get(id);assert.equal(u.state,old.state);assert.deepEqual(u.target,old.target);assert.equal(u.holdX,old.holdX);}
 assert.deepEqual(s._ai.wellTactics.reserve,[]);
});
test('successful expedition restores its pre-existing HQ advance goal',()=>{
 const {s,run}=make();
 for(const u of s.units.filter(u=>u.type==='s1')){u.state='attackmove';u.target={x:0,z:45.88};u.advanceGoal={...u.target};}
 const ids=run();s.wells[0].owner='E';s.time+=6;run(6);s.time+=20;run(20);
 assert.equal(s._ai.wellTactics.task,null);
 for(const id of ids){const u=s.getUnit(id);assert.equal(u.state,'attackmove');assert.equal(u.target.z,45.88);assert.equal(u.advanceGoal.z,45.88);}
});
test('easy secured squad reinforces its existing HQ wave without recalling home guards',()=>{
 const {s,run}=make();s._ai.waveReinforce=0;s.stats.E.waves=1;
 const ids=run(),guards=[...s._ai.wellTactics.reserve];s.wells[0].owner='E';s.time+=6;run(6);s.time+=20;run(20);
 for(const id of ids){const u=s.getUnit(id);assert.equal(u.state,'attackmove');assert.equal(u.target.z,45.88);}
 for(const id of guards)assert.equal(s.getUnit(id).state,'idle');
});
test('easy home danger still withdraws and never launches reinforcement',()=>{
 const {s,h,run,events}=make();s._ai.waveReinforce=0;s.stats.E.waves=1;
 const ids=run();h.hp=h.maxHp*.5;run();
 for(const id of ids)assert.equal(s.getUnit(id).target.z,h.z);
 assert.ok(!events.some(e=>e.action==='resumeAttack'));
});
// Controlled casualties expose loss/recapture without changing any economic or unit constants.
const lifecycle=side=>{
 const {s}=make(10,side);const opponent=side==='P'?'E':'P';
 s.units=s.units.filter(u=>u.side===side);const events=[];
 s.on((type,p)=>{if(type==='aiWell'||type==='well')events.push({type,time:s.time,...p});});
 s._tickAI=dt=>tickWellTactics(s,s._ai,side,dt);
 const advance=until=>{for(let i=0;i<1800&&!until();i++)s.tick(.05);assert.ok(until());};
 advance(()=>s.wells[0].owner===side&&s.stats[side].wellPh>0);
 const firstCapture=s.time;
 // Scripted enemy occupation after combat losses; friendly troop production/harvest continues normally.
 for(const u of s.units)if(u.side===side&&u.type!=='worker'&&Math.hypot(u.x-14,u.z)<25)u.hp=0;
 const raiders=[];for(let i=0;i<6;i++){const u=s._makeUnit(opponent,'s3',14+i*.1,0);u.state='hold';u.holdX=14;u.holdZ=0;raiders.push(u);}
 advance(()=>s.wells[0].owner===opponent);
 const loss=s.time;for(const u of raiders)u.hp=0;
 advance(()=>events.some(e=>e.action==='recapture'&&e.side===side));
 advance(()=>s.wells[0].owner===side&&s.time>loss+1);
 assert.ok(events.some(e=>e.action==='lost'&&e.side===side));
 assert.ok(s.stats[side].wellPh>0);
 return {side,firstCapture,loss,recapture:s.time,production:s.stats[side].wellPh,events};
};
const lifecycleResults=[];
for(const side of ['P','E'])test(`${side}: actual tick capture, output, loss and autonomous recapture`,()=>{const result=lifecycle(side);assert.deepEqual(lifecycle(side),result);lifecycleResults.push(result);});
if(process.argv.includes('--write')){
 const {mkdirSync,writeFileSync}=await import('node:fs');mkdirSync('docs/ai-wells-14',{recursive:true});
 writeFileSync('docs/ai-wells-14/lifecycle.json',JSON.stringify(lifecycleResults,null,2)+'\n');
}
console.log(`${checks} total AI well checks passed`);
