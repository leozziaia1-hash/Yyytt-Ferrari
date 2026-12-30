import * as T from 'three';
import type { RivalModel } from '../ai/AICarController';
import { RACE_TEAMS, type TeamLiveryConfig } from '../career/CareerTypes';
import type { DetachablePartId } from '../damage/DebrisMath';
import type { TireCompoundType } from '../physics/TireCompound';
import type { DamageState } from '../physics/VehiclePhysics';
import { CarModel } from './CarModel';

// Body, rear and front wings, fin, endplates, halo and sidewall, respectively.
// The blank white texel block modulates untextured parts by vertex colour.
const tiles = [
  [0, 0, 640, 640],
  [0, 650, 640, 84],
  [0, 744, 640, 84],
  [0, 838, 360, 180],
  [650, 0, 368, 368],
  [370, 840, 260, 65],
  [650, 380, 368, 368],
  [800, 810, 128, 128],
];

class Batch {
  positions: number[] = [];
  normals: number[] = [];
  colors: number[] = [];
  uv: number[] = [];
  index: number[] = [];
  add(mesh: T.Mesh, matrix: T.Matrix4, tile: number) {
    const geometry = mesh.geometry;
    const { position, normal, uv } = geometry.attributes;
    const offset = this.positions.length / 3;
    const v = new T.Vector3(),
      n = new T.Matrix3().getNormalMatrix(matrix);
    const color = (mesh.material as T.MeshStandardMaterial).color;
    const [x, y, w, h] = tiles[tile];
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(matrix);
      this.positions.push(v.x, v.y, v.z);
      if (normal) v.fromBufferAttribute(normal, i).applyNormalMatrix(n);
      else v.set(0, 1, 0);
      this.normals.push(v.x, v.y, v.z);
      this.colors.push(color.r, color.g, color.b);
      const u = uv ? T.MathUtils.clamp(uv.getX(i), 0, 1) : 0.5;
      const t = uv ? T.MathUtils.clamp(uv.getY(i), 0, 1) : 0.5;
      this.uv.push((x + 1 + u * (w - 2)) / 1024, 1 - (y + 1 + (1 - t) * (h - 2)) / 1024);
    }
    const idx = geometry.index,
      flip = matrix.determinant() < 0;
    for (let i = 0; i < (idx?.count ?? position.count); i += 3) {
      const a = offset + (idx ? idx.getX(i) : i),
        b = offset + (idx ? idx.getX(i + 1) : i + 1),
        c = offset + (idx ? idx.getX(i + 2) : i + 2);
      this.index.push(a, flip ? c : b, flip ? b : c);
    }
  }
  // Collapse subpixel edges once per shared template. Retain the original
  // normals, colours and atlas coordinates on either side of a material seam.
  simplify(cell: number) {
    const points = new Map<number, number>();
    const refs = new Uint32Array(this.positions.length / 3);
    const p = this.positions;
    for (let i = 0; i < p.length; i += 3) {
      const key =
        Math.round(p[i] / cell) * 1024 * 1024 +
        Math.round(p[i + 1] / cell) * 1024 +
        Math.round(p[i + 2] / cell);
      const ref = points.get(key) ?? i;
      if (ref === i) points.set(key, i);
      refs[i / 3] = ref;
      for (let j = 0; j < 3; j++) p[i + j] = p[ref + j];
    }
    let count = 0;
    for (let i = 0; i < this.index.length; i += 3) {
      const a = this.index[i],
        b = this.index[i + 1],
        c = this.index[i + 2];
      if (refs[a] === refs[b] || refs[b] === refs[c] || refs[a] === refs[c]) continue;
      this.index[count++] = a;
      this.index[count++] = b;
      this.index[count++] = c;
    }
    this.index.length = count;
  }
  finish() {
    const geo = new T.BufferGeometry();
    geo.setIndex(this.index);
    geo.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2));
    geo.computeBoundingSphere();
    return geo;
  }
}

/** Compile the existing procedural car once. One batch per moving/breakable
 * assembly near the camera, one silhouette per distant car. */
