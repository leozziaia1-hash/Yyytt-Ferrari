/**
 * CarbonFractureTextures.ts - Procedural Canvas Textures & Jagged Composite Geometries
 *
 * Generates zero-external-asset PBR textures & razor-thin serrated carbon-fiber geometries:
 * - High-contrast 2x2 diagonal twill carbon weave texture (256x256)
 * - Amber/aramid Nomex honeycomb core texture with frayed black carbon delamination edge (256x256)
 * - Razor-thin long carbon wing-strake splinter geometry (normalized UVs)
 * - Cambered delaminated aero-flap skin flake geometry (normalized UVs)
 * - Tri-pointed micro-filament composite tuft geometry (normalized UVs)
 * - Layered Nomex honeycomb sandwich-core chunk geometry (normalized UVs)
 * - Feathered barrier wall scuff & localized chassis abrasion decal textures
 */

import * as THREE from 'three';

/**
 * Normalizes UV coordinates cleanly across a geometry's XZ bounding span so procedural
 * twill/honeycomb textures tile crisply across every shard instead of zooming into 15% of the map.
 */
function normalizePlanarXZUVs(geo: THREE.BufferGeometry, tileRepeat: number = 1.0): void {
  geo.computeBoundingBox();
  const box = geo.boundingBox;
  if (!box) return;
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  if (!pos || !uv) return;

  const spanX = Math.max(0.001, box.max.x - box.min.x);
  const spanZ = Math.max(0.001, box.max.z - box.min.z);

  for (let i = 0; i < pos.count; i++) {
    const u = ((pos.getX(i) - box.min.x) / spanX) * tileRepeat;
    const v = ((pos.getZ(i) - box.min.z) / spanZ) * tileRepeat;
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
}

/**
 * Generates a crisp 256x256 seamless 2x2 diagonal twill carbon-fiber weave texture
 * with resin fracture micro-crazing highlights.
 */
export function createCarbonTwillTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0e1116';
  ctx.fillRect(0, 0, size, size);

  const cell = 16;
  const cols = size / cell;
  const rows = size / cell;
  for (let iy = 0; iy < rows; iy++) {
    for (let ix = 0; ix < cols; ix++) {
      const x = ix * cell;
      const y = iy * cell;
      // 2x2 diagonal twill shift: each row offsets by 1 cell
      const phase = (ix + iy) % 4;
      const isWarp = phase < 2;

      const grad = isWarp
        ? ctx.createLinearGradient(x, y, x + cell, y)
        : ctx.createLinearGradient(x, y, x, y + cell);

      if (isWarp) {
        grad.addColorStop(0, '#090b0f');
        grad.addColorStop(0.45, '#464f5c');
        grad.addColorStop(0.6, '#323944');
        grad.addColorStop(1, '#0b0e12');
      } else {
        grad.addColorStop(0, '#07090c');
        grad.addColorStop(0.5, '#242a34');
        grad.addColorStop(1, '#090c10');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, cell, cell);
    }
  }

  // Fine epoxy resin fracture crazing & exposed white/grey composite fiber splinters
  ctx.strokeStyle = 'rgba(225, 232, 240, 0.28)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 12; i++) {
    const sy = (i * 23) % size;
    ctx.beginPath();
    ctx.moveTo(0, sy);
    ctx.lineTo(size * 0.45, sy + ((i % 2 === 0 ? 1 : -1) * 12));
    ctx.lineTo(size, sy + ((i % 3 === 0 ? 1 : -1) * 20));
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a 256x256 Nomex aramid honeycomb core texture framed by torn dark carbon outer skin.
 */
export function createNomexHoneycombTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#473419';
  ctx.fillRect(0, 0, size, size);

  const hexR = 16;
  const hexH = Math.sqrt(3) * hexR;
  const cols = Math.ceil(size / (hexR * 1.5)) + 2;
  const rows = Math.ceil(size / hexH) + 2;

  for (let r = -1; r < rows; r++) {
    for (let c = -1; c < cols; c++) {
      const cx = c * hexR * 1.5;
      const cy = r * hexH + (c % 2 === 0 ? 0 : hexH * 0.5);

      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const angle = (Math.PI / 3) * k;
        const px = cx + Math.cos(angle) * (hexR - 1.2);
        const py = cy + Math.sin(angle) * (hexR - 1.2);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = '#251a0c';
      ctx.fill();
      ctx.strokeStyle = '#d3a256';
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }
  }

  // Torn dark carbon outer skin edge strips along top & bottom edges
  ctx.fillStyle = '#12151a';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(size, 0);
  ctx.lineTo(size, 34);
  ctx.lineTo(192, 22);
  ctx.lineTo(136, 40);
  ctx.lineTo(70, 26);
  ctx.lineTo(0, 38);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Class A: Razor-thin long serrated carbon-fiber wing splinter (~19cm x 3.2cm x 4mm).
 * Mimics sheared F1 dive-plane strakes, slot separators, and sharp delaminated shards.
 */
export function createCarbonNeedleSplinterGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.095, -0.008);
  shape.lineTo(-0.035, -0.016);
  shape.lineTo(0.025, -0.009);
  shape.lineTo(0.098, -0.002);
  shape.lineTo(0.062, 0.011);
  shape.lineTo(0.005, 0.018);
  shape.lineTo(-0.048, 0.012);
  shape.lineTo(-0.088, 0.019);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.004,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.rotateX(Math.PI / 2);
  geo.center();
  normalizePlanarXZUVs(geo, 1.4);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Class B: Thin cambered delaminated aero-flap skin flake (~14cm x 6.5cm x 4mm).
 * Features curved aerodynamic camber & notched carbon-fracture teeth.
 */
export function createCarbonDelaminatedFlakeGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.072, -0.022);
  shape.lineTo(-0.018, -0.034);
  shape.lineTo(0.048, -0.026);
  shape.lineTo(0.076, -0.004);
  shape.lineTo(0.046, 0.022);
  shape.lineTo(0.008, 0.016);
  shape.lineTo(-0.028, 0.034);
  shape.lineTo(-0.068, 0.014);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.004,
    bevelEnabled: false,
    curveSegments: 2,
  });
  geo.rotateX(Math.PI / 2);
  geo.center();

  // Gentle aerodynamic camber curve across X so flakes do not look like flat boards
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, pos.getY(i) + (x * x * 1.15 - z * 0.14));
  }
  normalizePlanarXZUVs(geo, 1.2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Class C: Small frayed carbon filament tuft / splintered wedge (~8.5cm x 3cm x 3mm).
 */
export function createCarbonMicroFilamentGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.044, -0.006);
  shape.lineTo(0.005, -0.016);
  shape.lineTo(0.045, 0.0);
  shape.lineTo(0.012, 0.014);
  shape.lineTo(-0.022, 0.008);
  shape.lineTo(-0.038, 0.017);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.003,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.rotateX(Math.PI / 2);
  geo.center();
  normalizePlanarXZUVs(geo, 1.0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Legacy-named alias pointing to jagged delaminated flake for backwards compatibility.
 */
export function createJaggedShardGeometry(): THREE.BufferGeometry {
  return createCarbonDelaminatedFlakeGeometry();
}

/**
 * Generates a layered Nomex sandwich panel chunk geometry (~12cm x 7.5cm x 14mm) with normalized UVs.
 */
export function createHoneycombChunkGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.062, -0.028);
  shape.lineTo(0.012, -0.042);
  shape.lineTo(0.064, -0.012);
  shape.lineTo(0.042, 0.036);
  shape.lineTo(-0.022, 0.040);
  shape.lineTo(-0.066, 0.008);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.014,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.rotateX(Math.PI / 2);
  geo.center();
  normalizePlanarXZUVs(geo, 1.6);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a 256x64 feathered barrier scuff / paint-transfer scrape streak texture.
 */
export function createWallScuffTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, w, h);

  const baseGrad = ctx.createLinearGradient(0, 0, w, 0);
  baseGrad.addColorStop(0.0, 'rgba(18, 20, 24, 0.0)');
  baseGrad.addColorStop(0.18, 'rgba(20, 22, 26, 0.72)');
  baseGrad.addColorStop(0.62, 'rgba(15, 17, 20, 0.85)');
  baseGrad.addColorStop(0.88, 'rgba(26, 28, 32, 0.55)');
  baseGrad.addColorStop(1.0, 'rgba(26, 28, 32, 0.0)');

  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 18, w, 28);

  for (let i = 0; i < 18; i++) {
    const sy = 10 + ((i * 7.3) % 44);
    const sx = (i * 19) % 70;
    const len = 70 + ((i * 43) % 160);
    const alpha = 0.25 + (i % 4) * 0.14;
    ctx.strokeStyle = i % 3 === 0 ? `rgba(215, 220, 228, ${alpha * 0.55})` : `rgba(8, 10, 12, ${alpha})`;
    ctx.lineWidth = i % 2 === 0 ? 2.4 : 1.3;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(Math.min(w, sx + len), sy + ((i % 2 === 0 ? 1 : -1) * 3.5));
    ctx.stroke();
  }

  ctx.globalCompositeOperation = 'destination-in';
  const vMask = ctx.createLinearGradient(0, 0, 0, h);
  vMask.addColorStop(0.0, 'rgba(0,0,0,0)');
  vMask.addColorStop(0.22, 'rgba(0,0,0,1)');
  vMask.addColorStop(0.78, 'rgba(0,0,0,1)');
  vMask.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = vMask;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a 128x128 localized chassis abrasion / exposed raw carbon decal texture.
 */
export function createChassisScuffTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const radial = ctx.createRadialGradient(size * 0.5, size * 0.5, 10, size * 0.5, size * 0.5, size * 0.48);
  radial.addColorStop(0.0, 'rgba(14, 17, 22, 0.94)');
  radial.addColorStop(0.55, 'rgba(18, 22, 28, 0.72)');
  radial.addColorStop(1.0, 'rgba(18, 22, 28, 0.0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(72, 82, 96, 0.42)';
  ctx.lineWidth = 1.5;
  for (let i = -size; i < size * 2; i += 7) {
    ctx.beginPath();
    ctx.moveTo(i, 16);
    ctx.lineTo(i + 48, size - 16);
    ctx.stroke();
  }

  for (let i = 0; i < 16; i++) {
    const sy = 24 + ((i * 11) % 80);
    const sx = 14 + ((i * 17) % 36);
    const len = 34 + ((i * 29) % 58);
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(218, 224, 232, 0.52)' : 'rgba(165, 172, 184, 0.35)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + len, sy + ((i % 3) - 1) * 3.0);
    ctx.stroke();
  }

  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
