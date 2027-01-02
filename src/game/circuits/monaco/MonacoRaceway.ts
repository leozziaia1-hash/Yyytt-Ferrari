import * as T from 'three';
import { buildPitBuilding } from './MonacoPaddock';
import { fabric, poolWater, spectatorsMaterial, type RaceClock } from './MonacoGrandstand';
import { at, Ribbon, Structure } from '../barcelona/BarcelonaGeometry';
import { canvasMap, seeded } from '../barcelona/BarcelonaMaterials';
import { sampleTrack, projectTrack, type MonacoSample } from './MonacoLayout';

const white = 0xfffdf3,
  red = 0xd71f39,
  steel = 0x9ca5ab,
  dark = 0x263039;
const rows = [
  ['#003e2b', '#ffd46d', 'R O L E X'],
  ['#111418', '#ffffff', 'TAG HEUER'],
  ['#ffda00', '#d50924', 'PIRELLI'],
  ['#151832', '#fff6ec', 'MONTE-CARLO'],
  ['#f8f6f1', '#cf1529', 'UBS'],
  ['#0b2148', '#f4f4ef', 'MSC CRUISES'],
  ['#bd032c', '#ffffff', 'GRAND PRIX DE MONACO'],
  ['#fff8ed', '#ab142e', 'AUTOMOBILE CLUB DE MONACO'],
];
// One shared canvas for raked barrier signs and the overhead timing gantries.
export function signSheet() {
  return canvasMap(1024, 1024, (c) => {
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    rows.forEach(([bg, fg, label], i) => {
      c.save();
      c.translate(0, i * 128);
      c.fillStyle = bg;
      c.fillRect(0, 0, 1024, 128);
      c.fillStyle = fg;
      c.strokeStyle = fg;
      const count = i >= 6 ? 1 : 2;
      for (let k = 0; k < count; k++) {
        c.save();
        c.translate((512 * (2 * k + 1)) / count, 64);
        c.font =
          i === 0 || i === 4
            ? 'bold 76px serif'
            : i === 2
              ? 'italic 900 78px sans-serif'
              : i === 3
                ? 'bold 47px serif'
                : '900 64px sans-serif';
        if (i === 0) {
          c.beginPath();
          c.moveTo(-182, 26);
          for (let j = 0; j < 5; j++) {
            const x = -214 + j * 20,
              y = -33 + 2 * (j - 2) ** 2;
            c.lineTo(x, y);
            c.lineTo(x + 10, -3);
          }
          c.lineTo(-151, 26);
          c.fill();
          for (let j = 0; j < 5; j++) {
            c.beginPath();
            c.arc(-214 + j * 20, -33 + 2 * (j - 2) ** 2, 4, 0, Math.PI * 2);
            c.fill();
          }
        }
        if (i === 1) {
          c.fillStyle = '#fff';
          c.beginPath();
          c.moveTo(-225, -48);
          c.lineTo(-136, -48);
          c.lineTo(-136, 26);
          c.lineTo(-181, 50);
          c.lineTo(-225, 26);
          c.fill();
          c.fillStyle = '#00775a';
          c.fillRect(-220, -43, 79, 35);
          c.fillStyle = '#e32739';
          c.beginPath();
          c.moveTo(-220, -4);
          c.lineTo(-141, -4);
          c.lineTo(-141, 23);
          c.lineTo(-181, 44);
          c.lineTo(-220, 23);
          c.fill();
          c.fillStyle = 'white';
          c.save();
          c.font = '900 29px sans-serif';
          c.fillText('TAG', -181, -23);
          c.font = '900 19px sans-serif';
          c.fillText('HEUER', -181, 12, 74);
          c.restore();
        }
        if (i === 2) c.fillRect(-150, -44, 308, 7);
        if (i === 4 || i === 5) {
          c.save();
          c.translate(i === 4 ? -115 : -203, 0);
          c.lineWidth = 3;
          c.strokeStyle = i === 4 ? '#151515' : fg;
          for (let j = 0; j < (i === 4 ? 3 : 12); j++) {
            c.beginPath();
            c.moveTo(0, -42);
            c.lineTo(5, 0);
            c.lineTo(0, 42);
            c.lineTo(-5, 0);
            c.closePath();
            c.stroke();
            c.rotate(Math.PI / (i === 4 ? 3 : 12));
          }
          c.restore();
        }
        if (i >= 6)
          for (const x of [-460, 460]) {
            c.save();
            c.translate(x, 0);
            c.rotate(Math.PI / 4);
            c.strokeRect(-29, -29, 58, 58);
            for (let a = -1; a <= 1; a++)
              for (let b = -1; b <= 1; b++) if ((a + b) % 2 === 0) c.fillRect(18 * a - 9, 18 * b - 9, 18, 18);
            c.restore();
          }
        c.fillText(
          label,
          [0, 1, 4, 5].includes(i) ? 42 : 0,
          i === 3 ? -12 : 5,
          i >= 6 ? 830 : i === 4 ? 188 : i === 3 ? 435 : 342
        );
        if (i === 3) {
          c.font = 'italic 22px serif';
          c.fillText('Société des Bains de Mer', 0, 30);
        }
        c.restore();
      }
      // Wrapped vinyl over modular panels, with a bright lip, grime and fixings.
      const edge = c.createLinearGradient(0, 0, 0, 128);
      edge.addColorStop(0, '#ffffff3c');
      edge.addColorStop(0.05, '#ffffff09');
      edge.addColorStop(0.66, '#00000000');
      edge.addColorStop(1, '#11101c47');
      c.fillStyle = edge;
      c.fillRect(0, 0, 1024, 128);
      for (let x = 0; x < 1024; x += 256) {
        c.fillStyle = '#10161d55';
        c.fillRect(x, 0, 1.3, 128);
        c.fillStyle = '#ffffff40';
        c.fillRect(x + 1.4, 0, 1, 128);
        for (const y of [7, 121])
          for (const offset of [7, 249]) {
            c.fillStyle = '#10161d77';
            c.beginPath();
            c.arc(x + offset, y, 2.1, 0, Math.PI * 2);
            c.fill();
            c.fillStyle = '#fbf6ed99';
            c.fillRect(x + offset - 1, y - 1, 2, 1.5);
          }
      }
      c.restore();
    });
  });
}

