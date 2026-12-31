import { SURVEY } from './BarcelonaSurvey';

export const LAP_LENGTH = 4657;
export const STEP = LAP_LENGTH / SURVEY.length;
export const PIT_ZONE = { minX: -106, maxX: 340, minZ: -120, maxZ: -104 };
export const APEXES = [843, 956, 1170, 1729, 2142, 2403, 2551, 2649, 2914, 3493, 3626, 3859, 4102, 4350];
export const PIT_WALL = { from: -182, to: 347, z: -120 };

// Distance along lap, outer limits on the left and right, half width of the road.
// The right limit includes the separate lane behind the pit wall.
const sections = [
  [0, 14, 26, 6.6],
  [290, 14, 26, 6.6],
  [355, 14, 21, 6.6],
  [442, 14, 17, 6.6],
  [558, 14, 11, 6.6],
  [755, 14, 11, 6.6],
  [796, 20, 12, 6.9],
  [820, 42, 13, 7],
  [854, 76, 15, 7],
  [884, 70, 19, 7],
  [932, 43, 33, 6.6],
  [960, 21, 33, 6.5],
  [1010, 18, 28, 6.5],
  [1080, 26, 15, 6.1],
  [1160, 37, 13, 6.1],
  [1260, 37, 14, 6.1],
  [1400, 34, 14, 6.1],
  [1510, 28, 13, 6.1],
  [1650, 22, 12, 6.2],
  [1700, 28, 13, 6.2],
  [1750, 70, 15, 6.1],
  [1780, 55, 15, 6.1],
  [1860, 15, 13, 6.1],
  [1930, 12, 14, 6.1],
  [2030, 12, 18, 6.1],
  [2110, 14, 36, 6.4],
  [2150, 15, 42, 6.4],
  [2210, 16, 30, 6.2],
  [2290, 18, 20, 6],
  [2380, 20, 16, 6.1],
  [2490, 18, 23, 6.2],
  [2550, 16, 51, 6.4],
  [2600, 20, 42, 6.2],
  [2670, 17, 25, 6.2],
  [2770, 13, 13, 6.2],
  [2830, 16, 12, 6.2],
  [2900, 50, 13, 6.2],
  [2950, 44, 13, 6.2],
  [3060, 27, 13, 6.2],
  [3180, 12, 12, 6.2],
  [3400, 12, 13, 6.4],
  [3450, 15, 28, 6.6],
  [3495, 14, 54, 6.7],
  [3545, 31, 64, 6.6],
  [3590, 27, 60, 6.4],
  [3650, 19, 43, 6.2],
  [3720, 34, 26, 6.2],
  [3830, 32, 14, 6.2],
  [3900, 29, 15, 6.2],
  [3990, 16, 13, 6.1],
  [4050, 19, 14, 6.1],
  [4110, 49, 22, 6.2],
  [4150, 38, 53, 6.2],
  [4220, 32, 56, 6.3],
  [4260, 29, 30, 6.3],
  [4310, 37, 24, 6.3],
  [4360, 42, 23, 6.3],
  [4410, 42, 23, 6.5],
  [4470, 38, 25, 6.6],
  [4540, 14, 26, 6.6],
  [4657, 14, 26, 6.6],
];
export function interpolate(table: number[][], s: number, col = 1) {
  let lo = 0,
    hi = table.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (table[mid][0] <= s) lo = mid;
    else hi = mid;
  }
  const a = table[lo],
    b = table[hi];
  return a[col] + (b[col] - a[col]) * ((s - a[0]) / (b[0] - a[0]));
}
const n = SURVEY.length;
const points = SURVEY.map(([x, y, z], i) => {
  const a = SURVEY[(i + n - 1) % n],
    b = SURVEY[(i + 1) % n];
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const s = i * STEP;
  return {
    x,
    y,
    z,
    dx: (b[0] - a[0]) / len,
    dz: (b[2] - a[2]) / len,
    slope: (b[1] - a[1]) / len,
    left: interpolate(sections, s),
    right: interpolate(sections, s, 2),
    halfWidth: interpolate(sections, s, 3),
  };
});
export function sampleTrack(metres: number) {
  const s = ((metres % LAP_LENGTH) + LAP_LENGTH) % LAP_LENGTH;
  const i = Math.floor(s / STEP) % n,
    t = s / STEP - i;
  const a = points[i],
    b = points[(i + 1) % n];
  const u = 1 - t,
    dx = a.dx * u + b.dx * t,
    dz = a.dz * u + b.dz * t,
    len = Math.hypot(dx, dz);
  return {
    s,
    x: a.x * u + b.x * t,
    z: a.z * u + b.z * t,
    y: a.y * u + b.y * t,
    dx: dx / len,
    dz: dz / len,
    slope: a.slope * u + b.slope * t,
    left: a.left * u + b.left * t,
    right: a.right * u + b.right * t,
    halfWidth: a.halfWidth * u + b.halfWidth * t,
  };
}
export type TrackSample = ReturnType<typeof sampleTrack>;

