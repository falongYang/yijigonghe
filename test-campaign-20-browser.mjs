import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {chromium} from 'playwright';
const out='docs/campaign-20';mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const evidence=[];
try {
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{localStorage.setItem('ant_epoch_tut_v1','1');localStorage.setItem('ant_epoch_campaign_v1','6');});
 await page.goto('http://127.0.0.1:8000/');
 await page.waitForFunction(()=>window.__ANT_EPOCH__?.game?.ui,{},{timeout:30000});
 const key=await page.evaluate(async()=> (await import('/js/rts.js')).CAMPAIGN_SAVE_KEY);
 await page.evaluate(k=>localStorage.setItem(k,'6'),key);
 await page.reload();await page.waitForFunction(()=>window.__ANT_EPOCH__?.game?.ui,{},{timeout:30000});
 await page.locator('[data-mode="campaign"]').click();
 await page.waitForTimeout(600);await page.screenshot({path:out+'/desktop-chapters.png'});
 for(let chapter=0;chapter<6;chapter++) {
  if(chapter) {await page.evaluate(()=>window.__ANT_EPOCH__.game.ui.hooks.onMenu());await page.locator('[data-mode="campaign"]').click();}
  await page.evaluate(i=>{const ui=window.__ANT_EPOCH__.game.ui;ui.selectChapter(i);ui._picked='SP01';document.querySelector('#btn-start').disabled=false;},chapter);
  await page.locator('#btn-start').click();
  await page.waitForFunction(()=>window.__ANT_EPOCH__.game.running,{},{timeout:30000});
  await page.evaluate(()=>{const g=window.__ANT_EPOCH__.game;g.paused=true;document.querySelector('#map-brief')?.classList.add('hidden');});
  const row=await page.evaluate(()=>{const g=window.__ANT_EPOCH__.game,s=g.sim;return {chapter:s.chapter,hud:document.querySelector('#mission').textContent,optional:s.campaignRuntime.definitions.optional[0].label,main:s.objective.type};});
  assert.equal(row.chapter,chapter);assert.equal(row.main,'destroy');assert.ok(row.hud.includes(row.optional));evidence.push(row);
  await page.evaluate(()=>{document.querySelector('#toast').classList.remove('show');});await page.screenshot({path:out+`/desktop-ch${chapter+1}.png`});
  const completed=await page.evaluate(chapter=>{
   const g=window.__ANT_EPOCH__.game,s=g.sim;
   if(chapter<2){const u=s.units.find(u=>u.side==='P'&&u.type==='worker'),b=s.buildings.find(b=>b.side==='P'&&b.type==='hq');Object.assign(u,{x:b.x,z:b.z,state:'return',carrying:chapter===0?1:100,carryRes:'bio'});s.tick(.01);}
   if(chapter===2){const b=s._makeBuilding('E','tower',60,0,true);s._dealDamage({side:'P'},b,1e7,b.x,b.z,false,'bite');s._reap();}
   if(chapter===3){const b=s._makeBuilding('P','tech',0,40,true);for(let i=1;i<=3;i++){s.res.P.bio=100000;s.research(b.id);s.tick(12);}}
   if(chapter===4){s.time=s.echo.at;s._tickEcho();}
   if(chapter===5){const q=s.ridgeZones[0],u=s.units.find(u=>u.side==='P'),b=s.buildings.find(b=>b.side==='E'&&b.type==='hq');s.resonance={bonus:.1};q.resonant=true;u.x=q.x;u.z=q.z;s._dealDamage(u,b,1,u.x,u.z,false,'bite');}
   s.buildings=s.buildings.filter(b=>!(b.side==='E'&&b.type==='hq'));s._checkEnd();
   return {status:s.campaignRuntime.objectives[s.campaignRuntime.definitions.optional[0].id].status,text:document.querySelector('#end-campaign').textContent};
  },chapter);
  assert.equal(completed.status,'succeeded');assert.match(completed.text,/支线完成/);evidence.at(-1).completed=completed.status;

 }
 // Real terminal hook, not a synthetic UI-only completion.
 await page.evaluate(()=>{const g=window.__ANT_EPOCH__.game;g.ui.hooks.onStart('SP01',{mode:'campaign',chapter:5});g.paused=true;const s=g.sim;s.buildings=s.buildings.filter(b=>!(b.side==='E'&&b.type==='hq'));s._checkEnd();g.ui.refresh();});
 await page.locator('#end:not(.hidden)').waitFor();
 assert.match(await page.locator('#end-campaign').innerText(),/回响未触发/);
 assert.match(await page.locator('#end-desc').innerText(),/六章战役通关/);
 assert.equal(await page.evaluate(async()=>{const g=window.__ANT_EPOCH__.game,{CAMPAIGN_SAVE_KEY}=await import('/js/rts.js');localStorage.setItem(CAMPAIGN_SAVE_KEY,'7');g.ui._saveCampaign(2);return localStorage.getItem(CAMPAIGN_SAVE_KEY);}), '7');
 assert.doesNotMatch(await page.locator('#end').innerText(),/第七|第7/);
 await page.screenshot({path:out+'/desktop-early-win.png'});
 // Reopen/recover frozen result repeatedly, retaining settlement identity.
 const duplicate=await page.evaluate(async()=>{const g=window.__ANT_EPOCH__.game,{Profile}=await import('/js/profile.js'),{serializeBattle,restoreBattle}=await import('/js/battle-save.js');const before=Profile.get().games;g.ui.sim=restoreBattle(serializeBattle(g.sim));g.ui.showEnd({type:'win'});g.ui.showEnd({type:'win'});g.ui.sim=g.sim;return {before,after:Profile.get().games};});
 assert.equal(duplicate.after,duplicate.before);
 // Separate profile and unlock failures; retries are visible and idempotent.
 for(const failure of ['ant_epoch_profile_v1',key]) {
  await page.evaluate(async k=>{const g=window.__ANT_EPOCH__.game,{CAMPAIGN_SAVE_KEY}=await import('/js/rts.js');localStorage.setItem(CAMPAIGN_SAVE_KEY,'1');g.ui._campaignProgress=1;g.ui.hooks.onStart('SP01',{mode:'campaign',chapter:1});g.paused=true;window.originalSet=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key===k)throw Error('blocked test');return window.originalSet.call(this,key,value);};g.sim.buildings=g.sim.buildings.filter(b=>!(b.side==='E'&&b.type==='hq'));g.sim._checkEnd();},failure);
  assert.match(await page.locator('#end-profile').innerText(),/未持久化/);
  await page.screenshot({path:out+`/${failure===key?'unlock':'profile'}-failure.png`});
  await page.evaluate(()=>{Storage.prototype.setItem=window.originalSet;});
  await page.locator('#end-save-retry').click();
  assert.match(await page.locator('#end-profile').innerText(),/已保存/);
  assert.equal(await page.locator('#end-save-retry').count(),0);assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),'3');
 }
 // Completed side quest remains complete in defeat, through an actual delivery.
 await page.evaluate(()=>{const g=window.__ANT_EPOCH__.game;g.ui.hooks.onStart('SP01',{mode:'campaign',chapter:0});g.paused=true;const s=g.sim,u=s.units.find(u=>u.side==='P'&&u.type==='worker'),b=s.buildings.find(b=>b.side==='P'&&b.type==='hq');Object.assign(u,{x:b.x,z:b.z,state:'return',carrying:1,carryRes:'bio'});s.tick(.01);s.buildings=s.buildings.filter(b=>!(b.side==='P'&&b.type==='hq'));s._checkEnd();});
 assert.match(await page.locator('#end-campaign').innerText(),/支线完成/);
 assert.match(await page.locator('#end-campaign').innerText(),/本章战败/);
 await page.screenshot({path:out+'/desktop-defeat-completed.png'});
 // Imported v1 runtime renders unknown, without inferring from existing counters.
 await page.evaluate(async raw=>{const g=window.__ANT_EPOCH__.game,{restoreBattle}=await import('/js/battle-save.js');g.ui.sim=restoreBattle(raw);g.ui.showMission();g.ui.showEnd({type:'lose'});},readFileSync('tests/fixtures/campaign-18/v1-destroy.json','utf8'));
 assert.match(await page.locator('#end-campaign').innerText(),/未记录/);
 await page.screenshot({path:out+'/desktop-legacy.png'});
 for(const viewport of [{width:844,height:390},{width:390,height:844}]) {
  await page.setViewportSize(viewport);
  await page.evaluate(()=>{const g=window.__ANT_EPOCH__.game;g.ui.sim=g.sim;g.ui.hooks.onStart('SP01',{mode:'campaign',chapter:4});g.paused=true;g.sim.time=95;g.sim._tickEcho();g.ui.refresh();document.querySelector('#map-brief')?.classList.add('hidden');});
  await page.waitForTimeout(250);
  const hud=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth,goal:document.querySelector('#mission-prog').textContent}));
  assert.equal(hud.overflow,false);
  if(viewport.width===390) {assert.ok(await page.locator('#compact-pause').isVisible());await page.locator('#compact-build').click();assert.ok(await page.locator('#build-panel').isVisible());await page.locator('#build-panel .compact-close').click();}
