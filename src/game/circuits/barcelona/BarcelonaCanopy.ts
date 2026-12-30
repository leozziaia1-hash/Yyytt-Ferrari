import * as THREE from 'three';

import { seeded } from './BarcelonaMaterials';

const CELL = 384;
const W = CELL * 4;
const H = CELL * 2;
const TAU = 2 * Math.PI;

// Cutouts for three stone pines, two Aleppo pines, an evergreen oak,
// Mediterranean cypress and a mastic bush. Y in the atlas starts at ground level.
function generateAtlas() {
  const rand = seeded(35983);
  const texture = new Uint8Array(W * H * 4);

  for (let tree = 0; tree < 8; tree++) {
    const pine = tree <= 4;
    const parasol = tree < 3;
    const cypress = tree === 6;
    const bush = tree === 7;
    const u = (tree % 4) * CELL;
    const v = (tree >> 2) * CELL;
    // Interior colours with sunlight baked at the twig level.
    const leaf = cypress ? [46, 68, 43] : pine ? [62, 78, 42] : [75, 85, 44];
    const bark = [92, 75, 58];
    function dab(x: number, y: number, w: number, h: number, rgb: number[], light: number) {
      const r = Math.min(244, rgb[0] * light);
      const g = Math.min(244, rgb[1] * light);
      const b = Math.min(244, rgb[2] * light + (light < 0.8 ? 5 : 0));
      for (let j = Math.max(2, Math.floor(y - h)); j < Math.min(CELL - 2, y + h); j++) {
        const half = w * Math.sqrt(Math.max(0, 1 - ((j + 0.5 - y) / h) ** 2));
        for (let i = Math.max(2, Math.floor(x - half)); i < Math.min(CELL - 2, x + half); i++) {
          const index = ((v + j) * W + u + i) * 4;
          texture[index] = r;
          texture[index + 1] = g;
          texture[index + 2] = b;
          texture[index + 3] = 255;
        }
      }
    }

    function branch(ax: number, ay: number, bx: number, by: number, rw: number) {
      const dx = bx - ax,
        dy = by - ay;
      const length = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
      const bend = (rand() - 0.5) * length * 0.09;
      for (let i = 0; i <= length; i++) {
        const t = i / length;
        const x = ax + dx * t + Math.sin(t * Math.PI) * bend;
        const y = ay + dy * t;
        const r = Math.max(0.67, rw * (1 - 0.5 * t));
        dab(x, y, r, r, bark, 0.46 + rand() * 0.24);
        if (r > 1.4) dab(x - r * 0.52, y, r * 0.33, r * 0.82, bark, 0.86 + rand() * 0.45);
      }
    }

    // Broad stems fork toward a set of uneven, overlapping, domed crowns.
    const fork = parasol ? 114 + rand() * 43 : cypress ? 20 : bush ? 2 : 61;
    const origin = 192 + (rand() - 0.5) * (pine ? 37 : 8);
    branch(192, -6, origin, fork, pine ? 8.6 : 12);
    // A few load-bearing boughs share a trunk. Each forks again before
    // reaching the terminal sprays, leaving irregular sky gaps below.
    const limbs: { x: number; y: number }[] = [];
    if (!bush && !cypress) {
      const elbowX = origin + rand() * 16 - 8,
        elbowY = fork + 22;
      branch(origin, fork, elbowX, elbowY, 5.2);
      for (let k = -2; k <= 2; k++) {
        const far = Math.abs(k) === 2;
        const x = origin + k * (21 + rand() * 12);
        const y = fork + (far ? 21 : 46) + (rand() - 0.5) * 20;
        branch(far ? origin : elbowX, far ? fork : elbowY, x, y, far ? 3.9 : 3.3);
        limbs.push({ x, y });
      }
    }
    const clusters: { x: number; y: number; r: number; depth: number }[] = [];
    const count = parasol ? 19 : cypress ? 46 : 29;
    for (let j = 0; j < count; j++) {
      const f = j / count;
      const side = j % 2 ? -1 : 1;
      const a = 2.4 * j + 0.17 * rand();
      const depth = Math.sin(a);
      const radius = (parasol ? 51 : cypress ? 36 : 45) * (0.63 + rand() * 0.38);
      const sweep = cypress ? 1 - 0.83 * f * f : Math.sqrt(f);
      const width = cypress ? 86 * sweep : pine ? 125 * sweep : 122 * sweep;
      const x = cypress ? 192 + (rand() * 0.53 + 0.24) * width * side : 192 + Math.cos(a) * width;
      const base = cypress ? 33 + f * 294 : parasol ? 307 - 94 * f : 306 - (bush ? 270 : 192) * f;
      const y = base + (rand() - 0.5) * 32;
      const k = Math.min(4, Math.max(0, Math.round((x - origin) / 48 + 2)));
      const limb = limbs[k] ?? { x: origin, y: fork };
      const joint = limb.x + (x - limb.x) * 0.58 + rand() * 12 - 6;
      const jointY = limb.y + (y - limb.y) * (0.25 + rand() * 0.52);
      branch(limb.x, limb.y, joint, jointY, 2.9);
      branch(joint, jointY, x, y, 1.8);
      for (let i = 0; i < 5; i++) {
        const tx = x + (rand() - 0.5) * radius * 1.41;
        const ty = y + (rand() - 0.4) * radius;
        branch(x, y, tx, ty, 1.2);
        clusters.push({ x: tx, y: ty, r: radius * (rand() * 0.29 + 0.37), depth: depth + rand() * 0.5 });
      }
    }

    clusters.sort((a, b) => a.depth - b.depth);
    for (const c of clusters) {
      const ambient = (0.36 + c.y / 505) * (0.89 + rand() * 0.34);
      // Twig clumps have a dark core, open fringe and sunlit needle tips.
      for (let j = 0; j < 42; j++) {
        const a = rand() * TAU;
        const d = Math.sqrt(rand());
        const x = c.x + Math.cos(a) * d * c.r;
        const y = c.y + Math.sin(a) * d * c.r * (parasol ? 0.72 : 1.04);
        const light = ambient * (1.17 + 0.49 * Math.sin(a) * d + rand() * 0.44);
        const r = 2.1 + rand() * 4.2;
        if (d < 0.89) dab(x, y, r * 1.31, r, leaf, light * 0.65);
        for (let i = 0; i < 7; i++) {
          const side = (rand() - 0.5) * r * 3.25;
          const up = (rand() - 0.43) * r * 2.7;
          dab(
            x + side,
            y + up,
            rand() * 1.94 + 0.52,
            rand() * 2.17 + 0.59,
            leaf,
            light * (0.5 + rand() * 0.72 + up * 0.041)
          );
        }
      }
    }
  }
  const map = new THREE.DataTexture(texture, W, H);
  map.name = 'Montmeló · Pi blanc, pi pinyer, alzina, xiprer i llentiscle';
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}

