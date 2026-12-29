/**
 * CrewModelRigFactory.ts - GLB-Backed Pit Crew Mechanic Builder
 *
 * Replaces all legacy procedural humanoid mechanics with the user's uploaded
 * `/models/racing_driver_textured.glb` asset, sharing one cached GLTF parse across
 * all player and rival pit crew members while exposing the exact articulated joint
 * hierarchy expected by PitStopManager (arms IK, legs, pelvis, torso, head, wheel gun).
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ArmIKJoints, CrewRoleType, LegJoints, PitCrewMember } from './PitStopManager';
import {
  AnatomicalRigAnchors,
  Box3Bounds,
  computeModelNormalization,
  deriveAnatomicalAnchors,
} from './CrewModelRigMath';
import {
  buildDefaultLowerBodyLayout,
  computeGroundedLegIK,
  computeVertexSkinInfluence,
  SKIN_BONE_COUNT,
  type LowerBodyJointLayout,
} from './CrewSkinningMath';

export interface TeamCrewConfig {
  id: string;
  suitColor: number;
  accentColor: number;
  helmetColor: number;
  tintHex?: number;
}

export const OFFICIAL_TEAM_CONFIGS: Record<string, TeamCrewConfig> = {
  apex: {
    id: 'apex',
    suitColor: 0xdc2626,
    accentColor: 0xfacc15,
    helmetColor: 0xf8fafc,
  },
  rival_p2: {
    id: 'rival_p2',
    suitColor: 0xdc2626,
    accentColor: 0xfacc15,
    helmetColor: 0xf8fafc,
    tintHex: 0xffe4e6,
  },
  rival_garage2: {
    id: 'rival_garage2',
    suitColor: 0x2563eb,
    accentColor: 0x38bdf8,
    helmetColor: 0xf8fafc,
    tintHex: 0xdbeafe,
  },
  rival_garage4: {
    id: 'rival_garage4',
    suitColor: 0xdc2626,
    accentColor: 0xfacc15,
    helmetColor: 0x18181b,
    tintHex: 0xfecaca,
  },
};

export interface BuiltMechanicRig {
  proceduralBody: THREE.Group;
  modelRoot: THREE.Group;
  pelvisGroup: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArmIK: ArmIKJoints;
  rightArmIK: ArmIKJoints;
  leftLeg: LegJoints;
  rightLeg: LegJoints;
  toolMesh?: THREE.Object3D;
  balancerCable?: THREE.Line;
  balancerHarness?: THREE.Group;
  pelvisBaseY: number;
  isSegmented: boolean;
  teamConfig: TeamCrewConfig;
  role: CrewRoleType;
  hydrated: boolean;
}

const GLB_URL = '/models/racing_driver_textured.glb';
const DUMMY_GEO = new THREE.BufferGeometry();
const DUMMY_MAT = new THREE.MeshBasicMaterial({ visible: false });

const LEFT_UPPER_ARM_PARTS = new Set(['tripo_part_8']);
const LEFT_FOREARM_PARTS = new Set(['tripo_part_5', 'tripo_part_11']);
const RIGHT_UPPER_ARM_PARTS = new Set(['tripo_part_9']);
const RIGHT_FOREARM_PARTS = new Set(['tripo_part_3', 'tripo_part_4']);
const HEAD_PARTS = new Set(['tripo_part_2', 'tripo_part_12', 'tripo_part_13']);
const LOWER_BODY_SKIN_PARTS = new Set([
  'tripo_part_0',
  'tripo_part_1',
  'tripo_part_10',
  'tripo_part_6',
  'tripo_part_7',
]);

let cachedTemplate: THREE.Group | null = null;
let cachedAnchors: AnatomicalRigAnchors | null = null;
let cachedLowerBodyLayout: LowerBodyJointLayout | null = null;
let loadingPromise: Promise<void> | null = null;
let refCount = 0;
const pendingRigs: BuiltMechanicRig[] = [];
const hydratedListeners = new Set<() => void>();

function sliceCentroid(
  geom: THREE.BufferGeometry,
  minY: number,
  maxY: number,
  maxX?: number
): { x: number; y: number; z: number; count: number } | null {
  const pos = geom.attributes.position as THREE.BufferAttribute | undefined;
  if (!pos) return null;
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let count = 0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (y >= minY && y <= maxY && (maxX === undefined || x <= maxX)) {
      sx += x;
      sy += y;
      sz += z;
      count++;
    }
  }
  if (count === 0) return null;
  return { x: sx / count, y: sy / count, z: sz / count, count };
}

function deriveLowerBodyLayoutFromGeometries(
  parts: Map<string, THREE.BufferGeometry>,
  anchors: AnatomicalRigAnchors
): LowerBodyJointLayout {
  const layout = buildDefaultLowerBodyLayout(anchors.pelvisY);
  const gTorso = parts.get('tripo_part_0');
  const gLeftLeg = parts.get('tripo_part_1');
  const gLeftBoot = parts.get('tripo_part_6');
  const gRightBoot = parts.get('tripo_part_7');

  const ankleY = layout.ankleY;
  const kneeY = layout.kneeY;
  const hipY = layout.hipY;

  const lBootC = gLeftBoot ? sliceCentroid(gLeftBoot, ankleY - 0.04, ankleY + 0.04) : null;
  const rBootC = gRightBoot ? sliceCentroid(gRightBoot, ankleY - 0.04, ankleY + 0.04) : null;
  if (lBootC) {
    layout.leftAnkleX = lBootC.x;
    layout.leftAnkleZ = lBootC.z;
  }
  if (rBootC) {
    layout.rightAnkleX = rBootC.x;
    layout.rightAnkleZ = rBootC.z;
  }

  const lHipC = gLeftLeg ? sliceCentroid(gLeftLeg, hipY - 0.12, hipY + 0.06) : null;
  const rHipC = gTorso ? sliceCentroid(gTorso, hipY - 0.12, hipY - 0.02, 0.12) : null;
  if (lHipC) {
    layout.leftHipX = lHipC.x;
    layout.leftHipZ = lHipC.z;
  }
  if (rHipC) {
    layout.rightHipX = rHipC.x;
    layout.rightHipZ = rHipC.z;
  }
  layout.rightLegMaxX = (layout.rightHipX + layout.leftHipX) * 0.5;

  const lKneeC = gLeftLeg ? sliceCentroid(gLeftLeg, kneeY - 0.06, kneeY + 0.06) : null;
  const rKneeC = gTorso ? sliceCentroid(gTorso, kneeY - 0.06, kneeY + 0.06, layout.rightLegMaxX) : null;
  if (lKneeC) {
    layout.leftKneeX = lKneeC.x;
    layout.leftKneeZ = lKneeC.z;
  }
  if (rKneeC) {
    layout.rightKneeX = rKneeC.x;
    layout.rightKneeZ = rKneeC.z;
  }

  layout.leftLegL1 = Math.max(0.30, Math.hypot(layout.leftHipX - layout.leftKneeX, layout.hipY - layout.kneeY, layout.leftHipZ - layout.leftKneeZ));
  layout.leftLegL2 = Math.max(0.30, Math.hypot(layout.leftKneeX - layout.leftAnkleX, layout.kneeY - layout.ankleY, layout.leftKneeZ - layout.leftAnkleZ));
  layout.rightLegL1 = Math.max(0.30, Math.hypot(layout.rightHipX - layout.rightKneeX, layout.hipY - layout.kneeY, layout.rightHipZ - layout.rightKneeZ));
  layout.rightLegL2 = Math.max(0.30, Math.hypot(layout.rightKneeX - layout.rightAnkleX, layout.kneeY - layout.ankleY, layout.rightKneeZ - layout.rightAnkleZ));

  return layout;
}

function attachSkinAttributes(
  geom: THREE.BufferGeometry,
  partName: string,
  layout: LowerBodyJointLayout
): void {
  const pos = geom.attributes.position as THREE.BufferAttribute | undefined;
  if (!pos) return;
  const count = pos.count;
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const inf = computeVertexSkinInfluence(partName, pos.getX(i), pos.getY(i), layout);
    const base = i * 4;
    skinIndices[base] = inf.indices[0];
    skinIndices[base + 1] = inf.indices[1];
    skinIndices[base + 2] = inf.indices[2];
    skinIndices[base + 3] = inf.indices[3];
    skinWeights[base] = inf.weights[0];
    skinWeights[base + 1] = inf.weights[1];
    skinWeights[base + 2] = inf.weights[2];
    skinWeights[base + 3] = inf.weights[3];
  }
  geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
}

function toBounds(box: THREE.Box3): Box3Bounds {
  return {
    minX: box.min.x,
    minY: box.min.y,
    minZ: box.min.z,
    maxX: box.max.x,
    maxY: box.max.y,
    maxZ: box.max.z,
  };
}

function makeDummyMesh(): THREE.Mesh {
  const m = new THREE.Mesh(DUMMY_GEO, DUMMY_MAT);
  m.visible = false;
  return m;
}

function buildEmptyJoints(): {
  pelvisGroup: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArmIK: ArmIKJoints;
  rightArmIK: ArmIKJoints;
  leftLeg: LegJoints;
  rightLeg: LegJoints;
} {
  const pelvisGroup = new THREE.Group();
  pelvisGroup.position.set(0, 0.92, 0);

  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 0.08, 0);
  pelvisGroup.add(torsoGroup);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.56, 0);
  torsoGroup.add(headGroup);

  const makeArm = (isRight: boolean): ArmIKJoints => {
    const shoulder = new THREE.Group();
    shoulder.position.set(isRight ? -0.22 : 0.22, 0.44, 0);
    const elbow = new THREE.Group();
    elbow.position.set(0, -0.30, 0);
    const hand = new THREE.Group();
    hand.position.set(0, -0.30, 0);
    elbow.add(hand);
    shoulder.add(elbow);
    torsoGroup.add(shoulder);
    return {
      shoulder,
      upperArm: makeDummyMesh(),
      elbow,
      forearm: makeDummyMesh(),
      hand,
      l1: 0.30,
      l2: 0.30,
      isRight,
      restUpperDir: new THREE.Vector3(0, -1, 0),
      restForeDir: new THREE.Vector3(0, -1, 0),
      restUpperBasisInv: new THREE.Quaternion(),
    };
  };

  const makeLeg = (isRight: boolean): LegJoints => {
    const hip = new THREE.Group();
    hip.position.set(isRight ? -0.11 : 0.11, -0.04, 0);
    const knee = new THREE.Group();
    knee.position.set(0, -0.44, 0);
    const ankle = new THREE.Group();
    ankle.position.set(0, -0.44, 0);
    knee.add(ankle);
    hip.add(knee);
    pelvisGroup.add(hip);
    return {
      hip,
      thigh: makeDummyMesh(),
      knee,
      shin: makeDummyMesh(),
      ankle,
      boot: makeDummyMesh(),
      l1: 0.44,
      l2: 0.44,
      isRight,
    };
  };

  return {
    pelvisGroup,
    torsoGroup,
    headGroup,
    leftArmIK: makeArm(false),
    rightArmIK: makeArm(true),
    leftLeg: makeLeg(false),
    rightLeg: makeLeg(true),
  };
}

function buildWheelGunTool(accentColor: number): THREE.Group {
  const gun = new THREE.Group();
  gun.name = 'PaoliWheelGun';

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.85,
    roughness: 0.25,
  });
  const shroudMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    metalness: 0.92,
    roughness: 0.18,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    metalness: 0.55,
    roughness: 0.3,
  });
  const gripRubberMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.15,
    roughness: 0.85,
  });

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.044, 0.26, 12), bodyMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0, 0.13);
  gun.add(barrel);

  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.115, 0.17), accentMat);
  housing.position.set(0, 0, 0.02);
  gun.add(housing);

  const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.07, 12), shroudMat);
  socket.rotation.x = Math.PI / 2;
  socket.position.set(0, 0, 0.27);
  gun.add(socket);

  // Angled rear pistol trigger handle (right hand grip)
  const pistolGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.021, 0.125, 10), gripRubberMat);
  pistolGrip.rotation.x = 0.26;
  pistolGrip.position.set(0, -0.078, -0.015);
  gun.add(pistolGrip);

  // Forward D-loop assist bar (left hand stabilizing grip)
  const assistBar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.11, 8), gripRubberMat);
  assistBar.rotation.z = Math.PI / 2;
  assistBar.position.set(0, 0.068, 0.105);
  gun.add(assistBar);
  const assistPost = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.055, 0.024), bodyMat);
  assistPost.position.set(0, 0.042, 0.105);
  gun.add(assistPost);

  const rightGrip = new THREE.Object3D();
  rightGrip.name = 'rightGrip';
  rightGrip.position.set(0, -0.075, -0.018);
  const leftGrip = new THREE.Object3D();
  leftGrip.name = 'leftGrip';
  leftGrip.position.set(0, 0.068, 0.105);
  gun.add(rightGrip, leftGrip);
  gun.userData.rightGrip = rightGrip;
  gun.userData.leftGrip = leftGrip;

  return gun;
}

function hydrateRigWithTemplate(rig: BuiltMechanicRig): void {
  if (!cachedTemplate || !cachedAnchors || rig.hydrated) return;
  rig.hydrated = true;

  const anchors = cachedAnchors;
  const layout = cachedLowerBodyLayout ?? buildDefaultLowerBodyLayout(anchors.pelvisY);
  const clone = cachedTemplate.clone(true);

  const tintColor = rig.teamConfig.tintHex !== undefined ? new THREE.Color(rig.teamConfig.tintHex) : null;
  const meshesToPlace: Array<{ name: string; mesh: THREE.Mesh }> = [];

  clone.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = false;
      obj.receiveShadow = true;
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const nextMats = mats.map((m) => {
          if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
            const mat = tintColor ? m.clone() : m;
            if (tintColor) {
              mat.color.copy(tintColor);
            }
            mat.envMapIntensity = 0.85;
            return mat;
          }
          return m;
        });
        obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
      }
      meshesToPlace.push({ name: obj.name, mesh: obj });
    }
  });

  const spineX = anchors.spineCenterX;
  const spineZ = anchors.spineCenterZ;

  // Position articulated hierarchy at exact measured anatomical joint centers
  rig.pelvisBaseY = layout.pelvisY;
  rig.pelvisGroup.position.set(spineX, layout.pelvisY, spineZ);
  rig.pelvisGroup.rotation.set(0, 0, 0);
  rig.pelvisGroup.scale.set(1, 1, 1);

  rig.torsoGroup.position.set(0, layout.waistY - layout.pelvisY, 0);
  rig.torsoGroup.rotation.set(0, 0, 0);

  rig.headGroup.position.set(0, anchors.neckY - layout.waistY, 0);
  rig.headGroup.rotation.set(0, 0, 0);

  const configureArmRest = (
    arm: ArmIKJoints,
    restUpper: [number, number, number],
    restFore: [number, number, number],
    wrist: [number, number, number],
    elbowAnchor: [number, number, number]
  ): void => {
    arm.hand.position.set(
      wrist[0] - elbowAnchor[0],
      wrist[1] - elbowAnchor[1],
      wrist[2] - elbowAnchor[2]
    );
    arm.restUpperDir.set(restUpper[0], restUpper[1], restUpper[2]).normalize();
    arm.restForeDir.set(restFore[0], restFore[1], restFore[2]).normalize();
    const yRest = arm.restUpperDir.clone().negate();
    const refX = new THREE.Vector3(1, 0, 0);
    const xRest = refX.addScaledVector(yRest, -refX.dot(yRest)).normalize();
    const zRest = new THREE.Vector3().crossVectors(xRest, yRest).normalize();
    const mat = new THREE.Matrix4().makeBasis(xRest, yRest, zRest);
    arm.restUpperBasisInv.setFromRotationMatrix(mat).invert();
  };

  rig.leftArmIK.shoulder.position.set(
    anchors.leftShoulder[0] - spineX,
    anchors.leftShoulder[1] - layout.waistY,
    anchors.leftShoulder[2] - spineZ
  );
  rig.leftArmIK.shoulder.rotation.set(0, 0, 0);
  rig.leftArmIK.elbow.position.set(
    anchors.leftElbow[0] - anchors.leftShoulder[0],
    anchors.leftElbow[1] - anchors.leftShoulder[1],
    anchors.leftElbow[2] - anchors.leftShoulder[2]
  );
  rig.leftArmIK.elbow.rotation.set(0, 0, 0);
  rig.leftArmIK.l1 = anchors.leftArmL1;
  rig.leftArmIK.l2 = anchors.leftArmL2;
  configureArmRest(
    rig.leftArmIK,
    anchors.leftRestUpperDir,
    anchors.leftRestForeDir,
    anchors.leftWrist,
    anchors.leftElbow
  );

  rig.rightArmIK.shoulder.position.set(
    anchors.rightShoulder[0] - spineX,
    anchors.rightShoulder[1] - layout.waistY,
    anchors.rightShoulder[2] - spineZ
  );
  rig.rightArmIK.shoulder.rotation.set(0, 0, 0);
  rig.rightArmIK.elbow.position.set(
    anchors.rightElbow[0] - anchors.rightShoulder[0],
    anchors.rightElbow[1] - anchors.rightShoulder[1],
    anchors.rightElbow[2] - anchors.rightShoulder[2]
  );
  rig.rightArmIK.elbow.rotation.set(0, 0, 0);
  rig.rightArmIK.l1 = anchors.rightArmL1;
  rig.rightArmIK.l2 = anchors.rightArmL2;
  configureArmRest(
    rig.rightArmIK,
    anchors.rightRestUpperDir,
    anchors.rightRestForeDir,
    anchors.rightWrist,
    anchors.rightElbow
  );

  rig.leftLeg.hip.position.set(
    layout.leftHipX - spineX,
    layout.hipY - layout.pelvisY,
    layout.leftHipZ - spineZ
  );
  rig.leftLeg.hip.rotation.set(0, 0, 0);
  rig.leftLeg.knee.position.set(
    layout.leftKneeX - layout.leftHipX,
    layout.kneeY - layout.hipY,
    layout.leftKneeZ - layout.leftHipZ
  );
  rig.leftLeg.knee.rotation.set(0, 0, 0);
  rig.leftLeg.ankle.position.set(
    layout.leftAnkleX - layout.leftKneeX,
    layout.ankleY - layout.kneeY,
    layout.leftAnkleZ - layout.leftKneeZ
  );
  rig.leftLeg.ankle.rotation.set(0, 0, 0);
  rig.leftLeg.l1 = layout.leftLegL1;
  rig.leftLeg.l2 = layout.leftLegL2;

  rig.rightLeg.hip.position.set(
    layout.rightHipX - spineX,
    layout.hipY - layout.pelvisY,
    layout.rightHipZ - spineZ
  );
  rig.rightLeg.hip.rotation.set(0, 0, 0);
  rig.rightLeg.knee.position.set(
    layout.rightKneeX - layout.rightHipX,
    layout.kneeY - layout.hipY,
    layout.rightKneeZ - layout.rightHipZ
  );
  rig.rightLeg.knee.rotation.set(0, 0, 0);
  rig.rightLeg.ankle.position.set(
    layout.rightAnkleX - layout.rightKneeX,
    layout.ankleY - layout.kneeY,
    layout.rightAnkleZ - layout.rightKneeZ
  );
  rig.rightLeg.ankle.rotation.set(0, 0, 0);
  rig.rightLeg.l1 = layout.rightLegL1;
  rig.rightLeg.l2 = layout.rightLegL2;

  // Build 8-bone skeleton matching CrewSkinningMath indices (0..7)
  const makeBone = (parent: THREE.Object3D, name: string): THREE.Bone => {
    const bone = new THREE.Bone();
    bone.name = name;
    parent.add(bone);
    return bone;
  };
  const bones: THREE.Bone[] = [
    makeBone(rig.pelvisGroup, 'bone_pelvis'),
    makeBone(rig.torsoGroup, 'bone_torso'),
    makeBone(rig.leftLeg.hip, 'bone_left_hip'),
    makeBone(rig.leftLeg.knee, 'bone_left_knee'),
    makeBone(rig.leftLeg.ankle, 'bone_left_ankle'),
    makeBone(rig.rightLeg.hip, 'bone_right_hip'),
    makeBone(rig.rightLeg.knee, 'bone_right_knee'),
    makeBone(rig.rightLeg.ankle, 'bone_right_ankle'),
  ];

  // Compute rest-pose boneInverses in proceduralBody local space so binding is invariant
  // to wherever memberGroup happens to be placed in the world (Circuit 1 vs Singapore).
  rig.proceduralBody.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(rig.proceduralBody.matrixWorld).invert();
  const boneInverses: THREE.Matrix4[] = [];
  for (let i = 0; i < Math.min(bones.length, SKIN_BONE_COUNT); i++) {
    const restLocal = new THREE.Matrix4().multiplyMatrices(invRoot, bones[i].matrixWorld);
    boneInverses.push(restLocal.invert());
  }
  const skeleton = new THREE.Skeleton(bones, boneInverses);

  const rigRoot = new THREE.Group();
  rigRoot.name = 'UploadedMechanicGLB';
  rig.modelRoot.clear();

  const torsoMount = new THREE.Group();
  torsoMount.position.set(-spineX, -layout.waistY, -spineZ);
  rig.torsoGroup.add(torsoMount);

  const headMount = new THREE.Group();
  headMount.position.set(-spineX, -anchors.neckY, -spineZ);
  rig.headGroup.add(headMount);

  const leftUpperMount = new THREE.Group();
  leftUpperMount.position.set(-anchors.leftShoulder[0], -anchors.leftShoulder[1], -anchors.leftShoulder[2]);
  rig.leftArmIK.shoulder.add(leftUpperMount);

  const leftForeMount = new THREE.Group();
  leftForeMount.position.set(-anchors.leftElbow[0], -anchors.leftElbow[1], -anchors.leftElbow[2]);
  rig.leftArmIK.elbow.add(leftForeMount);

  const rightUpperMount = new THREE.Group();
  rightUpperMount.position.set(-anchors.rightShoulder[0], -anchors.rightShoulder[1], -anchors.rightShoulder[2]);
  rig.rightArmIK.shoulder.add(rightUpperMount);

  const rightForeMount = new THREE.Group();
  rightForeMount.position.set(-anchors.rightElbow[0], -anchors.rightElbow[1], -anchors.rightElbow[2]);
  rig.rightArmIK.elbow.add(rightForeMount);

  clone.updateMatrixWorld(true);
  for (const { name, mesh } of meshesToPlace) {
    mesh.removeFromParent();
    mesh.position.set(0, 0, 0);
    mesh.rotation.set(0, 0, 0);
    mesh.scale.set(1, 1, 1);

    if (LOWER_BODY_SKIN_PARTS.has(name)) {
      const skinned = new THREE.SkinnedMesh(mesh.geometry, mesh.material);
      skinned.name = `${name}_skinned`;
      skinned.castShadow = false;
      skinned.receiveShadow = true;
      skinned.frustumCulled = false;
      skinned.bindMode = THREE.AttachedBindMode;
      rigRoot.add(skinned);
      skinned.bind(skeleton, new THREE.Matrix4());
    } else if (HEAD_PARTS.has(name)) {
      headMount.add(mesh);
    } else if (LEFT_UPPER_ARM_PARTS.has(name)) {
      leftUpperMount.add(mesh);
    } else if (LEFT_FOREARM_PARTS.has(name)) {
      leftForeMount.add(mesh);
    } else if (RIGHT_UPPER_ARM_PARTS.has(name)) {
      rightUpperMount.add(mesh);
    } else if (RIGHT_FOREARM_PARTS.has(name)) {
      rightForeMount.add(mesh);
    } else {
      torsoMount.add(mesh);
    }
  }

  rig.modelRoot.add(rigRoot);
  rig.isSegmented = true;

  // Re-apply resting pose for static/crouched mechanics after hydration
  if (rig.proceduralBody.userData?.staticPoseApplied) {
    CrewModelRigFactory.poseStaticMechanic(
      rig,
      rig.role,
      Boolean(rig.proceduralBody.userData.isCrouched),
      Boolean(rig.proceduralBody.userData.hasGun)
    );
  }
}

function ensureTemplateLoaded(): void {
  if (cachedTemplate || loadingPromise) return;
  if (typeof window === 'undefined') return;

  const loader = new GLTFLoader();
  loadingPromise = new Promise<void>((resolve) => {
    loader.load(
      GLB_URL,
      (gltf) => {
        const scene = gltf.scene;
        scene.updateMatrixWorld(true);

        const rawBox = new THREE.Box3().setFromObject(scene);
        const norm = computeModelNormalization(toBounds(rawBox));

        const wrapper = new THREE.Group();
        wrapper.name = 'NormalizedDriverGLB';
        scene.scale.setScalar(norm.scale);
        scene.position.set(norm.offsetX, norm.offsetY, norm.offsetZ);
        wrapper.add(scene);
        wrapper.updateMatrixWorld(true);

        // Bake normalized transform directly into cloned geometries so parts pivot at exact meters
        const bakedGroup = new THREE.Group();
        const partBounds: Record<string, Box3Bounds> = {};
        const bakedGeoms = new Map<string, THREE.BufferGeometry>();

        wrapper.traverse((obj) => {
          if (obj instanceof THREE.Mesh && obj.geometry) {
            const geom = obj.geometry.clone();
            geom.applyMatrix4(obj.matrixWorld);
            geom.computeBoundingBox();
            geom.computeBoundingSphere();
            geom.userData.sharedCrewAsset = true;

            const mat = obj.material;
            if (mat) {
              const mats = Array.isArray(mat) ? mat : [mat];
              for (const m of mats) {
                m.userData = { ...(m.userData || {}), sharedCrewAsset: true };
                if ('map' in m && m.map) {
                  const tex = m.map as THREE.Texture;
                  tex.colorSpace = THREE.SRGBColorSpace;
                  tex.anisotropy = 4;
                }
              }
            }

            const bakedMesh = new THREE.Mesh(geom, mat);
            bakedMesh.name = obj.name;
            bakedMesh.castShadow = false;
            bakedMesh.receiveShadow = true;
            bakedGroup.add(bakedMesh);

            bakedGeoms.set(obj.name, geom);
            if (geom.boundingBox) {
              partBounds[obj.name] = toBounds(geom.boundingBox);
            }
          }
        });

        cachedAnchors = deriveAnatomicalAnchors(partBounds);
        cachedLowerBodyLayout = deriveLowerBodyLayoutFromGeometries(bakedGeoms, cachedAnchors);

        // Attach smooth linear-blend skinning attributes once on shared lower-body geometries
        for (const [partName, geom] of bakedGeoms.entries()) {
          if (LOWER_BODY_SKIN_PARTS.has(partName)) {
            attachSkinAttributes(geom, partName, cachedLowerBodyLayout);
          }
        }

        cachedTemplate = bakedGroup;

        while (pendingRigs.length > 0) {
          const rig = pendingRigs.shift()!;
          hydrateRigWithTemplate(rig);
        }
        hydratedListeners.forEach((cb) => {
          try {
            cb();
          } catch {
            // Keep other listeners firing cleanly
          }
        });
        resolve();
      },
      undefined,
      () => {
        loadingPromise = null;
        resolve();
      }
    );
  });
}

export class CrewModelRigFactory {
  public static acquire(): void {
    refCount++;
    ensureTemplateLoaded();
  }

  public static release(): void {
    refCount = Math.max(0, refCount - 1);
  }

  public static onTemplateHydrated(cb: () => void): () => void {
    if (cachedTemplate && cachedAnchors) {
      cb();
      return () => {};
    }
    hydratedListeners.add(cb);
    ensureTemplateLoaded();
    return () => {
      hydratedListeners.delete(cb);
    };
  }

  public static buildPhotorealisticMechanic(
    role: CrewRoleType,
    teamConfig: TeamCrewConfig = OFFICIAL_TEAM_CONFIGS.apex,
    hasTwoBoneIK: boolean = false
  ): BuiltMechanicRig {
    ensureTemplateLoaded();

    const proceduralBody = new THREE.Group();
    proceduralBody.name = `MechanicGLB_${teamConfig.id}_${role}`;

    const modelRoot = new THREE.Group();
    proceduralBody.add(modelRoot);

    const joints = buildEmptyJoints();
    proceduralBody.add(joints.pelvisGroup);

    let toolMesh: THREE.Object3D | undefined;
    if (hasTwoBoneIK && role.startsWith('tyre_tech_')) {
      toolMesh = buildWheelGunTool(teamConfig.accentColor);
      // Decoupled from rightArmIK.hand so IK solves both hands toward the gun grips cleanly
      // without feedback loops or flying guns across the circuit.
      toolMesh.position.set(-0.24, 0.72, 0.14);
      proceduralBody.add(toolMesh);
    }

    const rig: BuiltMechanicRig = {
      proceduralBody,
      modelRoot,
      pelvisGroup: joints.pelvisGroup,
      torsoGroup: joints.torsoGroup,
      headGroup: joints.headGroup,
      leftArmIK: joints.leftArmIK,
      rightArmIK: joints.rightArmIK,
      leftLeg: joints.leftLeg,
      rightLeg: joints.rightLeg,
      toolMesh,
      pelvisBaseY: 0.92,
      isSegmented: false,
      teamConfig,
      role,
      hydrated: false,
    };

    if (cachedTemplate && cachedAnchors) {
      hydrateRigWithTemplate(rig);
    } else {
      pendingRigs.push(rig);
    }

    return rig;
  }

  public static poseStaticMechanic(
    built: BuiltMechanicRig | PitCrewMember,
    role: CrewRoleType,
    isCrouched: boolean,
    hasGun: boolean
  ): void {
    built.proceduralBody.userData.staticPoseApplied = true;
    built.proceduralBody.userData.isCrouched = isCrouched;
    built.proceduralBody.userData.hasGun = hasGun;

    const pelvisBaseY = 'pelvisBaseY' in built ? built.pelvisBaseY : 0.92;
    const isSegmented =
      ('isSegmented' in built && Boolean(built.isSegmented)) ||
      ('rig' in built && Boolean(built.rig?.isSegmented));
    const maxDrop = isSegmented ? 0.24 : 0.06;
    const drop = isCrouched ? maxDrop : 0.0;
    const l1 = built.leftLeg?.l1 ?? 0.44;
    const l2 = built.leftLeg?.l2 ?? 0.44;
    const legIK = computeGroundedLegIK(l1, l2, drop);

    if (built.pelvisGroup) {
      built.pelvisGroup.position.y = pelvisBaseY - drop;
      built.pelvisGroup.scale.set(1, 1, 1);
    }
    if (built.torsoGroup) {
      built.torsoGroup.rotation.set(isCrouched ? 0.28 : 0.0, 0, 0);
    }
    if (built.headGroup) {
      built.headGroup.rotation.set(isCrouched ? -0.22 : 0, 0, 0);
    }
    if (built.leftArmIK) {
      built.leftArmIK.shoulder.rotation.set(hasGun ? -0.68 : isCrouched ? -0.45 : -0.12, 0, 0.14);
      built.leftArmIK.elbow.rotation.set(hasGun ? -0.82 : -0.32, 0, 0);
    }
    if (built.rightArmIK) {
      built.rightArmIK.shoulder.rotation.set(hasGun ? -0.72 : isCrouched ? -0.42 : -0.12, 0, -0.14);
      built.rightArmIK.elbow.rotation.set(hasGun ? -0.78 : -0.32, 0, 0);
    }
    if (built.leftLeg) {
      built.leftLeg.hip.rotation.set(legIK.hipPitch, isCrouched ? 0.12 : 0, 0);
      built.leftLeg.knee.rotation.set(legIK.kneePitch, 0, 0);
      built.leftLeg.ankle.rotation.set(legIK.anklePitch, 0, 0);
    }
    if (built.rightLeg) {
      built.rightLeg.hip.rotation.set(legIK.hipPitch, isCrouched ? -0.12 : 0, 0);
      built.rightLeg.knee.rotation.set(legIK.kneePitch, 0, 0);
      built.rightLeg.ankle.rotation.set(legIK.anklePitch, 0, 0);
    }
    if (role === 'lollipop' && built.rightArmIK) {
      built.rightArmIK.shoulder.rotation.set(-0.9, 0, -0.18);
      built.rightArmIK.elbow.rotation.set(-0.4, 0, 0);
    }
  }
}
