/**
 * VehiclePhysics.ts - High-Grip Circuit Racing Physics Engine
 * Designed for authentic high-downforce GT/LeMans Prototype racing:
 * - High-speed on-rails cornering with ZERO unwanted drifting or sliding
 * - Agile, fast turn-in through 90° corners
 * - Rock-solid straight-line tracking with instant caster self-centering
 * - Controlled power slides ONLY when holding the Handbrake button
 * - Comprehensive damage degradation and pit stop repair system
 */

import type { BarcelonaRunoff } from '../circuits/barcelona/BarcelonaRunoff';
import * as THREE from 'three';
import { TireCompoundType, TIRE_COMPOUNDS } from './TireCompound';
import {
  BarrierMaterialType,
  BARRIER_MATERIAL_PROPS,
  ImpactZoneId,
  computeRigidBodyImpulse,
  computeZoneDamageDelta,
  createEmptyImpulseResult,
  createEmptyZoneDamageDelta,
} from '../collisions/CollisionMath';
import {
  computeFluidLeakState,
  evaluateCatastrophicDnf,
  getMobilityMaxSpeedKmh,
  isWheelTetherTriggered,
} from '../damage/VehicleDamageMath';
import {
  computeAeroLosses,
  evaluateAeroDynamics,
} from './AeroDynamicsMath';

// Shared by powered driving and scripted sections. Seventh leaves room for
// DRS up to 373 km/h at the 9,500 rpm simulation redline.
const ratios = [3.25, 2.48, 2.025, 1.697, 1.45, 1.265, 1.01] as const;
const finalDrive = 3.10;
const rpmPerMps = (finalDrive * 60) / 2.05;
const shiftRpm = 9350;

export interface ForwardPerformance {
  readonly driveScale: number;
  readonly topSpeedReductionKmh: number;
}

export interface CarInputs {
  throttle: number;   // 0.0 to 1.0
  brake: number;      // 0.0 to 1.0
  steering: number;   // -1.0 (left) to 1.0 (right)
  handbrake: boolean; // boolean
  drs?: boolean;      // F1 Drag Reduction System (Active Aero Flap Open)
}

export interface DamageState {
  overallHealth: number;    // 0 to 100
  engineHealth: number;     // 0 to 100
  suspensionLeft: number;   // 0 to 100
  suspensionRight: number;  // 0 to 100
  frontCrumple: number;     // 0.0 to 1.0 (nosecone smash)
  rearCrumple: number;      // 0.0 to 1.0
  frontWingLeftDamage: number;  // 0.0 to 1.0 (droop, scrape, bend)
  frontWingRightDamage: number; // 0.0 to 1.0
  frontWingLeftUpperFlapDetached: boolean;  // Cascade upper flaps 3 & 4 torn away
  frontWingRightUpperFlapDetached: boolean;
  frontWingLeftDetached: boolean;  // Entire left mainplane assembly torn off
  frontWingRightDetached: boolean; // Entire right mainplane assembly torn off
  frontWingLeftTetherHealth: number;  // 1.0 intact tether -> 0.0 snaps off mid-lap
  frontWingRightTetherHealth: number;
  frontWingLeftDragging: boolean;     // True when cracked/hanging wing tip scrapes asphalt
  frontWingRightDragging: boolean;
  endplateLeftDetached: boolean;
  endplateRightDetached: boolean;
  rearWingLeftDetached: boolean;   // Rear left endplate & swan-neck severed
  rearWingRightDetached: boolean;  // Rear right endplate & swan-neck severed
  drsFlapBroken: boolean;          // Upper DRS flap torn or stuck crooked
  wingLoose: boolean;
  wingDamageAmount: number;
  isTotaled: boolean;
  suspensionCamberFL: number;
  suspensionCamberFR: number;
  suspensionCamberRL: number;
  suspensionCamberRR: number;
  coolantLeakIntensity?: number;
  oilLeakIntensity?: number;
  dnfReason?: string | null;
}

export class VehiclePhysics {
  public runoff?: BarcelonaRunoff;
  // World transforms
  public position = { x: 0, y: 0.35, z: 0 };
  public yaw: number = 0;              // Heading angle in radians
  public pitch: number = 0;            // Weight transfer pitch (dive / squat)
  public roll: number = 0;             // Cornering roll angle

  // Sub-frame temporal interpolation states (for rock-solid 60-144 FPS smoothness)
  public prevPosition = { x: 0, y: 0.35, z: 0 };
  public prevYaw: number = 0;
  public prevPitch: number = 0;
  public prevRoll: number = 0;
  private smoothedLongAccel: number = 0;

  // Velocities
  public speed: number = 0;            // m/s (positive = forward, negative = reverse)
  public lateralSpeed: number = 0;     // m/s
  public angularVelocity: number = 0;  // rad/s

  // Steering
  public steerAngle: number = 0;       // Current wheel steer angle in radians
  private targetSteerAngle: number = 0;

  // Engine & Transmission
  public rpm: number = 1000;
  public engineTemp: number = 85.0;    // Engine core temperature in °C (85°C to 135°C)
  public gear: number = 1;             // -1 = R, 0 = N, 1..7 = D
  public isShifting: boolean = false;
  private shiftTimer: number = 0;

  private readonly reverseRatio = 2.80;
  private readonly maxRpm = 9500;
  private readonly idleRpm = 1000;

  // Physical specifications (High-downforce prototype racing chassis)
  public readonly mass = 1180;         // kg
  public readonly momentOfInertia = 1850; // kg·m² yaw inertia around Y axis
  public readonly wheelbase = 2.75;     // meters
  public readonly trackWidth = 1.95;    // meters
  private readonly dragCoeff = 0.28;   // Aerodynamic low-drag package calibrated for 350 km/h
  private readonly downforceCoeff = 3.8; // High-downforce ground-effect aerodynamic package

  // Telemetry & Grip (Pacejka Non-Linear Slip Dynamics)
  public slipRatio: number = 0;
  public isDrifting: boolean = false;
  // Monaco uses a special steering rack to negotiate the Fairmont hairpin.
  // Fade the additional travel out above urban cornering speeds.
  public monacoRack = false;
  public steeringLock(speedKmh: number) {
    const normal = THREE.MathUtils.lerp(0.52, 0.22, Math.min(1, speedKmh / 280) ** 0.85);
    return this.monacoRack ? normal + 0.11 * (1 - THREE.MathUtils.smoothstep(speedKmh, 45, 100)) : normal;
  }
  public rollingRadius = 2.05 / (2 * Math.PI);
  public wheelRotations = [0, 0, 0, 0];
  public visualSteerAngle: number = 0;
  public slipAngleRear: number = 0;
  public slipAngleFront: number = 0;
  public wheelSlipRatios = [0, 0, 0, 0]; // [FL, FR, RL, RR]
  private _wheelLoads = new Float32Array(4);
  public wheelSuspensionCompression = [0, 0, 0, 0]; // [FL, FR, RL, RR]
  public lateralG: number = 0;

  // --- F1 TIRE COMPOUND, WEAR DEGRADATION & PUNCTURE SYSTEM ---
  public tireCompound: TireCompoundType = 'soft';
  public tireWear: [number, number, number, number] = [0, 0, 0, 0]; // 0% (pristine) to 100% (blown/bald) [FL, FR, RL, RR]
  public isPunctured: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  public wheelEffectiveGrip: [number, number, number, number] = [1.0, 1.0, 1.0, 1.0];
  public wheelGripIndex: [number, number, number, number] = [1.0, 1.0, 1.0, 1.0]; // 0.0 to 1.0 normalized grip remaining
  public isTireCliffActive: boolean = false; // True when any tire is past cliff wear threshold
  public tireVibrationShudder: number = 0; // Chassis mechanical shudder from flat spots & carcass damage
  public tireWheelspinActive: boolean = false; // True when rear wheels break traction due to worn tires
  public tireFlatSpot: [number, number, number, number] = [0, 0, 0, 0]; // Flat-spotting wear [FL, FR, RL, RR]
  public punctureWobble: number = 0;

  // --- F1 DRS (DRAG REDUCTION SYSTEM) & MGU-K HYBRID BOOST ---
  public isDrsOpen: boolean = false;
  public wake = 0;
  public dirtyAir = 0;
  public isDrsAvailable: boolean = false;

  public get hasAnyPuncture(): boolean {
    return this.isPunctured[0] || this.isPunctured[1] || this.isPunctured[2] || this.isPunctured[3];
  }

  // Damage System & Dynamic Performance Limits
  public dynamicMaxSpeedKmh: number = 325;
  public isDamageLimiterActive: boolean = false;
  public structuralIntegrity: number = 1.0;
  private reverseEngagementTimer: number = 0;

  public damage: DamageState = {
    overallHealth: 100,
    engineHealth: 100,
    suspensionLeft: 100,
    suspensionRight: 100,
    frontCrumple: 0,
    rearCrumple: 0,
    frontWingLeftDamage: 0,
    frontWingRightDamage: 0,
    frontWingLeftUpperFlapDetached: false,
    frontWingRightUpperFlapDetached: false,
    frontWingLeftDetached: false,
    frontWingRightDetached: false,
    frontWingLeftTetherHealth: 1.0,
    frontWingRightTetherHealth: 1.0,
    frontWingLeftDragging: false,
    frontWingRightDragging: false,
    endplateLeftDetached: false,
    endplateRightDetached: false,
    rearWingLeftDetached: false,
    rearWingRightDetached: false,
    drsFlapBroken: false,
    wingLoose: false,
    wingDamageAmount: 0,
    isTotaled: false,
    suspensionCamberFL: 0,
    suspensionCamberFR: 0,
    suspensionCamberRL: 0,
    suspensionCamberRR: 0,
    coolantLeakIntensity: 0,
    oilLeakIntensity: 0,
    dnfReason: null,
  };