export class GridTemplate {
  readonly source = new CarModel(RACE_TEAMS[1], true);
  readonly parts = new Map<string, { geometry: T.BufferGeometry; origin: T.Vector3 }>();
  readonly distant: T.BufferGeometry;
  readonly middle: T.BufferGeometry;
  readonly art = this.source.gridParts();
  constructor() {
    const car = this.source;
    car.group.updateMatrixWorld(true);
    const batches = new Map<string, Batch>();
    const far = new Batch(),
      middle = new Batch();
    const pivots = new Map<string, T.Vector3>();
    for (const [object, id] of this.art.parts) pivots.set(id, object.getWorldPosition(new T.Vector3()));
    car.group.traverseVisible((mesh) => {
      if (!(mesh instanceof T.Mesh) || mesh === car.contactShadowMesh || mesh.material.opacity < 0.1) return;
      let id = mesh.material === this.art.light ? 'lamp' : 'shell';
      for (let root: T.Object3D | null = mesh; root; root = root.parent) {
        const part = this.art.parts.get(root);
        if (part) {
          id = part;
          break;
        }
      }
      const decal = this.art.decals.indexOf(mesh.material);
      const tile = decal >= 0 ? decal : this.art.stripes.includes(mesh.material) ? 6 : 7;
      let batch = batches.get(id);
      if (!batch) {
        batch = new Batch();
        batches.set(id, batch);
      }
      batch.add(mesh, mesh.matrixWorld, tile);
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      if (!id.startsWith('wheel')) {
        const radius = mesh.geometry.boundingSphere!.radius;
        if (tile < 6 || radius > 0.39) far.add(mesh, mesh.matrixWorld, tile);
        if (id !== 'flap' && id !== 'lamp' && (tile < 6 || radius > 0.21))
          middle.add(mesh, mesh.matrixWorld, tile);
      }
    });
    const tyre = new T.Mesh(
      new T.CylinderGeometry(0.34, 0.34, 0.36, 12),
      new T.MeshStandardMaterial({ color: 0x151519 })
    );
    tyre.rotation.z = Math.PI / 2;
    for (const [id, batch] of batches) {
      const geometry = batch.finish();
      const origin =
        id.startsWith('wheel') || id === 'flap' ? pivots.get(id)! : geometry.boundingSphere!.center.clone();
      geometry.translate(-origin.x, -origin.y, -origin.z);
      this.parts.set(id, { geometry, origin });
      if (id.startsWith('wheel')) {
        tyre.position.copy(origin);
        tyre.updateMatrix();
        far.add(tyre, tyre.matrix, 7);
        middle.add(tyre, tyre.matrix, 7);
      }
    }
    tyre.geometry.dispose();
    tyre.material.dispose();
    far.simplify(0.065);
    middle.simplify(0.032);
    this.distant = far.finish();
    this.middle = middle.finish();
  }
  atlas(team: TeamLiveryConfig) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    const c = canvas.getContext('2d')!;
    c.fillStyle = 'white';
    c.fillRect(0, 0, 1024, 1024);
    this.art.decals.forEach((mat, i) => {
      const [x, y, w, h] = tiles[i];
      if (team === RACE_TEAMS[1] && mat.map) {
        c.drawImage(mat.map.image as HTMLCanvasElement, x, y, w, h);
        return;
      }
      c.save();
      c.translate(x, y);
      c.fillStyle = team.primaryColor;
      c.fillRect(0, 0, w, h);
      c.fillStyle = team.accentColor;
      c.fillRect(0, h * 0.79, w, h * 0.08);
      c.fillStyle = team.secondaryColor;
      c.fillRect(0, h * 0.87, w, h * 0.13);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = 'italic 900 ' + Math.min(h * 0.5, w * 0.23) + 'px Arial';
      c.fillStyle = team.primaryColor === '#ececed' ? '#111827' : '#ffffff';
      c.fillText(i === 4 ? team.driverNumber : team.sponsorName, w / 2, h * 0.46, w * 0.9);
      if (i === 0) {
        c.font = 'italic 900 115px Arial';
        c.fillText(team.driverNumber, w / 2, h * 0.19);
      }
      c.restore();
    });
    const texture = new T.CanvasTexture(canvas);
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  }
  dispose() {
    this.source.dispose();
    for (const part of this.parts.values()) part.geometry.dispose();
    this.distant.dispose();
    this.middle.dispose();
  }
}

export class GridCar implements RivalModel {
  readonly group = new T.Group();
  readonly contactShadowMesh: T.Mesh;
  onPartDetached?: CarModel['onPartDetached'];
  private detailed = new T.Group();
  private meshes: Record<string, T.Mesh> = {};
  private far: T.Mesh;
  private mid: T.Mesh;
  private moving = new T.Group();
  private material: T.MeshStandardMaterial;
  private lamp = new T.MeshStandardMaterial({ color: 0xbb1010, emissive: 0xff180a });
  private compound?: TireCompoundType;
  private broken = false;
  constructor(
    private template: GridTemplate,
    team: TeamLiveryConfig
  ) {
    this.material = new T.MeshStandardMaterial({
      map: template.atlas(team),
      vertexColors: true,
      roughness: 0.43,
      metalness: 0.18,
      side: T.DoubleSide,
    });
    for (const [id, part] of template.parts) {
      const mesh = new T.Mesh(part.geometry, id === 'lamp' ? this.lamp : this.material);
      mesh.position.copy(part.origin);
      mesh.castShadow = id === 'shell' || id.startsWith('wheel');
      mesh.receiveShadow = id === 'shell';
      (id === 'lamp' || id === 'flap' ? this.moving : this.detailed).add(mesh);
      this.meshes[id] = mesh;
    }
    this.far = new T.Mesh(template.distant, this.material);
    this.mid = new T.Mesh(template.middle, this.material);
    this.mid.visible = this.far.visible = false;
    this.contactShadowMesh = template.source.contactShadowMesh!.clone();
    this.group.add(this.detailed, this.moving, this.mid, this.far, this.contactShadowMesh);
  }

