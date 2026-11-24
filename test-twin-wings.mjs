import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {Simulation} from './MVP_Web/js/sim.js';
import {Navigation} from './MVP_Web/js/navigation.js';
import {TWIN_WINGS_CANDIDATE as cfg,MAP_THEMES,getMapConfig,SKIRMISH_MAP} from './MVP_Web/js/maps.js';
import {mapWells,mapObstacles,HALF_H,HALF_W,UNITS} from './MVP_Web/js/rts.js';
import {serializeBattle,restoreBattle} from './MVP_Web/js/battle-save.js';
const oldSource=execFileSync('git',['show','e9dd8b6:MVP_Web/js/maps.js'],{encoding:'utf8'}).replace(/from '(.+?)'/g,(_,p)=>`from '${new URL(p,new URL('./MVP_Web/js/maps.js',import.meta.url)).href}'`);
const old=await import('data:text/javascript;base64,'+Buffer.from(oldSource).toString('base64'));
const oldRtsSource=execFileSync('git',['show','e9dd8b6:MVP_Web/js/rts.js'],{encoding:'utf8'}).replace(/from '(.+?)'/g,(_,p)=>`from '${new URL(p,new URL('./MVP_Web/js/rts.js',import.meta.url)).href}'`);
const oldRts=await import('data:text/javascript;base64,'+Buffer.from(oldRtsSource).toString('base64'));
for(const map of MAP_THEMES){assert.deepEqual(mapWells(map),oldRts.mapWells(map));assert.deepEqual(mapObstacles(map),oldRts.mapObstacles(map));}
assert.deepEqual(MAP_THEMES,old.MAP_THEMES);assert.equal(getMapConfig('skirmish',0),SKIRMISH_MAP);
for(let i=0;i<6;i++)assert.equal(getMapConfig('campaign',i),MAP_THEMES[i]);
assert.equal(HALF_W*2,224);assert.equal(HALF_H*2,148);
assert.equal(cfg.nodes.length,9);assert.equal(mapWells(cfg).length,1);assert.equal(mapObstacles(cfg).length,4);
for(const list of [cfg.nodes,cfg.water,cfg.obstacles])for(const p of list)assert.ok(list.some(q=>q.x===-p.x&&q.z===-p.z&&q.amt===p.amt&&q.r===p.r));
for(const z of [-HALF_H*.62,HALF_H*.62]) {
 for(const n of cfg.nodes)assert.ok(Math.hypot(n.x,n.z-z)>18);
 for(const w of cfg.water)assert.ok(Math.hypot(w.x,w.z-z)-w.r>18);
 for(const o of cfg.obstacles)assert.ok(Math.hypot(o.x,o.z-z)-o.r-.65>18);
}
for(const n of cfg.nodes.filter(n=>n.domain==='sea'))assert.ok(cfg.water.some(w=>Math.hypot(n.x-w.x,n.z-w.z)<w.r));
const mainWidth=2*Math.min(...cfg.obstacles.map(o=>Math.abs(o.x)-o.r-.65));
const sideWidth=2*(34-24-3-.65);assert.ok(mainWidth>=12);assert.ok(sideWidth>=10);
const rows=[];
for(const change of ['initial','building-added','building-destroyed','obstacle-destroyed']) {
 const s=new Simulation();s.reset('SP01',{chapter:6});
 if(change.startsWith('building')) {const b=s._makeBuilding('P','barracks',0,22,true);if(change==='building-destroyed')b.hp=0;}
 if(change==='obstacle-destroyed')s.obstacles[0].hp=0;
 const nav=new Navigation(HALF_W,HALF_H);nav.sync(s.obstacles,s.buildings);
 for(const side of ['P','E'])for(const domain of ['land','sea','air','underground','surfaced']) {
  const start={x:0,z:(side==='P'?1:-1)*HALF_H*.62};
  const targets=[...cfg.nodes,...cfg.wells,{x:0,z:-start.z}];
  for(let target=0;target<targets.length;target++) {
   const bypass=domain==='air'||domain==='underground';
   let from=start; const lengths=[];
   for(const destination of [targets[target],start]) {
    const goal=bypass?destination:nav.goal(from,destination);
    const path=bypass?[goal]:nav.path(from,goal);assert.ok(path.length,`${change}/${side}/${domain}/${target}`);
    let length=0,prev=from;
    for(const point of path){if(!bypass)assert.ok(nav.clear(prev,point));length+=Math.hypot(point.x-prev.x,point.z-prev.z);prev=point;}
    lengths.push(length);from=goal;
   }
   rows.push({change,side,domain,target,lengths});
  }
 }
}
const s=new Simulation();s.reset('SP01',{chapter:6});
assert.equal(restoreBattle(serializeBattle(s)).map.name,cfg.name);
const pathLength=(a,b)=>{const nav=new Navigation(HALF_W,HALF_H);nav.sync(s.obstacles,s.buildings);const path=nav.path(a,nav.goal(a,b));let n=0;for(const p of path){n+=Math.hypot(p.x-a.x,p.z-a.z);a=p;}return n;};
const spawn=HALF_H*.62;
const starts=[{x:0,z:spawn-9},{x:0,z:-spawn+9}];
const gathering=[pathLength(starts[0],cfg.nodes[0])*2,pathLength(starts[1],cfg.nodes[1])*2];
const main=[pathLength(starts[0],starts[1]),pathLength(starts[1],starts[0])];
for(const pair of [gathering,main])assert.ok(Math.abs(pair[0]-pair[1])/Math.max(...pair)<=.05);
// Exercise actual movement, including navigation invalidation after surfacing and construction.
for(const [domain,type] of [['land','worker'],['sea','sw'],['air','aw'],['underground','uw']]) {
 for(const side of ['P','E']) {
  const m=new Simulation();m.reset('SP01',{chapter:6});m.units=[];
  const start={x:-36,z:side==='P'?30:-30};const u=m._makeUnit(side,type,start.x,start.z);u.state='move';u.burrowed=domain==='underground';
  for(const goal of [{x:36,z:-start.z},start]) {
   let arrived=false;for(let t=0;t<2000&&!arrived;t++){m.time+=.05;m._moveTo(u,goal.x,goal.z,.05,()=>arrived=true);}assert.ok(arrived,domain+' '+side);
  }
  if(domain==='underground') {u.burrowed=false;m._makeBuilding('P','barracks',0,0,true);let arrived=false;for(let t=0;t<2000&&!arrived;t++)m._moveTo(u,36,-start.z,.05,()=>arrived=true);assert.ok(arrived);assert.ok(u.navigation);}
 }
}
// Verify active capture and contest using existing starting units, without economic grants.
const wellSim=new Simulation();wellSim.reset('SP01',{chapter:6});
const p=wellSim.units.find(u=>u.side==='P'), e=wellSim.units.find(u=>u.side==='E');
const approach=(unit)=>{unit.state='move';let arrived=false;for(let i=0;i<2000&&!arrived;i++)wellSim._moveTo(unit,14,0,.05,()=>arrived=true);assert.ok(arrived);};
approach(p);for(let i=0;i<400;i++)wellSim._tickWells(.05);assert.equal(wellSim.wells[0].owner,'P');
approach(e);wellSim._tickWells(.05);assert.equal(wellSim.wells[0].contest,true);
const wellProbe={owner:wellSim.wells[0].owner,contest:wellSim.wells[0].contest,playerProduction:wellSim.stats.P.wellPh};assert.ok(wellProbe.playerProduction>0);
const matches=[];const random=Math.random;
try {
 for(const difficulty of ['easy','normal','hard'])for(const seed of [17,73,211]) {
  let rng=seed;Math.random=()=>((rng=Math.imul(rng,1664525)+1013904223>>>0)/4294967296);
  const m=new Simulation();m.reset('SP01',{chapter:6,difficulty});m._rng=seed;
  const events=[];m.on((type,p)=>{if(type==='well')events.push({time:m.time,...p});});
  for(let i=0;i<6000&&!m.ended;i++)m.tick(.05);
  assert.ok(m.stats.P.harvested>0&&m.stats.E.harvested>0,'both economies active');
  assert.ok(m.stats.E.waves>0,'AI attacks');
  matches.push({difficulty,seed,time:m.time,ended:m.ended,harvested:{P:m.stats.P.harvested,E:m.stats.E.harvested},waves:m.stats.E.waves,wellPh:{P:m.stats.P.wellPh,E:m.stats.E.wellPh},wellEvents:events});
 }
} finally {Math.random=random;}
const result={candidate:cfg.name,entry:'#auto?sp=SP01&m=skirmish&c=6',coordinates:{nodes:cfg.nodes,water:cfg.water,wells:cfg.wells,obstacles:cfg.obstacles},mainWidth,sideWidth,gathering,main,routeChecks:rows.length*2,rows,wellProbe,matches};
if(process.argv.includes('--write'))writeFileSync('docs/焦土双翼候选验证.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({routeChecks:result.routeChecks,mainWidth,sideWidth,gathering,main,matches},null,2));