  // Pit Stop Repair State
  public isInPitStop: boolean = false;
  public isManagedPitSequence: boolean = false;
  public pitRepairProgress: number = 0;
  public isLockedInPit: boolean = false;

  // Sound triggers
  public onBackfire?: (isHighRpm: boolean) => void;
  public onCrash?: (impactForce: number) => void;
  public onWallImpactAudio?: (
    impactSpeed: number,
    material: BarrierMaterialType,
    zoneId: ImpactZoneId
  ) => void;
  public onPitFinish?: () => void;
  public onTireBlowout?: (wheelIdx: number) => void;

  // Reusable zero-GC collision scratch buffers
  private readonly _impulseOut = createEmptyImpulseResult();
  private readonly _damageDeltaOut = createEmptyZoneDamageDelta();

  constructor(startX: number = 0, startZ: number = 0, startYaw: number = 0) {
    this.reset(startX, startZ, startYaw);
  }

  public reset(x: number = 0, z: number = 0, yaw: number = 0): void {
    this.position.x = x;
    this.position.y = 0.35;
    this.position.z = z;
    this.yaw = yaw;
    this.prevPosition.x = x;
    this.prevPosition.y = 0.35;
    this.prevPosition.z = z;
    this.prevYaw = yaw;
    this.prevPitch = 0;
    this.prevRoll = 0;
    this.smoothedLongAccel = 0;
    this.dirtyAir = this.wake = 0;
    this.runoff?.reset();
    this.speed = 0;
    this.lateralSpeed = 0;
    this.angularVelocity = 0;
    this.steerAngle = 0;
    this.targetSteerAngle = 0;
    this.visualSteerAngle = 0;
    this.slipAngleRear = 0;
    this.slipAngleFront = 0;
    this.pitch = 0;
    this.roll = 0;
    this.gear = 1;
    this.rpm = 1000;
    this.engineTemp = 85.0;
    this.isShifting = false;
    this.shiftTimer = 0;
    this.slipRatio = 0;
    this.isDrifting = false;
    this.wheelRotations = [0, 0, 0, 0];
    this.wheelSlipRatios = [0, 0, 0, 0];
    this._wheelLoads.fill(0.25);
    this.wheelSuspensionCompression = [0, 0, 0, 0];
    this.punctureWobble = 0;
    this.lateralG = 0;
    this.structuralIntegrity = 1.0;
    this.reverseEngagementTimer = 0;
    this.isDrsOpen = false;
    this.isDrsAvailable = true;
    this.dynamicMaxSpeedKmh = 325;
    this.isDamageLimiterActive = false;
    this.isInPitStop = false;
    this.isManagedPitSequence = false;
    this.isLockedInPit = false;
    this.pitRepairProgress = 0;
    this.repairTires();
    this.repairFull();
  }

  public setTireCompound(compound: TireCompoundType): void {
    this.tireCompound = compound;
    this.repairTires();
  }

  public repairTires(): void {
    if (this.runoff) for (const w of this.runoff.wheels) w.dirt = 0;
    this.tireWear = [0, 0, 0, 0];
    this.isPunctured = [false, false, false, false];
    this.wheelEffectiveGrip = [1.0, 1.0, 1.0, 1.0];
    this.wheelGripIndex = [1.0, 1.0, 1.0, 1.0];
    this.isTireCliffActive = false;
    this.tireVibrationShudder = 0;
    this.tireWheelspinActive = false;
    this.tireFlatSpot = [0, 0, 0, 0];
    this.punctureWobble = 0;
    this.wheelSuspensionCompression = [0, 0, 0, 0];
    this.pitch = 0;
    this.roll = 0;
    this.prevPitch = 0;
    this.prevRoll = 0;
  }

  public repairFull(): void {
    this.structuralIntegrity = 1.0;
    this.dynamicMaxSpeedKmh = 325;
    this.isDamageLimiterActive = false;
    this.damage.overallHealth = 100;
    this.damage.engineHealth = 100;
    this.damage.suspensionLeft = 100;
    this.damage.suspensionRight = 100;
    this.damage.frontCrumple = 0;
    this.damage.rearCrumple = 0;
    this.damage.frontWingLeftDamage = 0;
    this.damage.frontWingRightDamage = 0;
    this.damage.frontWingLeftUpperFlapDetached = false;
    this.damage.frontWingRightUpperFlapDetached = false;
    this.damage.frontWingLeftDetached = false;
    this.damage.frontWingRightDetached = false;
    this.damage.frontWingLeftTetherHealth = 1.0;
    this.damage.frontWingRightTetherHealth = 1.0;
    this.damage.frontWingLeftDragging = false;
    this.damage.frontWingRightDragging = false;
    this.damage.endplateLeftDetached = false;
    this.damage.endplateRightDetached = false;
    this.damage.rearWingLeftDetached = false;
    this.damage.rearWingRightDetached = false;
    this.damage.drsFlapBroken = false;
    this.damage.wingLoose = false;
    this.damage.wingDamageAmount = 0;
    this.damage.isTotaled = false;
    this.damage.suspensionCamberFL = 0;
    this.damage.suspensionCamberFR = 0;
    this.damage.suspensionCamberRL = 0;
    this.damage.suspensionCamberRR = 0;
    this.damage.coolantLeakIntensity = 0;
    this.damage.oilLeakIntensity = 0;
    this.damage.dnfReason = null;
    this.pitRepairProgress = 0;
    this.repairTires();
  }

