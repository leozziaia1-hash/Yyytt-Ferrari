import * as THREE from 'three';
import { Structure, Ribbon } from './BarcelonaGeometry';
import { canvasMap, seeded } from './BarcelonaMaterials';

/** Logistics apron behind the garages. Leave the gap to the back straight
 * free for the steep embankment underneath the hospitality bridge. */
export function buildBarcelonaInfield(group: THREE.Group) {
  const kit = new Structure(),
    rand = seeded(826);
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const slab = (x: number, y: number, z: number, w: number, h: number, l: number, c: number) =>
    kit.box(v(x, y, z), w, h, l, 0, c);
  const softShadow = new Ribbon(
    new THREE.MeshBasicMaterial({
      map: canvasMap(128, 128, (c) => {
        const g = c.createRadialGradient(64, 64, 4, 64, 64, 63);
        g.addColorStop(0, 'rgba(9,8,7,.82)');
        g.addColorStop(0.61, 'rgba(15,13,11,.59)');
        g.addColorStop(1, 'rgba(20,18,16,0)');
        c.fillStyle = g;
        c.fillRect(0, 0, 128, 128);
      }),
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      forceSinglePass: true,
    }),
    'Sombras de paddock'
  );
  function shadow(x: number, z: number, w: number, d: number) {
    const p = (a: number, b: number) => v(x + a * w, -0.037, z + b * d);
    softShadow.quad(p(-1, -1), p(-1, 1), p(1, -1), p(1, 1), 0xffffff);
  }
  slab(140, -1.05, -39, 404, 2, 94, 0x6a6b6d);
  slab(185, -1.05, 31, 314, 2, 46, 0x71706e);
  slab(-113, -1.05, -73, 102, 2, 56, 0x797977);
  const teams = [
    0xab181c, 0x213447, 0xef7221, 0x1e4d44, 0x1e2026, 0xe1e0df, 0x325986, 0xcacdd0, 0x8c1f2c, 0x214878,
  ];
  for (let i = 0; i < 10; i++) {
    const x = -20 + i * 32,
      c = teams[i];
    // Transporters, tractor units, mirrors, roof vents and race numbers.
    for (let j = 0; j < 5; j++) {
      const px = x + j * 4.55,
        z = -66 + rand() * 0.65;
      shadow(px + 1, z + 2, 4, 14);
      slab(px, 1.94, z, 2.52, 3.35, 13.4, c);
      slab(px, 3.66, z, 2.6, 0.12, 13.5, 0xd4d3cd);
      slab(px, 1.31, z, 2.59, 0.18, 13.5, 0xd5ccbc);
      slab(px, 1.77, z + 8.35, 2.5, 3.1, 2.84, c);
      slab(px, 2.44, z + 9.81, 2.4, 0.86, 0.06, 0x213341);
      slab(px, 1.05, z + 9.81, 2.38, 0.69, 0.08, 0x343539);
      slab(px, 3.96, z + 3.45, 1.2, 0.53, 1.72, 0xb7bbb8);
      for (const q of [-5, 4, 8.5]) slab(px, 0.43, z + q, 2.68, 0.88, 1.33, 0x262525);
    }
    const z = -20;
    shadow(x + 14, z + 4, 23, 21);
    slab(x + 10, 3.8, z, 25, 7.7, 21, 0xd5d4ce);
    for (const h of [2.4, 6.1]) slab(x + 10, h, z, 25.25, 2.36, 21.25, 0x293d49);
    slab(x + 10, 7.78, z, 26, 0.42, 22, c);
    slab(x + 10, 8.04, z, 24, 0.23, 20, 0xe0ded8);
    for (let k = 0; k < 4; k++) {
      slab(x + 2 + k * 5, 8.62, z - 5, 2.1, 1.1, 2.65, 0xafafab);
      slab(x + 2 + k * 5, 9.21, z - 5, 1.7, 0.1, 2.19, 0x52575d);
    }
    if (i % 2 === 0) {
      slab(x + 20, 10.6, z + 9, 0.095, 5.25, 0.095, 0xb8bab9);
      slab(x + 21.46, 12.38, z + 9, 3, 1.56, 0.04, c);
    }
  }
  for (let x = -58; x < 339; x += 7) slab(x, -0.036, -41, 3.25, 0.016, 0.16, 0xffffed);
  // Tent rows with folded canopy edges.
  const tentGeo = new THREE.ConeGeometry(5.15, 2.45, 4);
  const tents = new THREE.InstancedMesh(
    tentGeo,
    new THREE.MeshStandardMaterial({ color: 0xeeeae0, roughness: 0.89 }),
    36
  );
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < 36; i++) {
    const x = 42 + i * 8.15;
    slab(x, 1.5, 42, 7, 3.15, 7, 0xb3b4b1);
    matrix.makeRotationY(Math.PI / 4).setPosition(x, 4.23, 42);
    tents.setMatrixAt(i, matrix);
    shadow(x + 1.6, 43.7, 7, 7);
    for (const z of [18, 27]) {
      const c = rand() < 0.52 ? 0xe1dfd7 : teams[i % 10];
      slab(x, 0.55, z, 2, 1.1, 4.65, c);
      slab(x, 1.14, z, 1.89, 0.59, 3.1, 0x26303c);
      slab(x, 1.48, z, 1.76, 0.13, 2.3, c);
      shadow(x + 0.45, z + 0.3, 2.3, 4);
    }
  }
  tents.name = 'Carpas de asistencia';
  group.add(tents);
  softShadow.flush(group);
  kit.flush(group, 'Paddock · hospitalidad y transportes', false);
}
