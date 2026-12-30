import * as THREE from 'three';
import { addCanopies, type Plant } from './BarcelonaCanopy';
import { LAP_LENGTH, sampleTrack, projectTrack, terrainHeight } from './BarcelonaLayout';
import { seeded } from './BarcelonaMaterials';
import { RIDGES } from './BarcelonaRidges';

const tau = Math.PI * 2;

// The ridgelines are sampled from terrain around Montmeló in three range
// bands. Bring the bands inside the camera volume, preserving their angles
// and allowing some differential parallax as the car crosses the circuit.
function mountainBands(group: THREE.Group) {
  const rand = seeded(1724);
  const pts: number[] = [],
    rgb: number[] = [],
    index: number[] = [];
  const mist = new THREE.Color(0xb7c9d2);
  for (let level = 0; level < RIDGES.length; level++) {
    const ridgeline = RIDGES[level];
    const radius = [1760, 2610, 4060][level];
    const rock = new THREE.Color([0x58613d, 0x69716a, 0x738095][level]);
    const forest = new THREE.Color([0x293d32, 0x364448, 0x47576a][level]);
    const base = pts.length / 3,
      n = ridgeline.length;
    const rise = (i: number) => (ridgeline[(i + n) % n] - 32) * 0.001;
    const rows = [0, 0.09, 0.19, 0.32, 0.5, 0.75, 1, 1.8];
    const c = new THREE.Color();
    for (let i = 0; i <= n; i++) {
      const a = (i * tau) / n;
      const top = Math.max(0, rise(i) * 1.33) * radius + 24;
      const slope = (rise(i + 4) - rise(i - 4)) * 22;
      const illumination = Math.sin(a - 0.69) * slope;
      for (let j = 0; j < rows.length; j++) {
        const d = rows[j];
        const bend = d * Math.sin(13 * a + 0.4 * d) * 0.055;
        const x = Math.cos(a + bend),
          z = Math.sin(a + bend);
        const radial = radius * (1 - d * 0.118);
        const r = rand();
        const y = top * (1 - d) + r * (j ? 0.085 * top : 2.6) - d * 16;
        pts.push(350 + radial * x, y, 60 + radial * z);
        c.copy(forest).lerp(rock, Math.min(1, 0.31 + r * 0.34 + Math.max(0, illumination)));
        c.multiplyScalar(0.77 + r * 0.25 + 0.28 * Math.sin(48 * a + d * 2) + 0.18 * Math.cos(21 * a - d * 7));
        const mistFactor = 0.23 + level * 0.155 + 0.09 * d;
        c.lerp(mist, mistFactor);
        rgb.push(c.r, c.g, c.b);
        if (i > 0 && j > 0) {
          const k = base + i * rows.length + j,
            p = k - rows.length;
          index.push(p - 1, p, k - 1, k - 1, p, k);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  geo.setIndex(index);
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide,
      vertexColors: true,
      fog: false,
      toneMapped: false,
    })
  );
  mesh.name = 'Vallès · Montseny i Serralada Litoral';
  group.add(mesh);
}

const sheds: [number, number, number, number][] = [
  // East of the grandstand, in the Can Cabanyes industrial area.
  [-392, -463, 72, 61],
  [-269, -467, 52, 61],
  [-174, -486, 80, 40],
  [-99, -475, 31, 66],
  [-294, -596, 38, 77],
  [-226, -574, 38, 36],
  [-126, -565, 92, 24],
  [0, -563, 89, 27],
  [-126, -603, 92, 25],
  [0, -603, 89, 27],
  [202, -581, 155, 64],
  [607, -406, 105, 66],
  [702, -401, 42, 62],
  [782, -418, 56, 40],
  [850, -414, 31, 36],
  [896, -410, 24, 36],
  [683, -514, 83, 56],
  [596, -496, 32, 31],
  [965, -501, 27, 42],
  // Sites north of the back straight.
  [226, 798, 74, 89],
  [329, 754, 88, 84],
  [391, 753, 24, 47],
  [331, 882, 93, 76],
  [243, 899, 64, 58],
  [-146, 850, 132, 142],
  [-43, 883, 54, 93],
];
const farms: [number, number][] = [
  [968, -288],
  [178, 1110],
  [-748, 495],
  [1130, 512],
];

function vallesBuildings(group: THREE.Group) {
  const rand = seeded(935);
  type Piece = [number, number, number, number, number, number, number, number];
  const buildings: Piece[] = [];
  function box(x: number, y: number, z: number, w: number, h: number, d: number, tint: number, slope = 0) {
    buildings.push([x, y, z, w, h, d, tint, slope]);
  }
  for (const [x, z, width, depth] of sheds) {
    const y = terrainHeight(x, z) + 8 + rand() * 6;
    const wall = [0xbabab3, 0xe6e1d7, 0xa9a397, 0x9ca3a7][Math.floor(rand() * 4)];
    box(x, y - 10, z, width, 20, depth, wall);
    box(x, y, z, width + 1, 0.75, depth + 1, 0x707884);
    box(x, y + 0.36, z, width, 0.35, depth, 0xbec5c8);
    for (let offset = 4; offset < width - 3; offset += 7.5) {
      const vx = x - width / 2 + offset;
      box(vx, y + 0.6, z, 1.85, 0.56, depth * 0.76, 0x8795a3);
      if (rand() < 0.4) box(vx, y + 1, z - depth * 0.23, 2, 1.34, 2, 0xe7e2db);
      box(vx, y - 3, z, 5.95, 1.55, depth + 0.13, 0x42545d);
      if (rand() < 0.38) box(vx, y - 8.5, z, 4.2, 5.75, depth + 0.25, 0x68696e);
    }
    const sign = [0x34789d, 0xa3402e, 0x4c5d68, 0x516150][Math.floor(rand() * 4)];
    box(x, y - 1.08, z, width + 0.25, 0.79, depth + 0.42, sign);
  }
  for (const [x, z] of farms) {
    const y = terrainHeight(x, z) + 8;
    box(x, y - 7, z, 26, 14, 12, 0xd7bd8a);
    box(x + 16, y - 9, z + 8, 12, 12, 11, 0xd8c6a9);
    for (const sign of [-1, 1]) {
      box(x, y + 0.96, z + 3.16 * sign, 27, 0.56, 6.9, 0x93492e, sign * 0.31);
      box(x + 16, y - 2.23, z + 8 + 2.9 * sign, 13, 0.44, 6.4, 0xb65937, sign * 0.3);
    }
    for (let i = -2; i <= 2; i++) {
      box(x + i * 5, y - 2.15, z, 1.36, 2.1, 12.25, 0x4d483b);
      box(x + i * 5, y - 6, z, i ? 1.32 : 3, i ? 2.45 : 4.7, 12.25, 0x36312c);
    }
    box(x - 8, y + 1.5, z, 1.6, 4.5, 1.44, 0xe7d2ab);
    box(x - 8, y + 3.75, z, 1.85, 0.48, 1.66, 0x824227);
  }
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(),
    new THREE.MeshLambertMaterial(),
    buildings.length
  );
  const obj = new THREE.Object3D(),
    color = new THREE.Color();
  buildings.forEach(([x, y, z, w, h, d, tint, slope], i) => {
    obj.position.set(x, y, z);
    obj.rotation.x = slope;
    obj.scale.set(w, h, d);
    obj.updateMatrix();
    mesh.setMatrixAt(i, obj.matrix);
    mesh.setColorAt(i, color.setHex(tint));
  });
  mesh.name = 'Montmeló · Masies i polígons';
  group.add(mesh);
}

