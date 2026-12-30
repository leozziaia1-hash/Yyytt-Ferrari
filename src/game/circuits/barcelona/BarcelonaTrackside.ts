import type { BarcelonaBoards } from './BarcelonaBoards';
import * as THREE from 'three';
import { PIT_WALL, STEP, projectTrack, sampleTrack } from './BarcelonaLayout';
import { canvasMap, seeded } from './BarcelonaMaterials';
import { at, Ribbon, Structure } from './BarcelonaGeometry';

// One repeating sheet for the distant terraces. Aisles and risers are geometry.
function crowd() {
  const rand = seeded(87);
  return canvasMap(2048, 256, (c) => {
    const kits = [
      '#b9262d',
      '#ea3324',
      '#343842',
      '#303548',
      '#f4f4ef',
      '#f9b424',
      '#bb1324',
      '#19598b',
      '#64728a',
      '#273d48',
      '#185a49',
      '#e8d9cb',
    ];
    const skin = ['#a37155', '#c68c69', '#e0ab86', '#8f5843', '#e5b68f'];
    const pick = (a: string[]) => a[Math.floor(rand() * a.length)];
    const ellipse = (x: number, y: number, w: number, h: number, color: string) => {
      c.fillStyle = color;
      c.beginPath();
      c.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
      c.fill();
    };
    for (let i = 0; i < 48; i++) {
      const k = i * 42.67;
      for (let j = 0; j < 4; j++) {
        const x = k + 21 + rand() * 5 - 3,
          y = 24 + j * 64 + rand() * 6;
        c.fillStyle = rand() < 0.6 ? '#a84443' : '#c3aea3';
        c.fillRect(k + 1, y + 2, 41, 40);
        c.fillStyle = '#422a28';
        c.fillRect(k + 1, y + 34, 41, 8);
        if (rand() < 0.09) continue;
        const shirt = pick(kits),
          face = pick(skin);
        ellipse(x, y + 21, 18, 23, shirt);
        for (const sign of [-1, 1]) {
          ellipse(x + sign * 16, y + 19, 4, 9, face);
          ellipse(x + sign * 8, y + 40, 7, 17, rand() < 0.5 ? '#3f4451' : '#303840');
        }
        ellipse(x, y - 5, 8, 11, face);
        ellipse(x, y - 11, 9, 6, rand() < 0.48 ? pick(kits) : '#453227');
        if (rand() < 0.63) c.fillRect(x - 9, y - 10, 21, 3);
        if (rand() < 0.46) {
          c.fillStyle = '#253240';
          c.fillRect(x - 7, y - 6, 14, 3);
        }
        c.fillStyle = '#00000044';
        c.fillRect(x - 16, y + 26, 32, 5);
      }
    }
  });
}
function terraces(group: THREE.Group) {
  const material = new THREE.MeshBasicMaterial({
    map: crowd(),
    side: THREE.DoubleSide,
    alphaTest: 0.29,
    vertexColors: true,
  });
  const people = new Ribbon(material, 'Afición');
  const steel = new Structure();
  // Projected OSM grandstand centres, lengths, number of rows and bearing.
  const stands = [
    [456, -159, 132, 22, 0],
    [594, -159, 77, 22, 0],
    [681, -159, 74, 22, 0],
    [777, -174, 92, 21, 0.3],
    [946, -139, 45, 17, -0.55],
    [963, -31, 39, 13, -0.65],
    [954, 104, 50, 17, 0.74],
    [876, 171, 54, 14, 0],
    [370, 301, 117, 13, 0.4],
    [-151, -70, 51, 11, -0.48],
    [3, 154, 38, 19, 1.58],
    [-4, 196, 42, 19, 1.22],
    [-20, 234, 38, 20, 1.12],
    [-50, 269, 44, 23, 0.66],
    [-98, 292, 53, 24, 0.14],
    [-155, 288, 53, 26, -0.21],
    [-205, 266, 52, 24, -0.31],
    [-256, 249, 51, 22, -0.32],
    [-305, 231, 44, 18, -0.42],
    [-344, 205, 40, 19, -0.84],
    [-375, 5, 97, 26, Math.PI / 2],
  ];
  for (const [x, z, width, rows, angle] of stands) {
    const p = projectTrack(x, z);
    // Orient the leading edge towards the track. Local Z increases up the bank.
    const yaw = angle + ((x - p.x) * Math.sin(angle) + (z - p.z) * Math.cos(angle) < 0 ? Math.PI : 0);
    const cx = Math.cos(yaw),
      sx = Math.sin(yaw);
    const base = p.y + 1.6;
    const v = (u: number, h: number, d: number) =>
      new THREE.Vector3(x + cx * u + sx * d, base + h, z - sx * u + cx * d);
    const depth = rows * 0.81;
    for (let row = 0; row < rows; row++) {
      const h = row * 0.43,
        d = row * 0.81 - depth / 2;
      steel.box(v(0, h - 0.19, d), width, 0.42, 0.86, yaw, 0x928d85);
      const blocks = Math.round(width / 14);
      for (let j = 0; j < blocks; j++) {
        const start = width * (j / blocks - 0.5) + 0.57,
          end = start + width / blocks - 1.14;
        people.quad(
          v(start, h + 0.02, d),
          v(start, h + 1.34, d + 0.26),
          v(end, h + 0.02, d),
          v(end, h + 1.34, d + 0.26),
          0xeeeeee,
          row * 0.21,
          row * 0.21 + (end - start) / 26,
          (row % 4) * 0.25,
          ((row % 4) + 1) * 0.25
        );
      }
    }
    for (let u = -width / 2 + 0.24; u < width / 2; u += 4.5) {
      steel.beam(v(u, -5, depth / 2), v(u, rows * 0.43 + 1.1, depth / 2), 0.14, 0x535e67);
      steel.beam(v(u, -5, -depth / 2), v(u, 0.9, -depth / 2), 0.14, 0x535e67);
      steel.beam(v(u, -0.53, -depth / 2), v(u, rows * 0.43 - 0.54, depth / 2), 0.18, 0xced3d7);
    }
    for (const side of [-1, 1])
      for (let i = 0; i < 3; i++) {
        const h = (side === 1 ? rows * 0.43 : 0) + 0.2 + i * 0.34;
        steel.box(v(0, h, (side * depth) / 2), width, 0.052, 0.052, yaw, 0x999da0);
      }
    steel.box(v(0, -2.36, -depth / 2), width, 4, 0.21, yaw, 0x67696b);
    steel.flush(group, 'Tribuna');
    people.flush(group);
  }
}

