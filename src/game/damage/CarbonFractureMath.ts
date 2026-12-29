/**
 * CarbonFractureMath.ts - Pure zero-GC math for 3-layer carbon fiber fracture & scuff decals.
 *
 * Covers:
 * - Impact energy scaling for Layer 1 (resin dust), Layer 2 (twill splinters, delaminated skin flakes,
 *   micro-filaments, and Nomex honeycomb core), and Layer 3 (frayed composite stub visibility).
 * - Barrier wall scuff / paint-transfer decal transform & streak length.
 * - Chassis localized abrasion/scuff opacity mapping.
 */

import { BARRIER_MATERIAL_PROPS, BarrierMaterialType } from '../collisions/CollisionMath';

export type CarbonShardKind = 'twill' | 'honeycomb' | 'livery';
export type CarbonGeometryClass = 'splinter' | 'flake' | 'filament';

export interface CarbonFractureLayerParams {
  dustCount: number;
  dustScale: number;
  dustOpacity: number;
  shardCount: number;
  honeycombCount: number;
  shardSpeedMin: number;
  shardSpeedMax: number;
  spinSpeedMax: number;
  liveryRatio: number;
}

export interface WallScuffTransform {
  x: number;
  y: number;
  z: number;
  rotY: number;
  length: number;
  height: number;
  opacity: number;
  usePaintTransfer: boolean;
}

export interface StubFilamentVisibility {
  noseTipVisible: boolean;
  noseTipScale: number;
  fwLeftVisible: boolean;
  fwRightVisible: boolean;
  rwLeftVisible: boolean;
  rwRightVisible: boolean;
  sidepodLeftOpacity: number;
  sidepodRightOpacity: number;
  noseScuffOpacity: number;
}

export interface DamageVisualInput {
  frontCrumple?: number;
  frontWingLeftDamage?: number;
  frontWingRightDamage?: number;
  frontWingLeftDetached?: boolean;
  frontWingRightDetached?: boolean;
  rearWingDamage?: number;
  rearWingLeftBroken?: boolean;
  rearWingRightBroken?: boolean;
  sideLeftDamage?: number;
  sideRightDamage?: number;
}

/**
 * Classifies a single carbon shard visually into twill weave, Nomex honeycomb core,
 * or livery-painted outer skin using deterministic ratio thresholds.
 */
export function classifyCarbonShard(
  roll: number,
  liveryRatio: number,
  honeycombRatio: number
): CarbonShardKind {
  const clamped = Math.max(0, Math.min(0.9999, roll));
  if (clamped < honeycombRatio) return 'honeycomb';
  if (clamped < honeycombRatio + liveryRatio) return 'livery';
  return 'twill';
}

/**
 * Maps deterministic roll [0..1) to jagged carbon splinter, curved flap peel flake,
 * or micro-filament strand class so debris never looks like uniform identical polygons.
 */
export function classifyCarbonGeometryClass(roll: number): CarbonGeometryClass {
  const clamped = Math.max(0, Math.min(0.9999, roll));
  if (clamped < 0.42) return 'splinter';
  if (clamped < 0.74) return 'flake';
  return 'filament';
}

/**
 * Computes calibrated parameters for Layer 1 (resin dust) and Layer 2 (directional composite fracture)
 * from closing speed (km/h) and struck barrier material.
 */
export function computeCarbonFractureLayers(
  impactKmh: number,
  material: BarrierMaterialType = 'concrete_armco'
): CarbonFractureLayerParams {
  const speed = Math.max(0, impactKmh);
  const props = BARRIER_MATERIAL_PROPS[material] ?? BARRIER_MATERIAL_PROPS.generic;
  const energyNorm = Math.min(1.0, speed / 140.0);
  const scaled = energyNorm * Math.max(0.25, props.debrisScale);

  const dustCount = speed < 14 ? 0 : Math.min(10, Math.max(2, Math.round(2 + scaled * 7)));
  const dustScale = 0.40 + energyNorm * 0.75;
  const dustOpacity = Math.min(0.76, 0.30 + energyNorm * 0.42);

  // Calibrated directional composite burst (no cartoon confetti blast)
  const shardCount = speed < 10 ? 0 : Math.min(20, Math.max(3, Math.round(scaled * 18)));
  const honeycombCount =
    speed < 36 || props.debrisScale < 0.35
      ? 0
      : Math.min(5, Math.max(1, Math.round(shardCount * (0.16 + energyNorm * 0.12))));

  return {
    dustCount,
    dustScale,
    dustOpacity,
    shardCount,
    honeycombCount,
    shardSpeedMin: 2.4 + energyNorm * 3.2,
    shardSpeedMax: 6.2 + energyNorm * 7.8,
    spinSpeedMax: 16.0 + energyNorm * 22.0,
    liveryRatio: material === 'carbon_f1' ? 0.36 : 0.28,
  };
}

