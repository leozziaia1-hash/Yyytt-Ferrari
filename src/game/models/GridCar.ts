import * as T from 'three';
import type { RivalModel } from '../ai/AICarController';
import type { TeamLiveryConfig } from '../career/CareerTypes';
import { FRACTURE_TIME, type DetachablePartId } from '../damage/DebrisMath';
import { TIRE_COMPOUNDS, type TireCompoundType } from '../physics/TireCompound';
import type { DamageState } from '../physics/VehiclePhysics';
import type { CarModel } from './CarModel';

import { wheelExchange } from '../pit/RivalService';
import { paintKey, printPanel } from './TeamPaint';

// Pixel rectangles in a single glTF-oriented texture per driver. Gutters
// keep paint and tyre ink separate through the first mip levels.
const tiles: Record<string, [number, number, number, number]> = {
  podl: [0, 0, 500, 174],
  podr: [508, 0, 500, 174],
  enginel: [0, 182, 500, 148],
  enginer: [508, 182, 500, 148],
  nose: [0, 338, 500, 170],
  front: [508, 338, 500, 136],
  wing: [0, 516, 432, 156],
  trailing: [0, 680, 432, 130],
  wall: [440, 516, 288, 288],
  wheel: [736, 516, 140, 140],
  rearl: [736, 664, 132, 148],
  rearr: [876, 664, 132, 148],
  endl: [0, 818, 174, 121],
  endr: [182, 818, 174, 121],
  brand: [364, 818, 225, 75],
  floor: [597, 818, 217, 96],
  brow: [822, 818, 186, 81],
  mirror: [364, 901, 210, 82],
  halo2: [0, 948, 356, 62],
  paint: [600, 928, 92, 80],
  helmet: [702, 928, 92, 80],
  blank: [804, 928, 92, 80],
};

