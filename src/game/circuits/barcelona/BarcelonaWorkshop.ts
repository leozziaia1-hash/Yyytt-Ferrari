import * as THREE from 'three';
import { pitAtlas, header, tiles as t, teams, type Rect } from './BarcelonaPitAtlas';

const steel = 0x9ca5ab,
  dark = 0x1b2028,
  rubber = 0x101115,
  red = 0xe01119,
  white = 0xeef1f4,
  front = Math.PI,
  side = front / 2;
const pitch = 44 / 3;

function detailKit() {
  const map = pitAtlas();
  const print = new THREE.MeshBasicMaterial({
    map,
    side: THREE.DoubleSide,
    vertexColors: true,
    alphaTest: 0.32,
    toneMapped: false,
  });
  const glass = new THREE.MeshStandardMaterial({
    map,
    emissiveMap: map,
    emissive: 0xa8bec6,
    metalness: 0.62,
    roughness: 0.165,
    envMapIntensity: 1.04,
  });
  const alloy = new THREE.MeshStandardMaterial({ metalness: 0.38, roughness: 0.38, emissive: 0x15191e });
  const cube = new THREE.BoxGeometry(),
    cylinder = new THREE.CylinderGeometry(1, 1, 1, 24);
  const led = new THREE.MeshBasicMaterial({ color: 0xf4fbff, toneMapped: false });
  const world = new THREE.Object3D(),
    color = new THREE.Color(),
    up = new THREE.Vector3(0, 1, 0);
  function batch(group: THREE.Group, name: string) {
    function shapes(shape: THREE.BufferGeometry, material: THREE.Material) {
      const ms: number[] = [],
        cs: number[] = [];
      function add(col: number) {
        world.updateMatrix();
        world.matrix.toArray(ms, ms.length);
        color.setHex(col).toArray(cs, cs.length);
      }
      function finish() {
        if (!ms.length) return;
        const m = new THREE.InstancedMesh(shape, material, ms.length / 16);
        m.name = name;
        m.instanceMatrix.array.set(ms);
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cs), 3);
        m.receiveShadow = true;
        group.add(m);
      }
      return { add, finish };
    }
    const metal = shapes(cube, alloy),
      light = shapes(cube, led),
      round = shapes(cylinder, alloy);
    function box(x: number, y: number, z: number, w: number, h: number, d: number, tint: number, tilt = 0) {
      world.position.set(x, y, z);
      world.scale.set(w, h, d);
      world.rotation.set(tilt, 0, 0);
      if (tint === 0xffffff) light.add(tint);
      else metal.add(tint);
    }
    function tube(x: number, y: number, z: number, r: number, h: number, tint: number, tilt = 0) {
      world.position.set(x, y, z);
      world.scale.set(r, h, r);
      world.rotation.set(tilt, 0, 0);
      round.add(tint);
    }
    function hose(points: number[][], width: number, tint: number) {
      const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
      const ends = curve.getPoints(20);
      for (let i = 1; i < ends.length; i++) {
        const a = ends[i - 1],
          b = ends[i];
        world.position.lerpVectors(a, b, 0.5);
        world.scale.set(width, a.distanceTo(b) + width * 0.36, width);
        world.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize());
        metal.add(tint);
      }
    }
    function sheets(mat: THREE.Material) {
      const xyz: number[] = [],
        uv: number[] = [],
        colors: number[] = [],
        indices: number[] = [];
      const point = new THREE.Vector3();
      function face(
        tile: Rect,
        x: number,
        y: number,
        z: number,
        w: number,
        h: number,
        angle = front,
        tilt = 0,
        tint = 0xffffff
      ) {
        const [a, b, u, v] = tile,
          base = xyz.length / 3;
        world.rotation.set(tilt, angle, 0, 'YXZ');
        for (const j of [-1, 1])
          for (const i of [-1, 1]) {
            point.set(i * w * 0.5, j * h * 0.5, 0).applyQuaternion(world.quaternion);
            xyz.push(x + point.x, y + point.y, z + point.z);
            color.setHex(tint).toArray(colors, colors.length);
            uv.push((a + (i > 0 ? u - 3 : 3)) / 2048, 1 - (b + (j > 0 ? 3 : v - 3)) / 2048);
          }
        indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
      }
      function finish() {
        if (!indices.length) return;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        const m = new THREE.Mesh(geo, mat);
        m.name = name + ' · revestiments';
        group.add(m);
      }
      return { face, finish };
    }
    const labels = sheets(print),
      glazing = sheets(glass);
    return {
      box,
      tube,
      hose,
      face: labels.face,
      glass: glazing.face,
      finish() {
        for (const b of [metal, light, round, labels, glazing]) b.finish();
      },
    };
  }
  return batch;
}
type Batch = ReturnType<ReturnType<typeof detailKit>>;