  /**
   * Main High-Grip Physics Simulation Tick
   */
  public update(dt: number, inputs: CarInputs, tuning?: ForwardPerformance): void {
    const clampedDt = Math.min(dt, 0.05);

    // Save previous snapshot for silky-smooth sub-frame temporal render interpolation
    this.prevPosition.x = this.position.x;
    this.prevPosition.y = this.position.y;
    this.prevPosition.z = this.position.z;
    this.prevYaw = this.yaw;
    this.prevPitch = this.pitch;
    this.prevRoll = this.roll;

    if (this.isLockedInPit) {
      this.speed = 0;
      this.lateralSpeed = 0;
      this.angularVelocity = 0;
      this.rpm = 1000 + Math.sin(Date.now() * 0.006) * 120;
      this.gear = 1;
      return;
    }

    this.updatePitRepair(clampedDt);

    // Terminal Mechanical DNF: shut down drive & coast wrecked chassis smoothly to rest
    const activeInputs: CarInputs = this.damage.isTotaled
      ? { throttle: 0, brake: 0.45, steering: 0, handbrake: false, drs: false }
      : inputs;
    if (this.damage.isTotaled) {
      this.rpm = Math.max(0, this.rpm - 2600 * clampedDt);
      this.speed *= Math.exp(-2.8 * clampedDt);
      this.lateralSpeed *= Math.exp(-8.0 * clampedDt);
      this.angularVelocity *= Math.exp(-6.0 * clampedDt);
    }

    const compoundConfig = TIRE_COMPOUNDS[this.tireCompound] || TIRE_COMPOUNDS.soft;
    const speedKmh = Math.abs(this.speed) * 3.6;
    const hasPuncture = this.hasAnyPuncture;

    // Fluid leaks (coolant vapor & engine/gearbox oil contamination)
    const fluidState = computeFluidLeakState(this.damage);
    this.damage.coolantLeakIntensity = fluidState.coolantLeakIntensity;
    this.damage.oilLeakIntensity = fluidState.oilLeakIntensity;
    if (fluidState.oilLeakIntensity > 0.25 && activeInputs.throttle > 0.45 && Math.abs(this.speed) > 5.0) {
      this.damage.engineHealth = Math.max(10, this.damage.engineHealth - fluidState.oilLeakIntensity * 0.65 * clampedDt);
    }

    // --- 0. MULTI-TIER PROGRESSIVE DAMAGE DEGRADATION & 130 KM/H CRITICAL LIMITER ---
    const engineHealthNorm = Math.max(0.0, Math.min(1.0, this.damage.engineHealth / 100.0));
    const overallHealthNorm = Math.max(0.0, Math.min(1.0, this.damage.overallHealth / 100.0));
    
    // Unified mechanical structural integrity (0.0 = destroyed, 1.0 = pristine)
    const structuralIntegrity = (engineHealthNorm * 0.70) + (overallHealthNorm * 0.30);
    this.structuralIntegrity = structuralIntegrity;

    // Power degrades along a smooth progressive curve:
    // Pristine: 1.0 -> 75% health: ~0.83 -> 50% health: ~0.65 -> 25% health: ~0.42 -> 0% health: 0.18
    const enginePowerFactor = Math.max(0.18, Math.pow(structuralIntegrity, 0.75));

    // Dynamic Maximum Speed Ceiling:
    // When severely/critically damaged (structuralIntegrity <= 0.20), speed is strictly capped at 130.0 km/h!
    // Reduce the healthy ceiling equally with and without DRS, before damage and slipstream.
    const MIN_CRITICAL_SPEED_KMH = 130.0;
    const MAX_PRISTINE_SPEED_KMH = (this.isDrsOpen ? 375.0 : 325.0)
      - (tuning?.topSpeedReductionKmh ?? 0) + 6 * this.wake;

    // Smooth cubic Hermite progress between critical threshold (structuralIntegrity <= 0.20) and pristine (1.0)
    const healthProgress = Math.min(1.0, Math.max(0.0, (structuralIntegrity - 0.20) / 0.80));
    const smoothProgress = healthProgress * healthProgress * (3.0 - 2.0 * healthProgress);
    const rawDynamicMaxSpeedKmh = THREE.MathUtils.lerp(
      MIN_CRITICAL_SPEED_KMH,
      MAX_PRISTINE_SPEED_KMH,
      smoothProgress
    );
    const mobilityMaxSpeedKmh = getMobilityMaxSpeedKmh(hasPuncture, this.damage);
    const isMobilityLimited = mobilityMaxSpeedKmh !== null;
    const dynamicMaxSpeedKmh = mobilityMaxSpeedKmh !== null
      ? Math.min(rawDynamicMaxSpeedKmh, mobilityMaxSpeedKmh)
      : rawDynamicMaxSpeedKmh;
    this.dynamicMaxSpeedKmh = dynamicMaxSpeedKmh;
    this.isDamageLimiterActive = structuralIntegrity < 0.82 || isMobilityLimited;

    // --- 0.1 DYNAMIC WEIGHT TRANSFER & DUAL-LAYER THERMODYNAMIC TIRE MODEL ---
    const currentLateralG = (this.speed * this.angularVelocity) / 9.81;
    this.lateralG = currentLateralG;
    const absLateralG = Math.abs(currentLateralG);
    const absSpeed = Math.abs(this.speed);
    const wearMultiplier = compoundConfig.wearRateMultiplier;

    // Asymmetric lateral & longitudinal load transfer:
    // When turning right (latG > 0), left wheels (FL, RL) are outside and heavily loaded.
    // When braking, front wheels are loaded; when accelerating, rear wheels are loaded.
    const latTransfer = THREE.MathUtils.clamp(currentLateralG * 0.35, -0.42, 0.42);
    const longTransfer = THREE.MathUtils.clamp((inputs.brake * 0.20) - (inputs.throttle * 0.15), -0.22, 0.28);

    const wheelLoads = this._wheelLoads;
    wheelLoads[0] = THREE.MathUtils.clamp(0.25 - latTransfer * 0.5 + longTransfer * 0.5, 0.04, 0.55); // FL
    wheelLoads[1] = THREE.MathUtils.clamp(0.25 + latTransfer * 0.5 + longTransfer * 0.5, 0.04, 0.55); // FR
    wheelLoads[2] = THREE.MathUtils.clamp(0.25 - latTransfer * 0.5 - longTransfer * 0.5, 0.04, 0.55); // RL
    wheelLoads[3] = THREE.MathUtils.clamp(0.25 + latTransfer * 0.5 - longTransfer * 0.5, 0.04, 0.55); // RR

    const runoff = this.runoff;
    if (runoff) {
      const drive = this.gear < 0 ? activeInputs.brake : activeInputs.throttle;
      runoff.sample(this, clampedDt, activeInputs.handbrake ? 0 : drive, wheelLoads,
        activeInputs.handbrake ? 1 : this.gear < 0 ? activeInputs.throttle : activeInputs.brake);
    }
    const cliffThreshold = compoundConfig.cliffThreshold || 80;
    let anyInCliff = false;
    let maxFlatSpot = 0;

    for (let i = 0; i < 4; i++) {
      if (this.isPunctured[i]) {
        this.tireWear[i] = 100;
        this.wheelEffectiveGrip[i] = 0.10;
        this.wheelGripIndex[i] = 0.05;
        continue;
      }

      const wheelSlip = this.wheelSlipRatios[i] || 0;
      const loadFactor = wheelLoads[i] / 0.25;
      const abrasion = 1 - 0.82 * (runoff?.wheels[i].loose ?? 0);

      // 1. Flat-spotting accumulation under intentional wheel lockup ("Bloquear"):
      if (inputs.handbrake && absSpeed > 1.0) {
        this.tireFlatSpot[i] = Math.min(1.0, this.tireFlatSpot[i] + 0.35 * clampedDt * abrasion);
      } else if (this.tireFlatSpot[i] > 0) {
        // Smooth gradual scuff cleaning if driving smoothly
        this.tireFlatSpot[i] = Math.max(0, this.tireFlatSpot[i] - 0.005 * clampedDt);
      }
      maxFlatSpot = Math.max(maxFlatSpot, this.tireFlatSpot[i]);

      // 2. Authentic F1 4-Phase Mechanical Wear Model (Scrubbing -> Plateau -> Graining -> The Cliff):
      const w = this.tireWear[i];
      let wearGrip = 1.0;

      if (w < 25) {
        // Phase 1: Scrubbing / Break-in (1.00 down to 0.965)
        wearGrip = 1.0 - (w / 25) * 0.035;
      } else if (w < 65) {
        // Phase 2: High Performance Linear Plateau (0.965 down to 0.88)
        wearGrip = 0.965 - ((w - 25) / 40) * 0.085;
      } else if (w < cliffThreshold) {
        // Phase 3: Compound Degradation & Graining (0.88 down to 0.76)
        wearGrip = 0.88 - ((w - 65) / (cliffThreshold - 65)) * 0.12;
      } else {
        // Phase 4: THE PERFORMANCE CLIFF (Acantilado de rendimiento)
        anyInCliff = true;
        const cliffT = (w - cliffThreshold) / Math.max(1, 100 - cliffThreshold);
        // Exponential collapse of grip down to 0.40 using fast algebraic approximation
        wearGrip = 0.76 - (cliffT * Math.sqrt(Math.max(0, cliffT))) * 0.38;
      }

      // Flat-spot grip deduction (up to -25% contact patch grip)
      const flatSpotPenalty = 1.0 - (this.tireFlatSpot[i] * 0.25);
      wearGrip *= flatSpotPenalty;

      // Effective cornering & longitudinal grip for this wheel (rear oil leak contaminates rear tires):
      const oilGripScale = i >= 2 ? fluidState.rearOilGripMultiplier : 1.0;
      const brokenCornerScale =
        (i === 0 && isWheelTetherTriggered(this.damage.suspensionCamberFL)) ||
        (i === 1 && isWheelTetherTriggered(this.damage.suspensionCamberFR)) ||
        (i === 2 && isWheelTetherTriggered(this.damage.suspensionCamberRL)) ||
        (i === 3 && isWheelTetherTriggered(this.damage.suspensionCamberRR))
          ? 0.42
          : 1.0;
      this.wheelEffectiveGrip[i] = compoundConfig.gripMultiplier * wearGrip * oilGripScale * brokenCornerScale;
      this.wheelGripIndex[i] = THREE.MathUtils.clamp(wearGrip * oilGripScale * brokenCornerScale, 0.05, 1.0);

      // 3. Asymmetric Real-Load Wear Accumulation:
      const baseWearDelta = (absSpeed * 0.0022) * wearMultiplier * loadFactor * clampedDt;
      const slipWear = (wheelSlip * (1.0 + Math.min(1.0, wheelSlip * 0.25)) * 2.2) * wearMultiplier * loadFactor * clampedDt;
      const brakeLockWear = (i < 2 && activeInputs.brake > 0.82 && speedKmh > 65) ? (activeInputs.brake * 1.5 * wearMultiplier * clampedDt) : 0;
      const launchBurnoutWear = (i >= 2 && activeInputs.throttle > 0.85 && speedKmh < 40.0 && this.gear === 1)
        ? (0.85 * wearMultiplier * clampedDt * Math.max(0, 1.0 - (speedKmh / 40.0)))
        : 0;

      const totalWearRate = (baseWearDelta + slipWear + brakeLockWear + launchBurnoutWear) * abrasion;
      this.tireWear[i] = Math.min(100, this.tireWear[i] + totalWearRate);

      // 100% WEAR = TIRE BLOWOUT / REVENTÓN (PINCHAZO)!
      if (this.tireWear[i] >= 100 && !this.isPunctured[i]) {
        this.isPunctured[i] = true;
        if (this.onTireBlowout) {
          this.onTireBlowout(i);
        }
      }
    }

    if (runoff) {
      for (let i = 0; i < 4; i++) {
        this.wheelEffectiveGrip[i] *= runoff.wheels[i].grip;
        this.wheelGripIndex[i] *= runoff.wheels[i].grip;
      }
    }
    this.isTireCliffActive = anyInCliff;

    const avgFrontGrip = (this.wheelEffectiveGrip[0] + this.wheelEffectiveGrip[1]) / 2;
    const avgRearGrip = (this.wheelEffectiveGrip[2] + this.wheelEffectiveGrip[3]) / 2;
    const overallGrip = (avgFrontGrip + avgRearGrip) / 2;

    // --- 0.3. F1 DRS ACTIVATION LOGIC & SAFETY CUTOFF ---
    // DRS is available whenever car rear wing is intact, tires are healthy, and car is not in pit lane.
    this.isDrsAvailable = (
      !hasPuncture &&
      !isMobilityLimited &&
      !this.damage.drsFlapBroken &&
      !this.damage.rearWingLeftDetached &&
      !this.damage.rearWingRightDetached &&
      !this.damage.isTotaled &&
      !this.isInPitStop &&
      !this.isManagedPitSequence
    );

    // ONLY the brake pedal or manual toggle closes DRS.
    if (inputs.brake > 0.05 || !this.isDrsAvailable) {
      this.isDrsOpen = false;
      inputs.drs = false;
    } else if (inputs.drs) {
      // Activated by driver command, stays open until braking or manual toggle
      this.isDrsOpen = true;
    } else {
      this.isDrsOpen = false;
    }

    // --- 1. PRECISE STEERING WITH RACING SPEED-SENSITIVE RACK RATIO ---
    // Dynamic F1 steering rack: 0.52 rad (~30 deg) at low speed, 0.38 rad (~21.8 deg) at 130-150 km/h, 0.22 rad (~12.6 deg) at 280+ km/h
    let maxLock = this.steeringLock(speedKmh);
    
    // Blown front tire impairs steering agility
    if (this.isPunctured[0] || this.isPunctured[1]) {
      maxLock *= 0.65;
    }

    const suspensionDiff = (this.damage.suspensionLeft - this.damage.suspensionRight);
    const suspensionBias = Math.abs(suspensionDiff) > 8 ? suspensionDiff * 0.0008 : 0;

    // Asymmetrical steering pull caused by flat tire drag + dragging cracked front wing
    let punctureSteerPull = 0;
    if (hasPuncture && speedKmh > 2.0) {
      const leftPunctures = (this.isPunctured[0] ? 1 : 0) + (this.isPunctured[2] ? 0.7 : 0);
      const rightPunctures = (this.isPunctured[1] ? 1 : 0) + (this.isPunctured[3] ? 0.7 : 0);
      punctureSteerPull = (leftPunctures - rightPunctures) * 0.085 * Math.min(1.0, speedKmh / 25.0);
    }

    const aeroLosses = computeAeroLosses(this.damage, this.isDrsOpen);

    let wingDragSteerPull = 0;
    if (speedKmh > 12.0) {
      const lDrag = this.damage.frontWingLeftDragging && !this.damage.frontWingLeftDetached ? 1 : 0;
      const rDrag = this.damage.frontWingRightDragging && !this.damage.frontWingRightDetached ? 1 : 0;
      if (lDrag !== rDrag) {
        wingDragSteerPull = (lDrag - rDrag) * 0.028 * Math.min(1.0, speedKmh / 120.0);
      }
      if (lDrag || rDrag) {
        // Subtle real ground friction drag from carbon wing scraping asphalt
        const dragLoss = (lDrag + rDrag) * 0.022 * clampedDt;
        this.speed *= Math.max(0.85, 1.0 - dragLoss);
      }
    }

    // Asymmetric front wing aerodynamic downforce pull at medium/high speed
    const asymSpeedNorm = THREE.MathUtils.clamp((speedKmh - 32.0) / 168.0, 0, 1.0);
    const asymFrontAeroPull =
      Math.abs(aeroLosses.frontLossLeft - aeroLosses.frontLossRight) > 0.08
        ? (aeroLosses.frontLossLeft - aeroLosses.frontLossRight) * 0.024 * asymSpeedNorm
        : 0;

    const totalSteerBias = punctureSteerPull + wingDragSteerPull + asymFrontAeroPull;
    if (Math.abs(inputs.steering) > 0.02) {
      this.targetSteerAngle = (inputs.steering * maxLock) - suspensionBias + totalSteerBias;
      const steerSpeed = (this.isPunctured[0] || this.isPunctured[1]) ? 14.0 : 24.0;
      this.steerAngle += (this.targetSteerAngle - this.steerAngle) * Math.min(1.0, steerSpeed * clampedDt);
    } else {
      // Immediate elastic snap back to center with puncture + dragging/asymmetric wing pull bias
      const casterReturnSpeed = 32.0;
      this.steerAngle += (totalSteerBias - this.steerAngle) * Math.min(1.0, casterReturnSpeed * clampedDt);
      if (Math.abs(this.steerAngle) < 0.001 && !hasPuncture && wingDragSteerPull === 0 && asymFrontAeroPull === 0) {
        this.steerAngle = 0;
      }
    }

    // --- 1.5. FORMULA 1 GROUND-EFFECT AERODYNAMIC DOWNFORCE & BALANCE ---
    const speed100 = speedKmh / 100.0;
    const baseAeroG = 1.45 * Math.pow(speed100, 1.70);
    const effectiveAeroG = baseAeroG * (1.0 - (aeroLosses.frontAeroLoss + aeroLosses.rearAeroLoss) * 0.5);
    const aeroDownforceFactor = 1.0 + Math.max(0, effectiveAeroG);
    const dynamicPeakG = compoundConfig.maxCorneringG * overallGrip * aeroDownforceFactor;
    const radius = Math.max(12.0, 2.75 / Math.max(0.015, Math.abs(this.steerAngle)));
    const latDemandG = (this.speed * this.speed) / (radius * 9.81);
    const aeroState = evaluateAeroDynamics({
      damage: this.damage,
      isDrsOpen: this.isDrsOpen,
      speedKmh,
      steerAngle: this.steerAngle,
      latDemandG,
      dynamicPeakG,
    });

    // --- 2. TRANSMISSION & ENGINE RPM WITH PROGRESSIVE CLUTCH DYNAMICS ---
    if (!this.damage.isTotaled) {
      this.updateTransmission(clampedDt, activeInputs.throttle, enginePowerFactor, structuralIntegrity);
    }

    // --- 3. LONGITUDINAL DRIVE & BRAKING (EXTREME HYPERCAR ACCELERATION OR LIMP MODE) ---
    let drivingForce = 0;
    let brakeForce = 0;
    const currentRatio = this.gear === -1 ? this.reverseRatio : (ratios[this.gear - 1] || 1.0);
    const totalGearRatio = currentRatio * finalDrive;

    // Smooth C1-continuous shift torque taper (eliminates discrete jerk/rubber-banding during gear changes)
    let shiftTorqueFactor = 1.0;
    if (this.shiftTimer > 0) {
      const phase = Math.max(0, Math.min(1.0, this.shiftTimer / 0.055));
      const dip = Math.sin(phase * Math.PI) * 0.28;
      shiftTorqueFactor = 1.0 - dip;
    }

    // Lock-up (bloqueo de neumáticos): 4 locked tires dragging on tarmac generate heavy kinetic friction deceleration
    const handbrakeDrag = (inputs.handbrake && Math.abs(this.speed) > 0.3) ? (-Math.sign(this.speed) * 28000) : 0;

    // Limp mode power reduction when wheel or suspension is broken
    const limpPowerFactor = hasPuncture ? 0.28 : isMobilityLimited ? 0.45 : 1.0;

    if (this.gear === -1) {
      // IN REVERSE GEAR:
      if (inputs.brake > 0.05) {
        const reverseEfficiency = 11500 * enginePowerFactor * limpPowerFactor * inputs.brake * shiftTorqueFactor;
        drivingForce = -reverseEfficiency;
        const maxReverseMs = mobilityMaxSpeedKmh !== null ? -(mobilityMaxSpeedKmh / 3.6) : -18.0;
        if (this.speed <= maxReverseMs) {
          drivingForce = 0;
        }
      }

      if (inputs.throttle > 0.05) {
        if (this.speed < -0.3) {
          brakeForce = inputs.throttle * 18000;
        } else {
          this.gear = 1;
          const normalizedRpm = Math.max(0, (this.rpm - this.idleRpm) / (this.maxRpm - this.idleRpm));
          const torqueEfficiency = Math.sin(normalizedRpm * Math.PI * 0.82 + 0.18) * 0.30 + 0.70;
          const baseEngineForce = 31500 * enginePowerFactor * limpPowerFactor * inputs.throttle * torqueEfficiency;
          drivingForce = (baseEngineForce * totalGearRatio) / 8.6;
        }
      }
    } else {
      // IN FORWARD GEARS (1..7):
      if (inputs.throttle > 0 && !inputs.handbrake) {
        const normalizedRpm = Math.max(0, (this.rpm - this.idleRpm) / (this.maxRpm - this.idleRpm));
        const torqueEfficiency = Math.sin(normalizedRpm * Math.PI * 0.82 + 0.18) * 0.28 + 0.72;

        // DRS Boost: When DRS is open, electric MGU-K deploys extra 45% acceleration torque
        const drsBoostFactor = this.isDrsOpen ? 1.45 : 1.0;

        // Smooth C1-continuous asymptotic top speed governor:
        let topSpeedGovernor = 1.0;
        if (hasPuncture) {
          // PUNCTURE LIMP MODE: Speed strictly limited to 38-40 km/h (<= 50 km/h)
          topSpeedGovernor = speedKmh > 36.0
            ? Math.max(0, 1.0 - Math.min(1.0, (speedKmh - 36.0) / 4.0))
            : 1.0;
        } else if (mobilityMaxSpeedKmh !== null) {
          // BROKEN SUSPENSION LIMP MODE: Speed strictly capped at <= 50 km/h
          const taperStartKmh = Math.max(0, mobilityMaxSpeedKmh - 5.0);
          topSpeedGovernor = speedKmh > taperStartKmh
            ? Math.max(0, 1.0 - Math.min(1.0, (speedKmh - taperStartKmh) / 5.0))
            : 1.0;
        } else if (speedKmh > dynamicMaxSpeedKmh - 8.0) {
          const t = Math.min(1.0, Math.max(0.0, (speedKmh - (dynamicMaxSpeedKmh - 8.0)) / 8.0));
          const smoothFactor = 3.0 * t * t - 2.0 * t * t * t;
          topSpeedGovernor = Math.max(0.0, 1.0 - smoothFactor);
        }

        const baseEngineForce = (this.damage.isTotaled ? 0 : 31500) * enginePowerFactor * limpPowerFactor * activeInputs.throttle * torqueEfficiency * shiftTorqueFactor * topSpeedGovernor * drsBoostFactor;
        const requestedDrivingForce = (baseEngineForce * totalGearRatio) / 8.6;

        // --- STANDING LAUNCH TRACTIVE LIMIT & REAR AERO TRACTION ENVELOPE ---
        const isLaunchPhase = (this.gear === 1 && speedKmh < 45.0 && !hasPuncture);
        
        const aeroGripBoost = 1.0 + Math.pow(Math.min(1.0, speedKmh / 90.0), 1.6) * 2.2 * aeroState.rearTractionAeroScale;
        const rearNormalLoad = this.mass * 9.81 * (0.55 + THREE.MathUtils.clamp(inputs.throttle * 0.12, 0, 0.20));
        const maxRearTractionForce = rearNormalLoad * avgRearGrip * 2.85 * aeroGripBoost;
        const hasRearTractionDegradation =
          this.isTireCliffActive ||
          aeroState.rearStructuralAeroLoss > 0.25 ||
          fluidState.oilLeakIntensity > 0.30;

        if (isLaunchPhase && inputs.throttle > 0.85 && requestedDrivingForce > (rearNormalLoad * avgRearGrip * 2.45)) {
          const launchTaper = THREE.MathUtils.clamp(1.0 - (speedKmh / 42.0), 0.0, 1.0);
          this.tireWheelspinActive = launchTaper > 0.08;
          
          const excessRatio = (requestedDrivingForce - (rearNormalLoad * avgRearGrip * 2.45)) / Math.max(1000, requestedDrivingForce);
          const launchGripFloor = (rearNormalLoad * avgRearGrip * 2.45) + (requestedDrivingForce - (rearNormalLoad * avgRearGrip * 2.45)) * 0.70;
          drivingForce = THREE.MathUtils.lerp(requestedDrivingForce, launchGripFloor, launchTaper);
          
          const spinSlip = THREE.MathUtils.clamp(excessRatio * 0.40 * launchTaper, 0.0, 0.50);
          this.wheelSlipRatios[2] = Math.max(this.wheelSlipRatios[2], spinSlip);
          this.wheelSlipRatios[3] = Math.max(this.wheelSlipRatios[3], spinSlip);
        } else if (hasRearTractionDegradation && requestedDrivingForce > maxRearTractionForce && absSpeed > 0.1) {
          this.tireWheelspinActive = true;
          drivingForce = maxRearTractionForce + (requestedDrivingForce - maxRearTractionForce) * 0.48;
          const spinSlip = THREE.MathUtils.clamp(
            (requestedDrivingForce - maxRearTractionForce) / Math.max(1000, requestedDrivingForce),
            0.12,
            0.45
          );
          this.wheelSlipRatios[2] = Math.max(this.wheelSlipRatios[2], spinSlip);
          this.wheelSlipRatios[3] = Math.max(this.wheelSlipRatios[3], spinSlip);
        } else {
          this.tireWheelspinActive = false;
          drivingForce = requestedDrivingForce;
        }
      } else if (inputs.throttle > 0 && inputs.handbrake) {
        drivingForce = 0;
        this.tireWheelspinActive = false;
      } else {
        this.tireWheelspinActive = false;
      }

      // Frenado mejorado con discos de carbono y carga aerodinámica real (al perder alerones sube la distancia de frenado)
      if (inputs.brake > 0.05) {
        if (this.speed > 0.35) {
          this.reverseEngagementTimer = 0;
          const aeroBrakeBoost = 1.0 + Math.min(0.65, speedKmh / 220) * aeroState.aeroBrakingScale * (1 - 0.15 * this.dirtyAir);
          const effectiveBrakeGrip = Math.max(0.40, overallGrip * (1.0 - maxFlatSpot * 0.12));
          brakeForce = -inputs.brake * 34000 * aeroBrakeBoost * effectiveBrakeGrip;
        } else {
          this.speed = 0;
          this.lateralSpeed = 0;
          // Require deliberate continuous brake hold (>0.65s) while stationary to engage Reverse
          if (!inputs.handbrake && inputs.throttle === 0 && inputs.brake > 0.5) {
            this.reverseEngagementTimer += clampedDt;
            if (this.reverseEngagementTimer > 0.65) {
              this.gear = -1;
              drivingForce = -inputs.brake * 8500 * enginePowerFactor * limpPowerFactor;
            } else {
              this.gear = 1;
              brakeForce = -inputs.brake * 18000;
              drivingForce = 0;
            }
          } else {
            this.reverseEngagementTimer = 0;
            this.gear = 1;
            drivingForce = 0;
            brakeForce = -inputs.brake * 18000;
          }
        }
      } else {
        this.reverseEngagementTimer = 0;
      }
    }

    // Aerodynamics & Continuous Rolling Resistance (DRS cuts aerodynamic drag by 52%!)
    // When panels are crumpled or wings torn, parasitic aerodynamic turbulence increases drag
    const aeroDamageDragFactor = (this.damage.frontCrumple * 0.45) +
      (this.damage.frontWingLeftDamage * 0.25) +
      (this.damage.frontWingRightDamage * 0.25) +
      (this.damage.wingDamageAmount * 0.40) +
      (this.damage.rearCrumple * 0.35) +
      (this.damage.frontWingLeftDetached ? 0.30 : 0) +
      (this.damage.frontWingRightDetached ? 0.30 : 0) +
      (this.damage.rearWingLeftDetached ? 0.35 : 0) +
      (this.damage.rearWingRightDetached ? 0.35 : 0);
    const dynamicDrag = (this.isDrsOpen ? (this.dragCoeff * 0.40) : this.dragCoeff) * (1.0 + Math.min(1.6, aeroDamageDragFactor * 1.3));
    const airResistance = 0.5 * 1.225 * dynamicDrag * (1 - 0.27 * this.wake) * 2.05 * Math.sign(this.speed) * (this.speed * this.speed);
    
    // Count punctured tires to add rim-on-asphalt friction
    const puncturedCount = (this.isPunctured[0] ? 1 : 0) + (this.isPunctured[1] ? 1 : 0) + (this.isPunctured[2] ? 1 : 0) + (this.isPunctured[3] ? 1 : 0);
    const punctureRollingDrag = puncturedCount * 2800 * Math.tanh(this.speed / 0.4);

    // Severe tire degradation rolling resistance (delaminating rubber drag above 75% wear)
    const maxTireWear = Math.max(this.tireWear[0], this.tireWear[1], this.tireWear[2], this.tireWear[3]);
    const deadTireDrag = maxTireWear > 75.0
      ? ((maxTireWear - 75.0) / 25.0) * 1450.0 * Math.tanh(this.speed / 0.4)
      : 0;

    const rollingResistance = (0.010 * this.mass * 9.81 * Math.tanh(this.speed / 0.4)) + punctureRollingDrag + deadTireDrag;

    // Hard Limp Mode Brake drag if over limit while wheel punctured or suspension broken
    const limpOverspeedBrake =
      isMobilityLimited && speedKmh > mobilityMaxSpeedKmh!
        ? -Math.sign(this.speed) *
          (hasPuncture ? 16500 : Math.min(24000, 12000 + (speedKmh - mobilityMaxSpeedKmh!) * 950))
        : 0;

    // Progressive Overspeed Drag when vehicle exceeds its current damage speed ceiling (e.g. if damaged at high speed)
    let damageOverspeedBrake = 0;
    if (!isMobilityLimited && speedKmh > dynamicMaxSpeedKmh) {
      const excessKmh = speedKmh - dynamicMaxSpeedKmh;
      // Exponentially progressive aerodynamic & mechanical dissipation to bring car smoothly back under its ceiling
      damageOverspeedBrake = -Math.sign(this.speed) * Math.min(22000, excessKmh * 880);
    }

    // Scale forward thrust after traction calculations. Leave pedal travel,
    // wheelspin, shift thresholds, reverse and braking forces untouched.
    if (tuning && drivingForce > 0) drivingForce *= tuning.driveScale;

    const preStepSpeed = this.speed;
    const netLongForce = drivingForce + brakeForce + handbrakeDrag + limpOverspeedBrake + damageOverspeedBrake - airResistance - rollingResistance;
    const longAccel = netLongForce / this.mass;
    if (runoff?.loose) {
      this.speed = runoff.longitudinal(this, drivingForce / this.mass, (brakeForce + handbrakeDrag) / this.mass,
        (limpOverspeedBrake + damageOverspeedBrake - airResistance - rollingResistance) / this.mass, clampedDt);
    } else {
      this.speed += longAccel * clampedDt;
    }

    if (mobilityMaxSpeedKmh !== null) {
      const maxMobilityMs = mobilityMaxSpeedKmh / 3.6;
      if (Math.abs(preStepSpeed) <= maxMobilityMs + 0.05 && Math.abs(this.speed) > maxMobilityMs) {
        this.speed = Math.sign(this.speed) * maxMobilityMs;
      }
    }

    // Firm clamp when handbrake is engaged at low speed (guarantees rock-solid grid clamping)
    if (inputs.handbrake && Math.abs(this.speed) < 1.2) {
      this.speed = 0;
      this.lateralSpeed = 0;
      if (this.gear === -1) {
        this.gear = 1;
      }
    }

    // Natural friction decay when coasting (much faster when punctured!)
    if (inputs.throttle === 0 && inputs.brake === 0 && !inputs.handbrake) {
      const coastDecay = hasPuncture ? 2.5 : 0.30;
      this.speed *= Math.exp(-coastDecay * clampedDt);
      if (Math.abs(this.speed) < 0.02) this.speed = 0;
    }

    // --- 4. RACING CORNERING MODES (LOCKUP / PUNCTURE / CONNECTED F1 AERO BALANCE) ---
    // 4-WHEEL LOCKUP ("Bloquear" button / Space bar):
    const isLockupActive = inputs.handbrake && absSpeed > 0.3;

    // Severe puncture instability:
    const isBlownTireSlide = hasPuncture && speedKmh > 20.0 && Math.abs(this.steerAngle) > 0.12;

    // Aerodynamic rear-wing instability at high speed:
    const isAeroOversteerSlide = aeroState.balanceMode === 'oversteer' && aeroState.aeroLateralDeficit > 0.18 && speedKmh > 90.0;

    // F1 cars run strictly on rails when healthy: only lockup, blown tires, or lost rear aero wing slide.
    this.isDrifting = isLockupActive || isBlownTireSlide || isAeroOversteerSlide;

    // --- 5. RACING YAW & PROGRESSIVE LOCKUP / STEERING CONTROL DYNAMICS ---
    if (absSpeed > 0.2) {
      if (isLockupActive) {
        // --- 4-WHEEL LOCKUP: DERRAPE RECTO & PÉRDIDA TOTAL DE DIRECCIÓN MIENTRAS SE PULSA ---
        // 1. Al bloquear neumáticos, las ruedas pierden totalmente el agarre direccional.
        // Se neutraliza cualquier par de giro (yaw torque = 0), impidiendo que el volante dirija el coche.
        this.angularVelocity *= Math.exp(-35.0 * clampedDt);
        if (Math.abs(this.angularVelocity) < 0.001) this.angularVelocity = 0;

        // 2. El coche derrapa recto en su línea de avance: la velocidad lateral se amortigua en seco
        this.lateralSpeed *= Math.exp(-32.0 * clampedDt);
        if (Math.abs(this.lateralSpeed) < 0.005) this.lateralSpeed = 0;

        // 3. Frotamiento cinético directo decelerando el avance
        if (!runoff?.loose) this.speed *= Math.exp(-0.45 * clampedDt);

        // La orientación visual de las ruedas sigue el volante
        this.visualSteerAngle = this.steerAngle;
      } else if (isBlownTireSlide) {
        // Comportamiento de neumático pinchado
        const kickDir = Math.sign(this.steerAngle);
        this.lateralSpeed += kickDir * 9.0 * clampedDt;
        const maxLatSpeed = Math.min(6.5, Math.max(2.5, absSpeed * 0.35));
        this.lateralSpeed = THREE.MathUtils.clamp(this.lateralSpeed, -maxLatSpeed, maxLatSpeed);
        const oversteerMoment = Math.sign(this.lateralSpeed || 1) * Math.min(1.5, Math.abs(this.lateralSpeed) * 0.22);
        const steerTorque = this.steerAngle * 2.8 * avgFrontGrip;
        const targetYawVel = steerTorque + oversteerMoment - this.angularVelocity * 1.15;
        this.angularVelocity += (targetYawVel - this.angularVelocity) * Math.min(1.0, 20.0 * clampedDt);
        this.lateralSpeed *= Math.exp(-9.5 * clampedDt);
        this.visualSteerAngle = THREE.MathUtils.clamp(this.steerAngle, -0.65, 0.65);
      } else {
        // --- CONDUCCIÓN F1 DE ALTO AGARRE + BALANCE AERODINÁMICO REAL ---
        const speedFactor = THREE.MathUtils.clamp(1.0 - (speedKmh / 380) * 0.15, 0.85, 1.0);
        
        // Understeer vs Oversteer balance combining tire grip + front/rear wing aerodynamic downforce
        const effectiveFrontGrip = avgFrontGrip * aeroState.frontTurnGripScale * (1 - 0.10 * this.dirtyAir);
        const effectiveRearGrip = avgRearGrip * THREE.MathUtils.lerp(1.0, aeroState.rearAeroRetention, aeroState.aeroSpeedAuthority * 0.65);
        const frontRearBalance = effectiveFrontGrip / Math.max(0.25, effectiveRearGrip);
        const understeerFactor = THREE.MathUtils.clamp(frontRearBalance, 0.45, 1.15);
        
        const turnPower = 3.65 * effectiveFrontGrip * speedFactor * Math.min(1.0, understeerFactor) * aeroState.turnClampFactor;
        let targetSteerYaw = (this.steerAngle * turnPower + aeroState.oversteerYawRate) * Math.sign(this.speed);

        // Flat-spot steering wheel shudder:
        if (maxFlatSpot > 0.08 && speedKmh > 20.0) {
          const shudderFreq = this.wheelRotations[0] * 2.0;
          const flatKick = Math.sin(shudderFreq) * maxFlatSpot * 0.045 * Math.min(1.0, speedKmh / 50.0);
          targetSteerYaw += flatKick;
        }

        // Puncture yaw torque pull (Asymmetrical dragging)
        if (hasPuncture && speedKmh > 3.0) {
          const leftPunctures = (this.isPunctured[0] ? 1 : 0) + (this.isPunctured[2] ? 0.6 : 0);
          const rightPunctures = (this.isPunctured[1] ? 1 : 0) + (this.isPunctured[3] ? 0.6 : 0);
          const pullYaw = (leftPunctures - rightPunctures) * 0.65 * Math.min(1.0, speedKmh / 25.0);
          targetSteerYaw += pullYaw;
        }

        const gripYawResponse = aeroState.balanceMode === 'understeer' ? 28.0 : 45.0;
        if (runoff?.loose) {
          runoff.steer(this, activeInputs, clampedDt, targetSteerYaw, gripYawResponse, aeroState.lateralDamping);
        } else {
          this.angularVelocity += (targetSteerYaw - this.angularVelocity) * Math.min(1.0, gripYawResponse * clampedDt);
        }

        if (aeroState.lateralWashAccel !== 0) {
          this.lateralSpeed += aeroState.lateralWashAccel * Math.sign(this.speed) * clampedDt;
          this.lateralSpeed = THREE.MathUtils.clamp(this.lateralSpeed, -7.5, 7.5);
        }

        // On-rails when aero is balanced (damping=45), progressive lateral slide when aero downforce is lost
        if (!runoff?.loose) this.lateralSpeed *= Math.exp(-aeroState.lateralDamping * clampedDt);
        if (Math.abs(this.lateralSpeed) < 0.005) this.lateralSpeed = 0;

        this.visualSteerAngle = this.steerAngle;
      }
    } else {
      if (runoff?.loose) this.lateralSpeed *= Math.exp(-6 * clampedDt);
      this.angularVelocity *= (1.0 - 28.0 * clampedDt);
      if (Math.abs(this.angularVelocity) < 0.001) this.angularVelocity = 0;
      this.visualSteerAngle = this.steerAngle;
      this.isDrifting = false;
    }

    this.slipAngleFront = aeroState.balanceMode === 'understeer' ? aeroState.aeroLateralDeficit * 0.25 : 0;
    this.slipAngleRear = absSpeed > 1.0 ? Math.atan2(Math.abs(this.lateralSpeed), absSpeed) : 0;

    this.yaw += this.angularVelocity * clampedDt;

    // --- 6. 4-WHEEL INDEPENDENT SLIP RATIOS & SUSPENSION LOAD TRANSFER ---
    const lateralG = (this.speed * this.angularVelocity) / 9.81;
    this.lateralG = lateralG;

    // Lateral Load Transfer: Outside wheels compress, inside wheels unload
    const loadTransfer = THREE.MathUtils.clamp(lateralG * 0.35, -0.42, 0.42);
    const loadLeft = 0.5 - loadTransfer;
    const loadRight = 0.5 + loadTransfer;

    // Suspension compression delta (meters) + Flat tire compression drop (-0.08m on deflated corners)
    this.wheelSuspensionCompression[0] = (-loadTransfer * 0.028) - (this.isPunctured[0] ? 0.085 : 0); // FL
    this.wheelSuspensionCompression[1] = (loadTransfer * 0.028) - (this.isPunctured[1] ? 0.085 : 0);  // FR
    this.wheelSuspensionCompression[2] = (-loadTransfer * 0.034) - (this.isPunctured[2] ? 0.085 : 0); // RL
    this.wheelSuspensionCompression[3] = (loadTransfer * 0.034) - (this.isPunctured[3] ? 0.085 : 0);  // RR

    // Realistic wheel slip ratios [FL, FR, RL, RR]
    const brakeSlip = 0; // Pure F1 carbon braking never slips / skids (0 derrapes)
    const launchSlip = (inputs.throttle > 0.85 && speedKmh < 35.0 && this.gear === 1 && !inputs.handbrake)
      ? 0.28 * Math.max(0, 1.0 - (speedKmh / 35.0))
      : 0;
    const aeroFrontSlip =
      aeroState.balanceMode === 'understeer' || aeroState.balanceMode === 'washout'
        ? Math.min(0.35, aeroState.aeroLateralDeficit * 0.22)
        : 0;
    const aeroRearSlip =
      aeroState.balanceMode === 'oversteer' || aeroState.balanceMode === 'washout'
        ? Math.min(0.45, aeroState.aeroLateralDeficit * 0.30)
        : 0;

    for (let i = 0; i < 4; i++) {
      if (this.isPunctured[i]) {
        this.wheelSlipRatios[i] = Math.min(1.0, Math.max(0.65, absSpeed / 12.0));
      } else if (isLockupActive) {
        // Bloqueo total de neumáticos: 4 ruedas arrastrando goma sobre asfalto recto
        this.wheelSlipRatios[i] = 0.95;
      } else {
        const isRear = i >= 2;
        const baseSlip = isRear ? launchSlip : brakeSlip;
        const aeroSlip = isRear ? aeroRearSlip : aeroFrontSlip;
        this.wheelSlipRatios[i] = Math.max(baseSlip, aeroSlip);
      }
    }

    if (runoff) runoff.suspension(this, clampedDt, isLockupActive);
    this.slipRatio = Math.max(
      this.wheelSlipRatios[0],
      this.wheelSlipRatios[1],
      this.wheelSlipRatios[2],
      this.wheelSlipRatios[3]
    );

    // --- 7. INTEGRATE WORLD VELOCITY (DUAL-AXIS TRACKING) ---
    const forwardX = Math.sin(this.yaw);
    const forwardZ = Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    const worldVx = (forwardX * this.speed) + (rightX * this.lateralSpeed);
    const worldVz = (forwardZ * this.speed) + (rightZ * this.lateralSpeed);

    this.position.x += worldVx * clampedDt;
    this.position.z += worldVz * clampedDt;

    // --- 8. CHASSIS BODY LEAN DYNAMICS & PUNCTURE / FLAT-SPOT SHUDDER WOBBLE ---
    // Rhythmic vibration / thumping when driving on flat tire
    if (hasPuncture && speedKmh > 2.0) {
      const wobbleFreq = this.wheelRotations[0] * 2.0;
      this.punctureWobble = Math.sin(wobbleFreq) * 0.028 * Math.min(1.0, speedKmh / 20.0);
    } else {
      this.punctureWobble = 0;
    }

    // Flat-spotting high-frequency mechanical shudder:
    let flatSpotVibration = 0;
    if (maxFlatSpot > 0.08 && speedKmh > 15.0) {
      const vibFreq = (absSpeed / (2.05 / (2 * Math.PI))) * 2.0;
      flatSpotVibration = Math.sin(vibFreq * Math.PI * 2.0) * maxFlatSpot * 0.018 * Math.min(1.0, speedKmh / 40.0);
    }
    this.tireVibrationShudder = flatSpotVibration;

    this.pitch = this.punctureWobble * 0.5 + flatSpotVibration * 0.45 + (runoff?.pitch ?? 0);
    const maxRoll = 0.040;
    const targetRoll = THREE.MathUtils.clamp(lateralG * 0.022, -maxRoll, maxRoll) + this.punctureWobble + flatSpotVibration * 0.60 + (runoff?.roll ?? 0);
    this.roll += (targetRoll - this.roll) * Math.min(1.0, 18.0 * clampedDt);

    // --- 9. FORWARD WHEEL ROLLING (BLOQUEO DETIENE LAS 4 RUEDAS) ---
    const wheelRotSpeed = this.speed / this.rollingRadius;
    if (isLockupActive) {
      // Las 4 ruedas se bloquean inmóviles arrastrándose sobre el asfalto (lockup)
    } else {
      this.wheelRotations[0] += wheelRotSpeed * clampedDt;
      this.wheelRotations[1] += wheelRotSpeed * clampedDt;
      this.wheelRotations[2] += wheelRotSpeed * clampedDt;
      this.wheelRotations[3] += wheelRotSpeed * clampedDt;
    }
  }

