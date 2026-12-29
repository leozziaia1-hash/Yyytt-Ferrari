/**
 * AeroDynamicsMath.ts - Pure Zero-GC Formula 1 Aerodynamic Balance & Downforce Physics
 *
 * Models speed-squared (v²) ground-effect & wing downforce:
 * - Front wing (mainplane, upper cascade flaps, endplates, nosecone) -> front axle bite & turn-in authority
 * - Rear wing (pylons/endplates, DRS flap stall/breakage, rear diffuser/crumple) -> rear traction, braking stability & oversteer resistance
 * - Speed-dependent aero authority: negligible at low speed (<40 km/h), dominant at high speed (150-350+ km/h)
 * - Authentic F1 failure modes: front wing loss causes high-speed understeer; rear wing loss causes high-speed oversteer, rear wheelspin & longer braking
 */

export interface AeroDamageInput {
  frontCrumple: number;
  rearCrumple: number;
  frontWingLeftDamage: number;
  frontWingRightDamage: number;
  frontWingLeftUpperFlapDetached: boolean;
  frontWingRightUpperFlapDetached: boolean;
  frontWingLeftDetached: boolean;
  frontWingRightDetached: boolean;
  endplateLeftDetached: boolean;
  endplateRightDetached: boolean;
  rearWingLeftDetached: boolean;
  rearWingRightDetached: boolean;
  drsFlapBroken: boolean;
  wingDamageAmount: number;
}