function trolley({ box, tube, face }: Batch, x: number, z: number, accent: number) {
  // Two cradles with slicks, hub fasteners and transport castors.
  for (const d of [-1, 1])
    for (const a of [-1, 1]) {
      const u = x + d * 0.81,
        b = z + a * 0.31;
      box(u, 0.97, b, 0.045, 1.66, 0.045, steel);
      tube(u, 0.108, b, 0.088, 0.062, rubber, side);
      tube(u, 0.108, b - 0.035, 0.039, 0.018, steel, side);
    }
  for (let j = 0; j < 2; j++) {
    const y = 0.24 + j * 0.804;
    box(x, y, z, 1.72, 0.1, 0.76, dark);
    box(x, y, z - 0.395, 1.72, 0.046, 0.026, accent);
    for (const a of [-1, 1]) {
      const u = x + 0.396 * a;
      tube(u, y + 0.398, z, 0.365, 0.43, rubber, side);
      for (const b of [-1, 1]) tube(u, y + 0.398, z + b * 0.212, 0.351, 0.041, 0x1c1c20, side);
      face(t.reel, u, y + 0.398, z - 0.237, 0.709, 0.709);
      tube(u, y + 0.398, z - 0.24, 0.038, 0.03, steel, side);
    }
  }
  box(x, 1.81, z + 0.31, 1.68, 0.048, 0.045, steel);
}

function emergencyKit({ box, tube, face, hose }: Batch, x: number) {
  face(t.hazard, x, 0.38, -104.32, 0.81, 0.17);
  face(t.fire, x, 1.6, -104.32, 0.29, 0.26);
  box(x, 0.15, -104.44, 0.36, 0.25, 0.3, dark);
  tube(x, 0.62, -104.44, 0.134, 0.82, red);
  tube(x, 1.05, -104.44, 0.099, 0.085, red);
  tube(x, 0.66, -104.44, 0.136, 0.26, white);
  tube(x, 0.26, -104.44, 0.135, 0.08, rubber);
  box(x, 1.14, -104.44, 0.05, 0.13, 0.048, steel);
  box(x + 0.059, 1.21, -104.44, 0.19, 0.04, 0.05, rubber);
  tube(x, 1.12, -104.49, 0.044, 0.035, white, side);
  hose(
    [
      [x, 1.12, -104.44],
      [x - 0.155, 1.17, -104.44],
      [x - 0.21, 1, -104.44],
      [x - 0.176, 0.46, -104.45],
    ],
    0.033,
    rubber
  );
}

