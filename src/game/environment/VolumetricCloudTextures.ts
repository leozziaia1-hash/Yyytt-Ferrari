/**
 * VolumetricCloudTextures.ts
 * Seamless periodic procedural noise generators for Nubis-style
 * hyperrealistic volumetric clouds (Horizon Zero Dawn / RDR2 / GT7).
 *
 * Raw RGBA buffers are cached once at module scope so generating new
 * THREE.DataTexture instances is instant and safe to dispose independently.
 */

import * as THREE from 'three';

const DEFAULT_SIZE = 256;

let cachedWeatherData: { size: number; data: Uint8Array } | null = null;
let cachedDetailData: { size: number; data: Uint8Array } | null = null;

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  let n = (px * 374761393 + py * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function remap(v: number, inMin: number, inMax: number, outMin: number, outMax: number): number {
  const t = (v - inMin) / (inMax - inMin);
  return outMin + t * (outMax - outMin);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Tileable 2D gradient (Perlin-style) noise normalized roughly to [0, 1].
 */
function periodicGradientNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  const ux = fade(fx);
  const uy = fade(fy);

  const dotGrad = (cx: number, cy: number, dx: number, dy: number): number => {
    const angle = hash2Periodic(cx, cy, period, seed) * Math.PI * 2;
    return Math.cos(angle) * dx + Math.sin(angle) * dy;
  };

  const n00 = dotGrad(ix, iy, fx, fy);
  const n10 = dotGrad(ix + 1, iy, fx - 1, fy);
  const n01 = dotGrad(ix, iy + 1, fx, fy - 1);
  const n11 = dotGrad(ix + 1, iy + 1, fx - 1, fy - 1);

  return clamp01(lerp(lerp(n00, n10, ux), lerp(n01, n11, ux), uy) * 0.72 + 0.5);
}

/**
 * Tileable 2D cellular Worley noise returning inverted F1 (1 at cell centers, 0 at ridges).
 * Produces crisp cauliflower cumulus billows when combined in octaves.
 */
function periodicWorleyInverted(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);

  let minDistSq = 4.0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const jx = hash2Periodic(cx, cy, period, seed);
      const jy = hash2Periodic(cx, cy, period, seed + 17);
      const dx = cx + jx - x;
      const dy = cy + jy - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < minDistSq) minDistSq = d2;
    }
  }
  return clamp01(1.0 - Math.sqrt(minDistSq));
}

function periodicPerlinFbm(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += periodicGradientNoise(u, v, period, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

function periodicWorleyFbm(u: number, v: number, basePeriod: number, seed: number): number {
  const w0 = periodicWorleyInverted(u, v, basePeriod, seed);
  const w1 = periodicWorleyInverted(u, v, basePeriod * 2, seed + 13);
  const w2 = periodicWorleyInverted(u, v, basePeriod * 4, seed + 29);
  return clamp01(w0 * 0.625 + w1 * 0.25 + w2 * 0.125);
}

/**
 * Computes raw seamless 2D weather map RGBA bytes:
 *   R: cumulus macro coverage
 *   G: cloud vertical type (stratocumulus vs tall billowing cumulus congestus)
 *   B: local density boost / storminess variation
 *   A: high-altitude cirrus wispy fiber field
 */
export function buildCloudWeatherBytes(size: number = DEFAULT_SIZE): Uint8Array {
  if (cachedWeatherData && cachedWeatherData.size === size) {
    return cachedWeatherData.data;
  }

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Subtle domain warp for natural sweeping cloud streets
      const warpX = (periodicGradientNoise(u, v, 4, 101) - 0.5) * 0.14;
      const warpY = (periodicGradientNoise(u, v, 4, 211) - 0.5) * 0.14;
      const wu = u + warpX;
      const wv = v + warpY;

      const macroPerlin = periodicPerlinFbm(wu, wv, 3, 4, 7);
      const macroWorley = periodicWorleyInverted(wu, wv, 4, 43);
      const coverage = clamp01(remap(macroPerlin * 0.68 + macroWorley * 0.32, 0.24, 0.86, 0.0, 1.0));

      const typeField = smoothstep(
        0.22,
        0.82,
        periodicPerlinFbm(wu + 0.37, wv - 0.21, 4, 3, 61)
      );

      const densityField = clamp01(
        0.48 + 0.52 * periodicPerlinFbm(u - 0.19, v + 0.43, 5, 3, 97)
      );

      // Swept diagonal cirrus wisps with slight curl
      const cWarp = (periodicGradientNoise(u, v, 3, 151) - 0.5) * 0.16;
      const cu = u * 1.0 + cWarp;
      const cv = v * 1.0 - cWarp * 0.6;
      const cirrusBand = periodicPerlinFbm(cu, cv * 2.0, 4, 4, 193);
      const cirrusStreaks = periodicGradientNoise(cu * 2.0 + cv, cv * 3.0, 6, 227);
      const cirrus = clamp01(smoothstep(0.42, 0.84, cirrusBand * 0.65 + cirrusStreaks * 0.35));

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(coverage * 255);
      data[idx + 1] = Math.round(typeField * 255);
      data[idx + 2] = Math.round(densityField * 255);
      data[idx + 3] = Math.round(cirrus * 255);
    }
  }

  cachedWeatherData = { size, data };
  return data;
}

