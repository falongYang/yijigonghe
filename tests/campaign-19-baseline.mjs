import { createHash } from 'node:crypto';
import { Simulation } from '../MVP_Web/js/sim.js';
// Fixture captured from pre-M2 commit 27b0e336c30ab1c2d39225f221902016c6c14648.
// Whole old state, excluding only identities, listeners and new observation data.
export function gameplay(s) {
 return JSON.stringify(s,(k,v)=>['listeners','campaignRuntime','battleId','settlementId','campaignFatalSource','campaignHazardId','campaignEventId'].includes(k)?undefined:v instanceof Map?{map:[...v]}:v instanceof Set?{set:[...v]}:v);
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