function fitWorkshop(batch: Batch, x: number, team: number) {
  const { face, box, tube, hose } = batch;
  const accent = parseInt(teams[team][2].slice(1), 16),
    active = team < 2;
  face(t.floor, x, 0.026, -94.55, 13.98, 18.86, 0, -side);
  for (let j = 0; j < 4; j++) {
    const z = -101.605 + j * 4.08;
    face(t.ceiling, x, 4.355, z, 13.86, 4.068, 0, side);
    box(x, 4.31, z + 2, 13.86, 0.079, 0.095, steel);
    for (const d of [-1, 1]) {
      box(x + d * 2.88, 4.13, z, 0.16, 0.22, 4.08, dark);
      box(x + d * 2.88, 3.994, z, 0.33, 0.06, 3.97, 0xffffff);
      box(x + d * 5.09, 4.19, z, 0.37, 0.09, 3.71, 0xffffff);
      box(x + d * 2.92, 4.078, z, 0.31, 0.043, 3.99, accent);
    }
  }
  for (const d of [-1, 1]) {
    const u = x + d * 6.87,
      angle = -d * side;
    face(t.wall, u, 2.139, -95.12, 17.41, 4.22, angle);
    box(u - d * 0.045, 3.42, -95.1, 0.18, 1.01, 17.42, accent);
    box(u - d * 0.136, 2.866, -95.1, 0.078, 0.099, 17.42, 0xffffff);
    box(u - d * 0.067, 0.18, -95.1, 0.18, 0.27, 17.42, dark);
    for (let j = 0; j < 4; j++) {
      const z = -102.28 + j * 4.04;
      box(u - d * 0.19, 1.97, z, 0.33, 1.42, 2.43, rubber);
      face(
        [t.track, t.scope, t.tyres, t.times][d === -1 ? j : 3 - j],
        u - d * 0.37,
        1.97,
        z,
        2.27,
        1.24,
        angle
      );
      box(u - d * 0.39, 0.63, z, 0.75, 1.07, 2.49, dark);
      box(u - d * 0.42, 1.176, z, 0.86, 0.06, 2.59, steel);
      face(t.drawers, u - d * 0.777, 0.65, z, 2.41, 0.94, angle);
      box(u - d * 0.8, 0.119, z, 0.043, 0.073, 2.43, accent);
      for (const s of [-1, 1]) box(u - d * 0.42, 3.98, z + s * 1.01, 0.65, 0.089, 0.092, steel);
    }
    const v = x + d * 5.11;
    trolley(batch, v, -101.36 + d * 0.98, accent);
    // Service cabinet and laptop beside each work area.
    for (const z of [-96.42, -90.84]) {
      box(v, 0.627, z, 1.9, 1.02, 0.92, accent);
      box(v, 1.15, z, 2, 0.079, 0.99, steel);
      box(v, 0.62, z - 0.48, 1.84, 0.93, 0.056, rubber);
      face(t.drawers, v, 0.608, z - 0.512, 1.81, 0.94);
      for (const s of [-1, 1]) box(v + s * 0.774, 0.09, z, 0.106, 0.17, 0.69, rubber);
      box(v, 1.237, z, 0.65, 0.049, 0.4, dark);
      box(v, 1.442, z + 0.16, 0.643, 0.412, 0.035, rubber, 0.16);
      face(t.scope, v, 1.44, z + 0.136, 0.617, 0.375, front, -0.16);
    }
    const v2 = x + d * 3.97;
    box(v2, 3.89, -99.19, 0.45, 0.62, 0.48, steel);
    tube(v2, 3.653, -99.19, 0.288, 0.52, dark, side);
    tube(v2, 3.653, -99.47, 0.229, 0.056, accent, side);
    tube(v2, 3.653, -99.515, 0.078, 0.043, steel, side);
    hose(
      [
        [v2, 3.65, -99.39],
        [v2 + 0.28 * d, 2.9, -99.37],
        [v2 + 0.6 * d, 1.96, -99.29],
        [v2 + 1.12 * d, 1.88, -98.6],
        [v2 + 1.19 * d, 3.8, -98.4],
      ],
      0.041,
      rubber
    );
    if (active) {
      // Pressure bottles on a carrier, paired necks, guards, valves and hoses.
      for (const sign of [-1, 1]) {
        const u = x + 5.73 * d + sign * 0.206,
          z = -103.41;
        tube(u, 0.806, z, 0.162, 1.43, 0x292d32);
        tube(u, 1.536, z, 0.144, 0.146, white);
        tube(u, 1.64, z, 0.093, 0.092, steel);
        tube(u, 1.74, z, 0.051, 0.172, 0xb18648);
        for (const y of [0.35, 1.28]) tube(u, y, z, 0.17, 0.07, steel);
        box(u, 1.842, z, 0.183, 0.042, 0.063, red);
        tube(u, 1.73, z - 0.068, 0.061, 0.071, white, side);
        hose(
          [
            [u, 1.732, z],
            [u + 0.18 * d, 1.51, z - 0.22],
            [u + 0.13 * d, 0.522, z - 0.255],
            [u + 0.29 * d, 0.22, z - 0.19],
            [u + 0.3 * d, 0.97, z + 0.04],
          ],
          0.018,
          rubber
        );
      }
      box(x + 5.73 * d, 0.098, -103.41, 0.87, 0.15, 0.57, rubber);
    }
  }
  // Recessed rear data wall with real depth to the monitor housings.
  for (let j = -2; j <= 2; j++) {
    const u = x + j * 2.65;
    box(u, 2.128, -87.29, 2.565, 1.65, 0.18, rubber);
    face([t.tyres, t.times, t.track, t.scope, t.times][j + 2], u, 2.103, -87.396, 2.42, 1.412);
    face(t.drawers, u, 0.63, -87.255, 2.414, 0.964);
    box(u, 3.09, -87.29, 2.4, 0.066, 0.172, 0xffffff);
  }
  box(x, 3.58, -87.19, 12.95, 0.847, 0.337, accent);
  face(header(team), x, 3.575, -87.369, 11.31, 0.815);
  if (active) {
    serviceBoom(batch, x);
    for (const d of [-1, 1]) {
      // Pneumatic service rails stop over the workshop, clear of the crew.
      const u = x + d * 1.875;
      box(u, 3.93, -95.7, 0.1, 0.17, 12.54, dark);
      for (const z of [-100.69, -96.33, -91.52]) {
        box(u, 4.16, z, 0.054, 0.4, 0.054, steel);
        box(u, 3.836, z, 0.29, 0.14, 0.67, red);
        hose(
          [
            [u, 3.88, z],
            [u, 3.092, z + 0.48],
            [u, 2.92, z + 1.49],
            [u, 3.87, z + 2.18],
          ],
          0.028,
          rubber
        );
      }
    }
  }
}

