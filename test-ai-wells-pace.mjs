import assert from 'node:assert/strict';
import {Simulation} from './MVP_Web/js/sim.js';
import {tickWellTactics} from './MVP_Web/js/ai-wells.js';
function secured(difficulty,{waves=1,danger=false,manual=false}={}) {
 const s=new Simulation();s.reset('SP01',{chapter:6,difficulty});s.time=100;
 const h=s.buildings.find(b=>b.side==='E'&&b.type==='hq');
 for(let i=0;i<8;i++)s._makeUnit('E','s1',h.x+i*.1,h.z);
 const run=dt=>tickWellTactics(s,s._ai,'E',dt);
 const events=[];s.on((t,p)=>{if(t==='aiWell')events.push(p);});
 s.stats.E.waves=waves;
 const ids=run(.05),guards=[...s._ai.wellTactics.reserve];assert.ok(ids.size);
 s.wells[0].owner='E';s.time=106;run(6);
 assert.ok(s._ai.wellTactics.task?.securedAt);
 if(danger)h.hp=h.maxHp*.5;
 if(manual)for(const id of ids){s.getUnit(id).order='manual';s.getUnit(id).target={x:80,z:20};}
 s.time=118;run(12);
 return {s,ids,guards,events};
}
const early=secured('easy');
assert.equal(early.s._ai.wellTactics.task,null,'easy secured squad must rejoin the existing offensive after a short guard window');
assert.ok(early.events.some(e=>e.action==='resumeAttack'));
for(const id of early.guards)assert.equal(early.s.getUnit(id).state,'idle','home guards retain original orders');
for(const difficulty of ['normal','hard'])assert.ok(secured(difficulty).s._ai.wellTactics.task,'continuous-wave difficulties keep their existing guard duration');
for(const options of [{waves:0},{danger:true},{manual:true}]){
 const r=secured('easy',options);assert.ok(!r.events.some(e=>e.action==='resumeAttack'));
 if(options.manual)for(const id of r.ids)assert.deepEqual(r.s.getUnit(id).target,{x:80,z:20});
}
console.log('PASS secured pace, other difficulties, reserve, first wave, danger and manual boundaries');
