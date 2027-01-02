import { TEAM_BAYS } from '../../pit/TeamBays';
import * as T from 'three';
import type { ITrackWorld } from '../ICircuit';
import type { StaticObstacle, DynamicProp } from '../../world/TrackBuilder';
import { Ribbon, Structure, at } from '../barcelona/BarcelonaGeometry';
import { MonacoLightField } from './MonacoLightField';
import { streetAsphalt } from './MonacoAsphalt';
import { paintedConcrete, galvanizedRail } from './MonacoSurfaces';
import { fenceMap } from '../barcelona/BarcelonaMaterials';
import {
  sampleTrack,
  LAP_LENGTH,
  TUNNEL_START,
  TUNNEL_END,
  pitEntry,
  pitExit,
  PIT_ZONE,
} from './MonacoLayout';
import { buildTiming } from './MonacoTiming';
import { buildHarbour } from './MonacoHarbour';
import { buildCity } from './MonacoCity';
import { buildRaceFurniture, signSheet } from './MonacoRaceway';

const white = 0xf5f2e7,
  red = 0xc7172c;
const kerbs = [
  [1, 300, 331],
  [-1, 332, 375],
  [-1, 575, 614],
  [-1, 815, 912],
  [-1, 932, 961],
  [1, 975, 1032],
  [1, 1213, 1255],
  [-1, 1353, 1399],
  [1, 1436, 1477],
  [1, 1530, 1563],
  [-1, 2197, 2218],
  [1, 2221, 2250],
  [-1, 2254, 2274],
  [-1, 2476, 2506],
  [-1, 2632, 2658],
  [1, 2667, 2697],
  [1, 2801, 2824],
  [-1, 2828, 2850],
  [1, 3008, 3055],
  [1, 3115, 3147],
  [-1, 3153, 3188],
];
// All collision faces are constructed from the very same edge coordinates
// as the visible rails. Leave the two slip roads open on the harbour side.
const pitGap = (s: number) => (s >= 3066 && s < 3104) || (s >= 76 && s < 147);
export function monacoWalls() {
  const faces: StaticObstacle[] = [];
  const add = (a: T.Vector3, b: T.Vector3, material: StaticObstacle['material'] = 'concrete_armco') => {
    faces.push({
      x: (a.x + b.x) * 0.5,
      z: (a.z + b.z) * 0.5,
      p1: { x: a.x, z: a.z },
      p2: { x: b.x, z: b.z },
      isWallSegment: true,
      type: 'wall',
      radius: 0.5,
      material,
    });
  };
  for (let i = 0; i < LAP_LENGTH; i += 2) {
    const a = sampleTrack(i),
      b = sampleTrack(Math.min(i + 2, LAP_LENGTH));
    for (const side of [-1, 1]) {
      if (side === 1 && pitGap(i)) continue;
      add(
        at(a, side * a.halfWidth),
        at(b, side * b.halfWidth),
        protection(side, i) ? 'tecpro' : 'concrete_armco'
      );
    }
  }
  for (const edge of pitEdges) for (let i = 1; i < edge.length; i++) add(vec(edge[i - 1]), vec(edge[i]));
  return faces;
}
function rightEdge(s: number) {
  const p = sampleTrack(s),
    edge = at(p, p.halfWidth);
  return [edge.x, edge.z];
}
const pitEdges: number[][][] = [
  [
    rightEdge(3066),
    [-215.7, -61],
    [-212, -66],
    [-206, -67],
    [-184, -62],
    [-172, -63],
    [-149, -74],
    [-121, -84],
    [-101, -90],
    [-75, -96],
    [-62, -98],
    [47, -98],
    [74, -101],
    [96, -103],
    [118, -106],
    rightEdge(148),
  ],
  [
    rightEdge(3104),
    [-211, -79],
    [-204, -78],
    [-183, -74],
    [-175, -75],
    [-154, -86],
    [-126, -96],
    [-103, -102],
    [-78, -109],
    [-61, -116],
    [45, -116],
    [59, -114],
    rightEdge(76),
  ],
];
function vec(p: number[], h = 0) {
  return new T.Vector3(p[0], h, p[1]);
}
function protection(side: number, s: number) {
  return (
    (side < 0 &&
      ((s >= 305 && s <= 325) ||
        (s >= 1222 && s <= 1238) ||
        (s >= 1540 && s <= 1558) ||
        (s >= 3024 && s <= 3048) ||
        (s >= 3120 && s <= 3140))) ||
    (side > 0 &&
      ((s >= 1360 && s <= 1385) ||
        (s >= 2198 && s <= 2218) ||
        (s >= 2482 && s <= 2500) ||
        (s >= 2830 && s <= 2844)))
  );
}