// A 32 m cell stores every coarse sample that could win the nearest-point
// search anywhere in that cell. If the nearest centre distance is D, samples
// beyond D + twice the cell radius cannot win (triangle inequality).
const cellSize = 32;
const cols = 48,
  rows = 48;
const coarseCells = Array.from({ length: cols * rows }, (_, cell) => {
  const x = ((cell % cols) - 12 + 0.5) * cellSize,
    z = (Math.floor(cell / cols) - 21 + 0.5) * cellSize;
  let min = Infinity;
  for (let i = 0; i < n; i += 5) min = Math.min(min, (points[i].x - x) ** 2 + (points[i].z - z) ** 2);
  const reach = (Math.sqrt(min) + Math.SQRT2 * cellSize) ** 2;
  const ids: number[] = [];
  for (let i = 0; i < n; i += 5) if ((points[i].x - x) ** 2 + (points[i].z - z) ** 2 <= reach) ids.push(i);
  return ids;
});

function nearest(x: number, z: number) {
  const col = Math.floor(x / cellSize) + 12,
    row = Math.floor(z / cellSize) + 21;
  const ids = col >= 0 && col < cols && row >= 0 && row < rows ? coarseCells[row * cols + col] : undefined;
  let best = Infinity,
    index = 0;
  for (let k = 0; k < (ids ? ids.length : n); k += ids ? 1 : 5) {
    const i = ids ? ids[k] : k,
      p = points[i],
      d = (x - p.x) ** 2 + (z - p.z) ** 2;
    if (d < best) {
      best = d;
      index = i;
    }
  }
  let distanceSq = Infinity,
    s = 0;
  for (let k = index - 5; k <= index + 5; k++) {
    const i = (k + n) % n,
      a = points[i],
      b = points[(i + 1) % n];
    const vx = b.x - a.x,
      vz = b.z - a.z,
      rx = x - a.x,
      rz = z - a.z;
    const t = Math.max(0, Math.min(1, (vx * rx + vz * rz) / (vx * vx + vz * vz)));
    const d = (rx - t * vx) ** 2 + (rz - t * vz) ** 2;
    if (d < distanceSq) {
      distanceSq = d;
      s = (i + t) * STEP;
    }
  }
  return { s, distance: Math.sqrt(distanceSq) };
}
export function projectTrack(x: number, z: number) {
  const { s, distance } = nearest(x, z);
  const p = sampleTrack(s);
  return { ...p, distance, lateral: (z - p.z) * p.dx - (x - p.x) * p.dz };
}
export function distanceToTrack(x: number, z: number) {
  return nearest(x, z).distance;
}
export function terrainHeight(x: number, z: number) {
  const p = projectTrack(x, z);
  // Flat forecourt, including the garage occupied by the mechanics.
  if (x >= -105 && x <= 290 && z > -121 && z < -71) return -0.12;
  const delta = p.distance - (p.lateral < 0 ? p.left : p.right);
  const apron = Math.min(
    Math.max(-62 - x, x - 342, -86 - z, z - 8),
    Math.max(28 - x, x - 342, -15 - z, z - 54),
    Math.max(-164 - x, x + 60, -101 - z, z + 45)
  );
  if (apron < 4 && delta >= 0) return -0.45;
  if (delta < -8) return p.y - 1.6;
  const bank = Math.min(1, Math.max(0, (delta + 8) / 10));
  const blend = Math.max(0, Math.min(1, (delta - 3) / 46));
  if (!blend) return p.y - 1.6 + bank * 1.35;
  let weight = 0,
    height = 0;
  for (let i = 0; i < n; i += 12) {
    const q = points[i],
      d = 400 + (x - q.x) ** 2 + (z - q.z) ** 2;
    const w = 1 / (d * d);
    weight += w;
    height += w * q.y;
  }
  const hills =
    Math.sin(0.015 * x + 0.03 * z) * 1.6 +
    Math.sin(0.034 * x - 0.018 * z) * 1.3 +
    Math.sin(0.012 * x + 0.009 * z) * 3;
  const far = Math.min(1, Math.max(0, (p.distance - 180) / 450));
  const terrain =
    (1 - blend) * (p.y - 0.25) +
    blend * (height / weight + hills - 0.25 + far * (9 + 8 * Math.sin(0.006 * x) + 8 * Math.cos(0.008 * z)));
  if (delta < 0) return terrain;
  const t = Math.max(0, Math.min(1, (apron - 4) / 18));
  return -0.45 + (terrain + 0.45) * t * t * (3 - 2 * t);
}

