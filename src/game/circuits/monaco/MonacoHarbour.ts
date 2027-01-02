import * as T from 'three';
import { Ribbon, Structure } from '../barcelona/BarcelonaGeometry';
import { seeded } from '../barcelona/BarcelonaMaterials';
import { sampleTrack } from './MonacoLayout';
import { buildTunnel } from './MonacoTunnel';
import { moorYachts, type Berth } from './MonacoYachts';

const seaLevel = -2.3;

// Quay outlines from OpenStreetMap ways 166624054, 166624056, 398370260
// and 1424754015. Rounded in the circuit datum, with clearance for the track
// barriers. The floating fingers at Stade Nautique are separate from the quay.
const front = [
  [560, 777],
  [515, 768],
  [477, 754],
  [464, 757],
  [443, 761],
  [430, 747],
  [410, 750],
  [393, 729],
  [373, 732],
  [351, 702],
  [335, 705],
  [300, 661],
  [261, 666],
  [221, 613],
  [215, 601],
  [204, 588],
  [63, 606],
  [57, 581],
  [168, 568],
  [201, 564],
  [200, 397],
  [49, 385],
  [53, 346],
  [89, 348],
  [88, 360],
  [213, 369],
  [225, 288],
  [209, 284],
  [212, 241],
  [229, 212],
  [234, 192],
  [254, 9],
  [233, -7],
  [209, -24],
  [178, -38],
  [147, -46],
  [135, -35],
  [124, -28],
  [56, -29],
  [22, -37],
  [-20, -37],
  [-39, -44],
  [-88, -47],
  [-105, -40],
  [-129, -33],
  [-154, -14],
  [-193, -9],
];
const west = [
  [-193, -9],
  [-192, 71],
  [-116, 69],
  [-117, 54],
  [-107, 51],
  [-104, 55],
  [-104, 93],
  [-113, 98],
  [-116, 93],
  [-116, 77],
  [-192, 79],
  [-188, 340],
  [-72, 348],
  [-71, 337],
  [-35, 339],
  [-38, 378],
  [-100, 373],
  [-147, 407],
  [-152, 448],
  [-164, 457],
  [39, 745],
  [18, 761],
  [-90, 613],
  [-190, 474],
  [-212, 482],
];

function embankments(group: T.Group) {
  const edges = new Ribbon(
    new T.MeshStandardMaterial({ roughness: 0.8, side: T.DoubleSide, vertexColors: true }),
    'Hercule · parements'
  );
  const steel = new Structure();
  const stone = new T.MeshStandardMaterial({ color: 0xafaa9e, roughness: 0.86, side: T.DoubleSide });
  function apron(outline: number[][], name: string, y = -0.12) {
    const geometry = new T.ShapeGeometry(new T.Shape(outline.map(([x, z]) => new T.Vector2(x, z))));
    geometry.rotateX(Math.PI / 2);
    const m = new T.Mesh(geometry, stone);
    m.position.y = y;
    m.receiveShadow = true;
    m.name = name;
    group.add(m);
  }
  function quay(path: number[][]) {
    for (let i = 1; i < path.length; i++) {
      const [x, z] = path[i - 1],
        [u, v] = path[i];
      const length = Math.hypot(u - x, v - z),
        dx = (u - x) / length,
        dz = (v - z) / length;
      const at = (d: number, y: number, n = 0) => new T.Vector3(x + dx * d - dz * n, y, z + dz * d + dx * n);
      const yaw = -Math.atan2(dz, dx);
      edges.quad(at(0, -2.62), at(0, -0.17), at(length, -2.62), at(length, -0.17), 0x344c46, 0x867869);
      edges.quad(
        at(0, -0.7, 0.03),
        at(0, -0.63, 0.03),
        at(length, -0.7, 0.03),
        at(length, -0.63, 0.03),
        0x635b52
      );
      steel.box(at(length * 0.5, -0.17), length + 0.08, 0.31, 0.52, yaw, 0xcac0ad);
      // Reserve the small hardware for berths seen from the raceway.
      if ((path === west && z > 100) || (path === front && z > 350)) continue;
      for (let d = 3; d < length - 1; d += 8.7) {
        steel.box(at(d, -1.28), 0.53, 1.76, 0.81, yaw, 0x272d2e);
        steel.box(at(d, 0.07), 0.19, 0.47, 0.23, yaw, 0x202c2e);
        steel.box(at(d, 0.29), 0.72, 0.1, 0.25, yaw, 0x424845);
        if (d + 1 < length) steel.box(at(d + 0.52, -0.17), 0.25, 0.34, 0.55, yaw, 0xeab439);
      }
    }
  }
  const link = front.slice();
  for (let s = 3015; s >= 1555; s -= 4) {
    const p = sampleTrack(s);
    link.push([p.x + 3 * p.dz, p.z - 3 * p.dx]);
  }
  apron(link, 'Quai des États-Unis · route de la Piscine');
  apron([...west, [-321, 329], [-263, 56], [-226, -24]], 'Digue du port et quai Antoine Ier');
  apron(
    [
      [0, -32],
      [102, -26],
      [103, -90],
      [0, -92],
    ],
    'Stade nautique',
    -0.14
  );
  quay(front);
  quay(west);
  // T-shaped pontoon and two gangways beside the swimming pool.
  function dock(x: number, z: number, u: number, v: number, w: number) {
    const l = Math.hypot(u - x, v - z),
      yaw = -Math.atan2(v - z, u - x);
    const at = (s: number, h: number, n: number) =>
      new T.Vector3(x + s * Math.cos(yaw) + n * Math.sin(yaw), h, z - s * Math.sin(yaw) + n * Math.cos(yaw));
    steel.box(at(l / 2, -1.65, 0), l, 0.75, w, yaw, 0x383e41);
    steel.box(at(l / 2, -1.21, 0), l, 0.16, w + 0.14, yaw, 0xb08a62);
    for (let k = 1; k < l; k += 7)
      for (const d of [-w / 2, w / 2]) {
        steel.box(at(k, -1.36, d), 0.17, 1.35, 0.17, yaw, 0x485453);
        steel.box(at(k, -0.68, d), 0.2, 0.11, 0.2, yaw, 0xe4e1d3);
      }
  }
  dock(33, -37, 28, 30, 6);
  dock(-45, 24, 101, 35, 7.5);
  dock(-38, -23, 102, -13, 4.6);
  edges.flush(group);
  steel.flush(group, 'Hercule · défenses, taquets et pontons', false);
}

