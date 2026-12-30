import * as THREE from 'three';
import { LAP_LENGTH, type TrackSample } from './BarcelonaLayout';

export function at(p: TrackSample, w: number, h = 0) {
  return new THREE.Vector3(p.x - w * p.dz, p.y + h, p.z + w * p.dx);
}
const rgb = new THREE.Color();
export class Ribbon {
  private pos: number[] = [];
  private uv: number[] = [];
  private rgb: number[] = [];
  private line: number[] = [];
  private indices: number[] = [];
  constructor(
    readonly mat: THREE.Material,
    readonly name: string
  ) {}
  private vertex(v: THREE.Vector3, u: number, t: number, c: number, line?: number) {
    this.pos.push(v.x, v.y, v.z);
    this.uv.push(u, t);
    rgb.setHex(c);
    this.rgb.push(rgb.r, rgb.g, rgb.b);
    if (line !== undefined) this.line.push(line);
  }
  quad(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    color: number,
    u = 0,
    v = 1,
    low = 0,
    high = 1,
    secondColor = color
  ) {
    const i = this.pos.length / 3;
    this.vertex(a, u, low, color);
    this.vertex(b, u, high, secondColor);
    this.vertex(c, v, low, color);
    this.vertex(d, v, high, secondColor);
    this.indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
  }
  strip(
    a: TrackSample,
    b: TrackSample,
    x: number,
    y: number,
    color: number,
    h = 0,
    hh = h,
    x1 = x,
    y1 = y,
    scale = 5,
    other = color
  ) {
    this.quad(
      at(a, x, h),
      at(a, y, hh),
      at(b, x1, h),
      at(b, y1, hh),
      color,
      a.s / scale,
      (b.s + (b.s < a.s ? LAP_LENGTH : 0)) / scale,
      x / scale,
      y / scale,
      other
    );
  }
  surface(p: TrackSample, s: number, rubber: number) {
    const i = this.pos.length / 3;
    for (const w of [-p.halfWidth, p.halfWidth]) this.vertex(at(p, w), s / 7, w / 7, 0xffffff, rubber);
    if (i > 0) this.indices.push(i - 2, i - 1, i, i - 1, i + 1, i);
  }
  flush(group: THREE.Group, casts = false) {
    if (!this.pos.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.line.length) geo.setAttribute('lineOffset', new THREE.Float32BufferAttribute(this.line, 1));
    if (this.mat.vertexColors) geo.setAttribute('color', new THREE.Float32BufferAttribute(this.rgb, 3));
    geo.setIndex(this.indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, this.mat);
    mesh.name = this.name;
    mesh.receiveShadow = true;
    mesh.castShadow = casts;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    this.pos = [];
    this.indices = [];
    this.rgb = [];
    this.line = [];
    this.uv = [];
  }
}

export class Structure {
  private matrices: THREE.Matrix4[] = [];
  private colors: number[] = [];
  private temp = new THREE.Object3D();
  box(
    pos: THREE.Vector3,
    width: number,
    height: number,
    depth: number,
    yaw: number,
    color: number,
    pitch = 0,
    roll = 0
  ) {
    this.temp.position.copy(pos);
    this.temp.rotation.set(pitch, yaw, roll, 'YXZ');
    this.temp.scale.set(width, height, depth);
    this.temp.updateMatrix();
    this.matrices.push(this.temp.matrix.clone());
    this.colors.push(color);
  }
  beam(a: THREE.Vector3, b: THREE.Vector3, thickness: number, color: number) {
    this.temp.position.lerpVectors(a, b, 0.5);
    this.temp.scale.set(thickness, thickness, a.distanceTo(b));
    this.temp.lookAt(b);
    this.temp.updateMatrix();
    this.matrices.push(this.temp.matrix.clone());
    this.colors.push(color);
  }
  flush(group: THREE.Group, name: string, casts = true) {
    if (!this.matrices.length) return;
    const obj = new THREE.InstancedMesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial({ roughness: 0.72 }),
      this.matrices.length
    );
    this.matrices.forEach((m, i) => {
      obj.setMatrixAt(i, m);
      obj.setColorAt(i, rgb.setHex(this.colors[i]));
    });
    obj.name = name;
    obj.castShadow = casts;
    obj.receiveShadow = true;
    group.add(obj);
    this.matrices = [];
    this.colors = [];
  }
}
