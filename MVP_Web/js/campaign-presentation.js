// Read-only presentation and bounded profile summary; never reconstruct simulation facts.
const statuses=['active','succeeded','failed','incomplete','unknown'];
const text=v=>String(v??'').replace(/[<>&"'`\\]/g,'').slice(0,100);
const num=v=>Number.isFinite(v)?Math.min(1e12,Math.max(0,v)):0;
export function normalizeCampaignResult(r) {
  if(!r || r.schemaVersion!==1 || r.rulesVersion!==1 || !/^ch[1-6]$/.test(r.chapterId))return null;
  const item=o=>({id:text(o?.id),label:text(o?.label),status:statuses.includes(o?.status)?o.status:'unknown',value:num(o?.value),target:num(o?.target)});
  const e=r.echo||{},f=e.effectSummary;
  let effectSummary=null;
  if(f?.effect==='boon')effectSummary={effect:'boon',nodeRefill:num(f.nodeRefill)};
  if(f?.effect==='surge')effectSummary={effect:'surge',bio:num(f.bio),ph:num(f.ph)};
  if(f?.effect==='storm')effectSummary={effect:'storm',hazards:Array.isArray(f.hazards)?f.hazards.slice(0,4).map(h=>({id:text(h?.id),x:Number.isFinite(h?.x)?h.x:0,z:Number.isFinite(h?.z)?h.z:0})):[]};
  return {schemaVersion:1,rulesVersion:1,chapterId:r.chapterId,main:item(r.main),optional:Array.isArray(r.optional)?r.optional.slice(0,6).map(item):[],
    echo:{legacyTriggered:e.legacyTriggered === true,status:['pending','applied','notReached','unknown'].includes(e.status)?e.status:'unknown',effectSummary},
    terminal:['win','lose'].includes(r.terminal?.result)?{result:r.terminal.result,reasonCode:text(r.terminal.reasonCode)}:null};
}
export function campaignSnapshot(runtime, legacyEchoFired = false) {
  if(!runtime)return null;
  const item=d=>({...runtime.objectives[d.id],id:d.id,label:d.label,target:d.target});
  return normalizeCampaignResult({...runtime,echo:{...runtime.echo,legacyTriggered:runtime.source==='legacy' && legacyEchoFired},main:item(runtime.definitions.main),optional:runtime.definitions.optional.map(item)});
}
export function objectiveLine(o,role) {
  const state={active:'进行中',succeeded:role==='支线'?'支线完成':'主目标完成',failed:'未达成（本章战败）',incomplete:'未完成',unknown:'未记录'}[o.status]||'未记录';
  return `${role}：${o.label} · ${state}${o.status==='unknown'?'':`（${Math.floor(o.value*100)/100}/${o.target}）`}`;
}
export function campaignLines(r) {
  if(!r)return ['战役目标与回响：未记录'];
  const e=r.echo,f=e.effectSummary;
  let echo={pending:'回响尚未触发',notReached:'战斗已结束，回响未触发',unknown:e.legacyTriggered?'旧局已记录触发，实际增量未记录':'旧局回响状态与实际增量未记录'}[e.status];
  if(e.status==='applied')echo=f?.effect==='boon'?`回响已触发：全图资源点补满，实际补充 ${Math.round(f.nodeRefill)}（非库存奖励）`:f?.effect==='surge'?`回响已触发：获得 ${f.ph} 信息素与 ${f.bio} 生物质`:f?.effect==='storm'?`回响已触发：${f.hazards.length} 处固定区域酸雨，我方部队与建筑需避让`:'回响已触发，效果未记录';
  return [...(r.terminal?[r.terminal.result==='win'?'本章胜利':'本章战败']:[]),objectiveLine(r.main,'主目标'),...r.optional.map(o=>objectiveLine(o,'支线')),echo,'支线不阻止胜利，不增加奖励'];
}
export function campaignReason(r) {
  if(!r?.terminal)return '';
  const i=Number(r.chapterId.slice(2))-1;
  if(r.terminal.result==='lose')return ['与掠食敌群交战时','拓殖战场失守','守城战场进攻失利','交融战场失守','大分流战场失守','共振战场失守'][i]+'，我方蚁后巢被毁。';
  if(r.terminal.reasonCode!=='ENEMY_HQ_DESTROYED')return '旧局原目标已达成。';
  return ['掠食敌群的蚁后巢已摧毁','拓殖敌群的蚁后巢已摧毁','守城敌群的蚁后巢已摧毁','交融纪敌方核心已摧毁','风暴战场的敌方蚁后巢已摧毁','终章敌方蚁后巢已摧毁，六章战役通关'][i]+'。';
}