export interface AeroStateResult {
  frontAeroLoss: number;          // 0..0.88
  rearStructuralAeroLoss: number; // 0..0.88 (excludes temporary DRS stall)
  rearAeroLoss: number;           // 0..0.88 (includes DRS stall when open)
  frontAeroRetention: number;     // 0.12..1.0
  rearAeroRetention: number;      // 0.12..1.0
  totalAeroRetention: number;     // 0.12..1.0
  aeroSpeedAuthority: number;     // 0..1.0 normalized speed weight (v² ramp)
  frontTurnGripScale: number;     // 0.40..1.0 multiplier applied to front cornering authority
  rearTractionAeroScale: number;  // 0.12..1.0 multiplier on high-speed rear traction ceiling
  aeroBrakingScale: number;       // 0.25..1.0 multiplier on aerodynamic braking boost
  asymFrontSteerBias: number;     // rad/s subtle high-speed yaw bias from asymmetric front wing loss
  aeroLateralDeficit: number;     // 0..1.5 excess G demand over damaged aero grip envelope
  balanceMode: 'balanced' | 'understeer' | 'oversteer' | 'washout';
  lateralDamping: number;         // 7.5..45.0 (45.0 = planted on rails)
  turnClampFactor: number;        // 0.42..1.0 reduces yaw rate during front-aero understeer
  oversteerYawRate: number;       // rad/s destabilizing rear slip yaw rate when rear aero stalls
  lateralWashAccel: number;       // m/s² outward lateral slide acceleration
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function computeAeroLosses(
  damage: AeroDamageInput,
  isDrsOpen: boolean
): {
  frontAeroLoss: number;
  frontLossLeft: number;
  frontLossRight: number;
  rearStructuralAeroLoss: number;
  rearAeroLoss: number;
} {
  const frontLossLeft = damage.frontWingLeftDetached
    ? 0.425
    : clamp(
        (damage.frontWingLeftDamage || 0) * 0.26 +
          (damage.frontWingLeftUpperFlapDetached ? 0.12 : 0) +
          (damage.endplateLeftDetached ? 0.07 : 0),
        0,
        0.38
      );

  const frontLossRight = damage.frontWingRightDetached
    ? 0.425
    : clamp(
        (damage.frontWingRightDamage || 0) * 0.26 +
          (damage.frontWingRightUpperFlapDetached ? 0.12 : 0) +
          (damage.endplateRightDetached ? 0.07 : 0),
        0,
        0.38
      );

  const frontAeroLoss = clamp(
    frontLossLeft + frontLossRight + (damage.frontCrumple || 0) * 0.12,
    0,
    0.88
  );

  const rearStructuralAeroLoss = clamp(
    (damage.wingDamageAmount || 0) * 0.36 +
      (damage.rearWingLeftDetached ? 0.34 : 0) +
      (damage.rearWingRightDetached ? 0.34 : 0) +
      (damage.drsFlapBroken ? 0.18 : 0) +
      (damage.rearCrumple || 0) * 0.15,
    0,
    0.88
  );

  const drsStallLoss = isDrsOpen ? 0.22 : 0;
  const rearAeroLoss = clamp(rearStructuralAeroLoss + drsStallLoss, 0, 0.88);

  return {
    frontAeroLoss,
    frontLossLeft,
    frontLossRight,
    rearStructuralAeroLoss,
    rearAeroLoss,
  };
}

export function evaluateAeroDynamics(params: {
  damage: AeroDamageInput;
  isDrsOpen: boolean;
  speedKmh: number;
  steerAngle: number;
  latDemandG: number;
  dynamicPeakG: number;
}): AeroStateResult {
  const { damage, isDrsOpen, speedKmh, steerAngle, latDemandG, dynamicPeakG } = params;
  const {
    frontAeroLoss,
    frontLossLeft,
    frontLossRight,
    rearStructuralAeroLoss,
    rearAeroLoss,
  } = computeAeroLosses(damage, isDrsOpen);

  const frontAeroRetention = 1.0 - frontAeroLoss;
  const rearAeroRetention = 1.0 - rearAeroLoss;
  const rearStructuralRetention = 1.0 - rearStructuralAeroLoss;
  const totalAeroRetention = frontAeroRetention * 0.45 + rearAeroRetention * 0.55;

  // Aerodynamic authority ramps smoothly with v² from ~35 km/h up to ~200 km/h
  const speedNorm = clamp((speedKmh - 32.0) / 168.0, 0, 1.0);
  const aeroSpeedAuthority = speedNorm * speedNorm * (3.0 - 2.0 * speedNorm);

  // Front axle high-speed bite (1.0 when healthy; drops to ~0.46 at high speed if front wing is gone)
  const frontTurnGripScale = lerp(1.0, 0.38 + 0.62 * frontAeroRetention, aeroSpeedAuthority);

  // Rear axle drive traction & aerodynamic braking preservation
  const rearTractionAeroScale = lerp(1.0, rearStructuralRetention, aeroSpeedAuthority * 0.9);
  const aeroBrakingScale = 0.25 + 0.75 * totalAeroRetention;

  // Mild high-speed yaw pull when one side of the front wing is missing/broken more than the other
  const asymDelta = frontLossLeft - frontLossRight;
  const asymFrontSteerBias =
    Math.abs(asymDelta) > 0.08 ? asymDelta * 0.11 * aeroSpeedAuthority : 0;

  // Evaluate cornering aero envelope vs demanded lateral Gs
  const hasMeaningfulAeroLoss = frontAeroLoss > 0.10 || rearAeroLoss > 0.10;
  const absSteer = Math.abs(steerAngle);
  const rawDeficit =
    hasMeaningfulAeroLoss && speedKmh > 60.0 && absSteer > 0.025 && dynamicPeakG > 0.1
      ? clamp((latDemandG - dynamicPeakG) / dynamicPeakG, 0, 1.5)
      : 0;

  // Even slightly below theoretical peak G, severe wing loss at high speed begins washing out progressively
  const severityFloor =
    hasMeaningfulAeroLoss && speedKmh > 85.0 && absSteer > 0.04
      ? clamp((Math.max(frontAeroLoss, rearAeroLoss) - 0.14) * 1.15 * aeroSpeedAuthority, 0, 0.95)
      : 0;

  const aeroLateralDeficit = Math.max(rawDeficit, severityFloor);

  let balanceMode: AeroStateResult['balanceMode'] = 'balanced';
  let lateralDamping = 45.0;
  let turnClampFactor = 1.0;
  let oversteerYawRate = 0;
  let lateralWashAccel = 0;

  if (aeroLateralDeficit > 0.01) {
    const steerSign = steerAngle >= 0 ? 1 : -1;
    const balanceDiff = frontAeroLoss - rearAeroLoss;

    if (balanceDiff > 0.10) {
      // Front wing lost -> HIGH-SPEED UNDERSTEER (front washes wide, car refuses to rotate)
      balanceMode = 'understeer';
      const understeerStrength = clamp(aeroLateralDeficit * (0.65 + frontAeroLoss * 0.70), 0, 1.0);
      turnClampFactor = lerp(1.0, 0.40, understeerStrength);
      lateralDamping = lerp(45.0, 14.0, understeerStrength);
      // Front pushes wide toward the outside of the corner
      lateralWashAccel = -steerSign * 6.5 * understeerStrength * aeroSpeedAuthority;
    } else if (balanceDiff < -0.10) {
      // Rear wing lost / DRS left open fast -> HIGH-SPEED OVERSTEER (rear steps out)
      balanceMode = 'oversteer';
      const oversteerStrength = clamp(aeroLateralDeficit * (0.72 + rearAeroLoss * 0.85), 0, 1.0);
      turnClampFactor = 1.0;
      lateralDamping = lerp(45.0, 5.8, oversteerStrength);
      // Rear steps out toward outside of corner while nose rotates inward
      lateralWashAccel = -steerSign * 12.5 * oversteerStrength * aeroSpeedAuthority;
      oversteerYawRate = steerSign * 1.15 * oversteerStrength * aeroSpeedAuthority;
    } else {
      // Both wings damaged -> global aero washout (less grip everywhere, sliding wide)
      balanceMode = 'washout';
      const washStrength = clamp(aeroLateralDeficit * 0.95, 0, 1.0);
      turnClampFactor = lerp(1.0, 0.58, washStrength);
      lateralDamping = lerp(45.0, 9.5, washStrength);
      lateralWashAccel = -steerSign * 9.0 * washStrength * aeroSpeedAuthority;
      oversteerYawRate = steerSign * 0.30 * washStrength * aeroSpeedAuthority;
    }
  }

  return {
    frontAeroLoss,
    rearStructuralAeroLoss,
    rearAeroLoss,
    frontAeroRetention,
    rearAeroRetention,
    totalAeroRetention,
    aeroSpeedAuthority,
    frontTurnGripScale,
    rearTractionAeroScale,
    aeroBrakingScale,
    asymFrontSteerBias,
    aeroLateralDeficit,
    balanceMode,
    lateralDamping,
    turnClampFactor,
    oversteerYawRate,
    lateralWashAccel,
  };
}
