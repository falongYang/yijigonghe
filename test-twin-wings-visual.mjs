import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
const out='docs/qa-12';mkdirSync(out,{recursive:true});
const b=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});const results=[];
try {for(const [width,height] of [[1440,900],[844,390]]) {
const p=await b.newPage({viewport:{width,height}});const errors=[];p.on('pageerror',e=>errors.push(e.message));await p.addInitScript(()=>localStorage.setItem('ant_epoch_tut_v1','1'));
let previous;
for(const chapter of [6,0,6]) {
await p.goto(`http://127.0.0.1:8000/#auto?sp=SP01&m=skirmish&c=${chapter}`);await p.reload();await p.waitForFunction(()=>window.__ANT_EPOCH__?.game.running);await p.waitForFunction(c=>window.__ANT_EPOCH__.game.sim.chapter===c,chapter);
const data=await p.evaluate(()=>{const {sim:s,world:w}=window.__ANT_EPOCH__.game;return {name:s.map.name,nodes:s.nodes.map(n=>[n.x,n.z]),water:w.waterDiscs.map(d=>[d.mesh.position.x,d.mesh.position.z,d.mesh.geometry.parameters.radius]),wells:w.wellVisuals.map(v=>[v.g.position.x,v.g.position.z]),obstacles:[...w.obstacleMeshes].map(([id,v])=>[id,v.mesh.position.x,v.mesh.position.z]),rules:s.obstacles.map(o=>[o.id,o.x,o.z]),scatter:w.scatterGroup.children.filter(o=>o.isInstancedMesh).map(o=>Array.from(o.instanceMatrix.array))};});
if(chapter===6){assert.equal(data.nodes.length,9);assert.deepEqual(data.water,[[-58,16,14],[58,-16,14]]);assert.deepEqual(data.wells,[[14,0]]);assert.equal(data.obstacles.length,4);assert.deepEqual(data.obstacles,data.rules);if(previous)assert.deepEqual(data,previous);previous=data;}else {assert.equal(data.nodes.length,10);assert.equal(data.water.length,1);}
await p.evaluate(()=>{const {world:w}=window.__ANT_EPOCH__.game;w.intro=null;w.cam.dist=190;w.cam.pitch=1.2;w.cam.tx=0;w.cam.tz=0;w._camT.dist=190;w._camT.pitch=1.2;document.querySelector('#map-brief')?.classList.add('hidden');});await p.waitForTimeout(500);await p.screenshot({path:`${out}/${width}-${chapter}.png`});results.push({width,height,chapter,name:data.name,water:data.water,obstacles:data.obstacles});console.log('PASS',width,chapter);
}assert.deepEqual(errors,[]);await p.close();}}finally{await b.close();writeFileSync(`${out}/results.json`,JSON.stringify(results,null,2));}
