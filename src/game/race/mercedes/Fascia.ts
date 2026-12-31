import * as T from 'three';
import { Batch, Finishes, Point, alloy, black, sides, teal, texture } from './Bodywork';

function emblem(b: Batch, m: Finishes, center: Point, r: number, back = false) {
  const [x, y, z] = center,
    sign = back ? -1 : 1;
  b.rod(m.trim, [x, y, z - sign * 0.014], [x, y, z], r, black, 36);
  b.add(m.trim, new T.TorusGeometry(r * 0.972, r * 0.042, 6, 40).translate(x, y, z), 0xf6fafc);
  for (let i = 0; i < 3; i++) {
    const a = (2 * Math.PI * i) / 3;
    b.patch(
      m.trim,
      2,
      1,
      (u, v) => {
        const w = (2 * u - 1) * r * 0.134 * (1 - v);
        return [
          x + r * 0.98 * v * Math.sin(a) + w * Math.cos(a),
          y + r * 0.98 * v * Math.cos(a) - w * Math.sin(a),
          z + sign * (0.003 + (1 - v) * (u === 0.5 ? 0.018 : 0.003)),
        ];
      },
      0xfafcff
    );
  }
}

function graphics(b: Batch) {
  const map = texture(1024, 512, (c) => {
    c.fillStyle = '#080b10';
    c.fillRect(0, 0, 1024, 512);
    c.fillStyle = '#f9fcff';
    c.font = 'italic 1000 162px Arial';
    c.textAlign = 'center';
    c.fillText('SAFETY CAR', 512, 170, 966);
    c.fillStyle = '#00dbbf';
    c.fillRect(26, 202, 972, 12);
    c.font = 'italic 900 234px Arial';
    c.fillStyle = '#f7faff';
    c.fillText('AMG', 658, 459, 640);
    c.transform(1, 0, -0.39, 1, 0, 0);
    for (let i = 0; i < 5; i++) c.fillRect(143 + 72 * i - i * i * 3, 295, 54 - 8 * i, 164);
  });
  if (!map) return;
  const mat = new T.MeshBasicMaterial({ map, side: T.DoubleSide });
  mat.name = 'Safety Car identification';
  function plate(w: number, h: number, y: number, z: number, amg = false) {
    const g = new T.PlaneGeometry(w, h).rotateY(z < 0 ? Math.PI : 0).translate(0, y, z);
    const uv = g.attributes.uv;
    for (let j = 0; j < uv.count; j++) uv.setY(j, uv.getY(j) * 0.5 + (amg ? 0 : 0.5));
    b.add(mat, g);
  }
  plate(0.758, 0.146, 0.572, -2.36);
  plate(0.34, 0.059, 1.103, -2.327, true);
  plate(0.278, 0.052, 0.494, 2.354, true);
}

