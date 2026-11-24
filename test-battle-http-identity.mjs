import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
const browser = await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
 const context=await browser.newContext(); let baseline=true;
 // Serve local product bytes under a non-localhost HTTP origin, without DNS/proxy dependencies.
 await context.route('http://battle-save.test/**',async route=>{
  const url=new URL(route.request().url());
  const response=await fetch('http://127.0.0.1:8000'+url.pathname+url.search);
  const body=baseline && url.pathname==='/js/main.js'
   ? execFileSync('git',['show','0a9c854:MVP_Web/js/main.js']) : Buffer.from(await response.arrayBuffer());
  await route.fulfill({status:response.status,headers:{'content-type':response.headers.get('content-type')||'text/plain'},body});
 });
 const page=await context.newPage(); const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>localStorage.setItem('ant_epoch_tut_v1','1'));
 await page.goto('http://battle-save.test/#auto?sp=SP01');
 await page.waitForFunction(()=>window.__ANT_EPOCH__);
 await page.waitForFunction(()=>document.querySelector('#boot-error') || window.__ANT_EPOCH__);
 await page.waitForTimeout(500);
 assert.equal(await page.evaluate(()=>isSecureContext),false);
 assert.equal(await page.evaluate(()=>typeof crypto.randomUUID),'undefined');
 assert.ok(errors.some(e=>e.includes('randomUUID')),JSON.stringify(errors));
 console.log('PASS reproduced original HTTP start failure');
 baseline=false;errors.length=0;
 await page.reload(); await page.waitForFunction(()=>window.__ANT_EPOCH__?.game.running);
 const first=await page.evaluate(()=>window.__ANT_EPOCH__.game.sim.battleId);assert.ok(first);
 await page.evaluate(async()=>{
  const g=window.__ANT_EPOCH__.game;g.paused=true;
  delete g.sim.battleId;delete g.sim.settlementId;
  const {saveBattle}=await import('/js/battle-save.js');saveBattle(g.sim);
 });
 await page.goto('http://battle-save.test/#continue'); await page.reload();
 await page.waitForFunction(()=>window.__ANT_EPOCH__?.game.running && window.__ANT_EPOCH__.game.paused);
 const migrated=await page.evaluate(()=>({id:window.__ANT_EPOCH__.game.sim.battleId,settlement:window.__ANT_EPOCH__.game.sim.settlementId}));
 assert.ok(migrated.id);assert.equal(migrated.settlement,migrated.id+':end');assert.notEqual(first,migrated.id);
 await page.goto('http://battle-save.test/#continue');await page.reload();
 await page.waitForFunction(()=>window.__ANT_EPOCH__?.game.running);
 assert.equal(await page.evaluate(()=>window.__ANT_EPOCH__.game.sim.battleId),migrated.id);
 const unique=await page.evaluate(async()=>{const {createBattleId}=await import('/js/battle-identity.js');return new Set(Array.from({length:1000},()=>createBattleId())).size;});
 assert.equal(unique,1000);assert.deepEqual(errors,[]);
 console.log('PASS insecure HTTP new battle, legacy migration, stable reload and 1000 distinct identities');
} finally {await browser.close();}