export type Plant = {
  x: number;
  y: number;
  z: number;
  height: number;
  width: number;
  kind: number;
  shade: number;
};

// A single texture and camera-facing cards grouped into spatial cells. The diffuse
// light response is strongest when looking down-sun into the crowns.
export function addCanopies(group: THREE.Group, plants: Plant[]) {
  const mat = new THREE.MeshBasicMaterial({
    map: generateAtlas(),
    alphaTest: 0.32,
    side: THREE.DoubleSide,
    vertexColors: true,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute float spread;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        vec3 transformed = vec3(position);
        vec2 toEye = cameraPosition.xz - position.xz;
        vec2 forward = toEye / max(length(toEye),.001);
        transformed.xz += spread*vec2(forward.y,-forward.x);
        float diffuse = dot(forward,vec2(-.73,-.68));
        vColor.rgb *= (1. + diffuse*.21);
      `
      );
  };

  const cells = new Map<string, Plant[]>();
  for (const p of plants) {
    const key = Math.floor((p.x - 350) / 450) + ',' + Math.floor(p.z / 450);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(p);
  }
  for (const [key, cell] of cells) {
    const xyz: number[] = [],
      uv: number[] = [],
      indices: number[] = [],
      spread: number[] = [],
      rgb: number[] = [];
    for (const { x, y, z, kind, width, height, shade } of cell) {
      const offset = xyz.length / 3;
      for (const row of [0, 1]) {
        for (const side of [0, 1]) {
          xyz.push(x, y + height * row, z);
          spread.push(width * (side - 0.5));
          uv.push(
            ((kind % 4) + 0.003 + (shade > 1.17 ? side : 1 - side) * 0.994) / 4,
            ((kind >> 2) + 0.003 + row * 0.994) / 2
          );
          const light = shade * (row ? 1 : 0.73);
          rgb.push(light, light * (0.99 + 0.019 * (kind % 3)), light * (0.91 + 0.067 * (kind % 4)));
        }
      }
      indices.push(offset, offset + 1, offset + 2, offset + 1, offset + 3, offset + 2);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setAttribute('spread', new THREE.Float32BufferAttribute(spread, 1));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    geometry.boundingSphere!.radius += 19;
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = 'Vallès · Bosc ' + key;
    group.add(mesh);
  }
}
