import { MathUtils } from 'three';
import { coordinates } from './MonacoSurvey';

export const LAP_LENGTH = 3337;
export const STEP = LAP_LENGTH / 1668;
export const PIT_ZONE = { minX: -67, maxX: 55, minZ: -115, maxZ: -100 };
export const pitEntry: [number, number][] = [
  [-222.3, -52.3],
  [-221.7, -62.3],
  [-219, -68],
  [-214, -72],
  [-207, -73],
  [-183, -68],
  [-174, -69],
  [-151, -80],
  [-138, -85],
  [-123, -90],
  [-103, -96],
  [-78, -102],
  [-65, -104],
];
export const pitExit: [number, number][] = [
  [42, -104],
  [58, -104],
  [75, -106.5],
  [93, -109],
  [103, -111],
  [110, -113.6],
  // Align with the boulevard before returning steering control at the merge.
  [115, -115.45],
  [118, -116.24],
  [120, -116.5],
  [122, -116.5],
  [124, -116.2],
];
export const TUNNEL_START = 1670,
  TUNNEL_END = 2130,
  TUNNEL_BAYS = 76;
export const corners = [
  315, 599, 878, 1012, 1231, 1375, 1465, 1548, 1875, 2207, 2247, 2488, 2642, 2683, 2812, 2837, 2972, 3040,
  3131,
];
// Heights relative to the quay. Smooth gradients avoid a step in the wheel plane at crests.
const grade = [
  [0, 0],
  [302, 0],
  [342, 1.3],
  [542, 16],
  [710, 30],
  [849, 38.5],
  [934, 41.8],
  [1016, 39.6],
  [1110, 35],
  [1225, 26],
  [1300, 21.5],
  [1375, 15.2],
  [1455, 8.5],
  [1550, 0],
  [3337, 0],
];
const widths = [
  [0, 6.6],
  [195, 6.9],
  [295, 5.75],
  [321, 5.15],
  [446, 5.9],
  [720, 5.5],
  [865, 6.3],
  [1010, 6.2],
  [1200, 5.5],
  [1305, 4.9],
  [1375, 4.8],
  [1475, 5],
  [1550, 5.35],
  [1700, 5.8],
  [2100, 5.8],
  [2210, 5.2],
  [2275, 5.1],
  [2440, 5.6],
  [2500, 5.35],
  [2650, 5.6],
  [2780, 5.25],
  [2840, 5.05],
  [3035, 5.2],
  [3085, 5.7],
  [3131, 5.05],
  [3255, 6.6],
  [3337, 6.6],
];
function profile(table: number[][], s: number) {
  let i = 1;
  while (i < table.length - 1 && table[i][0] < s) i++;
  const a = table[i - 1],
    b = table[i],
    p = table[Math.max(0, i - 2)],
    q = table[Math.min(table.length - 1, i + 1)];
  const h = b[0] - a[0],
    u = (s - a[0]) / h,
    v = 1 - u;
  const ma = (a[1] - p[1]) * (b[1] - a[1]) > 0 ? (b[1] - p[1]) / (b[0] - p[0]) : 0;
  const mb = (q[1] - b[1]) * (b[1] - a[1]) > 0 ? (q[1] - a[1]) / (q[0] - a[0]) : 0;
  return a[1] + (b[1] - a[1]) * u * u * (3 - 2 * u) + h * u * v * (ma * v - mb * u);
}
const wrap = (s: number) => ((s % LAP_LENGTH) + LAP_LENGTH) % LAP_LENGTH;
function point(s: number, axis: number) {
  const n = coordinates.length,
    k = (wrap(s) / LAP_LENGTH) * n * 0.5,
    i = Math.floor(k),
    t = k - i,
    j = i * 2 + axis;
  const a = coordinates[(j + n - 2) % n],
    b = coordinates[j % n],
    c = coordinates[(j + 2) % n],
    d = coordinates[(j + 4) % n];
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}
function node(s: number) {
  const dx = point(s + 0.4, 0) - point(s - 0.4, 0),
    dz = point(s + 0.4, 1) - point(s - 0.4, 1),
    len = Math.hypot(dx, dz);
  return {
    s,
    x: point(s, 0),
    z: point(s, 1),
    y: profile(grade, s),
    dx: dx / len,
    dz: dz / len,
    halfWidth: profile(widths, s),
    slope: profile(grade, wrap(s + 0.5)) - profile(grade, wrap(s - 0.5)),
  };
}
const samples = Array.from({ length: LAP_LENGTH }, (_, i) => node(i));
export type MonacoSample = ReturnType<typeof node> & { left: number; right: number };
export function sampleTrack(metres: number): MonacoSample {
  const s = wrap(metres),
    i = Math.floor(s),
    t = s - i,
    a = samples[i],
    b = samples[(i + 1) % LAP_LENGTH],
    halfWidth = a.halfWidth + (b.halfWidth - a.halfWidth) * t;
  return {
    s,
    left: halfWidth,
    right: halfWidth,
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    y: a.y + (b.y - a.y) * t,
    dx: a.dx + (b.dx - a.dx) * t,
    dz: a.dz + (b.dz - a.dz) * t,
    slope: a.slope + (b.slope - a.slope) * t,
    halfWidth,
  };
}
// Cache candidates by city block. Adjacent hairpin legs are compared by actual distance.
const index = new Map<number, number[]>();
for (let i = 0; i < samples.length; i += 4) {
  const p = samples[i],
    cx = Math.floor(p.x / 20),
    cz = Math.floor(p.z / 20);
  for (let x = cx - 1; x <= cx + 1; x++)
    for (let z = cz - 1; z <= cz + 1; z++) {
      const key = x * 4096 + z;
      let list = index.get(key);
      if (!list) index.set(key, (list = []));
      list.push(i);
    }
}
export function projectTrack(x: number, z: number) {
  const list = index.get(Math.floor(x / 20) * 4096 + Math.floor(z / 20));
  let best = Infinity,
    at = 0;
  function consider(i: number) {
    const p = samples[i],
      q = (x - p.x) ** 2 + (z - p.z) ** 2;
    if (q < best) {
      best = q;
      at = i;
    }
  }
  if (list) for (let k = 0; k < list.length; k++) consider(list[k]);
  if (best > 400) for (let i = 0; i < samples.length; i += 4) consider(i);
  const near = at;
  for (let j = -3; j <= 3; j++) consider(wrap(near + j));
  const a = samples[at],
    p = sampleTrack(at + Math.min(0.5, Math.max(-0.5, (x - a.x) * a.dx + (z - a.z) * a.dz)));
  const d = (z - p.z) * p.dx - (x - p.x) * p.dz;
  return { ...p, d, lateral: d, distance: Math.hypot(x - p.x, z - p.z) };
}
export function roadAttitude(x: number, z: number, yaw: number) {
  const p = projectTrack(x, z),
    s = Math.sin(yaw),
    c = Math.cos(yaw);
  const forward = p.slope * (s * p.dx + c * p.dz);
  return { y: p.y, forward, pitch: -Math.atan(forward), roll: Math.atan(p.slope * (c * p.dx - s * p.dz)) };
}