function arcade(batch: Batch, i: number) {
  const { box, face, glass } = batch,
    x = (i - 1.5) * pitch,
    left = x - pitch / 2;
  const team = i === 0 ? 0 : i === 3 ? 1 : 2 + (i % 4);
  const color = parseInt(teams[team][2].slice(1), 16);
  const open = i % 3 !== 2;
  // Metal reveals, winders and a trench drain flush with the apron.
  box(x, 4.366, -104.091, 13.88, 0.912, 0.439, dark);
  face(header(team), x, 4.372, -104.32, 13.796, 0.827);
  box(x, 3.89, -104.19, 13.82, 0.076, 0.258, 0xffffff);
  for (const d of [-1, 1]) {
    box(x + d * 6.806, 1.948, -104.022, 0.18, 3.871, 0.347, dark);
    box(x + d * 6.721, 1.948, -104.19, 0.046, 3.86, 0.081, steel);
    box(x + d * 6.854, 1.947, -104.209, 0.057, 3.858, 0.073, color);
    face(t.drain, x + d * 3.398, 0.037, -104.142, 6.795, 0.246, 0, -side);
    box(x + d * 4.967, 5.374, -105.962, 2.49, 0.14, 0.498, steel, 0.361);
    face(t.led, x + d * 4.967, 5.277, -105.93, 2.35, 0.373, 0, side + 0.361);
    box(x + d * 6.096, 5.377, -105.93, 0.105, 0.36, 0.16, dark);
  }
  for (let j = 0; j < 6; j++) {
    const u = left + ((j + 0.5) * pitch) / 6;
    // Ribbed underside of the overhang with cable trunking and spot lighting.
    face(t.steel, u, 5.569, -106.353, 2.324, 4.733, 0, side + 0.361, 0x797e88);
    box(u, 6.31, -108.421, 2.436, 0.099, 0.149, dark);
    box(u, 6.297, -108.5, 2.37, 0.069, 0.086, steel);
    box(u, 10.934, -106.483, 0.1, 0.117, 4.16, steel, -0.14);
    box(u, 9.045, -104.726, 0.058, 3.72, 0.127, dark);
  }
  if (i < 6 || i % 3 === 0) emergencyKit(batch, left);
  if (open) fitWorkshop(batch, x, team);
  else {
    for (let j = 0; j < 10; j++) box(x, 0.32 + j * 0.354, -103.685, 13.55, 0.026, 0.06, 0x732024);
    box(x, 0.067, -103.723, 13.6, 0.116, 0.109, rubber);
  }
  glass(t.windows, x, 9.03, -104.64, pitch - 0.01, 3.78);
  glass(t.windows, x, 9.03, -84.897, pitch - 0.01, 3.78, 0);
  for (const y of [8.14, 10.13]) box(x, y, -104.77, pitch, 0.058, 0.103, steel);
  box(x, 11.381, -108.768, pitch, 0.23, 0.118, dark);
  box(x, 11.608, -108.782, pitch, 0.154, 0.164, white);
  for (const d of [-1, 1]) {
    box(x + 3.33 * d, 10.836, -106.461, 4.48, 0.058, 0.166, 0xffffff);
  }
  for (const y of [6.69, 8.07]) box(x, y, -108.765, pitch, 0.034, 0.054, steel);
  for (let j = 0; j < 8; j++) {
    const u = left + (j * pitch) / 8;
    box(u, 8.32, -108.774, 0.044, 0.33, 0.094, steel);
    box(u, 11.447, -108.858, 0.039, 0.418, 0.051, steel);
  }
  if (i % 3 === 0) {
    for (let j = -1; j < 2; j++) face(t.vent, x + j * 1.29, 12.192, -90.35, 0.91, 0.91);
    box(x - 2.263, 12.13, -89.366, 0.152, 0.956, 1.63, steel);
    for (let k = 0; k < 8; k++) box(x, 8.66 + k * 0.22, -82.657, 3.03, 0.095, 0.173, dark);
  }
}