const labels = ['150', '100', '50', 'DRS', 'PIT ▶', '60', 'PIT EXIT', 'SECTEUR'];
function boardSheet() {
  return canvasMap(256, 1024, (c) => {
    labels.forEach((s, i) => {
      c.save();
      c.translate(0, i * 128);
      c.fillStyle = i === 4 ? '#0850ae' : i > 5 ? '#131a22' : '#f6f5ee';
      c.fillRect(0, 0, 256, 128);
      c.fillStyle = i === 4 || i > 5 ? 'white' : '#101214';
      c.font = '900 104px sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(s, 128, 69, i === 5 ? 87 : 226);
      if (i === 5) {
        c.beginPath();
        c.arc(128, 64, 55, 0, Math.PI * 2);
        c.strokeStyle = '#c0102e';
        c.lineWidth = 10;
        c.stroke();
      }
      c.restore();
    });
  });
}
const yawOf = (p: MonacoSample) => -Math.atan2(p.dz, p.dx);
function local(p: MonacoSample, x: number, y: number, d: number) {
  const a = at(p, d, y);
  a.x += x * p.dx;
  a.z += x * p.dz;
  return a;
}

export function buildRaceFurniture(group: T.Group, signs: Ribbon) {
  const frame = new Structure();
  const clock = { value: 0 };
  const boards = new Ribbon(
    new T.MeshStandardMaterial({ map: boardSheet(), side: T.DoubleSide }),
    'Repères de freinage'
  );
  const cloth = new Ribbon(fabric(clock), 'Pavillons monégasques');
  const board = (s: number, side: number, id: number) => {
    const p = sampleTrack(s),
      w = id >= 3 ? 2.16 : 1.55,
      d = side * (p.halfWidth - 0.24),
      base = id >= 3 ? 4.12 : 3.37;
    const point = (u: number, h: number) => at(p, d + u * w * 0.5, base + h);
    frame.beam(
      at(p, side * (p.halfWidth + 0.21)),
      at(p, side * (p.halfWidth + 0.21), base + 0.45),
      0.075,
      dark
    );
    frame.box(local(p, 0.055, base + 0.43, d), w * 0.06, 0.94, w + 0.09, yawOf(p), dark);
    boards.quad(
      point(-1, 0),
      point(-1, 0.88),
      point(1, 0),
      point(1, 0.88),
      white,
      0,
      1,
      1 - (id + 1) / 8,
      1 - id / 8
    );
  };
  for (const [turn, side, count] of [
    [311, -1, 3],
    [870, 1, 2],
    [1226, -1, 2],
    [1373, 1, 1],
    [2206, 1, 3],
    [2485, 1, 2],
    [2640, 1, 1],
    [2812, -1, 2],
    [3034, -1, 2],
  ]) {
    for (let n = 1; n <= count; n++) board(turn - 50 * n, side, 3 - n);
  }
  board(3155, -1, 3);
  board(3056, 1, 4);
  // Pit speed-limit placards at the white line, read from the Rascasse branch.
  for (const [x, z, id] of [
    [-65, -97.98, 5],
    [49, -98.1, 6],
  ]) {
    const v = (dz: number, y: number) => new T.Vector3(x, y, z + dz);
    frame.beam(v(0, 0.01), v(0, 2.77), 0.082, 0x414951);
    boards.quad(
      v(-0.96, 1.88),
      v(-0.96, 2.84),
      v(0.96, 1.88),
      v(0.96, 2.84),
      white,
      0,
      1,
      1 - (id + 1) / 8,
      1 - id / 8
    );
  }
  // Braced steel box trusses. The first 5 pairs of light hoods sit below
  // the start bridge, clear of the standing driver's line of sight.
  for (const [s, id] of [
    [0, 1],
    [152, 6],
    [683, 3],
    [1128, 7],
    [1620, 2],
    [2320, 5],
    [2582, 6],
    [2780, 1],
    [3165, 4],
  ]) {
    const p = sampleTrack(s),
      w = p.halfWidth + 0.54,
      yaw = yawOf(p);
    const a = (x: number, y: number, d: number) => local(p, x, y, d);
    for (const side of [-1, 1]) {
      for (const x of [-0.42, 0.42]) {
        frame.box(a(x, 3.22, side * w), 0.16, 6.6, 0.19, yaw, steel);
        frame.box(a(x, 5.51, 0), 0.13, 0.14, 2 * w, yaw, dark);
        frame.box(a(x, 7.19, 0), 0.13, 0.14, 2 * w, yaw, steel);
      }
      for (let j = 0; j < 8; j++)
        frame.beam(a(-0.42, j * 0.8, side * w), a(0.42, j * 0.8 + 0.8, side * w), 0.071, steel);
    }
    for (let j = 0; j < 14; j++)
      frame.beam(
        a(0.42, j % 2 ? 7.19 : 5.51, w * (j / 7 - 1)),
        a(0.42, j % 2 ? 5.51 : 7.19, w * ((j + 1) / 7 - 1)),
        0.09,
        dark
      );
    signs.quad(
      a(-0.51, 5.49, -w),
      a(-0.51, 7.24, -w),
      a(-0.51, 5.49, w),
      a(-0.51, 7.24, w),
      white,
      0,
      1,
      1 - (id + 1) / 8,
      1 - id / 8
    );
    if (s === 152)
      for (let j = -2; j <= 2; j++) {
        frame.box(a(-0.34, 4.96, j * 0.52), 0.26, 1.08, 0.48, yaw, 0x191c1e);
        for (const h of [4.73, 5.18]) {
          frame.box(a(-0.495, h, j * 0.52), 0.058, 0.28, 0.29, yaw, 0x521a1f);
          frame.box(a(-0.61, h + 0.17, j * 0.52), 0.37, 0.054, 0.4, yaw, 0x222025);
        }
      }
  }
  for (let s = 14; s < 3337; s += 27) {
    if ((s > 1650 && s < 2150) || (s > 1320 && s < 1420)) continue;
    const p = sampleTrack(s),
      side = s > 2150 && s < 3030 ? 1 : -1,
      d = side * (p.halfWidth + 0.77);
    const stem = (y: number, span = 0) => at(p, d - side * span, y);
    frame.beam(stem(0), stem(6.7), 0.125, dark);
    frame.beam(stem(6.7), stem(7.21, 1.45), 0.079, dark);
    frame.box(stem(7.16, 1.69), 0.38, 0.135, 1.08, yawOf(p), dark);
    frame.box(stem(7.09, 1.69), 0.29, 0.047, 0.89, yawOf(p), white);
    if ((s - 14) % 81 === 0) {
      frame.box(stem(2.84, 0.39), 0.34, 0.66, 0.92, yawOf(p), dark);
      frame.box(local(p, -0.184, 2.84, d - side * 0.39), 0.03, 0.56, 0.81, yawOf(p), 0x212526);
    }
    if (s < 263 || (s > 730 && s < 1140) || s > 2300) {
      for (let j = 0; j < 6; j++) {
        const flag = (k: number, t: number) =>
          local(
            p,
            0.33 * k,
            6.53 - 0.03 * k - 0.13 * Math.sin(k * 0.45) - t,
            d + 0.085 * (k / 6) * Math.sin(k * 1.65 + s)
          );
        for (const h of [0, 0.62])
          cloth.quad(
            flag(j, h + 0.62),
            flag(j, h),
            flag(j + 1, h + 0.62),
            flag(j + 1, h),
            h ? white : red,
            j / 6,
            (j + 1) / 6
          );
      }
    }
  }
  frame.flush(group, 'Portiques, feux et réverbères');
  boards.flush(group);
  cloth.flush(group);
  buildStands(group, clock);
  buildPitBuilding(group);
  buildPool(group, clock);
  return (dt: number) => {
    clock.value += dt;
  };
}