// One small packed texture. RG supplies a periodic wave slope field and BA
// describes the waterline footprints of the moored fleet in port coordinates.
// This avoids a reflection camera or any per-frame readbacks.
function waterAtlas(boats: Berth[]) {
  const n = 512,
    pixels = new Uint8Array(n * n * 4),
    rand = seeded(62317);
  for (let i = 0; i < n * n; i++) {
    pixels[4 * i] = Math.floor(rand() * 256);
    pixels[4 * i + 1] = Math.floor(rand() * 256);
  }
  for (const boat of boats) {
    const { x, z, scale, angle } = boat;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const x0 = (x + 256) / 2,
      z0 = (z + 96) / 2,
      r = scale * 12 + 4;
    for (let j = Math.max(0, Math.floor(z0 - r)); j <= Math.min(n - 1, z0 + r); j++)
      for (let i = Math.max(0, Math.floor(x0 - r)); i <= Math.min(n - 1, x0 + r); i++) {
        const a = (2 * ((i - x0) * c + (j - z0) * s)) / scale,
          b = (2 * ((j - z0) * c - (i - x0) * s)) / scale;
        const edge = Math.max(Math.abs(a) - 18, Math.abs(b) - 4 + Math.max(a - 11, 0) * 0.32);
        const k = (j * n + i) * 4;
        pixels[k + 2] = Math.max(pixels[k + 2], Math.round(255 * T.MathUtils.smoothstep(-edge, -6, 0)));
        pixels[k + 3] = Math.max(pixels[k + 3], Math.round(255 * T.MathUtils.smoothstep(-edge, -1.3, 1)));
      }
  }
  const tex = new T.DataTexture(pixels, n, n);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function water(group: T.Group, boats: Berth[]) {
  const mat = new T.MeshBasicMaterial({ map: waterAtlas(boats) });
  const time = { value: 0 };
  mat.customProgramCacheKey = () => 'hercule-mediterranean-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.seaTime = time;
    shader.vertexShader =
      'varying vec3 seaWorld;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n seaWorld=(modelMatrix*vec4(transformed,1.)).xyz;'
      );
    shader.fragmentShader =
      'varying vec3 seaWorld; uniform float seaTime;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        vec2 p=seaWorld.xz;
        vec3 eye=normalize(cameraPosition-seaWorld);
        vec2 a=texture2D(map,p*vec2(.004,.011)+seaTime*vec2(.0021,.0013)).rg-.5;
        vec2 b=texture2D(map,p.yx*vec2(.0018,.0008)+seaTime*vec2(-.00027,.00046)).rg-.5;
        vec2 slopes=.14*a+.072*b;
        vec3 n=normalize(vec3(slopes.x,1.,slopes.y));
        float f=pow(1.-clamp(dot(n,eye),0.,1.),4.);
        vec3 sky=mix(vec3(.032,.122,.215),vec3(.31,.53,.73),f);
        vec3 deep=mix(vec3(.003,.128,.145),vec3(.002,.048,.095),smoothstep(80.,660.,p.y));
        vec3 ripple=mix(deep,sky,.18+.63*f);
        vec2 uv=(p+vec2(256.,96.))/1024.;
        if(min(uv.x,uv.y)>.0 && max(uv.x,uv.y)<1.){
          float shadow=texture2D(map,uv).b;
          vec2 offset=eye.xz*(.003+.012*f)+slopes*vec2(.049,.024);
          float mirror=texture2D(map,uv-offset).a;
          ripple=mix(ripple,vec3(.56,.58,.52),mirror*(.13+.39*f));
          ripple*=1.-.72*shadow;
        }
        vec3 h=normalize(eye+normalize(vec3(-.69,.55,-.56)));
        float glint=pow(max(0.,dot(n,h)),340.);
        diffuseColor=vec4(ripple+vec3(3.1,2.7,2.)*glint,1.);
      `
      );
  };
  const sea = new T.Mesh(new T.PlaneGeometry(5600, 5600), mat);
  sea.name = 'Méditerranée · port Hercule';
  sea.rotation.x = -Math.PI * 0.5;
  sea.position.y = seaLevel;
  group.add(sea);
  return (dt: number) => {
    time.value += dt;
  };
}

export function buildHarbour(group: T.Group) {
  buildTunnel(group);
  embankments(group);
  const boats = moorYachts(group, seaLevel);
  return water(group, boats);
}
