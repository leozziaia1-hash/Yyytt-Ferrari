import * as THREE from 'three';

/** Suspension travel in metres. Only used for visual contact of the skid blocks.
 * Speed-squared aero squat plus two scales of road undulation cause brief
 * contacts on fast straights and more frequent contacts with lateral load. */
export function plankContact(kmh: number, travel: readonly number[], x: number, z: number) {
  if (kmh < 190) return 0;
  const squat = 0.023 * Math.min(1.1, (kmh / 315) ** 2);
  const roll = Math.max(0, travel[0], travel[1], travel[2], travel[3]);
  const bumps =
    0.005 * Math.sin(x * 0.29 + z * 0.17) +
    0.0035 * Math.sin(z * 0.68 - x * 0.43) +
    0.002 * Math.sin(x * 1.03 + z * 0.91);
  return THREE.MathUtils.smoothstep(squat + roll * 0.67 + bumps, 0.021, 0.029);
}

/** Tileable, packed density and displacement fields. Sample in different
 * directions to give the edges a different lifetime from the dense core. */
export function smokeField() {
  const n = 256,
    pixels = new Uint8Array(n * n * 4);
  const random = new Float32Array(n * n);
  let seed = 814;
  for (let i = 0; i < random.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    random[i] = seed / 4294967296;
  }
  function noise(x: number, y: number, f: number, offset: number) {
    const u = (x * f) / n,
      v = (y * f) / n;
    const ix = u | 0,
      iy = v | 0,
      dx = u - ix,
      dy = v - iy;
    const a = dx * dx * (3 - 2 * dx),
      b = dy * dy * (3 - 2 * dy);
    const p = (iy + offset) & 255,
      q = (((iy + 1) % f) + offset) & 255,
      j = (ix + 1) % f;
    return (
      (1 - b) * (random[p * n + ix] * (1 - a) + random[p * n + j] * a) +
      b * (random[q * n + ix] * (1 - a) + random[q * n + j] * a)
    );
  }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = (y * n + x) * 4;
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let f = 4, amp = 0.463; f <= 128; f *= 2, amp *= 0.55) sum += amp * noise(x, y, f, 79 * c + f);
        pixels[k + c] = Math.max(0, Math.min(255, (sum - 0.5) * 410 + 128));
      }
      pixels[k + 3] = 255;
    }
  const tex = new THREE.DataTexture(pixels, n, n);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipMapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export const smokeVertex = `
 attribute vec3 aInstancePos;
 attribute vec3 aInstanceVel;
 attribute vec4 aInstanceColor;
 attribute vec4 aInstanceParams;
 uniform vec3 uSunDir;
 varying vec2 vUV;
 varying vec4 vState;
 varying vec4 vColor;
 varying vec3 vSun;
 void main(){
   float size=aInstanceParams.x,rotation=aInstanceParams.y;
   float age=aInstanceParams.w;
   vec4 center=viewMatrix*vec4(aInstancePos,1.);
   vec2 flow=(viewMatrix*vec4(aInstanceVel,0.)).xy;
   vec2 direction=flow/max(length(flow),.001);
   vec2 p=position.xy;
   p+=direction*dot(p,direction)*min(1.25,length(flow)*.075)*(1.-age);
   vec2 offset=size*p;
   center.xy+=offset;
   float height=aInstancePos.y-aInstanceColor.a+
     dot(offset,vec2(viewMatrix[1].x,viewMatrix[1].y));
   float c=cos(rotation),s=sin(rotation);
   mat2 rot=mat2(c,s,-s,c);
   vUV=rot*position.xy;
   vec3 sun=mat3(viewMatrix)*uSunDir;
   vSun=vec3(rot*sun.xy,sun.z);
   vState=vec4(age,rotation,height,p.y);
   vColor=vec4(aInstanceColor.rgb,aInstanceParams.z*smoothstep(.35,2.1,-center.z));
   gl_Position=projectionMatrix*center;
 }`;