  // Autopilot moves the chassis directly in the pit lane and behind the
  // safety car. Rejoin normal physics in a gear compatible with that speed.
  public matchGearToSpeed(): void {
    const shaft = Math.abs(this.speed) * rpmPerMps;
    this.gear = 1;
    while (this.gear < ratios.length && shaft * ratios[this.gear - 1] > shiftRpm) this.gear++;
    this.rpm = THREE.MathUtils.clamp(shaft * ratios[this.gear - 1], this.idleRpm, this.maxRpm);
    this.shiftTimer = 0;
    this.isShifting = false;
  }

  private updateTransmission(dt: number, throttle: number, powerFactor: number, structuralIntegrity: number = 1.0): void {
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      if (this.shiftTimer <= 0) {
        this.isShifting = false;
      }
    }

    // Engine redline ceiling dynamically drops when heavily damaged to protect broken valvetrain
    const damageRpmLimit = structuralIntegrity < 0.20 ? 6600 : (structuralIntegrity < 0.50 ? 7900 : this.maxRpm);
    const effectiveMaxRpm = Math.min(this.maxRpm, damageRpmLimit);

    if (this.gear === -1) {
      const targetReverseRpm = Math.min(effectiveMaxRpm, this.idleRpm + Math.abs(this.speed) * 420 + throttle * 1500);
      this.rpm += (targetReverseRpm - this.rpm) * (1.0 - Math.exp(-14.0 * dt));
      this.rpm = THREE.MathUtils.clamp(this.rpm, this.idleRpm, effectiveMaxRpm);
      return;
    }

