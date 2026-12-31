import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type Point = [number, number, number];
export type Surface = (u: number, v: number) => Point;
export const { lerp: mix, smoothstep: smooth } = T.MathUtils;
export const sides = [-1, 1];
export const teal = 0x00daca,
  alloy = 0xb6bfc9,
  black = 0x090c10;

export function texture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d');
  if (!c) return null;
  draw(c);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

export function finishes() {
  function coat(name: string, roughness: number, metalness: number) {
    const material = new T.MeshStandardMaterial({
      roughness,
      metalness,
      vertexColors: true,
      side: T.DoubleSide,
    });
    material.name = name;
    return material;
  }
  function led(name: string, color: number) {
    const material = new T.MeshBasicMaterial({
      color,
      toneMapped: false,
      side: T.DoubleSide,
      vertexColors: true,
    });
    material.name = name;
    return material;
  }
  const carbon = coat('Twill carbon', 0.36, 0.36);
  carbon.map = texture(64, 64, (c) => {
    for (let i = 0; i < 8; i++)
      for (let j = 0; j < 8; j++) {
        const warp = (i + j) % 4 < 2;
        const x = i * 8,
          y = j * 8;
        const g = c.createLinearGradient(x, y, x + (warp ? 8 : 0), y + (warp ? 0 : 8));
        g.addColorStop(0, '#101216');
        g.addColorStop(0.55, warp ? '#393d43' : '#242830');
        g.addColorStop(1, '#1b1e22');
        c.fillStyle = g;
        c.fillRect(x, y, 8, 8);
      }
  });
  if (carbon.map) carbon.map.wrapS = carbon.map.wrapT = T.RepeatWrapping;
  // Baked falloff keeps the beacon legible without extra scene lights or a bloom pass.
  const halo = texture(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [t, a] of [
      [0, 1],
      [0.32, 0.56],
      [0.65, 0.12],
      [1, 0],
    ])
      g.addColorStop(t, 'rgba(255,255,255,' + a + ')');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
  const glow = (name: string, color: number) => {
    const mat = new T.MeshBasicMaterial({
      map: halo,
      color,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      toneMapped: false,
    });
    mat.forceSinglePass = true;
    mat.name = name;
    return mat;
  };
  return {
    halo: halo ? [glow('Left beacon glow', 0xff8c10), glow('Right beacon glow', 0xff8c10)] : null,
    brakeGlow: halo ? glow('Brake glow', 0xff290a) : null,
    lacquer: coat('Iridium silver', 0.21, 0.63),
    trim: coat('Satin hardware', 0.36, 0.51),
    rubber: coat('Tyres and seals', 0.76, 0.01),
    glass: coat('Solar glass', 0.092, 0.48),
    carbon,
    head: led('Daylight LED', 0xf3fcff),
    tail: led('Tail light', 0xf50c08),
    stop: led('Brake array', 0x400505),
    warning: [led('Amber left', 0xffad00), led('Amber right', 0xffad00)],
  };
}
export type Finishes = ReturnType<typeof finishes>;

