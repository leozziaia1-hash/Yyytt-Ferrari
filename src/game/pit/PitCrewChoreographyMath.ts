/**
 * PitCrewChoreographyMath.ts - Pure mechanical kinematics for Phase 3 F1 pit crew props & roles
 *
 * Covers:
 * 1. Articulated quick-lift trolley jack lever & cradle kinematics (real handle push-down -> cradle lift-up).
 * 2. Dual-mechanic front wing / nosecone carry trajectory & endplate grip anchors.
 * 3. Rear wing & DRS hydraulic actuator calibration target trajectory.
 */

import type { Vec3 } from './PitBoxLayoutMath';

export interface JackKinematicsResult {
  /** Lift cradle height above tarmac (meters) */
  cradleHeightY: number;
  /** Pivot angle around local +X axis for the hinged lifting arm */
  cradlePitchX: number;
  /** Lever pivot angle around local +X axis (negative = pulled down/back to raise car) */
  leverAngleX: number;
  /** Left hand grip target in jack-local coordinates */
  leftGripLocal: Vec3;
  /** Right hand grip target in jack-local coordinates */
  rightGripLocal: Vec3;
  /** Mechanic crouch pelvis drop synchronized with pressing the lever */
  operatorPelvisDrop: number;
  /** Mechanic forward torso lean synchronized with pressing the lever */
  operatorTorsoPitch: number;
}

export interface WingCarryTransform {
  position: Vec3;
  pitchX: number;
  rollZ: number;
  /** Left mechanic grip offset in wing-local coordinates (+X_local = left endplate? Using CarModel basis: -X_local = sideL) */
  leftEndplateGripLocal: Vec3;
  rightEndplateGripLocal: Vec3;
}

export const FRONT_WING_MOUNT_FWD = 2.14;
export const REAR_DRS_MOUNT_FWD = -1.86;
export const REAR_DRS_MOUNT_Y = 0.88;

