import * as THREE from 'three';
import { at } from './BarcelonaGeometry';
import type { TrackSample } from './BarcelonaLayout';
import { seeded } from './BarcelonaMaterials';
import { GravelBed } from './GravelBed';
import { gravelMaterial } from './GravelMaterial';

const lerp = THREE.MathUtils.lerp;
const columns = 40,
  rows = 32,
  capacity = 5200;
const tint = (x: number, z: number) =>
  0.93 + 0.07 * Math.cos(x * 0.52 + z * 0.73) + 0.05 * Math.sin(z * 1.64 - x * 0.33);

class Patch {
  readonly bounds: THREE.Box3;
  detail?: THREE.Mesh<THREE.PlaneGeometry>;
  revision = 0;
  constructor(
    readonly base: THREE.BufferGeometry,
    readonly offset: number,
    readonly seed: number,
    readonly a: THREE.Vector3,
    readonly b: THREE.Vector3,
    readonly c: THREE.Vector3,
    readonly d: THREE.Vector3,
    readonly s: number,
    readonly t: number,
    readonly inner: number,
    readonly outer: number,
    readonly innerB: number,
    readonly outerB: number,
    readonly edge: boolean
  ) {
    this.bounds = new THREE.Box3().setFromPoints([a, b, c, d]);
  }

  point(out: THREE.Vector3, u: number, v: number) {
    const { a, b, c, d } = this;
    return out.set(
      lerp(lerp(a.x, b.x, u), lerp(c.x, d.x, u), v),
      lerp(a.y, c.y, v),
      lerp(lerp(a.z, b.z, u), lerp(c.z, d.z, u), v)
    );
  }

  // Collapsing the original two triangles allows the replacement surface
  // to extend below grade without z-fighting or covering the tyre trenches.
  showBase(visible: boolean) {
    const index = this.base.index!;
    const order = [0, 1, 2, 1, 3, 2];
    for (let k = 0; k < 6; k++) index.setX(this.offset + k, (this.offset / 6) * 4 + (visible ? order[k] : 0));
    index.needsUpdate = true;
  }
}

