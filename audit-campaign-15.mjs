// Read-only audit of existing campaign contracts. Controlled end-condition probes
// are kept separate from the natural AI match evidence.
import assert from 'node:assert/strict';
import {writeFileSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Simulation} from './MVP_Web/js/sim.js';
import {CAMPAIGN} from './MVP_Web/js/rts.js';
import {victoryReason} from './MVP_Web/js/battle-report.js';
const make=chapter=>{const s=new Simulation();s.reset('SP01',{mode:'campaign',chapter,difficulty:'normal'});s._rng=17;return s;};
const rows=[];
for(let chapter=0;chapter<6;chapter++){
 const s=make(chapter),ch=CAMPAIGN[chapter];
 assert.equal(s.objective.type,'destroy');assert.equal(s.era.P,0);assert.equal(s.era.E,chapter);
 const base={chapter:chapter+1,name:ch.name,narrativeObjective:ch.objective,objective:s.objective,archetype:s.archetype.id,era:{...s.era},map:s.map.name,echo:ch.echo,weather:s.weather.id,weatherTimeline:s.weatherTimeline,sceneEvents:s.sceneEvents,dynamics:s.dynamics,staticHazards:s.terrainHazards};
 const outcomes={};
 for(const remove of ['P','E','both']){
  const a=make(chapter),events=[];a.on((t,p)=>{if(t==='end')events.push(p);});
  a.buildings=a.buildings.filter(b=>b.type!=='hq'||(remove!=='both'&&b.side!==remove));a._checkEnd();
  assert.equal(a.ended,remove==='P'?'lose':'win');assert.equal(events.length,1);a._checkEnd();assert.equal(events.length,1);
  outcomes[remove]={payload:events[0],explanation:victoryReason(events[0],a.objective)};
 }
 const e=make(chapter),echoEvents=[];e.on((t,p)=>{if(t==='echo')echoEvents.push(p);});
 for(const n of e.nodes)n.amount=0;
 const before={...e.res.P};e.time=ch.echo.at-.05;e._tickEcho();assert.equal(e.echoFired,false);
 e.time=ch.echo.at;e._tickEcho();e._tickEcho();assert.equal(echoEvents.length,1);
 const echoObserved={event:echoEvents[0],resourceDelta:Object.fromEntries(Object.keys(before).map(k=>[k,e.res.P[k]-before[k]])),nodesRefilled:e.nodes.every(n=>n.amount===n.max),hazards:e.hazards.map(h=>({...h})),timeline:e.battleTimeline(),summary:e.battleSummary()};
 if(ch.echo.type==='boon'){assert.ok(echoObserved.nodesRefilled);assert.equal(echoObserved.resourceDelta.ph,0);}
 if(ch.echo.type==='surge'){assert.equal(echoObserved.resourceDelta.ph,40);assert.equal(echoObserved.resourceDelta.bio,120);}
 if(ch.echo.type==='storm')assert.equal(echoObserved.hazards.length,4);
 rows.push({...base,outcomes,echoObserved});
}
const files=['rts.js','sim.js','main.js','ui.js','maps.js','battle-report.js','profile.js'];
const report={kind:'read-only campaign audit; controlled contract probes, not natural matches',sourceSHA256:Object.fromEntries(files.map(f=>[f,createHash('sha256').update(readFileSync('MVP_Web/js/'+f)).digest('hex')])),rows};
if(process.argv.includes('--write'))writeFileSync('docs/ai-wells-15/campaign-audit.json',JSON.stringify(report,null,2)+'\n');
console.log('PASS six chapters: default objectives, starting eras, victory/loss/double-HQ priority, one-shot echo and actual resource/hazard effects');
