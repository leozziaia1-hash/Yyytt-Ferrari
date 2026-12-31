import * as THREE from 'three';
import { panels, trimUV, type Panel } from './CrewSuit';

// Bind pose in metres, +Z is the face, +X is the mechanic's left.
// Each arm has two joints per digit in addition to the carpal joint.
export const body = {
  pelvis: 0.997,
  hip: 0.96,
  knee: 0.52,
  ankle: 0.085,
  waist: 1.064,
  neck: 1.548,
  shoulder: 1.45,
  elbow: 1.124,
  palm: 0.795,
  shoulderX: 0.224,
  hipX: 0.107,
  head: 1.655,
} as const;
export const bone = {
  pelvis: 0,
  torso: 1,
  head: 2,
  leftLeg: 3,
  rightLeg: 6,
  leftArm: 9,
  rightArm: 22,
} as const;
export const jointCount = 35;
const { sin, cos, PI } = Math;
const smooth = THREE.MathUtils.smoothstep;
type Point = [number, number, number];
type Skin = number | [number, number, number];
type Finish = [number, number];
type Ring = [y: number, halfWidth: number, halfDepth: number, centerZ?: number, centerX?: number];
type Options = {
  paint?: Panel;
  color?: number;
  finish?: Finish;
  segments?: number;
  folds?: number;
  box?: number;
  shade?: (y: number, a: number) => number;
  arc?: number;
  raise?: (a: number, v: number) => number;
};
const textile: Finish = [0.8, 0],
  rubber: Finish = [0.62, 0.04],
  shell: Finish = [0.19, 0.25],
  steel: Finish = [0.27, 0.68];
const black = 0x171b22,
  grey = 0x353942,
  ivory = 0xe6e5df,
  alloy = 0xb7c1ca;
type DetailColour = number | 'teamTrim';
const whiteUV: [number, number] = [0.998, 0.002];

export function knuckle(side: number, digit: number): Point {
  return digit === 4
    ? [side * -0.02, 0.009, 0.038]
    : [0, -0.033 + (digit === 0 ? 0.008 : 0), (digit - 1.5) * 0.024];
}