class Batch {
  positions: number[] = [];
  normals: number[] = [];
  colors: number[] = [];
  uv: number[] = [];
  index: number[] = [];
  add(mesh: T.Mesh, matrix: T.Matrix4, tile: string) {
    const geometry = mesh.geometry;
    const { position, normal, uv } = geometry.attributes;
    const offset = this.positions.length / 3;
    const v = new T.Vector3(),
      n = new T.Matrix3().getNormalMatrix(matrix);
    const mat = mesh.material as T.MeshStandardMaterial;
    const color = tile === 'blank' ? mat.color.clone() : new T.Color(0xffffff);
    const key = paintKey(mat);
    if (key === 'twill' || key === 'grill' || key === 'tread')
      color.set(key === 'tread' ? 0x202126 : 0x161820);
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
      this.uv.push((x + 1 + u * (w - 2)) / 1024, (y + 1 + t * (h - 2)) / 1024);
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
    // Drop vertices no longer referenced by the reduced index buffer.
    const remap = new Map<number, number>();
    const kept = new Batch();
    for (const i of this.index) {
      if (!remap.has(i)) {
        remap.set(i, remap.size);
        const j = i * 3;
        kept.positions.push(p[j], p[j + 1], p[j + 2]);
        kept.normals.push(this.normals[j], this.normals[j + 1], this.normals[j + 2]);
        kept.colors.push(this.colors[j], this.colors[j + 1], this.colors[j + 2]);
        kept.uv.push(this.uv[i * 2], this.uv[i * 2 + 1]);
      }
      kept.index.push(remap.get(i)!);
    }
    Object.assign(this, kept);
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

/** Batch the same articulated Ferrari as the player, once per grid.
 * Only distant copies are decimated. All nearby cars use the original triangles. */
export class GridTemplate {
  readonly parts = new Map<string, { geometry: T.BufferGeometry; origin: T.Vector3 }>();
  readonly distant: T.BufferGeometry;
  readonly middle: T.BufferGeometry;
  private originals = new Map<string, CanvasImageSource>();
  constructor(readonly source: CarModel) {
    const car = this.source;
    const art = car.gridParts();
    car.group.updateMatrixWorld(true);
    const batches = new Map<string, Batch>();
    const far = new Batch(),
      middle = new Batch();
    const pivots = new Map<string, T.Vector3>();
    for (const [object, id] of art.parts) pivots.set(id, object.getWorldPosition(new T.Vector3()));
    car.group.traverseVisible((mesh) => {
      if (!(mesh instanceof T.Mesh) || mesh === car.contactShadowMesh || mesh.material.opacity < 0.1) return;
      let id = mesh.material === art.light ? 'lamp' : 'shell';
      for (let root: T.Object3D | null = mesh; root; root = root.parent) {
        const part = art.parts.get(root);
        if (part) {
          id = part;
          break;
        }
      }
      const key = mesh.material === art.helmet ? 'helmet' : paintKey(mesh.material);
      const tile = key === 'wallR' ? 'wall' : key && tiles[key] ? key : 'blank';
      if (tile !== 'blank' && mesh.material.map) this.originals.set(tile, mesh.material.map.image);
      let batch = batches.get(id);
      if (!batch) {
        batch = new Batch();
        batches.set(id, batch);
      }
      batch.add(mesh, mesh.matrixWorld, tile);
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      const radius = mesh.geometry.boundingSphere!.radius;
      if (radius > 0.39 || tile === 'wall' || tile === 'wheel' || id === 'flap')
        far.add(mesh, mesh.matrixWorld, tile);
      if (id !== 'lamp' && id !== 'flap' && (radius > 0.21 || tile !== 'blank'))
        middle.add(mesh, mesh.matrixWorld, tile);
    });
    for (const [id, batch] of batches) {
      const geometry = batch.finish();
      const origin =
        id.startsWith('wheel') || id.startsWith('hub') || id === 'flap'
          ? pivots.get(id)!
          : geometry.boundingSphere!.center.clone();
      geometry.translate(-origin.x, -origin.y, -origin.z);
      if (id.startsWith('fw_') || id.startsWith('rw_')) geometry.computeBoundingBox();
      this.parts.set(id, { geometry, origin });
    }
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
    for (const [key, [x, y, w, h]] of Object.entries(tiles)) {
      if (key === 'blank') continue;
      c.save();
      c.beginPath();
      c.rect(x, y, w, h);
      c.clip();
      c.translate(x, y);
      const original = this.originals.get(key);
      if (key === 'wall' && original) c.drawImage(original, 0, 0, w, h);
      else if (key === 'paint' || key === 'helmet') {
        c.fillStyle =
          key === 'paint' ? team.primaryColor : team.teamId === 'ferrari' ? '#e32626' : team.accentColor;
        c.fillRect(0, 0, w, h);
      } else {
        c.scale(w / 1000, h / 400);
        printPanel(c, key, team, original);
      }
      c.restore();
    }
    const texture = new T.CanvasTexture(canvas);
    texture.flipY = false;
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
  private ink = new T.Color();
  private travel = 0;
  private broken = false;
  private detail = 1;
  private stop = 0;
  private spent: T.Mesh[] = [];
  service(progress: number, detail: number) {
    this.stop = progress;
    this.detail = detail;
  }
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
    this.setTireCompoundVisuals('medium');
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.tyreInk = { value: this.ink };
      const [x, y, w, h] = tiles.wall;
      shader.fragmentShader =
        'uniform vec3 tyreInk;\n' +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          `
        #include <map_fragment>
        vec2 atlasPx=vMapUv*1024.0;
        if(atlasPx.x>${x}.0 && atlasPx.x<${x + w}.0 && atlasPx.y>${y}.0 && atlasPx.y<${y + h}.0){
          float ink=smoothstep(.042,.30,diffuseColor.g-diffuseColor.b);
          diffuseColor.rgb=mix(diffuseColor.rgb,tyreInk*diffuseColor.r,ink);
        }`
        );
    };
    for (const [id, part] of template.parts) {
      const mesh = new T.Mesh(part.geometry, id === 'lamp' ? this.lamp : this.material);
      mesh.position.copy(part.origin);
      mesh.castShadow = id === 'shell' || id.startsWith('wheel');
      mesh.receiveShadow = id === 'shell';
      (id === 'lamp' || id === 'flap' ? this.moving : this.detailed).add(mesh);
      this.meshes[id] = mesh;
    }
    for (let i = 0; i < 4; i++) {
      const spare = this.meshes['wheel' + i].clone();
      spare.visible = spare.castShadow = false;
      this.detailed.add(spare);
      this.spent.push(spare);
    }
    this.far = new T.Mesh(template.distant, this.material);
    this.mid = new T.Mesh(template.middle, this.material);
    this.mid.visible = this.far.visible = false;
    this.contactShadowMesh = template.source.contactShadowMesh!.clone();
    this.contactShadowMesh.geometry = this.contactShadowMesh.geometry.clone();
    this.group.add(this.detailed, this.moving, this.mid, this.far, this.contactShadowMesh);
  }

