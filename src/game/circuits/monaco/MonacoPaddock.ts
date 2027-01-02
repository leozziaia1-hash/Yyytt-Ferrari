import * as T from 'three';
import { Ribbon, Structure } from '../barcelona/BarcelonaGeometry';
import { canvasMap, seeded } from '../barcelona/BarcelonaMaterials';

const white = 0xefece7,
  steel = 0x98a4ab,
  dark = 0x282e35,
  red = 0xc51e32;

// Keep the 12 number boards, two engineering screens, windows, shutters
// and tool storage in the same 1024-square sheet as the old fascias.
function workshopSheet() {
  const rand = seeded(1950);
  return canvasMap(1024, 1024, (c) => {
    function rect(x: number, y: number, w: number, h: number, color: string | CanvasGradient) {
      c.fillStyle = color;
      c.fillRect(x, y, w, h);
    }
    function shade(x: number, y: number, w: number, h: number, ...colors: string[]) {
      const grad = c.createLinearGradient(x, y, x, y + h);
      colors.forEach((v, i) => grad.addColorStop(i / (colors.length - 1), v));
      rect(x, y, w, h, grad);
    }
    function text(x: number, y: number, face: string, sz: number, color: string, w = 480) {
      c.fillStyle = color;
      c.font = 'bold ' + sz + 'px sans-serif';
      c.fillText(face, x, y, w);
    }
    for (let i = 0; i < 12; i++) {
      const y = i * 42;
      shade(0, y, 512, 42, '#171c22', '#323846', '#20262c');
      rect(0, y, 68, 42, '#c7192b');
      rect(0, y + 38, 512, 3, '#da1836');
      text(11, y + 30, String(i + 1).padStart(2, '0'), 29, '#fff');
      text(
        91,
        y + 25,
        i === 11 ? 'D I R E C T I O N   D E   C O U R S E' : 'G R A N D    P R I X    D E    M O N A C O',
        19,
        '#fff',
        360
      );
      for (let j = 0; j < 4; j++) rect(476 + j * 6, y + 8, 3, 22, '#8595aa');
    }
    rect(512, 0, 512, 504, '#0b141f');
    for (let i = 0; i < 2; i++) {
      c.save();
      c.translate(512, i * 252);
      rect(6, 5, 500, 24, '#1b3853');
      text(11, 24, i ? 'POWER UNIT   /   ERS' : 'TRACK   /   MONACO', 17, '#e6f4ff');
      text(426, 24, 'DAQ', 16, '#77e4b7');
      for (let n = 0; n < 11; n++) {
        const y = 36 + n * 19;
        rect(10, y, 242, 17, n % 2 ? '#151d2b' : '#1b2b3c');
        rect(10, y, 4, 17, n % 3 ? '#3dc7dc' : '#cc263e');
        text(18, y + 13, (n + 1).toString().padStart(2, '0'), 12, '#dcf2ff');
        for (let k = 0; k < 3; k++)
          text(44 + 64 * k, y + 13, (21 + rand() * 5).toFixed(3), 12, rand() > 0.77 ? '#72fabb' : '#fff');
        rect(268, y + 6, 227, 1, '#36516b');
      }
      for (let x = 268; x <= 495; x += 24) rect(x, 39, 1, 196, '#36516b');
      for (let k = 0; k < 3; k++) {
        c.strokeStyle = ['#7be9ed', '#ffa745', '#d988e3'][k];
        c.lineWidth = 2;
        c.beginPath();
        for (let j = 0; j < 113; j++) {
          const v = Math.cos(0.17 * j + k * 1.6) + Math.sin(0.14 * j);
          c.lineTo(269 + j * 2, 69 + k * 61 + v * 13 + rand() * 3);
        }
        c.stroke();
      }
      c.restore();
    }
    // Office silhouettes, sun blinds and task lighting behind tinted glazing.
    shade(0, 506, 1024, 260, '#263039', '#507186', '#31404d', '#101e2a');
    for (let i = 0; i < 8; i++) {
      const x = i * 128;
      rect(x, 506, 5, 260, '#11212c');
      rect(x + 10, 530, 105, 4, '#adbabc');
      rect(x + 18, 540, 95, 2, '#b4d7da');
      for (let j = 0; j < 9; j++) rect(x + 5, 509 + j * 3, 123, 1, '#11192377');
      if (rand() > 0.26) {
        const u = x + 35 + rand() * 54;
        c.fillStyle = '#192936';
        c.beginPath();
        c.arc(u, 629, 12, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.ellipse(u, 680, 23, 42, 0, 0, Math.PI * 2);
        c.fill();
      }
      rect(x + 7, 699, 121, 15, '#142933');
      rect(x + 10, 700, 110, 2, '#718697');
      if (i % 2 === 0) {
        rect(x + 21, 667, 59, 30, '#20343d');
        rect(x + 24, 670, 53, 24, '#33526a');
        for (let k = 0; k < 6; k++) rect(x + 25, 670 + 3 * k, 38 * rand(), 1, '#9bcbda');
      }
      rect(x, 506, 128, 260, 'rgba(136,181,198,' + (0.03 + rand() * 0.16) + ')');
    }
    shade(0, 768, 512, 256, '#12171c', '#5c6975', '#a2aab0', '#626973');
    for (let i = 0; i < 32; i++) {
      rect(0, 768 + i * 8, 512, 1, '#111923aa');
      rect(0, 769 + i * 8, 512, 1, '#dbe1e588');
    }
    rect(0, 894, 512, 48, '#292f34');
    text(43, 927, 'M O N T E - C A R L O', 27, '#f1f0eb');
    rect(0, 940, 512, 5, '#c91f39');
    shade(512, 768, 512, 256, '#161a22', '#6c7583', '#333946', '#1e2630');
    for (let i = 0; i < 8; i++) {
      const x = 512 + i * 64;
      rect(x + 2, 819, 59, 171, '#202834');
      for (let n = 0; n < 4; n++) {
        const y = 827 + n * 36;
        shade(x + 4, y, 55, 33, '#465261', '#242f3c');
        rect(x + 11, y + 2, 40, 2, '#8595a3');
        rect(x + 7, y + 16, 16, 5, n === 1 ? '#e7e9ef' : '#8c99a3');
        if (i === 2 || i === 5) rect(x + 52, y + 13, 5, 12, '#ce2132');
      }
      rect(x + 14, 973, 30, 3, '#060c12');
      rect(x + 4, 796, 57, 3, '#ebf3ff');
    }
  });
}
export function buildPitBuilding(group: T.Group) {
  const b = new Structure();
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, tint: number) =>
    b.box(new T.Vector3(x, y, z), w, h, d, 0, tint);
  const atlas = workshopSheet();
  const facing = new Ribbon(
    new T.MeshStandardMaterial({ map: atlas, roughness: 0.43, metalness: 0.27 }),
    'Stands · volets, outillage et enseignes'
  );
  const displays = new Ribbon(
    new T.MeshBasicMaterial({ map: atlas, toneMapped: false }),
    'Stands · télémétrie'
  );
  const glass = new Ribbon(
    new T.MeshStandardMaterial({
      map: atlas,
      roughness: 0.15,
      metalness: 0.34,
      envMapIntensity: 1.55,
      vertexColors: true,
    }),
    'Direction de course · vitrages'
  );
  // Looking towards +Z, the track-facing lettering reads from +X to -X.
  // The pit lane is on the other side. With Ribbon's top-first winding,
  // reverse vertex order and U together to keep each face outward.
  function panel(
    batch: Ribbon,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    side: number,
    u: number,
    v: number,
    du: number,
    dv: number,
    tint = white
  ) {
    const pt = (i: number, j: number) => new T.Vector3(x + i * w * 0.5 * side, y + j * h, z);
    batch.quad(
      pt(1, 0),
      pt(1, 1),
      pt(-1, 0),
      pt(-1, 1),
      tint,
      (u + du - 1) / 1024,
      (u + 1) / 1024,
      1 - (v + dv - 1) / 1024,
      1 - (v + 1) / 1024
    );
  }
  // The boulevard curves inward at the east end. Keep the rear face and
  // overhangs inside the pit island along their entire length.
  box(-7, 1.93, -120.19, 97, 4.14, 0.36, 0x444d55);
  for (const [y, h, depth, tint] of [
    [4.13, 0.37, 5.25, white],
    [4.51, 0.48, 5, dark],
    [6.06, 2.76, 4.14, 0x223641],
    [7.54, 0.34, 5.3, white],
    [7.76, 0.11, 5.26, red],
  ]) {
    box(-7, y, -117.94, 97, h, depth, tint);
  }
  box(-7, 7.88, -117.94, 96.9, 0.13, 4.84, 0x6a6d72);
  const pitch = 97 / 40;
  for (let i = 0; i <= 40; i++) {
    const x = -55.5 + i * pitch;
    for (const side of [-1, 1]) {
      const z = -117.94 + side * 2.14;
      box(x, 6.08, z, 0.078, 2.76, 0.16, steel);
      box(x, 8.35, z + side * 0.27, 0.045, 1.18, 0.06, steel);
      if (i < 40) {
        panel(
          glass,
          x + pitch * 0.5,
          4.75,
          z,
          pitch - 0.04,
          2.62,
          side,
          (i % 8) * 128,
          508,
          128,
          255,
          i % 3 ? 0xeaf0f1 : 0xcedfe5
        );
        box(x + pitch * 0.5, 6.95, z + side * 0.03, pitch, 0.064, 0.08, 0x72889a);
      }
    }
    if (i % 5 === 1) {
      box(x, 8.32, -118.4, 2.6, 0.79, 1.6, 0xaaaeb1);
      for (let k = 0; k < 4; k++) box(x, 8.11 + 0.12 * k, -117.57, 2.32, 0.058, 0.06, dark);
      for (const dx of [-0.65, 0.65]) box(x + dx, 8.73, -118.4, 1.05, 0.05, 1.08, 0x36404b);
    }
  }
  for (const z of [-120.35, -115.53]) for (const y of [8.36, 8.88]) box(-7, y, z, 97, 0.06, 0.065, steel);
  const edges = [-55.5, -44.5, -37.5, -28, -18.5, -11.5, -4.5, 2.5, 9.5, 17.5, 26, 34, 41.5];
  for (let i = 0; i < edges.length - 1; i++) {
    const x = (edges[i] + edges[i + 1]) / 2,
      w = edges[i + 1] - edges[i];
    box(edges[i], 2, -118.22, 0.25, 4, 4.53, white);
    box(x, 1.63, -119.98, w - 0.42, 3.26, 0.14, 0x161b22);
    panel(facing, x, 0.13, -119.88, w - 0.36, 3.13, 1, 512, 768, 512, 256);
    panel(facing, x, 0.08, -120.39, w - 0.32, 3.14, -1, 0, 768, 512, 256);
    box(edges[i], 1.8, -120.43, 0.2, 3.88, 0.18, steel);
    box(x, 3.64, -116.1, w - 0.3, 0.63, 0.24, 0x242b32);
    box(x, 3.3, -116.3, w - 0.5, 0.07, 0.29, 0xfff9df);
    panel(facing, x, 3.33, -115.94, w - 0.3, 0.66, 1, 0, i * 42, 512, 42);
    panel(facing, x, 3.28, -120.43, w - 0.3, 0.65, -1, 0, i * 42, 512, 42);
    // Ceiling battens and counterbalanced pit boom.
    for (const z of [-116.6, -117.9, -119.1]) box(x, 3.71, z, w - 0.75, 0.065, 0.19, white);
    box(x, 3.56, -116.8, 0.18, 0.16, 4.54, steel);
    b.beam(new T.Vector3(x, 3.68, -114.6), new T.Vector3(x, 4.18, -115.48), 0.08, steel);
    box(x, 3.47, -114.59, 0.23, 0.26, 0.23, dark);
    for (const side of [-1, 1]) {
      const a = x + side * (w * 0.5 - 1.09);
      box(a, 0.85, -118.1, 1.42, 1.62, 1.7, 0x454954);
      for (const h of [0.28, 0.58, 0.88, 1.18, 1.48]) box(a, h, -117.22, 1.34, 0.067, 0.11, steel);
      box(a, 1.71, -118.1, 1.51, 0.08, 1.74, dark);
      box(a, 2.24, -118.4, 1.46, 0.86, 0.27, 0x0b121a);
      panel(displays, a, 1.87, -118.24, 1.32, 0.74, 1, 512, side === 1 ? 252 : 0, 512, 252);
      box(x + side * (w * 0.5 - 0.24), 1.82, -115.91, 0.068, 3.04, 0.09, steel);
    }
    const fire = edges[i] + 0.37;
    box(fire, 0.68, -116.4, 0.32, 0.88, 0.29, red);
    box(fire, 1.19, -116.4, 0.24, 0.13, 0.21, dark);
    box(fire, 0.7, -116.24, 0.19, 0.27, 0.03, white);
  }
  box(41.5, 2, -118.22, 0.26, 4, 4.54, white);
  // Tinted corner gallery and radio masts.
  box(37, 9.42, -117.94, 8, 3.21, 4.63, 0x314654);
  box(37, 11.04, -117.94, 8.66, 0.25, 5.28, white);
  for (const side of [-1, 1]) {
    const z = -117.94 + side * 2.35;
    panel(glass, 37, 8.04, z, 7.95, 2.63, side, 0, 508, 512, 255);
    for (const x of [33.08, 35, 37, 39, 40.92]) box(x, 9.48, z, 0.088, 2.97, 0.16, steel);
    box(37, 10.72, z, 8, 0.19, 0.18, red);
  }
  for (const x of [34, 35.8, 38.2, 40]) box(x, 12.69, -118.5, 0.071, 3.29, 0.071, steel);
  for (const h of [11.69, 12.14, 13.07]) box(38.2, h, -118.5, 1.65, 0.03, 0.044, steel);
  b.flush(group, 'Stands · terrasses et direction de course');
  facing.flush(group);
  displays.flush(group);
  glass.flush(group);
}
