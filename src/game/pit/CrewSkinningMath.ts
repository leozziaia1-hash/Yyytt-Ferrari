/**
 * CrewSkinningMath.ts - Pure skeletal skinning weights & grounded lower-body kinematics
 *
 * Computes smooth linear-blend skin weights (with Hermite transition bands) for the
 * user-uploaded `/models/racing_driver_textured.glb` mesh parts, plus exact foot-pinned
 * crouch IK and dynamic running stride poses.
 */

export const BONE_PELVIS = 0;
export const BONE_TORSO = 1;
export const BONE_LEFT_HIP = 2;
export const BONE_LEFT_KNEE = 3;
export const BONE_LEFT_ANKLE = 4;
export const BONE_RIGHT_HIP = 5;
export const BONE_RIGHT_KNEE = 6;
export const BONE_RIGHT_ANKLE = 7;

export const SKIN_BONE_COUNT = 8;

export interface LowerBodyJointLayout {
  pelvisY: number;
  waistY: number;
  hipY: number;
  kneeY: number;
  ankleY: number;
  leftHipX: number;
  leftHipZ: number;
  leftKneeX: number;
  leftKneeZ: number;
  leftAnkleX: number;
  leftAnkleZ: number;
  rightHipX: number;
  rightHipZ: number;
  rightKneeX: number;
  rightKneeZ: number;
  rightAnkleX: number;
  rightAnkleZ: number;
  /** Threshold in X separating right-leg vertices from left-hip pelvis vertices in tripo_part_0 */
  rightLegMaxX: number;
  leftLegL1: number;
  leftLegL2: number;
  rightLegL1: number;
  rightLegL2: number;
}

export interface VertexSkinInfluence {
  indices: [number, number, number, number];
  weights: [number, number, number, number];
}

export interface GroundedLegIKResult {
  hipPitch: number;
  kneePitch: number;
  anklePitch: number;
  effectiveHipY: number;
}

export interface RunningStrideLegResult {
  hipPitch: number;
  kneePitch: number;
  anklePitch: number;
  pelvisBounceY: number;
  torsoPitch: number;
  torsoYaw: number;
}

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

/** Smooth transition weight from 0 (below center - halfBand) to 1 (above center + halfBand). */
function bandBlend(y: number, center: number, halfBand: number): number {
  return smoothstep01((y - (center - halfBand)) / Math.max(1e-4, halfBand * 2));
}

