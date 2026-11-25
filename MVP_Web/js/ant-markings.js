import * as THREE from 'three';
import {DOMAIN_MARKS} from './domain-visuals.js';

/** Shared per-geometry dorsal mask; no extra mesh, texture or draw call. */
export function markAntBack(source, nest = false) {
  const geo = source.toNonIndexed();
  geo.userData = source.userData;
  const p = geo.getAttribute('position'), h = geo.getAttribute('antHinge');
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const faces = []; let total = 0;
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p,i); b.fromBufferAttribute(p,i+1); c.fromBufferAttribute(p,i+2);
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    const area = normal.length() / 2; total += area;
    if (nest || ((!h || h.getW(i) === 0) && normal.y > 0)) {
      const y=(a.y+b.y+c.y)/3;
      faces.push({i,area,score:nest ? -Math.abs(y-1.15) : y});
    }
  }
  faces.sort((a,b)=>b.score-a.score);
  const mask = new Float32Array(p.count); let marked = 0;
  for(const face of faces) {
    if(marked >= total * .20) break;
    mask.fill(1,face.i,face.i+3); marked += face.area;
  }
  geo.setAttribute('antTeamMask',new THREE.BufferAttribute(mask,1));
  const roleMask = new Float32Array(p.count);
  if (!nest && source.userData.caste === 'soldier2' && source.userData.domain === 'land') {
    let roleArea = 0;
    for(const face of faces) {
      if(roleArea>=total*.05)break;
      const x=(p.getX(face.i)+p.getX(face.i+1)+p.getX(face.i+2))/3;
      if(!mask[face.i] && x<0) {roleMask.fill(1,face.i,face.i+3);roleArea+=face.area;}
    }
  }
  geo.setAttribute('antRoleMask',new THREE.BufferAttribute(roleMask,1));
  geo.userData.teamAreaFraction = marked / total;
  source.dispose();
  return geo;
}

export function installTeamTint(material, color) {
  const fill={value:0};material.userData.teamFill=fill;
  const previous = material.onBeforeCompile;
  const key = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => `${key()}-team-back-v1`;
  material.onBeforeCompile = shader => {
    previous.call(material,shader);
    shader.uniforms.antTeamColor = {value:new THREE.Color(color)};
    shader.uniforms.antReadabilityFill=fill;
    shader.vertexShader = 'attribute float antTeamMask; attribute float antRoleMask; varying float vAntTeamMask; varying float vAntRoleMask;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvAntTeamMask = antTeamMask; vAntRoleMask = antRoleMask;');
    shader.fragmentShader = 'uniform vec3 antTeamColor; uniform float antReadabilityFill; varying float vAntTeamMask; varying float vAntRoleMask;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.35, 0.68, 0.08), vAntRoleMask);\ndiffuseColor.rgb = mix(diffuseColor.rgb, antTeamColor, vAntTeamMask);');
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>','outgoingLight += vec3(antReadabilityFill);\n#include <opaque_fragment>');
  };
}

/** Enemy has a broken arc and triangular endpoints, including in monochrome. */
export function buildFactionRing(enemy = false) {
  if (!enemy) return new THREE.RingGeometry(2.4,3,48);
  const arc = new THREE.RingGeometry(2.4,3,40,1,.35,Math.PI*2-.70).toNonIndexed();
  const positions = Array.from(arc.getAttribute('position').array);
  for(const angle of [.35,Math.PI*2-.35]) {
    for(const [r,a] of [[3.45,angle],[2.4,angle-.13],[2.4,angle+.13]]) positions.push(r*Math.cos(a),r*Math.sin(a),0);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.computeVertexNormals();
  arc.dispose();return geo;
}

export function buildDomainRing(enemy, domain) {
  const ring=buildFactionRing(enemy);
  const flat=ring.index?ring.toNonIndexed():ring;
  const points=(DOMAIN_MARKS[domain]||DOMAIN_MARKS.land).points;
  const shape=new THREE.Shape(points.map(([x,y])=>new THREE.Vector2(x,y)));
  const glyph=new THREE.ShapeGeometry(shape);
  glyph.translate(0,-4,0); // 域标置于环外，避免盖住兵种躯干轮廓。
  const glyphFlat=glyph.toNonIndexed();
  const light=[...flat.getAttribute('position').array,...glyphFlat.getAttribute('position').array];
  const ringSize=flat.getAttribute('position').array.length;
  const dark=light.map((value,i)=>i%3===2?value:i>=ringSize&&i%3===1?(value+4)*1.12-4:value*1.12);
  const positions=[...dark,...light],colors=positions.map((_,i)=>i<dark.length ? .025 : 1);
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geometry.computeVertexNormals();
  ring.dispose();if(flat!==ring)flat.dispose();glyph.dispose();glyphFlat.dispose();return geometry;
}
