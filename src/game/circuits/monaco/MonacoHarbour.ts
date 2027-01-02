import * as T from 'three';
import { Ribbon, Structure } from '../barcelona/BarcelonaGeometry';
import { seeded } from '../barcelona/BarcelonaMaterials';
import { buildSea } from './MonacoSea';
import { sampleTrack } from './MonacoLayout';
import { buildTunnel } from './MonacoTunnel';
import { moorYachts, buildLaunch } from './MonacoYachts';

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

// Concrete aggregate, joint sealant and a worn lip on the limestone slabs.
// ShapeGeometry's unscaled UVs are the original metre coordinates.
function stoneTiles() {
  const n = 256,
    pixels = new Uint8Array(n * n * 4),
    rand = seeded(436);
  const blocks = Array.from({ length: 32 }, () => rand() * 17);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const row = y >> 5,
        u = (x + 32 * (row & 1)) % n,
        j = y * n + x;
      const seam = u % 64 === 0 || y % 32 === 0,
        bevel = u % 64 === 1 || y % 32 === 1;
      const val = seam ? 99 : bevel ? 238 : 163 + blocks[row * 4 + (u >> 6)] + rand() * 44;
      pixels[j * 4] = val;
      pixels[j * 4 + 1] = val * 0.982;
      pixels[j * 4 + 2] = val * 0.945;
      pixels[j * 4 + 3] = 255;
    }
  const map = new T.DataTexture(pixels, n, n);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.set(0.225, 0.225);
  map.generateMipmaps = true;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}

function embankments(group: T.Group, boats: ReturnType<typeof moorYachts>) {
  const edges = new Ribbon(
    new T.MeshStandardMaterial({ roughness: 0.8, side: T.DoubleSide, vertexColors: true }),
    'Hercule · parements'
  );
  const steel = new Structure();
  const stone = new T.MeshStandardMaterial({
    color: 0xc4bfb4,
    map: stoneTiles(),
    roughness: 0.83,
    side: T.DoubleSide,
  });
  const cleats: T.Vector3[] = [];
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
      if (length > 36) {
        // Access ladders visibly continue below the waterline.
        for (const a of [-0.31, 0.31]) {
          steel.box(at(8 + a, -1.05, -0.38), 0.052, 3.05, 0.052, yaw, 0xb6b8af);
          steel.box(at(8 + a, 0.47, -0.15), 0.056, 0.058, 0.52, yaw, 0xd3cfc6);
        }
        for (let j = 0; j < 7; j++)
          steel.box(at(8, -0.25 - 0.33 * j, -0.38), 0.64, 0.045, 0.045, yaw, 0x899a9c);
        // Life ring on a shore-side pedestal, alternating reflective bands.
        steel.box(at(10, 0.62, 0.44), 0.12, 1.53, 0.1, yaw, 0x69787e);
        const ring = (j: number, r: number) =>
          at(10 + Math.cos((j * Math.PI) / 8) * r, 1 + Math.sin((j * Math.PI) / 8) * r, 0.345);
        for (let j = 0; j < 16; j++)
          edges.quad(
            ring(j, 0.23),
            ring(j, 0.36),
            ring(j + 1, 0.23),
            ring(j + 1, 0.36),
            j % 4 === 0 ? 0xf9eed2 : 0xec4a14
          );
      }
      for (let d = 3; d < length - 1; d += 8.7) {
        cleats.push(at(d, 0.18));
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
  // Run spring lines from the stern fittings to actual shore cleats,
  // with a shallow catenary dip. Endpoints are embedded into the hull so
  // its low-amplitude bob cannot leave a visible gap at either end.
  for (const boat of boats)
    if (boat.paint !== 3) {
      const c = Math.cos(boat.angle),
        s = Math.sin(boat.angle);
      for (const side of [-1, 1]) {
        const root = new T.Vector3(
          boat.x + (-17.7 * c - side * 3.19 * s) * boat.scale,
          seaLevel + 2.55 * boat.scale,
          boat.z + (-17.7 * s + side * 3.19 * c) * boat.scale
        );
        let nearest: T.Vector3 | undefined,
          distance = 13 * 13;
        for (const q of cleats) {
          const d = root.distanceToSquared(q);
          if (d < distance) {
            nearest = q;
            distance = d;
          }
        }
        if (!nearest) continue;
        let p = root;
        const up = new T.Vector3(0, 0.048, 0);
        for (let j = 1; j <= 4; j++) {
          const t = j * 0.25,
            q = root.clone().lerp(nearest, t);
          q.y -= 0.152 * Math.sqrt(distance) * t * (1 - t);
          edges.quad(p, p.clone().add(up), q, q.clone().add(up), 0xc7b99b);
          p = q;
        }
      }
    }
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

export function buildHarbour(group: T.Group) {
  buildTunnel(group);

  const motion = { time: { value: 0 }, tender: { value: new T.Vector4() } };
  const boats = moorYachts(group, seaLevel, motion.time);
  embankments(group, boats);
  const launch = buildLaunch(group, seaLevel, motion);
  buildSea(
    group,
    boats,
    [
      front,
      west,
      [
        [33, -37],
        [28, 30],
      ],
      [
        [-45, 24],
        [101, 35],
      ],
      [
        [-38, -23],
        [102, -13],
      ],
    ],
    motion,
    seaLevel
  );
  return (dt: number) => {
    motion.time.value += dt;
    launch();
  };
}
