import * as T from 'three';
import { blocks } from './MonacoBlocks';
import { relief, reliefIndices } from './MonacoRelief';
import { facadeMaterial, GILDING, VERDIGRIS, BALUSTRADE_GLASS } from './MonacoFacades';
import { canopyMaterial, terraceMaterial } from './MonacoGreenery';
import { projectTrack, sampleTrack } from './MonacoLayout';
import { seeded } from '../barcelona/BarcelonaMaterials';
import { Structure } from '../barcelona/BarcelonaGeometry';

const V = T.Vector3;
const limestone = 0xffefd4,
  white = 0xf9f6ec,
  copper = 0x5d8984,
  gold = 0xd6ac60;
const shades = [
  0xf6eede, 0xfffcf8, 0xeed8bc, 0xf6d8ad, 0xd4c0ac, 0xe6a28d, 0xf6cfb0, 0xfff0de, 0xd9d3c8, 0xf6ece6,
];
const TAU = Math.PI * 2;
class District {
  positions: number[] = [];
  colors: number[] = [];
  tiles: number[] = [];
  uv: number[] = [];
  index: number[] = [];
  color = new T.Color();
  add(p: T.Vector3, c: number, tile: number, u: number, v: number, shade = 1) {
    this.positions.push(p.x, p.y, p.z);
    this.tiles.push(tile);
    this.uv.push(u, v);
    const a = this.color.setHex(c);
    this.colors.push(a.r * shade, a.g * shade, a.b * shade);
  }
  quad(
    a: T.Vector3,
    b: T.Vector3,
    c: T.Vector3,
    d: T.Vector3,
    color: number,
    tile = -1,
    u = 1,
    v = 1,
    base = 0,
    start = 0.0001
  ) {
    const i = this.positions.length / 3;
    this.add(a, color, tile, start, base, tile >= 0 ? 0.79 : 0.94);
    this.add(b, color, tile, u, base, tile >= 0 ? 0.79 : 0.94);
    this.add(c, color, tile, u, base + v);
    this.add(d, color, tile, start, base + v);
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  triangle(a: T.Vector3, b: T.Vector3, c: T.Vector3, color: number, tile = -1, u = 1, v = 1) {
    const i = this.positions.length / 3;
    this.add(a, color, tile, 0.0001, 0.001, 0.89);
    this.add(b, color, tile, u, 0.001, 0.89);
    this.add(c, color, tile, u * 0.5, v);
    this.index.push(i, i + 1, i + 2);
  }
  roof(poly: T.Vector2[], y: number, c: number) {
    const n = this.positions.length / 3;
    for (const p of poly) this.add(new V(p.x, y, p.y), c, -1, 0, 0);
    for (const [a, b, d] of T.ShapeUtils.triangulateShape(poly.slice(), []))
      this.index.push(n + a, n + d, n + b);
  }
  // Turned profiles for copper roofs, finials, campaniles and palm trunks.
  lathe(x: number, y: number, z: number, rings: number[][], n = 12) {
    for (let i = 1; i < rings.length; i++) {
      const [yb, rb] = rings[i - 1],
        [yt, rt, col] = rings[i];
      const finish =
        col === gold ? GILDING : col === copper || col === 0x437469 || col === 0x619283 ? VERDIGRIS : -1;
      const point = (k: number, r: number, h: number) =>
        new V(x + r * Math.sin((k * TAU) / n), y + h, z + r * Math.cos((k * TAU) / n));
      for (let k = 0; k < n; k++)
        this.quad(
          point(k, rb, yb),
          point(k + 1, rb, yb),
          point(k + 1, rt, yt),
          point(k, rt, yt),
          col,
          finish
        );
    }
  }
  flush(group: T.Group, material: T.Material, near: boolean, name?: string) {
    if (!this.index.length) return;
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3));
    g.setAttribute('tile', new T.Float32BufferAttribute(this.tiles, 1));
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.index);
    g.computeVertexNormals();
    const mesh = new T.Mesh(g, material);
    mesh.name = name ?? (near ? 'Monte-Carlo · îlots et monuments' : 'Principauté · coteaux');
    mesh.castShadow = mesh.receiveShadow = near;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
}
function buildRelief(group: T.Group, rand: () => number) {
  const pos: number[] = [],
    colors: number[] = [],
    uv: number[] = [];
  const c = new T.Color();
  for (let i = 0; i < relief.length; i += 3) {
    const x = relief[i],
      z = relief[i + 1],
      y = relief[i + 2];
    pos.push(x, y, z);
    const park = inGardens(x, z);
    const wild = y > 105 || x < -298 || park;
    const scale = 32;
    uv.push((x + y * 0.3) / scale, (z - y * 0.82) / scale);
    c.setHex(wild ? 0x42633f : 0x958a77).lerp(new T.Color(wild ? 0x948a70 : 0xb6aea1), rand() * 0.65);
    colors.push(c.r, c.g, c.b);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(reliefIndices);
  g.computeVertexNormals();
  // Expose limestone where the terrain is too steep for dense vegetation.
  const rock = new T.Color(0xb19c85);
  for (let i = 0; i < pos.length / 3; i++) {
    const slope = 1 - Math.abs(g.attributes.normal.getY(i));
    if (pos[i * 3 + 1] < 100 || slope < 0.08) continue;
    c.fromBufferAttribute(g.attributes.color, i).lerp(rock, Math.min(0.93, (slope - 0.08) * 3.1));
    g.attributes.color.setXYZ(i, c.r, c.g, c.b);
  }
  const m = new T.Mesh(g, terraceMaterial());
  m.name = 'Alpes maritimes · relief & terrasses';
  m.receiveShadow = true;
  m.matrixAutoUpdate = false;
  group.add(m);
}
// Keep roof ridges inside regular quadrangular footprints. Irregular courts,
// churches and bridges retain their own triangulated survey caps.
function roofscape(
  batch: District,
  detail: Structure,
  poly: T.Vector2[],
  y: number,
  t: number,
  near: boolean
) {
  const offset = poly[0].distanceTo(poly[1]) >= poly[1].distanceTo(poly[2]) ? 0 : 1;
  const [a, b, c, d] = poly.map((_, i) => {
    const p = poly[(i + offset) % 4];
    return new V(p.x, y, p.y);
  });
  const width = a.distanceTo(b),
    depth = b.distanceTo(c);
  if (
    width < 6 ||
    depth < 4 ||
    Math.abs(width - c.distanceTo(d)) > width * 0.18 ||
    Math.abs(depth - d.distanceTo(a)) > depth * 0.18
  )
    return false;
  const first = a.clone().lerp(d, 0.5),
    last = b.clone().lerp(c, 0.5),
    middle = first.clone().lerp(last, 0.5);
  if (t > 0.39) {
    if (near) {
      const yaw = Math.atan2(a.z - b.z, b.x - a.x);
      const h = t > 0.7 ? 1.9 : 1.04;
      detail.box(new V(middle.x, y + h * 0.49, middle.z), width * 0.33, h, depth * 0.34, yaw, 0xb7afa4);
      detail.box(new V(middle.x, y + h, middle.z), width * 0.34, 0.16, depth * 0.35, yaw, 0xeee6d4);
      detail.box(new V(middle.x, y + h + 0.35, middle.z), width * 0.24, 0.56, depth * 0.26, yaw, 0x888684);
    }
    return false;
  }
  const pitch = Math.min(depth * 0.2, 3.8),
    inset = Math.min(0.74, depth / width);
  first.lerp(middle, inset);
  last.lerp(middle, inset);
  first.y += pitch;
  last.y += pitch;
  const shade = t > 0.22 ? 0xffead0 : 0xe5ccbb;
  batch.quad(a, b, last, first, shade, 6, width / 9, 0.732, 0.004);
  batch.quad(c, d, first, last, shade, 6, width / 9, 0.732, 0.004);
  batch.triangle(b, c, last, shade, 6, depth / 9, 0.736);
  batch.triangle(d, a, first, shade, 6, depth / 9, 0.736);
  return true;
}
function architecture(batch: District, detail: Structure, rand: () => number, row: number[]) {
  const [id, base, floors, d] = row;
  const classic = id === 2 || id === 3 || id === 4 || id === 6;
  const bridge = id === 1 || id === 5 || id === 8;
  const waterfront = id === 7 || bridge;
  const floorH = classic ? 3.95 : 3.1;
  const top = base + floors * floorH;
  const tint = classic ? limestone : waterfront ? white : shades[Math.floor(rand() * shades.length)];
  const style = classic ? 3 : waterfront ? 4 : Math.floor(rand() * 3);
  const near = d < 87;
  const poly: T.Vector2[] = [];
  for (let i = 4; i < row.length; i += 2) poly.push(new T.Vector2(row[i], row[i + 1]));
  const t = rand();
  if (id || poly.length !== 4 || !roofscape(batch, detail, poly, top, t, near)) {
    batch.roof(poly, top, classic ? 0x777971 : t < 0.3 ? 0xb67555 : t < 0.8 ? 0xb4afa8 : 0xe9ddd1);
  }
  if (bridge) batch.roof(poly, base, 0x535557);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length],
      w = a.distanceTo(b);
    if (w < 0.04) continue;
    const dx = (b.x - a.x) / w,
      dz = (b.y - a.y) / w;
    const at = (u: number, y: number, r = 0) => new V(a.x + dx * u - r * dz, y, a.y + dz * u + r * dx);
    const yaw = Math.atan2(-dz, dx);
    const bays = Math.max(1, Math.round(w / (classic ? 4 : 3.45)));
    const shop = near && !waterfront && !classic && w > 7;
    const ground = shop ? base + floorH : base;
    const foundation = near ? Math.min(base - 7, -0.5) : base - 38;
    // The Fairmont and Monte Carlo Star straddle the tunnel. Keep
    // columns off the carriageway and out of the daylight gallery.
    if (bridge) {
      for (let u = 2.8; u < w; u += 6.3) {
        const p = at(u, base * 0.5, -0.35);
        if (projectTrack(p.x, p.z).distance > 8.85) detail.box(p, 0.85, base + 0.16, 0.86, yaw, 0xb9ac9a);
      }
    }
    if (!bridge && base > 0)
      batch.quad(
        at(0, foundation),
        at(w, foundation),
        at(w, base),
        at(0, base),
        0xb6aa97,
        5,
        w / 9,
        (base - foundation) / 6
      );
    if (!bridge && base === 0) batch.quad(at(0, -1), at(w, -1), at(w, 0), at(0, 0), 0xa19385);
    if (shop)
      batch.quad(at(0, base), at(w, base), at(w, ground), at(0, ground), white, 6, bays / 4, 0.25, 0.75);
    batch.quad(
      at(0, ground),
      at(w, ground),
      at(w, top),
      at(0, top),
      tint,
      style,
      bays / 4,
      (top - ground) / floorH / 4
    );
    if (!near || w < 2.6) continue;
    const projection = id === 7 ? 1.9 : waterfront ? 1.06 : classic ? 0.48 : 0.76;
    // Projecting balconies catch the low Mediterranean sun. Only streetside
    // façades need multiple slab edges and metal handrails.
    const exposed = d < 36 || id > 0;
    let stride = exposed && (style === 0 || style === 2 || waterfront) ? 1 : classic ? 2 : floors;
    if (w < 6) stride = floors;
    for (let j = floors; j > 0; j -= stride) {
      const h = base + j * floorH;
      batch.quad(at(0, h), at(w, h), at(w, h, projection), at(0, h, projection), 0xb5aa9a);
      batch.quad(
        at(0, h - 0.19, projection),
        at(w, h - 0.19, projection),
        at(w, h, projection),
        at(0, h, projection),
        white
      );
      if (waterfront || style === 2) {
        batch.quad(
          at(0, h, projection),
          at(w, h, projection),
          at(w, h + 0.73, projection),
          at(0, h + 0.73, projection),
          id === 7 ? white : 0x697f87,
          id === 7 ? -1 : BALUSTRADE_GLASS
        );
        batch.quad(
          at(0, h + 0.72, projection + 0.01),
          at(w, h + 0.72, projection + 0.01),
          at(w, h + 0.79, projection + 0.01),
          at(0, h + 0.79, projection + 0.01),
          0xd3d7d4
        );
      }
    }
    if (classic) {
      for (let j = 0; j <= bays; j++)
        detail.box(at((w * j) / bays, (base + top) / 2, 0.1), 0.43, top - base, 0.39, yaw, limestone);
      detail.box(at(w / 2, top - 0.62, 0.14), w, 0.28, 0.5, yaw, 0xd4ba8a);
    } else if (shop && d < 45) {
      const canvas = rand() < 0.42 ? 0xb02a2e : rand() < 0.45 ? 0x295449 : 0xffeed2;
      for (let j = 0; j < bays; j++) {
        const l = (j * w) / bays + 0.06,
          r = ((j + 1) * w) / bays - 0.06;
        const a = at(l, base + 2.32, 1.21),
          c = at(r, base + 2.32, 1.21);
        batch.quad(a, c, at(r, base + 2.71), at(l, base + 2.71), canvas);
        batch.quad(at(l, base + 2.09, 1.21), at(r, base + 2.09, 1.21), c, a, canvas);
      }
      if (floors > 3 && rand() > 0.48) {
        const u = w * 0.29,
          h = base + 2 * floorH + 0.67;
        for (const dy of [0, 0.49])
          batch.quad(
            at(u, h + dy, 0.81),
            at(u + 2.4, h + dy, 0.81),
            at(u + 2.4, h + dy + 0.5, 0.81),
            at(u, h + dy + 0.5, 0.81),
            dy ? 0xce1736 : white
          );
      }
    }
  }
}
export function buildCity(group: T.Group) {
  const material = facadeMaterial(),
    rand = seeded(327);
  buildRelief(group, rand);
  const near = new District(),
    distant = new District(),
    detail = new Structure();
  for (const row of blocks) architecture(row[3] < 87 ? near : distant, detail, rand, row);
  monuments(near, detail);
  const foliage = new District();
  gardens(near, foliage, rand);
  foliage.flush(group, canopyMaterial(), true, 'Jardins de Monte-Carlo · palmes, pins et cyprès');
  near.flush(group, material, true);
  distant.flush(group, material, false);
  detail.flush(group, 'Monte-Carlo · balcons et horlogerie', false);
}
function monuments(b: District, t: Structure) {
  function sign(i: number, x: number, y: number, z: number, yaw: number, width: number) {
    const at = (u: number, v: number) => new V(x + u * Math.cos(yaw), y + v, z - u * Math.sin(yaw));
    const h = width * 0.075;
    b.quad(
      at(-width / 2, -h),
      at(width / 2, -h),
      at(width / 2, h),
      at(-width / 2, h),
      white,
      7,
      0.998,
      79 / 512,
      1 - ((i + 1) * 80) / 512
    );
  }
  function dome(x: number, y: number, z: number, r: number) {
    b.lathe(
      x,
      y,
      z,
      [
        [0, r],
        [0.64 * r, r, limestone],
        [0.68 * r, 1.08 * r, gold],
        [0.8 * r, 1.08 * r, limestone],
        [1.3 * r, 0.86 * r, copper],
        [1.6 * r, 0.65 * r, 0x437469],
        [1.77 * r, 0.37 * r, copper],
        [1.83 * r, 0.22 * r, 0x619283],
        [2 * r, 0.18 * r, gold],
        [2.43 * r, 0.02, gold],
      ],
      16
    );
    for (let i = 0; i < 8; i++) {
      const a = (i * TAU) / 8,
        point = (q: number, h: number) => new V(x + Math.cos(a) * r * q, y + h * r, z + Math.sin(a) * r * q);
      t.beam(point(1.09, 0.8), point(0.89, 1.3), 0.084, gold);
      t.beam(point(0.89, 1.3), point(0.63, 1.63), 0.084, gold);
      t.beam(point(0.63, 1.63), point(0.22, 1.84), 0.084, gold);
    }
  }
  // The Casino's twin lanterns frame its clock, behind the columned glazed canopy.
  for (const x of [364.4, 387]) {
    const z = 514 - (x - 364.4) * 0.105;
    dome(x, 56.6, z, 3.8);
    for (const u of [-2, 0, 2]) t.box(new V(x + u, 58, z - 3), 1, 1.75, 1, 0, 0x3c4748);
  }
  const loc = (u: number, h: number, r: number) =>
    new V(375.7 - u * 0.995 - r * 0.105, h, 510.7 + u * 0.105 - r * 0.995);
  const yaw = -Math.PI + 0.105;
  for (let j = -3; j <= 3; j++) {
    const p = loc(j * 2.7, 41, 1.1);
    b.lathe(
      p.x,
      41,
      p.z,
      [
        [0, 0.46],
        [0.72, 0.46, limestone],
        [0.9, 0.26, gold],
        [10.45, 0.24, white],
        [10.7, 0.49, gold],
        [11, 0.49, limestone],
      ],
      8
    );
  }
  // Deep, shaded arcades behind the portico. The extruded reveals and
  // individually cut voussoirs break up the shade along each arch.
  for (let bay = 0; bay < 6; bay++) {
    const u = (bay - 2.5) * 2.7;
    const opening = (h: number, r: number, d: number) => loc(u + r, h, d);
    for (const level of [0, 1]) {
      const foot = 41.25 + level * 5.22,
        crown = foot + 3.46;
      b.quad(
        opening(foot, -1.26, 0.39),
        opening(foot, 1.26, 0.39),
        opening(crown, 1.26, 0.39),
        opening(crown, -1.26, 0.39),
        0x445652,
        BALUSTRADE_GLASS
      );
      const arc = (k: number, r: number, d: number) =>
        opening(crown + r * Math.sin((k * Math.PI) / 12), r * Math.cos((k * Math.PI) / 12), d);
      for (let k = 0; k < 12; k++) {
        b.triangle(
          arc(k, 1.22, 0.39),
          arc(k + 1, 1.22, 0.39),
          opening(crown, 0, 0.39),
          0x374245,
          BALUSTRADE_GLASS
        );
        b.quad(
          arc(k, 1.22, 0.39),
          arc(k + 1, 1.22, 0.39),
          arc(k + 1, 1.22, 0.87),
          arc(k, 1.22, 0.87),
          0x99805f
        );
        b.quad(
          arc(k, 1.22, 0.87),
          arc(k + 1, 1.22, 0.87),
          arc(k + 1, 1.37, 0.87),
          arc(k, 1.37, 0.87),
          k % 2 ? limestone : 0xd9c7ab
        );
        if (k % 2 === 0)
          b.quad(
            arc(k, 1.22, 0.42),
            arc(k + 0.09, 1.22, 0.42),
            opening(crown, 0.024, 0.42),
            opening(crown, -0.024, 0.42),
            gold,
            GILDING
          );
      }
      t.box(opening(crown + 1.23, 0, 0.9), 0.29, 0.49, 0.32, yaw, limestone);
      t.box(opening(crown, 0, 0.51), 2.52, 0.11, 0.21, yaw, gold);
      for (const post of [-1, 0, 1]) {
        t.box(opening(foot + 1.73, post * 1.16, 0.52), 0.095, 3.46, 0.17, yaw, 0x816137);
      }
    }
  }
  for (const u of [-8.1, -2.7, 2.7, 8.1]) {
    const p = loc(u, 44.1, 1.73);
    t.box(loc(u, 44.15, 1.5), 0.1, 0.1, 0.55, yaw, 0x362b25);
    b.lathe(
      p.x,
      p.y,
      p.z,
      [
        [0, 0.03],
        [0.15, 0.22, 0x3e382e],
        [0.23, 0.2, gold],
        [0.65, 0.27, 0xffe6ae],
        [0.74, 0.31, 0x3e382e],
        [0.89, 0.04, gold],
      ],
      6
    );
  }
  // Twin pavilion bays with rusticated corners and a gilded cornice.
  for (const side of [-1, 1]) {
    const u = side * 11.54;
    t.box(loc(u, 49, 0.33), 5.24, 15.85, 0.56, yaw, limestone);
    for (const x of [u - 2.42, u + 2.42]) {
      t.box(loc(x, 49, 0.84), 0.41, 15.7, 0.56, yaw, white);
      for (const y of [42, 46.6, 51.9, 56.5]) t.box(loc(x, y, 0.91), 0.71, 0.42, 0.71, yaw, limestone);
    }
    for (let i = 0; i < 3; i++) {
      const foot = 41.82 + 4.83 * i;
      b.quad(
        loc(u - 2.2, foot, 0.644),
        loc(u + 2.2, foot, 0.644),
        loc(u + 2.2, foot + 4.79, 0.644),
        loc(u - 2.2, foot + 4.79, 0.644),
        white,
        3,
        0.25,
        0.25
      );
      t.box(loc(u, foot, 0.93), 4.8, 0.22, 1.1, yaw, 0xd4bf9e);
    }
    t.box(loc(u, 56.64, 0.8), 5.96, 0.4, 1.72, yaw, white);
    t.box(loc(u, 56.36, 0.98), 5.68, 0.17, 1.28, yaw, gold);
  }
  t.box(loc(0, 51.9, 1), 19, 0.66, 1.8, yaw, limestone);
  t.box(loc(0, 46.6, 1.32), 16, 0.25, 2.04, yaw, 0x53756d, 0.1);
  for (let j = -7; j <= 7; j++) t.box(loc(j, 46.8, 1.32), 0.064, 0.09, 2.04, yaw, gold, 0.1);
  sign(0, 375.49, 53.35, 508.69, yaw, 15);
  t.box(loc(0, 56.6, 0.68), 5.5, 4.6, 1.45, yaw, limestone);
  for (const side of [-1, 1]) t.beam(loc(side * 7.9, 55.75, 1.5), loc(0, 59.7, 1.5), 0.44, limestone);
  for (let i = 0; i < 24; i++) {
    const a = (i * TAU) / 24,
      at = (ang: number, r: number) => loc(Math.sin(ang) * r, 56.85 + Math.cos(ang) * r, 1.66);
    b.quad(at(a, 1.46), at(a + TAU / 24, 1.46), at(a + TAU / 24, 1.28), at(a, 1.28), gold, GILDING);
    b.quad(at(a, 1.28), at(a + TAU / 24, 1.28), at(a + TAU / 24, 0.001), at(a, 0.001), 0x293f3d);
    if (i % 2 === 0) t.beam(at(a, 1.04), at(a, 1.26), 0.072, white);
  }
  t.beam(loc(0, 56.85, 1.74), loc(-0.58, 57.22, 1.74), 0.08, gold);
  t.beam(loc(0, 56.85, 1.74), loc(0.92, 57.34, 1.74), 0.06, gold);
  for (const [x, z, r] of [
    [351, 476, 5.3],
    [378, 487, 4],
    [433, 453, 4.9],
    [398, 412, 5.5],
  ]) {
    // Rounded Hôtel de Paris bays and mouldings carry each roof lantern.
    const point = (k: number, h: number, radius: number) =>
      new V(x + Math.sin((k * TAU) / 16) * radius, h, z + Math.cos((k * TAU) / 16) * radius);
    for (let j = 0; j < 16; j++) {
      b.quad(
        point(j, 41, r),
        point(j + 1, 41, r),
        point(j + 1, 68.2, r),
        point(j, 68.2, r),
        limestone,
        3,
        0.25,
        1.75
      );
    }
    for (const band of [45, 52.8, 60.7, 67.5]) {
      b.lathe(
        x,
        band,
        z,
        [
          [0, r],
          [0.23, r + 0.41, 0xbda280],
          [0.48, r + 0.41, white],
          [0.5, r, limestone],
        ],
        16
      );
    }
    dome(x, 68, z, r);
  }
  // The hotel canopy has a pleated red valance over its brass edging.
  const entrance = (u: number, y: number, d: number) =>
    new V(402 + u * 0.836 + d * 0.548, y, 481.8 - u * 0.548 + d * 0.836);
  for (let i = 0; i < 32; i++) {
    const l = i * 0.68 - 10.88,
      r = l + 0.68;
    b.quad(
      entrance(l, 45.43, 1.2),
      entrance(r, 45.43, 1.2),
      entrance(r, 45.88, 1.2),
      entrance(l, 45.88, 1.2),
      i % 2 ? 0x901229 : 0xb71a32
    );
    b.quad(
      entrance(l, 45.38, 1.2),
      entrance(r, 45.38, 1.2),
      entrance(r, 45.43, 1.2),
      entrance(l, 45.43, 1.2),
      gold,
      GILDING
    );
  }
  t.box(new V(402, 46, 481.8), 22, 0.38, 2.4, 0.58, 0x9c152c, 0.18);
  sign(1, 402.1, 47.55, 482.6, 0.58, 16);
  sign(3, 495.4, 46, 534.7, -0.97, 16);
  sign(2, 463.8, 25.9, 712.6, 2.2, 20);
  sign(2, 455.3, 24.2, 668.2, 2.24, 10.1);
  t.box(new V(403, 29.9, 696), 30, 0.66, 13, -0.65, limestone);
  t.box(new V(403, 30.25, 696), 28, 0.17, 10.9, -0.65, 0x56b5c6);
  for (let i = 0; i < 5; i++) {
    const x = 393 + i * 4,
      z = 679 + i * 3;
    b.lathe(
      x,
      29.75,
      z,
      [
        [0, 0.06],
        [1.55, 0.06, 0xced1ca],
        [1.6, 1.76, white],
        [2.25, 0.04, limestone],
      ],
      8
    );
  }
  b.lathe(
    377,
    12,
    -71,
    [
      [0, 3.5],
      [9, 3.2, limestone],
      [10, 3.5, 0xe5b78d],
      [17, 0.06, 0xa95637],
    ],
    4
  );
  t.box(new V(377, 30, -71), 0.12, 2.1, 0.12, 0, white);
  t.box(new V(377, 30.4, -71), 1.17, 0.12, 0.12, 0, white);
  sign(4, 209, 8.4, 460, -Math.PI / 2, 24);
  t.box(new V(218, 23, 429), 0.42, 24, 0.42, 0, white);
  for (const z of [397, 476]) t.beam(new V(218, 33, 429), new V(218, 12, z), 0.14, white);
  for (const [x, y, z] of [
    [218, 35, 429],
    [375.5, 62, 511],
    [403, 74, 431],
    [455, 37, 704],
    [363, 38, 675],
  ]) {
    t.box(new V(x, y - 3, z), 0.075, 7, 0.075, 0, white);
    for (let j = 0; j < 7; j++) {
      const p = (n: number, v: number) => new V(x + n * 0.58, y + v - 0.04 * n, z + 0.32 * Math.sin(n));
      for (const h of [-1, 0])
        b.quad(p(j, h), p(j + 1, h), p(j + 1, h + 1), p(j, h + 1), h === 0 ? 0xd31c35 : white);
    }
  }
}
function inGardens(x: number, z: number) {
  return (
    (x > 449 && x < 545 && z > 372 && z < 462) ||
    (x > 252 && x < 279 && z > 221 && z < 438) ||
    (x > 314 && x < 355 && z > -42 && z < 12)
  );
}
function gardens(b: District, foliage: District, rand: () => number) {
  function tree(x: number, y: number, z: number, h: number, type: 0 | 1 | 2) {
    const w = type === 0 ? h * 0.68 : type === 1 ? h * 0.135 : h * 0.88;
    const angle = rand() * Math.PI;
    const tint = type === 1 ? 0x87a584 : type === 0 ? 0xc0cfab : white;
    const left = type === 0 ? 0.002 : type === 1 ? 0.503 : 0.753;
    const right = type === 0 ? 0.498 : type === 1 ? 0.747 : 0.997;
    for (let i = 0; i < 3; i++) {
      const a = angle + (i * Math.PI) / 3,
        dx = Math.sin(a) * w,
        dz = Math.cos(a) * w;
      const foot = y - h * (type === 1 ? 0.16 : 0.07);
      foliage.quad(
        new V(x - dx, foot, z - dz),
        new V(x + dx, foot, z + dz),
        new V(x + dx, foot + h, z + dz),
        new V(x - dx, foot + h, z - dz),
        tint,
        -1,
        right,
        0.49,
        0.505,
        left
      );
    }
  }
  // The terrain survey includes samples cut away for streets and coastline.
  // Never plant on those unreferenced samples.
  const plantedSurface = new Uint8Array(relief.length / 3);
  for (const index of reliefIndices) plantedSurface[index] = 1;
  for (let i = 0; i < relief.length; i += 3) {
    if (!plantedSurface[i / 3]) continue;
    const x = relief[i],
      z = relief[i + 1],
      y = relief[i + 2];
    if (y > 98 && rand() < 0.34) tree(x, y, z, 10 + rand() * 12, 0);
    if (!inGardens(x, z) || y < 1 || projectTrack(x, z).distance < 14) continue;
    if (rand() > 0.26) tree(x, y, z, 7 + rand() * 7, rand() > 0.45 ? 0 : 1);
    tree(x + 1, y, z, 2.4 + rand() * 1.7, 2);
  }
  function palm(x: number, y: number, z: number, h: number) {
    b.lathe(
      x,
      y - 2,
      z,
      [
        [0, 0.25],
        [2, 0.31, 0x6a4832],
        [h, 0.18, 0x8c7450],
        [h + 1, 0.36, 0x66542e],
        [h + 2, 0.23, 0x425325],
      ],
      6
    );
    for (let i = 0; i < 13; i++) {
      const a = i * 2.4,
        dx = Math.cos(a),
        dz = Math.sin(a),
        s = 0.64 + rand() * 0.45;
      const point = (u: number, l: number, w: number) =>
        new V(x + s * u * dx + w * dz, y + h + l * s, z + s * u * dz - w * dx);
      const tips = i % 3,
        shade = [0x4b682f, 0x758433, 0x647735][tips];
      for (let j = 0; j < 5; j++) {
        const leaf = (n: number, k: number) => {
          const f = n / 5;
          return point(
            f * 3.8,
            f * (1 + tips * 0.43) + Math.sin(f * Math.PI) * 1.3 - 2.65 * f * f,
            k * (0.1 + 0.54 * Math.sin(f * Math.PI))
          );
        };
        foliage.quad(
          leaf(j, -1),
          leaf(j + 1, -1),
          leaf(j + 1, 1),
          leaf(j, 1),
          shade,
          -1,
          (j + 1) / 5,
          0.49,
          0.005,
          j / 5
        );
      }
    }
  }
  for (const [start, end, step, offset] of [
    [340, 421, 21, 11],
    [513, 819, 28, 12],
    [844, 899, 24, -12.1],
    [984, 1050, 18, 14],
    [1120, 1200, 23, -12],
    [1240, 1310, 18, -11],
    [1460, 1530, 18, -13],
    [1540, 1610, 19, -14],
  ]) {
    for (let s = start; s < end; s += step) {
      const p = sampleTrack(s),
        x = p.x - p.dz * offset,
        z = p.z + p.dx * offset;
      if (projectTrack(x, z).distance >= 9.3) palm(x, p.y, z, 6 + rand() * 5);
    }
  }
  // Flower bed on the inside of the Grand Hotel hairpin.
  b.lathe(
    490,
    11,
    687,
    [
      [0, 4.4],
      [4.92, 4.4, 0x9c907f],
      [5.1, 4.55, limestone],
      [5.2, 4.55, 0xd1d2c8],
      [5.23, 0.001, 0x576a36],
    ],
    20
  );
  palm(490, 16.3, 687, 6.8);
  for (let i = 0; i < 96; i++) {
    const a = i * 2.4,
      r = 1.5 + rand() * 2.5;
    if (i % 3 === 0) tree(490 + r * Math.sin(a), 16.24, 687 + r * Math.cos(a), 1.04, 2);
    b.lathe(
      490 + r * Math.sin(a),
      16.17,
      687 + r * Math.cos(a),
      [
        [0, 0.25],
        [0.31, 0.45, 0x406427],
        [0.49, 0.08, i % 4 ? 0xb32647 : white],
      ],
      5
    );
  }
}
