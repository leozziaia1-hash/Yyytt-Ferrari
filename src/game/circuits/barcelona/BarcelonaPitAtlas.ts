import * as THREE from 'three';
import { sampleTrack, LAP_LENGTH } from './BarcelonaLayout';

export type Rect = [number, number, number, number];
export const header = (i: number): Rect => [(i % 2) * 1024, Math.floor(i / 2) * 96, 1024, 96];
export const tiles = {
  floor: [0, 304, 896, 1088],
  windows: [896, 304, 1152, 384],
  scope: [896, 688, 576, 320],
  times: [1472, 688, 576, 320],
  drawers: [896, 1008, 512, 384],
  reel: [1408, 1008, 320, 320],
  vent: [1728, 1008, 320, 320],
  wall: [0, 1392, 640, 480],
  track: [640, 1392, 384, 240],
  tyres: [640, 1632, 384, 240],
  ceiling: [1024, 1392, 1024, 480],
  control: [0, 1872, 1024, 176],
  led: [1024, 1872, 512, 64],
  hazard: [1024, 1936, 512, 112],
  drain: [1536, 1872, 512, 64],
  fire: [1536, 1936, 128, 112],
  steel: [1664, 1936, 384, 112],
} satisfies Record<string, Rect>;

export const teams = [
  ['SCUDERIA  FERRARI', '16', '#e60918', 'LECLERC'],
  ['SCUDERIA  FERRARI', '44', '#da0018', 'HAMILTON'],
  ['APEX  RACING', '21', '#1575c1', 'RACING TEAM'],
  ['VORTEX  GP', '35', '#ff7214', 'MOTORSPORT'],
  ['VECTOR  MOTORSPORT', '07', '#008073', 'FORMULA TEAM'],
  ['CORSA  RACING', '12', '#79279e', 'GRAND PRIX'],
] as const;

/** All garage surfaces share one mipmapped sheet. Reconstruct the light pools,
 * contact shadows and blurred reflections here instead of adding local lights
 * and a planar reflection pass for each workshop. */