export class GravelSurface {
  readonly bed = new GravelBed();
  private readonly mat = gravelMaterial();
  private readonly patches: Patch[] = [];
  private readonly sectors: { bounds: THREE.Box3; start: number; end: number; active: boolean }[] = [];
  private readonly pool: THREE.Mesh<THREE.PlaneGeometry>[] = [];
  private readonly stones = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ roughness: 0.97, flatShading: true }),
    capacity
  );
  private readonly shadows = new THREE.InstancedMesh(
    new THREE.CircleGeometry(1, 6),
    new THREE.MeshBasicMaterial({ color: 0x321f10, transparent: true, opacity: 0.44, depthWrite: false }),
    capacity
  );
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private readonly last = new THREE.Vector3(Infinity, 0, 0);
  private revision = -1;
  private first = 0;
  private base = new THREE.BufferGeometry();

  constructor(private group: THREE.Group) {
    for (const mesh of [this.shadows, this.stones]) {
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      group.add(mesh);
    }
    this.stones.receiveShadow = true;
  }

  strip(a: TrackSample, b: TrackSample, m: number, w: number, n: number, v: number) {
    const side = Math.sign(m);
    for (let k = 0; k < Math.max(Math.abs(w - m), Math.abs(v - n)); k += 3) {
      const i = side * Math.min(Math.abs(w), Math.abs(m) + k);
      const j = side * Math.min(Math.abs(w), Math.abs(m) + k + 3);
      const l = side * Math.min(Math.abs(v), Math.abs(n) + k);
      const r = side * Math.min(Math.abs(v), Math.abs(n) + k + 3);
      this.patches.push(
        new Patch(
          this.base,
          (this.patches.length - this.first) * 6,
          this.patches.length + 1,
          at(a, i),
          at(a, j),
          at(b, l),
          at(b, r),
          a.s,
          b.s,
          i,
          j,
          l,
          r,
          k === 0
        )
      );
    }
  }

  flush() {
    if (this.first === this.patches.length) return;
    const pos: number[] = [],
      uv: number[] = [],
      colors: number[] = [],
      ids: number[] = [];
    for (let i = this.first; i < this.patches.length; i++) {
      const p = this.patches[i],
        start = pos.length / 3;
      for (const point of [p.a, p.b, p.c, p.d]) {
        pos.push(point.x, point.y, point.z);
        const value = tint(point.x, point.z);
        colors.push(value, value, value);
      }
      uv.push(p.s, p.inner, p.s, p.outer, p.t, p.innerB, p.t, p.outerB);
      ids.push(start, start + 1, start + 2, start + 1, start + 3, start + 2);
    }
    this.base.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.base.setAttribute(
      'uv',
      new THREE.Float32BufferAttribute(
        uv.map((v) => v / 1.72),
        2
      )
    );
    this.base.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    this.base.setIndex(ids);
    this.base.computeVertexNormals();
    const mesh = new THREE.Mesh(this.base, this.mat);
    mesh.name = 'Grava';
    mesh.receiveShadow = true;
    this.group.add(mesh);
    // A broad phase skips whole runs of the survey while on track.
    for (let start = this.first; start < this.patches.length; start += 64) {
      const end = Math.min(start + 64, this.patches.length);
      const bounds = new THREE.Box3();
      for (let i = start; i < end; i++) bounds.union(this.patches[i].bounds);
      this.sectors.push({ bounds: bounds.expandByScalar(25), start, end, active: false });
    }
    this.first = this.patches.length;
    this.base = new THREE.BufferGeometry();
  }

  private refine(p: Patch, revision: number) {
    if (!p.detail) {
      let mesh = this.pool.pop();
      if (!mesh) {
        const geo = new THREE.PlaneGeometry(1, 1, columns, rows);
        geo.setAttribute(
          'color',
          new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3)
        );
        mesh = new THREE.Mesh(geo, this.mat);
        mesh.receiveShadow = true;
        this.group.add(mesh);
      }
      p.detail = mesh;
      p.showBase(false);
      mesh.visible = true;
    }
    const geo = p.detail.geometry,
      { position, color, uv } = geo.attributes;
    const point = this.dummy.position;
    for (let j = 0, n = 0; j <= rows; j++) {
      const v = j / rows;
      for (let i = 0; i <= columns; i++, n++) {
        const u = i / columns;
        const { x, y, z } = p.point(point, u, v);
        const edge = p.edge ? Math.min(1, u * 18) : 1;
        const h = this.bed.heightAt(x, z) * edge;
        const packed = this.bed.packingAt(x, z) * edge;
        const value = tint(x, z) * (1 - 0.27 * packed + 3.2 * h);
        const w = lerp(lerp(p.inner, p.outer, u), lerp(p.innerB, p.outerB, u), v);
        position.setXYZ(n, x, y + h, z);
        color.setXYZ(n, value, value * (1 - 0.045 * packed), value * (1 - 0.11 * packed));
        uv.setXY(n, lerp(p.s, p.t, v) / 1.72, w / 1.72);
      }
    }
    position.needsUpdate = uv.needsUpdate = color.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    p.revision = revision;
  }

  private scatter(p: Patch, center: THREE.Vector3) {
    const rand = seeded(p.seed * 89371),
      pose = this.dummy;
    const count = 40 * (Math.abs(p.outer - p.inner) + Math.abs(p.outerB - p.innerB));
    for (let k = 0; k < count && this.stones.count < capacity; k++) {
      const u = rand(),
        v = rand(),
        r = 0.006 + 0.012 * rand() ** 2;
      const angle = rand() * 6.28,
        shade = rand();
      // A few stones overshoot the visible transition onto the paved shoulder.
      const spill = p.edge && k % 10 === 0;
      const pos = p.point(pose.position, spill ? -0.14 * u ** 3 : u, v);
      const distance = pos.distanceTo(center);
      if (distance > 7 || (distance > 4 && r < 0.011)) continue;
      const radius = r * Math.min(1, 7 - distance);
      const h = pos.y + (spill ? 0 : this.bed.heightAt(pos.x, pos.z));
      pos.y = h + 0.003;
      pose.rotation.set(-Math.PI / 2, 0, -angle);
      pose.scale.set(radius * 1.6, radius * 1.14, 1);
      pose.updateMatrix();
      this.shadows.setMatrixAt(this.shadows.count++, pose.matrix);
      pos.y = h + 0.35 * radius;
      pose.rotation.set(0.24, angle, 0.36);
      pose.scale.set(radius * 1.19, radius * 0.71, radius);
      pose.updateMatrix();
      this.stones.setMatrixAt(this.stones.count, pose.matrix);
      this.color.setHSL(0.066 + 0.04 * u, 0.06 + 0.29 * v, 0.103 + 0.55 * shade);
      this.stones.setColorAt(this.stones.count++, this.color);
    }
  }

  update(center: THREE.Vector3) {
    if (this.revision === this.bed.revision && this.last.distanceToSquared(center) < 0.36) return;
    this.revision = this.bed.revision;
    this.last.copy(center);
    this.shadows.count = this.stones.count = 0;
    for (const sector of this.sectors) {
      const nearby = sector.bounds.containsPoint(center);
      if (!nearby && !sector.active) continue;
      sector.active = nearby;
      for (let i = sector.start; i < sector.end; i++) {
        const p = this.patches[i];
        const { min, max } = p.bounds;
        const dx = Math.max(0, min.x - center.x, center.x - max.x);
        const dz = Math.max(0, min.z - center.z, center.z - max.z);
        const d2 = dx * dx + dz * dz;
        const change = d2 < 24 * 24 && this.bed.lastChange(min.x, min.z, max.x, max.z);
        if (change) {
          if (!p.detail || p.revision !== change) this.refine(p, change);
        } else if (p.detail) {
          p.showBase(true);
          p.detail.visible = false;
          this.pool.push(p.detail);
          p.detail = undefined;
        }
        if (d2 < 49) this.scatter(p, center);
      }
    }
    for (const mesh of [this.shadows, this.stones]) {
      if (!mesh.count) continue;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}
