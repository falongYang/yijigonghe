// Test-only mirror of the existing E strategic controller; no P automation ships in game.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {UNITS} from './MVP_Web/js/rts.js';
const tacticsRaw=readFileSync(new URL('./MVP_Web/js/ai-wells.js',import.meta.url));
const raw=readFileSync(new URL('./MVP_Web/js/sim.js',import.meta.url),'utf8');
const imports=s=>s.replace(/from '(.+?)'/g,(_,p)=>`from '${new URL(p,new URL('./MVP_Web/js/sim.js',import.meta.url)).href}'`);
const swap=s=>s.replace(/SIDES\.(PLAYER|ENEMY)|\.(P|E)\b|\b(PLAYER_BASE|ENEMY_BASE)\b/g,(all,side,res,base)=>side?`SIDES.${side==='PLAYER'?'ENEMY':'PLAYER'}`:res?`.${res==='P'?'E':'P'}`:base==='PLAYER_BASE'?'ENEMY_BASE':'PLAYER_BASE');
const load=async(enabled,mirror)=>{
 let s=raw;if(!enabled)s=s.replace('tickWellTactics(this, ai, E, dt)','new Set()');
 if(mirror){
  const a=s.indexOf('  _initAI() {'),b=s.indexOf('  // -------------------------------------------------------------- 工厂',a);
  s=s.slice(0,a)+swap(s.slice(a,b))+s.slice(b);
  const c=s.indexOf('  _tickAI(dt) {');s=s.slice(0,c)+swap(s.slice(c));
 }
 return (await import('data:text/javascript;base64,'+Buffer.from(imports(s)).toString('base64'))).Simulation;
};
const methods=['_aiDefenseCheck','_aiRepairCheck','_aiBuildPos','_makeAIBuilding'];
const originalRandom=Math.random;
const archetype=process.argv.find(a=>a.startsWith('--archetype='))?.split('=')[1]||'aggressive';
const fileStem=(process.argv.includes('--solo')?'solo-matches':'matches')+(archetype==='aggressive'?'':'-'+archetype);
const results=[];
try{
 for(const enabled of (process.argv.includes('--single')?[true]:[false,true])){
  const Native=await load(enabled,false),Mirror=await load(enabled,true);
  for(const difficulty of (process.argv.includes('--single')?[process.argv.find(a=>a.startsWith('--difficulty='))?.split('=')[1]||'normal']:['easy','normal','hard']))for(const seed of (process.argv.includes('--single')?[Number(process.argv.find(a=>a.startsWith('--seed='))?.split('=')[1]||73)]:[17,73,211])){
   let rng=seed;Math.random=()=>((rng=Math.imul(rng,1664525)+1013904223>>>0)/4294967296);
   const s=new Native();s.reset('SP01',{chapter:6,difficulty,archetype});s._rng=seed;
   const enemyAI=s._ai;Mirror.prototype._initAI.call(s);const playerAI=s._ai;s._ai=enemyAI;
   const events=[];let produced={P:0,E:0},lastOwner=null;const ever=new Set();
   s.on((type,p)=>{if(type==='aiWell')events.push({type,...p});
    if(type==='well'){
     events.push({type:'capture',time:s.time,...p});
     if(lastOwner&&lastOwner!==p.owner)events.push({type:'loss',side:lastOwner,time:s.time});
     if(ever.has(p.owner))events.push({type:'recaptured',side:p.owner,time:s.time});
     ever.add(p.owner);lastOwner=p.owner;
    }
   });
   if(!process.argv.includes('--solo'))s._tickAI=function(dt){
    Native.prototype._tickAI.call(this,dt);
    this._ai=playerAI;
    for(const name of methods)this[name]=Mirror.prototype[name];
    try{Mirror.prototype._tickAI.call(this,dt);}finally{this._ai=enemyAI;for(const name of methods)delete this[name];}
   };
   const samples=[];
   for(let i=0;i<12000&&!s.ended;i++){
    s.tick(.05);
    if(process.argv.includes('--debug')&&i%400===399)console.log('DEBUG',s.time,playerAI.wellTactics,s.units.filter(u=>u.side==='P'&&u.type!=='worker').map(u=>[u.type,Math.round(u.x),Math.round(u.z),+(u.hp/u.maxHp).toFixed(2),u.order]));
    for(const side of ['P','E'])if(s.stats[side].wellPh>0&&!produced[side]){produced[side]=s.time;events.push({type:'production-start',side,time:s.time});}
    if(i%1200===1199)samples.push({time:s.time,units:Object.fromEntries(['P','E'].map(side=>[side,{workers:s.units.filter(u=>u.side===side&&u.hp>0&&UNITS[u.type].role==='econ').length,soldiers:s.units.filter(u=>u.side===side&&u.hp>0&&UNITS[u.type].role!=='econ').length,kills:s.stats[side].kills,losses:s.stats[side].losses}])),harvested:{P:s.stats.P.harvested,E:s.stats.E.harvested},hq:Object.fromEntries(['P','E'].map(side=>[side,s.buildings.find(b=>b.side===side&&b.type==='hq')?.hp||0]))});
    assert.ok(Object.values(s.res).every(r=>Object.values(r).every(v=>Number.isFinite(v)&&v>=-1e-6)));
   }
   const row={enabled,difficulty,seed,time:s.time,outcome:s.ended||'timeout',events,
    harvested:{P:s.stats.P.harvested,E:s.stats.E.harvested},wellPh:{P:s.stats.P.wellPh,E:s.stats.E.wellPh},
    waves:{P:s.stats.P.waves,E:s.stats.E.waves},defenses:{P:s.stats.P.defenses,E:s.stats.E.defenses},
    kills:{P:s.stats.P.kills,E:s.stats.E.kills},hq:Object.fromEntries(['P','E'].map(side=>[side,s.buildings.find(b=>b.side===side&&b.type==='hq')?.hp||0])),samples};
   results.push(row);console.log(JSON.stringify({enabled,difficulty,seed,time:+s.time.toFixed(1),outcome:row.outcome,harvested:row.harvested,wellPh:row.wellPh,waves:row.waves,events:events.filter(e=>e.type!=='aiWell'||!['withdraw','secured'].includes(e.action)).map(e=>[e.side||e.owner,e.action||e.type,+e.time.toFixed(1)])}));
  }
 }
}finally{Math.random=originalRandom;}
const checkedSides=process.argv.includes('--solo')?['E']:['P','E'];
const coverage=Object.fromEntries(checkedSides.map(side=>[side,results.filter(r=>r.enabled&&r.events.some(e=>e.side===side&&['capture','scout','contest','recapture','guard'].includes(e.action))).map(r=>`${r.difficulty}/${r.seed}`)]));
const report={archetype,baseline:'same source with tickWellTactics call disabled; legacy AI and economy preserved',sourceSHA256:createHash('sha256').update(raw).digest('hex'),tacticsSHA256:createHash('sha256').update(tacticsRaw).digest('hex'),mode:process.argv.includes('--solo')?'native E AI versus unattended P':'dual AI (test-only mirrored P controller)',dt:.05,limit:600,seeds:[17,73,211],coverage,results};
if(process.argv.includes('--write')){mkdirSync('docs/ai-wells-14',{recursive:true});writeFileSync(`docs/ai-wells-14/${fileStem}.json`,JSON.stringify(report,null,2)+'\n');}
for(const side of (process.argv.includes('--single')?[]:checkedSides))assert.ok(coverage[side].length>=2,`${side}: at least two autonomous strategy matches`);
console.log('PASS autonomous dispatch coverage',coverage);
