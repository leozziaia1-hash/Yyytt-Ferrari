import * as T from 'three';
import { Batch, Finishes, Point, alloy, black, mix, sides, smooth, teal, texture } from './Bodywork';

const axle = 1.36,
  length = 2.315;
const hump = (z: number, mid: number, width: number) => Math.exp(-(((z - mid) / width) ** 2));
const width = (z: number) =>
  0.862 +
  0.154 * hump(z, -1.34, 0.88) +
  0.137 * hump(z, 1.35, 0.76) -
  0.037 * smooth(Math.abs(z), 2.02, length);
const sill = (z: number) =>
  0.73 +
  0.102 * hump(z, -1.4, 1) +
  0.069 * hump(z, 1.32, 0.56) -
  0.206 * smooth(z, 1.66, 2.4) -
  0.025 * smooth(-z, 1.91, length);
const deck = (z: number) =>
  0.761 + 0.078 * hump(z, -1.04, 1.05) - 0.074 * smooth(z, 0.28, 1.62) - 0.167 * smooth(z, 1.5, 2.4);
const silver = new T.Color(0xc9d2dd),
  graphite = new T.Color(0x282e37);
const colour = (z: number, x: number) => silver.clone().lerp(graphite, smooth(-z + x * 0.45, 0.68, 1.95));
function outside(z: number, y: number) {
  const inset = (1 - smooth(y, 0.16, 0.66)) * (0.035 + 0.084 * hump(z, -0.12, 0.78));
  return width(z) - inset;
}
// +Z points forward. The two haunches have their own crown, independent of
// the centre deck. Keep the lamp housings and bonnet ducts on this surface.
function top(k: number, z: number, u: number, raise = 0): Point {
  const arch = hump(Math.abs(z), axle, 0.65);
  const y =
    mix(deck(z), sill(z), smooth(u, 0.35, 1)) +
    (0.029 + 0.055 * arch) * hump(u, 0.818, 0.18) +
    0.009 * (1 - u * u) -
    0.015 * smooth(u, 0.92, 1);
  return [k * u * outside(z, sill(z)), y + raise, z];
}
const shoulder = (z: number) => top(1, z, 1)[1];
function flank(k: number, z: number, y: number, out = 0): Point {
  return [k * (outside(z, y) + out), y, z];
}
function skinLogo(k: number) {
  const map = texture(2048, 512, (c) => {
    c.translate(1024, 256);
    // Negative Z is to the right on the right-hand door.
    const dir = -k;
    for (let i = 0; i < 8; i++)
      for (let j = 0; j < 4; j++) {
        const x = -dir * (412 + i * 72 + (j % 2) * 35),
          y = -200 + j * 108;
        c.beginPath();
        for (let t = 0; t < 6; t++) {
          const a = (t * Math.PI) / 3 - Math.PI / 2,
            r = t % 2 ? 3 : 12 + i * 2.7;
          c.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
        }
        c.closePath();
        c.fillStyle = 'rgba(219,232,245,' + (0.13 + i * 0.08) + ')';
        c.fill();
      }
    c.fillStyle = '#061116';
    c.textAlign = 'center';
    c.font = 'italic 1000 78px Arial';
    c.fillText('SAFETY CAR', dir * 96, -20, 400);
    c.font = 'bold 34px Arial';
    c.fillText('M E R C E D E S - A M G', dir * 96, 32, 325);
  });
  const mat = new T.MeshStandardMaterial({
    map,
    transparent: false,
    alphaTest: 0.28,
    side: T.DoubleSide,
    roughness: 0.36,
    metalness: 0.3,
  });
  mat.name = 'AMG door graphics';
  return mat;
}
export function coachwork(b: Batch, m: Finishes) {
  const { lacquer, trim, glass, carbon, rubber } = m;
  b.box(carbon, [1.34, 0.205, 4.41], [0, 0.204, 0]);
  b.box(carbon, [1.831, 0.11, 1.88], [0, 0.153, 0]);
  b.box(carbon, [1.78, 0.11, 0.73], [0, 0.16, -2.047]);
  for (const k of sides) {
    b.patch(
      lacquer,
      88,
      22,
      (u, v) => top(k, mix(-length, length, u), v),
      (u, v) => colour(mix(-length, length, u), v)
    );
    // Carry the actual fender edge into the bumper, including its crown.
    b.patch(
      lacquer,
      22,
      10,
      (u, v) => {
        const [x, y, z] = top(k, length, u);
        return [mix(x, k * 0.858 * u, v), mix(y, 0.113, v), mix(z, 2.332, v) + 0.013 * Math.sin(v * Math.PI)];
      },
      (u, v) => colour(length, u)
    );
    b.patch(
      lacquer,
      2,
      10,
      (u, v) => {
        const [x, y, z] = top(k, length, 1);
        const h = mix(y, 0.113, v);
        return [
          mix(outside(length, h) * k, mix(x, k * 0.858, v), u),
          h,
          z + u * (0.017 * v + 0.013 * Math.sin(v * Math.PI)),
        ];
      },
      alloy
    );
    // Cut each wheel opening into the actual side panel, including the
    // returns into the dark wheel well and a rolled outer lip.
    const ranges = [-length, -axle - 0.406, -axle + 0.406, axle - 0.406, axle + 0.406, length];
    const logo = skinLogo(k);
    for (let i = 0; i < 5; i++) {
      const arch = i % 2 === 1;
      const at = (u: number) => mix(ranges[i], ranges[i + 1], u);
      const bottom = (u: number) =>
        arch ? 0.352 + 0.403 * Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 2)) : 0.142;
      const edge = (u: number) => (arch ? 0.5 - 0.5 * Math.cos(Math.PI * u) : u);
      const surface = (u: number, v: number) => flank(k, at(u), mix(bottom(u), shoulder(at(u)), v));
      const n = arch ? 34 : i === 2 ? 26 : 10;
      b.patch(
        lacquer,
        n,
        8,
        (u, v) => surface(edge(u), v),
        (u, v) => colour(at(edge(u)), v)
      );
      if (logo.map) {
        const g = b.patch(logo, n, 8, (u, v) => {
          const p = surface(edge(u), v);
          p[0] += 0.0025 * k;
          return p;
        });
        const pos = g.attributes.position;
        for (let j = 0; j < pos.count; j++)
          g.attributes.uv.setXY(j, 0.5 - (k * pos.getZ(j)) / (length * 2), 0.5 + (pos.getY(j) - 0.51) / 1.1);
      }
      if (!arch) continue;
      const arc = (u: number, dy: number): Point => {
        const z = at(edge(u)),
          y = bottom(edge(u)) + dy;
        return flank(k, z, y, 0.003);
      };
      b.patch(
        trim,
        34,
        1,
        (u, v) => {
          const [x, y, z] = arc(u, 0);
          return [mix(x, k * 0.587, v), y, z];
        },
        black
      );
      b.patch(lacquer, 34, 2, (u, v) => arc(u, 0.018 * v), alloy);
      const z = at(0.5);
      b.box(rubber, [0.05, 0.59, 0.79], [k * 0.622, 0.43, z], black);
      for (const end of [-1, 1]) b.box(trim, [0.24, 0.23, 0.012], [k * 0.82, 0.255, z + end * 0.405], black);
    }
    b.patch(carbon, 24, 3, (u, v) => [
      k * (0.89 + 0.081 * (2 * u - 1) ** 2 + 0.04 * Math.sin(v * Math.PI)),
      0.088 + 0.117 * v,
      mix(-0.961, 0.96, u),
    ]);
    b.patch(
      trim,
      28,
      1,
      (u, v) => [k * (0.93 + 0.081 * (2 * u - 1) ** 2), 0.131 + 0.017 * v + 0.017 * u, mix(-0.95, 0.95, u)],
      teal
    );
    // Scalloped side intake and the door blade closing over its leading edge.
    const scoop = (u: number, v: number, extra = 0) =>
      flank(k, mix(-0.917, -0.705 + 0.396 * v, u), mix(0.22, 0.639, v) + 0.031 * u, extra);
    b.patch(rubber, 9, 10, (u, v) => scoop(u, v, 0.009), 0x06090b);
    b.patch(carbon, 9, 2, (u, v) => scoop(u, 1 - v * 0.065, 0.012 + v * 0.025));
    b.patch(lacquer, 2, 12, (u, v) => scoop(1 - u * 0.085, v, 0.013 + 0.032 * (1 - u)), alloy);
    for (let j = 0; j < 3; j++)
      b.patch(trim, 4, 1, (u, v) => scoop(0.1 + u * 0.71, 0.18 + j * 0.21 + v * 0.024, 0.017), 0x25292e);
    const seam = (pts: number[][]) =>
      b.pipe(
        rubber,
        pts.map(([z, y]) => flank(k, z, y, 0.004)),
        0.004,
        black
      );
    seam([
      [-0.44, 0.736],
      [-0.355, 0.632],
      [-0.5, 0.51],
      [-0.738, 0.267],
      [-0.57, 0.217],
      [0.573, 0.217],
      [0.839, 0.283],
      [0.865, 0.555],
      [0.751, 0.74],
    ]);
    b.box(trim, [0.012, 0.022, 0.13], flank(k, -0.216, 0.672, 0.006), black);
    b.patch(trim, 18, 1, (u, v) => flank(k, mix(-0.29, 0.91, u), 0.422 - 0.116 * u + v * 0.019, 0.005), teal);
    // Bonnet reliefs and extractor vanes.
    b.pipe(
      rubber,
      [
        [0.67, 0.452],
        [1.08, 0.504],
        [1.65, 0.496],
        [2.12, 0.466],
        [2.21, 0.28],
        [2.23, 0.002],
      ].map(([z, u]) => top(k, z, u, 0.003)),
      0.004,
      black
    );
    b.patch(carbon, 10, 5, (u, v) => top(k, mix(1.02, 1.73, u), 0.091 + v * (0.369 - 0.117 * u), 0.005));
    for (let j = 0; j < 5; j++)
      b.patch(
        trim,
        3,
        7,
        (u, v) => top(k, 1.1 + j * 0.119 + u * 0.038, 0.103 + v * (0.319 - 0.021 * j), 0.009 + 0.016 * u),
        0x393e44
      );
    for (let j = 0; j < 5; j++)
      b.patch(carbon, 2, 7, (u, v) =>
        top(k, 0.968 + j * 0.088 + 0.052 * u, 0.69 + 0.222 * v, 0.006 + 0.013 * u)
      );
    // Recessed projector lamp, light guide and three individually shielded optics.
    const light = (u: number, v: number, h: number) => {
      const end = (v - 0.5) ** 2;
      return top(
        k,
        1.84 + 0.352 * u + 0.062 * v + end * (0.35 - 0.545 * u),
        0.538 + 0.122 * (1 - u) + v * (0.302 - 0.017 * u),
        h
      );
    };
    b.patch(glass, 10, 12, (u, v) => light(u, v, 0.008), 0x0b121a);
    for (let j = 0; j < 3; j++) {
      b.patch(trim, 3, 5, (u, v) => light(0.31 + 0.323 * u, 0.081 + 0.276 * j + 0.19 * v, 0.014), 0x717e89);
      b.patch(m.head, 3, 5, (u, v) => light(0.336 + 0.142 * u, 0.099 + 0.276 * j + 0.159 * v, 0.018));
    }
    b.pipe(
      m.head,
      [
        light(0.12, 0.93, 0.016),
        light(0.76, 0.932, 0.016),
        light(0.88, 0.81, 0.016),
        light(0.9, 0.19, 0.016),
        light(0.8, 0.061, 0.016),
      ],
      0.012
    );
    // Carbon flying buttresses and engine deck.
    b.patch(carbon, 14, 9, (u, v) => top(k, -1.01 - u * 0.94, v * (0.55 - 0.09 * u), 0.008));
    for (let j = 0; j < 8; j++)
      b.patch(
        trim,
        2,
        6,
        (u, v) => top(k, -1.123 - j * 0.104 + u * 0.052, 0.055 + v * (0.462 - 0.011 * j), 0.016 + 0.019 * u),
        0x343a42
      );
    b.rod(trim, flank(k, 0.736, 0.695), [k * 1.084, 0.881, 0.673], 0.023, black, 8, 0.014);
    b.add(
      lacquer,
      new T.SphereGeometry(1, 16, 8).scale(0.115, 0.046, 0.09).translate(k * 1.085, 0.891, 0.67),
      alloy
    );
    b.add(
      glass,
      new T.SphereGeometry(1, 16, 8).scale(0.096, 0.037, 0.035).translate(k * 1.085, 0.89, 0.614),
      0x47535e
    );
  }
  canopy(b, m);
}

