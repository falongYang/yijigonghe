import assert from 'node:assert/strict';
import { SPECIES } from './MVP_Web/js/data.js';
import { buildAntGeometry, buildBuildingGeometry } from './MVP_Web/js/ants.js';
import { markAntBack, buildFactionRing } from './MVP_Web/js/ant-markings.js';
import {writeFileSync,mkdirSync} from 'node:fs';
const measurements=[];

for (const sp of SPECIES) {
  const worker = buildAntGeometry(sp, 'worker');
  for (const [caste, ratios] of Object.entries({worker:[1,.38,.32],soldier2:[1.15,.45,.38],soldier3:[1.4,.65,.45]})) {
    const g = buildAntGeometry(sp,caste);
    assert.ok(g.userData.torsoSize, `${sp.id}/${caste}: measured torso required`);
    for (const [i,key] of ['x','z','y'].entries()) assert.ok(Math.abs(g.userData.torsoSize[key]/worker.userData.torsoSize.x-ratios[i])<.002,`${sp.id}/${caste}/${key}`);
    for(const attribute of Object.values(g.attributes)) assert.ok(Array.from(attribute.array).every(Number.isFinite));
    for(const eye of g.userData.eyes) assert.ok(Object.values(eye).every(Number.isFinite));
    const marked = markAntBack(g);
    assert.ok(marked.userData.teamAreaFraction >= .15 && marked.userData.teamAreaFraction <= .25,`${sp.id}/${caste}: faction area`);
    assert.equal(marked.getAttribute('antHinge').count,marked.getAttribute('antTeamMask').count);
    assert.equal(marked.getAttribute('antRoleMask').array.some(v=>v>0),caste==='soldier2');
    measurements.push({species:sp.id,caste,torsoSize:g.userData.torsoSize,teamAreaFraction:marked.userData.teamAreaFraction,triangles:marked.getAttribute('position').count/3});
    marked.dispose();
  }
  worker.dispose();
  for(const domain of ['land','air','sea','underground'])for(const caste of ['worker','soldier','soldier2','soldier3','queen']) {
    const geometry=buildAntGeometry(sp,caste,false,domain);
    for(const attribute of Object.values(geometry.attributes))assert.ok(Array.from(attribute.array).every(Number.isFinite),`${sp.id}/${domain}/${caste}`);
    geometry.dispose();
  }
}
const hq=buildBuildingGeometry('hq');
const p=hq.getAttribute('position');let radius=0,top=-Infinity;
for(let i=0;i<p.count;i++){radius=Math.max(radius,Math.hypot(p.getX(i),p.getZ(i)));top=Math.max(top,p.getY(i));}
assert.ok(radius*2<=7.2);assert.ok(top>=4.2&&top<=4.4);
const markedHQ=markAntBack(hq,true);
assert.ok(markedHQ.userData.teamAreaFraction>=.15&&markedHQ.userData.teamAreaFraction<=.25);
if(process.argv.includes('--evidence')) {
  mkdirSync('docs/qa-12-c',{recursive:true});
  writeFileSync('docs/qa-12-c/geometry.json',JSON.stringify({measurements,hq:{radius,diameter:radius*2,height:top,teamAreaFraction:markedHQ.userData.teamAreaFraction}},null,2));
}
const friendly=buildFactionRing(),enemy=buildFactionRing(true);
friendly.computeBoundingBox();enemy.computeBoundingBox();
assert.ok(enemy.boundingBox.max.x>friendly.boundingBox.max.x);
console.log('PASS: six species, core torso ratios, finite attachments, HQ footprint');
