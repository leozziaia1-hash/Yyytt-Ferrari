import * as THREE from 'three';
import { seeded } from './BarcelonaMaterials';

// Rasterise overlapping ellipsoids on a periodic height field. Albedo,
// contact shading and the tangent-space normals all use the same grains.
export function gravelMaterial() {
  const size = 1024,
    mask = size - 1,
    n = size * size;
  const rand = seeded(1747);
  const height = new Float32Array(n);
  const color = new Uint8ClampedArray(n * 4);
  const normals = new Uint8Array(n * 4);
  const palette = [
    [182, 152, 119],
    [213, 192, 160],
    [169, 148, 127],
    [216, 205, 182],
    [155, 125, 97],
    [127, 122, 114],
    [191, 170, 143],
    [101, 88, 78],
  ];
  for (let k = 0; k < 47500; k++) {
    const x = rand() * size,
      y = rand() * size,
      angle = rand() * Math.PI;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const radius = 1.65 + 6.7 * rand() ** 2,
      ratio = 1 + 0.83 * rand();
    const [r, g, b] = palette[Math.floor(rand() * palette.length)];
    const light = 0.81 + rand() * 0.32;
    const top = 1 + rand() * 1.8;
    for (let j = Math.floor(y - radius); j <= y + radius; j++) {
      for (let i = Math.floor(x - radius); i <= x + radius; i++) {
        const u = (i - x) * c + (j - y) * s,
          v = ((i - x) * s - (j - y) * c) * ratio;
        const d = 1 - (u * u + v * v) / (radius * radius);
        if (d <= 0) continue;
        const idx = (j & mask) * size + (i & mask);
        const h = top + radius * 0.58 * Math.sqrt(d);
        if (h <= height[idx]) continue;
        height[idx] = h;
        color[4 * idx] = r * light;
        color[4 * idx + 1] = g * light;
        color[4 * idx + 2] = b * light;
      }
    }
  }
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const i = row + x,
        j = 4 * i;
      const dx = height[row + ((x - 1) & mask)] - height[row + ((x + 1) & mask)];
      const dy = height[(i - size) & (n - 1)] - height[(i + size) & (n - 1)];
      const scale = 127 / Math.sqrt(dx * dx + dy * dy + 6.25);
      normals[j] = 128 + dx * scale;
      normals[j + 1] = 128 + dy * scale;
      normals[j + 2] = 128 + 2.5 * scale;
      normals[j + 3] = 255;
      const groove = Math.cos(((y * 14 + 2.2 * Math.sin((x * 2 * Math.PI) / size)) * 2 * Math.PI) / size);
      const value = (0.72 + Math.min(0.32, height[i] * 0.063) + 0.13 * rand()) * (1 + 0.055 * groove);
      color[j] = (color[j] || 126) * value;
      color[j + 1] = (color[j + 1] || 105) * value;
      color[j + 2] = (color[j + 2] || 84) * value;
      color[j + 3] = 255;
    }
  }
  function texture(data: Uint8Array, srgb: boolean) {
    const tex = new THREE.DataTexture(data, size, size);
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = tex.needsUpdate = true;
    return tex;
  }
  return new THREE.MeshStandardMaterial({
    color: 0xf7ebdb,
    map: texture(new Uint8Array(color.buffer), true),
    normalMap: texture(normals, false),
    normalScale: new THREE.Vector2(0.82, 0.82),
    roughness: 0.96,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
}