// Tree groups informed by the 2025 ICGC orthophoto. The pit apron and the
// strip immediately behind the barriers are reserved for access and stands.
function vegetation() {
  const rand = seeded(4419);
  const plants: Plant[] = [];
  const occupied = new Set<number>();
  // Sample both walls: the nearest centreline alone does not determine the
  // clearance between two adjoining turns with differently sized runoffs.
  const barriers: { x: number; z: number }[] = [];
  for (let s = 0; s < LAP_LENGTH; s += 2.5) {
    const p = sampleTrack(s);
    for (const d of [p.right, -p.left]) barriers.push({ x: p.x - p.dz * d, z: p.z + p.dx * d });
  }
  function plant(x: number, z: number, h: number, kind: number, close = false) {
    if (x >= -420 && x <= 650 && z >= -230 && z <= 0) return;
    const key = Math.floor(x / 3) * 16384 + Math.floor(z / 3);
    // Clear the full approach ramps of the elevated hospitality building.
    if (Math.abs(x + 61) < 38 && Math.abs(z - 38) < 49) return;
    if (x > -28 && x < 355 && z > -90 && z < 40) return;
    if (occupied.has(key)) return;
    if (x > -590 && x < 1190 && z > -286 && z < 420) {
      const p = projectTrack(x, z);
      const gap = p.distance - (p.lateral < 0 ? p.left : p.right);
      if (gap < (close ? 5 : 46)) return;
      if (close && barriers.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < 6 * 6)) return;
    }
    if (sheds.some(([cx, cz, w, d]) => Math.abs(cx - x) < w / 2 + 4 && Math.abs(cz - z) < d / 2 + 4)) return;
    if (farms.some(([cx, cz]) => Math.abs(cx - x) < 26 && Math.abs(cz - z) < 16)) return;
    occupied.add(key);
    const scale = kind === 6 ? 0.26 : kind === 7 ? 1.45 : kind < 3 ? 0.91 : 0.75;
    const sink = Math.min(0.91, h * 0.14);
    plants.push({
      x,
      z,
      y: terrainHeight(x, z) - sink,
      height: h + sink,
      width: Math.min(close ? 11.6 : 20, h * scale * (0.86 + rand() * 0.28)),
      kind,
      shade: 0.87 + 0.61 * rand(),
    });
  }
  function grove(start: number, end: number, side: number, offset: number, depth: number, count: number) {
    for (let i = 0; i < count; i++) {
      const p = sampleTrack(start + (end - start) * rand());
      const d = (side > 0 ? p.right : p.left) + offset + rand() * depth;
      const x = p.x - p.dz * side * d,
        z = p.z + p.dx * side * d;
      const kind = rand() < 0.25 ? 7 : Math.floor(rand() * 6);
      plant(x, z, kind === 7 ? 1.2 + rand() * 2.9 : 6.3 + rand() * 9, kind, true);
    }
  }
  grove(1170, 1420, -1, 7, 33, 197);
  grove(1630, 1750, -1, 7, 18, 70);
  grove(1855, 2030, -1, 24, 34, 132);
  grove(3030, 3420, 1, 7, 15, 160);
  grove(3690, 3820, 1, 59, 52, 153);

  function wood(x: number, z: number, w: number, d: number, n: number) {
    for (let i = 0; i < n; i++) {
      const r = Math.sqrt(rand()),
        a = tau * rand();
      const xx = x + w * r * Math.cos(a),
        zz = z + d * r * Math.sin(a);
      const type = rand() < 0.19 ? 7 : Math.floor(rand() * 6);
      const h = type === 7 ? 1.2 + rand() * 3.5 : 7 + rand() * 11;
      plant(xx, zz, h, type);
    }
  }
  // Beyond the paddock: clumps separated by dry summer fields, tree-lined
  // access roads and evergreen windbreaks along industrial estates.
  wood(70, 299, 58, 66, 201);
  wood(-326, -387, 141, 48, 284);
  wood(80, -427, 212, 80, 537);
  wood(546, -345, 114, 64, 216);
  wood(816, -289, 99, 53, 204);
  wood(1084, 363, 153, 73, 230);
  wood(402, 449, 91, 61, 174);
  wood(-418, 348, 97, 54, 163);
  for (let i = -439; i < 440; i += 9) plant(i, -298 + rand() * 8, 8 + rand() * 4, i % 3 === 0 ? 6 : 5);
  for (const [x, z] of farms)
    for (let i = -4; i <= 4; i++) plant(x + i * 6, z + 24 + rand() * 2, 10 + rand() * 6, 6);

  for (let i = 0; i < 124; i++) {
    const a = rand() * tau,
      radius = 0.34 + 0.66 * rand();
    const x = 350 + Math.cos(a) * (826 + 755 * radius);
    const z = 65 + Math.sin(a) * (350 + 920 * radius);
    wood(x, z, 72 + rand() * 158, 40 + rand() * 66, 56);
  }
  return plants;
}

