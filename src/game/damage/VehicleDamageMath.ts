/**
 * VehicleDamageMath.ts - Pure Zero-GC Math for Entrega 4 Advanced Mechanical Failures
 *
 * Covers:
 * - Suspension wishbone fracture & FIA Zylon wheel tether activation from corner camber/impacts
 * - Coolant radiator steam & rear engine/gearbox oil leak intensity + grip loss
 * - AI CarModel camera-distance LOD tiers (full / medium / coarse)
 * - Realistic pit stop repair duration additions & catastrophic DNF classification
 */

export type CarDamageLodTier = 'full' | 'medium' | 'coarse';

export interface MechanicalFailureInput {
  overallHealth: number;
  engineHealth: number;
  suspensionLeft: number;
  suspensionRight: number;
  frontCrumple: number;
  rearCrumple: number;
  suspensionCamberFL: number;
  suspensionCamberFR: number;
  suspensionCamberRL: number;
  suspensionCamberRR: number;
}

export interface FluidLeakState {
  coolantLeakIntensity: number; // 0..1 radiator steam & accelerated overheating
  oilLeakIntensity: number;     // 0..1 blue-grey smoke & rear tire oil contamination
  rearOilGripMultiplier: number; // 0.70..1.0 grip scale applied to rear tires
  extraThermalRiseC: number;    // Extra °C target rise when coolant pressure drops
}

export interface PitRepairEstimate {
  extraSeconds: number;
  hasFrontWingSwap: boolean;
  hasRearWingRepair: boolean;
  hasBodyworkPatch: boolean;
}

export interface PitDamageInput {
  overallHealth: number;
  engineHealth: number;
  frontCrumple: number;
  rearCrumple: number;
  endplateLeftDetached?: boolean;
  endplateRightDetached?: boolean;
  frontWingLeftUpperFlapDetached?: boolean;
  frontWingRightUpperFlapDetached?: boolean;
  frontWingLeftDamage: number;
  frontWingRightDamage: number;
  frontWingLeftDetached: boolean;
  frontWingRightDetached: boolean;
  rearWingLeftDetached: boolean;
  rearWingRightDetached: boolean;
  drsFlapBroken: boolean;
  wingDamageAmount: number;
}

export const WHEEL_OR_SUSPENSION_MAX_SPEED_KMH = 50.0;
export const PUNCTURE_MAX_SPEED_KMH = 40.0;
export const SUSPENSION_BROKEN_HEALTH_THRESHOLD = 35.0;

export interface SuspensionCornerInput {
  suspensionLeft: number;
  suspensionRight: number;
  suspensionCamberFL: number;
  suspensionCamberFR: number;
  suspensionCamberRL: number;
  suspensionCamberRR: number;
}

/**
 * Returns true if the corner wishbones have buckled/snapped onto the FIA Zylon tether.
 */
export function isWheelTetherTriggered(camberRad: number): boolean {
  return Math.abs(camberRad) >= 0.145;
}

/**
 * Returns true if any wheel suspension corner is broken (tethered camber >= 0.145 rad)
 * or either side suspension assembly has structurally collapsed below threshold.
 */
export function hasBrokenSuspension(input: SuspensionCornerInput): boolean {
  return (
    isWheelTetherTriggered(input.suspensionCamberFL) ||
    isWheelTetherTriggered(input.suspensionCamberFR) ||
    isWheelTetherTriggered(input.suspensionCamberRL) ||
    isWheelTetherTriggered(input.suspensionCamberRR) ||
    input.suspensionLeft <= SUSPENSION_BROKEN_HEALTH_THRESHOLD ||
    input.suspensionRight <= SUSPENSION_BROKEN_HEALTH_THRESHOLD
  );
}

/**
 * Returns the strict maximum allowed speed (km/h) when a wheel is blown/punctured
 * or any suspension corner is broken, or null when mobility is unrestricted.
 */
export function getMobilityMaxSpeedKmh(
  hasAnyPuncture: boolean,
  suspension: SuspensionCornerInput
): number | null {
  if (hasAnyPuncture) return PUNCTURE_MAX_SPEED_KMH;
  if (hasBrokenSuspension(suspension)) return WHEEL_OR_SUSPENSION_MAX_SPEED_KMH;
  return null;
}

/**
 * Computes fluid leaks (coolant vapor + oil contamination) from structural/engine/sidepod damage.
 */
export function computeFluidLeakState(input: MechanicalFailureInput): FluidLeakState {
  const engineLoss = Math.max(0, 1.0 - input.engineHealth / 100.0);
  const sideDmgMax = Math.max(
    0,
    1.0 - Math.min(input.suspensionLeft, input.suspensionRight) / 100.0
  );
  const coolantTrigger = Math.max(engineLoss * 1.15, sideDmgMax * 0.95, input.frontCrumple * 0.55);
  const coolantLeakIntensity =
    coolantTrigger < 0.24 ? 0 : Math.min(1.0, (coolantTrigger - 0.24) / 0.62);

  const oilTrigger = Math.max(engineLoss * 1.05, input.rearCrumple * 0.92);
  const oilLeakIntensity =
    oilTrigger < 0.30 ? 0 : Math.min(1.0, (oilTrigger - 0.30) / 0.58);

  return {
    coolantLeakIntensity,
    oilLeakIntensity,
    rearOilGripMultiplier: 1.0 - oilLeakIntensity * 0.26,
    extraThermalRiseC: coolantLeakIntensity * 28.0,
  };
}