// A row is a cutout strip, with a different slice on each tier. Real depth
// between rows preserves parallax without a mesh per spectator.
function buildStands(group: T.Group, clock: RaceClock) {
  const spectators = new Ribbon(spectatorsMaterial(clock), 'Public · tribunes du port');
  const supports = new Structure();
  const rand = seeded(1929);
  for (const [start, end, rows, roof] of [
    [4, 213, 13, 1],
    [241, 300, 11, 0],
    [2540, 2610, 11, 0],
    [2701, 2798, 10, 0],
    [2898, 2970, 11, 0],
  ]) {
    for (let s = start + 6; s <= end - 6; s += 12) {
      const p = sampleTrack(s),
        yaw = yawOf(p),
        foot = p.halfWidth + 2.6;
      const near = (x: number, h: number, r: number) => local(p, x, h, -foot - r * 0.82);
      const unsafe = [-6, 0, 6].some((x) =>
        [0, rows / 2, rows].some((r) => {
          const a = near(x, 0, r),
            b = projectTrack(a.x, a.z);
          return b.distance < b.halfWidth + 0.95;
        })
      );
      if (unsafe) continue;
      const top = 1.48 + rows * 0.43;
      for (let i = 0; i < rows; i++) {
        const h = 1.48 + i * 0.43;
        supports.box(near(0, h, i), 11.84, 0.24, 0.84, yaw, i % 3 ? 0x9ca3a6 : 0x949599);
        supports.box(near(0, h + 0.31, i), 10.85, 0.35, 0.36, yaw, i % 3 ? 0x9e1528 : 0xb62030);
        // Map whole seats, three at a time. This avoids clipped faces
        // at the aisle and lets neighbouring groups cheer out of phase.
        const row = Math.floor(rand() * 2),
          startSeat = Math.floor(rand() * 32);
        const tint = roof && i > 6 ? 0xb8c3ce : i % 2 ? 0xf6f5f2 : white;
        for (let segment = 0; segment < 6; segment++) {
          const x = -5.4 + segment * 1.8;
          const u = (startSeat + segment * 3) / 32;
          const point = (dx: number, y: number) => near(x + dx, h + y, i - 0.26);
          spectators.quad(
            point(0, 0.22),
            point(0, 1.86),
            point(1.8, 0.22),
            point(1.8, 1.86),
            tint,
            u,
            u + 3 / 32,
            row * 0.5 + 0.005,
            row * 0.5 + 0.495
          );
        }
        // Open risers between the sections with a high-contrast nosing.
        supports.box(near(5.62, h + 0.02, i - 0.35), 0.52, 0.083, 0.15, yaw, 0xe3cf8b);
      }
      for (const x of [-5.47, 5.47]) {
        supports.beam(near(x, 2.47, 0), near(x, top + 0.51, rows - 1), 0.052, steel);
        supports.beam(near(x, 1.41, 0), near(x, 2.47, 0), 0.06, steel);
      }
      for (const x of [-5.79, 0, 5.79]) {
        const deep = start > 2000 ? -2.8 : -0.3;
        supports.beam(near(x, deep, 0), near(x, 1.4, 0), 0.15, steel);
        supports.beam(near(x, deep, rows - 1), near(x, top + (roof ? 2.54 : 0.4), rows - 1), 0.18, steel);
        supports.beam(near(x, 1.3, 0), near(x, top - 0.69, rows - 1), 0.23, dark);
        supports.beam(near(x, deep, 0), near(x, top - 0.66, rows - 1), 0.11, steel);
        if (roof) supports.beam(near(x, top + 2.48, rows - 1), near(x, top + 3.26, 1), 0.15, dark);
      }
      for (const h of [1.95, 2.4]) supports.box(near(0, h, -0.62), 11.9, 0.05, 0.05, yaw, steel);
      if (roof) {
        supports.box(near(0, top + 3, rows * 0.5), 12, 0.13, rows * 0.81, yaw, white, -0.074);
        supports.box(near(0, top + 3.21, 0.2), 12, 0.37, 0.11, yaw, red);
      }
    }
    supports.flush(group, 'Tribune · ' + start, false);
    spectators.flush(group);
  }
}