const sponsors = [
  ['PIRELLI', '#ffe109', '#c81d2a'],
  ['QATAR AIRWAYS', '#641333', '#fcf6ec'],
  ['aramco', '#087ac2', '#ffffff'],
  ['MSC  CRUISES', '#172440', '#ffffff'],
  ['Barcelona-Catalunya', '#cb1a2e', '#ffffff'],
  ['DHL', '#ffcc09', '#d60821'],
  ['AWS', '#212c40', '#f3f5fa'],
];
export function buildBarcelonaTrackside(group: THREE.Group, boards: BarcelonaBoards) {
  terraces(group);
  pitSigns(group);
  const kit = new Structure();
  const panels = new Ribbon(
    new THREE.MeshBasicMaterial({
      map: canvasMap(1024, 2048, (c) => {
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        for (let i = 0; i < sponsors.length; i++) {
          const [label, bg, fg] = sponsors[i];
          c.fillStyle = bg;
          c.fillRect(0, i * 256, 1024, 256);
          if (i === 2) {
            c.fillStyle = '#3bad5a';
            c.fillRect(0, i * 256, 150, 256);
          }
          c.fillStyle = fg;
          c.font =
            (i === 0 || i === 5 ? 'italic ' : '') +
            '900 ' +
            (i === 4 ? 110 : 158) +
            'px ' +
            (i === 1 || i === 3 ? 'serif' : 'Arial');
          c.fillText(label, 512, i * 256 + 137, 916);
          if (i === 0) {
            c.fillRect(202, 55, 602, 14);
          }
        }
        for (const [i, t] of ['150', '100', '50', 'DRS'].entries()) {
          c.fillStyle = '#f7f5ea';
          c.fillRect(i * 256, 1792, 256, 256);
          c.fillStyle = '#10151c';
          c.font = '900 145px Arial';
          c.fillText(t, i * 256 + 132, 1932, 232);
        }
      }),
      vertexColors: true,
      side: THREE.DoubleSide,
    }),
    'Señalización de pista'
  );
  const ink = 0xf2f2ef;
  function sponsor(
    sign: number,
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    times: number
  ) {
    panels.quad(a, b, c, d, ink, 0, times, 1 - (sign + 0.985) / 8, 1 - (sign + 0.015) / 8);
  }
  for (const [start, end, side, sign] of [
    [5, 243, -1, 4],
    [32, 122, 1, 0],
    [146, 292, 1, 0],
    [315, 530, -1, 3],
    [568, 766, -1, 0],
    [581, 755, 1, 0],
    [819, 929, -1, 2],
    [1030, 1192, -1, 1],
    [1210, 1362, -1, 1],
    [1497, 1640, -1, 5],
    [1675, 1800, -1, 2],
    [1965, 2099, 1, 3],
    [2345, 2470, 1, 6],
    [2580, 2675, 1, 5],
    [2830, 2990, -1, 0],
    [3004, 3140, 1, 2],
    [3201, 3400, -1, 2],
    [3470, 3580, 1, 3],
    [3720, 3820, -1, 4],
    [3905, 4020, -1, 4],
    [4075, 4200, -1, 1],
    [4316, 4450, -1, 0],
    [4500, 4650, -1, 3],
  ]) {
    const count = Math.ceil((end - start) / 2.5);
    for (let i = 0; i < count; i++) {
      const a = sampleTrack(start + (i * (end - start)) / count),
        b = sampleTrack(start + ((i + 1) * (end - start)) / count);
      const w = (p: typeof a) => side * (side < 0 ? p.left - 0.63 : start < 300 ? 9.53 : p.right - 0.63);
      panels.quad(
        at(a, w(a), 0.12),
        at(a, w(a), 1.04),
        at(b, w(b), 0.12),
        at(b, w(b), 1.04),
        ink,
        -side * i * 0.42,
        -side * (i + 1) * 0.42,
        1 - (sign + 0.98) / 8,
        1 - (sign + 0.02) / 8
      );
    }
  }
  for (const [s, sign] of [
    [365, 4],
    [655, 0],
    [1638, 1],
    [2270, 3],
    [2788, 0],
    [4010, 5],
  ]) {
    const p = sampleTrack(s);
    const left = -p.left - 1.6,
      right = p.right + 1.6;
    const y = Math.atan2(-p.dx, -p.dz),
      pedestrian = s === 365 || s === 1638;
    const d = pedestrian ? 3.5 : 1.55,
      h = pedestrian ? 2.45 : 1.85;
    for (const k of [left, right]) {
      kit.box(at(p, k, 1.75), 1.25, 8.85, d, y, 0x96948d);
      kit.box(at(p, k, 5.2), 1.67, 0.67, d + 0.28, y, 0xd1cdc3);
    }
    kit.box(at(p, (left + right) * 0.5, 5.8), right - left + 2, 0.65, d + 0.18, y, 0xa9a9aa);
    kit.box(at(p, (left + right) * 0.5, 6.1 + h / 2), right - left + 2, h, d, y, 0x44484a);
    for (const side of [-1, 1]) {
      const a = left - 1,
        b = right + 1;
      const point = (k: number, t: number) =>
        at(p, k, t).add(new THREE.Vector3(p.dx, 0, p.dz).multiplyScalar(side * (d / 2 + 0.02)));
      sponsor(
        sign,
        point(a, 6.11),
        point(a, 6.09 + h),
        point(b, 6.11),
        point(b, 6.09 + h),
        Math.round((b - a) / (h * 5.1))
      );
    }
    for (let x = left; x < right - 0.2; x += 2.6) {
      kit.beam(at(p, x, h + 6.1), at(p, x, h + 7.13), 0.06, 0x757b80);
    }
    for (const q of [0.2, 0.7, 1.06])
      kit.beam(at(p, left, h + 6.1 + q), at(p, right, h + 6.1 + q), 0.05, 0x626568);
  }
  boards.addBrakingBoards(group, panels.mat);
  panels.flush(group);
  kit.flush(group, 'Pasarelas y pórticos');
}

