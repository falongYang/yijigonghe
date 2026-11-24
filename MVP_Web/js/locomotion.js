/* Six-foot tripod gait and antenna probing in the existing body draw call.
 * Shared geometry carries hinge metadata; each material owns three small uniforms. */
export function installLocomotion(material, shared = null) {
  const uniforms = shared || { antGait:{value:0}, antStride:{value:0}, antProbe:{value:1}, antClock:{value:0}, antWork:{value:0}, antJaw:{value:0}, antHeadPivot:{value:[0,0,0]} };
  material.userData.locomotion = uniforms;
  material.customProgramCacheKey = () => 'ant-tripod-work-jaw-v2';
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,uniforms);
    shader.vertexShader = `attribute vec4 antHinge;
uniform float antGait;
uniform float antStride;
uniform float antProbe;
uniform float antClock;
uniform float antWork;
uniform float antJaw;
uniform vec3 antHeadPivot;
mat3 antTurn() {
  float angle = 0.0;
  if (antHinge.w > 0.5 && antHinge.w < 2.5) angle = sin(antGait * 6.2831853 + (antHinge.w - 1.0) * 3.14159265) * 0.32 * antStride;
  if (antHinge.w > 2.5 && antHinge.w < 4.5) angle = sin(antClock * 1.8 + antHinge.w) * 0.16 * antProbe;
  if (antHinge.w > 5.5 && antHinge.w < 7.5) angle = antJaw * 0.24 * (antHinge.w < 6.5 ? 1.0 : -1.0);
  float c = cos(angle), s = sin(angle);
  return mat3(c,0.0,-s, 0.0,1.0,0.0, s,0.0,c);
}
mat3 antHeadTurn() {
  float angle = antHinge.w > 2.5 && antHinge.w < 7.5 ? -antWork * 0.06 : 0.0;
  float c=cos(angle),s=sin(angle);
  return mat3(c,s,0.0,-s,c,0.0,0.0,0.0,1.0);
}
` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = antTurn() * objectNormal;\nobjectNormal = antHeadTurn() * objectNormal;');
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = antTurn() * (transformed - antHinge.xyz) + antHinge.xyz;\nif (antHinge.w > 0.5 && antHinge.w < 2.5) transformed.y += max(0.0, sin(antGait * 6.2831853 + (antHinge.w - 1.0) * 3.14159265)) * 0.13 * antStride * min(1.0, length(position.xz - antHinge.xz));');
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', 'transformed = antHeadTurn() * (transformed - antHeadPivot) + antHeadPivot;\n#include <project_vertex>');
  };
  return uniforms;
}
export function updateLocomotion(material, unit, time, motion = null) {
  const v=material?.userData?.locomotion;if(!v)return;
  v.antGait.value=motion?motion.gait:Number.isFinite(unit.feel?.gait)?unit.feel.gait:0;
  v.antStride.value=motion?motion.walk:unit.moving&&unit.hp>0&&!(unit.stunT>0)?1:0;
  v.antProbe.value=motion?motion.probe:unit.hp<=0||unit.stunT>0?0:unit.state==='harvest'?1.7:unit.state==='attack'?.45:1;
  v.antWork.value=motion?.work||0;
  v.antJaw.value=motion?.jaw||0;
  v.antClock.value=time+(unit.id||0)*.73;
}