function buildPool(group: T.Group, clock: RaceClock) {
  const p = sampleTrack(2740),
    yaw = yawOf(p),
    b = new Structure();
  const deck = (u: number, v: number, h: number) => local(p, u, h, 26 + v);
  const box = (x: number, z: number, h: number, w: number, d: number, height: number, tint: number) =>
    b.box(deck(x, z, h), w, height, d, yaw, tint);
  box(0, 0, -0.02, 54.8, 25, 0.22, 0xe5ddd1);
  // The deck, gutters, lane markers and submerged tiles use the same local datum.
  for (const z of [-10.7, 10.7]) {
    box(0, z, 0.116, 50.4, 0.34, 0.05, white);
    box(0, z * 1.03, 0.102, 51, 0.23, 0.023, steel);
    box(0, z * 1.05, 0.094, 51, 0.085, 0.011, 0x6a767e);
  }
  const water = new Ribbon(poolWater(clock), 'Stade nautique Rainier III');
  water.quad(
    deck(-25, -10.5, 0.101),
    deck(-25, 10.5, 0.101),
    deck(25, -10.5, 0.101),
    deck(25, 10.5, 0.101),
    white
  );
  water.flush(group);
  for (let i = 0; i < 9; i++) {
    const z = -10.5 + (21 * i) / 8;
    for (let j = 0; j < 10; j++)
      box(-22.5 + 5 * j, z, 0.16, 5, 0.11, 0.11, j === 0 || j === 9 ? red : j % 2 ? white : 0x0052bc);
    if (i < 8) for (const side of [-1, 1]) box(25.52 * side, z + 1.31, 0.44, 0.74, 0.72, 0.69, white);
  }
  box(26.5, 0, 3.4, 0.74, 2.4, 6.6, white);
  for (const side of [-1, 1]) {
    box(25, side * 0.54, 6.63, 3.93, 0.89, 0.24, white);
    box(23.14, side * 0.54, 6.77, 1.63, 0.65, 0.065, 0x78baba);
  }
  // Twin diving boards, rails, and a ladder on the tower's landward face.
  for (const side of [-1, 1]) {
    const z = side * 1.05;
    box(25.7, z, 7.63, 2.33, 0.06, 0.06, steel);
    for (const x of [24.58, 26.8]) box(x, z, 7.13, 0.052, 0.052, 1, steel);
    box(27.1, side * 0.37, 3.8, 0.07, 0.07, 7.6, steel);
    box(25.7, 5.8 * side, 0.75, 0.85, 0.85, 0.15, 0x224b7e);
  }
  for (let n = 0; n < 21; n++) box(27.1, 0, 0.34 + n * 0.31, 0.062, 0.76, 0.062, steel);
  b.flush(group, 'Piscine · couloirs et plongeoir');
}
