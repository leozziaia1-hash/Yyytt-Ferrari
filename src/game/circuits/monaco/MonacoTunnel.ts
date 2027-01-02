import * as T from 'three';
import { Ribbon, Structure } from '../barcelona/BarcelonaGeometry';
import { galleryOpen, bayLength } from './MonacoLightField';
import { tunnelFinish } from './MonacoSurfaces';
import { canvasMap, seeded } from '../barcelona/BarcelonaMaterials';
import { sampleTrack, TUNNEL_START, TUNNEL_END, TUNNEL_BAYS } from './MonacoLayout';

// A repeating service bay, with glazed ceramic facing, expansion joints,
// soffit grilles and a baked pool of light below each batten. No point lights.
function lining(ceiling: boolean) {
  if (typeof document === 'undefined') return null;
  const rand = seeded(ceiling ? 138 : 735);
  return canvasMap(512, 512, (c) => {
    c.fillStyle = ceiling ? '#423f39' : '#655e50';
    c.fillRect(0, 0, 512, 512);
    const nx = ceiling ? 5 : 17,
      ny = ceiling ? 18 : 28;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const brightness = Math.floor((ceiling ? 27 : 64) + rand() * 9);
        const x = (i * 512) / nx,
          y = (j * 512) / ny;
        c.fillStyle = 'hsl(' + (ceiling ? 28 : 43) + ',12%,' + brightness + '%)';
        c.fillRect(x, y, 512 / nx - 0.85, 512 / ny - 0.85);
        c.fillStyle = '#fff2';
        c.fillRect(x, y, 512 / nx - 1, 1);
      }
    const shade = c.createLinearGradient(0, 0, 0, 512);
    for (const [x, opacity] of [
      [0, 0.7],
      [0.06, 0.28],
      [0.28, 0],
      [0.55, 0.14],
      [0.87, 0.55],
      [1, 0.9],
    ]) {
      shade.addColorStop(x, 'rgba(9,12,16,' + opacity + ')');
    }
    c.fillStyle = shade;
    c.fillRect(0, 0, 512, 512);
    for (const y of ceiling ? [138, 374] : [98]) {
      const l = c.createRadialGradient(256, y, 12, 256, y, 250);
      l.addColorStop(0, '#fff3ce9c');
      l.addColorStop(1, '#ffecbe00');
      c.fillStyle = l;
      c.fillRect(0, 0, 512, 512);
    }
    for (let i = 0; i < 3400; i++) {
      c.fillStyle = rand() > 0.5 ? '#150d0318' : '#fff1';
      c.fillRect(rand() * 512, rand() * 512, 1, 1 + rand() * 2);
    }
    if (!ceiling) {
      c.fillStyle = '#64543c';
      c.fillRect(0, 362, 512, 8);
      c.fillStyle = '#d7bd75';
      c.fillRect(0, 370, 512, 3);
      c.fillStyle = '#403d37';
      c.fillRect(0, 382, 512, 13);
      c.fillStyle = '#fff3';
      c.fillRect(0, 382, 512, 1);
      for (let j = 0; j < 4; j++) {
        c.fillStyle = '#22231f';
        c.fillRect(17 + j * 128, 46, 96, 34);
        c.fillStyle = '#878078';
        for (let i = 0; i < 6; i++) c.fillRect(18 + j * 128, 47 + i * 6, 94, 1.8);
      }
    }
    c.fillStyle = '#211c178a';
    c.fillRect(0, 0, 4, 512);
  });
}

function portalMap() {
  if (typeof document === 'undefined') return null;
  return canvasMap(1024, 128, (c) => {
    c.fillStyle = '#15372e';
    c.fillRect(0, 0, 1024, 128);
    c.fillStyle = '#e7e8d8';
    c.fillRect(0, 0, 1024, 3);
    c.fillRect(0, 125, 1024, 3);
    c.fillStyle = '#fffbec';
    c.textAlign = 'center';
    c.font = 'bold 61px sans-serif';
    c.fillText('TUNNEL DE MONACO', 512, 86);
    for (const x of [68, 956]) {
      c.beginPath();
      c.fillStyle = '#d6322b';
      c.arc(x, 64, 43, 0, 2 * Math.PI);
      c.fill();
      c.beginPath();
      c.fillStyle = '#fff';
      c.arc(x, 64, 34, 0, 2 * Math.PI);
      c.fill();
      c.fillStyle = '#15171a';
      c.font = 'bold 25px sans-serif';
      c.fillText('4,5', x, 73);
    }
  });
}

