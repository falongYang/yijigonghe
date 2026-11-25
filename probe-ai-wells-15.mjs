// Test-only mirror of the existing E strategic controller; no P automation ships in game.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {UNITS} from './MVP_Web/js/rts.js';
const tacticsRef=process.argv.find(a=>a.startsWith('--tactics-ref='))?.split('=')[1];
const tacticsRaw=tacticsRef?execFileSync('git',['show',`${tacticsRef}:MVP_Web/js/ai-wells.js`]):readFileSync(new URL('./MVP_Web/js/ai-wells.js',import.meta.url));
const raw=readFileSync(new URL('./MVP_Web/js/sim.js',import.meta.url),'utf8');
assert.equal(raw.split('tickWellTactics(this, ai, E, dt)').length,2,'baseline toggle must replace exactly one tactics call');
const imports=s=>s.replace(/from '(.+?)'/g,(_,p)=>`from '${new URL(p,new URL('./MVP_Web/js/sim.js',import.meta.url)).href}'`);
const swap=s=>s.replace(/SIDES\.(PLAYER|ENEMY)|\.(P|E)\b|\b(PLAYER_BASE|ENEMY_BASE)\b/g,(all,side,res,base)=>side?`SIDES.${side==='PLAYER'?'ENEMY':'PLAYER'}`:res?`.${res==='P'?'E':'P'}`:base==='PLAYER_BASE'?'ENEMY_BASE':'PLAYER_BASE');
const load=async(enabled,mirror)=>{
 let s=raw;
 if(tacticsRef){const tactics=imports(tacticsRaw.toString());s=s.replace("'./ai-wells.js'","'data:text/javascript;base64,"+Buffer.from(tactics).toString('base64')+"'");}
 if(!enabled)s=s.replace('tickWellTactics(this, ai, E, dt)','new Set()');
 if(mirror){
  const a=s.indexOf('  _initAI() {'),b=s.indexOf('  // -------------------------------------------------------------- 工厂',a);
  assert.ok(a>=0&&b>a,'mirror initialization boundaries');
  s=s.slice(0,a)+swap(s.slice(a,b))+s.slice(b);
  const c=s.indexOf('  _tickAI(dt) {');s=s.slice(0,c)+swap(s.slice(c));
 }
 return (await import('data:text/javascript;base64,'+Buffer.from(imports(s)).toString('base64'))).Simulation;
};
const methods=['_aiDefenseCheck','_aiRepairCheck','_aiBuildPos','_makeAIBuilding'];
const originalRandom=Math.random;
const archetype=process.argv.find(a=>a.startsWith('--archetype='))?.split('=')[1]||'aggressive';
const difficulties=(process.argv.find(a=>a.startsWith('--difficulties='))?.split('=')[1]||'easy,normal,hard').split(',');
const fileStem=(process.argv.includes('--solo')?'solo-matches':'matches')+(archetype==='aggressive'?'':'-'+archetype);
const results=[];
const seeds=(process.argv.find(a=>a.startsWith('--seeds='))?.split('=')[1]||'17,73,211').split(',').map(Number);
const outDir=process.argv.find(a=>a.startsWith('--out='))?.slice(6)||'docs/ai-wells-15';
try{
 for(const enabled of (process.argv.includes('--single')?[true]:[false,true])){
  const Native=await load(enabled,false),Mirror=await load(enabled,true);
  for(const difficulty of (process.argv.includes('--single')?[process.argv.find(a=>a.startsWith('--difficulty='))?.split('=')[1]||'normal']:difficulties))for(const seed of (process.argv.includes('--single')?[Number(process.argv.find(a=>a.startsWith('--seed='))?.split('=')[1]||73)]:seeds)){
   let rng=seed;Math.random=()=>((rng=Math.imul(rng,1664525)+1013904223>>>0)/4294967296);
   const s=new Native();s.reset('SP01',{chapter:6,difficulty,archetype});s._rng=seed;
   const enemyAI=s._ai;Mirror.prototype._initAI.call(s);const playerAI=s._ai;s._ai=enemyAI;
   const events=[];let produced={P:0,E:0};const owners=new Map(),ever=new Map();
   const snapshot=()=>({wellOccupancy:s.wells.map((w,well)=>({well,owner:w.owner,combat:Object.fromEntries(['P','E'].map(side=>[side,s.units.filter(u=>u.side===side&&u.hp>0&&UNITS[u.type].role!=='econ'&&Math.hypot(u.x-w.x,u.z-w.z)<w.r+12).length]))})),harvested:{P:s.stats.P.harvested,E:s.stats.E.harvested},wellPh:{P:s.stats.P.wellPh,E:s.stats.E.wellPh},waves:{P:s.stats.P.waves,E:s.stats.E.waves},hq:Object.fromEntries(['P','E'].map(side=>[side,s.buildings.find(b=>b.side===side&&b.type==='hq')?.hp||0]))});
   s.on((type,p)=>{if(type==='aiAttack')events.push({type,side:s._ai===enemyAI?'E':'P',time:s.time,...snapshot()});if(type==='aiWell')events.push({type,...p,...snapshot()});
    if(type==='well'){
     const well=s.wells.findIndex(w=>w.x===p.x&&w.z===p.z),previous=owners.get(well),history=ever.get(well)||new Set();
     events.push({type:'capture',well,time:s.time,...p,...snapshot()});
     if(previous&&previous!==p.owner)events.push({type:'loss',well,side:previous,time:s.time,...snapshot()});
     if(history.has(p.owner)&&previous!==p.owner)events.push({type:'recaptured',well,side:p.owner,time:s.time,...snapshot()});
     history.add(p.owner);ever.set(well,history);owners.set(well,p.owner);
    }
   });
   if(!process.argv.includes('--solo'))s._tickAI=function(dt){
    Native.prototype._tickAI.call(this,dt);
    this._ai=playerAI;
    for(const name of methods)this[name]=Mirror.prototype[name];
    try{Mirror.prototype._tickAI.call(this,dt);}finally{this._ai=enemyAI;for(const name of methods)delete this[name];}
   };
   const samples=[],traces=[];
   const trace=()=>Object.fromEntries(['P','E'].map(side=>{
    const ai=side==='P'?playerAI:enemyAI,h=s.buildings.find(b=>b.side===side&&b.type==='hq');
    const combat=s.units.filter(u=>u.side===side&&u.hp>0&&UNITS[u.type].role!=='econ');
    const healthy=combat.filter(u=>u.order!=='manual'&&!(u.defendUntil>s.time)&&u.hp>=u.maxHp*.55);
    return [side,{hq:h?.hp||0,combat:combat.length,eligible:healthy.length,requiredReserve:Math.max(2,Math.min(4,Math.ceil(combat.length*.25))),homeEligible:h?healthy.filter(u=>Math.hypot(u.x-h.x,u.z-h.z)<32).length:0,visibleHQThreats:h?s.units.filter(u=>u.side!==side&&u.hp>0&&UNITS[u.type].role!=='econ'&&s.isTargetable(u)&&s._sideSees(side,u)&&Math.hypot(u.x-h.x,u.z-h.z)<38).length:0,tactics:JSON.parse(JSON.stringify(ai.wellTactics||null))}];
   }));
   for(let i=0;i<12000&&!s.ended;i++){
    s.tick(.05);
    if(process.argv.includes('--trace')&&i%100===99)traces.push({time:s.time,sides:trace()});
    if(process.argv.includes('--debug')&&i%400===399)console.log('DEBUG',s.time,playerAI.wellTactics,s.units.filter(u=>u.side==='P'&&u.type!=='worker').map(u=>[u.type,Math.round(u.x),Math.round(u.z),+(u.hp/u.maxHp).toFixed(2),u.order]));
    for(const side of ['P','E'])if(s.stats[side].wellPh>0&&!produced[side]){produced[side]=s.time;events.push({type:'production-start',side,time:s.time});}
    if(i%1200===1199)samples.push({time:s.time,units:Object.fromEntries(['P','E'].map(side=>[side,{workers:s.units.filter(u=>u.side===side&&u.hp>0&&UNITS[u.type].role==='econ').length,soldiers:s.units.filter(u=>u.side===side&&u.hp>0&&UNITS[u.type].role!=='econ').length,kills:s.stats[side].kills,losses:s.stats[side].losses}])),harvested:{P:s.stats.P.harvested,E:s.stats.E.harvested},hq:Object.fromEntries(['P','E'].map(side=>[side,s.buildings.find(b=>b.side===side&&b.type==='hq')?.hp||0]))});
    assert.ok(Object.values(s.res).every(r=>Object.values(r).every(v=>Number.isFinite(v)&&v>=-1e-6)));
   }
   const row={enabled,difficulty,seed,time:s.time,outcome:s.ended||'timeout',events,
    harvested:{P:s.stats.P.harvested,E:s.stats.E.harvested},wellPh:{P:s.stats.P.wellPh,E:s.stats.E.wellPh},
    waves:{P:s.stats.P.waves,E:s.stats.E.waves},defenses:{P:s.stats.P.defenses,E:s.stats.E.defenses},
    kills:{P:s.stats.P.kills,E:s.stats.E.kills},hq:Object.fromEntries(['P','E'].map(side=>[side,s.buildings.find(b=>b.side===side&&b.type==='hq')?.hp||0])),samples,...(process.argv.includes('--trace')?{traces}: {})};
   results.push(row);console.log(JSON.stringify({enabled,difficulty,seed,time:+s.time.toFixed(1),outcome:row.outcome,harvested:row.harvested,wellPh:row.wellPh,waves:row.waves,events:events.filter(e=>e.type!=='aiWell'||!['withdraw','secured'].includes(e.action)).map(e=>[e.side||e.owner,e.action||e.type,+e.time.toFixed(1)])}));
  }
 }
}finally{Math.random=originalRandom;}
const checkedSides=process.argv.includes('--solo')?['E']:['P','E'];
const coverage=Object.fromEntries(checkedSides.map(side=>[side,results.filter(r=>r.enabled&&r.events.some(e=>e.side===side&&['capture','scout','contest','recapture','guard'].includes(e.action))).map(r=>`${r.difficulty}/${r.seed}`)]));
const report={archetype,tacticsRef:tacticsRef||'working tree',baseline:'same source with tickWellTactics call disabled; legacy AI and economy preserved',sourceSHA256:createHash('sha256').update(raw).digest('hex'),tacticsSHA256:createHash('sha256').update(tacticsRaw).digest('hex'),mode:process.argv.includes('--solo')?'native E AI versus unattended P':'dual AI (test-only mirrored P controller)',dt:.05,limit:600,seeds:[...new Set(results.map(r=>r.seed))],difficulties:[...new Set(results.map(r=>r.difficulty))],coverage,results};
if(process.argv.includes('--write')){mkdirSync(outDir,{recursive:true});writeFileSync(`${outDir}/${fileStem}.json`,JSON.stringify(report,null,2)+'\n');}
for(const side of (process.argv.includes('--single')||process.argv.includes('--search')?[]:checkedSides))assert.ok(coverage[side].length>=2,`${side}: at least two autonomous strategy matches`);
console.log('PASS autonomous dispatch coverage',coverage);