/**
 * Computes raw seamless 2D Perlin-Worley + multi-scale Worley erosion noise RGBA bytes:
 *   R: Perlin-Worley base billow (classic Nubis puffy core)
 *   G: Mid-frequency Worley FBM (secondary cauliflower lobes)
 *   B: High-frequency Worley FBM (fine ragged sunlit rim erosion)
 *   A: Soft wispy curl/shear noise for anvil & cirrus feathering
 */
export function buildCloudDetailBytes(size: number = DEFAULT_SIZE): Uint8Array {
  if (cachedDetailData && cachedDetailData.size === size) {
    return cachedDetailData.data;
  }

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      const perlin = periodicPerlinFbm(u, v, 4, 4, 307);
      const worleyLo = periodicWorleyFbm(u, v, 6, 353);
      // Dilate Perlin FBM with Worley FBM to get realistic rounded cloud turrets
      const perlinWorley = clamp01(remap(perlin, -(1.0 - worleyLo) * 0.45, 1.0, 0.0, 1.0));

      const worleyMid = periodicWorleyFbm(u, v, 8, 409);
      const worleyHi = periodicWorleyFbm(u, v, 16, 463);
      const wispCurl = periodicPerlinFbm(u + 0.13, v - 0.29, 8, 3, 521);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(perlinWorley * 255);
      data[idx + 1] = Math.round(worleyMid * 255);
      data[idx + 2] = Math.round(worleyHi * 255);
      data[idx + 3] = Math.round(wispCurl * 255);
    }
  }

  cachedDetailData = { size, data };
  return data;
}

