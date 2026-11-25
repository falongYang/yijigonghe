import assert from 'node:assert/strict';
import {createCampaignRuntime,reduceCampaign} from './MVP_Web/js/campaign-objectives.js';
const disk=new Map();let fail=false;
globalThis.localStorage={getItem:k=>disk.get(k)??null,setItem:(k,v)=>{if(fail)throw Error('blocked');disk.set(k,v);}};
const {Profile}=await import('./MVP_Web/js/profile.js');
const {campaignSnapshot,campaignLines,normalizeCampaignResult}=await import('./MVP_Web/js/campaign-presentation.js');
Profile.setName('战役测试');
const runtime=createCampaignRuntime(0);
reduceCampaign(runtime,{battleId:'test',at:1,metrics:{harvestDelivered:1},terminal:{result:'lose',reasonCode:'HQ_DESTROYED',settlementId:'test:end'}});
const result=campaignSnapshot(runtime);
assert.match(campaignLines(result).join(' '),/支线完成/);
assert.match(campaignLines(result).join(' '),/本章战败/);
const req={settlementId:'test:end',mode:'campaign',campaignResult:result,win:false};
fail=true;assert.equal(Profile.record(req).persisted,false);
fail=false;assert.equal(Profile.record(req).persisted,true);
assert.equal(Profile.get().games,1);
assert.deepEqual(Profile.get().recent[0].campaignResult,result);
const backup=Profile.exportText();assert.equal(Profile.importText(backup).ok,true);
assert.deepEqual(Profile.get().recent[0].campaignResult,result);
assert.equal(Profile.record(req).alreadyApplied,true);assert.equal(Profile.get().games,1);
const legacy=campaignSnapshot(createCampaignRuntime(2,'legacy'));
assert.match(campaignLines(legacy).join(' '),/未记录/);
assert.equal(normalizeCampaignResult({schemaVersion:99}),null);
Profile.importText(JSON.stringify({name:'旧档案',games:1,recent:[{mode:'campaign',chapter:2}]}));
assert.match(campaignLines(Profile.get().recent[0].campaignResult).join(' '),/未记录/);
const early=createCampaignRuntime(4);reduceCampaign(early,{battleId:'early',at:1,metrics:{enemyHQDestroyed:1},terminal:{result:'win',reasonCode:'ENEMY_HQ_DESTROYED'}});
assert.match(campaignLines(campaignSnapshot(early)).join(' '),/回响未触发/);
assert.equal(campaignSnapshot(null),null);
console.log('Campaign M3 presentation, profile retry and compatibility passed');
// Six chapters share runtime definitions and independently frozen optional results.
for(let chapter=0;chapter<6;chapter++) {
 const r=createCampaignRuntime(chapter);
 reduceCampaign(r,{battleId:'six',at:1,metrics:{enemyHQDestroyed:1},terminal:{result:'win',reasonCode:'ENEMY_HQ_DESTROYED'}});
 const snap=campaignSnapshot(r);
 assert.equal(snap.optional[0].status,'incomplete');assert.match(campaignLines(snap).join(' '),/未完成/);
 assert.equal(snap.optional[0].label,r.definitions.optional[0].label);
}
// Bounded summaries with maximum imported strings cannot exceed the backup limit.
const maximum={...result,optional:Array.from({length:6},()=>({id:'x'.repeat(100),label:'长'.repeat(100),status:'succeeded',value:1e12,target:1e12})),echo:{status:'applied',effectSummary:{effect:'storm',hazards:Array.from({length:4},()=>({id:'h'.repeat(100),x:1e12,z:1e12}))}}};
Profile.replace({name:'最大摘要',games:8,recent:Array.from({length:8},()=>({mode:'campaign',campaignResult:maximum}))});
const maxBackup=Profile.exportText();assert.ok(Buffer.byteLength(maxBackup)<65536);assert.equal(Profile.importText(maxBackup).ok,true);
assert.equal(Profile.get().recent.length,8);assert.equal(Profile.get().recent[0].campaignResult.optional.length,6);
const unsafe=normalizeCampaignResult({...maximum,optional:[{id:'<img>',label:'<script>bad</script>',status:'invalid',value:Infinity,target:NaN}]});
assert.doesNotMatch(unsafe.optional[0].label,/[<>]/);assert.equal(unsafe.optional[0].status,'unknown');assert.equal(unsafe.optional[0].value,0);
console.log('All six optional states and maximum 8-record backup passed');

assert.doesNotThrow(()=>normalizeCampaignResult({...maximum,echo:{status:'applied',effectSummary:{effect:'storm',hazards:[null,false,1,{}]}}}));
assert.match(campaignLines(campaignSnapshot(createCampaignRuntime(0,'legacy'),true)).join(' '),/旧局已记录触发，实际增量未记录/);
