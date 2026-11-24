/* Shared visual visibility; never grants simulation vision or targetability. */
export function unitVisualVisible(u) {
  return u.hp>0 && (u.side==='P' || (u.visible===true && !(u.domain==='underground'&&u.burrowed&&!u.revealed)));
}
export const DOMAIN_MARKS = {
  land:{label:'陆面 · 足',points:[[-.6,-.7],[.1,-.85],[.55,-.4],[.35,.1],[.65,.45],[.4,.8],[.1,.45],[-.2,.8],[-.45,.6],[-.2,.2],[-.65,.15]]},
  air:{label:'空域 · 翼',points:[[-.95,.65],[-.2,.15],[0,-.65],[.2,.15],[.95,.65],[.7,-.15],[.2,-.65],[0,-.85],[-.2,-.65],[-.7,-.15]]},
  sea:{label:'水域 · 滴',points:[[0,.95],[.65,.1],[.7,-.35],[.35,-.8],[-.35,-.8],[-.7,-.35],[-.65,.1]]},
  underground:{label:'地下 · 掘',points:[[-.4,.85],[.4,.85],[.4,.6],[.15,.6],[.15,0],[.65,0],[.5,-.6],[0,-.95],[-.5,-.6],[-.65,0],[-.15,0],[-.15,.6],[-.4,.6]]},
};
export function isWaterTerrain(u){return ['water','shore'].includes(u.terrain);}
export function pointVisualVisible(sim,p) {
  if(!sim)return true;
  if(sim.scouting?.isVisible&&!sim.scouting.isVisible(p.x,p.z))return false;
  return !(sim.units||[]).some(u=>u.side==='E'&&u.domain==='underground'&&u.burrowed&&!u.revealed&&Math.hypot(u.x-p.x,u.z-p.z)<1);
}
