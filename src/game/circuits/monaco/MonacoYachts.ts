import * as T from 'three';
import { seeded } from '../barcelona/BarcelonaMaterials';
import { projectTrack } from './MonacoLayout';

const alloy = 0xb9c6c5,
  white = 0xf6f5ea,
  teak = 0xb47c4c,
  glass = 0x203646;
const V = T.Vector3;

// Loft transverse hull sections from stern to bow. Each boat type is a
// single reusable, vertex-coloured mesh including its railings and rigging.
function yacht(type: number) {
  const pos: number[] = [],
    rgb: number[] = [],
    ids: number[] = [];
  const tint = new T.Color();
  function quad(a: T.Vector3, b: T.Vector3, c: T.Vector3, d: T.Vector3, col: number, top = col) {
    const i = pos.length / 3;
    for (const v of [a, b, c, d]) {
      pos.push(v.x, v.y, v.z);
      tint.setHex(v === b || v === c ? top : col);
      rgb.push(tint.r, tint.g, tint.b);
    }
    ids.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  function beam(a: T.Vector3, b: T.Vector3, r: number, col: number) {
    const dir = b.clone().sub(a).normalize();
    const u = new V().crossVectors(dir, Math.abs(dir.y) > 0.9 ? new V(1, 0, 0) : new V(0, 1, 0)).setLength(r);
    const v = new V().crossVectors(dir, u);
    for (const w of [u, v]) quad(a.clone().sub(w), a.clone().add(w), b.clone().add(w), b.clone().sub(w), col);
  }
  // Polygon sweep for teak platforms, swept-back glazing and sun decks.
  function deck(
    stern: number,
    bow: number,
    half: number,
    y: number,
    h: number,
    col: number,
    lean = 0,
    roof = col
  ) {
    const contour = (y: number, r: number) => {
      return [
        [stern + r, -half * 0.84],
        [stern + 0.65 + r, -half],
        [bow - 1.6 - r, -half],
        [bow - r, -half * 0.52],
        [bow - r, half * 0.52],
        [bow - 1.6 - r, half],
        [stern + 0.65 + r, half],
        [stern + r, half * 0.84],
      ].map(([x, z]) => new V(x, y, z));
    };
    const lo = contour(y, 0),
      hi = contour(y + h, lean);
    for (let i = 0; i < 8; i++) {
      const n = (i + 1) % 8;
      quad(lo[i], hi[i], hi[n], lo[n], col);
    }
    for (let i = 0; i < 3; i++) quad(hi[i], hi[i + 1], hi[6 - i], hi[7 - i], roof);
  }
  function dome(x: number, y: number, z: number, r: number) {
    let last = new V(x + r, y, z);
    for (let i = 1; i <= 7; i++) {
      const p = new V(x + Math.cos((i * Math.PI * 2) / 7) * r, y, z + Math.sin((i * Math.PI * 2) / 7) * r),
        bottom = new V(0, -r * 0.72, 0),
        top = new V(x, y + 0.52 * r, z);
      quad(last.clone().add(bottom), last, p, p.clone().add(bottom), 0xc7d4da, white);
      const n = pos.length / 3;
      pos.push(...last.toArray(), ...top.toArray(), ...p.toArray());
      rgb.push(0.94, 0.94, 0.93, 1, 1, 1, 0.94, 0.94, 0.93);
      ids.push(n, n + 1, n + 2);
      last = p;
    }
  }
  // Keel narrows at the waterline, the sheer line rises at the bow.
  const stations = [
    [-18, 0.84, 0],
    [-13, 0.97, 0],
    [-4, 1, 0],
    [6, 0.99, 0.08],
    [11, 0.88, 0.25],
    [16, 0.58, 0.64],
    [18, 0.33, 0.84],
    [20, 0.005, 1],
  ];
  const skin = type === 1 ? 0x22394c : type === 2 ? 0xa2adb2 : 0xe9ebe9;
  for (const side of [-1, 1]) {
    let prev: T.Vector3[] | undefined;
    for (const [x, w, sheer] of stations) {
      const p = (y: number, flare: number, rx = 0) =>
        new V(x + rx * sheer, y + sheer * 0.86, side * 4.32 * w * flare);
      const a = [
        p(-1.5, 0.75, -2),
        p(0.26, 0.9, -1.2),
        p(0.43, 0.92, -1),
        p(1.42, 0.97, -0.6),
        p(1.96, 0.98, -0.38),
        p(2.94, 1),
        p(3.12, 1),
        p(3.12, 0),
      ];
      if (prev) {
        const cols = [0x213336, 0xe5e4d8, skin, x > 14 || x < -10 ? skin : glass, skin, alloy, teak];
        for (let i = 0; i < 7; i++) quad(prev[i], prev[i + 1], a[i + 1], a[i], cols[i]);
        if (type !== 3) {
          const lift = new V(0, 0.84, 0);
          beam(prev[6].clone().add(lift), a[6].clone().add(lift), 0.048, alloy);
          beam(prev[6], prev[6].clone().add(lift), 0.033, white);
        }
      }
      prev = a;
    }
    if (type !== 3) {
      // Framed cabin windows and a compact foredeck seating pad.
      for (let j = 0; j < 6; j++) {
        const x = -8 + 3 * j;
        beam(new V(x, 4.14, 3.54 * side), new V(x + 0.35, 5.75, 3.54 * side), 0.085, 0xc0caca);
      }
      beam(new V(-15.4, 3.1, 3.38 * side), new V(-14.35, 5.9, 3.38 * side), 0.15, white);
      beam(new V(-16.9, 0.8, 2.77 * side), new V(-19.1, 1.96, 2.77 * side), 0.064, white);
      beam(new V(-19.1, 1.96, 2.77 * side), new V(-19.1, 0.63, 2.77 * side), 0.049, white);
      for (let j = 0; j < 3; j++) {
        const x = -13.6 + 7 * j;
        beam(new V(x, 3.6, 4.14 * side), new V(x, 1.2, 4.72 * side), 0.045, 0x596468);
        beam(new V(x, 2.38, 4.51 * side), new V(x, 1.22, 4.72 * side), 0.25, 0x1e2d40);
      }
    }
  }
  quad(
    new V(-18, -0.34, -3.18),
    new V(-18, 3.12, -3.63),
    new V(-18, 3.12, 3.63),
    new V(-18, -0.34, 3.18),
    skin,
    white
  );
  deck(-19.5, -15, 3.56, 0.36, 0.35, white, 0, teak);
  deck(-11, 11, 3.64, 3.12, 1.02, white);
  deck(-11, 11, 3.52, 4.14, 1.54, glass, 1.25, alloy);
  deck(-15, 9.82, 3.87, 5.68, 0.37, white, 0, teak);
  deck(-8, 8.52, 3.14, 6.05, 0.56, white);
  deck(-8, 8.52, 3.07, 6.61, 1.44, 0x142a37, 1.46);
  deck(-11, 7.36, 3.4, 8.05, 0.34, white);
  const height = type === 2 ? 10.77 : 8.39;
  if (type === 2) {
    deck(-6, 5.2, 2.7, 8.39, 1.97, glass, 0.6);
    deck(-8, 4.91, 2.95, 10.36, 0.41, white);
  }
  if (type !== 3) {
    deck(11.45, 15.2, 2.28, 3.41, 0.4, white, 0, 0xc3b39e);
    deck(-16.4, -13, 2.68, 3.12, 0.96, 0xab9c89, 0, white);
    deck(-13.84, -11, 2.75, 6.05, 0.62, alloy, 0, type === 1 ? 0x25445d : 0xf1dfbb);
    for (let i = 0; i < 5; i++) {
      const y = 1 + i * 0.41;
      quad(
        new V(-19.36 + i * 0.3, y, -2.36),
        new V(-19.36 + i * 0.3, y, 2.36),
        new V(-18.98 + i * 0.3, y, 2.36),
        new V(-18.98 + i * 0.3, y, -2.36),
        teak
      );
    }
    for (const side of [-1, 1]) {
      beam(new V(-9.46, 6, 3.2 * side), new V(-8.1, 8.05, 3.2 * side), 0.15, white);
      beam(new V(-3, height, 2.21 * side), new V(-3, height + 1.5, 2.21 * side), 0.22, alloy);
      dome(-3, height + 1.7, 2.21 * side, 0.86);
      beam(new V(-1, height + 2.2, 1.26 * side), new V(-1.4, height + 5.25, 1.26 * side), 0.04, 0x334040);
    }
    // Red and white ensign at the gangway.
    beam(new V(-17.2, 3.1, 0), new V(-18, 5.8, 0), 0.044, alloy);
    for (let i = 0; i < 2; i++) {
      const y = 4.7 + i * 0.55;
      quad(
        new V(-17.8, y, 0),
        new V(-17.8, y + 0.55, 0),
        new V(-18.56, y + 0.46, 1.66),
        new V(-18.56, y - 0.09, 1.66),
        i ? 0xe42d30 : white
      );
    }
  }
  beam(new V(-0.1, height, 0), new V(-2, height + 3.06, 0), 0.57, white);
  beam(new V(-2, height + 3, 0), new V(-2, height + 6, 0), 0.064, 0x37414c);
  beam(new V(-2, height + 2.38, -2.86), new V(-2, height + 2.38, 2.86), 0.14, white);
  dome(-2, height + 3.25, 0, 0.66);
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3));
  geo.setIndex(ids);
  geo.computeVertexNormals();
  return geo;
}

