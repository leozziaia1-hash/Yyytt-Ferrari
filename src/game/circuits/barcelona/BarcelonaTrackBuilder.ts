import * as THREE from 'three';
import type { ITrackWorld } from '../ICircuit';
import { BarcelonaBoards } from './BarcelonaBoards';
import type { StaticObstacle } from '../../world/TrackBuilder';
import {
  STEP,
  LAP_LENGTH,
  PIT_WALL,
  PIT_ZONE,
  sampleTrack,
  interpolate,
  racingOffset,
  terrainHeight,
  gravelAt,
  runOffWidth,
} from './BarcelonaLayout';
import { buildBarcelonaInfield } from './BarcelonaInfield';
import { buildPitDisplay } from './BarcelonaPitDisplay';
import { buildBarcelonaPaddock } from './BarcelonaPaddock';
import { buildBarcelonaLandscape } from './BarcelonaLandscape';
import { buildBarcelonaTrackside } from './BarcelonaTrackside';
import { asphalt, grainMap, fenceMap, railMap } from './BarcelonaMaterials';
import { Ribbon, Structure, at } from './BarcelonaGeometry';

const RED = 0xda2130,
  WHITE = 0xf6f5ee,
  TURQUOISE = 0x169b78;
const kerbs = [
  [-1, 645, 802],
  [1, 808, 885],
  [-1, 924, 1024],
  [1, 1073, 1230],
  [-1, 1256, 1495],
  [-1, 1570, 1678],
  [1, 1702, 1775],
  [-1, 1825, 1940],
  [1, 2000, 2100],
  [-1, 2114, 2170],
  [1, 2194, 2325],
  [-1, 2340, 2450],
  [1, 2430, 2500],
  [-1, 2524, 2581],
  [1, 2604, 2676],
  [-1, 2670, 2875],
  [1, 2881, 2954],
  [-1, 2975, 3090],
  [1, 3330, 3452],
  [-1, 3462, 3537],
  [1, 3545, 3610],
  [-1, 3605, 3665],
  [-1, 3695, 3775],
  [1, 3808, 3890],
  [-1, 3898, 4065],
  [1, 4070, 4140],
  [-1, 4150, 4290],
  [1, 4312, 4395],
  [-1, 4405, 4540],
];
const material = (map: THREE.Texture) =>
  new THREE.MeshStandardMaterial({ map, vertexColors: true, side: THREE.DoubleSide, roughness: 0.89 });
