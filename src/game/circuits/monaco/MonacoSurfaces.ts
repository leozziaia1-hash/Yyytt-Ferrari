import * as T from 'three';
import { grainMap, seeded } from '../barcelona/BarcelonaMaterials';

// Tangent slopes are taken from a periodic height field in metres. The
// fourth channel holds perceptual roughness. No additional sampler is needed.
function microSurface(
  width: number,
  height: number,
  metresX: number,
  metresY: number,
  fill: (x: number, y: number, n: number, i: number, profile: Float32Array, rgba: Uint8Array) => void
) {
  const random = seeded(width * 19 + height);
  const profile = new Float32Array(width * height),
    data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      fill((x + 0.5) / width, (y + 0.5) / height, random() - 0.5, i, profile, data);
    }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const dx =
        ((profile[i + (x === 0 ? width - 1 : -1)] - profile[i + (x === width - 1 ? 1 - width : 1)]) * width) /
        (2 * metresX);
      const dy =
        ((profile[i + (y === 0 ? width * (height - 1) : -width)] -
          profile[i + (y === height - 1 ? -width * (height - 1) : width)]) *
          height) /
        (2 * metresY);
      const factor = 127 / Math.sqrt(1 + dx * dx + dy * dy);
      data[4 * i] = Math.round(127.5 + dx * factor);
      data[4 * i + 1] = Math.round(127.5 + dy * factor);
      data[4 * i + 2] = Math.round(127.5 + factor);
    }
  const tex = new T.DataTexture(data, width, height);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
function mapped(mat: T.MeshStandardMaterial, tag: string, albedo = '', lighting = '') {
  mat.customProgramCacheKey = () => tag;
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
      roughnessFactor=texture2D(normalMap,vNormalMapUv).a;
      ${albedo}`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
     ${lighting}`
      );
  };
  return mat;
}

export function galvanizedRail() {
  const normalMap = microSurface(1024, 192, 6, 0.95, (u, v, n, i, h, data) => {
    const row = (v * 3) % 1;
    // Two pressed ribs per steel section, a recessed lap and domed fasteners.
    const rib = Math.sin(row * Math.PI * 2);
    const recess = Math.min(row, 1 - row);
    const dx = (((u * 4 + 0.48) % 1) - 0.5) * 1.5,
      dy = (Math.abs(row - 0.5) - 0.236) * 0.317;
    const bolt = Math.max(0, 1 - (dx * dx + dy * dy) / 0.00037);
    const zinc = 0.5 + 0.5 * Math.sin(479 * u + 12 * Math.sin(6 * Math.PI * v));
    h[i] = 0.033 * rib * rib - 0.012 * Math.max(0, 1 - recess * 23) + 0.011 * bolt + 0.0003 * n;
    data[4 * i + 3] = Math.round(102 + 43 * n + 28 * zinc + 13 * Math.cos(row * Math.PI * 4) - bolt * 24);
  });
  const mat = new T.MeshStandardMaterial({
    color: 0xbac1c3,
    vertexColors: true,
    metalness: 0.78,
    side: T.DoubleSide,
    normalMap,
  });
  return mapped(
    mat,
    'monaco-zinc-v2',
    `
   float railV=fract(vNormalMapUv.y*3.);
   float seam=min(railV,1.-railV);
   float lap=abs(fract(vNormalMapUv.x+.5)-.5);
   float salt=texture2D(normalMap,vec2(vNormalMapUv.x*1.17,vNormalMapUv.y*.047)).a;
   diffuseColor.rgb*=(.73+.43*salt)*(.32+.68*smoothstep(.0,.052,seam))*
        (.6+.4*smoothstep(.0005,.003,lap))*(.66+.34*smoothstep(.04,.33,vNormalMapUv.y));
   float smear=fract(vNormalMapUv.y*2.+.03*sin(vNormalMapUv.x*13.));
   diffuseColor.rgb *= 1.-.41*smoothstep(.61,.74,salt)*(1.-smoothstep(.0,.14,smear));
 `
  );
}

export function paintedConcrete() {
  const normalMap = microSurface(256, 256, 2, 2, (_x, _y, n, i, h, data) => {
    const pit = n > 0.477;
    h[i] = 0.0016 * n - (pit ? 0.0018 : 0);
    data[i * 4 + 3] = Math.floor((pit ? 0.91 : 0.68 + 0.16 * n) * 255);
  });
  const mat = new T.MeshStandardMaterial({
    map: grainMap('paint'),
    normalMap,
    vertexColors: true,
    side: T.DoubleSide,
  });
  return mapped(
    mat,
    'monaco-edge-coat-v2',
    `
    float spall=texture2D(normalMap,vNormalMapUv*3.1).a;
    float stone=smoothstep(.76,.89,spall);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.11,.097,.083),stone*.69);
    float scrub=smoothstep(.7,.78,texture2D(normalMap,vNormalMapUv*vec2(.45,3.8)).a);
    diffuseColor.rgb*=1.-.27*scrub;
 `
  );
}

export function tunnelFinish(map: T.Texture | null, roof: boolean) {
  const normalMap = microSurface(512, 512, 6.05, roof ? 12.24 : 5.48, (u, v, n, i, h, data) => {
    const x = (u * (roof ? 5 : 17)) % 1,
      y = (v * (roof ? 18 : 28)) % 1;
    const grout = Math.min(x, 1 - x, y, 1 - y);
    const tile = Math.min(1, grout * (roof ? 64 : 14));
    h[i] = tile * (roof ? 0.012 : 0.0037) + 0.00048 * n;
    data[4 * i + 3] = Math.floor(203 - tile * (roof ? 39 : 121) + n * 22);
  });
  const mat = new T.MeshStandardMaterial({
    map,
    normalMap,
    side: T.DoubleSide,
    vertexColors: true,
    metalness: roof ? 0.25 : 0.02,
  });
  return mapped(
    mat,
    roof ? 'mc-tunnel-roof' : 'mc-tunnel-ceramic',
    '',
    `
   // Warm pools on glazed tiles and cool side-light from the gallery.
   float bayPool=1.-smoothstep(.08,.58,abs(vNormalMapUv.x-.5));
   float lip=1.-smoothstep(.16,.54,abs(vNormalMapUv.y-.53));
   float sheen=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),4.);
   float glaze=1.-roughnessFactor;
   totalEmissiveRadiance+=diffuseColor.rgb*vec3(.52,.435,.307)*(.36+.35*bayPool+.31*lip);
   totalEmissiveRadiance+=vec3(.14,.164,.18)*glaze*sheen*lip*(.5+.5*bayPool);
   reflectedLight.directDiffuse*=.48;
   reflectedLight.indirectSpecular*=.24;
   reflectedLight.indirectDiffuse*=.46;
 `
  );
}