function normalizeInfluences(pairs: Array<[number, number]>): VertexSkinInfluence {
  const accum = new Map<number, number>();
  for (const [idx, w] of pairs) {
    if (w > 1e-5) {
      accum.set(idx, (accum.get(idx) ?? 0) + w);
    }
  }
  const sorted = Array.from(accum.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (sorted.length === 0) {
    return { indices: [BONE_PELVIS, 0, 0, 0], weights: [1, 0, 0, 0] };
  }
  let sum = 0;
  for (const [, w] of sorted) sum += w;
  const inv = sum > 1e-6 ? 1 / sum : 1;

  const indices: [number, number, number, number] = [0, 0, 0, 0];
  const weights: [number, number, number, number] = [0, 0, 0, 0];
  for (let i = 0; i < sorted.length; i++) {
    indices[i] = sorted[i][0];
    weights[i] = sorted[i][1] * inv;
  }
  return { indices, weights };
}

/**
 * Computes default anatomical lower-body joint layout from normalized 1.80m bounds,
 * refined by actual vertex centroids when provided.
 */
export function buildDefaultLowerBodyLayout(pelvisY: number): LowerBodyJointLayout {
  const hipY = Math.max(0.84, Math.min(0.98, pelvisY - 0.03));
  const waistY = hipY + 0.09;
  const kneeY = hipY * 0.56;
  const ankleY = 0.125;
  const l1 = Math.max(0.32, hipY - kneeY);
  const l2 = Math.max(0.32, kneeY - ankleY);
  return {
    pelvisY: hipY + 0.02,
    waistY,
    hipY,
    kneeY,
    ankleY,
    leftHipX: 0.19,
    leftHipZ: 0,
    leftKneeX: 0.22,
    leftKneeZ: 0,
    leftAnkleX: 0.29,
    leftAnkleZ: 0.02,
    rightHipX: -0.02,
    rightHipZ: -0.02,
    rightKneeX: -0.03,
    rightKneeZ: -0.02,
    rightAnkleX: -0.03,
    rightAnkleZ: -0.02,
    rightLegMaxX: 0.11,
    leftLegL1: l1,
    leftLegL2: l2,
    rightLegL1: l1,
    rightLegL2: l2,
  };
}

/**
 * Computes smooth, normalized 4-bone skin weights for any vertex of a named GLB part.
 * Preserves gap-free deformation at ankles, knees, hips, and waist without tearing.
 */
export function computeVertexSkinInfluence(
  partName: string,
  vx: number,
  vy: number,
  layout: LowerBodyJointLayout
): VertexSkinInfluence {
  // Solid boots move rigidly with their ankle bone so soles stay flat on asphalt
  if (partName === 'tripo_part_6') {
    return { indices: [BONE_LEFT_ANKLE, 0, 0, 0], weights: [1, 0, 0, 0] };
  }
  if (partName === 'tripo_part_7') {
    return { indices: [BONE_RIGHT_ANKLE, 0, 0, 0], weights: [1, 0, 0, 0] };
  }

  // Left hip flap blends smoothly between left thigh and pelvis
  if (partName === 'tripo_part_10') {
    const tPelvis = bandBlend(vy, layout.hipY + 0.02, 0.09);
    return normalizeInfluences([
      [BONE_LEFT_HIP, 1 - tPelvis],
      [BONE_PELVIS, tPelvis],
    ]);
  }

  // Dedicated left leg mesh (thigh + shin)
  if (partName === 'tripo_part_1') {
    const tAboveAnkle = bandBlend(vy, layout.ankleY + 0.015, 0.055);
    const tAboveKnee = bandBlend(vy, layout.kneeY, 0.075);
    const tAboveHip = bandBlend(vy, layout.hipY - 0.01, 0.075);

    const wAnkle = 1 - tAboveAnkle;
    const wKnee = tAboveAnkle * (1 - tAboveKnee);
    const wHip = tAboveAnkle * tAboveKnee * (1 - tAboveHip);
    const wPelvis = tAboveAnkle * tAboveKnee * tAboveHip;

    return normalizeInfluences([
      [BONE_LEFT_ANKLE, wAnkle],
      [BONE_LEFT_KNEE, wKnee],
      [BONE_LEFT_HIP, wHip],
      [BONE_PELVIS, wPelvis],
    ]);
  }

  // Merged torso + right leg mesh (tripo_part_0)
  if (partName === 'tripo_part_0') {
    // Upper torso above waist moves 100% with torso bone
    const tTorso = bandBlend(vy, layout.waistY, 0.085);
    const tAboveAnkle = bandBlend(vy, layout.ankleY + 0.015, 0.055);
    const tAboveKnee = bandBlend(vy, layout.kneeY, 0.075);
    const tAboveHip = bandBlend(vy, layout.hipY - 0.01, 0.075);

    // Protect the left hip region inside tripo_part_0 from being pulled by the right leg bone
    const rightLegMask = 1 - smoothstep01((vx - (layout.rightLegMaxX - 0.03)) / 0.06);

    const wAnkle = (1 - tAboveAnkle) * rightLegMask;
    const wKnee = tAboveAnkle * (1 - tAboveKnee) * rightLegMask;
    const wHip = tAboveAnkle * tAboveKnee * (1 - tAboveHip) * rightLegMask;
    const legTotal = wAnkle + wKnee + wHip;

    const upperTotal = Math.max(0, 1 - legTotal);
    const wPelvis = upperTotal * (1 - tTorso);
    const wTorso = upperTotal * tTorso;

    return normalizeInfluences([
      [BONE_RIGHT_ANKLE, wAnkle],
      [BONE_RIGHT_KNEE, wKnee],
      [BONE_RIGHT_HIP, wHip],
      [BONE_PELVIS, wPelvis],
      [BONE_TORSO, wTorso],
    ]);
  }

  return { indices: [BONE_PELVIS, 0, 0, 0], weights: [1, 0, 0, 0] };
}

/**
 * Exact foot-pinned crouch IK using right-handed Three.js X-axis rotations:
 *   - hipPitch < 0 swings thigh FORWARD (+Z)
 *   - kneePitch > 0 bends shin BACKWARD (-Z)
 *   - anklePitch = -(hipPitch + kneePitch) keeps the boot sole perfectly flat on tarmac (y = 0)
 */
export function computeGroundedLegIK(
  l1: number,
  l2: number,
  pelvisDrop: number
): GroundedLegIKResult {
  const maxLen = Math.max(0.4, l1 + l2);
  const clampedDrop = Math.max(0, Math.min(maxLen * 0.44, pelvisDrop));
  const targetH = Math.max(maxLen * 0.54, Math.min(maxLen * 0.998, maxLen - clampedDrop));

  // Law of cosines for exact knee interior angle & hip flexion angle
  const cosKnee = Math.max(
    -1,
    Math.min(1, (l1 * l1 + l2 * l2 - targetH * targetH) / (2 * l1 * l2))
  );
  const kneeInterior = Math.acos(cosKnee);
  const kneePitch = Math.PI - kneeInterior;

  const cosHip = Math.max(
    -1,
    Math.min(1, (l1 * l1 + targetH * targetH - l2 * l2) / (2 * l1 * targetH))
  );
  const hipFlex = Math.acos(cosHip);

  const hipPitch = -hipFlex;
  const anklePitch = -(hipPitch + kneePitch);

  return {
    hipPitch,
    kneePitch,
    anklePitch,
    effectiveHipY: targetH,
  };
}

/**
 * Biomechanical running stride gait for Track-B sprint approaches.
 * Returns opposite-phase hip/knee/ankle rotations with clear ground lift during swing phase.
 */
export function computeRunningGaitPose(
  stridePhaseRad: number,
  isRight: boolean,
  strideIntensity: number = 1.0
): RunningStrideLegResult {
  const k = clamp01(strideIntensity);
  const phase = isRight ? stridePhaseRad + Math.PI : stridePhaseRad;
  const swing = Math.sin(phase);
  const lift = Math.max(0, Math.cos(phase));

  // Forward swing flexes hip negatively (-Z -> +Z); stance extends thigh backward
  const hipPitch = (-0.52 * swing - 0.14) * k;
  // Knee bends deeply during swing lift and slightly absorbs impact on landing
  const kneePitch = (0.18 + 0.88 * lift + 0.14 * Math.max(0, swing)) * k;
  // Ankle dorsiflexes on heel strike and pushes off on toe-off
  const anklePitch = (-(hipPitch + kneePitch) * 0.65 - 0.18 * swing) * k;

  // Pelvis bounces twice per full stride cycle (lowest at double-absorption, highest at flight)
  const pelvisBounceY = -Math.abs(Math.sin(stridePhaseRad)) * 0.045 * k;
  const torsoPitch = 0.24 * k;
  const torsoYaw = Math.sin(stridePhaseRad) * 0.10 * k;

  return {
    hipPitch,
    kneePitch,
    anklePitch,
    pelvisBounceY,
    torsoPitch,
    torsoYaw,
  };
}

export interface SteppingLegPose {
  hipPitch: number;
  kneePitch: number;
  anklePitch: number;
  pelvisDropOffset: number;
  torsoPitchOffset: number;
  torsoYaw: number;
}

/**
 * Blends smoothly between a grounded crouch stance and an athletic stepping/jogging
 * cycle so moving pit crew lift their feet off the tarmac instead of skating on ice.
 */
export function computeSteppingGaitPose(
  l1: number,
  l2: number,
  basePelvisDrop: number,
  moveBlend: number,
  strideCycles: number,
  isRight: boolean
): SteppingLegPose {
  const crouchIK = computeGroundedLegIK(l1, l2, basePelvisDrop);
  const bell = Math.sin(clamp01(moveBlend) * Math.PI);
  if (bell <= 1e-4) {
    return {
      hipPitch: crouchIK.hipPitch,
      kneePitch: crouchIK.kneePitch,
      anklePitch: crouchIK.anklePitch,
      pelvisDropOffset: 0,
      torsoPitchOffset: 0,
      torsoYaw: 0,
    };
  }
  const basePhase = clamp01(moveBlend) * Math.PI * 2 * strideCycles;
  const phase = basePhase + (isRight ? Math.PI : 0);
  const swing = Math.sin(phase);
  const lift = Math.max(0, Math.cos(phase));
  return {
    hipPitch: crouchIK.hipPitch + (-0.36 * swing - 0.06) * bell,
    kneePitch: crouchIK.kneePitch + (0.62 * lift + 0.08 * Math.max(0, swing)) * bell,
    anklePitch: crouchIK.anklePitch + (0.18 * swing - 0.22 * lift) * bell,
    pelvisDropOffset: Math.abs(Math.sin(phase)) * 0.032 * bell,
    torsoPitchOffset: 0.08 * bell,
    torsoYaw: Math.sin(basePhase) * 0.09 * bell,
  };
}
