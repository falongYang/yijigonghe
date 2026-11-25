// Optional HTTP integration: reuse the project's existing local server.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser=await chromium.launch({headless:true,args:['--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>localStorage.setItem('ant_epoch_tut_v1','1'));
 await page.goto((process.env.GAME_URL || 'http://127.0.0.1:8000/')+'#auto?sp=SP01');
 await page.waitForFunction(()=>window.__ANT_EPOCH__?.game.running);
 const chapters=await page.evaluate(async()=>{
  const g=window.__ANT_EPOCH__.game,rows=[];
  const {serializeBattle,restoreBattle}=await import('/js/battle-save.js');
  for(let chapter=0;chapter<6;chapter++){
   // Same hook as the chapter menu, including main.js prepareBattle identity.
   g.ui.hooks.onStart('SP01',{mode:'campaign',chapter});g.paused=true;
   const s=g.sim,events=[];s.on((type,p)=>{if(p.seq)events.push({type,...p});});
   const first=s.battleId;
   if(chapter<2){const u=s.units.find(u=>u.side==='P'&&u.type==='worker'),b=s.buildings.find(b=>b.side==='P'&&b.type==='hq');Object.assign(u,{x:b.x,z:b.z,state:'return',carrying:chapter===0?1:100,carryRes:'bio'});s.tick(.01);}
   s.time=s.echo.at;s._tickEcho();
   const restored=restoreBattle(serializeBattle(s)),seq=restored.campaignRuntime.seq;restored._tickEcho();
   rows.push({chapter,main:s.objective.type,events:events.length,envelope:events.every(e=>e.battleId===first&&e.chapterId===`ch${chapter+1}`),echo:s.campaignRuntime.echo.status,
    recovered:restored.battleId===first&&restored.campaignRuntime.seq===seq,
    optional:s.campaignRuntime.objectives[s.campaignRuntime.definitions.optional[0].id].status});
   g.ui.hooks.onStart('SP01',{mode:'campaign',chapter});g.paused=true;
   rows.at(-1).retry=s.battleId!==first&&s.campaignRuntime.seq===0&&s.campaignRuntime.echo.status==='pending';
  }
  return rows;
 });
 for(const row of chapters){assert.equal(row.main,'destroy');assert.ok(row.events>0&&row.envelope&&row.recovered&&row.retry);assert.equal(row.echo,'applied');if([0,1,4].includes(row.chapter))assert.equal(row.optional,'succeeded');}
 const legacy=readFileSync('tests/fixtures/campaign-18/v1-destroy.json','utf8');
 const migration=await page.evaluate(async text=>{const {restoreBattle,serializeBattle}=await import('/js/battle-save.js');const s=restoreBattle(text),id=s.battleId;const r=restoreBattle(serializeBattle(s));return {source:r.campaignRuntime.source,status:Object.values(r.campaignRuntime.objectives).map(p=>p.status),sameId:r.battleId===id};},legacy);
 assert.equal(migration.source,'legacy');assert.ok(migration.status.every(s=>s==='unknown'));assert.ok(migration.sameId);assert.deepEqual(errors,[]);
 console.log(JSON.stringify({chapters,migration,errors},null,2));
} finally { await browser.close(); }
