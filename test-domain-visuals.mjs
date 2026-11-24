import assert from 'node:assert/strict';
import {unitVisualVisible,DOMAIN_MARKS,isWaterTerrain,pointVisualVisible} from './MVP_Web/js/domain-visuals.js';
import {buildDomainRing} from './MVP_Web/js/ant-markings.js';
import {SPECIES} from './MVP_Web/js/data.js';
import {buildAntGeometry} from './MVP_Web/js/ants.js';
for(const side of ['P','E'])for(const visible of [true,false])for(const burrowed of [true,false])for(const revealed of [true,false]) {
  const u={side,visible,burrowed,revealed,domain:'underground',hp:10};
  assert.equal(unitVisualVisible(u),side==='P'||visible&&(!burrowed||revealed));
}
assert.equal(unitVisualVisible({side:'E',hp:10}),false);assert.equal(unitVisualVisible({side:'P',hp:0}),false);
assert.equal(new Set(Object.values(DOMAIN_MARKS).map(m=>JSON.stringify(m.points))).size,4);
for(const domain of Object.keys(DOMAIN_MARKS))for(const enemy of [true,false]) {
  const g=buildDomainRing(enemy,domain);assert.ok(Array.from(g.getAttribute('position').array).every(Number.isFinite));g.dispose();
}
assert.ok(isWaterTerrain({terrain:'water'}));assert.ok(!isWaterTerrain({terrain:'mire'}));
const hidden={side:'E',domain:'underground',x:2,z:3,burrowed:true,revealed:false};
assert.equal(pointVisualVisible({units:[hidden],scouting:{isVisible:()=>true}},{x:2,z:3}),false);
assert.equal(pointVisualVisible({units:[],scouting:{isVisible:()=>false}},{x:2,z:3}),false);
for(const sp of SPECIES){const worker=buildAntGeometry(sp,'worker');for(const [domain,ratios]of Object.entries({air:[1.1,.4,.35],sea:[1.2,.55,.32],underground:[1.1,.45,.3]})){
 const geometry=buildAntGeometry(sp,'soldier',false,domain);
 for(const [i,key]of ['x','z','y'].entries())assert.ok(Math.abs(geometry.userData.torsoSize[key]/worker.userData.torsoSize.x-ratios[i])<.002);
 geometry.dispose();}worker.dispose();}
console.log('PASS four domain glyphs / both factions / visibility truth table / water terrain');