// Bake the shade of groups of trees into the terrain's existing vertex colours.
// This avoids alpha-cutout trees in the live vehicle shadow pass. The offset
// follows the sun direction used in motion, (-68, 74, -64).
function dappleGround(group: THREE.Group, plants: Plant[]) {
  const land = group.getObjectByName('Vallès Oriental');
  if (!(land instanceof THREE.Mesh)) return;
  const { position, color } = land.geometry.attributes;
  const width = 1152,
    height = 896,
    cellSize = 3;
  const shade = new Uint8Array(width * height);
  const cx = (x: number) => (x - 350) / cellSize + width / 2;
  const cz = (z: number) => z / cellSize + height / 2;
  function patch(x: number, z: number, radius: number, opacity: number) {
    const u = cx(x),
      v = cz(z),
      r = radius / cellSize;
    for (let i = Math.max(0, Math.ceil(u - r)); i < Math.min(width, u + r); i++) {
      for (let j = Math.max(0, Math.ceil(v - r)); j < Math.min(height, v + r); j++) {
        const d = ((i - u) ** 2 + (j - v) ** 2) / (r * r);
        if (d > 1) continue;
        const k = i + j * width;
        shade[k] = Math.max(shade[k], opacity * (1 - d * d));
      }
    }
  }
  for (const { x, z, width: w, height: h } of plants) {
    patch(x, z, w * 0.38 + 2.6, 79);
    patch(x + 0.65 * h, z + 0.61 * h, w * 0.58 + 1.6, 140);
  }
  for (let i = 0; i < position.count; i++) {
    const u = Math.round(cx(position.getX(i))),
      v = Math.round(cz(position.getZ(i)));
    if (u < 0 || u >= width || v < 0 || v >= height) continue;
    const value = shade[u + v * width] / 255;
    if (value > 0)
      color.setXYZ(
        i,
        color.getX(i) * (1 - value),
        color.getY(i) * (1 - 0.91 * value),
        color.getZ(i) * (1 - 0.79 * value)
      );
  }
  color.needsUpdate = true;
}

export function buildBarcelonaLandscape(group: THREE.Group): void {
  mountainBands(group);
  vallesBuildings(group);
  const plants = vegetation();
  dappleGround(group, plants);
  addCanopies(group, plants);
}