    const currentRatio = ratios[this.gear - 1] || 1.0;
    const speedRatioRpm = Math.abs(this.speed) * currentRatio * rpmPerMps;

    // Progressive Launch Clutch Model (eliminates RPM collapse and acceleration jolt)
    // In 1st gear, clutch smoothly locks up from 0 to 4.5 m/s (~16.2 km/h)
    const clutchEngagement = this.gear === 1
      ? Math.min(1.0, Math.max(0.0, Math.abs(this.speed) / 4.5))
      : 1.0;

    const launchTargetRpm = this.idleRpm + Math.pow(throttle, 1.15) * (effectiveMaxRpm - this.idleRpm);
    const targetRpm = THREE.MathUtils.lerp(
      launchTargetRpm,
      Math.max(this.idleRpm, speedRatioRpm),
      clutchEngagement
    );

    // Misfire flutter on damaged engine under heavy throttle
    let misfireOffset = 0;
    if (structuralIntegrity < 0.35 && throttle > 0.45 && Math.abs(this.speed) > 1.5) {
      const wobble = Math.sin(Date.now() * 0.045);
      misfireOffset = wobble * (1.0 - structuralIntegrity) * 260;
    }

    const rpmResponseRate = this.isShifting ? 32.0 : 18.0;
    this.rpm += (targetRpm - this.rpm) * (1.0 - Math.exp(-rpmResponseRate * dt));
    this.rpm = THREE.MathUtils.clamp(this.rpm + misfireOffset, this.idleRpm, effectiveMaxRpm);