// The garment and all its hardware share an indexed surface. Per-ring
// weights keep fabric flexible and rigid inserts anchored to one bone.
class Tailor {
  private p: number[] = [];
  private uv: number[] = [];
  private color: number[] = [];
  private indices: number[] = [];
  private joints: number[] = [];
  private weights: number[] = [];
  private finish: number[] = [];
  private seams: number[][] = [];
  constructor(readonly fine: boolean) {}
  private vertex(
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    col: THREE.Color,
    light: number,
    skin: Skin,
    surface: Finish
  ) {
    this.p.push(x, y, z);
    this.uv.push(u, v);
    this.color.push(col.r * light, col.g * light, col.b * light);
    const [a, b, t] = typeof skin === 'number' ? [skin, 0, 0] : skin;
    this.joints.push(a, b, 0, 0);
    this.weights.push(1 - t, t, 0, 0);
    this.finish.push(...surface);
  }
  loft(profile: Ring[], skin: Skin | ((y: number) => Skin), opt: Options = {}) {
    const n = this.fine ? (opt.segments ?? 22) : Math.max(6, Math.floor((opt.segments ?? 22) * 0.42));
    const col = new THREE.Color(opt.color ?? 0xffffff);
    const tex = opt.paint && panels[opt.paint];
    const y0 = profile[0][0],
      height = profile[profile.length - 1][0] - y0;
    for (let i = 0; i < profile.length; i++) {
      const [y, rx, rz, cz = 0, cx = 0] = profile[i];
      const v = (y - y0) / height;
      const link = typeof skin === 'function' ? skin(y) : skin;
      const start = this.p.length / 3;
      for (let j = 0; j <= n; j++) {
        const u = j / n;
        const a = (u - 0.5) * (opt.arc ?? PI * 2);
        const fold = opt.folds
          ? opt.folds * (sin(y * 97 + 2 * a) * 0.53 + sin(y * 165 - 3 * a) * 0.28 + sin(y * 47 + 5 * a) * 0.4)
          : 0;
        const squash = opt.box ?? 1;
        const X = Math.sign(sin(a)) * Math.pow(Math.abs(sin(a)), squash);
        const Z = Math.sign(cos(a)) * Math.pow(Math.abs(cos(a)), squash);
        const shade = (opt.shade?.(y, a) ?? 1) * (0.89 + 0.11 * cos(a * 2) + fold * 9);
        this.vertex(
          cx + X * (rx + fold),
          y + (opt.raise?.(a, v) ?? 0),
          cz + Z * (rz + fold),
          tex ? (tex[0] + u * tex[2]) / 2048 : whiteUV[0],
          tex ? 1 - (tex[1] + (1 - v) * tex[3]) / 2048 : whiteUV[1],
          col,
          shade,
          link,
          opt.finish ?? textile
        );
        const idx = start + j;
        if (i > 0 && j > 0) this.indices.push(idx - n - 2, idx - n - 1, idx - 1, idx - 1, idx - n - 1, idx);
      }
      if (!opt.arc) this.seams.push([start, start + n]);
    }
  }
  detail(geo: THREE.BufferGeometry, skin: Skin, color: DetailColour, finish: Finish = rubber) {
    const trim = color === 'teamTrim';
    const uv = trim ? trimUV : whiteUV;
    const base = this.p.length / 3,
      col = new THREE.Color(trim ? 0xffffff : color),
      p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      this.vertex(p.getX(i), p.getY(i), p.getZ(i), ...uv, col, 1, skin, finish);
    }
    const idx = geo.index;
    for (let i = 0; i < (idx?.count ?? p.count); i++) this.indices.push(base + (idx ? idx.getX(i) : i));
    geo.dispose();
  }
  box(
    j: Skin,
    xyz: Point,
    scale: Point,
    color: DetailColour,
    finish: Finish = rubber,
    rotation: Point = [0, 0, 0]
  ) {
    const g = new THREE.BoxGeometry(...scale);
    g.rotateX(rotation[0]);
    g.rotateY(rotation[1]);
    g.rotateZ(rotation[2]);
    g.translate(...xyz);
    this.detail(g, j, color, finish);
  }
  pad(j: Skin, xyz: Point, size: Point, color: DetailColour, finish: Finish = rubber) {
    const g = new THREE.SphereGeometry(1, this.fine ? 14 : 8, this.fine ? 9 : 5);
    g.scale(...size);
    g.translate(...xyz);
    this.detail(g, j, color, finish);
  }
  cord(j: Skin, pts: Point[], radius: number, color: DetailColour, finish: Finish = rubber) {
    const path = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
    this.detail(
      new THREE.TubeGeometry(path, Math.max(5, pts.length * 2), radius, this.fine ? 6 : 4, false),
      j,
      color,
      finish
    );
  }
  end() {
    const geo = new THREE.BufferGeometry();
    geo.setIndex(this.indices);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.joints, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.weights, 4));
    geo.setAttribute('surface', new THREE.Float32BufferAttribute(this.finish, 2));
    geo.computeVertexNormals();
    const n = geo.attributes.normal,
      q = new THREE.Vector3(),
      v = new THREE.Vector3();
    for (const [a, b] of this.seams) {
      q.fromBufferAttribute(n, a).add(v.fromBufferAttribute(n, b)).normalize();
      n.setXYZ(a, q.x, q.y, q.z);
      n.setXYZ(b, q.x, q.y, q.z);
    }
    geo.computeBoundingSphere();
    geo.userData.sharedCrewAsset = true;
    return geo;
  }
}