export function pitApron(s: number, side: number) {
  return side > 0 && (s >= 4230 || s < 555);
}

// Where the outside gravel traps begin, measured from the road edge.
// The rest of the shoulders are paved or grass.
export function gravelAt(s: number, side: number) {
  return side < 0
    ? (s > 789 && s < 905) ||
        (s > 1050 && s < 1750) ||
        (s >= 1750 && s < 1870) ||
        (s > 2855 && s < 3015) ||
        (s >= 3710 && s < 3930) ||
        (s > 4072 && s < 4428)
    : (s > 917 && s < 1006) ||
        (s > 2040 && s < 2250) ||
        (s > 2485 && s < 2604) ||
        (s > 3440 && s < 3670) ||
        (s > 4177 && s < 4244);
}
export function runOffWidth(s: number, side: number) {
  if (side < 0 && s > 778 && s < 960) return 10;
  if (side > 0 && s >= 3450 && s < 3650) return 9;
  if (side > 0 && s >= 4155 && s <= 4260) return 19;
  if (side < 0 && s > 3760 && s < 4010) return 6;
  return 3.8;
}

export function roadAttitude(x: number, z: number, yaw: number) {
  const p = projectTrack(x, z);
  const forward = p.slope * (Math.sin(yaw) * p.dx + Math.cos(yaw) * p.dz);
  const side = p.slope * (Math.cos(yaw) * p.dx - Math.sin(yaw) * p.dz);
  return { y: p.y, forward, pitch: -Math.atan(forward), roll: Math.atan(side) };
}

const racingLine = [
  [0, 0.5],
  [325, -3.3],
  [705, -4.8],
  [775, -4.4],
  [843, 5.6],
  [907, 0.7],
  [955, -5.5],
  [1018, -3.7],
  [1120, 4.6],
  [1200, 4.6],
  [1325, -3.9],
  [1390, -4.4],
  [1490, 2.4],
  [1610, -4.6],
  [1740, 4.8],
  [1810, 2.1],
  [1910, -4],
  [2065, 4.4],
  [2142, -5.1],
  [2220, 4.3],
  [2380, -4.7],
  [2470, 4.7],
  [2550, -5],
  [2649, 4.8],
  [2730, -4.5],
  [2825, -4.8],
  [2915, 5],
  [3010, -4.6],
  [3100, -3.2],
  [3270, 3.8],
  [3420, 4.8],
  [3495, -5.3],
  [3560, 3],
  [3625, -4.8],
  [3700, -4],
  [3859, 4.9],
  [3960, -4.3],
  [4030, -4.6],
  [4105, 5],
  [4190, -4.2],
  [4250, -4.6],
  [4350, 5.1],
  [4440, -3.7],
  [4510, -4.1],
  [4657, 0.5],
];
export function racingOffset(s: number) {
  return interpolate(racingLine, s);
}

export const kerbs = [
  [-1, 645, 802],
  [1, 808, 885],
  [-1, 924, 1024],
  [1, 1073, 1230],
  [-1, 1256, 1495],
  [-1, 1570, 1678],
  [1, 1702, 1775],
  [-1, 1825, 1940],
  [1, 2000, 2100],
  [-1, 2114, 2170],
  [1, 2194, 2325],
  [-1, 2340, 2450],
  [1, 2430, 2500],
  [-1, 2524, 2581],
  [1, 2604, 2676],
  [-1, 2670, 2875],
  [1, 2881, 2954],
  [-1, 2975, 3090],
  [1, 3330, 3452],
  [-1, 3462, 3537],
  [1, 3545, 3610],
  [-1, 3605, 3665],
  [-1, 3695, 3775],
  [1, 3808, 3890],
  [-1, 3898, 4065],
  [1, 4070, 4140],
  [-1, 4150, 4290],
  [1, 4312, 4395],
  [-1, 4405, 4540],
];