assert.match(hud.goal,/支线完成/);
  await page.screenshot({path:out+`/narrow-${viewport.width}-hud.png`});
  await page.evaluate(()=>{const g=window.__ANT_EPOCH__.game;g.sim.buildings=g.sim.buildings.filter(b=>!(b.side==='E'&&b.type==='hq'));g.sim._checkEnd();});
  const modal=await page.evaluate(()=>{const e=document.querySelector('#end .end-inner'),r=e.getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,inside:r.left>=0&&r.right<=innerWidth,hit:document.elementFromPoint(5,innerHeight/2)?.id};});
  assert.equal(modal.overflow,false);assert.equal(modal.inside,true);assert.equal(modal.hit,'end');
  const paused=await page.evaluate(()=>window.__ANT_EPOCH__.game.paused);await page.keyboard.press('p');assert.equal(await page.evaluate(()=>window.__ANT_EPOCH__.game.paused),paused);
  await page.keyboard.press('Tab');assert.ok(await page.evaluate(()=>document.querySelector('#end').contains(document.activeElement)));
  await page.screenshot({path:out+`/narrow-${viewport.width}-result.png`});
 }
 assert.deepEqual(errors,[]);
 writeFileSync(out+'/browser-results.json',JSON.stringify({chapters:evidence,duplicate,viewports:[1440,844,390],errors},null,2));
 console.log('Campaign M3 browser checks passed');
} finally {await browser.close();}