// X is not monotone at La Rascasse. Parameterise that branch by its own
// arc length so stopped cars queue behind one another before the 60 km/h line.
const distances = [0];
for (let i = 1; i < pitEntry.length; i++) {
  const [x, z] = pitEntry[i],
    [a, b] = pitEntry[i - 1];
  distances.push(distances[i - 1] + Math.hypot(x - a, z - b));
}
export const entryLength = distances[distances.length - 1];
export function entryAt(s: number, pos: { x: number; z: number }) {
  let i = 1;
  while (i < distances.length - 1 && s > distances[i]) i++;
  const t = (s - distances[i - 1]) / (distances[i] - distances[i - 1]);
  pos.x = MathUtils.lerp(pitEntry[i - 1][0], pitEntry[i][0], t);
  pos.z = MathUtils.lerp(pitEntry[i - 1][1], pitEntry[i][1], t);
}
export function exitAt(x: number) {
  let i = 1;
  while (i < pitExit.length - 1 && x > pitExit[i][0]) i++;
  const [a, b] = pitExit[i - 1],
    [u, v] = pitExit[i];
  return MathUtils.lerp(b, v, MathUtils.clamp((x - a) / (u - a), 0, 1));
}

// The race clock measures distance to the timing line on the main circuit.
// The pit branch is shorter. Smooth its polyline over one vehicle wheelbase.
export const PIT_BRANCH_REMAINING = LAP_LENGTH - 3070;
export function courseCarPit(remaining: number, run: number) {
  const progress = (entryLength + 65) * (1 - remaining / PIT_BRANCH_REMAINING);
  const pos = { x: 0, z: 0 };
  if (progress >= entryLength) {
    pos.x = progress - entryLength - 65 + run;
    pos.z = -104 - 7.5 * MathUtils.smootherstep(run, 7, 40);
  } else {
    const before = { x: 0, z: 0 },
      after = { x: 0, z: 0 };
    entryAt(progress, pos);
    entryAt(progress - 2, before);
    entryAt(progress + 2, after);
    pos.x = 0.5 * pos.x + 0.25 * (before.x + after.x);
    pos.z = 0.5 * pos.z + 0.25 * (before.z + after.z);
  }
  return pos;
}