function makeSeamlessDataTexture(data: Uint8Array, size: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function hash3Periodic(ix: number, iy: number, iz: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  const pz = ((iz % period) + period) % period;
  let n = (px * 374761393 + py * 668265263 + pz * 2147483647 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

const GRAD3: ReadonlyArray<[number, number, number]> = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

function periodicGradientNoise3D(
  u: number,
  v: number,
  w: number,
  period: number,
  seed: number
): number {
  const x = u * period;
  const y = v * period;
  const z = w * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;

  const ux = fade(fx);
  const uy = fade(fy);
  const uz = fade(fz);

  const gDot = (cx: number, cy: number, cz: number, dx: number, dy: number, dz: number): number => {
    const idx = Math.floor(hash3Periodic(cx, cy, cz, period, seed) * 12) % 12;
    const g = GRAD3[idx];
    return g[0] * dx + g[1] * dy + g[2] * dz;
  };

  const n000 = gDot(ix, iy, iz, fx, fy, fz);
  const n100 = gDot(ix + 1, iy, iz, fx - 1, fy, fz);
  const n010 = gDot(ix, iy + 1, iz, fx, fy - 1, fz);
  const n110 = gDot(ix + 1, iy + 1, iz, fx - 1, fy - 1, fz);
  const n001 = gDot(ix, iy, iz + 1, fx, fy, fz - 1);
  const n101 = gDot(ix + 1, iy, iz + 1, fx - 1, fy, fz - 1);
  const n011 = gDot(ix, iy + 1, iz + 1, fx, fy - 1, fz - 1);
  const n111 = gDot(ix + 1, iy + 1, iz + 1, fx - 1, fy - 1, fz - 1);

  const nx00 = lerp(n000, n100, ux);
  const nx10 = lerp(n010, n110, ux);
  const nx01 = lerp(n001, n101, ux);
  const nx11 = lerp(n011, n111, ux);

  const nxy0 = lerp(nx00, nx10, uy);
  const nxy1 = lerp(nx01, nx11, uy);
  return clamp01(lerp(nxy0, nxy1, uz) * 0.65 + 0.5);
}

function periodicWorley3DInverted(
  u: number,
  v: number,
  w: number,
  period: number,
  seed: number
): number {
  const x = u * period;
  const y = v * period;
  const z = w * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);

  let minDistSq = 4.0;
  for (let oz = -1; oz <= 1; oz++) {
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const cx = ix + ox;
        const cy = iy + oy;
        const cz = iz + oz;
        const jx = hash3Periodic(cx, cy, cz, period, seed);
        const jy = hash3Periodic(cx, cy, cz, period, seed + 17);
        const jz = hash3Periodic(cx, cy, cz, period, seed + 37);
        const dx = cx + jx - x;
        const dy = cy + jy - y;
        const dz = cz + jz - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < minDistSq) minDistSq = d2;
      }
    }
  }
  return clamp01(1.0 - Math.sqrt(minDistSq));
}

function periodicPerlin3DFbm(
  u: number,
  v: number,
  w: number,
  basePeriod: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += periodicGradientNoise3D(u, v, w, period, seed + i * 29) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

let cachedShape3DData: { size: number; data: Uint8Array } | null = null;

/**
 * Computes raw seamless 3D volumetric cloud noise RGBA bytes (size^3):
 *   R: Perlin-Worley cauliflower base shape (Nubis hero cloud form)
 *   G: Mid-frequency 3D Worley billow
 *   B: High-frequency 3D Worley erosion
 *   A: Soft 3D Perlin turbulence
 */
export function buildCloudShape3DBytes(size: number = 32): Uint8Array {
  if (cachedShape3DData && cachedShape3DData.size === size) {
    return cachedShape3DData.data;
  }

  const data = new Uint8Array(size * size * size * 4);
  for (let z = 0; z < size; z++) {
    const w = z / size;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;

        const perlin = periodicPerlin3DFbm(u, v, w, 4, 3, 601);
        const wLo = periodicWorley3DInverted(u, v, w, 4, 653);
        const wMid = periodicWorley3DInverted(u, v, w, 8, 709);
        const wHi = periodicWorley3DInverted(u, v, w, 12, 761);
        const perlinWorley = clamp01(
          remap(perlin, -(1.0 - (wLo * 0.65 + wMid * 0.35)) * 0.52, 1.0, 0.0, 1.0)
        );

        const idx = ((z * size + y) * size + x) * 4;
        data[idx] = Math.round(perlinWorley * 255);
        data[idx + 1] = Math.round((wLo * 0.625 + wMid * 0.375) * 255);
        data[idx + 2] = Math.round((wMid * 0.55 + wHi * 0.45) * 255);
        data[idx + 3] = Math.round(perlin * 255);
      }
    }
  }

  cachedShape3DData = { size, data };
  return data;
}

export function createCloudShape3DTexture(size: number = 32): THREE.Data3DTexture {
  const tex = new THREE.Data3DTexture(buildCloudShape3DBytes(size), size, size, size);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.NoColorSpace;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

export function createCloudWeatherTexture(size: number = DEFAULT_SIZE): THREE.DataTexture {
  return makeSeamlessDataTexture(buildCloudWeatherBytes(size), size);
}

export function createCloudDetailTexture(size: number = DEFAULT_SIZE): THREE.DataTexture {
  return makeSeamlessDataTexture(buildCloudDetailBytes(size), size);
}