function section(s: number, d: number, h: number) {
  const a = sampleTrack(s);
  return new T.Vector3(a.x - d * a.dz, a.y + h, a.z + d * a.dx);
}

export function buildTunnel(group: T.Group) {
  const count = TUNNEL_BAYS;
  const pitch = bayLength;
  const material = (map: T.Texture | null) =>
    new T.MeshBasicMaterial({ map, vertexColors: true, side: T.DoubleSide });
  const wall = new Ribbon(tunnelFinish(lining(false), false), 'Fairmont · mosaico y rejillas'),
    roof = new Ribbon(tunnelFinish(lining(true), true), 'Fairmont · bóveda'),
    slabs = new Ribbon(material(null), 'Fairmont · galería'),
    lamps = new Ribbon(material(null), 'Fairmont · luminarias');
  const services = new Structure();
  const edge = 6.78;
  const h = 6.28;
  for (let i = 0; i < count; i++) {
    const a = TUNNEL_START + pitch * i,
      b = a + pitch;
    const window = galleryOpen(i);
    const tint = window ? 0xfffbef : 0xead8b8;
    const strip = (
      mesh: Ribbon,
      d1: number,
      h1: number,
      d2: number,
      h2: number,
      base: number,
      end = base
    ) => {
      mesh.quad(
        section(a, d1, h1),
        section(a, d2, h2),
        section(b, d1, h1),
        section(b, d2, h2),
        base,
        0,
        1,
        0,
        1,
        end
      );
    };
    strip(wall, edge, -0.12, edge, 5.48, tint);
    strip(slabs, edge, 5.48, edge - 0.66, h, 0x645540, 0x2b2c2b);
    strip(slabs, -edge, 5.48, -edge + 0.66, h, 0x655a4a, 0x2b2c2b);
    strip(roof, -edge + 0.66, h, edge - 0.66, h, tint);
    strip(slabs, -edge - 0.5, h + 0.78, edge + 0.5, h + 0.78, 0xb7af9c);
    strip(slabs, -edge, 5.48, -edge, h + 0.79, 0x867c6d, 0xc0b29e);
    strip(slabs, edge, 5.48, edge, h + 0.79, 0x827969, 0xb1a692);
    if (window) {
      strip(slabs, -edge, -0.18, -edge, 1.22, 0x555656, 0xd3c5a5);
      strip(slabs, -edge, 1.22, -edge - 1.6, 1.22, 0xcbbc9f);
      strip(slabs, -edge, 4.92, -edge, 5.5, 0xa69b85, 0x726857);
      strip(slabs, -edge, 4.92, -edge - 1.6, 4.92, 0x524c42);
      const post = sampleTrack(a);
      services.box(section(a, -edge - 0.52, 3.09), 0.82, 3.86, 1.7, -Math.atan2(post.dz, post.dx), 0xb9b5a4);
      services.beam(section(a, -edge, 1.75), section(b, -edge, 1.75), 0.058, 0x94948b);
    } else {
      strip(wall, -edge, -0.1, -edge, 5.5, tint);
    }

    // Conduits have a dark underside and brushed lip. The luminaire
    // recess and lit face have separate spans so the gaps survive at speed.
    for (const side of [-1, 1]) {
      const x = side * 3.13;
      strip(slabs, x - 0.33, h - 0.15, x + 0.33, h - 0.15, 0x262724);
      strip(slabs, x - 0.33, h + 0.01, x - 0.33, h - 0.15, 0x554937);
      strip(slabs, x + 0.33, h + 0.01, x + 0.33, h - 0.15, 0x554937);
      for (const row of [-1, 1]) {
        const d = x + row * 0.118;
        lamps.quad(
          section(a + 0.38, d - 0.081, h - 0.18),
          section(a + 0.38, d + 0.081, h - 0.18),
          section(b - 0.38, d - 0.081, h - 0.18),
          section(b - 0.38, d + 0.081, h - 0.18),
          0xffedb5
        );
      }
      strip(slabs, side * 5.45, 5.91, side * 5.62, 5.91, 0x474137);
      strip(slabs, side * 5.62, 5.91, side * 5.62, 6.18, 0x1e1e1c, 0x887256);
      if (i % 2 === 0)
        services.beam(section(a, side * 5.51, 5.87), section(a, side * 5.51, 6.28), 0.054, 0x303232);
      const x0 = side * (edge - 0.08);
      lamps.quad(
        section(a + 0.3, x0, 1.16),
        section(a + 0.3, x0, 1.26),
        section(a + 0.5, x0, 1.16),
        section(a + 0.5, x0, 1.26),
        side === 1 ? 0xff7833 : 0xfff9d1
      );
    }
    if (i % 7 === 4) {
      const plaque = (offset: number, w: number, y: number, height: number, color: number, depth: number) => {
        const d = edge - depth;
        lamps.quad(
          section(a + offset, d, y),
          section(a + offset, d, y + height),
          section(a + offset + w, d, y),
          section(a + offset + w, d, y + height),
          color
        );
      };
      plaque(0.3, 1.38, 0.03, 2.95, 0x373a35, 0.03);
      plaque(0.35, 1.28, 0.04, 2.87, 0x526555, 0.042);
      plaque(0.48, 1.03, 1.27, 0.1, 0xbdb6a4, 0.05);
      plaque(0.39, 1.21, 3.07, 0.58, 0x13ba7a, 0.04);
      plaque(0.6, 0.81, 3.32, 0.08, 0xfffded, 0.054);
      plaque(0.67, 0.08, 3.21, 0.29, 0xfffded, 0.055);
      plaque(1.95, 0.49, 0.95, 0.94, 0x94231b, 0.085);
      plaque(2.03, 0.33, 1.14, 0.6, 0xc74122, 0.099);
      plaque(2.04, 0.3, 1.58, 0.11, 0xf6e9e2, 0.106);
    }
  }
  lamps.mat.toneMapped = false;
  for (const [s, sign] of [
    [TUNNEL_START, 1],
    [TUNNEL_END, -1],
  ]) {
    const p = sampleTrack(s),
      yaw = -Math.atan2(p.dz, p.dx);
    services.box(section(s, 0, 7.29), 2.2, 2.65, 19, yaw, 0xcebfa5);
    for (const side of [-1, 1]) {
      services.box(section(s, side * 8.01, 2.95), 2.3, 6.16, 2.97, yaw, 0xa09787);
      for (let n = 0; n < 6; n++) {
        services.box(
          section(s - 1.16 * sign, side * 8, 1.22 + n * 0.7),
          0.12,
          0.34,
          2.67,
          yaw,
          n % 2 ? 0xf8f2ea : 0xb73228
        );
      }
    }
    services.box(section(s + sign, 0, 8.71), 3.7, 0.22, 19.5, yaw, 0xf7ebd8);
    services.box(section(s, 0, 5.99), 2.38, 0.21, 14.4, yaw, 0x514b44);
  }
  const front = new Ribbon(
    new T.MeshBasicMaterial({ map: portalMap(), side: T.DoubleSide }),
    'Tunnel de Monaco'
  );
  const s = TUNNEL_START - 1.15;
  front.quad(
    section(s, -6.63, 6.28),
    section(s, -6.63, 8.19),
    section(s, 6.63, 6.28),
    section(s, 6.63, 8.19),
    0xffffff
  );
  front.flush(group);
  slabs.flush(group, true);
  roof.flush(group, true);
  wall.flush(group, true);
  lamps.flush(group);
  services.flush(group, 'Fairmont · pórticos y pilares');
}
