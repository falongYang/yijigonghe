import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
const out='docs/qa-12-e';mkdirSync(out,{recursive:true});
const checksOnly=process.argv.includes('--checks-only');
const browser=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const results=[],stimuli=[];
try{
for(const [width,height] of [[1440,900],[844,390]]) {
 const page=await browser.newPage({viewport:{width,height}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.addInitScript(()=>localStorage.setItem('ant_epoch_tut_v1','1'));
 await page.goto('http://127.0.0.1:8000/#auto?sp=SP01&m=skirmish&c=6');await page.waitForFunction(()=>window.__ANT_EPOCH__?.game.running);
 for(const species of (checksOnly?['SP01']:['SP01','SP04','SP06'])) {
  await page.evaluate(async species=>{
   const {SPECIES_BY_ID}=await import('./js/data.js'),{UNITS}=await import('./js/rts.js');
   const g=window.__ANT_EPOCH__.game,{sim:s,world:w}=g;g.paused=true;w.intro=null;document.querySelector('#map-brief')?.classList.add('hidden');
   const base=structuredClone(s.units[0]);for(const [,m]of w.unitMeshes)w._disposeUnitMesh(m);w.unitMeshes.clear();w.pickables=w.pickables.filter(o=>o.userData.kind!=='unit');
   s.units=[];s.selected.clear();s.selectedBuilding=null;w.setSides(SPECIES_BY_ID[species],SPECIES_BY_ID[species]);
   let seed=Number(species.slice(2))*71;
   const actors=['worker','s2','s3','aA','uA','sA'].flatMap(type=>['P','E'].map(side=>({type,side})));
   for(let i=actors.length-1;i>0;i--){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const j=seed%(i+1);[actors[i],actors[j]]=[actors[j],actors[i]];}
   for(const [i,{type,side}]of actors.entries()) {
    const spec=UNITS[type];s.units.push({...structuredClone(base),...spec,type,side,id:3000+i,x:(i%3-1)*10,z:33+Math.floor(i/3)*7,
     hp:spec.hp,maxHp:spec.hp,state:'idle',posture:'idle',moving:false,burrowed:false,revealed:false,carrying:0,heading:0,visible:true,
     feel:{facing:0,gait:0,step:0,windup:0,recoil:0}});
   }
   s._updateVision();w._frameDt=.016;w.syncFrame(s,false);for(const [,m]of w.unitMeshes)m.spawnAt=w.time-2;
   w.syncFrame(s,false);
   w.cam.tx=0;w.cam.tz=43;
  },species);
  for(const view of (checksOnly?[]:['standard','overhead','low'])) {
   await page.evaluate(view=>window.__ANT_EPOCH__.game.world.setViewPreset(view),view);await page.waitForTimeout(500);
   const marks=await page.evaluate(async()=>{
    const THREE=await import('three');const {sim:s,world:w}=window.__ANT_EPOCH__.game;
    return s.units.map(u=>{const m=w.unitMeshes.get(u.id),p=new THREE.Vector3();m.body.getWorldPosition(p);p.project(w.camera);return {type:u.type,side:u.side,x:(p.x+1)/2,y:(1-p.y)/2,visible:m.group.visible,wings:m.wings?.children.length||0,shadowY:m.group.position.y+(m.shadow?.position.y||0),ground:w._groundY(u.x,u.z)};});
   });
   assert.ok(marks.every(m=>m.visible));for(const m of marks.filter(m=>m.type==='aA')){assert.equal(m.wings,4);assert.ok(Math.abs(m.shadowY-m.ground-.05)<.01);}
   const file=`${width}-${species}-${view}.png`;await page.screenshot({path:`${out}/${file}`});stimuli.push({width,height,species,view,file,marks});
  }
 }
 const privacy=await page.evaluate(async()=>{
  const {sim:s,world:w}=window.__ANT_EPOCH__.game;const base=structuredClone(s.units[0]);
  const hidden={...base,id:3999,type:'uA',caste:'soldier',domain:'underground',side:'E',x:3,z:43,burrowed:true,revealed:false,visible:true,moving:true,hp:5,maxHp:100};
  s.units.push(hidden);w.syncFrame(s,false);const neverSpawned=!w.unitMeshes.has(hidden.id);
  const add=w.addEffect;let hiddenEmissions=0;
  w.addEffect=function(type,pos,opts){if(Math.hypot(pos.x-hidden.x,pos.z-hidden.z)<.9)hiddenEmissions++;return add.call(this,type,pos,opts);};
  s.effects=[{type:'foot',pos:{x:hidden.x,y:1,z:hidden.z},opts:{}}];w.consumeEffects(s);
  for(let i=0;i<30;i++)w.syncFrame(s,false);
  w.addEffect=add;
  hidden.revealed=true;w.syncFrame(s,false);const m=w.unitMeshes.get(hidden.id);const revealed=!!m?.group.visible&&m.revealIcon.visible;
  hidden.revealed=false;w.syncFrame(s,false);const hiddenAgain=!m.group.visible;
  const THREE=await import('three'),point=new THREE.Vector3();m.body.getWorldPosition(point);point.project(w.camera);
  const bounds=w.canvas.getBoundingClientRect(),picked=w.pickEntity(bounds.left+(point.x+1)*bounds.width/2,bounds.top+(1-point.y)*bounds.height/2);
  const noRaycast=picked?.id!==hidden.id;
  const tracer={from:{x:0,z:43},to:{x:3,z:43},t:.1,life:1,key:'acid'};
  s.tracers=[tracer];s.projectiles=[{tracer,targetId:hidden.id}];w._syncTracers(s);const noHiddenTracer=!w._tracerMeshes.has(tracer);s.tracers=[];s.projectiles=[];w._syncTracers(s);
  s.units=s.units.filter(u=>u!==hidden);w.syncFrame(s,false);const noCorpse=!w._dying.has(hidden.id);
  const air=s.units.find(u=>u.type==='aA'),am=w.unitMeshes.get(air.id);air.moving=true;air.x+=.2;w.time+=.016;w.syncFrame(s,false);
  const sea=s.units.find(u=>u.type==='sA'),sm=w.unitMeshes.get(sea.id);let bubbles=0,ripples=0;
  const bubble=w._footBubble,ripple=w._footRipple;w._footBubble=()=>bubbles++;w._footRipple=()=>ripples++;
  sea.terrain='plain';sea.moving=true;sea.x+=.2;sm._footT=0;w.time+=.016;w.syncFrame(s,false);const dryNoWater=bubbles===0&&ripples===0;
  sea.terrain='water';sea.x+=.2;sm._footT=0;w.time+=.016;w.syncFrame(s,false);const wetRippleOnly=bubbles===0&&ripples>0;w._footBubble=bubble;w._footRipple=ripple;
  return {neverSpawned,hiddenFxSuppressed:hiddenEmissions===0,revealed,hiddenAgain,noRaycast,noHiddenTracer,noCorpse,dryNoWater,wetRippleOnly,airGroundShadow:Math.abs(am.group.position.y+am.shadow.position.y-w._groundY(air.x,air.z)-.05)<.01};
 });assert.ok(Object.values(privacy).every(Boolean));
 assert.deepEqual(errors,[]);results.push({width,height,privacy,errors});console.log('PASS',width,'six roles / three views / privacy / projection');await page.close();
}
}finally{await browser.close();writeFileSync(`${out}/${checksOnly?'checks-results':'results'}.json`,JSON.stringify({results,stimuli},null,2));}