function streetBase(group: T.Group) {
  // Level quay underneath the pitched streets. Trace the shore in the same
  // coordinates as the road, leaving the basin open to the Mediterranean.
  const shape = new T.Shape();
  shape.moveTo(-1450, -1500);
  shape.lineTo(1700, -1500);
  shape.lineTo(1700, 1750);
  shape.lineTo(798, 1039);
  shape.lineTo(587, 790);
  for (let i = 1556; i <= 3056; i += 3) {
    const p = sampleTrack(i),
      edge = at(p, -7.5);
    shape.lineTo(edge.x, edge.z);
  }
  for (const [x, z] of [
    [-196, 24],
    [-198, 290],
    [-167, 368],
    [-45, 565],
    [39, 745],
    [-290, 367],
    [-340, 300],
    [-580, 21],
    [-900, -160],
    [-1450, -175],
  ])
    shape.lineTo(x, z);
  const geometry = new T.ShapeGeometry(shape);
  geometry.rotateX(Math.PI / 2);
  const base = new T.Mesh(
    geometry,
    new T.MeshStandardMaterial({ color: 0x938b80, roughness: 0.92, side: T.DoubleSide })
  );
  base.position.y = -0.16;
  base.receiveShadow = true;
  base.name = 'Quai Albert Ier · terre-plein';
  group.add(base);
}

