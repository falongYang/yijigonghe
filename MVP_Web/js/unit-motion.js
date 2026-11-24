/* Pure render state. No simulation writes, damage, projectile or effect dispatch. */
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const finite=(n,f=0)=>Number.isFinite(n)?n:f;
export function advanceUnitMotion(previous,u,time,dt,{frozen=false,reduced=false}={}) {
  if(u.hp<=0)return {...previous,x:finite(u.x),z:finite(u.z),time,gait:previous?.gait||0,action:'death',walk:0,attack:0,work:0,hit:0,jaw:0,probe:0,breath:1};
  if(frozen&&previous)return previous;
  const step=clamp(finite(dt),0,.1),x=finite(u.x),z=finite(u.z);
  const elapsed=previous?Math.max(0,time-previous.time):0;
  const distance=previous?Math.hypot(x-previous.x,z-previous.z):0;
  const stunned=u.stunT>0;
  const moved=!stunned&&u.moving&&distance>1e-5&&distance<=Math.max(2,finite(u.speed,12)*elapsed*2);
  const gait=(previous?.gait||0)+(moved?distance/3:0);
  const lastMoveTime=moved?time:(previous?.lastMoveTime??-Infinity);
  const walking=!stunned&&u.moving&&(moved||time-lastMoveTime<.1);
  const walk=(previous?.walk||0)+((walking?1:0)-(previous?.walk||0))*(1-Math.exp(-step/.065));
  const attacking=!stunned&&['attack','hold'].includes(u.state);
  const windup=attacking&&u.strike?clamp(finite(u.strike.remaining)/(u.melee?.16:.2),0,1):0;
  const recoil=attacking&&!u.strike?clamp(finite(u.feel?.recoil),0,1):0;
  const carry=!stunned&&u.carrying>0;
  const working=!stunned&&!carry&&['harvest','repair','build'].includes(u.state);
  const action=stunned?'stunned':windup||recoil?'attack':carry?'carry':working?(u.state==='harvest'?'harvest':'build'):walking?'walk':'idle';
  return {x,z,time,gait,lastMoveTime,walk:stunned?0:walk,action,
    attack:windup?-.42*windup:.82*recoil*recoil,
    jaw:windup?windup:-recoil,
    work:working?(1+Math.sin(time*7))* .5:0,
    probe:stunned?0:working?1.7:attacking?.45:1,
    hit:reduced?0:clamp(finite(u.flash)/.16,0,1),
    breath:stunned?1:1+Math.sin(time*2.2+u.id)*.025,
    moving:moved,reduced};
}
