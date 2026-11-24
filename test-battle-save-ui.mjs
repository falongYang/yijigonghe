import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch({headless:true,args:['--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
 const page = await browser.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>localStorage.setItem('ant_epoch_tut_v1','1'));
 await page.goto('http://localhost:8000/#auto?sp=SP01');
 await page.waitForFunction(()=>window.__ANT_EPOCH__?.game.running);
 await page.evaluate(()=>document.getElementById('map-brief')?.classList.add('hidden'));
 await page.locator('#btn-menu').click();
 const before=await page.evaluate(()=>({time:window.__ANT_EPOCH__.game.sim.time,id:window.__ANT_EPOCH__.game.sim.battleId}));
 await page.locator('#pause-save').click();
 await page.locator('#pause-menu').click();
 await page.locator('#btn-continue').click();
 await page.waitForFunction(()=>window.__ANT_EPOCH__?.game.running && window.__ANT_EPOCH__.game.paused);
 assert.deepEqual(await page.evaluate(()=>({time:window.__ANT_EPOCH__.game.sim.time,id:window.__ANT_EPOCH__.game.sim.battleId})),before);
 assert.equal(await page.evaluate(()=>window.__ANT_EPOCH__.game.ui.sim===window.__ANT_EPOCH__.game.sim),true);
 await page.locator('#pause-resume').click();
 await page.waitForFunction(t=>window.__ANT_EPOCH__.game.sim.time>t,before.time);
 const result=await page.evaluate(async()=>{
  const {Profile}=await import('/js/profile.js'); const s=window.__ANT_EPOCH__.game.sim;
  const n=Profile.get().games;
  Profile.record({win:true,settlementId:s.settlementId});
  Profile.record({win:true,settlementId:s.settlementId});
  return Profile.get().games-n;
 }); assert.equal(result,1);
 await page.locator('#btn-menu').click();
 const saved=await page.evaluate(()=>localStorage.getItem('yijigonghe.battle.v1'));
 await page.evaluate(()=>{window.originalSet=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new Error('denied');};});
 await page.locator('#pause-save').click();
 assert.equal(await page.evaluate(()=>localStorage.getItem('yijigonghe.battle.v1')),saved);
 assert.ok((await page.locator('body').textContent()).includes('本机存储被拒绝'));
 await page.evaluate(()=>{Storage.prototype.setItem=window.originalSet;localStorage.setItem('yijigonghe.battle.v1','bad');});
 await page.locator('#pause-menu').click(); await page.locator('#btn-continue').click();
 assert.ok((await page.locator('body').textContent()).includes('存档损坏'));
 assert.equal(await page.evaluate(()=>window.__ANT_EPOCH__.game.running),false);
 assert.deepEqual(errors,[]); console.log('PASS clickable save/menu/restore/resume and settlement deduplication');
} finally {await browser.close();}