function control(batch: Batch) {
  const { box, face, glass, tube } = batch;
  const x = -39,
    z = -95.7;
  for (let f = 0; f < 5; f++) {
    const y = 4.18 + f * 3.73,
      w = [16.75, 16.75, 18.8, 20.33, 17.41][f],
      depth = w + 1.9;
    for (const d of [-1, 1]) {
      const u = x + d * (w / 2 + 0.065),
        v = z + d * (depth / 2 + 0.065);
      glass(t.windows, x, y + 0.596, v, w, 2.359, d < 0 ? front : 0);
      glass(t.windows, u, y + 0.596, z, depth, 2.359, d * side);
      for (let j = 0; j <= 12; j++) {
        const a = j / 12 - 0.5;
        box(x + w * a, y + 0.509, v + d * 0.046, 0.081, 2.208, 0.148, steel);
        box(u + d * 0.046, y + 0.509, z + depth * a, 0.148, 2.208, 0.081, steel);
        if (f < 2 || f === 4) {
          box(x + w * a, y - 1.076, v + d * 0.312, 0.029, 1.35, 0.057, 0x53545a);
          box(u + d * 0.312, y - 1.076, z + depth * a, 0.057, 1.35, 0.029, 0x53545a);
        }
      }
      for (const h of [-0.395, 1.017]) {
        box(x, y + h, v + d * 0.11, w, 0.054, 0.086, dark);
        box(u + d * 0.11, y + h, z, 0.086, 0.054, depth, dark);
      }
      box(x, y + 1.609, v + d * 0.463, w + 0.9, 0.094, 0.12, dark);
      box(u + d * 0.463, y + 1.609, z, 0.12, 0.094, depth + 0.9, dark);
      for (let j = 0; j < 4; j++) {
        const q = j * 0.244;
        box(x, y - 2.034, v - d * q, w, 0.048, 0.09, j === 3 ? 0xffffff : steel);
        box(u - d * q, y - 2.034, z, 0.09, 0.048, depth, j === 3 ? 0xffffff : steel);
      }
    }
  }
  for (const d of [-1, 1]) {
    face(t.control, x, 6.793, z + d * 9.742, 9.091, 1.159, d < 0 ? front : 0);
    face(t.control, x + d * 8.796, 6.793, z, 9.091, 1.159, d * side);
    box(x + 8.315 * d, 1.1, z - 9.17, 0.169, 2.18, 0.4, dark);
    tube(x + 8.316 * d, 1.052, z - 9.732, 0.11, 2.094, steel);
    for (let k = 0; k < 4; k++) tube(x + 8.316 * d, 0.397 + k * 0.408, z - 9.732, 0.113, 0.179, red);
  }
  for (let j = 0; j < 5; j++) {
    const u = x + 6 - j * 3.23;
    face(t.vent, u, 25.476, z + 2.632, 1.185, 1.185);
    for (let k = 0; k < 3; k++) box(u, 26.714 + k * 0.35, z - 2.09, 0.472, 0.047, 0.061, steel);
  }
  for (let j = 0; j <= 14; j++) {
    const u = x - 8.659 + j * 1.24;
    box(u, 25.376, z - 9.037, 0.048, 1.13, 0.048, steel);
    if (j % 3 === 0) box(u, 24.8, z - 9.037, 0.32, 0.073, 0.29, dark);
  }
  for (const h of [25.217, 25.928]) box(x, h, z - 9.037, 17.46, 0.06, 0.06, steel);
}

