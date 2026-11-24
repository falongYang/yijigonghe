import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync,writeFileSync } from 'node:fs';
const out='docs/qa-12-d';mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const results=[];
try {
for(const [width,height] of [[1440,900],[844,390]]) {
  const page=await browser.newPage({viewport:{width,height}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.addInitScript(()=>localStorage.setItem('ant_epoch_tut_v1','1'));
  await page.goto('http://127.0.0.1:8000/#auto?sp=SP01&m=skirmish&c=6');await page.waitForFunction(()=>window.__ANT_EPOCH__?.game.running);
  const data=await page.evaluate(async()=>{
    const {UNITS}=await import('./js/rts.js');const g=window.__ANT_EPOCH__.game,{sim:s,world:w}=g;
    g.paused=true;w.intro=null;document.querySelector('#map-brief')?.classList.add('hidden');
    const base=structuredClone(s.units[0]);
    for(const [,m]of w.unitMeshes)w._disposeUnitMesh(m);w.unitMeshes.clear();w.pickables=w.pickables.filter(o=>o.userData.kind!=='unit');
    s.units=[];s.selected.clear();s.selectedBuilding=null;
    const cases=[['worker',{state:'harvest'}],['worker',{state:'return',carrying:15}],['s2',{state:'attack',strike:{remaining:.1},flash:.1}],['s2',{state:'attack',feel:{recoil:.8}}],['s3',{state:'attack',strike:{remaining:.1},stunT:1,moving:true}],['worker',{state:'repair'}]];
    for(const [i,[type,extra]]of cases.entries()) {
      const spec=UNITS[type];s.units.push({...structuredClone(base),...spec,id:2000+i,type,side:'P',maxHp:spec.hp,hp:spec.hp,
        x:(i%3-1)*15,z:34+Math.floor(i/3)*12,moving:false,carrying:0,state:'idle',posture:'idle',heading:0,visible:true,
        feel:{facing:0,gait:0,step:0,recoil:0,windup:0},...extra});
    }
    const hq=s.buildings.find(b=>b.type==='hq'&&b.side==='P');
    const site={...structuredClone(hq),id:2999,type:'nursery',x:-25,z:40,state:'constructing',buildProg:.4};s.buildings.push(site);
    w._frameDt=.016;w.syncFrame(s,false);for(const [,m]of w.unitMeshes)m.spawnAt=w.time-2;
    w.cam.tx=0;w.cam.tz=38;w.setViewPreset('standard');w.cam.dist=85;w._camT.dist=85;w.syncFrame(s,false);
    return {motions:s.units.map(u=>{const m=w.unitMeshes.get(u.id);return {id:u.id,type:u.type,action:m.motion.action,attack:m.motion.attack,work:m.motion.work,stride:m.body.material.userData.locomotion.antStride.value};}),constructionScale:w.buildingMeshes.get(2999).mesh.scale.y};
  });
  assert.deepEqual(data.motions.map(m=>m.action),['harvest','carry','attack','attack','stunned','build']);
  assert.equal(data.motions[1].work,0);assert.ok(data.motions[2].attack<0);assert.ok(data.motions[3].attack>0);assert.equal(data.motions[4].stride,0);
  assert.ok(data.constructionScale>.4&&data.constructionScale<.5);
  await page.waitForTimeout(500);await page.screenshot({path:`${out}/${width}-actions.png`});
  const frozen=await page.evaluate(()=>{
    const {sim:s,world:w}=window.__ANT_EPOCH__.game;
    const snapshot=()=>[...w.unitMeshes].map(([id,m])=>[id,...m.group.position.toArray(),...m.body.position.toArray(),...m.body.rotation.toArray(),...m.body.scale.toArray(),...Object.values(m.body.material.userData.locomotion).flatMap(u=>u.value?.toArray?u.value.toArray():u.value)]);
    const before=snapshot(),fx=w.fx.length;
    for(let i=0;i<30;i++){w.syncFrame(s,true);w.update(0,.016);}
    return {before,after:snapshot(),fxBefore:fx,fxAfter:w.fx.length};
  });assert.deepEqual(frozen.before,frozen.after);assert.ok(frozen.fxAfter<=frozen.fxBefore);
  await page.emulateMedia({reducedMotion:'reduce'});
  const reduced=await page.evaluate(()=>{
    const {sim:s,world:w}=window.__ANT_EPOCH__.game;const u=s.units[0];u.flash=.16;u.phys={env:1,mag:0,shakeT:1,shake:1,color:0xffffff};w._shake=0;
    w.syncFrame(s,false);const m=w.unitMeshes.get(u.id);return {hit:m.motion.hit,shake:w._shake,emissive:m.body.material.emissiveIntensity};
  });assert.equal(reduced.hit,0);assert.equal(reduced.shake,0);assert.equal(reduced.emissive,0);
  await page.screenshot({path:`${out}/${width}-reduced.png`});
  assert.deepEqual(errors,[]);results.push({width,height,...data,pauseFrozen:true,reduced,errors});
  console.log('PASS',width,'work/carry/strike/stun/construction/pause/reduced');await page.close();
}
}finally{await browser.close();writeFileSync(`${out}/results.json`,JSON.stringify(results,null,2));}
