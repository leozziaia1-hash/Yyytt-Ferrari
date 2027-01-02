import * as T from 'three';
import { blocks } from './MonacoBlocks';
import { LAP_LENGTH, sampleTrack, TUNNEL_START, TUNNEL_END, TUNNEL_BAYS } from './MonacoLayout';

// Solar disc in the project's 2048 x 1024 Kloofendal equirectangular HDR.
// Rotate the visible sky and specular environment together, preserving altitude.
const azimuth = Math.atan2(-64, -68);
const altitude = Math.PI * (0.5 - 239.5 / 1024);
export const SUN = new T.Vector3(
  Math.cos(azimuth) * Math.cos(altitude),
  Math.sin(altitude),
  Math.sin(azimuth) * Math.cos(altitude)
);
export const SKY_YAW = 2 * Math.PI * (1218.5 / 2048 - 0.5) - azimuth;

const size = 1536,
  rows = 1024,
  columns = 128;
const originX = -530,
  originZ = -430;

// One metre cells. Rasterise the actual projected building rings once, not
// their AABBs (a single block can contain several streets and a courtyard).
function roofHeights() {
  const heights = new Uint8Array(size * size);
  function polygon(row: number[]) {
    const [id, base, floors] = row;
    const h = Math.min(255, Math.round(base + floors * ([2, 3, 4, 6].includes(id) ? 3.95 : 3.1)));
    let first = size,
      last = 0;
    for (let j = 5; j < row.length; j += 2) {
      first = Math.min(first, Math.floor(row[j] - originZ));
      last = Math.max(last, Math.ceil(row[j] - originZ));
    }
    const intersections: number[] = [];
    for (let k = Math.max(0, first); k < Math.min(last, size); k++) {
      const z = k + originZ + 0.5;
      intersections.length = 0;
      for (let i = 4, j = row.length - 2; i < row.length; j = i, i += 2) {
        const a = row[i + 1],
          b = row[j + 1];
        if (a > z === b > z) continue;
        intersections.push(Math.round(row[i] + ((row[j] - row[i]) * (z - a)) / (b - a) - originX));
      }
      intersections.sort((a, b) => a - b);
      for (let i = 1; i < intersections.length; i += 2) {
        const x0 = Math.max(0, intersections[i - 1]),
          x1 = Math.min(size, intersections[i]);
        for (let x = x0; x < x1; x++) heights[k * size + x] = Math.max(heights[k * size + x], h);
      }
    }
  }
  for (const block of blocks) polygon(block);
  polygon([0, 0, 3, 0, -55, -121, 42, -121, 42, -116, -55, -116]);
  return heights;
}

// A cylindrical horizon probe every 3.26 m. RG = sine of the roof angle and
// logarithmic distance, BA = sky view factor and visibility of the solar disc.
// Both axes wrap. A single filtered lookup interpolates direction and distance
// along the lap. This avoids six scene renders per reflective vehicle.
export function bakeHorizon() {
  const grid = roofHeights(),
    pixels = new Uint8Array(rows * columns * 4);
  const rayX = new Float32Array(columns),
    rayZ = new Float32Array(columns);
  for (let i = 0; i < columns; i++) {
    const a = ((i + 0.5) * Math.PI * 2) / columns;
    rayX[i] = Math.cos(a);
    rayZ[i] = Math.sin(a);
  }
  const sunIndex = Math.floor((azimuth / (2 * Math.PI) + 1) * columns);
  for (let row = 0; row < rows; row++) {
    const p = sampleTrack(((row + 0.5) * LAP_LENGTH) / rows),
      x = p.x - originX,
      z = p.z - originZ;
    let openness = 0,
      sunlight = 0;
    const offset = row * columns * 4;
    for (let i = 0; i < columns; i++) {
      const dx = rayX[i],
        dz = rayZ[i];
      let slope = 0,
        dist = 180;
      for (let d = 5; d < 180; d += d < 36 ? 1.5 : d < 82 ? 3 : 6) {
        const j = Math.floor(x + d * dx) + Math.floor(z + d * dz) * size;
        const rise = grid[j] - p.y - 1.1;
        if (rise > d * slope) {
          slope = rise / d;
          dist = d;
        }
      }
      const vertical = slope / Math.sqrt(1 + slope * slope);
      const index = offset + i * 4;
      pixels[index] = Math.round(255 * vertical);
      pixels[index + 1] = Math.round((255 * Math.log2(dist)) / 8);
      openness += 1 - vertical * vertical;
      if (Math.abs(i - sunIndex) <= 1) sunlight += T.MathUtils.smoothstep(SUN.y - vertical, -0.024, 0.024);
    }
    for (let i = offset; i < offset + columns * 4; i += 4) {
      pixels[i + 2] = Math.round((openness * 255) / columns);
      pixels[i + 3] = Math.round((sunlight * 255) / 3);
    }
  }
  return pixels;
}

export class MonacoLightField {
  readonly data = bakeHorizon();
  readonly map = new T.DataTexture(this.data, columns, rows);
  constructor() {
    this.map.name = 'Monte-Carlo · ciel visible et horizon';
    this.map.wrapS = this.map.wrapT = T.RepeatWrapping;
    this.map.magFilter = this.map.minFilter = T.LinearFilter;
    this.map.needsUpdate = true;
  }
  read(s: number, channel: 2 | 3) {
    const x = (s * rows) / LAP_LENGTH - 0.5,
      lo = Math.floor(x);
    const a = (lo + rows) % rows,
      b = (a + 1) % rows;
    return (
      T.MathUtils.lerp(this.data[a * columns * 4 + channel], this.data[b * columns * 4 + channel], x - lo) /
      255
    );
  }
  dispose() {
    this.map.dispose();
  }
}

export function galleryOpen(i: number) {
  return (i >= 5 && i < 15) || (i >= 24 && i < 57) || (i >= 66 && i < 74);
}
export const bayLength = (TUNNEL_END - TUNNEL_START) / TUNNEL_BAYS;
export const tunnelLighting = /* glsl */ `
 float mcBays(float s){return (s-${TUNNEL_START}.0)/${bayLength.toFixed(7)};}
 float mcRoof(float s){
   return smoothstep(${TUNNEL_START - 3}.0,${TUNNEL_START + 7}.0,s)*(1.-smoothstep(${TUNNEL_END - 8}.0,${TUNNEL_END + 3}.0,s));
 }
 float mcWindows(float bay){
    return max(max(step(5.,bay)-step(15.,bay),step(24.,bay)-step(57.,bay)),step(66.,bay)-step(74.,bay));
 }
`;