function torso(t: Tailor) {
  const waist = (y: number): Skin => [bone.pelvis, bone.torso, smooth(y, 0.974, 1.165)];
  t.loft(
    [
      [0.865, 0.077, 0.068, -0.015],
      [0.887, 0.137, 0.103, -0.012],
      [0.917, 0.17, 0.121, -0.016],
      [0.96, 0.183, 0.126, -0.019],
      [1, 0.184, 0.128, -0.013],
      [1.046, 0.171, 0.12, -0.008],
      [1.07, 0.164, 0.113],
      [1.083, 0.165, 0.117],
      [1.095, 0.177, 0.125],
      [1.117, 0.18, 0.122],
      [1.133, 0.175, 0.12],
      [1.154, 0.18, 0.128],
      [1.18, 0.182, 0.123],
      [1.202, 0.185, 0.127],
      [1.25, 0.194, 0.134, 0.004],
      [1.3, 0.204, 0.137, 0.006],
      [1.34, 0.213, 0.144, 0.011],
      [1.38, 0.22, 0.141, 0.012],
      [1.418, 0.225, 0.129, 0.01],
      [1.46, 0.237, 0.119, 0.003],
      [1.49, 0.222, 0.109],
      [1.51, 0.162, 0.102],
      [1.526, 0.112, 0.091],
      [1.533, 0.09, 0.083],
    ],
    waist,
    {
      paint: 'chest',
      segments: 38,
      box: 0.84,
      folds: 0.0046,
      shade: (y, a) =>
        (1 - 0.5 * smooth(y, 1.42, 1.54)) *
        (1 - 0.38 * Math.pow(Math.abs(sin(a)), 8)) *
        (1 - 0.3 * Math.exp(-((y - 1.064) ** 2) / 0.0019)),
    }
  );
  t.loft(
    [
      [1.5, 0.095, 0.086],
      [1.524, 0.105, 0.098],
      [1.57, 0.097, 0.083],
      [1.6, 0.084, 0.08],
    ],
    bone.torso,
    { color: black }
  );
  t.loft(
    [
      [1.026, 0.181, 0.129, -0.006],
      [1.03, 0.185, 0.133, -0.006],
      [1.078, 0.177, 0.128],
      [1.081, 0.17, 0.12],
    ],
    bone.pelvis,
    { color: black, box: 0.84 }
  );
  t.box(bone.pelvis, [0, 1.052, 0.129], [0.095, 0.051, 0.019], grey);
  t.box(bone.pelvis, [0, 1.054, 0.14], [0.068, 0.028, 0.007], black);
  // Belt radio, retaining strap, aerial, coiled push-to-talk lead.
  t.box(bone.pelvis, [-0.183, 1.075, -0.036], [0.061, 0.132, 0.085], black, rubber, [0, 0.2, -0.08]);
  t.box(bone.pelvis, [-0.216, 1.085, -0.032], [0.007, 0.033, 0.077], grey);
  t.cord(
    bone.pelvis,
    [
      [-0.19, 1.127, -0.052],
      [-0.194, 1.19, -0.061],
      [-0.194, 1.26, -0.08],
    ],
    0.005,
    black
  );
  t.cord(
    bone.torso,
    [
      [-0.163, 1.144, -0.07],
      [-0.168, 1.264, -0.102],
      [-0.118, 1.365, -0.135],
      [-0.124, 1.48, -0.093],
      [-0.09, 1.531, -0.01],
    ],
    0.007,
    black
  );
  if (!t.fine) return;
  t.box(bone.torso, [0, 1.475, 0.122], [0.011, 0.032, 0.011], alloy, steel);
  t.box(bone.pelvis, [-0.218, 1.118, -0.01], [0.004, 0.008, 0.009], 0x25d391);
  for (const s of [-1, 1]) {
    t.box(bone.pelvis, [s * 0.033, 1.054, 0.147], [0.006, 0.032, 0.006], alloy, steel);
    for (const a of [0.55, 1.29, 2.52]) {
      t.box(
        bone.pelvis,
        [s * 0.185 * sin(a), 1.054, 0.132 * cos(a) - 0.004],
        [0.022, 0.077, 0.011],
        grey,
        rubber,
        [0, s * a, 0]
      );
    }
    t.cord(
      bone.torso,
      [
        [s * 0.108, 1.52, 0.053],
        [s * 0.158, 1.508, 0.046],
        [s * 0.217, 1.48, 0.045],
      ],
      0.007,
      ivory
    );
  }
}