// The entry board, crash attenuator and speed-limit signs distinguish the
// branch into the pits from the through route at the final right-hander.
function pitSigns(group: THREE.Group) {
  const kit = new Structure();
  const atlas = canvasMap(1024, 256, (c) => {
    c.fillStyle = '#15377a';
    c.fillRect(0, 0, 512, 256);
    c.font = '900 134px Arial';
    c.fillStyle = '#f9fbfe';
    c.fillText('PIT', 36, 174);
    c.beginPath();
    c.moveTo(290, 126);
    c.lineTo(464, 126);
    c.moveTo(400, 60);
    c.lineTo(470, 126);
    c.lineTo(400, 192);
    c.lineWidth = 28;
    c.strokeStyle = '#ffffff';
    c.stroke();
    c.beginPath();
    c.arc(640, 128, 121, 0, Math.PI * 2);
    c.fill();
    c.lineWidth = 21;
    c.strokeStyle = '#da1423';
    c.stroke();
    c.fillStyle = '#222526';
    c.fillText('60', 566, 171);
    c.fillStyle = '#f7c416';
    c.fillRect(768, 0, 256, 256);
    c.strokeStyle = '#202025';
    c.lineWidth = 38;
    for (let j = 0; j < 3; j++) {
      c.beginPath();
      c.moveTo(769, 8 + 94 * j);
      c.lineTo(896, 79 + 94 * j);
      c.lineTo(1024, 8 + 94 * j);
      c.stroke();
    }
  });
  const panels = new Ribbon(
    new THREE.MeshBasicMaterial({ map: atlas, alphaTest: 0.5, side: THREE.DoubleSide }),
    'Entrada a boxes'
  );
  const panel = (
    s: number,
    offset: number,
    y: number,
    width: number,
    h: number,
    from: number,
    to: number
  ) => {
    const p = sampleTrack(s);
    const point = (sign: number, t: number) => at(p, offset + (sign * width) / 2, y + t);
    panels.quad(point(-1, 0), point(-1, h), point(1, 0), point(1, h), 0xffffff, from, to, 0.002, 0.998);
  };
  const pit = sampleTrack(4190);
  for (const offset of [7.6, 9.3]) kit.beam(at(pit, offset), at(pit, offset, 1.1), 0.064, 0x55595f);
  panel(4190, 8.45, 1.05, 2.52, 1.26, 0.002, 0.498);
  for (const x of [-106, 340]) {
    const p = sampleTrack(x);
    kit.beam(at(p, 10.36), at(p, 10.36, 2.8), 0.085, 0x51545b);
    panel(x - 0.08, 10.36, 1.79, 1.16, 1.16, 0.501, 0.749);
  }
  const p = sampleTrack(PIT_WALL.from);
  const nose = sampleTrack(Math.ceil(PIT_WALL.from / (STEP / 2)) * (STEP / 2));
  const w = PIT_WALL.z + 130;
  kit.box(at(p, w, 0.57), 1.25, 1.14, 1.22, 0, 0xf6b700);
  panel(PIT_WALL.from - 0.63, w, 0.02, 1.2, 1.1, 0.751, 0.998);
  for (let i = 0; i < 5; i++) {
    kit.box(at(nose, w, 0.125 + i * 0.23), 1.8, 0.205, 1.04, 0, i % 2 ? 0x353838 : 0xd9d8d1);
  }
  panels.flush(group);
  kit.flush(group, 'Señales del pit lane');
}