export function fascia(b: Batch, m: Finishes) {
  const { lacquer, trim, rubber, carbon, glass, tail, head, stop, warning } = m;
  // Tapered rear bumper, deep cooling outlets and milled exhaust surrounds.
  b.profile(
    trim,
    [
      [-0.817, 0.776],
      [0.817, 0.776],
      [0.884, 0.68],
      [0.842, 0.315],
      [0.627, 0.155],
      [-0.627, 0.155],
      [-0.842, 0.315],
      [-0.884, 0.68],
    ],
    -2.332,
    0.218,
    0x15191e,
    0.016
  );
  b.profile(
    carbon,
    [
      [-0.924, 0.327],
      [-0.64, 0.302],
      [-0.301, 0.127],
      [0.301, 0.127],
      [0.64, 0.302],
      [0.924, 0.327],
      [0.849, 0.112],
      [0.51, 0.073],
      [-0.51, 0.073],
      [-0.849, 0.112],
    ],
    -2.393,
    0.388
  );
  b.box(trim, [1.615, 0.105, 0.05], [0, 0.69, -2.344], black);
  b.box(trim, [0.788, 0.169, 0.028], [0, 0.57, -2.344], 0x384043);
  for (const k of sides) {
    const mirror = (points: number[][]) => points.map(([x, y]) => [k * x, y]);
    const socket = mirror([
      [0.171, 0.705],
      [0.353, 0.66],
      [0.826, 0.589],
      [0.889, 0.692],
      [0.84, 0.739],
      [0.271, 0.755],
    ]);
    b.profile(glass, socket, -2.364, 0.086, 0x260d14);
    b.pipe(
      tail,
      [
        [0.228 * k, 0.716, -2.379],
        [0.42 * k, 0.689, -2.38],
        [0.796 * k, 0.636, -2.377],
        [0.856 * k, 0.681, -2.366],
        [0.865 * k, 0.7, -2.272],
      ],
      0.0095
    );
    for (let i = 0; i < 3; i++) {
      const x = 0.384 + 0.149 * i,
        y = 0.698 - 0.016 * i;
      const lens = mirror([
        [x, y + 0.028],
        [x + 0.121, y + 0.024],
        [x + 0.089, y - 0.014],
        [x - 0.025, y - 0.018],
      ]);
      b.profile(tail, lens, -2.378, 0.015, 0xffeee6, 0.002);
      b.box(stop, [0.083, 0.015, 0.013], [k * (x + 0.046), y + 0.008, -2.386], 0xffffff, [0, 0, -k * 0.078]);
    }
    const opening = mirror([
      [0.427, 0.61],
      [0.843, 0.546],
      [0.763, 0.339],
      [0.333, 0.334],
    ]);
    b.profile(rubber, opening, -2.356, 0.033, 0x030405);
    for (let j = 0; j < 15; j++) {
      const x = 0.355 + j * 0.029;
      b.rod(trim, [k * x, 0.344, -2.36], [k * (x + 0.073), 0.587 - 0.004 * j, -2.36], 0.004, 0x42454a, 4);
    }
    b.pipe(
      lacquer,
      [
        [k * 0.221, 0.322, -2.351],
        [k * 0.702, 0.321, -2.36],
        [k * 0.826, 0.343, -2.334],
        [k * 0.853, 0.54, -2.316],
        [k * 0.893, 0.678, -2.092],
      ],
      0.027,
      0x444c56
    );
    // Diffuser strakes, rain lamps and raised rear aerofoil.
    for (let j = 0; j < 5; j++) {
      const x = 0.224 + 0.15 * j;
      const fin = b.profile(
        carbon,
        [
          [-0.559, 0.064],
          [-0.55, 0.105 + 0.025 * j],
          [-0.31, 0.203],
          [0, 0.167],
          [0.088, 0.072],
        ],
        -0.009,
        0.018,
        0xffffff,
        0.002
      );
      fin.rotateY(-Math.PI / 2 + k * 0.082).translate(k * x, 0, -1.89);
    }
    b.box(stop, [0.027, 0.091, 0.022], [k * 0.142, 0.177, -2.418]);
    b.rod(carbon, [k * 0.412, 0.79, -1.881], [k * 0.416, 1.112, -2.084], 0.03, 0xffffff, 7, 0.021);
    b.rod(carbon, [k * 0.412, 0.765, -2.197], [k * 0.416, 1.091, -2.078], 0.026, 0xffffff, 7, 0.018);
    const tip = b.profile(
      carbon,
      [
        [-0.217, -0.113],
        [-0.189, 0.068],
        [0.161, 0.052],
        [0.192, -0.016],
        [0.071, -0.1],
      ],
      -0.012,
      0.024
    );
    tip.rotateY(-Math.PI / 2).translate(k * 0.939, 1.107, -2.106);
    b.pipe(
      trim,
      [
        [k * 0.954, 1.173, -2.282],
        [k * 0.954, 1.169, -2.166],
        [k * 0.954, 1.158, -1.953],
      ],
      0.007,
      teal
    );
  }
  b.patch(carbon, 24, 12, (u, v) => [
    1.87 * (u - 0.5),
    1.084 + 0.044 * (2 * u - 1) ** 2 + 0.034 * Math.cos(2 * Math.PI * v) - 0.04 * v,
    -2.315 + 0.338 * v + 0.037 * (2 * u - 1) ** 2,
  ]);
  b.box(carbon, [1.865, 0.06, 0.037], [0, 1.103, -2.303]);
  b.box(stop, [0.514, 0.019, 0.016], [0, 1.05, -2.295]);
  for (const x of [0, -0.143, 0.143]) {
    const radius = x ? 0.038 : 0.098,
      y = x ? 0.367 : 0.379;
    for (const [extra, color, z] of [
      [0.013, black, -2.369],
      [0.007, 0x918479, -2.383],
      [0.002, 0xb7b9cd, -2.39],
      [0, 0x040505, -2.392],
    ]) {
      b.rod(trim, [x, y, -2.32], [x, y, z], radius + extra, color, 24);
    }
    b.add(trim, new T.TorusGeometry(radius * 0.89, 0.0035, 5, 24).translate(x, y, -2.395), 0x554539);
  }
  emblem(b, m, [0, 0.717, -2.38], 0.069, true);
  // Central intake with AMG vertical slats and side brake ducts.
  b.patch(
    rubber,
    20,
    6,
    (u, v) => {
      const x = 2 * u - 1;
      return [x * (0.454 + 0.125 * v), 0.134 + v * (0.329 - 0.066 * x * x), 2.358];
    },
    0x030507
  );
  b.pipe(
    trim,
    [
      [-0.46, 0.136, 2.36],
      [-0.576, 0.395, 2.36],
      [-0.53, 0.415, 2.36],
      [0, 0.465, 2.36],
      [0.53, 0.415, 2.36],
      [0.576, 0.395, 2.36],
      [0.46, 0.136, 2.36],
    ],
    0.01,
    0x676f78
  );
  for (let i = -9; i <= 9; i++) {
    const x = i * 0.054;
    b.rod(trim, [x * 0.918, 0.141, 2.369], [x, 0.454 - 0.112 * Math.abs(x), 2.369], 0.0065, 0x8c939b, 6);
  }
  b.patch(carbon, 30, 4, (u, v) => [1.82 * (u - 0.5), 0.136 + 0.027 * (2 * u - 1) ** 6, 2.012 + 0.397 * v]);
  b.patch(carbon, 30, 1, (u, v) => [1.82 * (u - 0.5), 0.082 + 0.054 * v + 0.026 * (2 * u - 1) ** 6, 2.409]);
  b.patch(
    trim,
    30,
    1,
    (u, v) => [1.803 * (u - 0.5), 0.108 + 0.016 * v + 0.027 * (2 * u - 1) ** 6, 2.412],
    teal
  );
  emblem(b, m, [0, 0.294, 2.394], 0.123);
  for (const k of sides) {
    const scoop = [
      [0.524, 0.15],
      [0.622, 0.417],
      [0.87, 0.467],
      [0.843, 0.161],
    ].map(([x, y]) => [k * x, y]);
    b.profile(carbon, scoop, 2.31, 0.048);
    for (let i = 0; i < 3; i++)
      b.box(
        trim,
        [0.237 - 0.024 * i, 0.018, 0.118],
        [k * (0.711 + 0.012 * i), 0.207 + i * 0.069, 2.342],
        0x4b5158,
        [-0.14, 0, 0.131 * k]
      );
    b.pipe(
      carbon,
      [
        [0.801 * k, 0.114, 2.382],
        [0.9 * k, 0.132, 2.347],
        [0.931 * k, 0.185, 2.215],
        [0.952 * k, 0.238, 1.958],
      ],
      0.021
    );
    b.box(head, [0.117, 0.013, 0.012], [k * 0.746, 0.429, 2.369], 0xddeaff);
  }
  graphics(b);
  // A low-profile two-bank light bridge with individual reflectors.
  b.box(trim, [1.13, 0.042, 0.197], [0, 1.31, -0.034], black);
  b.box(trim, [0.953, 0.01, 0.198], [0, 1.329, -0.034], alloy);
  for (const k of sides) b.box(trim, [0.14, 0.061, 0.115], [k * 0.328, 1.262, -0.033], black);
  b.box(trim, [1.067, 0.073, 0.156], [0, 1.361, -0.034], 0x39290e);
  b.box(carbon, [1.092, 0.014, 0.168], [0, 1.405, -0.034]);
  for (const k of sides) {
    const index = k === -1 ? 0 : 1;
    const lamp = warning[index];
    if (m.halo) {
      for (const f of sides)
        b.add(m.halo[index], new T.PlaneGeometry(0.94, 0.38).translate(k * 0.3, 1.361, f * 0.101 - 0.034));
      b.add(m.halo[index], new T.PlaneGeometry(0.39, 0.17).translate(k * 0.537, 0.511, -2.398));
    }
    if (m.brakeGlow) {
      b.add(
        m.brakeGlow,
        new T.PlaneGeometry(0.84, 0.24).rotateZ(-k * 0.1).translate(k * 0.564, 0.684, -2.398)
      );
    }
    for (let i = 0; i < 8; i++) {
      b.box(lamp, [0.051, 0.061, 0.166], [k * (0.097 + i * 0.059), 1.361, -0.034]);
      for (const f of sides)
        b.box(lamp, [0.023, 0.031, 0.023], [k * (0.097 + i * 0.059), 1.362, f * 0.084 - 0.034]);
    }
    b.box(lamp, [0.026, 0.061, 0.146], [k * 0.54, 1.36, -0.034]);
    for (const f of sides) {
      const x = f > 0 ? 0.317 : 0.537,
        y = f > 0 ? 0.301 : 0.511;
      b.box(trim, [0.222, 0.063, 0.017], [k * x, y, 2.371 * f], black);
      for (let j = 0; j < 5; j++) b.box(lamp, [0.032, 0.04, 0.021], [k * (x + 0.04 * (j - 2)), y, 2.382 * f]);
    }
  }
}
