import * as THREE from 'three';

export function seeded(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
export function canvasMap(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  return repeat(new THREE.CanvasTexture(c));
}
function repeat(tex: THREE.Texture, color = true) {
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if (color) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export const asphaltMaps = [
  new URL('../../../assets/textures/c3-asphalt/asphalt_02_diff_2k.jpg', import.meta.url).href,
  new URL('../../../assets/textures/c3-asphalt/asphalt_02_nor_gl_2k.jpg', import.meta.url).href,
  new URL('../../../assets/textures/c3-asphalt/asphalt_02_rough_2k.jpg', import.meta.url).href,
];

// UVs in metres in the shader. Vary longitudinal wear, repairs at the tarmac
// joints and tyre deposits along a second spline that cuts through the apexes.
export function asphalt() {
  const loader = new THREE.TextureLoader();
  const map = repeat(loader.load(asphaltMaps[0]));
  const normalMap = repeat(loader.load(asphaltMaps[1]), false);
  const roughnessMap = repeat(loader.load(asphaltMaps[2]), false);
  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.29, 0.29),
    roughnessMap,
    roughness: 1,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute float lineOffset; varying float rubber;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n rubber=lineOffset;');
    shader.fragmentShader =
      `
 varying float rubber;
 float bcnHash(vec2 q){
   vec3 p=fract(vec3(q.xyx)*vec3(.1031,.11369,.13787));
   p+=dot(p,p.yzx+19.19);
   return fract((p.x+p.y)*p.z);
 }
 float patina(vec2 p){
   vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
   return mix(mix(bcnHash(i),bcnHash(i+vec2(1,0)),f.x),mix(bcnHash(i+vec2(0,1)),bcnHash(i+vec2(1)),f.x),f.y);
 }
 ` +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
 vec2 t=vMapUv*7.;
 // Crossfade two patches in road coordinates to avoid repeating the same
 // transverse crack every seven metres. Reflect the second tile diagonally.
 vec3 patchA=texture2D(map,vMapUv).rgb;
 vec3 patchB=texture2D(map,vMapUv.yx*1.14+vec2(.36,.1)).rgb;
 diffuseColor.rgb*=mix(patchA,patchB,.2+.65*patina(t*.14));

 float along=patina(t*vec2(.11,1.3));
 float speckle=patina(t*vec2(.45,11.0));
 float dirt=patina(t*.7)+patina(t*.18);
 float d=abs(t.y-rubber+.26*(along-.5));
 float streak=patina(vec2(.22*t.x,d*21.));
 float rubberBand=(1.-smoothstep(.75,3.8,d))*(.21+.19*along);
 float tyre=(1.-smoothstep(.08,.51,abs(d-.82)))*(.055+.15*streak);
 float groove=abs(abs(t.y)-2.15+.03*(along-.5));
 float seam=1.-smoothstep(.0,.017+fwidth(t.y),groove);
 float dry=mix(1.,.72,seam);
 float marble=step(.876,speckle)*smoothstep(4.55,5.9,abs(t.y))*(1.-smoothstep(.02,.07,fwidth(t.y)));
 diffuseColor.rgb *= dry*(.66+.18*dirt+.14*speckle)*(1.-rubberBand-tyre-.35*marble);
 `
      );
  };
  mat.customProgramCacheKey = () => 'montmelo-asphalt-v1';
  return mat;
}

export function grainMap(kind: 'soil' | 'gravel' | 'paint') {
  const rand = seeded(109);
  return canvasMap(512, 512, (c) => {
    const img = c.createImageData(512, 512),
      d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const x = (((i / 4) % 512) * Math.PI) / 256,
        y = (Math.floor(i / 2048) * Math.PI) / 256;
      const cloud =
        10 * Math.sin(x * 5 + Math.cos(6 * y)) +
        7 * Math.cos(y * 7 - x * 4) +
        9 * Math.sin(x * 2 + Math.cos(y * 3)) +
        6 * Math.cos(23 * y - 8 * x);
      const v =
        kind === 'paint' ? 224 + 60 * (rand() - 0.5) + cloud * 0.32 : 205 + (rand() - 0.5) * 95 + cloud;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    if (kind === 'gravel') {
      for (let i = 0; i < 33500; i++) {
        const x = rand() * 512,
          y = rand() * 512;
        c.fillStyle = 'rgba(30,25,15,.36)';
        c.fillRect(x, y, 1 + rand() * 2.2, 2);
        c.fillStyle = 'rgba(255,255,255,.62)';
        c.fillRect(x, y - 1, 2, 1.5);
      }
      for (let i = 0; i < 32; i++) {
        c.fillStyle = '#59442a19';
        c.fillRect(0, i * 16, 512, 3);
      }
    } else if (kind === 'soil') {
      for (let i = 0; i < 20000; i++) {
        c.fillStyle = rand() < 0.5 ? '#85934345' : '#fff3c54c';
        c.fillRect(rand() * 512, rand() * 512, 0.6 + rand() * 2, rand() * 5);
      }
    } else {
      c.fillStyle = '#63594d25';
      for (let i = 0; i < 1250; i++) c.fillRect(rand() * 512, rand() * 512, 1 + rand() * 7, rand() * 1.7);
    }
  });
}
export function fenceMap() {
  return canvasMap(512, 512, (c) => {
    c.lineWidth = 1.35;
    c.strokeStyle = '#777b7e';
    c.beginPath();
    for (let x = -512; x <= 1024; x += 16) {
      c.moveTo(x, 0);
      c.lineTo(x + 512, 512);
      c.moveTo(x, 0);
      c.lineTo(x - 512, 512);
    }
    c.stroke();
    for (let y = 0; y < 512; y += 128) {
      c.fillStyle = '#43454b';
      c.fillRect(0, y, 512, 4);
      c.fillStyle = '#a5a6a7';
      c.fillRect(0, y, 512, 1);
    }
  });
}
export function railMap() {
  return canvasMap(1024, 256, (c) => {
    const rand = seeded(301);
    for (let i = 0; i < 3; i++) {
      const y = i * 85.33,
        g = c.createLinearGradient(0, y, 0, y + 86);
      ['#414141', '#d2d7d9', '#a4a8a9', '#727579', '#696a6c', '#dee1e2', '#898c91', '#373737'].forEach(
        (a, j) => g.addColorStop(j / 7, a)
      );
      c.fillStyle = g;
      c.fillRect(0, y, 1024, 86);
      for (let x = 0; x < 1024; x += 256) {
        for (let k = 0; k < 2; k++) {
          c.fillStyle = '#434445';
          c.beginPath();
          c.arc(x + 19, y + 26 + k * 32, 3.4, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = '#ddd';
          c.fillRect(x + 17, y + 24 + k * 32, 3, 2);
        }
        c.fillStyle = '#23222266';
        c.fillRect(x, y, 2, 86);
      }
    }
    for (let i = 0; i < 30000; i++) {
      c.fillStyle = rand() < 0.52 ? '#0000001a' : '#ffffff21';
      c.fillRect(rand() * 1024, rand() * 256, rand() * 6, rand() * 1.8);
    }
  });
}