function ground(group: THREE.Group, soil: THREE.Texture) {
  // Nonuniform grid concentrates vertices around the perimeter of the track.
  function axis(start: number, end: number, min: number, max: number) {
    const values: number[] = [];
    for (let n = start; n < end; n += n < min - 60 || n > max + 60 ? 50 : 6) values.push(n);
    return values;
  }
  const xs = axis(-2700, 3300, -450, 1140),
    zs = axis(-2700, 2700, -225, 375);
  const pos: number[] = [],
    uv: number[] = [],
    rgb: number[] = [],
    ids: number[] = [];
  for (const z of zs)
    for (const x of xs) {
      const i = pos.length / 3;
      const y = terrainHeight(x, z);
      pos.push(x, y, z);
      uv.push(x / 19, z / 19);
      const c = new THREE.Color(0x858350)
        .lerp(
          new THREE.Color(0x596c35),
          0.55 + 0.24 * Math.cos(x * 0.036 + z * 0.014) + 0.21 * Math.sin(z * 0.054)
        )
        .multiplyScalar(1 + 0.14 * Math.sin(x * 0.31) * Math.cos(0.27 * z));
      rgb.push(c.r, c.g, c.b);
      if (x !== xs[0] && z !== zs[0])
        ids.push(i - xs.length - 1, i - 1, i, i - xs.length - 1, i, i - xs.length);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(ids);
  geo.computeVertexNormals();
  const land = new THREE.Mesh(geo, material(soil));
  land.name = 'Vallès Oriental';
  land.receiveShadow = true;
  group.add(land);
}

export class BarcelonaTrackBuilder implements ITrackWorld {
  readonly updatePitDisplay: ReturnType<typeof buildPitDisplay>;
  private readonly boards = new BarcelonaBoards();
  readonly dynamicProps = this.boards.dynamicProps;
  readonly impartImpulseToProp = this.boards.impartImpulseToProp.bind(this.boards);
  readonly updateDynamicProps = this.boards.updateDynamicProps.bind(this.boards);
  readonly syncDynamicPropsVisuals = this.boards.syncDynamicPropsVisuals.bind(this.boards);
  readonly resetDynamicProps = this.boards.resetDynamicProps.bind(this.boards);
  group = new THREE.Group();
  pitZone = PIT_ZONE;
  staticObstacles: StaticObstacle[] = [];

  constructor() {
    this.group.name = 'Montmeló · GP 2025';
    this.buildRoad();
    buildBarcelonaPaddock(this.group);
    this.updatePitDisplay = buildPitDisplay(this.group);
    buildBarcelonaInfield(this.group);
    buildBarcelonaTrackside(this.group, this.boards);
    buildBarcelonaLandscape(this.group);
  }
  private obstacle(a: THREE.Vector3, b: THREE.Vector3, material: StaticObstacle['material']) {
    this.staticObstacles.push({
      x: (a.x + b.x) * 0.5,
      z: (a.z + b.z) * 0.5,
      p1: { x: a.x, z: a.z },
      p2: { x: b.x, z: b.z },
      isWallSegment: true,
      type: 'wall',
      radius: 0.5,
      material,
    });
  }
  private buildRoad() {
    const soilMap = grainMap('soil');
    ground(this.group, soilMap);
    const road = new Ribbon(asphalt(), 'Asfalto GP');
    const gravel = new Ribbon(material(grainMap('gravel')), 'Grava');
    const paint = new Ribbon(material(grainMap('paint')), 'Marcas, pianos y escapes');
    const soil = new Ribbon(material(soilMap), 'Césped');
    const rail = new Ribbon(material(railMap()), 'Guardarraíles');
    const fence = new Ribbon(
      new THREE.MeshBasicMaterial({
        map: fenceMap(),
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.67,
        depthWrite: false,
        forceSinglePass: true,
        vertexColors: true,
      }),
      'Valla'
    );
    const wall = new Ribbon(paint.mat, 'Defensas');
    const posts = new Structure();
    const count = Math.round(LAP_LENGTH / STEP) * 2;
    const ds = LAP_LENGTH / count;
    const flush = () => {
      for (const r of [road, gravel, paint, soil, rail, fence, wall])
        r.flush(this.group, r === wall || r === rail);
      posts.flush(this.group, 'Soportes de seguridad');
    };
    for (let i = 0; i < count; i++) {
      const from = i * ds,
        to = (i + 1) * ds,
        s = (from + to) / 2;
      const a = sampleTrack(from),
        b = sampleTrack(to);
      if (i % 164 === 0) road.surface(a, from, racingOffset(from));
      road.surface(b, to, racingOffset(to));
      for (const side of [-1, 1]) {
        const edge = side * a.halfWidth,
          edgeB = side * b.halfWidth;
        const w = side < 0 ? -a.left : a.right,
          v = side < 0 ? -b.left : b.right;
        const pit = side > 0 && (s >= 4230 || s < 555);
        const pitStall = side > 0 && (s >= 4552 || s < 294);
        const pitLane = side > 0 && (s >= LAP_LENGTH + PIT_WALL.from || s < PIT_WALL.to);
        const kerb = kerbs.some(([k, min, max]) => side === k && s >= min && s < max);
        const isGravel = gravelAt(s, side);
        const asphaltWidth = runOffWidth(s, side);
        const margin = (d: number, l: number) => side * Math.min(Math.abs(l), Math.abs(d) + asphaltWidth);
        const m = margin(edge, w),
          n = margin(edgeB, v);
        const isStraight = side < 0 && (s < 775 || s > 4530);
        const shoulder = pit ? 0x656669 : isStraight ? 0x909188 : kerb ? TURQUOISE : 0x85887e;
        paint.strip(a, b, edge, m, shoulder, 0, 0, edgeB, n);
        const surface = pit ? paint : isGravel ? gravel : soil;
        const color = pit ? 0x656669 : isGravel ? 0xc3ac94 : 0x788c45;
        surface.strip(a, b, m, w, color, 0, 0, n, v, isGravel ? 4 : 9, color);
        if (kerb) {
          const curb = Math.floor(s / 2.5) % 2 ? RED : WHITE;
          const strip = (x: number, y: number, c: number, h: number, h1 = h) =>
            paint.strip(a, b, edge + x * side, edge + y * side, c, h, h1, edgeB + side * x, edgeB + side * y);
          strip(0, 0.95, curb, 0.007, 0.063);
          strip(0.95, 1.34, curb, 0.063, 0.008);
          strip(1.34, 1.46, WHITE, 0.009);
          if (asphaltWidth > 4) {
            strip(2.4, 2.8, WHITE, 0.012);
            strip(3.6, 4, WHITE, 0.012);
            strip(4.8, 5.2, WHITE, 0.012);
          }
        }
        // Continuous white lines, with the opening on the final bend for pit entry.
        if (!(side > 0 && s > 4200 && s < 4290)) {
          paint.strip(a, b, edge - 0.16 * side, edge, WHITE, 0.009, 0.009, edgeB - 0.16 * side, edgeB);
        }
        if (pit) {
          const offset = (d: number) =>
            interpolate(
              [
                [0, 17.4],
                [352, 17.4],
                [555, 6.6],
                [4230, 6.6],
                [4320, 12.4],
                [4440, 17.4],
                [4657, 17.4],
              ],
              d
            );
          const u = offset(from),
            t = offset(to);
          paint.strip(a, b, u, u + 0.16, WHITE, 0.008, 0.008, t, t + 0.16);
          if (s > 4475 || s < 347) paint.strip(a, b, 11, 11.15, WHITE, 0.008);
          if (s >= 4550 || s < 290) {
            paint.strip(a, b, 17.6, 18.05, 0x2353a7, 0.011);
            if (i % 2 === 0) paint.strip(a, b, 18.1, 18.24, WHITE, 0.011);
          }
        }
        // The red and white apron at La Caixa follows the new, wide exit.
        if (side === 1 && s > 3496 && s < 3635) {
          const inner = 9.4;
          paint.strip(a, b, inner, inner + 5.25, RED, 0.011);
          paint.strip(a, b, inner + 5.25, inner + 5.52, WHITE, 0.012);
          paint.strip(a, b, inner + 5.52, inner + 6.32, TURQUOISE, 0.012);
          if (i % 4 === 0) paint.strip(a, b, inner + 0.22, inner + 1, WHITE, 0.017);
        }
        // Shade the contact line at the base of the barrier and close the earthwork.
        if (!pitStall)
          paint.strip(a, b, w - side * 0.53, w, 0x9b998a, 0.012, 0.014, v - side * 0.53, v, 4, 0x343838);
        soil.strip(a, b, w, w + side * 0.8, 0x807950, 0, -6, v, v + side * 0.8);
        const protect = isGravel || (!pit && Math.abs(w) > 20);
        const concrete = pitLane || isStraight;
        const barrier = (x: number, y: number, isPitWall = false) => {
          const isRail = !isPitWall && !protect && !concrete;
          const h = isPitWall ? 1.12 : protect ? 1.19 : 1.04;
          const base = at(a, x),
            end = at(b, y);
          const barrierType =
            isPitWall || !protect ? 'concrete_armco' : s > 3360 && s < 3700 ? 'tire_wall' : 'tecpro';
          this.obstacle(base, end, barrierType);
          if (isRail) {
            rail.quad(at(a, x, -0.05), at(a, x, h), at(b, y, -0.05), at(b, y, h), WHITE, from / 5, to / 5);
          } else if (!pitStall || isPitWall) {
            const c = protect && !isPitWall ? (Math.floor(s / 8) % 2 ? 0xd32831 : 0xeee9e1) : 0xbdb9ad;
            const u = x - 0.38 * side,
              t = y - 0.38 * side;
            wall.strip(a, b, u, u, c, -0.07, h, t, t, 3, c);
            wall.strip(a, b, u, x + 0.36 * side, 0xdedbcf, h, h, t, y + 0.36 * side);
            wall.strip(a, b, x + 0.36 * side, x + 0.36 * side, c, h, -0.08, y + 0.36 * side, y + 0.36 * side);
            if (protect && !isPitWall) {
              wall.strip(
                a,
                b,
                u - 0.01 * side,
                u - 0.01 * side,
                0x493e3a,
                0.54,
                0.58,
                t - 0.01 * side,
                t - 0.01 * side
              );
            }
          }
          if (pitStall && !isPitWall) return;
          if (pitLane && !isPitWall) return;
          const top = isPitWall ? 2.45 : 3.85;
          const tilt = isPitWall ? 0 : 0.65;
          fence.quad(at(a, x, h), at(a, x, top), at(b, y, h), at(b, y, top), WHITE, from / 4, to / 4);
          if (tilt)
            fence.quad(
              at(a, x, top),
              at(a, x - side * tilt, top + 0.55),
              at(b, y, top),
              at(b, y - side * tilt, top + 0.55),
              WHITE,
              from / 4,
              to / 4,
              0,
              0.26
            );
          if (i % 2 === 0) {
            posts.beam(at(a, x, 0), at(a, x, top + 0.02), 0.105, 0x7d8485);
            if (tilt) posts.beam(at(a, x, top), at(a, x - side * tilt, top + 0.55), 0.086, 0x888d90);
          }
        };
        barrier(w, v);
        if (pitLane) barrier(PIT_WALL.z + 130, PIT_WALL.z + 130, true);
      }
      if ((i + 1) % 164 === 0) flush();
    }
    flush();
    // Leading face of the crash attenuator and the end of the separation wall.
    this.obstacle(
      at(sampleTrack(PIT_WALL.from - 0.62), 9.44),
      at(sampleTrack(PIT_WALL.from - 0.62), 10.56),
      'tecpro'
    );
    // Transverse grid lines and 20 alternating grid boxes. All these marks are
    // on the level platform where the timing loop and grid share the same plane.
    const mark = (x: number, z: number, len: number, width: number, color = WHITE) => {
      paint.strip(sampleTrack(x), sampleTrack(x + len), z, z + width, color, 0.014);
    };
    for (let i = 0; i < 20; i++) {
      const x = 125 - i * 8,
        z = i % 2 === 0 ? -3 : 3;
      mark(x, z - 1.42, 0.15, 2.84);
      for (const side of [-1, 1]) mark(x - 1.15, z + side * 1.35, 1.18, 0.12);
      mark(x - 1.32, z - 0.9, 0.12, 0.65, 0xffd321);
    }
    mark(126, -6.6, 0.24, 13.2);
    for (let i = 0; i < 44; i++)
      for (let row = 0; row < 2; row++)
        mark(row * 0.3, -6.6 + i * 0.3, 0.3, 0.3, (i + row) % 2 ? WHITE : 0x2a292c);
    for (const x of [-106, 340]) mark(x, 10.6, 0.3, 14, WHITE);
    for (const x of [-22, 22]) {
      for (const side of [-1, 1]) mark(x - 3.5, 19.5 + side * 1.6, 7, 0.13, 0xffca30);
      mark(x + 3.4, 17.9, 0.13, 3.33, 0xffca30);
    }
    paint.flush(this.group);
  }

  dispose() {
    const materials = new Set<THREE.Material>(),
      textures = new Set<THREE.Texture>();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
        obj.geometry.dispose();
        if (obj instanceof THREE.InstancedMesh) obj.dispose();
        for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) materials.add(mat);
      }
    });
    for (const m of materials) {
      for (const t of Object.values(m)) if (t instanceof THREE.Texture) textures.add(t);
      m.dispose();
    }
    for (const t of textures) t.dispose();
    this.group.clear();
  }
}
