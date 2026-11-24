import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
const out='docs/qa-12-c';mkdirSync(out,{recursive:true});
const statesOnly=process.argv.includes('--states-only');
const browser=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const results=[];
try {
  for(const [width,height] of [[1440,900],[844,390]]) {
    const page=await browser.newPage({viewport:{width,height}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.addInitScript(()=>localStorage.setItem('ant_epoch_tut_v1','1'));
    await page.goto('http://127.0.0.1:8000/#auto?sp=SP01&m=skirmish&c=6');
    await page.waitForFunction(()=>window.__ANT_EPOCH__?.game.running);
    await page.evaluate(()=>{const g=window.__ANT_EPOCH__.game;g.paused=true;g.world.intro=null;document.querySelector('#map-brief')?.classList.add('hidden');});
    for(const species of (statesOnly ? ['SP06'] : ['SP01','SP02','SP03','SP04','SP05','SP06'])) {
      const fixture=await page.evaluate(async species=>{
        const {SPECIES_BY_ID}=await import('./js/data.js');const {UNITS}=await import('./js/rts.js');
        const {sim:s,world:w}=window.__ANT_EPOCH__.game;
        const base=structuredClone(s.units[0]);
        for(const [,m]of w.unitMeshes)w._disposeUnitMesh(m);w.unitMeshes.clear();w.pickables=w.pickables.filter(o=>o.userData.kind!=='unit');
        for(const [,rec]of w._dying)w._disposeUnitMesh(rec.m);w._dying.clear();
        w.setSides(SPECIES_BY_ID[species],SPECIES_BY_ID[species]);
        s.units=[];
        for(const [row,side]of ['P','E'].entries())for(const [col,type]of ['worker','s2','s3'].entries()) {
          const spec=UNITS[type],u={...structuredClone(base),...spec,id:1000+row*3+col,side,type,
            maxHp:spec.hp,hp:spec.hp,x:(col-1)*18,z:32+row*12,state:'idle',posture:'idle',visible:true,
            moving:false,heading:0,feel:{facing:0,gait:0,step:0,windup:0,recoil:0},target:null,carrying:0};
          s.units.push(u);
        }
        s.selected.clear();w.cam.tx=0;w.cam.tz=38;w.syncFrame(s,false);
        for(const [,m]of w.unitMeshes)m.spawnAt=w.time-2;
        const ext=w.renderer.getContext().getExtension('WEBGL_debug_renderer_info');
        return {species,units:s.units.map(u=>({id:u.id,type:u.type,side:u.side})),gpu:ext?w.renderer.getContext().getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown'};
      },species);
      if(statesOnly)continue;
      for(const view of ['standard','overhead']) {
        await page.evaluate(view=>{const {world:w}=window.__ANT_EPOCH__.game;w.setViewPreset(view);},view);
        await page.waitForTimeout(700);
        await page.evaluate(()=>{const {world:w}=window.__ANT_EPOCH__.game;for(const [,m]of w.unitMeshes){m.bar.visible=false;m.ring.visible=false;}});
        await page.screenshot({path:`${out}/${width}-${species}-${view}.png`});
        results.push({...fixture,width,height,view});
      }
    }
    await page.evaluate(()=>{
      const {sim:s,world:w}=window.__ANT_EPOCH__.game;
      const hq=s.buildings.find(b=>b.side==='P'&&b.type==='hq');s.selectedBuilding=hq.id;
      w.cam.tx=hq.x;w.cam.tz=hq.z;w.cam.dist=42;w._camT.dist=42;
      w.syncFrame(s,false);
    });
    await page.waitForTimeout(300);
    await page.screenshot({path:`${out}/${width}-hq-detail.png`});
    await page.evaluate(()=>{const {world:w}=window.__ANT_EPOCH__.game;w.cam.tx=0;w.cam.tz=38;w.setViewPreset('standard');});
    await page.waitForTimeout(700);
    const states=await page.evaluate(()=>{
      const {sim:s,world:w}=window.__ANT_EPOCH__.game;const u=s.units[0];
      s.selectedBuilding=null;s.selected.add(u.id);u.hp=u.maxHp*.5;u.flash=.2;u.underFire=1;w.syncFrame(s,false);
      const m=w.unitMeshes.get(u.id);return {selected:m.ring.visible,bar:m.bar.visible,hit:m.alertRing.visible};
    });
    assert.deepEqual(states,{selected:true,bar:true,hit:true});
    await page.screenshot({path:`${out}/${width}-selected-hit.png`});
    const death=await page.evaluate(()=>{
      const {sim:s,world:w}=window.__ANT_EPOCH__.game;const id=s.units[0].id,m=w.unitMeshes.get(id);
      s.units=s.units.filter(u=>u.id!==id);w.syncFrame(s,true);w.time+=.2;w._updateDying(.2);
      return {pickable:w.pickables.includes(m.body),bar:m.bar.visible,ring:m.ring.visible,faction:m.factionRing.visible,shadow:m.shadow.visible};
    });
    assert.deepEqual(death,{pickable:false,bar:false,ring:false,faction:false,shadow:false});
    await page.screenshot({path:`${out}/${width}-death.png`});
    assert.deepEqual(errors,[]);results.push({width,states,death,errors});
    console.log('PASS',width,statesOnly?'HQ / selection / hit / death':'six species / two views / selection / hit / death');await page.close();
  }
}finally {await browser.close();writeFileSync(`${out}/${statesOnly?'states-results':'results'}.json`,JSON.stringify(results,null,2));}
