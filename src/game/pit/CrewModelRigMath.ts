/**
 * CrewModelRigMath.ts - Pure geometry & anatomical rig math for the uploaded GLB mechanic model.
 *
 * Computes scale normalization (1.80m tall grounded at Y=0), spine centering,
 * shoulder/elbow/wrist & hip/knee/ankle anchors, and grounded crouch transforms
 * directly from the GLB's segmented `tripo_part_*` bounding boxes.
 */

export interface Box3Bounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface NormalizedModelTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  height: number;
}

export interface AnatomicalRigAnchors {
  spineCenterX: number;
  spineCenterZ: number;
  pelvisY: number;
  torsoY: number;
  neckY: number;
  leftShoulder: [number, number, number];
  rightShoulder: [number, number, number];
  leftElbow: [number, number, number];
  rightElbow: [number, number, number];
  leftWrist: [number, number, number];
  rightWrist: [number, number, number];
  leftRestUpperDir: [number, number, number];
  leftRestForeDir: [number, number, number];
  rightRestUpperDir: [number, number, number];
  rightRestForeDir: [number, number, number];
  leftArmL1: number;
  leftArmL2: number;
  rightArmL1: number;
  rightArmL2: number;
  leftHip: [number, number, number];
  rightHip: [number, number, number];
  legL1: number;
  legL2: number;
}

export interface CrouchPoseTransform {
  pelvisOffsetY: number;
  torsoPitch: number;
  hipPitch: number;
  kneePitch: number;
  anklePitch: number;
}

export const TARGET_MECHANIC_HEIGHT = 1.8;

/**
 * Normalizes a raw GLB character bounding box so feet sit flush at Y=0,
 * total height equals TARGET_MECHANIC_HEIGHT (1.80m), and X/Z are centered.
 */
export function computeModelNormalization(
  bounds: Box3Bounds,
  targetHeight: number = TARGET_MECHANIC_HEIGHT
): NormalizedModelTransform {
  const rawHeight = Math.max(1e-4, bounds.maxY - bounds.minY);
  const scale = targetHeight / rawHeight;
  const centerX = (bounds.minX + bounds.maxX) * 0.5;
  const centerZ = (bounds.minZ + bounds.maxZ) * 0.5;

  return {
    scale,
    offsetX: -centerX * scale,
    offsetY: -bounds.minY * scale,
    offsetZ: -centerZ * scale,
    height: targetHeight,
  };
}

function boxCenter(b: Box3Bounds): [number, number, number] {
  return [(b.minX + b.maxX) * 0.5, (b.minY + b.maxY) * 0.5, (b.minZ + b.maxZ) * 0.5];
}

function dist3(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function dir3(from: [number, number, number], to: [number, number, number]): [number, number, number] {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-5) return [0, -1, 0];
  return [dx / len, dy / len, dz / len];
}

/**
 * Derives realistic anatomical joint pivots and IK limb lengths from normalized
 * `tripo_part_*` bounding boxes (matching `racing_driver_textured.glb`).
 */