    // Use wheel speed as well as revs so a slipping launch clutch cannot
    // cause a false upshift. Leave a speed gap before selecting a lower gear.
    const threshold = Math.min(effectiveMaxRpm - 120, shiftRpm * Math.max(0.78, powerFactor));
    const lowerRpm = this.gear > 1 ? Math.abs(this.speed) * ratios[this.gear - 2] * rpmPerMps : Infinity;
    if (!this.isShifting && this.gear > 0 && this.gear < ratios.length &&
        this.rpm > threshold && speedRatioRpm > threshold && this.speed > 0) {
      this.gear++;
      this.isShifting = true;
      this.shiftTimer = 0.055;
      if (this.onBackfire) this.onBackfire(false);
    } else if (!this.isShifting && lowerRpm < threshold * 0.91) {
      this.gear--;
      this.isShifting = true;
      this.shiftTimer = 0.055;
    }

    // --- ENGINE TEMPERATURE THERMODYNAMICS (°C) ---
    // Damaged radiators & coolant leaks cause engine temperature to climb rapidly
    const fluidThermals = computeFluidLeakState(this.damage);
    const radiatorDamagePenalty = (1.0 - structuralIntegrity) * 18.0 + fluidThermals.extraThermalRiseC;
    const rpmLoad = (this.rpm - this.idleRpm) / (this.maxRpm - this.idleRpm);
    const radiatorCooling = (Math.min(1.0, Math.abs(this.speed) / 75.0) * 8.0) * structuralIntegrity * (1.0 - fluidThermals.coolantLeakIntensity * 0.65);
    const targetTemp = 85.0 + (rpmLoad * 32.0) + (throttle * 16.0) + radiatorDamagePenalty - radiatorCooling;
    this.engineTemp += (targetTemp - this.engineTemp) * (1.0 - Math.exp(-0.45 * dt));
  }

  /**
   * Multi-zone rigid-body directional impact handler with point-of-contact torque (tau = r × J),
   * physical barrier material response, and zone-specific structural damage.
   */
  public handleDirectionalImpact(
    normalX: number,
    normalZ: number,
    penetration: number,
    rX: number,
    rZ: number,
    zoneId: ImpactZoneId,
    material: BarrierMaterialType = 'concrete_armco',
    isStaticSolid: boolean = true
  ): number {
    // 1. Solid barrier separation: prevents tunneling or getting stuck inside walls
    const push = isStaticSolid ? Math.max(penetration, 0.035) : Math.min(penetration, 0.25);
    this.position.x += normalX * push;
    this.position.z += normalZ * push;

    const forwardX = Math.sin(this.yaw);
    const forwardZ = Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    const carVx = forwardX * this.speed + rightX * this.lateralSpeed;
    const carVz = forwardZ * this.speed + rightZ * this.lateralSpeed;

    const hit = computeRigidBodyImpulse(
      carVx,
      carVz,
      this.angularVelocity,
      rX,
      rZ,
      normalX,
      normalZ,
      this.mass,
      this.momentOfInertia,
      material,
      this._impulseOut
    );

    if (!hit) return 0;

    const props = BARRIER_MATERIAL_PROPS[material];
    const closingSpeed = this._impulseOut.closingSpeed;
    const impactKmh = closingSpeed * 3.6;

    // 2. Apply physically accurate translational + rotational impulse
    const newVx = carVx + this._impulseOut.deltaVx;
    const newVz = carVz + this._impulseOut.deltaVz;

    const newFwdSpeed = newVx * forwardX + newVz * forwardZ;
    const newLatSpeed = newVx * rightX + newVz * rightZ;

    // Energy absorption tuned by barrier material (soft Tecpro absorbs more than Armco)
    this.speed = Math.max(-2.5, newFwdSpeed * props.energyRetention + (newFwdSpeed < 0 ? 0 : newFwdSpeed * 0.22));
    this.lateralSpeed = newLatSpeed * (0.45 + props.energyRetention * 0.35);

    // Combine real impact torque with gentle glancing cap so hits feel visceral yet controllable
    const nextOmega = this.angularVelocity + this._impulseOut.deltaOmega * 0.72;
    this.angularVelocity = THREE.MathUtils.clamp(nextOmega, -3.4, 3.4);

    // 3. Apply zone-specific structural damage
    if (impactKmh > 10.0) {
      this.applyZoneDamage(zoneId, impactKmh, material);
      if (this.onWallImpactAudio) {
        this.onWallImpactAudio(closingSpeed, material, zoneId);
      } else if (this.onCrash) {
        this.onCrash(closingSpeed);
      }
    }

    return impactKmh;
  }

  /**
   * Applies zone-specific structural damage increments computed from pure CollisionMath.
   */
  public applyZoneDamage(
    zoneId: ImpactZoneId,
    impactKmh: number,
    material: BarrierMaterialType = 'concrete_armco'
  ): void {
    const d = this._damageDeltaOut;
    computeZoneDamageDelta(zoneId, impactKmh, material, d);
    if (d.overallDamage <= 0) return;

    this.damage.frontCrumple = Math.min(1.0, this.damage.frontCrumple + d.frontCrumpleAdd);
    this.damage.rearCrumple = Math.min(1.0, this.damage.rearCrumple + d.rearCrumpleAdd);
    this.damage.engineHealth = Math.max(10, this.damage.engineHealth - d.engineDamage);
    this.damage.frontWingLeftDamage = Math.min(1.0, this.damage.frontWingLeftDamage + d.frontWingLeftDamageAdd);
    this.damage.frontWingRightDamage = Math.min(1.0, this.damage.frontWingRightDamage + d.frontWingRightDamageAdd);
    this.damage.suspensionLeft = Math.max(15, this.damage.suspensionLeft - d.suspensionLeftDamage);
    this.damage.suspensionRight = Math.max(15, this.damage.suspensionRight - d.suspensionRightDamage);
    this.damage.suspensionCamberFL = Math.min(0.24, this.damage.suspensionCamberFL + d.camberFLAdd);
    this.damage.suspensionCamberFR = Math.min(0.24, this.damage.suspensionCamberFR + d.camberFRAdd);
    this.damage.suspensionCamberRL = Math.min(0.20, this.damage.suspensionCamberRL + d.camberRLAdd);
    this.damage.suspensionCamberRR = Math.min(0.20, this.damage.suspensionCamberRR + d.camberRRAdd);

    if (d.detachEndplateL) this.damage.endplateLeftDetached = true;
    if (d.detachEndplateR) this.damage.endplateRightDetached = true;
    if (d.detachFwUpperL || this.damage.frontWingLeftDamage > 0.55) this.damage.frontWingLeftUpperFlapDetached = true;
    if (d.detachFwUpperR || this.damage.frontWingRightDamage > 0.55) this.damage.frontWingRightUpperFlapDetached = true;
    if (d.detachFwMainL || this.damage.frontWingLeftDamage > 0.85) this.damage.frontWingLeftDetached = true;
    if (d.detachFwMainR || this.damage.frontWingRightDamage > 0.85) this.damage.frontWingRightDetached = true;
    if (d.detachRearWingL) this.damage.rearWingLeftDetached = true;
    if (d.detachRearWingR) this.damage.rearWingRightDetached = true;
    if (d.breakDrs) this.damage.drsFlapBroken = true;
    if (d.loosenRearWing) this.damage.wingLoose = true;
    this.damage.wingDamageAmount = Math.min(1.0, this.damage.wingDamageAmount + d.wingDamageAdd);

    if (d.punctureWheelIdx >= 0 && !this.isPunctured[d.punctureWheelIdx]) {
      this.isPunctured[d.punctureWheelIdx] = true;
      if (this.onTireBlowout) this.onTireBlowout(d.punctureWheelIdx);
    }

    this.damage.overallHealth = Math.max(0, this.damage.overallHealth - d.overallDamage);
    const dnfCheck = evaluateCatastrophicDnf(this.damage);
    if (dnfCheck.isDnf) {
      this.damage.isTotaled = true;
      this.damage.dnfReason = dnfCheck.reason;
    }
  }

  /**
   * Backward-compatible collision handler delegating to handleDirectionalImpact.
   */
  public handleCollision(
    normalX: number,
    normalZ: number,
    penetration: number,
    isStaticSolid: boolean = true
  ): void {
    const forwardX = Math.sin(this.yaw);
    const forwardZ = Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    const localDot = forwardX * -normalX + forwardZ * -normalZ;
    const localRight = rightX * -normalX + rightZ * -normalZ;

    let zoneId: ImpactZoneId = 'NOSE_TIP';
    if (localDot > 0.25) {
      zoneId = localRight < -0.15 ? 'FW_L' : localRight > 0.15 ? 'FW_R' : 'NOSE_TIP';
    } else if (localDot < -0.25) {
      zoneId = 'REAR_DIFFUSER_WING';
    } else {
      zoneId = localRight >= 0 ? 'SIDEPOD_R' : 'SIDEPOD_L';
    }

    const rX = -normalX * 1.15;
    const rZ = -normalZ * 1.15;
    this.handleDirectionalImpact(normalX, normalZ, penetration, rX, rZ, zoneId, 'concrete_armco', isStaticSolid);
  }

  private updatePitRepair(dt: number): void {
    if (this.isManagedPitSequence) return;
    if (this.isInPitStop && Math.abs(this.speed) < 2.0) {
      if (
        this.damage.overallHealth < 100 ||
        this.damage.engineHealth < 100 ||
        this.damage.frontCrumple > 0 ||
        this.damage.frontWingLeftDamage > 0 ||
        this.damage.frontWingRightDamage > 0 ||
        this.damage.frontWingLeftDetached ||
        this.damage.frontWingRightDetached ||
        this.damage.rearWingLeftDetached ||
        this.damage.rearWingRightDetached ||
        this.damage.drsFlapBroken
      ) {
        const repairRate = 34.0;
        this.damage.overallHealth = Math.min(100, this.damage.overallHealth + repairRate * dt);
        this.damage.engineHealth = Math.min(100, this.damage.engineHealth + repairRate * dt);
        this.damage.suspensionLeft = Math.min(100, this.damage.suspensionLeft + repairRate * dt);
        this.damage.suspensionRight = Math.min(100, this.damage.suspensionRight + repairRate * dt);
        this.damage.frontCrumple = Math.max(0, this.damage.frontCrumple - (0.38 * dt));
        this.damage.rearCrumple = Math.max(0, this.damage.rearCrumple - (0.38 * dt));
        this.damage.frontWingLeftDamage = Math.max(0, this.damage.frontWingLeftDamage - (0.45 * dt));
        this.damage.frontWingRightDamage = Math.max(0, this.damage.frontWingRightDamage - (0.45 * dt));
        this.damage.wingDamageAmount = Math.max(0, this.damage.wingDamageAmount - (0.45 * dt));
        this.damage.suspensionCamberFL = Math.max(0, this.damage.suspensionCamberFL - (0.2 * dt));
        this.damage.suspensionCamberFR = Math.max(0, this.damage.suspensionCamberFR - (0.2 * dt));
        this.damage.suspensionCamberRL = Math.max(0, this.damage.suspensionCamberRL - (0.2 * dt));
        this.damage.suspensionCamberRR = Math.max(0, this.damage.suspensionCamberRR - (0.2 * dt));
        this.damage.frontWingLeftUpperFlapDetached = false;
        this.damage.frontWingRightUpperFlapDetached = false;
        this.damage.frontWingLeftDetached = false;
        this.damage.frontWingRightDetached = false;
        this.damage.frontWingLeftTetherHealth = 1.0;
        this.damage.frontWingRightTetherHealth = 1.0;
        this.damage.frontWingLeftDragging = false;
        this.damage.frontWingRightDragging = false;
        this.damage.endplateLeftDetached = false;
        this.damage.endplateRightDetached = false;
        this.damage.rearWingLeftDetached = false;
        this.damage.rearWingRightDetached = false;
        this.damage.drsFlapBroken = false;
        this.damage.wingLoose = false;
        this.damage.isTotaled = false;
        this.damage.coolantLeakIntensity = 0;
        this.damage.oilLeakIntensity = 0;
        this.damage.dnfReason = null;

        this.pitRepairProgress = this.damage.overallHealth / 100;

        if (this.damage.overallHealth >= 99.8) {
          this.repairFull();
          if (this.onPitFinish) {
            this.onPitFinish();
          }
        }
      }
    } else {
      this.pitRepairProgress = 0;
    }
  }

  /**
   * Sub-frame temporal interpolation: position
   */
  public getInterpolatedPosition(alpha: number, out: THREE.Vector3): void {
    out.x = this.prevPosition.x + (this.position.x - this.prevPosition.x) * alpha;
    out.y = this.prevPosition.y + (this.position.y - this.prevPosition.y) * alpha;
    out.z = this.prevPosition.z + (this.position.z - this.prevPosition.z) * alpha;
  }

  /**
   * Sub-frame temporal interpolation: yaw with wrap-around correction
   */
  public getInterpolatedYaw(alpha: number): number {
    let diff = this.yaw - this.prevYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return this.prevYaw + diff * alpha;
  }

  /**
   * Sub-frame temporal interpolation: pitch
   */
  public getInterpolatedPitch(_alpha: number): number {
    return 0;
  }

  /**
   * Sub-frame temporal interpolation: roll
   */
  public getInterpolatedRoll(alpha: number): number {
    return this.prevRoll + (this.roll - this.prevRoll) * alpha;
  }
}