/**
 * Computes a world-space barrier scuff / paint-transfer decal transform aligned flush
 * along the struck wall face (normal pushed out by 0.036 m to prevent z-fighting).
 */
export function computeWallScuffTransform(
  contactX: number,
  contactY: number,
  contactZ: number,
  normalX: number,
  normalZ: number,
  tangVx: number,
  tangVz: number,
  impactKmh: number,
  material: BarrierMaterialType
): WallScuffTransform {
  const nLen = Math.hypot(normalX, normalZ) || 1.0;
  const nx = normalX / nLen;
  const nz = normalZ / nLen;

  const tangSpeed = Math.hypot(tangVx, tangVz);
  const effectiveSpeed = Math.max(impactKmh * 0.4, tangSpeed * 3.6);
  const length = Math.min(2.6, Math.max(0.45, 0.42 + effectiveSpeed * 0.011));
  const height = material === 'tecpro' ? 0.36 : 0.26;
  const opacity = Math.min(
    0.88,
    Math.max(0.22, (material === 'tecpro' ? 0.30 : 0.26) + Math.min(0.55, effectiveSpeed / 180.0))
  );

  const rotY = Math.atan2(nx, nz);

  return {
    x: contactX + nx * 0.036,
    y: Math.max(0.18, Math.min(0.95, contactY)),
    z: contactZ + nz * 0.036,
    rotY,
    length,
    height,
    opacity,
    usePaintTransfer: material === 'concrete_armco' || material === 'catch_fence' || material === 'tecpro',
  };
}

/**
 * Maps localized damage value [0..1] to subtle exposed-carbon abrasion decal opacity.
 */
export function computeChassisScuffIntensity(damageValue: number): number {
  const d = Number.isFinite(damageValue) ? Math.max(0, Math.min(1.0, damageValue)) : 0;
  if (d < 0.08) return 0;
  return Math.min(0.92, (d - 0.08) / 0.72);
}

/**
 * Evaluates Layer 3 frayed carbon filament stubs and chassis abrasion decals across all car zones.
 */
export function computeStubFilamentState(damage: DamageVisualInput): StubFilamentVisibility {
  const frontCrumple = Math.max(0, Math.min(1.0, damage.frontCrumple ?? 0));
  const fwL = Math.max(0, Math.min(1.0, damage.frontWingLeftDamage ?? 0));
  const fwR = Math.max(0, Math.min(1.0, damage.frontWingRightDamage ?? 0));
  const sideL = Math.max(0, Math.min(1.0, damage.sideLeftDamage ?? 0));
  const sideR = Math.max(0, Math.min(1.0, damage.sideRightDamage ?? 0));

  const noseTipVisible = frontCrumple > 0.28;
  const noseTipScale = noseTipVisible ? Math.min(1.35, 0.55 + (frontCrumple - 0.28) * 1.15) : 0;

  return {
    noseTipVisible,
    noseTipScale,
    fwLeftVisible: Boolean(damage.frontWingLeftDetached || fwL > 0.88),
    fwRightVisible: Boolean(damage.frontWingRightDetached || fwR > 0.88),
    rwLeftVisible: Boolean(damage.rearWingLeftBroken),
    rwRightVisible: Boolean(damage.rearWingRightBroken),
    sidepodLeftOpacity: computeChassisScuffIntensity(sideL),
    sidepodRightOpacity: computeChassisScuffIntensity(sideR),
    noseScuffOpacity: computeChassisScuffIntensity(Math.max(frontCrumple, (fwL + fwR) * 0.45)),
  };
}

/**
 * Computes abrasion decal opacity for rear bodywork/engine cover from rear crumple and wing damage.
 */
export function computeRearScuffOpacity(rearCrumple: number, rearWingDamage: number): number {
  const combined = Math.max(
    Math.max(0, Math.min(1.0, rearCrumple || 0)),
    Math.max(0, Math.min(1.0, rearWingDamage || 0)) * 0.78
  );
  return computeChassisScuffIntensity(combined);
}

/**
 * Pure threshold gate ensuring low-speed brushes against trackside pillars/posts
 * never fire exaggerated carbon fracture explosions or sparks.
 */
export function shouldEmitObstacleImpact(effectiveImpactKmh: number, penetration: number): boolean {
  return effectiveImpactKmh > 12.0 && penetration > 0.025;
}