export function deriveAnatomicalAnchors(
  parts: Record<string, Box3Bounds | undefined>
): AnatomicalRigAnchors {
  const torso = parts.tripo_part_0;
  const head = parts.tripo_part_2;
  const leftUpperArm = parts.tripo_part_8;
  const leftForearm = parts.tripo_part_5;
  const rightUpperArm = parts.tripo_part_9;
  const rightForearm = parts.tripo_part_3;
  const leftBoot = parts.tripo_part_6;
  const rightBoot = parts.tripo_part_7;

  const spineCenterX = torso ? (torso.minX + torso.maxX) * 0.5 : 0;
  const spineCenterZ = torso ? (torso.minZ + torso.maxZ) * 0.5 : 0;

  const pelvisY = torso ? torso.minY + (torso.maxY - torso.minY) * 0.52 : 0.92;
  const torsoY = pelvisY + 0.06;
  const neckY = head ? head.minY + 0.02 : 1.48;

  const leftShoulder: [number, number, number] = leftUpperArm
    ? [leftUpperArm.minX + (leftUpperArm.maxX - leftUpperArm.minX) * 0.25, leftUpperArm.maxY - 0.04, (leftUpperArm.minZ + leftUpperArm.maxZ) * 0.5]
    : [0.22, 1.42, 0];
  const rightShoulder: [number, number, number] = rightUpperArm
    ? [rightUpperArm.maxX - (rightUpperArm.maxX - rightUpperArm.minX) * 0.25, rightUpperArm.maxY - 0.04, (rightUpperArm.minZ + rightUpperArm.maxZ) * 0.5]
    : [-0.22, 1.42, 0];

  const leftElbow: [number, number, number] = leftUpperArm
    ? [leftUpperArm.minX + (leftUpperArm.maxX - leftUpperArm.minX) * 0.55, leftUpperArm.minY + 0.03, (leftUpperArm.minZ + leftUpperArm.maxZ) * 0.5]
    : [0.27, 1.12, 0];
  const rightElbow: [number, number, number] = rightUpperArm
    ? [rightUpperArm.maxX - (rightUpperArm.maxX - rightUpperArm.minX) * 0.55, rightUpperArm.minY + 0.03, (rightUpperArm.minZ + rightUpperArm.maxZ) * 0.5]
    : [-0.27, 1.12, 0];

  const leftWrist: [number, number, number] = leftForearm
    ? [(leftForearm.minX + leftForearm.maxX) * 0.5, leftForearm.minY + 0.04, (leftForearm.minZ + leftForearm.maxZ) * 0.5]
    : [0.28, 0.78, 0.06];
  const rightWrist: [number, number, number] = rightForearm
    ? [(rightForearm.minX + rightForearm.maxX) * 0.5, rightForearm.minY + 0.04, (rightForearm.minZ + rightForearm.maxZ) * 0.5]
    : [-0.28, 0.78, 0.06];

  const leftArmL1 = Math.max(0.24, Math.min(0.42, dist3(leftShoulder, leftElbow)));
  const leftArmL2 = Math.max(0.24, Math.min(0.44, dist3(leftElbow, leftWrist)));
  const rightArmL1 = Math.max(0.24, Math.min(0.42, dist3(rightShoulder, rightElbow)));
  const rightArmL2 = Math.max(0.24, Math.min(0.44, dist3(rightElbow, rightWrist)));

  const leftRestUpperDir = dir3(leftShoulder, leftElbow);
  const leftRestForeDir = dir3(leftElbow, leftWrist);
  const rightRestUpperDir = dir3(rightShoulder, rightElbow);
  const rightRestForeDir = dir3(rightElbow, rightWrist);

  const leftHip: [number, number, number] = leftBoot
    ? [boxCenter(leftBoot)[0] * 0.85, pelvisY - 0.04, spineCenterZ]
    : [0.11, pelvisY - 0.04, 0];
  const rightHip: [number, number, number] = rightBoot
    ? [boxCenter(rightBoot)[0] * 0.85, pelvisY - 0.04, spineCenterZ]
    : [-0.11, pelvisY - 0.04, 0];

  const legHeight = Math.max(0.68, Math.min(1.05, pelvisY - 0.06));
  const legL1 = legHeight * 0.5;
  const legL2 = legHeight * 0.5;

  return {
    spineCenterX,
    spineCenterZ,
    pelvisY,
    torsoY,
    neckY,
    leftShoulder,
    rightShoulder,
    leftElbow,
    rightElbow,
    leftWrist,
    rightWrist,
    leftRestUpperDir,
    leftRestForeDir,
    rightRestUpperDir,
    rightRestForeDir,
    leftArmL1,
    leftArmL2,
    rightArmL1,
    rightArmL2,
    leftHip,
    rightHip,
    legL1,
    legL2,
  };
}

/**
 * Computes a grounded pit-stop crouch lowering the pelvis cleanly while keeping feet planted.
 */
export function computeCrouchTransform(
  crouchFactor: number,
  pelvisBaseY: number
): CrouchPoseTransform {
  const c = Math.max(0, Math.min(1, crouchFactor));
  const maxDrop = Math.min(0.32, Math.max(0.18, pelvisBaseY * 0.34));
  return {
    pelvisOffsetY: c === 0 ? 0 : -c * maxDrop,
    torsoPitch: c * 0.36,
    hipPitch: c === 0 ? 0 : -c * 0.62,
    kneePitch: c * 0.84,
    anklePitch: c === 0 ? 0 : -c * 0.22,
  };
}