export function pitAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2048;
  const c = canvas.getContext('2d')!;
  let seed = 412;
  const rng = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function rect(x: number, y: number, w: number, h: number, fill: string | CanvasGradient) {
    c.fillStyle = fill;
    c.fillRect(x, y, w, h);
  }
  function gradient(h: number, colors: string[], horizontal = false) {
    const g = c.createLinearGradient(0, 0, horizontal ? h : 0, horizontal ? 0 : h);
    colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
    return g;
  }
  function wash(x: number, y: number, w: number, h: number, col: string) {
    c.save();
    c.translate(x, y);
    c.scale(w, h);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, col);
    g.addColorStop(1, col.slice(0, 7) + '00');
    rect(-1, -1, 2, 2, g);
    c.restore();
  }
  function label(
    value: string,
    x: number,
    y: number,
    size: number,
    width: number,
    color = '#ffffff',
    font = '900',
    family = 'Arial, sans-serif'
  ) {
    c.font = font + ' ' + size + 'px ' + family;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.fillText(value, x, y, width);
  }
  function paint(r: Rect, draw: (w: number, h: number) => void) {
    const [x, y, w, h] = r;
    c.save();
    c.translate(x, y);
    c.beginPath();
    c.rect(0, 0, w, h);
    c.clip();
    draw(w, h);
    c.restore();
  }
  function arc(x: number, y: number, r: number, width: number, color: string, a = 0, b = 2 * Math.PI) {
    c.beginPath();
    c.arc(x, y, r, a, b);
    c.lineWidth = width;
    c.strokeStyle = color;
    c.stroke();
  }
  const white = '#eef8ff',
    red = '#ff152b',
    ink = '#101419',
    aluminium = gradient(112, ['#444c51', '#b7c1c5', '#e7eaeb', '#939ba0', '#535863', '#303237']);
  teams.forEach(([name, num, col, driver], i) =>
    paint(header(i), (w, h) => {
      rect(0, 0, w, h, gradient(w, ['#080b0f', '#222529', '#0f1216', '#181a20', '#06090c'], true));
      c.save();
      c.transform(1, 0, -0.36, 1, 16, 0);
      rect(-60, 0, 287, h, col);
      rect(235, 0, 7, h, col);
      rect(247, 0, 3, h, col);
      rect(846, 0, 235, h, col);
      for (let j = 0; j < 12; j++)
        rect(
          825 - j * 10,
          0,
          5,
          h,
          col +
            Math.round(220 - j * 16)
              .toString(16)
              .padStart(2, '0')
        );
      c.restore();
      rect(0, 0, w, h, gradient(h, ['#ffffff3c', '#ffffff00', '#05070e19', '#0306125a']));
      label(num, 113, 51, 93, 145, '#ffffff', 'italic 900');
      label(name, 514, 51, 50, 451, white, 'italic 900');
      label(driver, 928, 50, 24, 138);
      if (i < 2) ['#029355', '#ffffff', '#fa3342'].forEach((col, j) => rect(340 + j * 114, 80, 114, 4, col));
      rect(2, 2, w - 4, 2, '#ffffff7d');
      rect(0, h - 4, w, 4, '#0b0c0f');
    })
  );
  paint(tiles.floor, (w, h) => {
    rect(0, 0, w, h, gradient(h, ['#1f252b', '#777d83', '#656d74', '#8d9496', '#9fa2a1']));
    for (const side of [-1, 1]) {
      const x = w / 2 + side * 335;
      wash(x, 547, 145, 920, '#a90c203d');
      for (let j = 0; j < 5; j++) {
        wash(x, 133 + j * 194, 116, 124, '#ffb4a250');
        wash(w / 2 + side * 130, 135 + j * 186, 115, 145, '#effaff89');
      }
      for (const z of [194, 668, 929]) wash(w / 2 + side * 370, z, 115, 168, '#030913da');
      rect(w / 2 + side * 175 - 4, 170, 8, h - 179, '#fffdf3');
      rect(w / 2 + side * 166 - 1, 170, 2, h - 179, '#ffe78e');
      for (let j = 0; j < 9; j++) rect(w / 2 + side * 165 - 10, 248 + j * 85, 20, 2, '#ffffed');
      for (const z of [303, 566]) {
        rect(w / 2 + side * 74 - 19, z, 38, 5, '#fffef7');
        rect(w / 2 + side * 74 - 2, z - 9, 4, 22, '#fffef7');
      }
      for (let j = 0; j < 34; j++) {
        c.save();
        c.translate(w / 2 + side * (52 + 44 * rng()), 635);
        c.rotate((rng() - 0.5) * 0.11);
        rect(-4, rng() * 660 - 364, rng() * 12, 220 + rng() * 390, '#24243207');
        c.restore();
      }
    }
    for (let k = 0; k < 6100; k++)
      rect(rng() * w, rng() * h, 1 + rng() * 5, 1, rng() < 0.5 ? '#20202a1c' : '#ffffff21');
    for (let j = 0; j < 12; j++) {
      rect((j * w) / 10, 0, 1.3, h, '#22232c56');
      rect(0, (j * h) / 12, w, 1.3, '#22232c56');
    }
    rect(0, 0, w, h, gradient(w, ['#080911db', '#15192711', '#ffffff05', '#1018290a', '#0d0f18de'], true));
    for (const s of [-1, 1])
      for (let i = 0; i < 5; i++) {
        c.save();
        c.translate(w / 2 + s * 128, 180 + i * 175);
        c.rotate(s * 0.02);
        for (const t of [-1, 1]) wash(t * 7, 0, 11, 88, '#f8ffff6a');
        c.restore();
      }
    rect(0, h - 24, w, 5, '#e1e4dc');
  });
  // A dim operations room and the opposite grandstand in the same glazing.
  // Specular sky reflections are added by the glass material at render time.
  paint(tiles.windows, (w, h) => {
    rect(0, 0, w, h, gradient(h, ['#08151e', '#1c3240', '#4a6475', '#344952', '#102331', '#243138']));
    for (let k = 0; k < 22; k++) {
      const x = k * 60 - 63;
      rect(x, 77, 43, 6, '#bed6db6e');
      rect(x + 3, 105, 38, 4, '#e0e6e75e');
      rect(x, 172, 46, 87, '#11242b99');
      rect(x + 7, 176, 35, 28, k % 5 === 1 ? '#7396ae73' : '#4655626b');
      rect(x, 283, 88, 21, '#10181b9b');
    }
    for (let j = 0; j < 900; j++)
      rect(
        rng() * w,
        206 + rng() * 58,
        rng() * 5 + 1,
        2 + rng() * 6,
        rng() < 0.6 ? '#151d2861' : '#a0afba3f'
      );
    for (let j = 0; j < 12; j++) {
      const x = j * 96;
      rect(x, 0, 94, h, j % 4 === 0 ? '#99abc025' : '#0819261d');
      if (j % 5 === 3) for (let k = 0; k < 24; k++) rect(x, 16 + k * 6, 92, 3, '#dae5e634');
      rect(x, 0, 3, h, '#071118');
      rect(x + 3, 0, 1, h, '#b1b8be');
    }
    for (const y of [16, 104, 273, 356]) {
      rect(0, y, w, 4, '#17262c');
      rect(0, y, w, 1, '#98a8af');
    }
    for (let j = 0; j < 8; j++) wash(rng() * w, 110, 110, 95, '#d7efff19');
  });
  for (const [i, tile] of [tiles.scope, tiles.times].entries())
    paint(tile, (w, h) => {
      rect(0, 0, w, h, '#070d17');
      rect(4, 4, w - 8, 43, '#222f3e');
      rect(4, 4, 94, 43, red);
      label(i ? 'TIMING' : 'DATA', 51, 28, 21, 80);
      label(i ? 'SECTOR ANALYSIS' : 'LIVE TELEMETRY', 236, 28, 22, 242);
      label('PIT   •   1:15.804', 466, 28, 19, 183, '#67ffb1');
      const colors = ['#50e5ff', '#b3ff4a', '#ff534d', '#ffbf44', '#e695ff', '#e1e6e9'];
      for (let j = 0; j < 12; j++) {
        const y = 55 + j * 22;
        rect(8, y, w - 16, 1, '#364552');
        if (i) {
          const best = j % 3;
          rect(12, y + 4, 6, 14, colors[j % 6]);
          for (let n = 0; n < 6; n++)
            label(
              n === 0
                ? String(j + 1)
                : n === 1
                  ? 'LAP ' + (24 + j)
                  : n === 5
                    ? '1:1' + (5 + (j % 3)) + '.' + Math.floor(100 + 899 * rng())
                    : (n === 2 ? 22 : n === 3 ? 29 : 23) + '.' + Math.floor(100 + 899 * rng()),
              44 + n * 94,
              y + 12,
              16,
              84,
              n === best + 2 ? '#66ff94' : n === 5 ? '#f397ff' : white,
              'bold',
              'monospace'
            );
        } else rect(9 + j * 50, 50, 1, 262, '#2f424e');
      }
      if (!i)
        for (let j = 0; j < 5; j++) {
          c.beginPath();
          c.strokeStyle = colors[j];
          c.lineWidth = 2;
          for (let k = 0; k < 538; k++) {
            const brake = Math.sin(k * 0.023) + Math.cos(k * 0.083);
            const y =
              84 + j * 49 + 16 * (j === 1 ? Math.sign(brake) : Math.sin(brake * 1.6 + j * 0.4)) + 6 * rng();
            c.lineTo(k + 22, y);
          }
          c.stroke();
        }
    });
  paint(tiles.drawers, (w, h) => {
    rect(0, 0, w, h, ink);
    for (let j = 0; j < 6; j++) {
      const y = j * 63;
      rect(7, y + 3, w - 14, 59, gradient(w, ['#222426', '#3e4148', '#292c32', '#171920'], true));
      rect(13, y + 11, 484, 4, '#06080b');
      rect(13, y + 7, 484, 4, '#adb5b9');
      rect(22, y + 21, 60, 18, '#c7cace');
      label(['FRONT', 'REAR', 'AERO', 'BRAKES', 'BRAKES', 'TOOLS'][j], 52, y + 30, 11, 56, ink);
      rect(465, y + 25, 8, 7, j % 2 ? red : '#7aeea2');
    }
  });
  paint(tiles.reel, (w, h) => {
    for (const [r, d, col] of [
      [152, 14, '#38383a'],
      [137, 4, '#ffd12d'],
      [130, 2, '#ccb953'],
      [112, 6, '#5d6164'],
      [103, 2, '#64676a'],
      [92, 16, '#121315'],
      [66, 46, '#232529'],
      [42, 6, '#8e928e'],
      [28, 20, '#202224'],
      [14, 7, '#aaaaa0'],
    ] as const)
      arc(160, 160, r, d, col);
    for (let i = 0; i < 16; i++) {
      c.save();
      c.translate(160, 160);
      c.rotate((i * Math.PI) / 8);
      rect(-6, -94, 11, 57, '#55585b');
      rect(-4, -94, 3, 56, '#828489');
      c.restore();
    }
    arc(160, 160, 119, 6, '#ffbe27', 0.1, 1.49);
    arc(160, 160, 119, 6, '#ffbe27', 3.3, 4.68);
    for (const dir of [-1, 1]) {
      c.save();
      c.translate(160, 160);
      if (dir === 1) c.rotate(Math.PI);
      rect(-40, -140, 80, 24, '#17171b');
      label('P ZERO', 0, -128, 18, 77, '#f8c335', 'italic 900');
      c.restore();
    }
  });
  paint(tiles.vent, (w, h) => {
    rect(0, 0, w, h, '#363e42');
    for (let i = 0; i < 5; i++) {
      c.save();
      c.translate(160, 160);
      c.rotate(i * Math.PI * 0.4);
      c.beginPath();
      c.ellipse(32, -66, 40, 67, 0.29, 0, Math.PI * 2);
      c.fillStyle = '#192025';
      c.fill();
      c.restore();
    }
    for (let k = 24; k < 153; k += 10) arc(160, 160, k, 2, '#98a1a0');
    arc(160, 160, 146, 11, '#89908d');
    arc(160, 160, 13, 26, '#a9b0b3');
    for (const x of [10, 310]) for (const y of [10, 310]) arc(x, y, 5, 4, '#b5baba');
  });
  paint(tiles.track, (w, h) => {
    rect(0, 0, w, h, '#101722');
    for (let j = 0; j < w; j += 15) {
      rect(0, j, w, 1, '#24303b');
      rect(j, 0, 1, h, '#24303b');
    }
    rect(0, 0, w, 37, '#273142');
    rect(0, 0, 13, 37, red);
    label('BARCELONA    •    GPS', 126, 20, 19, 225);
    label('4.657 KM', 322, 20, 17, 93, '#74fda2');
    c.lineWidth = 5;
    c.lineJoin = 'round';
    const coords = (s: number) => {
      const p = sampleTrack(s);
      return [23 + (p.x + 365) * 0.231, 48 + (p.z + 651) * 0.161] as const;
    };
    for (let j = 0; j < 3; j++) {
      c.beginPath();
      c.strokeStyle = ['#ffffff', '#67c6ff', '#ffd42a'][j];
      for (let i = 0; i <= 200; i++) c.lineTo(...coords(((j + i / 200) * LAP_LENGTH) / 3));
      c.stroke();
    }
    for (const s of [192, 820, 1472, 3198, 3842]) {
      arc(...coords(s), 5, 5, '#03060a');
      arc(...coords(s), 3, 5, s === 192 ? red : '#00f3a5');
    }
  });
  paint(tiles.tyres, (w, h) => {
    rect(0, 0, w, h, '#0c1421');
    rect(0, 0, w, 36, '#272e37');
    rect(0, 0, 12, 36, red);
    label('TYRE   TEMPERATURE', 130, 19, 19, 209);
    label('SET   02', 321, 19, 16, 104, '#55eda9');
    rect(181, 58, 22, 148, '#909ca8');
    rect(147, 98, 90, 77, '#909ca8');
    rect(135, 191, 114, 10, white);
    rect(128, 49, 128, 9, white);
    for (const d of [-1, 1])
      for (const f of [-1, 1]) {
        const x = 192 + d * 60,
          y = 135 + f * 42;
        rect(x - 18, y - 32, 36, 64, '#252936');
        for (let j = 0; j < 4; j++)
          rect(x - 15 + j * 8, y - 28, 6, 56, ['#ff6028', '#ffe635', '#96f859', '#49fca6'][j]);
        label(96 + f + d + '°', x + d * 64, y, 24, 57);
      }
  });
  paint(tiles.wall, (w, h) => {
    c.scale(w / 1024, 1);
    w = 1024;
    rect(
      0,
      0,
      w,
      h,
      gradient(h, ['#15161b', '#6d7277', '#c5ccd0', '#747e8c', '#383d43', '#999da1', '#292e34'])
    );
    for (let k = 0; k < 6; k++) {
      const x = (k * w) / 6;
      wash(x + 84, 120, 125, 236, '#fff7ec6a');
      rect(x, 0, 4, h, '#0c0d0e');
      rect(x + 4, 0, 2, h, '#e1e5e9');
      for (let j = 0; j < 10; j++) rect(x + 18, 59 + j * 4, 136, 2, '#20232c');
      for (const a of [13, 152]) for (const b of [26, 447, 183]) arc(x + a, b, 2, 3, '#373a3f');
    }
    rect(0, 139, w, 62, '#191a1e');
    rect(0, 160, w, 4, '#727a82');
    rect(0, 410, w, 66, '#232630');
  });
  paint(tiles.ceiling, (w, h) => {
    rect(0, 0, w, h, '#222731');
    for (let i = 0; i < 16; i++) rect(i * 64, 0, 62, h, gradient(h, ['#0d1013', '#44484e', '#1a2023']));
    for (const x of [80, 314, 704, 940]) {
      wash(x, 238, 167, 820, '#ffffff73');
      for (const d of [-11, 11]) rect(x + d - 5, 0, 10, h, white);
    }
    for (const x of [188, 456, 524, 812]) for (let j = 0; j < 38; j++) rect(x, j * 13, 36, 7, '#14171a');
  });
  paint(tiles.control, (w, h) => {
    rect(0, 0, w, h, gradient(h, ['#3d4347', '#131617', '#080b0e']));
    rect(0, 0, 16, h, red);
    label('RACE   CONTROL', 510, 94, 99, 921, white, 'italic 900');
  });
  paint(tiles.led, (w, h) => rect(0, 0, w, h, gradient(h, ['#99adc2', white, '#ffffff', white, '#99acb4'])));
  paint(tiles.hazard, (w, h) => {
    rect(0, 0, w, h, '#17181b');
    c.transform(1, 0, -0.5, 1, 0, 0);
    for (let j = 0; j < 9; j++) rect(j * 68, 0, 34, h, '#ffbd12');
  });
  paint(tiles.drain, (w, h) => {
    rect(0, 0, w, h, aluminium);
    for (let j = 0; j < 38; j++) rect(6 + 13.5 * j, 7, 9, h - 14, '#121318');
  });
  paint(tiles.fire, (w, h) => {
    rect(0, 0, w, h, '#ffffff');
    rect(7, 7, w - 14, h - 14, red);
    rect(52, 36, 27, 51, white);
    rect(53, 26, 32, 5, white);
    arc(51, 48, 20, 5, white, Math.PI, 4.8);
    rect(28, 48, 7, 21, white);
  });
  paint(tiles.steel, (w, h) => {
    rect(0, 0, w, h, aluminium);
    for (let j = 0; j < 600; j++) rect(rng() * w, rng() * h, 25, 1, '#ffffff0d');
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}