export const smokeFragment = `
 uniform sampler2D uTexture;
 uniform float uTime;
 varying vec2 vUV;
 varying vec4 vState;
 varying vec4 vColor;
 varying vec3 vSun;
 void main(){
   float age=vState.x;
   float radius=dot(vUV,vUV);
   if(radius>.249||vState.z<0.) discard;
   vec2 seed=vec2(.31,-.27)*vState.y;
   vec2 p=vUV*.93+seed;
   vec3 curl=texture2D(uTexture,p*.72+vec2(.036,-.052)*uTime).rgb;
   vec2 warp=(curl.gb-.5)*(.17+.16*age);
   vec2 q=p+warp+vec2(-.049,.132)*age;
   vec3 mainLayer=texture2D(uTexture,q).rgb;
   float fine=texture2D(uTexture,p*2.35-warp+vec2(.11,-.15)*age).b;
   float field=.55*mainLayer.r+.29*curl.r+.16*fine;
   vec2 edge=vUV+.4*warp;
   float volume=(1.-smoothstep(.064,.249,radius)) *
     smoothstep(-.095,.26,.23-dot(edge,edge)+.24*(field-.5)-age*.08);
   float mass=volume*smoothstep(.085+.12*age,.795,field)*1.12;
   float fade=smoothstep(.0,.115,vState.z)*vColor.a;
   float alpha=1.-exp(-mass*fade);
   if(alpha<.003) discard;
   float occlusion=texture2D(uTexture,q+.061*vSun.xy).r;
   float scatter=pow(max(0.,-vSun.z),3.);
   float lit=clamp(.90+.45*(mainLayer.r-occlusion)+.23*vState.w+.22*dot(vSun.xy,vUV)-.13*mass,.46,1.05);
   vec3 tint=mix(vec3(.81,.845,.92),vec3(1.,.992,.966),lit);
   vec3 color=vColor.rgb*(tint*lit+.25*scatter*(1.-mass));
   gl_FragColor=vec4(color,alpha);
 }`;

// The vertex shader projects relative velocity onto the image plane. A
// foreshortened trace becomes an ember rather than a zero-area triangle.
export const sparkVertex = `
 attribute vec3 aInstancePos;
 attribute vec3 aInstanceVel;
 attribute vec2 aInstanceLife;
 varying vec2 vUv;
 varying vec3 vHeat;
 void main(){
   float t=clamp(aInstanceLife.x/max(.001,aInstanceLife.y),0.,1.);
   float grain=fract(aInstanceLife.y*271.87);
   vec4 pos=viewMatrix*vec4(aInstancePos,1.);
   vec3 v=mat3(viewMatrix)*aInstanceVel;
   vec2 motion=v.xy+pos.xy*v.z/max(-pos.z,.4);
   float speed=length(motion);
   vec2 along=speed>.001?motion/speed:vec2(0.,1.);
   float width=(.027+.039*grain+.0014*clamp(-pos.z,0.,32.))*(1.-.44*t);
   float blur=min(.89,speed*min(aInstanceLife.x+.002,.002+.014*grain*grain));
   float len=width*1.32+blur;
   pos.xy+=along*(width*.54-len*uv.y)+vec2(-along.y,along.x)*(uv.x-.5)*width;
   vUv=uv;
   vHeat=vec3(t,grain,.54*width/len);
   gl_Position=projectionMatrix*pos;
 }`;
export const sparkFragment = `
 varying vec2 vUv;
 varying vec3 vHeat;
 void main(){
   float life=vHeat.x,seed=vHeat.y,head=vHeat.z;
   float along=max(0.,(vUv.y-head)/(1.-head));
   float x=(vUv.x-.5)*2.;
   float y=min(0.,vUv.y-head)/head;
   float d=x*x*(1.+3.*along)+y*y;
   float core=exp(-d*25.);
   float bloom=exp(-d*4.8);
   float heat=clamp(1.-life*1.12-along*.51+seed*.08,0.,1.);
   vec3 amber=vec3(1.,.08+.56*heat*heat,.021+.12*heat*heat);
   vec3 hot=mix(amber,vec3(1.,.98,.85),smoothstep(.72,1.,heat));
   float power=(.71+.52*seed)*(1.-smoothstep(.02,1.,along))*(1.-smoothstep(.29,1.,life));
   vec3 emitted=hot*core*1.99+amber*bloom*.51;
   gl_FragColor=vec4(emitted,power);
 }`;