export const JACK_DIMENSIONS = {
  pivotY: 0.14,
  pivotZ: 0.42,
  leverLength: 0.92,
  /** Lever rests upright-angled (+0.34 rad from vertical toward mechanic) and pulls down/back to 1.02 rad */
  restLeverBackRad: 0.34,
  liftLeverBackRad: 1.02,
  handleHalfWidth: 0.20,
  /** Low-profile carbon cradle slides cleanly under the front wing spoon (bottom 0.047m) */
  cradleBaseY: 0.026,
  cradleMaxLiftY: 0.215,
} as const;

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function easeInOutCubic(t: number): number {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/**
 * Computes physically consistent trolley jack lever & cradle state from normalized lift [0..1].
 * Coordinate convention (jack sits inside mechanic's `proceduralBody`, where +Z faces the car):
 *   - Jack nose cradle extends forward into +Z (under nose cone or rear crash structure).
 *   - Lever pivot sits at `(0, pivotY, pivotZ)`.
 *   - Lever tilts backward toward mechanic (`-Z`) from vertical by `tiltBackRad`.
 *   - Pulling `tiltBackRad` larger lowers the T-handle grip (`y` drops, `z` pulls toward mechanic)
 *     while raising the car cradle (`cradleHeightY` rises to 0.24m).
 */
export function computeJackKinematics(liftProgress: number): JackKinematicsResult {
  const u = easeInOutCubic(liftProgress);
  const tiltBackRad =
    JACK_DIMENSIONS.restLeverBackRad +
    (JACK_DIMENSIONS.liftLeverBackRad - JACK_DIMENSIONS.restLeverBackRad) * u;

  // Handle tip relative to pivot when angled backward toward -Z by tiltBackRad from +Y vertical
  const tipY = JACK_DIMENSIONS.pivotY + Math.cos(tiltBackRad) * JACK_DIMENSIONS.leverLength;
  const tipZ = JACK_DIMENSIONS.pivotZ - Math.sin(tiltBackRad) * JACK_DIMENSIONS.leverLength;

  const cradleHeightY =
    JACK_DIMENSIONS.cradleBaseY + JACK_DIMENSIONS.cradleMaxLiftY * u;
  const cradlePitchX = -0.24 * u;

  // Lever mesh extends straight up along +Y from pivot; rotating by -tiltBackRad tilts +Y toward -Z
  const leverAngleX = -tiltBackRad;

  return {
    cradleHeightY,
    cradlePitchX,
    leverAngleX,
    leftGripLocal: { x: JACK_DIMENSIONS.handleHalfWidth, y: tipY, z: tipZ },
    rightGripLocal: { x: -JACK_DIMENSIONS.handleHalfWidth, y: tipY, z: tipZ },
    operatorPelvisDrop: 0.14 * u,
    operatorTorsoPitch: 0.12 + 0.26 * u,
  };
}

/**
 * Computes smooth dual-mechanic front wing / nosecone dock carry parameters.
 * In CarModel coordinates, left endplate (`sideL`) sits at `-X_local`, right endplate at `+X_local`.
 */
export function computeFrontWingDockLocal(alignProgress: number): WingCarryTransform {
  const u = easeInOutCubic(alignProgress);
  const arcY = Math.sin(u * Math.PI) * 0.20;
  return {
    position: {
      x: 0,
      y: (1 - u) * 0.56 + u * 0.22 + arcY,
      z: (1 - u) * 0.72,
    },
    pitchX: u >= 1 ? 0 : (1 - u) * -0.14,
    rollZ: 0,
    leftEndplateGripLocal: { x: -0.84, y: 0.10, z: 0.08 },
    rightEndplateGripLocal: { x: 0.84, y: 0.10, z: 0.08 },
  };
}

/**
 * Computes oscillatory rear-wing DRS actuator calibration tool target in car-local `(fwd, latL, y)`.
 */
export function computeDrsCalibrationTargetLocal(
  timeSec: number,
  carElevatedY: number
): { fwd: number; latL: number; y: number } {
  const sweep = Math.sin(timeSec * 8.5);
  const pulse = Math.cos(timeSec * 14.0);
  return {
    fwd: -1.84 + sweep * 0.06,
    latL: 0.56 + pulse * 0.05,
    y: carElevatedY + 0.88 + sweep * 0.03,
  };
}

export interface PitStopTiming {
  /** Total pit stop duration including docking (0.5s), jacks_up (0.5s), service, jacks_down (0.6s). Strictly <= maxTotalSec. */
  totalDuration: number;
  /** Stationary service window (totalDuration - 1.6s). */
  serviceDuration: number;
  /** Real-time wheel-change duration so 4 gunners always work at crisp F1 speed even during wing swaps. */
  tyreServiceDuration: number;
}

export const PIT_STOP_OVERHEAD_SECONDS = 1.6; // 0.5s dock + 0.5s jacks_up + 0.6s jacks_down
export const MAX_PIT_STOP_TOTAL_SECONDS = 10.0;

/**
 * Computes pit stop timing with a hard ceiling of 10.0s total (even with severe damage)
 * while decoupling the 4 wheel gunners' real-time speed from longer aero repair windows.
 */
export function computePitStopTiming(
  rawBaseTyreServiceSec: number,
  repairExtraSec: number,
  maxTotalSec: number = MAX_PIT_STOP_TOTAL_SECONDS
): PitStopTiming {
  const maxService = Math.max(2.6, maxTotalSec - PIT_STOP_OVERHEAD_SECONDS);
  const clampedService = Math.min(
    maxService,
    Math.max(2.6, rawBaseTyreServiceSec + Math.max(0, repairExtraSec))
  );
  const totalDuration = Number((PIT_STOP_OVERHEAD_SECONDS + clampedService).toFixed(2));
  const serviceDuration = Number((totalDuration - PIT_STOP_OVERHEAD_SECONDS).toFixed(2));
  // Wheel crew finishes on its own real-world clock instead of moving in slow motion during wing swaps
  const tyreServiceDuration = Number(
    Math.min(serviceDuration, Math.max(2.6, rawBaseTyreServiceSec)).toFixed(2)
  );
  return { totalDuration, serviceDuration, tyreServiceDuration };
}

function quintic01(t: number): number {
  const c = clamp01(t);
  return c * c * c * (c * (c * 6 - 15) + 10);
}

export interface PartLocalPose {
  /** Forward offset relative to the mounted part root on the car (+Z_car). */
  fwd: number;
  /** Left lateral offset relative to the car centerline (-X_car = sideL). */
  latL: number;
  /** Vertical offset relative to the mounted part root. */
  y: number;
  /** Local pitch in car space (positive tips nose down/forward around car side axis). */
  pitchX: number;
  /** Yaw around world +Y relative to car heading. */
  yawY: number;
}

export type FrontWingSwapStage =
  | 'approach'
  | 'unlatch'
  | 'remove_carry'
  | 'set_down'
  | 'pickup_new'
  | 'carry_in'
  | 'slot_in'
  | 'lock'
  | 'clear';

export interface FrontWingSwapPhase {
  stage: FrontWingSwapStage;
  /** Whether the car's own attached frontWingGroup should be visible. */
  carWingAttached: boolean;
  /** Whether the detached damaged wing prop is visible. */
  showDamagedWing: boolean;
  /** Whether the spare pristine wing prop is visible. */
  showNewWing: boolean;
  /** Pose of the detached damaged wing relative to its nose-mount centroid (fwd = FRONT_WING_MOUNT_FWD). */
  damagedWingPose: PartLocalPose;
  /** Pose of the brand-new replacement wing relative to its nose-mount centroid. */
  newWingPose: PartLocalPose;
  /** Which object both front aero mechanics lock their hands onto. */
  handsTarget: 'car_wing' | 'damaged_wing' | 'new_wing' | 'release';
  /** Smooth mechanic crouch depth [0..1]. */
  crouch: number;
  /** Smooth shared offset for left/right front aero mechanics relative to their servicePos (car-local fwd, latL). */
  mechanicOffsetFwd: number;
  mechanicOffsetLatL: number;
  /** Blend factor from standbyPos -> servicePos (0..1) and servicePos -> exitPos (0..1). */
  enterBlend: number;
  exitBlend: number;
}

/**
 * Pure C2 remove-and-replace front wing choreography matching real F1 pit stops:
 *   1. Approach & unlatch old damaged wing from nosecone pins (0.00..0.20)
 *   2. Pull damaged wing forward off the nose & carry wide ahead of front_jack to left-front apron (0.20..0.44)
 *   3. Release old wing grounded on apron & walk wide ahead of front_jack to grab waiting spare wing (0.44..0.56)
 *   4. Carry new wing around ahead of front_jack to nose center, align with stubs, slide back & lock (0.56..0.88)
 *   5. Step clear with hands released (0.88..1.00)
 *
 * Poses are relative to the wing's true centroid at `FRONT_WING_MOUNT_FWD (2.14m)` so `yawY` rotates
 * the wing cleanly in place with zero 2.14m pendulum swing into front jack or tyre crew.
 */
export function computeFrontWingSwapPhase(swapT: number): FrontWingSwapPhase {
  const t = clamp01(swapT);

  // Wing endplate bottoms sit at local y=+0.03m, so y=-0.215 relative to carElevatedY=0.20 puts wing flat on tarmac (y=+0.015m)
  // World fwd = 2.14 + 1.38 = 3.52m, latL = ±2.85m: safely >= 0.85m clear of front_jack (3.48, 0), tyre_off (2.04, ±2.02), and lollipop (5.55, 2.30)
  const oldPark: PartLocalPose = { fwd: 1.38, latL: 2.85, y: -0.215, pitchX: 0, yawY: 0.18 };
  const newPark: PartLocalPose = { fwd: 1.38, latL: -2.85, y: -0.215, pitchX: 0, yawY: -0.18 };
  // Axial pull forward of +0.48m puts wing centroid at 2.62m — safely 0.86m behind front jack operator at 3.48m
  const pullOut: PartLocalPose = { fwd: 0.48, latL: 0, y: 0.08, pitchX: -0.04, yawY: 0 };
  const mountRoot: PartLocalPose = { fwd: 0, latL: 0, y: 0, pitchX: 0, yawY: 0 };

  const lerpPose = (a: PartLocalPose, b: PartLocalPose, u: number): PartLocalPose => ({
    fwd: a.fwd + (b.fwd - a.fwd) * u,
    latL: a.latL + (b.latL - a.latL) * u,
    y: a.y + (b.y - a.y) * u,
    pitchX: a.pitchX + (b.pitchX - a.pitchX) * u,
    yawY: a.yawY + (b.yawY - a.yawY) * u,
  });

  // Gentle forward carry arc around nosecone tip while front_jack is stepped aside at FRONT_JACK_WING_ASIDE_LOCAL
  const carryForwardBypass = 0.32;
  const mechFwdFactor = 0.88;
  const mechLatFactor = 0.88;

  // 1. Approach nosecone latches (0.00 -> 0.12)
  if (t < 0.12) {
    const u = quintic01(t / 0.12);
    return {
      stage: 'approach',
      carWingAttached: true,
      showDamagedWing: false,
      showNewWing: true,
      damagedWingPose: { ...mountRoot },
      newWingPose: { ...newPark },
      handsTarget: 'car_wing',
      crouch: u,
      mechanicOffsetFwd: 0,
      mechanicOffsetLatL: 0,
      enterBlend: u,
      exitBlend: 0,
    };
  }

  // 2. Unlatch quick-release pins on both sides of nosecone (0.12 -> 0.20)
  if (t < 0.20) {
    return {
      stage: 'unlatch',
      carWingAttached: true,
      showDamagedWing: false,
      showNewWing: true,
      damagedWingPose: { ...mountRoot },
      newWingPose: { ...newPark },
      handsTarget: 'car_wing',
      crouch: 1,
      mechanicOffsetFwd: 0,
      mechanicOffsetLatL: 0,
      enterBlend: 1,
      exitBlend: 0,
    };
  }

  // 3. Slide damaged wing straight forward off the nosecone & carry out around front_jack to left apron (0.20 -> 0.44)
  if (t < 0.44) {
    const local = (t - 0.20) / 0.24;
    let damagedPose: PartLocalPose;
    let mechFwd: number;
    let mechLatL: number;
    if (local < 0.34) {
      const u = quintic01(local / 0.34);
      damagedPose = lerpPose(mountRoot, pullOut, u);
      mechFwd = damagedPose.fwd * mechFwdFactor;
      mechLatL = 0;
    } else {
      const u = quintic01((local - 0.34) / 0.66);
      const bypass = Math.sin(u * Math.PI) * carryForwardBypass;
      damagedPose = lerpPose(pullOut, oldPark, u);
      damagedPose.fwd += bypass;
      damagedPose.y += Math.sin(u * Math.PI) * 0.28;
      mechFwd = damagedPose.fwd * mechFwdFactor;
      mechLatL = damagedPose.latL * mechLatFactor;
    }
    return {
      stage: local < 0.86 ? 'remove_carry' : 'set_down',
      carWingAttached: false,
      showDamagedWing: true,
      showNewWing: true,
      damagedWingPose: damagedPose,
      newWingPose: { ...newPark },
      handsTarget: 'damaged_wing',
      crouch: 1 - Math.sin(local * Math.PI) * 0.32,
      mechanicOffsetFwd: mechFwd,
      mechanicOffsetLatL: mechLatL,
      enterBlend: 1,
      exitBlend: 0,
    };
  }

  // 4. Transition cleanly across the clear nose apron from discarded old wing to waiting new wing (0.44 -> 0.56)
  if (t < 0.56) {
    const u = quintic01((t - 0.44) / 0.12);
    const crossFwd = oldPark.fwd + (newPark.fwd - oldPark.fwd) * u + Math.sin(u * Math.PI) * 0.12;
    const crossLatL = oldPark.latL + (newPark.latL - oldPark.latL) * u;
    return {
      stage: 'pickup_new',
      carWingAttached: false,
      showDamagedWing: true,
      showNewWing: true,
      damagedWingPose: { ...oldPark },
      newWingPose: { ...newPark },
      handsTarget: u > 0.65 ? 'new_wing' : 'release',
      crouch: 0.72 + 0.28 * u,
      mechanicOffsetFwd: crossFwd * mechFwdFactor,
      mechanicOffsetLatL: crossLatL * mechLatFactor,
      enterBlend: 1,
      exitBlend: 0,
    };
  }

  // 5. Carry brand-new wing ahead of front_jack into nosecone center & slide straight onto stubs (0.56 -> 0.80)
  if (t < 0.80) {
    const local = (t - 0.56) / 0.24;
    let newPose: PartLocalPose;
    let stage: FrontWingSwapStage = 'carry_in';
    let mechFwd: number;
    let mechLatL: number;
    if (local < 0.64) {
      const u = quintic01(local / 0.64);
      const bypass = Math.sin(u * Math.PI) * carryForwardBypass;
      newPose = lerpPose(newPark, pullOut, u);
      newPose.fwd += bypass;
      newPose.y += Math.sin(u * Math.PI) * 0.28;
      mechFwd = newPose.fwd * mechFwdFactor;
      mechLatL = newPose.latL * mechLatFactor;
    } else {
      stage = 'slot_in';
      const u = quintic01((local - 0.64) / 0.36);
      newPose = lerpPose(pullOut, mountRoot, u);
      mechFwd = newPose.fwd * mechFwdFactor;
      mechLatL = 0;
    }
    return {
      stage,
      carWingAttached: false,
      showDamagedWing: true,
      showNewWing: true,
      damagedWingPose: { ...oldPark },
      newWingPose: newPose,
      handsTarget: 'new_wing',
      crouch: 1 - Math.sin((1 - local) * Math.PI) * 0.25,
      mechanicOffsetFwd: mechFwd,
      mechanicOffsetLatL: mechLatL,
      enterBlend: 1,
      exitBlend: 0,
    };
  }

  // 6. Lock latches on brand-new wing (0.80 -> 0.88)
  if (t < 0.88) {
    return {
      stage: 'lock',
      carWingAttached: true,
      showDamagedWing: true,
      showNewWing: false,
      damagedWingPose: { ...oldPark },
      newWingPose: { ...mountRoot },
      handsTarget: 'car_wing',
      crouch: 1,
      mechanicOffsetFwd: 0,
      mechanicOffsetLatL: 0,
      enterBlend: 1,
      exitBlend: 0,
    };
  }

  // 7. Release and jog smoothly clear to exitPos (0.88 -> 1.00)
  const exitU = quintic01((t - 0.88) / 0.12);
  return {
    stage: 'clear',
    carWingAttached: true,
    showDamagedWing: true,
    showNewWing: false,
    damagedWingPose: { ...oldPark },
    newWingPose: { ...mountRoot },
    handsTarget: 'release',
    crouch: 1 - exitU,
    mechanicOffsetFwd: 0,
    mechanicOffsetLatL: 0,
    enterBlend: 1,
    exitBlend: exitU,
  };
}

export type FrontJackServiceStage =
  | 'hold'
  | 'step_aside'
  | 'aside'
  | 'step_back'
  | 'reengage_hold';

export interface FrontJackWingClearancePhase {
  stage: FrontJackServiceStage;
  /** 0 = at servicePos under nose, 1 = stepped clear at FRONT_JACK_WING_ASIDE_LOCAL */
  asideBlend: number;
  /** Trolley jack lift progress [0..1] (1 = raised under nose, 0 = lowered to roll clear) */
  jackLift: number;
  /** Normalized gait phase [0..1] while rolling trolley aside/back, 0 when planted */
  walkBlend: number;
  /** Subtle turn toward nose while parked aside so trolley never pokes across wing carriers */
  facingAngleOffset: number;
}

/**
 * Coordinates the front jack operator during servicing when a front wing swap takes place:
 * - Immediately after jacks_up finishes lifting the car (0.00 -> 0.14), unhooks and wheels the
 *   quick-lift jack aside before the damaged wing detaches at fwSwapT = 0.20 (serviceT = 0.176).
 * - Waits safely clear at FRONT_JACK_WING_ASIDE_LOCAL throughout removal & fitment (0.14 -> 0.82).
 * - Returns to servicePos (0.82 -> 0.94) once wing fitters exit clear and re-engages lift
 *   cradle before jacks_down drops the car at serviceT = 1.00.
 */
export function computeFrontJackWingClearancePhase(
  serviceT: number,
  hasFrontWingSwap: boolean
): FrontJackWingClearancePhase {
  const s = clamp01(serviceT);
  if (!hasFrontWingSwap) {
    return {
      stage: 'hold',
      asideBlend: 0,
      jackLift: 1.0,
      walkBlend: 0,
      facingAngleOffset: 0,
    };
  }

  if (s < 0.14) {
    const jackLift = s < 0.04 ? 1.0 - quintic01(s / 0.04) : 0.0;
    const walkBlend = clamp01((s - 0.02) / 0.12);
    const asideBlend = quintic01(walkBlend);
    return {
      stage: 'step_aside',
      asideBlend,
      jackLift,
      walkBlend,
      facingAngleOffset: 0.24 * asideBlend,
    };
  }

  if (s < 0.82) {
    return {
      stage: 'aside',
      asideBlend: 1.0,
      jackLift: 0.0,
      walkBlend: 0.0,
      facingAngleOffset: 0.24,
    };
  }

  if (s < 0.94) {
    const walkBlend = clamp01((s - 0.82) / 0.12);
    const asideBlend = 1.0 - quintic01(walkBlend);
    const jackLift = s > 0.91 ? quintic01((s - 0.91) / 0.06) : 0.0;
    return {
      stage: 'step_back',
      asideBlend,
      jackLift,
      walkBlend,
      facingAngleOffset: 0.24 * asideBlend,
    };
  }

  return {
    stage: 'reengage_hold',
    asideBlend: 0.0,
    jackLift: s < 0.97 ? quintic01((s - 0.91) / 0.06) : 1.0,
    walkBlend: 0.0,
    facingAngleOffset: 0.0,
  };
}

export type RearDrsSwapStage =
  | 'approach'
  | 'unbolt'
  | 'pull_old'
  | 'slot_new'
  | 'calibrate'
  | 'clear';

export interface RearDrsSwapPhase {
  stage: RearDrsSwapStage;
  carDrsAttached: boolean;
  showDamagedFlap: boolean;
  showNewFlap: boolean;
  damagedFlapOffset: PartLocalPose;
  newFlapOffset: PartLocalPose;
  enterBlend: number;
  exitBlend: number;
}

/**
 * Pure C2 remove-and-replace choreography for the rear wing DRS flap assembly.
 */
export function computeRearDrsSwapPhase(swapT: number): RearDrsSwapPhase {
  const t = clamp01(swapT);
  const root: PartLocalPose = { fwd: 0, latL: 0, y: 0, pitchX: 0.12, yawY: 0 };
  const removed: PartLocalPose = { fwd: -0.58, latL: 0.72, y: -0.14, pitchX: -0.25, yawY: -0.45 };
  const staging: PartLocalPose = { fwd: -0.52, latL: 0.68, y: 0.18, pitchX: 0.22, yawY: 0.35 };

  const lerpPose = (a: PartLocalPose, b: PartLocalPose, u: number): PartLocalPose => ({
    fwd: a.fwd + (b.fwd - a.fwd) * u,
    latL: a.latL + (b.latL - a.latL) * u,
    y: a.y + (b.y - a.y) * u,
    pitchX: a.pitchX + (b.pitchX - a.pitchX) * u,
    yawY: a.yawY + (b.yawY - a.yawY) * u,
  });

  if (t < 0.14) {
    return {
      stage: 'approach',
      carDrsAttached: true,
      showDamagedFlap: false,
      showNewFlap: false,
      damagedFlapOffset: { ...root },
      newFlapOffset: { ...staging },
      enterBlend: quintic01(t / 0.14),
      exitBlend: 0,
    };
  }
  if (t < 0.26) {
    return {
      stage: 'unbolt',
      carDrsAttached: true,
      showDamagedFlap: false,
      showNewFlap: false,
      damagedFlapOffset: { ...root },
      newFlapOffset: { ...staging },
      enterBlend: 1,
      exitBlend: 0,
    };
  }
  if (t < 0.48) {
    const u = quintic01((t - 0.26) / 0.22);
    const pose = lerpPose(root, removed, u);
    pose.y += Math.sin(u * Math.PI) * 0.16;
    return {
      stage: 'pull_old',
      carDrsAttached: false,
      showDamagedFlap: true,
      showNewFlap: false,
      damagedFlapOffset: pose,
      newFlapOffset: { ...staging },
      enterBlend: 1,
      exitBlend: 0,
    };
  }
  if (t < 0.74) {
    const u = quintic01((t - 0.48) / 0.26);
    const pose = lerpPose(staging, root, u);
    pose.y += Math.sin(u * Math.PI) * 0.12;
    return {
      stage: 'slot_new',
      carDrsAttached: false,
      showDamagedFlap: false,
      showNewFlap: true,
      damagedFlapOffset: { ...removed },
      newFlapOffset: pose,
      enterBlend: 1,
      exitBlend: 0,
    };
  }
  if (t < 0.88) {
    return {
      stage: 'calibrate',
      carDrsAttached: true,
      showDamagedFlap: false,
      showNewFlap: false,
      damagedFlapOffset: { ...removed },
      newFlapOffset: { ...root },
      enterBlend: 1,
      exitBlend: 0,
    };
  }
  return {
    stage: 'clear',
    carDrsAttached: true,
    showDamagedFlap: false,
    showNewFlap: false,
    damagedFlapOffset: { ...removed },
    newFlapOffset: { ...root },
    enterBlend: 1,
    exitBlend: quintic01((t - 0.88) / 0.12),
  };
}