function leg(t: Tailor, s: number) {
  const x = s * body.hipX,
    j = s > 0 ? bone.leftLeg : bone.rightLeg;
  const skin = (y: number): Skin =>
    y > 0.808
      ? [j, bone.pelvis, smooth(y, 0.83, 1.018)]
      : y > 0.354
        ? [j + 1, j, smooth(y, 0.44, 0.6)]
        : [j + 2, j + 1, smooth(y, 0.115, 0.22)];
  t.loft(
    [
      [0.116, 0.066, 0.074, 0, x],
      [0.146, 0.072, 0.077, 0, x],
      [0.176, 0.075, 0.081, 0.002, x],
      [0.19, 0.07, 0.07, 0, x],
      [0.213, 0.075, 0.08, -0.003, x],
      [0.231, 0.069, 0.079, -0.004, x],
      [0.268, 0.071, 0.085, -0.009, x],
      [0.31, 0.078, 0.091, -0.011, x],
      [0.37, 0.084, 0.099, -0.012, x],
      [0.41, 0.081, 0.092, -0.008, x],
      [0.44, 0.079, 0.084, 0.002, x],
      [0.46, 0.083, 0.086, 0.005, x],
      [0.487, 0.079, 0.09, 0.008, x],
      [0.53, 0.087, 0.092, 0.012, x],
      [0.562, 0.083, 0.084, 0.006, x],
      [0.586, 0.09, 0.094, 0.005, x],
      [0.605, 0.09, 0.096, 0.008, x],
      [0.642, 0.094, 0.104, 0.01, x],
      [0.68, 0.098, 0.113, 0.013, x],
      [0.724, 0.103, 0.119, 0.012, x],
      [0.789, 0.107, 0.124, 0.006, x],
      [0.823, 0.11, 0.129, 0.001, x],
      [0.85, 0.108, 0.122, 0, x],
      [0.879, 0.108, 0.124, 0, x],
      [0.919, 0.105, 0.127, -0.012, x * 0.92],
      [0.971, 0.094, 0.122, -0.012, x * 0.89],
      [1.018, 0.088, 0.103, -0.009, x * 0.83],
    ],
    skin,
    {
      paint: 'leg',
      folds: 0.0057,
      box: 0.88,
      segments: 24,
      shade: (y, a) => 0.98 - 0.38 * smooth(-sin(a) * s, 0.3, 1) * smooth(y, 0.54, 0.91),
    }
  );
  // Articulated kneecap with a ribbed leather insert.
  t.loft(
    [
      [0.421, 0.047, 0.021, 0.072, x],
      [0.44, 0.069, 0.034, 0.07, x],
      [0.488, 0.081, 0.052, 0.064, x],
      [0.536, 0.084, 0.054, 0.068, x],
      [0.574, 0.077, 0.044, 0.069, x],
      [0.611, 0.052, 0.022, 0.079, x],
    ],
    skin,
    { color: black, box: 0.72, segments: 16 }
  );
  const foot = j + 2;
  t.loft(
    [
      [0, 0.063, 0.133, 0.063, x],
      [0.007, 0.068, 0.142, 0.065, x],
      [0.028, 0.07, 0.145, 0.067, x],
      [0.041, 0.066, 0.142, 0.065, x],
    ],
    foot,
    { box: 0.58, color: 0x101216, finish: rubber }
  );
  t.loft(
    [
      [0.031, 0.066, 0.139, 0.066, x],
      [0.056, 0.067, 0.144, 0.067, x],
      [0.076, 0.065, 0.132, 0.055, x],
      [0.092, 0.062, 0.1, 0.029, x],
      [0.115, 0.06, 0.079, 0.006, x],
      [0.153, 0.063, 0.071, -0.004, x],
      [0.185, 0.06, 0.063, -0.004, x],
    ],
    foot,
    { color: 0x242631, box: 0.67, segments: 20, finish: rubber }
  );
  if (!t.fine) return;
  for (let i = 0; i < 4; i++) {
    const y = 0.468 + i * 0.026;
    t.cord(
      skin(y),
      [
        [x - 0.069, y, 0.091],
        [x, y + 0.01, 0.122],
        [x + 0.069, y, 0.091],
      ],
      0.0033,
      grey
    );
  }
  for (const a of [-1, 1]) {
    t.cord(
      foot,
      [
        [x + a * 0.065, 0.066, 0.131],
        [x + a * 0.069, 0.056, 0.046],
        [x + a * 0.066, 0.104, -0.055],
      ],
      0.006,
      ivory
    );
    t.cord(
      foot,
      [
        [x + a * 0.064, 0.04, 0.096],
        [x + a * 0.069, 0.045, 0.02],
        [x + a * 0.065, 0.084, -0.057],
      ],
      0.0035,
      'teamTrim'
    );
  }
  for (let i = 0; i < 6; i++) {
    t.box(foot, [x, 0.088 + i * 0.008, 0.135 - i * 0.013], [0.073, 0.007, 0.012], 0x787781, rubber, [
      0.4,
      0,
      i % 2 ? 0.09 : -0.09,
    ]);
    t.box(foot, [x, 0.006, 0.162 - i * 0.04], [0.134, 0.009, 0.013], 0x24262a);
  }
}

