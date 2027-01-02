import * as T from 'three';
import { canvasMap, seeded } from '../barcelona/BarcelonaMaterials';

// One alpha-tested atlas. The bent palm leaves and crossed tree cards cast
// cut-out shadows with the standard depth material, including on mobile.
export function canopyMaterial() {
  const rand = seeded(1814);
  const map =
    typeof document === 'undefined'
      ? null
      : canvasMap(1024, 512, (c) => {
          // Six hundred individual strokes per frond would be prohibitive in mesh
          // form. Paint the pinnae along a central rib in the lower half instead.
          c.save();
          c.translate(0, 384);
          for (const side of [-1, 1]) {
            for (let i = 0; i < 96; i++) {
              const x = 12 + i * 9.5 + rand() * 6;
              const span = side * (78 + rand() * 42);
              const sweep = 35 + rand() * 58;
              c.fillStyle = ['#a0b277', '#a9bd7a', '#f7f4aa', '#d4e593'][i % 4];
              c.beginPath();
              c.moveTo(x, 0);
              c.quadraticCurveTo(x + 10, span * 0.57, x + sweep, span);
              c.quadraticCurveTo(x + 23, span * 0.57, x + 14, 0);
              c.fill();
              c.strokeStyle = '#ffffff41';
              c.beginPath();
              c.moveTo(x + 6, 0);
              c.lineTo(x + sweep, span);
              c.stroke();
            }
          }
          c.fillStyle = '#ffec94';
          c.beginPath();
          c.moveTo(1, -8);
          c.lineTo(1022, 0);
          c.lineTo(1, 8);
          c.fill();
          c.restore();

          function branch(x: number, y: number, u: number, v: number, w: number) {
            c.strokeStyle = '#776452';
            c.lineWidth = w;
            c.beginPath();
            c.moveTo(x, y);
            c.lineTo(u, v);
            c.stroke();
          }
          function foliage(x: number, y: number, w: number, h: number, n: number, flowers = false) {
            for (let j = 0; j < n; j++) {
              const a = rand() * Math.PI * 2,
                r = Math.sqrt(rand());
              const dx = r * Math.sin(a),
                dy = r * Math.cos(a);
              const shades = ['#3c512c', '#597338', '#758b49', '#97aa52', '#bec56b'];
              const tone = Math.max(0, Math.min(4, Math.floor(1.35 + rand() * 2.2 - dy * 1.3 - dx * 0.4)));
              c.fillStyle = flowers && rand() < 0.22 ? '#ed4a66' : shades[tone];
              c.fillRect(x + dx * w, y + dy * h, 2 + rand() * 6, 1 + rand() * 4);
            }
          }
          // Umbrella pines have exposed, branching trunks under flat crowns.
          branch(245, 254, 254, 87, 10);
          for (let i = 0; i < 12; i++) {
            const x = 64 + i * 34,
              y = 49 + Math.abs(i - 6) * 11 + rand() * 18;
            branch(250, 160 + rand() * 23, x, y, 4.7);
            foliage(x, y, 54, 30, 640);
          }
          for (let i = 0; i < 12; i++) foliage(632, 33 + i * 14, 10 + Math.sin(i * 0.22) * 74, 25, 360);
          foliage(892, 173, 111, 75, 4100, true);
        });
  if (map) {
    map.anisotropy = 2;
    map.wrapS = map.wrapT = T.ClampToEdgeWrapping;
  }
  return new T.MeshLambertMaterial({ map, side: T.DoubleSide, alphaTest: 0.32, vertexColors: true });
}

// Continuous, periodic multi-scale noise for rock strata and scrub. The
// height field itself stays intact so roads still meet all surveyed edges.
export function terraceMaterial() {
  const rand = seeded(471);
  const n = 256,
    data = new Uint8Array(n * n * 4);
  const octaves = [4, 8, 16, 32, 64, 128, 256].map((size) => ({
    size,
    values: Float32Array.from({ length: size * size }, () => rand() - 0.5),
  }));
  function mix(a: number, b: number, t: number) {
    return a + (b - a) * t;
  }
  for (let i = 0; i < n * n; i++) {
    let stone = 0;
    for (const { size, values } of octaves) {
      const x = ((i % n) * size) / n,
        y = (Math.floor(i / n) * size) / n;
      const a = Math.floor(x),
        b = Math.floor(y),
        u = (a + 1) % size,
        v = (b + 1) % size;
      const top = mix(values[b * size + a], values[b * size + u], x - a);
      const bottom = mix(values[v * size + a], values[v * size + u], x - a);
      stone += mix(top, bottom, y - b);
    }
    const value = T.MathUtils.clamp(203 + stone * 44, 90, 255);
    data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = value;
    data[4 * i + 3] = 255;
  }
  const map = new T.DataTexture(data, n, n);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.generateMipmaps = true;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return new T.MeshLambertMaterial({ map, vertexColors: true, side: T.DoubleSide });
}