export class MonacoTrackBuilder implements ITrackWorld {
  readonly group = new T.Group();
  readonly lightField = new MonacoLightField();
  private readonly roadside: { group: T.Group; bounds: T.Box3 }[] = [];
  private raceMotion?: (dt: number) => void;
  readonly pitZone = PIT_ZONE;
  readonly staticObstacles = monacoWalls();
  readonly dynamicProps: DynamicProp[] = [];
  private readonly water: (dt: number) => void;
  readonly updatePitDisplay: ReturnType<typeof buildTiming>;
  constructor() {
    this.group.name = 'Monte-Carlo · Grand Prix de Monaco';
    streetBase(this.group);
    this.boulevard();
    buildCity(this.group);
    this.water = buildHarbour(this.group);
    this.updatePitDisplay = buildTiming(this.group);
  }
  private boulevard() {
    const road = new Ribbon(streetAsphalt(this.lightField), 'Boulevard · bitume et gomme');
    const paint = new Ribbon(paintedConcrete(), 'Bordures et passages piétons');
    const rails = new Ribbon(galvanizedRail(), 'Triple glissière');
    const mesh = new Ribbon(
      new T.MeshBasicMaterial({
        map: fenceMap(),
        vertexColors: true,
        transparent: true,
        opacity: 0.76,
        depthWrite: false,
        forceSinglePass: true,
        side: T.DoubleSide,
      }),
      'Clôtures'
    );
    const signs = new Ribbon(
      new T.MeshStandardMaterial({ map: signSheet(), side: T.DoubleSide, roughness: 0.61 }),
      'Panneaux de course'
    );
    const detail = new Structure();
    this.raceMotion = buildRaceFurniture(this.group, signs);
    // Bridges and gantries can span multiple sectors. Keep them separate
    // from the small trackside signs that share their texture.
    signs.flush(this.group);
    const flush = () => {
      road.flush(this.group);
      paint.flush(this.group);
      rails.flush(this.group, true);
      const chunk = new T.Group();
      mesh.flush(chunk);
      signs.flush(chunk);
      detail.flush(chunk, 'Supports et éclairage', false);
      if (chunk.children.length) {
        chunk.matrixAutoUpdate = false;
        this.group.add(chunk);
        this.roadside.push({ group: chunk, bounds: new T.Box3().setFromObject(chunk) });
      }
    };
    for (let i = 0; i < LAP_LENGTH; i++) {
      const a = sampleTrack(i),
        b = sampleTrack(i + 1);
      // Continue UVs over the timing line. Duplicate just the seam vertex in adjacent chunks.
      b.s = i + 1;
      const line = (s: number) => {
        let value = 0;
        for (const [side, begin, end] of kerbs) {
          const x = (s - 0.5 * (begin + end)) / (0.5 * (end - begin) + 15);
          if (Math.abs(x) < 1) value += side * (0.5 + 0.5 * Math.cos(Math.PI * x)) * 2.45;
        }
        return value;
      };
      if (i % 180 === 0) road.surface(a, i, line(i));
      road.surface(b, i + 1, line(i + 1));
      const tunnel = i >= TUNNEL_START && i < TUNNEL_END;
      for (const side of [-1, 1]) {
        const w = side * a.halfWidth,
          v = side * b.halfWidth;
        const opening = side === 1 && pitGap(i - (i % 2));
        const edge = (from: number, to: number, color: number, h: number, h2 = h) =>
          paint.strip(a, b, w - side * from, w - side * to, color, h, h2, v - side * from, v - side * to);
        const kerb = kerbs.some(([k, start, end]) => side === k && i >= start && i < end);
        if (kerb) {
          const c = i % 4 < 2 ? red : white;
          edge(0.1, 0.67, c, 0.066, 0.056);
          edge(0.67, 1, c, 0.056, 0.005);
          edge(1, 1.12, white, 0.009);
        } else if (!opening) {
          edge(0.28, 0.42, white, 0.009);
          edge(0.04, 0.22, 0x524f4d, 0.006);
        }
        // City footways and the vertical skirts on the climb to Casino.
        if (!opening) {
          const end = a.y > 0.05 ? 10 : 8.55;
          paint.strip(a, b, w, side * end, 0xaeaaa3, -0.035, -0.035, v, side * end);
          if (a.y > 0 || b.y > 0)
            paint.quad(
              at(a, side * end, -a.y - 0.2),
              at(a, side * end, -0.04),
              at(b, side * end, -b.y - 0.2),
              at(b, side * end, -0.04),
              0x72695f,
              i / 4,
              (i + 1) / 4
            );
        }
        if (opening) continue;
        const protect = protection(side, i),
          h = protect ? 1.12 : 0.9;
        const u = at(a, w, -0.05),
          r = at(b, v, -0.05),
          upper = at(a, w, h),
          next = at(b, v, h);
        if (protect) {
          const c = i % 4 < 2 ? 0xd31c2d : 0xf8f8ee;
          paint.quad(u, upper, r, next, c);
          paint.quad(upper, at(a, w + side * 0.64, h), next, at(b, v + side * 0.64, h), c);
          if (i % 2 === 0) detail.beam(u, upper, 0.04, 0x37292c);
        } else {
          rails.quad(u, upper, r, next, tunnel ? 0xa9aeb3 : white, i / 6, (i + 1) / 6);
          paint.quad(upper, at(a, w + side * 0.13, h), next, at(b, v + side * 0.13, h), 0xbbc5c6);
        }
        if (tunnel) continue;
        const post = w + side * 0.15,
          postB = v + side * 0.15;
        const top = side === -1 && i >= 2290 && i < 3010 ? 2.45 : 3.26;
        mesh.quad(
          at(a, post, h),
          at(a, post, top),
          at(b, postB, h),
          at(b, postB, top),
          white,
          i / 4,
          (i + 1) / 4
        );
        mesh.quad(
          at(a, post, top),
          at(a, post - side * 0.52, top + 0.52),
          at(b, postB, top),
          at(b, postB - side * 0.52, top + 0.52),
          white,
          i / 4,
          (i + 1) / 4,
          0,
          0.29
        );
        if (i % 3 === 0) {
          detail.beam(at(a, post, -0.03), at(a, post, top), 0.085, 0x798188);
          detail.beam(at(a, post, top), at(a, post - side * 0.52, top + 0.52), 0.073, 0x7d848a);
        }
        if (i % 54 >= 12 && i % 54 < 42 && !protect) {
          const row = (Math.floor(i / 54) + (side > 0 ? 3 : 0)) % 8;
          const u = (((i % 54) - 12) % 10) / 10,
            start = side === 1 ? 1 - u : u;
          signs.quad(
            at(a, w - side * 0.035, 0.07),
            at(a, w - side * 0.035, 0.865),
            at(b, v - side * 0.035, 0.07),
            at(b, v - side * 0.035, 0.865),
            white,
            start,
            start - side * 0.1,
            1 - (row + 1) / 8,
            1 - row / 8
          );
        }
      }
      if (
        !tunnel &&
        (i < 275 || (i > 390 && i < 786) || (i > 1040 && i < 1180) || (i > 2270 && i < 2440)) &&
        i % 10 < 3
      )
        paint.strip(a, b, -0.06, 0.06, 0xb6b6ad, 0.006);
      if ((i + 1) % 180 === 0) flush();
    }
    flush();
    // Worn street crossings and the staggered standing start grid.
    const mark = (s: number, length: number, x: number, width: number, color = white, h = 0.014) =>
      paint.strip(sampleTrack(s), sampleTrack(s + length), x, x + width, color, h);
    for (const s of [59, 212, 372, 755, 1065, 1291, 1510, 2395, 3194]) {
      for (let i = -4.2; i <= 4.2; i += 0.92) mark(s, 2.84, i, 0.48, 0xbfbeb6, 0.016);
    }
    for (let i = 0; i < 20; i++) {
      const s = 116 - i * 8,
        d = i % 2 === 0 ? -2.45 : 2.45;
      mark(s, 0.14, d - 1.42, 2.84);
      for (const side of [-1, 1]) mark(s - 1.18, 1.2, d + side * 1.35, 0.105);
      mark(s - 1.32, 0.12, d - 0.9, 0.7, 0xf9be0c);
    }
    mark(117, 0.24, -6.55, 13.1);
    for (let i = 0; i < 44; i++)
      for (let row = 0; row < 2; row++)
        mark(row * 0.3, 0.3, -6.6 + i * 0.3, 0.3, (i + row) % 2 ? white : 0x26252b);
    // Pit road and merge, constrained by a separate pair of physical walls.
    for (const path of pitEdges) {
      for (let i = 1; i < path.length; i++) {
        const a = vec(path[i - 1]),
          b = vec(path[i]);
        rails.quad(a, vec(path[i - 1], 0.91), b, vec(path[i], 0.91), white, 0, a.distanceTo(b) / 6);
      }
    }
    const path = [...pitEntry, ...pitExit];
    const lane = (i: number, d: number, h: number) => {
      const a = path[Math.max(0, i - 1)],
        b = path[Math.min(i + 1, path.length - 1)];
      return vec(path[i], h).add(new T.Vector3(a[1] - b[1], 0, b[0] - a[0]).normalize().multiplyScalar(d));
    };
    for (let i = 1; i < path.length; i++) {
      for (const [u, v, h, c] of [
        [-7, 5, -0.014, 0x69696b],
        [-2.63, -2.46, 0.012, white],
        [2.46, 2.63, 0.012, white],
      ]) {
        paint.quad(lane(i - 1, u, h), lane(i - 1, v, h), lane(i, u, h), lane(i, v, h), c, 0, 4, 0, 1.5);
      }
    }
    const apron = (x: number, z: number, length: number, width: number, c: number, h = 0.015) => {
      const pt = (a: number, b: number) => new T.Vector3(a, h, b);
      paint.quad(
        pt(x, z),
        pt(x, z + width),
        pt(x + length, z),
        pt(x + length, z + width),
        c,
        0,
        length / 6,
        0,
        width / 6
      );
    };
    apron(-65, -116, 122, 10, 0x73777b, -0.01);
    apron(-65, -115.8, 0.34, 17.4, white);
    for (const x of TEAM_BAYS) {
      apron(x - 3.3, -112.2, 6.6, 3.4, 0x54585f, 0.004);
      for (const side of [-1, 1]) apron(x - 3.3, -110.5 + side * 1.63, 6.6, 0.1, 0xffcb36);
      apron(x + 3.3, -112.14, 0.12, 3.4, white);
    }
    flush();
  }
  // Only cull the thin fence wire, posts and small advertising panels.
  // Never hide the street, its retaining walls, barriers or track markings.
  updateDetail(eye: T.Vector3, quality: number, free = false) {
    const distance = 90 + quality * 335;
    for (const { group, bounds } of this.roadside) {
      // Hysteresis keeps sectors stable when the adaptive quality changes.
      group.visible = free || bounds.distanceToPoint(eye) <= distance + (group.visible ? 26 : 0);
    }
  }
  updateDynamicProps(dt: number) {
    this.water(dt);
    this.raceMotion?.(dt);
  }
  resetDynamicProps() {}
  impartImpulseToProp() {}
  dispose() {
    const materials = new Set<T.Material>(),
      textures = new Set<T.Texture>(),
      geometry = new Set<T.BufferGeometry>();
    this.group.traverse((o) => {
      if (o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points) {
        geometry.add(o.geometry);
        if (o instanceof T.InstancedMesh) o.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m);
      }
    });
    for (const g of geometry) g.dispose();
    for (const m of materials) {
      for (const t of Object.values(m)) if (t instanceof T.Texture) textures.add(t);
      m.dispose();
    }
    for (const t of textures) t.dispose();
    this.lightField.dispose();
    this.roadside.length = 0;
    this.group.clear();
  }
}