function canopy(b: Batch, { glass, trim, carbon, lacquer }: Finishes) {
  // Separate curved windshield, roof and door glass on a common continuous surface.
  const cabin = (z: number, u: number, h = 0): Point => {
    const f = smooth(z, 0.04, 1.177),
      r = smooth(-z, 0.462, 1.722);
    const w = 0.728 - 0.042 * f - 0.13 * r;
    const a = Math.abs(u);
    const crown = 1.258 - 0.56 * f - 0.47 * r;
    const drop = (0.04 * a * a + 0.112 * a ** 5 + 0.376 * a ** 10) * (1 - f * 0.91) * (1 - r * 0.94);
    return [w * u, crown - drop + h, z];
  };
  b.patch(glass, 46, 44, (u, v) => cabin(mix(-1.64, 1.18, v), u * 2 - 1), 0x0c141b);
  b.patch(
    lacquer,
    24,
    19,
    (u, v) => cabin(mix(-0.709, 0.255 - 0.086 * (2 * u - 1) ** 2, v), 1.48 * (u - 0.5), 0.008),
    0x252d34
  );
  b.patch(carbon, 18, 12, (u, v) => cabin(-0.686 - 0.932 * u, (v - 0.5) * 1.414, 0.01));
  for (const k of sides) {
    b.pipe(
      lacquer,
      Array.from({ length: 18 }, (_, i) =>
        cabin(-1.58 + i * 0.154, k * (0.741 + 0.191 * smooth(i, 11, 17)), 0.005)
      ),
      0.024,
      alloy
    );
    b.pipe(
      trim,
      [cabin(0.185, k * 0.735), cabin(0.46, k * 0.813), cabin(0.711, k * 0.898), cabin(0.852, k * 0.98)],
      0.021,
      black
    );
    b.pipe(trim, [cabin(-0.54, k * 0.745), cabin(-0.53, k * 0.88), cabin(-0.518, k * 0.991)], 0.028, black);
    b.patch(carbon, 15, 7, (u, v) => cabin(-0.58 - 0.977 * u, k * (0.76 + 0.24 * v), 0.009));
    b.rod(trim, [0.34 * k, 1.214, -0.036], [0.34 * k, 1.311, -0.036], 0.021, black);
  }
  b.patch(
    trim,
    18,
    3,
    (u, v) => cabin(0.241 + v * 0.094 - 0.082 * (2 * u - 1) ** 2, (u - 0.5) * 1.44, 0.011),
    0x0d1118
  );
  b.pipe(
    trim,
    [
      cabin(0.925, -0.41, 0.016),
      cabin(0.84, -0.12, 0.016),
      cabin(0.85, 0.31, 0.016),
      cabin(0.89, 0.7, 0.016),
    ],
    0.011,
    black
  );
  // Roof air scoop, dorsal stabiliser and filleted shoulders.
  b.patch(carbon, 16, 16, (u, v) => {
    const a = v * Math.PI;
    return [
      0.173 * (1 - 0.66 * u) * Math.cos(a),
      1.219 - 0.397 * smooth(u, 0.07, 1) + (0.157 - 0.036 * u) * Math.sin(a),
      -0.235 - u * 1.494,
    ];
  });
  b.add(trim, new T.SphereGeometry(1, 18, 10).scale(0.149, 0.067, 0.017).translate(0, 1.297, -0.23), black);
  const fin = b.profile(
    carbon,
    [
      [-2.08, 0.81],
      [-1.85, 1.107],
      [-0.599, 1.344],
      [-0.386, 1.296],
      [-1.401, 0.815],
    ],
    -0.012,
    0.024
  );
  fin.rotateY(-Math.PI / 2);
  b.pipe(
    trim,
    [
      [0, 1.352, -0.596],
      [0, 1.241, -1.177],
      [0, 1.113, -1.853],
    ],
    0.009,
    teal
  );
}
