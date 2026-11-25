import { createHash } from 'node:crypto';
import { Simulation } from '../MVP_Web/js/sim.js';
// Fixture captured from pre-M2 commit 27b0e336c30ab1c2d39225f221902016c6c14648.
// Whole old state, excluding only identities, listeners and new observation data.
export function gameplay(s) {
 const state = JSON.stringify(s,(k,v)=>['listeners','campaignRuntime','battleId','settlementId','campaignFatalSource','campaignHazardId','campaignEventId'].includes(k)?undefined:v instanceof Map?{map:[...v]}:v instanceof Set?{set:[...v]}:v);
 // M3 changes copy only. Canonicalize the approved wording back to the
 // pre-M2 text, preserving every numeric/gameplay field and existing hash.
 return state.replaceAll('巨人回响·涌动：获得40信息素与120生物质。','巨人回响·涌动：史官堂共鸣，你获得一笔信息素馈赠。')
  .replaceAll('巨人回响·风暴：四处固定区域降下酸雨，我方部队与建筑需注意避让。','巨人回响·风暴：地脉震荡，随机落点降下酸雨（双方均伤）。')
  .replaceAll('巨人回响·大分流：四处固定区域降下酸雨，我方部队与建筑需注意避让。','巨人回响·大分流：潮汐倒卷，风暴席卷战场（双方均伤）。')
  .replaceAll('巨人回响·共振：全图资源点储量补满。','巨人回响·共振：终焉之馈，资源与信息素同时涌流。')
  .replaceAll('天气维持「','天气转为「')
  .replaceAll('天气维持风暴：视野与远程命中仍受影响。','雷暴压境：视野与远程命中同时下滑。')
  .replaceAll('天气维持共振：视野与命中保持基准。','地脉回响平息，天气归于基准。');
}
export function baseline() {
 const rows=[];
 for(let chapter=0;chapter<6;chapter++) {
  const s=new Simulation();s.reset('SP01',{mode:'campaign',chapter});
  for(let i=0;i<=2000;i++) {
   if(i%250===0)rows.push({chapter,tick:i,hash:createHash('sha256').update(gameplay(s)).digest('hex')});
   if(i<2000)s.tick(.1);
  }
 }
 return rows;
}