function arm(t: Tailor, s: number) {
  const j = s > 0 ? bone.leftArm : bone.rightArm,
    x = body.shoulderX * s;
  const skin = (y: number): Skin =>
    y < 1
      ? [j + 2, j + 1, smooth(y, 0.82, 0.884)]
      : y > 1.396
        ? [j, bone.torso, 0.28 * smooth(y, 1.396, 1.53)]
        : [j + 1, j, smooth(y, 1.058, 1.19)];
  t.loft(
    [
      [0.834, 0.049, 0.048, 0, x],
      [0.859, 0.053, 0.055, 0, x],
      [0.884, 0.054, 0.06, 0, x],
      [0.907, 0.06, 0.062, 0, x],
      [0.938, 0.057, 0.061, 0, x],
      [0.969, 0.064, 0.067, 0, x],
      [1.01, 0.069, 0.074, 0, x],
      [1.061, 0.069, 0.076, 0, x],
      [1.082, 0.065, 0.071, 0, x],
      [1.097, 0.071, 0.074, 0, x],
      [1.13, 0.07, 0.076, -0.008, x],
      [1.148, 0.069, 0.071, 0, x],
      [1.163, 0.075, 0.081, 0.003, x],
      [1.184, 0.069, 0.074, 0, x],
      [1.208, 0.076, 0.08, 0.001, x],
      [1.245, 0.077, 0.081, 0.004, x],
      [1.28, 0.08, 0.083, 0.005, x],
      [1.32, 0.081, 0.087, 0.003, x],
      [1.355, 0.079, 0.084, 0, x],
      [1.39, 0.084, 0.093, 0, x],
      [1.425, 0.09, 0.102, 0, x],
      [1.463, 0.089, 0.092, 0, x],
      [1.495, 0.07, 0.077, 0, x * 0.978],
      [1.514, 0.046, 0.057, 0, x * 0.94],
      [1.526, 0.002, 0.003, 0, x * 0.93],
    ],
    skin,
    {
      paint: 'sleeve',
      folds: 0.004,
      segments: 24,
      shade: (y, a) => 1 - 0.47 * smooth(-sin(a) * s, 0.42, 1) * smooth(y, 1.22, 1.42),
    }
  );
  t.loft(
    [
      [0.817, 0.045, 0.054, 0, x],
      [0.84, 0.053, 0.058, 0, x],
      [0.85, 0.055, 0.059, 0, x],
      [0.855, 0.053, 0.056, 0, x],
      [0.867, 0.057, 0.062, 0, x],
    ],
    skin,
    { color: black, segments: 16 }
  );
  const hand = j + 2;
  t.pad(hand, [x, body.palm, 0], [0.037, 0.066, 0.059], black);
  t.pad(hand, [x + s * 0.021, body.palm - 0.003, 0], [0.019, 0.044, 0.052], grey);
  if (t.fine) {
    t.box(hand, [x + s * 0.04, body.palm + 0.005, 0], [0.006, 0.011, 0.052], ivory);
    t.box(hand, [x + s * 0.039, body.palm + 0.017, 0], [0.006, 0.005, 0.041], 'teamTrim');
    t.box(hand, [x + s * 0.052, 0.846, 0], [0.013, 0.026, 0.057], grey);
    t.cord(
      j + 1,
      [
        [x + s * 0.056, 0.877, -0.021],
        [x + s * 0.064, 0.931, -0.017],
        [x + s * 0.065, 0.983, 0.004],
      ],
      0.0033,
      ivory
    );
  }
  for (let d = 0; d < 5; d++) {
    const [dx, dy, z] = knuckle(s, d),
      thumb = d === 4;
    const px = x + dx,
      py = body.palm + dy,
      r = thumb ? 0.016 : 0.0122;
    const m = j + 3 + d * 2;
    const length = [0.07, 0.08, 0.086, 0.079, 0.071][d];
    const bend = (y: number): Skin => [m + 1, m, smooth(y, py - 0.05, py - 0.023)];
    t.loft(
      [
        [py - length, r * 0.3, r * 0.25, z, px],
        [py - length + 0.008, r * 0.89, r * 0.91, z, px],
        [py - 0.046, r, r, z, px],
        [py - 0.034, r * 1.05, r, z, px],
        [py - 0.021, r, r, z, px],
        [py, r * 1.17, r, z, px],
        [py + 0.016, r, r, z, px],
      ],
      bend,
      { color: 0x262933, finish: rubber, segments: 9 }
    );
    if (t.fine) {
      t.pad(m, [px + s * r * 0.69, py - 0.01, z], [r * 0.58, 0.017, r * 0.75], 0x494950);
      t.box(m + 1, [px + s * r * 0.79, py - 0.052, z], [0.005, 0.005, r * 1.36], ivory);
    }
  }
}

