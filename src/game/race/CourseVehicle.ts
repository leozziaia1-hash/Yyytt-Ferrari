import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Cross sections of the body and greenhouse, from diffuser to front splitter.
function coachwork(sections: number[][]) {
  const p: number[] = [],
    tri: number[] = [];
  for (const [z, w, b, h, roof] of sections) {
    const i = p.length / 3;
    for (const [x, y] of [
      [-w * 0.89, b],
      [-w, h * 0.64 + b * 0.36],
      [-w * 0.94, h - 0.05],
      [-roof, h],
      [0, h + 0.016],
      [roof, h],
      [w * 0.94, h - 0.05],
      [w, h * 0.64 + b * 0.36],
      [w * 0.89, b],
    ]) {
      p.push(x, y, z);
    }
    if (i)
      for (let k = 0; k < 9; k++) {
        const a = i + k,
          b = i + ((k + 1) % 9);
        tri.push(a - 9, a, b, b, b - 9, a - 9);
      }
  }
  for (let k = 1; k < 8; k++) {
    const end = p.length / 3 - 9;
    tri.push(0, k, k + 1, end, end + k + 1, end + k);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  geo.setIndex(tri);
  geo.computeVertexNormals();
  return geo;
}

export function buildCourseVehicle() {
  const root = new T.Group();
  const paint = new T.MeshStandardMaterial({
    color: 0xe32a15,
    metalness: 0.45,
    roughness: 0.22,
    side: T.DoubleSide,
  });
  const black = new T.MeshStandardMaterial({ color: 0x101419, roughness: 0.41 });
  const silver = new T.MeshStandardMaterial({ color: 0xe2e4e6, metalness: 0.58, roughness: 0.25 });
  const glass = new T.MeshStandardMaterial({
    color: 0x142334,
    metalness: 0.64,
    roughness: 0.12,
    side: T.DoubleSide,
  });
  const tail = new T.MeshBasicMaterial({ color: 0xff2112, toneMapped: false });
  const head = new T.MeshBasicMaterial({ color: 0xeeffff, toneMapped: false });
  const flashes = [0, 1].map(() => new T.MeshBasicMaterial({ color: 0xffb200, toneMapped: false }));
  const wheels: T.Group[] = [];
  const batches = new Map<T.Material, T.BufferGeometry[]>();
  function panel(
    mat: T.Material,
    w: number,
    h: number,
    l: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    rz = 0
  ) {
    const geo = new T.BoxGeometry(w, h, l).rotateX(rx).rotateZ(rz).translate(x, y, z);
    if (!batches.has(mat)) batches.set(mat, []);
    batches.get(mat)!.push(geo);
  }
  root.add(
    new T.Mesh(
      coachwork([
        [-2.32, 0.83, 0.26, 0.81, 0.62],
        [-2.08, 0.97, 0.15, 0.94, 0.71],
        [-1.44, 1, 0.16, 1, 0.77],
        [-0.92, 0.94, 0.17, 0.92, 0.72],
        [0.23, 0.91, 0.16, 0.87, 0.71],
        [1.37, 0.99, 0.14, 0.86, 0.61],
        [1.9, 0.97, 0.15, 0.73, 0.68],
        [2.34, 0.83, 0.14, 0.53, 0.58],
      ]),
      paint
    )
  );
  root.add(
    new T.Mesh(
      coachwork([
        [-1.7, 0.74, 0.85, 0.98, 0.46],
        [-0.91, 0.78, 0.85, 1.29, 0.5],
        [-0.48, 0.8, 0.83, 1.34, 0.56],
        [0.1, 0.8, 0.84, 1.32, 0.55],
        [0.98, 0.77, 0.8, 0.87, 0.62],
      ]),
      glass
    )
  );
  panel(paint, 1.19, 0.042, 0.86, 0, 1.34, -0.32);
  panel(black, 1.15, 0.06, 0.22, 0, 1.395, -0.23);
  panel(black, 1.89, 0.065, 0.31, 0, 1.102, -2.16, -0.08);
  panel(black, 1.86, 0.072, 0.46, 0, 0.127, 2.18);
  panel(black, 1.75, 0.22, 0.21, 0, 0.212, -2.24);
  panel(black, 1.15, 0.26, 0.06, 0, 0.32, 2.355);
  panel(silver, 1.17, 0.019, 0.052, 0, 0.47, 2.362);
  for (let j = -9; j <= 9; j++) panel(silver, 0.009, 0.21, 0.028, j * 0.058, 0.32, 2.391);
  for (const k of [-1, 1]) {
    panel(black, 0.047, 0.29, 0.12, 0.57 * k, 0.966, -2.13, -0.24);
    panel(black, 0.038, 0.16, 0.34, 0.94 * k, 1.09, -2.16);
    panel(silver, 0.045, 0.089, 2.1, 0.918 * k, 0.54, 0, 0, 0.04 * k);
    panel(black, 0.085, 0.11, 2.14, 0.904 * k, 0.18, 0);
    panel(black, 0.24, 0.1, 0.16, 1 * k, 0.933, 0.53);
    panel(paint, 0.047, 0.44, 0.066, 0.717 * k, 1.11, -0.45, 0, k * 0.46);
    panel(silver, 0.075, 0.014, 1.14, k * 0.26, 0.821, 1.48, 0.15);
    panel(black, 0.405, 0.091, 0.156, 0.716 * k, 0.563, 2.184, 0.4, k * 0.15);
    panel(head, 0.37, 0.055, 0.14, 0.725 * k, 0.57, 2.19, 0.4, k * 0.15);
    panel(black, 0.38, 0.16, 0.16, 0.749 * k, 0.31, 2.31);
    panel(tail, 0.65, 0.076, 0.093, 0.51 * k, 0.704, -2.31, 0, k * 0.06);
    panel(black, 0.19, 0.082, 0.08, k * 0.58, 0.22, -2.366);
    panel(flashes[k === 1 ? 0 : 1], 0.135, 0.045, 0.032, 0.712 * k, 0.417, 2.402);
    panel(flashes[k === 1 ? 1 : 0], 0.17, 0.053, 0.027, 0.49 * k, 0.64, -2.34);
    panel(black, 0.04, 0.038, 0.15, 0.934 * k, 0.81, -0.32);
    for (const z of [-2.006, -1.8, -1.594]) {
      panel(black, 0.066, 0.026, 0.148, k * 0.827, 0.948, z, -0.038);
    }
    for (let i = 0; i < 5; i++) {
      panel(flashes[k === 1 ? 0 : 1], 0.086, 0.092, 0.166, k * (0.104 + 0.099 * i), 1.46, -0.23);
      panel(black, 0.024, 0.115, 0.22, k * (0.09 + 0.19 * i), 0.133, -2.3);
    }
    for (const f of [-1, 1]) {
      const wheel = new T.Group();
      wheel.position.set(k * 0.918, 0.366, 1.446 * f);
      const tyre = new T.Mesh(new T.CylinderGeometry(0.364, 0.364, 0.28, 32).rotateZ(Math.PI / 2), black);
      const outer = new T.Mesh(new T.TorusGeometry(0.252, 0.018, 8, 36).rotateY(Math.PI / 2), silver);
      outer.position.x = 0.146 * k;
      const spokes = [];
      for (let j = 0; j < 10; j++)
        spokes.push(
          new T.BoxGeometry(0.012, 0.036, 0.23).translate(0.149 * k, 0, 0.125).rotateX(0.628318 * j)
        );
      const disc = new T.Mesh(new T.CylinderGeometry(0.206, 0.206, 0.025, 24).rotateZ(Math.PI / 2), black);
      disc.position.x = k * 0.142;
      const hub = new T.Mesh(new T.CylinderGeometry(0.065, 0.065, 0.05, 12).rotateZ(Math.PI / 2), silver);
      hub.position.x = k * 0.151;
      wheel.add(tyre, outer, disc, hub, new T.Mesh(mergeGeometries(spokes)!, silver));
      wheels.push(wheel);
      root.add(wheel);
    }
  }
  for (const [mat, parts] of batches) root.add(new T.Mesh(mergeGeometries(parts)!, mat));
  const label = new T.MeshBasicMaterial({ color: 0xffffff });
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 144;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#11151c';
    c.fillRect(0, 0, 768, 144);
    c.fillStyle = '#ffbf17';
    c.fillRect(0, 127, 768, 12);
    c.fillStyle = '#fff';
    c.textAlign = 'center';
    c.font = 'italic 900 101px Arial';
    c.fillText('SAFETY CAR', 384, 100, 710);
    const texture = new T.CanvasTexture(canvas);
    texture.colorSpace = T.SRGBColorSpace;
    label.map = texture;
  }
  const rear = new T.Mesh(new T.PlaneGeometry(1.21, 0.224), label);
  rear.position.set(0, 0.492, -2.33);
  rear.rotation.y = Math.PI;
  root.add(rear);
  for (const sign of [-1, 1]) {
    const side = rear.clone();
    side.position.set(sign * 0.949, 0.67, 0);
    side.rotation.y = (sign * Math.PI) / 2;
    root.add(side);
  }
  const shade = new T.Mesh(
    new T.PlaneGeometry(2.06, 4.65).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.57, depthWrite: false })
  );
  shade.position.y = 0.018;
  root.add(shade);
  const finish = new Map<T.Material, number>();
  root.traverse((m) => {
    if (!(m instanceof T.Mesh)) return;
    if (m !== shade) {
      m.castShadow = true;
      m.material.alphaHash = true;
    }
    finish.set(m.material, m.material.opacity);
  });
  return {
    root,
    update(time: number, dist: number, off: boolean, opacity = 1, steer = 0) {
      // Dither only during the last moments of the exit. Retain depth testing.
      for (const [m, base] of finish) {
        m.opacity = base * opacity;
      }
      for (let i = 0; i < 2; i++)
        flashes[i].color.setHex(
          !off && ((time * 4) % 2 | 0) === i && (time * 12) % 1 < 0.68 ? 0xffcb32 : 0x643300
        );
      for (const wheel of wheels)
        wheel.rotation.set(dist / 0.364, wheel.position.z > 0 ? steer : 0, 0, 'YXZ');
    },
  };
}
