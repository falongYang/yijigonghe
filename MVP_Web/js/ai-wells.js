// 战术层只读公开地图井坐标；归属与敌军必须由己方视野确认。
import {UNITS} from './rts.js';
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const power=u=>Math.max(1,u.dmg)*Math.max(.25,u.hp/u.maxHp)/Math.max(.5,u.atkcd);
export function tickWellTactics(sim,ai,side,dt) {
  if (!sim.wells.length) return new Set();
  const state=ai.wellTactics ||= {timer:0,retryAt:0,memory:{},task:null,reserve:[]};
  const alive=sim.units.filter(u=>u.side===side&&u.hp>0);
  const combat=alive.filter(u=>UNITS[u.type].role!=='econ');
  const eligible=u=>u.order!=='manual'&&!(u.defendUntil>sim.time)&&u.hp>=u.maxHp*.55;
  const hq=sim.buildings.find(b=>b.side===side&&b.type==='hq'&&b.hp>0);
  const emit=(action,task,reason)=>sim._emit('aiWell',{side,action,time:sim.time,well:task.well,units:[...task.ids],reason});
  const returnHome=u=>{
    if(!u||u.hp<=0||u.order==='manual'||u.defendUntil>sim.time)return;
    u.advanceGoal=null;u.waypoints=[];u.state='attackmove';u.target=hq?{x:hq.x,z:hq.z}:null;
  };
  const release=reason=>{
    const task=state.task;if(!task)return;
    const reinforced=[];
    for(const id of task.ids){
      const u=sim.getUnit(id),saved=task.squadOrders?.find(o=>o.id===id);
      if(['secured','expired'].includes(reason)&&u&&eligible(u)&&saved?.order.state==='attackmove'&&saved.order.target)Object.assign(u,saved.order);
      else if(reason==='secured'&&u&&eligible(u)&&ai.waveReinforce===0&&sim.stats?.[side].waves>0){
        // easy 原规则只组织首波：成功占井的余兵补入既有总部攻势，避免回家后永久闲置。
        // 敌总部坐标按规则始终公开；不读取其血量或隐藏守军。
        const target=sim.buildings.find(b=>b.side!==side&&b.type==='hq');
        if(target){u.state='attackmove';u.target={x:target.x,z:target.z};u.advanceGoal={...u.target};reinforced.push(id);}
        else returnHome(u);
      }else returnHome(u);
    }
    if(reinforced.length)emit('resumeAttack',{...task,ids:reinforced},'secured');
    // 井任务结束就恢复守军原命令，不能把短期留守变成永久改变总部波次。
    for(const saved of task.homeOrders||[]){
      const u=sim.getUnit(saved.id);
      if(u&&u.hp>0&&u.order!=='manual'&&!(u.defendUntil>sim.time)&&u.state==='hold')Object.assign(u,saved.order);
    }
    emit('withdraw',task,reason);state.task=null;state.reserve=[];state.retryAt=sim.time+18;
  };
  const enemies=sim.units.filter(u=>u.side!==side&&u.hp>0&&sim.isTargetable(u)&&sim._sideSees(side,u));
  // 不依赖旧 defending 标记（会被计时器延迟清除）；可见总部威胁始终优先。
  const danger=!hq||hq.hp<hq.maxHp*.7||enemies.some(u=>UNITS[u.type].role!=='econ'&&distance(u,hq)<38);
  if(danger){release('home');return new Set();}
  if(state.task){
    state.task.ids=state.task.ids.filter(id=>{
      const u=alive.find(u=>u.id===id);if(u&&eligible(u))return true;
      returnHome(u);return false;
    });
    if(!state.task.ids.length||sim.time>=state.task.until)release('expired');
  }
  state.timer-=dt;
  if(state.timer>0)return new Set(state.task?.ids||[]);
  state.timer=3+2*(ai.diff.thinkMul||1);
  const visible=new Set();
  for(let i=0;i<sim.wells.length;i++){
    const w=sim.wells[i];if(!sim._sideSees(side,w))continue;
    visible.add(i);const prev=state.memory[i];
    state.memory[i]={owner:w.owner,seenAt:sim.time,owned:prev?.owned||w.owner===side};
    if(prev?.owner===side&&w.owner!==side)emit('lost',{well:i,ids:[]});
  }
  const pool=combat.filter(eligible);
  const reserveN=Math.max(2,Math.min(4,Math.ceil(combat.length*.25)));
  if(state.task){
    const task=state.task,w=sim.wells[task.well];
    if(!w||pool.length<reserveN+task.ids.length||state.reserve.filter(id=>pool.some(u=>u.id===id)).length<2){release('reserve');return new Set();}
    const squad=pool.filter(u=>task.ids.includes(u.id));
    const foes=enemies.filter(u=>distance(u,w)<w.r+12);
    if(foes.reduce((n,u)=>n+power(u),0)>squad.reduce((n,u)=>n+power(u),0)*1.25){release('outmatched');return new Set();}
    const known=state.memory[task.well];
    if(visible.has(task.well)&&task.kind==='scout'){
      task.kind=known.owner===side?'guard':known.owned?'recapture':known.owner?'contest':'capture';
      emit(task.kind,task);
    }
    if(visible.has(task.well)&&known?.owned&&known.owner!==side&&task.kind!=='recapture'){
      task.kind='recapture';task.securedAt=0;emit('recapture',task);
    }
    if(known?.owner===side&&visible.has(task.well)){
      if(!task.securedAt){task.securedAt=sim.time;emit('secured',task);}
      // 单波次 easy 在确认井安全后短驻留，尽快让任务余兵接回原有攻势。
      // 持续波次难度保持原 18 秒窗口；守军与危险撤回条件不变。
      const guardTime=ai.waveReinforce===0?6:18;
      if(sim.time-task.securedAt>guardTime){release('secured');return new Set();}
    }
    // 用既有移动/驻守状态完成行军与保井，避免追击把小队拉离占领圈。
    for(const u of squad){
      if(distance(u,w)<=w.r*.65){u.state='hold';u.holdX=w.x;u.holdZ=w.z;u.target=null;u.advanceGoal=null;}
      else {
        // 占井行军不追逐路过的工蚁；抵达后驻守迎敌，受压则由上方强度检查撤回。
        u.state='move';u.target={x:w.x,z:w.z};u.advanceGoal=null;
      }
    }
    return new Set(task.ids);
  }
  state.reserve=[];
  if(sim.time<40*(ai.diff.thinkMul||1)||sim.time<state.retryAt||pool.length<reserveN+1)return new Set();
  // 留最近总部的守军；其余可从集结区或尚未交火的中场部队择机转向。
  const home=[...pool].filter(u=>distance(u,hq)<32).sort((a,b)=>distance(a,hq)-distance(b,hq)||a.id-b.id);
  if(home.length<reserveN)return new Set();
  const reserve=home.slice(0,reserveN).map(u=>u.id);
  const available=pool.filter(u=>!reserve.includes(u.id)&&u.state!=='attack'&&distance(u,hq)<65);
  const candidates=sim.wells.map((w,i)=>({w,i,m:state.memory[i]}))
    .filter(c=>!visible.has(c.i)||c.m.owner!==side||!combat.some(u=>distance(u,c.w)<=c.w.r))
    .sort((a,b)=>(b.m?.owned?1:0)-(a.m?.owned?1:0)||distance(a.w,hq)-distance(b.w,hq)||a.i-b.i);
  for(const {w,i,m} of candidates){
    const count=Math.min(4,Math.floor(combat.length*.35),available.length);
    const squad=[...available].sort((a,b)=>distance(a,w)-distance(b,w)||a.id-b.id).slice(0,count);
    if(squad.length<1)continue;
    const foes=enemies.filter(u=>distance(u,w)<w.r+12);
    if(foes.reduce((n,u)=>n+power(u),0)>squad.reduce((n,u)=>n+power(u),0)*.9)continue;
    // 塔阵同样只在看见后避开，禁止从全图建筑列表读取隐藏防御。
    if(sim.buildings.some(b=>b.side!==side&&b.hp>0&&b.attack&&sim._sideSees(side,b)&&distance(b,w)<w.r+12))continue;
    const kind=!visible.has(i)?'scout':m.owner===side?'guard':m.owned?'recapture':m.owner?'contest':'capture';
    const homeOrders=reserve.map(id=>{const u=sim.getUnit(id);return {id,order:{state:u.state,target:u.target?{...u.target}:null,advanceGoal:u.advanceGoal?{...u.advanceGoal}:null,holdX:u.holdX,holdZ:u.holdZ}};});
    const squadOrders=squad.map(u=>({id:u.id,order:{state:u.state,target:u.target?{...u.target}:null,advanceGoal:u.advanceGoal?{...u.advanceGoal}:null}}));
    const task={well:i,ids:squad.map(u=>u.id),kind,until:sim.time+75,securedAt:0,homeOrders,squadOrders};
    state.task=task;state.reserve=reserve;
    for(const id of reserve){const u=sim.getUnit(id);u.state='hold';u.holdX=hq.x;u.holdZ=hq.z;u.target=null;u.advanceGoal=null;}
    for(const u of squad){u.waypoints=[];u.advanceGoal=null;u.target={x:w.x,z:w.z};u.state='move';}
    emit(kind,task);return new Set(task.ids);
  }
  return new Set();
}