  setTireCompoundVisuals(compound: TireCompoundType) {
    if (compound === this.compound) return;
    this.compound = compound;
    const map = this.material.map!;
    const c = (map.image as HTMLCanvasElement).getContext('2d')!;
    const [x, y, w, h] = tiles[6];
    c.drawImage(this.template.art.sidewall(compound), x, y, w, h);
    map.needsUpdate = true;
  }
  setDRS(open: boolean, dt = 0.016) {
    const flap = this.meshes.flap;
    flap.rotation.x = T.MathUtils.damp(flap.rotation.x, open ? -0.84 : 0, open ? 22 : 36, dt);
    const origin = this.template.parts.get('flap')!.origin;
    flap.position.set(
      origin.x,
      origin.y - (0.18 * flap.rotation.x) / 0.84,
      origin.z - (0.04 * flap.rotation.x) / 0.84
    );
  }
  repairWingVisuals() {
    for (const mesh of this.detailed.children) mesh.visible = true;
    this.broken = false;
  }
  private detach(id: DetachablePartId) {
    const m = this.meshes[id];
    if (!m?.visible) return;
    this.broken = true;
    if (this.onPartDetached) {
      const clone = m.clone(),
        wrapper = new T.Group();
      clone.position.set(0, 0, 0);
      wrapper.add(clone);
      m.geometry.computeBoundingBox();
      wrapper.userData.halfExtents = m.geometry.boundingBox!.getSize(new T.Vector3()).multiplyScalar(0.5);
      this.onPartDetached(
        id,
        wrapper,
        m.getWorldPosition(new T.Vector3()),
        m.getWorldQuaternion(new T.Quaternion())
      );
    }
    m.visible = false;
  }
  private damage(d: DamageState) {
    const l = d.frontWingLeftDamage,
      r = d.frontWingRightDamage;
    const left = d.frontWingLeftDetached || l > 0.88,
      right = d.frontWingRightDetached || r > 0.88;
    if (left || l > 0.35 || d.endplateLeftDetached) this.detach('fw_endplate_l');
    if (left || l > 0.55 || d.frontWingLeftUpperFlapDetached) this.detach('fw_upper_l');
    if (left) this.detach('fw_main_l');
    if (right || r > 0.35 || d.endplateRightDetached) this.detach('fw_endplate_r');
    if (right || r > 0.55 || d.frontWingRightUpperFlapDetached) this.detach('fw_upper_r');
    if (right) this.detach('fw_main_r');
    if (d.rearWingLeftDetached) this.detach('rw_endplate_l');
    if (d.rearWingRightDetached) this.detach('rw_endplate_r');
  }
  update(
    steer: number,
    rotations: number[],
    brake: number,
    speed: number,
    damage: DamageState,
    _shift: boolean,
    _rpm?: number,
    suspension?: number[],
    punctures?: boolean[],
    _wear?: number[],
    _dt?: number,
    _throttle?: number,
    distance = 0
  ) {
    this.damage(damage);
    // Keep breakable parts, steering and detailed tyres at close range. At
    // medium distance only the DRS flap and rain light need separate draws.
    this.detailed.visible = distance < (this.broken ? 130 : 26) + (this.detailed.visible ? 3 : -3);
    this.mid.visible = !this.detailed.visible && distance < 54 + (this.mid.visible ? 4 : -4);
    this.moving.visible = this.detailed.visible || this.mid.visible;
    this.far.visible = !this.moving.visible;
    this.group.visible = distance < 600;
    this.contactShadowMesh.visible = distance < 165;
    this.lamp.emissiveIntensity = brake > 0.08 ? 3 : 0.35;
    if (!this.detailed.visible) return;
    for (let i = 0; i < 4; i++) {
      const id = 'wheel' + i,
        w = this.meshes[id];
      w.position.y =
        this.template.parts.get(id)!.origin.y + (suspension?.[i] ?? 0) - (punctures?.[i] ? 0.07 : 0);
      w.rotation.set(rotations[i], i < 2 ? steer : 0, 0, 'YXZ');
    }
  }
  dispose() {
    this.material.map?.dispose();
    this.material.dispose();
    this.lamp.dispose();
  }
}