  setTireCompoundVisuals(compound: TireCompoundType) {
    this.ink.setHex(TIRE_COMPOUNDS[compound].stripeColorHex);
  }
  setDRS(open: boolean, dt = 0.016) {
    this.travel = T.MathUtils.clamp(this.travel + (open ? 5 : -7.5) * dt, 0, 1);
    this.meshes.flap.rotation.x = -0.287 * T.MathUtils.smoothstep(this.travel, 0, 1);
  }
  // Race control can retire this driver immediately. Keep the attached
  // meshes intact until the replay reaches the corresponding fracture.
  private impactTime?: number;
  setImpactTime(seconds?: number, damage?: DamageState, rotation?: number) {
    this.impactTime = seconds;
    if (rotation !== undefined) {
      for (let i = 0; i < 4; i++) this.meshes['wheel' + i].rotation.x = rotation;
    }
    if (damage) this.damage(damage);
  }
  repairWingVisuals() {
    this.impactTime = undefined;
    for (const mesh of Object.values(this.meshes)) mesh.visible = true;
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
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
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
    const t = this.impactTime ?? Infinity;
    if (t >= FRACTURE_TIME.endplate) {
      if (left || l > 0.35 || d.endplateLeftDetached) this.detach('fw_endplate_l');
      if (right || r > 0.35 || d.endplateRightDetached) this.detach('fw_endplate_r');
    }
    if (t >= FRACTURE_TIME.flap) {
      if (left || l > 0.55 || d.frontWingLeftUpperFlapDetached) this.detach('fw_upper_l');
      if (right || r > 0.55 || d.frontWingRightUpperFlapDetached) this.detach('fw_upper_r');
      if (d.rearWingLeftDetached) this.detach('rw_endplate_l');
      if (d.rearWingRightDetached) this.detach('rw_endplate_r');
    }
    if (t >= FRACTURE_TIME.main) {
      if (left) this.detach('fw_main_l');
      if (right) this.detach('fw_main_r');
    }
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
    const radius = this.stop > 0 ? 48 : (this.broken ? 46 : 26) * this.detail;
    this.detailed.visible = distance < radius + (this.detailed.visible ? 2 : -2);
    this.mid.visible = !this.detailed.visible && distance < 54 * this.detail + (this.mid.visible ? 4 : -4);
    this.moving.visible = this.detailed.visible || this.mid.visible;
    this.far.visible = !this.moving.visible;
    this.group.visible = distance < 600;
    if (!this.group.visible) return;
    const cast = distance < 18 * this.detail;
    this.meshes.shell.castShadow = cast;
    this.contactShadowMesh.visible = distance < 165;
    this.lamp.emissiveIntensity = brake > 0.08 ? 3 : 0.35;
    if (!this.detailed.visible) return;
    for (let i = 0; i < 4; i++) {
      const id = 'wheel' + i,
        w = this.meshes[id];
      w.castShadow = cast;
      const origin = this.template.parts.get(id)!.origin;
      const hub = this.meshes['hub' + i];
      const spent = this.spent[i];
      spent.visible = this.stop > 0 && this.stop < 0.96;
      w.position.copy(origin);
      if (this.stop) {
        const off = wheelExchange(this.stop, i, true),
          on = wheelExchange(this.stop, i, false);
        const sign = Math.sign(origin.x);
        spent.position.set(origin.x + sign * off.out, origin.y - off.drop, origin.z + off.along);
        spent.rotation.x = rotations[i];
        w.position.set(origin.x + sign * on.out, origin.y - on.drop, origin.z + on.along);
        hub.position.y = origin.y;
      } else {
        w.position.y += (suspension?.[i] ?? 0) - (punctures?.[i] ? 0.07 : 0);
        hub.position.y = w.position.y;
      }
      hub.rotation.y = i < 2 ? steer : 0;
      w.rotation.set(rotations[i], i < 2 ? steer : 0, 0, 'YXZ');
    }
  }
  dispose() {
    this.contactShadowMesh.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
    this.lamp.dispose();
  }
}