// Feed compressed air and power from the front truss. The overhead reels
// stop above the technicians, keeping the entire working lane unobstructed.
function serviceBoom({ box, face, hose, tube }: Batch, x: number) {
  const black = 0x181a1d;
  for (const d of [-1, 1]) {
    const u = x + d * 2.35;
    box(u, 5.619, -107.95, 0.36, 1.161, 0.41, dark);
    for (const y of [5.12, 5.47, 5.89]) box(u, y, -107.95, 0.437, 0.056, 0.507, steel);
    box(u, 4.956, -109.609, 0.298, 0.205, 3.737, black);
    box(u, 4.942, -109.609, 0.307, 0.077, 3.688, red);
    box(u, 4.818, -109.61, 0.17, 0.041, 3.645, 0xffffff);
    for (const s of [-1, 1]) {
      box(u + s * 0.159, 5.147, -109.611, 0.051, 0.056, 3.613, steel);
      hose(
        [
          [u + s * 0.156, 5.45, -107.962],
          [u + s * 0.176, 5.51, -108.53],
          [u + s * 0.163, 5.293, -109.82],
          [u + s * 0.152, 5.146, -111.277],
        ],
        0.035,
        s === 1 ? red : rubber
      );
    }
    for (const z of [-108.694, -110.884]) {
      box(u, 4.747, z, 0.342, 0.143, 0.393, steel);
      tube(u, 4.534, z, 0.22, 0.33, black, side);
      tube(u, 4.534, z - 0.174, 0.185, 0.021, red, side);
      tube(u, 4.534, z - 0.196, 0.097, 0.022, steel, side);
      hose(
        [
          [u + 0.21, 4.571, z],
          [u + 0.27, 3.961, z],
          [u + 0.128, 3.658, z + 0.084],
          [u - 0.267, 3.805, z + 0.064],
          [u - 0.206, 4.522, z],
        ],
        0.031,
        rubber
      );
      box(u + 0.215, 4.149, z, 0.058, 0.167, 0.074, steel);
    }
  }
  box(x, 4.929, -111.35, 5.106, 0.198, 0.188, black);
  for (const d of [-1, 1]) box(x + d * 2.42, 4.93, -111.35, 0.233, 0.267, 0.233, red);
  if (x === -22) {
    box(x, 4.59, -111.35, 2.56, 0.63, 0.213, black);
    box(x + 2.35, 4.59, -110.46, 0.237, 0.63, 2.03, black);
    for (const z of [-110.93, -109.89]) box(x + 2.35, 4.95, z, 0.25, 0.19, 0.077, steel);
  }
  face(t.led, x, 4.917, -111.455, 2.1, 0.07);
}