function helmet(t: Tailor) {
  const j = bone.head,
    H = body.head;
  // Compound curve with the jaw projected forwards and a rolled neck opening.
  const profile: Ring[] = [
    [-0.14, 0.085, 0.102, 0.018],
    [-0.13, 0.123, 0.14, 0.026],
    [-0.11, 0.139, 0.166, 0.031],
    [-0.084, 0.144, 0.171, 0.033],
    [-0.063, 0.149, 0.174, 0.026],
    [-0.045, 0.153, 0.168, 0.017],
    [-0.023, 0.155, 0.164, 0.009],
    [0.003, 0.155, 0.164, 0.007],
    [0.031, 0.153, 0.163, 0.003],
    [0.059, 0.151, 0.159, 0.001],
    [0.082, 0.145, 0.153, 0],
    [0.104, 0.134, 0.142, -0.003],
    [0.125, 0.118, 0.123, -0.008],
    [0.143, 0.092, 0.098, -0.009],
    [0.154, 0.061, 0.071, -0.011],
    [0.161, 0.034, 0.039, -0.012],
    [0.164, 0.0001, 0.0001, -0.013],
  ];
  const shellRings = profile.map(([y, w, d, z]): Ring => [H + y, w, d, z]);
  t.loft(shellRings, j, {
    paint: 'helmet',
    finish: shell,
    segments: 52,
    box: 0.91,
    shade: (y, a) => 0.95 - 0.4 * smooth(H - y, 0.075, 0.16),
  });
  t.loft(
    [
      [H - 0.144, 0.089, 0.114, 0.019],
      [H - 0.131, 0.125, 0.146, 0.025],
      [H - 0.124, 0.13, 0.15, 0.027],
    ],
    j,
    { color: black }
  );
  // Separate gaskets and curved shield avoid a flat tint across the face.
  for (const gasket of [true, false]) {
    const p = gasket ? 0.006 : 0;
    t.loft(
      [
        [H - 0.054 - p, 0.159, 0.185, 0.021],
        [H - 0.041, 0.161, 0.183, 0.017],
        [H - 0.019, 0.163, 0.18, 0.012],
        [H + 0.014, 0.163, 0.18, 0.009],
        [H + 0.052, 0.158, 0.176, 0.007],
        [H + 0.068 + p, 0.156, 0.17, 0.005],
      ].map(([y, w, d, z]): Ring => [y, w + (gasket ? 0 : 0.0025), d + (gasket ? 0 : 0.0025), z]),
      j,
      {
        arc: gasket ? 3.14 : 3.05,
        segments: 40,
        color: gasket ? 0x080910 : 0xffffff,
        paint: gasket ? undefined : 'visor',
        finish: gasket ? rubber : [0.07, 0.54],
        box: 0.9,
        raise: (a, v) => Math.pow(Math.abs(a) / 1.57, 3) * (0.035 - 0.073 * v),
      }
    );
  }
  t.loft(
    [
      [H - 0.122, 0.026, 0.007, 0.194],
      [H - 0.094, 0.051, 0.009, 0.202],
      [H - 0.073, 0.055, 0.009, 0.198],
    ],
    j,
    { color: 0x0d1116, segments: 14, box: 0.6 }
  );
  t.pad(j, [0, H + 0.071, -0.146], [0.135, 0.018, 0.036], black);
  for (const s of [-1, 1]) {
    t.pad(j, [s * 0.15, H + 0.002, 0.005], [0.02, 0.04, 0.043], black);
    t.pad(j, [s * 0.166, H + 0.002, 0.005], [0.007, 0.027, 0.027], grey, steel);
    t.pad(j, [s * 0.172, H + 0.002, 0.005], [0.004, 0.012, 0.012], alloy, steel);
    t.pad(j, [s * 0.069, H + 0.123, 0.081], [0.031, 0.012, 0.047], black);
    if (!t.fine) continue;
    t.pad(j, [s * 0.176, H + 0.002, 0.005], [0.002, 0.005, 0.005], black);
    t.pad(j, [s * 0.141, H - 0.012, 0.116], [0.008, 0.009, 0.009], alloy, steel);
    t.pad(j, [s * 0.143, H - 0.012, 0.118], [0.009, 0.005, 0.005], black);
    t.cord(
      j,
      [
        [s * 0.069, H + 0.123, 0.108],
        [s * 0.066, H + 0.143, 0.06],
        [s * 0.051, H + 0.156, -0.009],
        [s * 0.057, H + 0.141, -0.072],
      ],
      0.004,
      grey
    );
    for (let i = 0; i < 3; i++) {
      const z = 0.087 - i * 0.019;
      t.pad(j, [s * (0.14 + i * 0.004), H - 0.082, z], [0.008, 0.019, 0.005], black);
    }
    t.box(j, [s * 0.067, H - 0.048, 0.188], [0.024, 0.007, 0.01], grey, steel, [0, s * 0.35, 0]);
  }
  if (t.fine) {
    for (let k = 0; k < 4; k++)
      t.box(j, [0, H - 0.111 + 0.009 * k, 0.209], [0.063 + 0.006 * k, 0.003, 0.006], grey, steel);
    t.box(j, [-0.144, H - 0.063, -0.042], [0.037, 0.056, 0.065], black);
    t.cord(
      j,
      [
        [-0.148, H - 0.071, -0.065],
        [-0.135, H - 0.12, -0.087],
        [-0.104, H - 0.135, -0.085],
        [-0.09, H - 0.135, -0.032],
      ],
      0.006,
      black
    );
    // Recessed rear extractor ports above the collar.
    for (const s of [-1, 1]) t.pad(j, [s * 0.056, H - 0.023, -0.15], [0.026, 0.011, 0.009], black);
  }
}

export function buildCrewGeometry(fine: boolean) {
  const t = new Tailor(fine);
  torso(t);
  for (const side of [1, -1]) {
    leg(t, side);
    arm(t, side);
  }
  helmet(t);
  return t.end();
}