// Batch each finish into one draw per moving assembly. Generate vertex colours
// before merging so fasteners, seams and contrasting trim need no extra draws.
export class Batch {
  private bins = new Map<T.Material, T.BufferGeometry[]>();
  add(mat: T.Material, g: T.BufferGeometry, tint = 0xffffff) {
    const pos = g.getAttribute('position');
    if (!g.getAttribute('color')) {
      const data = new Float32Array(pos.count * 3),
        color = new T.Color(tint);
      for (let i = 0; i < pos.count; i++) color.toArray(data, i * 3);
      g.setAttribute('color', new T.BufferAttribute(data, 3));
    }
    if (!g.getAttribute('uv') || mat.name === 'Twill carbon') {
      const uv = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        uv[i * 2] = (pos.getX(i) + pos.getY(i) * 0.81) * 13;
        uv[i * 2 + 1] = (pos.getZ(i) + pos.getY(i) * 0.64) * 13;
      }
      g.setAttribute('uv', new T.BufferAttribute(uv, 2));
    }
    if (!g.index) g.setIndex(Array.from({ length: pos.count }, (_, i) => i));
    if (!this.bins.has(mat)) this.bins.set(mat, []);
    this.bins.get(mat)!.push(g);
    return g;
  }
  patch(
    mat: T.Material,
    n: number,
    m: number,
    fn: Surface,
    tint: number | ((u: number, v: number) => T.Color) = 0xffffff
  ) {
    const p = [],
      uv = [],
      tri = [],
      colors = [];
    for (let j = 0; j <= m; j++)
      for (let i = 0; i <= n; i++) {
        const u = i / n,
          v = j / m;
        p.push(...fn(u, v));
        uv.push(u, v);
        if (typeof tint === 'function') colors.push(...tint(u, v).toArray());
        if (i && j) {
          const k = j * (n + 1) + i;
          tri.push(k - n - 2, k - n - 1, k, k - n - 2, k, k - 1);
        }
      }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    if (colors.length) g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(tri);
    g.computeVertexNormals();
    return this.add(mat, g, typeof tint === 'number' ? tint : undefined);
  }
  box(mat: T.Material, size: Point, pos: Point, color = 0xffffff, angles: Point = [0, 0, 0]) {
    const g = new T.BoxGeometry(...size);
    g.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(...angles, 'YXZ')));
    this.add(mat, g.translate(...pos), color);
  }
  rod(mat: T.Material, a: Point, b: Point, r: number, tint = 0xffffff, segments = 8, end = r) {
    const axis = new T.Vector3(...b).sub(new T.Vector3(...a));
    const g = new T.CylinderGeometry(end, r, axis.length(), segments);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), axis.normalize()));
    this.add(mat, g.translate(...(a.map((v, i) => (v + b[i]) / 2) as Point)), tint);
  }
  pipe(mat: T.Material, path: Point[], r: number, tint = 0xffffff, closed = false, steps = path.length * 2) {
    const curve = new T.CatmullRomCurve3(
      path.map((p) => new T.Vector3(...p)),
      closed
    );
    this.add(mat, new T.TubeGeometry(curve, steps, r, 5, closed), tint);
  }
  // Extruded profile in XY, with a small machined edge.
  profile(mat: T.Material, points: number[][], z: number, depth: number, tint = 0xffffff, bevel = 0.004) {
    const shape = new T.Shape(points.map((p) => new T.Vector2(p[0], p[1])));
    const g = new T.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel > 0,
      bevelSize: bevel,
      bevelThickness: bevel,
      bevelSegments: 1,
    });
    return this.add(mat, g.translate(0, 0, z), tint);
  }
  flush(parent: T.Group) {
    for (const [mat, pieces] of this.bins) {
      const combined = mergeGeometries(pieces);
      if (!combined) throw new Error('Invalid safety car mesh ' + mat.name);
      // Bend the complete nose, including the LED strips, ducts and
      // splitter, so their seams follow the same swept front section.
      const pos = combined.attributes.position;
      let bent = false;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i),
          y = pos.getY(i),
          z = pos.getZ(i);
        if (z < 1.78) continue;
        bent = true;
        const t = smooth(z, 1.78, 2.31);
        pos.setXYZ(
          i,
          x,
          y - t * 0.049 * smooth(y, 0.16, 0.53),
          z - t * (0.205 * x * x + 0.119 * smooth(y, 0.15, 0.65))
        );
      }
      if (bent) combined.computeVertexNormals();
      const mesh = new T.Mesh(combined, mat);
      mesh.name = mat.name;
      mesh.castShadow = mat instanceof T.MeshStandardMaterial;
      mesh.receiveShadow = mesh.castShadow;
      parent.add(mesh);
      for (const g of pieces) g.dispose();
    }
    this.bins.clear();
  }
}
