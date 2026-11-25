import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
const out='docs/qa-12-f';mkdirSync(out,{recursive:true});
const loadingOnly=process.argv.includes('--loading-only');
const b=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});const results=[];
try{
for(const [width,height]of (loadingOnly?[]:[[1440,900],[844,390]])){
 const p=await b.newPage({viewport:{width,height}}),errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await p.addInitScript(()=>localStorage.setItem('ant_epoch_tut_v1','1'));await p.goto('http://127.0.0.1:8000/#auto?sp=SP01&m=skirmish&c=6');await p.waitForFunction(()=>window.__ANT_EPOCH__?.game.running);
 await p.evaluate(()=>{const g=window.__ANT_EPOCH__.game,{sim:s,world:w}=g;g.paused=true;w.intro=null;document.querySelector('#map-brief')?.classList.add('hidden');
  for(const [i,type]of ['s2','s3','aA','uA','sA'].entries()){const u=s._makeUnit('P',type,(i-2)*7,35+(i%2)*7);u.state='hold';u.holdX=u.x;u.holdZ=u.z;}
  s._updateVision();w.cam.tx=0;w.cam.tz=40;s._reviewScene=s.sceneInfo();
 });
 for(const view of ['standard','overhead','low'])for(const night of [false,true])for(const mist of [false,true]){
  const metrics=await p.evaluate(({view,night,mist})=>{
   const g=window.__ANT_EPOCH__.game,{sim:s,world:w,ui}=g;
   const day=night?{intensity:.38,sun:0x8fa8e0,ambient:0x37405e,sky:0x0c1226,fog:0x2b3550,label:'夜幕'}:{intensity:1,sun:0xfff2d0,ambient:0x9aa6a2,sky:0x7fb6d8,fog:0xc8d2cc,label:'正昼'};
   s.sceneInfo=()=>({...s._reviewScene,day});s.weather={...s.weather,id:mist?'mist':'clear',name:mist?'薄雾':'晴空',visionMul:mist?.7:1,hitMul:mist?.9:1};
   w._scenePoll=0;w.syncFrame(s,false);w._tickDayNight(0);w._tickWeatherFx(5);w.syncFrame(s,false);
   const label={standard:'标准',overhead:'俯瞰',low:'低角'}[view];g.paused=false;
   for(let i=0;i<3&&document.getElementById('camera-view-label').textContent!==label;i++)document.getElementById('btn-camera-view').click();
   g.paused=true;ui.refresh();
   const rgb=color=>color.match(/[\d.]+/g).map(Number);
   const lum=values=>values.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
   const fg=rgb(getComputedStyle(document.getElementById('res-bio')).color),raw=rgb(getComputedStyle(document.querySelector('.res-chip')).backgroundColor),alpha=raw[3]??1,bg=raw.map(v=>v*alpha+255*(1-alpha));
   return {view,night,mist,resourceContrast:(lum(fg)+.05)/(lum(bg)+.05),dayFactor:w.dayFactor,hiddenEnemies:s.units.filter(u=>u.side==='E'&&!u.visible).every(u=>!w.unitMeshes.get(u.id)?.group.visible),cameraName:document.getElementById('camera-view-label').textContent};
  },{view,night,mist});
  assert.ok(metrics.resourceContrast>=4.5);assert.ok(metrics.hiddenEnemies);await p.waitForTimeout(900);
  assert.equal(metrics.cameraName,{standard:'标准',overhead:'俯瞰',low:'低角'}[view]);
  const marker=await p.evaluate(()=>{const {world:w}=window.__ANT_EPOCH__.game;return [...w.unitMeshes.values()].filter(m=>m.group.visible).map(m=>{const d=w.camera.position.distanceTo(m.group.position),px=w.canvas.clientHeight/(2*Math.tan(w.camera.fov*Math.PI/360)*d);return {glyphPixels:1.9*m.factionRing.scale.x*px,linePixels:.6*m.factionRing.scale.x*px};});});
  assert.ok(marker.every(m=>m.glyphPixels>=7.9&&m.linePixels>=1.5));
  await p.screenshot({path:`${out}/${width}-${view}-${night?'night':'day'}-${mist?'mist':'clear'}.png`});results.push({width,height,...metrics,marker});console.log('PASS matrix',width,view,night,mist);
 }
 assert.deepEqual(errors,[]);await p.close();
}
const p=await b.newPage({viewport:{width:844,height:390}});await p.route('**/js/world.js',route=>route.abort());await p.goto('http://127.0.0.1:8000/');await p.waitForSelector('#boot-error:not(.hidden)');
assert.equal(await p.locator('#boot-retry').isVisible(),true);assert.equal(await p.locator('#boot-menu').isVisible(),true);await p.screenshot({path:`${out}/844-loading-error.png`});
await p.unroute('**/js/world.js');await p.click('#boot-retry');await p.waitForSelector('#start:not(.hidden)');await p.waitForFunction(()=>document.getElementById('boot-loading').classList.contains('hidden'));results.push({loadingFailureAndRetry:true});console.log('PASS loading failure and retry');await p.close();
}finally{await b.close();writeFileSync(`${out}/${loadingOnly?'boot-results':'matrix-results'}.json`,JSON.stringify(results,null,2));}