/**
 * Computes whether damage is catastrophic enough to force an immediate mechanical DNF.
 */
export function evaluateCatastrophicDnf(input: MechanicalFailureInput): {
  isDnf: boolean;
  reason: string | null;
} {
  const brokenWheels =
    (isWheelTetherTriggered(input.suspensionCamberFL) ? 1 : 0) +
    (isWheelTetherTriggered(input.suspensionCamberFR) ? 1 : 0) +
    (isWheelTetherTriggered(input.suspensionCamberRL) ? 1 : 0) +
    (isWheelTetherTriggered(input.suspensionCamberRR) ? 1 : 0);

  if (input.overallHealth <= 0) {
    return { isDnf: true, reason: 'DAÑO ESTRUCTURAL TERMINAL EN MONOCASCO' };
  }
  if (brokenWheels >= 2) {
    return { isDnf: true, reason: 'DOBLE ROTURA DE SUSPENSIÓN / TRIÁNGULOS' };
  }
  if (input.engineHealth <= 10 && input.overallHealth < 20) {
    return { isDnf: true, reason: 'FALLO CATASTRÓFICO DE UNIDAD DE POTENCIA' };
  }
  return { isDnf: false, reason: null };
}

/**
 * Selects CarModel damage/animation LOD tier by distance to camera (meters).
 */
export function selectCarDamageLod(distanceMeters: number, isAi: boolean): CarDamageLodTier {
  if (!isAi) return 'full';
  if (distanceMeters < 45) return 'full';
  if (distanceMeters < 110) return 'medium';
  return 'coarse';
}

export const MAX_EXTRA_REPAIR_SECONDS = 5.4;

/**
 * Calculates realistic parallel F1 pit stop repair duration additions.
 * Because front wing, rear wing/DRS, bodywork, and tyre crews work simultaneously,
 * combined repairs overlap so a full pit stop with severe damage never exceeds 10 seconds total.
 */
export function computePitRepairEstimate(damage: PitDamageInput, suspension?: SuspensionCornerInput): PitRepairEstimate {
  const fwMax = Math.max(damage.frontWingLeftDamage, damage.frontWingRightDamage);
  const hasFrontWingSwap =
    damage.frontWingLeftDetached || damage.frontWingRightDetached ||
    !!damage.endplateLeftDetached || !!damage.endplateRightDetached ||
    !!damage.frontWingLeftUpperFlapDetached || !!damage.frontWingRightUpperFlapDetached ||
    damage.frontCrumple >= .36 || fwMax > .35;
  const hasMinorFwAdjust = !hasFrontWingSwap && fwMax >= 0.16;

  const hasRearWingRepair =
    damage.rearWingLeftDetached ||
    damage.rearWingRightDetached ||
    damage.drsFlapBroken ||
    damage.wingDamageAmount >= 0.35;

  const bodySeverity = Math.max(
    (100 - damage.overallHealth) / 100,
    (100 - damage.engineHealth) / 100,
    damage.frontCrumple,
    damage.rearCrumple
  );
  const hasBodyworkPatch = bodySeverity >= 0.22;

  const fwSeconds = hasFrontWingSwap ? 3.6 : hasMinorFwAdjust ? 1.0 : 0;
  const rwSeconds = hasRearWingRepair ? 2.2 : 0;
  const bodySeconds = hasBodyworkPatch ? Math.min(1.4, bodySeverity * 1.6) : 0;

  // Front and rear aero specialists operate in parallel; overlap saves time realistically.
  const aeroParallel =
    fwSeconds > 0 && rwSeconds > 0
      ? Math.max(fwSeconds, rwSeconds) + Math.min(fwSeconds, rwSeconds) * 0.45
      : fwSeconds + rwSeconds;

  const extraSeconds = Math.min(
    MAX_EXTRA_REPAIR_SECONDS,
    Math.max(suspension && hasBrokenSuspension(suspension) ? 4.9 : 0, aeroParallel + (aeroParallel > 0 ? bodySeconds * 0.5 : bodySeconds))
  );

  return {
    extraSeconds: Number(extraSeconds.toFixed(1)),
    hasFrontWingSwap,
    hasRearWingRepair,
    hasBodyworkPatch,
  };
}

export interface TetherSegmentTransform {
  midX: number;
  midY: number;
  midZ: number;
  length: number;
  dirX: number;
  dirY: number;
  dirZ: number;
}

/**
 * Computes midpoint, length, and unit direction connecting a chassis suspension anchor
 * to a live tilted/dropped wheel hub position so the FIA Zylon tether stays physically attached.
 */
export function computeTetherSegmentTransform(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number
): TetherSegmentTransform {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const length = Math.hypot(dx, dy, dz);
  if (length < 1e-4) {
    return { midX: ax, midY: ay, midZ: az, length: 0.01, dirX: 1, dirY: 0, dirZ: 0 };
  }
  const inv = 1.0 / length;
  return {
    midX: (ax + bx) * 0.5,
    midY: (ay + by) * 0.5,
    midZ: (az + bz) * 0.5,
    length,
    dirX: dx * inv,
    dirY: dy * inv,
    dirZ: dz * inv,
  };
}