export type Berth = { x: number; z: number; angle: number; scale: number };
export function moorYachts(group: T.Group, sea: number) {
  const rand = seeded(2457),
    classes: Berth[][] = [[], [], [], []];
  const boats: Berth[] = [];
  function row(
    x: number,
    z: number,
    along: number,
    angle: number,
    count: number,
    separation: number,
    length: number,
    far = false
  ) {
    for (let i = 0; i < count; i++) {
      const scale = (length * (0.77 + 0.22 * rand())) / 40,
        a = angle + (rand() - 0.5) * 0.043;
      const berth = {
        x: x + Math.cos(along) * i * separation + Math.cos(a) * (scale * 20 + 1.22),
        z: z + Math.sin(along) * i * separation + Math.sin(a) * (scale * 20 + 1.22),
        angle: a,
        scale,
      };
      if (projectTrack(berth.x, berth.z).distance < scale * 20 + 8.7) continue;
      classes[far ? 3 : scale > 1.3 ? 2 : rand() > 0.64 ? 1 : 0].push(berth);
      boats.push(berth);
    }
  }
  const pi = Math.PI;
  row(247, 35, pi * 0.54, pi * 1.04, 13, 13.4, 46);
  row(209, 224, pi * 0.54, pi * 1.04, 8, 15.7, 56);
  row(115, -25, 0, pi * 0.5, 4, 12, 43);
  row(-130, -29, 0, pi * 0.5, 7, 12.7, 44);
  row(-177, 2, 0, pi * 0.5, 4, 9.8, 33);
  row(-186, 88, pi * 0.5, 0, 12, 14, 49);
  row(-188, 264, pi * 0.5, 0, 4, 16, 57);
  row(-39, 33, 0.075, pi * 0.5 + 0.075, 12, 11.1, 37, true);
  row(65, 332, 0.09, -pi * 0.5 + 0.09, 5, 17, 59, true);
  row(183, 405, pi * 0.5, pi, 9, 15, 54, true);
  row(-133, 429, 0.94, -0.63, 7, 22, 77, true);
  // A pair of superyachts at anchor outside the breakwater.
  row(-76, 867, -0.2, 0.65, 2, 210, 100, true);
  const paint = new T.MeshStandardMaterial({
    roughness: 0.36,
    metalness: 0.16,
    side: T.DoubleSide,
    vertexColors: true,
  });
  for (let i = 0; i < 4; i++) {
    const list = classes[i];
    if (!list.length) continue;
    const mesh = new T.InstancedMesh(yacht(i), paint, list.length);
    mesh.name = 'Port Hercule · pontones ' + (i + 1);
    const t = new T.Object3D();
    list.forEach((v, n) => {
      t.position.set(v.x, sea, v.z);
      t.rotation.y = -v.angle;
      t.scale.setScalar(v.scale);
      t.updateMatrix();
      mesh.setMatrixAt(n, t.matrix);
    });
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return boats;
}