// Motorhomes face the service road behind the pit building. Detail both
// exposed elevations so they read from the helicopter and rear straight.
function hospitality(batch: Batch) {
  const { box, face, glass } = batch;
  for (let i = 0; i < 10; i++) {
    const x = -10 + i * 32;
    for (const d of [-1, 1]) {
      const z = -20 + d * 10.686;
      for (const y of [2.4, 6.1]) {
        for (const s of [-1, 1]) glass(t.windows, x + 6.276 * s, y, z, 12.54, 2.284, d === 1 ? 0 : front);
        for (const s of [-1, 1]) glass(t.windows, x + d * 12.69, y, -20 + s * 5.306, 10.591, 2.29, d * side);
      }
      for (let j = -5; j <= 5; j++) {
        box(x + j * 2.489, 4.223, z + d * 0.05, 0.104, 6.97, 0.127, steel);
        box(x + d * 12.744, 4.223, -20 + j * 2.105, 0.127, 6.97, 0.103, steel);
      }
      for (const y of [1.035, 3.717, 4.748, 7.435]) {
        box(x, y, z + d * 0.071, 25.25, 0.126, 0.118, steel);
        box(x + d * 12.746, y, -20, 0.118, 0.126, 21.5, steel);
      }
      box(x, 3.945, z + d * 0.57, 25.615, 0.18, 1.54, dark);
      box(x, 4.059, z + d * 1.353, 25.615, 0.071, 0.071, white);
      for (const a of [-1, 1]) {
        box(x + a * 1.188, 1.644, z + d * 0.098, 2.325, 3.287, 0.118, dark);
        glass(t.windows, x + a * 1.188, 1.76, z + d * 0.177, 2.145, 2.87, d < 0 ? front : 0);
        box(x + a * 0.216, 1.61, z + d * 0.255, 0.056, 1.189, 0.081, steel);
      }
      box(x, 0.089, z + d * 0.53, 5.51, 0.191, 1.31, steel);
      box(x, 0.21, z + d * 0.297, 5.216, 0.066, 0.715, dark);
      for (const n of [-1, 1]) {
        box(x + n * 4.263, 1.85, z + d * 1.12, 0.166, 3.95, 0.166, steel);
        box(x + n * 4.263, 1.85, z + d * 1.22, 0.076, 3.54, 0.034, 0xffffff);
      }
      for (let k = 0; k < 4; k++) {
        face(t.vent, x - 8 + k * 5, 8.641, -20 + d * 1.373, 0.906, 0.862, d < 0 ? front : 0);
      }
    }
    for (let j = -1; j <= 1; j++) {
      box(x + 3.232 * j, 8.641, -13, 0.06, 1.139, 0.06, steel);
      box(x + 3.232 * j, 8.641, -27, 0.06, 1.139, 0.06, steel);
    }
    for (const z of [-13, -27]) for (const y of [8.665, 9.247]) box(x, y, z, 6.52, 0.083, 0.073, steel);
  }
}

export function buildWorkshops(group: THREE.Group) {
  const batch = detailKit();
  for (let start = 0; start < 22; start += 5) {
    const b = batch(group, 'Boxes · Montmeló');
    for (let i = start; i < Math.min(start + 5, 22); i++) arcade(b, i);
    b.finish();
  }
  const b = batch(group, 'Direcció de cursa');
  control(b);
  b.finish();
  const hotels = batch(group, 'Paddock · hospitalitat');
  hospitality(hotels);
  hotels.finish();
}
