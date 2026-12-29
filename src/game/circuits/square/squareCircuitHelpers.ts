/**
 * squareCircuitHelpers.ts - Pure geometry & minimap coordinate helpers for Circuit 1 & HUD
 */

export interface MinimapBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export const DEFAULT_ASPHALT_TILE_METERS = 12.0;

/**
 * Computes consistent world-space planar UV coordinates in meters so straights,
 * corners, and the pit apron share identical asphalt aggregate grain density.
 */
export function computeWorldPlanarUV(
  worldX: number,
  worldZ: number,
  tileMeters: number = DEFAULT_ASPHALT_TILE_METERS
): { u: number; v: number } {
  const safeTile = tileMeters > 0 ? tileMeters : DEFAULT_ASPHALT_TILE_METERS;
  return {
    u: worldX / safeTile,
    v: worldZ / safeTile,
  };
}

/**
 * Maps a world (x, z) position onto the normalized 10..90 SVG minimap canvas
 * using the circuit's declared minimapConfig.bounds.
 */
export function computeMinimapPoint(
  worldX: number,
  worldZ: number,
  bounds: MinimapBounds
): { x: number; y: number } {
  const spanX = bounds.maxX - bounds.minX || 1;
  const spanZ = bounds.maxZ - bounds.minZ || 1;
  const nx = Math.max(0, Math.min(1, (worldX - bounds.minX) / spanX));
  const nz = Math.max(0, Math.min(1, (worldZ - bounds.minZ) / spanZ));
  return {
    x: 10 + nx * 80,
    y: 10 + nz * 80,
  };
}

/**
 * Checks whether a world coordinate lies inside the given axis-aligned pit zone.
 */
export function isInsidePitZone(
  x: number,
  z: number,
  pitZone: { minX: number; maxX: number; minZ: number; maxZ: number }
): boolean {
  return x >= pitZone.minX && x <= pitZone.maxX && z >= pitZone.minZ && z <= pitZone.maxZ;
}
