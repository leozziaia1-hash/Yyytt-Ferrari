import * as THREE from 'three';
import type { ArmIKJoints, CrewRoleType, LegJoints } from './PitStopManager';
import { body, bone, buildCrewGeometry, jointCount, knuckle } from './CrewAnatomy';
import { makeCrewMaterial } from './CrewSuit';
import { TEAMS, type Team } from '../career/Teams';
import { computeGroundedLegIK } from './CrewSkinningMath';

export interface TeamCrewConfig {
  id: string;
  accentColor: number;
  helmetColor: number;
  tintHex?: number;
}

export const OFFICIAL_TEAM_CONFIGS: Record<string, TeamCrewConfig> = {
  apex: {
    id: 'apex',
    accentColor: 0xfacc15,
    helmetColor: 0xf8fafc,
  },
  rival_p2: {
    id: 'rival_p2',
    accentColor: 0xfacc15,
    helmetColor: 0xf8fafc,
    tintHex: 0xffe4e6,
  },
};

export interface BuiltMechanicRig {
  proceduralBody: THREE.Group;
  skeleton: THREE.Skeleton;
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
  fingers: THREE.Group[][];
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
  accentMat.name = 'WheelGunTrim';
  const gripRubberMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.15,
    roughness: 0.85,
  });

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.044, 0.26, 12), bodyMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0, 0.13);
  gun.add(barrel);

  // Cast aluminium air motor, rubber rear cap and fluted retaining rings.
  const collar = (r: number, length: number, z: number, mat: THREE.Material) => {
    const part = new THREE.Mesh(new THREE.CylinderGeometry(r, r, length, 20), mat);
    part.rotation.x = Math.PI / 2;
    part.position.z = z;
    gun.add(part);
  };
  collar(0.064, 0.14, 0.011, bodyMat);
  collar(0.061, 0.031, -0.071, gripRubberMat);
  collar(0.067, 0.015, -0.046, accentMat);
  collar(0.066, 0.012, 0.073, shroudMat);
  collar(0.052, 0.043, 0.099, bodyMat);
  collar(0.041, 0.019, 0.147, accentMat);
  collar(0.038, 0.014, 0.226, gripRubberMat);
  const ribs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.008, 0.009, 0.074), shroudMat, 12);
  for (let i = 0; i < 12; i++) {
    const phi = (i * Math.PI) / 6;
    ribs.setMatrixAt(
      i,
      new THREE.Matrix4().makeRotationZ(phi).setPosition(0.062 * Math.cos(phi), 0.062 * Math.sin(phi), 0.01)
    );
  }
  gun.add(ribs);

  const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.07, 12), shroudMat);
  socket.rotation.x = Math.PI / 2;
  socket.position.set(0, 0, 0.27);
  socket.name = 'socket';
  gun.add(socket);
  const witness = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.036, 0.006), accentMat);
  witness.position.set(0, 0, 0.048);
  socket.add(witness);
  const lamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.014, 10, 6),
    new THREE.MeshBasicMaterial({ color: 0x303339, toneMapped: false })
  );
  lamp.name = 'torqueLamp';
  lamp.position.set(0, 0.066, -0.037);
  gun.add(lamp);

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

let shared: ReturnType<typeof makeTemplate> | undefined;
let users = 0;

function makeTemplate() {
  const fabrics = new Map<Team['id'], THREE.MeshStandardMaterial>();
  const close = buildCrewGeometry(true);
  const distant = buildCrewGeometry(false);
  return { close, distant, fabrics };
}

export function curlFingers(rig: BuiltMechanicRig, side: number, grip: number) {
  const fingers = rig.fingers[side],
    sign = side === 0 ? -1 : 1;
  for (let i = 0; i < 5; i++) {
    const root = fingers[2 * i],
      tip = fingers[2 * i + 1];
    if (i === 4) {
      root.rotation.set(-0.54 + 0.92 * grip, sign * 0.15, sign * 0.7);
      tip.rotation.set(0.16 + 0.51 * grip, 0, -sign * (0.39 + 0.32 * grip));
    } else {
      const k = 1 + (2 - i) * 0.062;
      root.rotation.set((1.5 - i) * 0.06 * (1 - grip), 0, sign * (0.105 + grip * 0.98 * k));
      tip.rotation.z = sign * (0.21 + grip * 1.12 * k);
    }
  }
}

export class CrewModelRigFactory {
  static acquire() {
    users++;
  }
  static release() {
    users = Math.max(0, users - 1);
    if (!users && shared) {
      shared.close.dispose();
      shared.distant.dispose();
      for (const fabric of shared.fabrics.values()) {
        fabric.map?.dispose();
        fabric.dispose();
      }
      shared = undefined;
    }
  }
  static teamFabric(team: Team) {
    const { fabrics } = (shared ??= makeTemplate());
    let fabric = fabrics.get(team.id);
    if (!fabric) {
      fabric = makeCrewMaterial(team);
      fabrics.set(team.id, fabric);
    }
    return fabric;
  }

  // Swap both levels of detail in place. Rig nodes, bind matrices, IK
  // targets and animation state stay untouched when the driver changes.
  static dress(rig: BuiltMechanicRig, team: Team, fabric = this.teamFabric(team)) {
    rig.proceduralBody.traverse((mesh) => {
      if (mesh instanceof THREE.SkinnedMesh && mesh.name === 'CrewSuit') mesh.material = fabric;
    });
    rig.toolMesh?.traverse((mesh) => {
      if (mesh instanceof THREE.Mesh && mesh.material.name === 'WheelGunTrim')
        mesh.material.color.set(team.colors[2]);
    });
  }

  static buildPhotorealisticMechanic(
    role: CrewRoleType,
    teamConfig = OFFICIAL_TEAM_CONFIGS.apex,
    hasGun = false
  ): BuiltMechanicRig {
    const template = (shared ??= makeTemplate());
    const proceduralBody = new THREE.Group();
    proceduralBody.name = 'PitCrew_' + teamConfig.id + '_' + role;
    const joints: THREE.Group[] = [];
    const link = (i: number, name: string, parent: THREE.Group, x: number, y: number, z = 0) => {
      const joint = new THREE.Group();
      joint.name = name;
      joint.position.set(x, y, z);
      parent.add(joint);
      joints[i] = joint;
      return joint;
    };
    const pelvisGroup = link(bone.pelvis, 'pelvis', proceduralBody, 0, body.pelvis);
    const torsoGroup = link(bone.torso, 'thorax', pelvisGroup, 0, body.waist - body.pelvis);
    const headGroup = link(bone.head, 'neck', torsoGroup, 0, body.neck - body.waist);
    const fingers: THREE.Group[][] = [[], []];
    const makeArm = (isRight: boolean): ArmIKJoints => {
      const s = isRight ? -1 : 1,
        id = isRight ? bone.rightArm : bone.leftArm;
      const label = isRight ? 'R' : 'L';
      const shoulder = link(
        id,
        'shoulder' + label,
        torsoGroup,
        s * body.shoulderX,
        body.shoulder - body.waist
      );
      const elbow = link(id + 1, 'elbow' + label, shoulder, 0, body.elbow - body.shoulder);
      const hand = link(id + 2, 'palm' + label, elbow, 0, body.palm - body.elbow);
      for (let d = 0; d < 5; d++) {
        const f = id + 3 + d * 2;
        const phalanx = link(f, 'digit' + label + d, hand, ...knuckle(s, d));
        const end = link(f + 1, 'tip' + label + d, phalanx, 0, -0.036);
        fingers[isRight ? 1 : 0].push(phalanx, end);
      }
      return {
        shoulder,
        elbow,
        hand,
        isRight,
        l1: -elbow.position.y,
        l2: -hand.position.y,
        target: new THREE.Vector3(),
        tracking: false,
      };
    };
    const makeLeg = (isRight: boolean): LegJoints => {
      const id = isRight ? bone.rightLeg : bone.leftLeg,
        label = isRight ? 'R' : 'L';
      const hip = link(
        id,
        'hip' + label,
        pelvisGroup,
        (isRight ? -1 : 1) * body.hipX,
        body.hip - body.pelvis
      );
      const knee = link(id + 1, 'knee' + label, hip, 0, body.knee - body.hip);
      const ankle = link(id + 2, 'ankle' + label, knee, 0, body.ankle - body.knee);
      return { hip, knee, ankle, isRight, l1: -knee.position.y, l2: -ankle.position.y };
    };
    const leftArmIK = makeArm(false),
      rightArmIK = makeArm(true);
    const leftLeg = makeLeg(false),
      rightLeg = makeLeg(true);
    if (joints.length !== jointCount) throw Error('Incomplete pit crew skeleton');
    const bones = joints.map((joint) => {
      const b = new THREE.Bone();
      b.name = joint.name;
      joint.add(b);
      return b;
    });
    proceduralBody.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones);
    const lod = new THREE.LOD();
    const fabric = this.teamFabric(teamConfig.id === 'rival_p2' ? TEAMS[1] : TEAMS[0]);
    for (const [geo, distance] of [
      [template.close, 0],
      [template.distant, 7.8],
    ] as const) {
      const mesh = new THREE.SkinnedMesh(geo, fabric);
      mesh.name = 'CrewSuit';
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.92, 0), 1.48);
      mesh.receiveShadow = true;
      mesh.bind(skeleton, new THREE.Matrix4());
      lod.addLevel(mesh, distance, 0.09);
    }
    lod.addLevel(new THREE.Group(), 128, 0.1);
    proceduralBody.add(lod);
    const toolMesh =
      hasGun && role.startsWith('tyre_tech_') ? buildWheelGunTool(teamConfig.accentColor) : undefined;
    if (toolMesh) {
      toolMesh.position.set(-0.26, 0.77, 0.15);
      proceduralBody.add(toolMesh);
    }
    const rig: BuiltMechanicRig = {
      proceduralBody,
      pelvisGroup,
      torsoGroup,
      headGroup,
      leftArmIK,
      rightArmIK,
      leftLeg,
      rightLeg,
      fingers,
      skeleton,
      toolMesh,
      role,
      teamConfig,
      pelvisBaseY: body.pelvis,
      isSegmented: true,
    };
    curlFingers(rig, 0, 0.24);
    curlFingers(rig, 1, 0.24);
    this.poseStaticMechanic(rig, role, false, false);
    return rig;
  }
  static poseStaticMechanic(rig: BuiltMechanicRig, role: CrewRoleType, crouched: boolean, gun: boolean) {
    const drop = crouched ? 0.255 : 0.012;
    rig.pelvisGroup.position.set(0, body.pelvis - drop, 0);
    rig.torsoGroup.rotation.set(crouched ? 0.39 : 0.049, 0, 0, 'YXZ');
    rig.headGroup.rotation.set(crouched ? -0.06 : 0.055, 0, 0, 'YXZ');
    for (const leg of [rig.leftLeg, rig.rightLeg]) {
      const ik = computeGroundedLegIK(leg.l1, leg.l2, drop);
      leg.hip.rotation.set(ik.hipPitch, (leg.isRight ? -1 : 1) * (crouched ? 0.35 : 0.12), 0, 'YXZ');
      leg.knee.rotation.set(ik.kneePitch, 0, 0);
      leg.ankle.rotation.set(ik.anklePitch, 0, 0);
    }
    for (const arm of [rig.leftArmIK, rig.rightArmIK]) {
      const sign = arm.isRight ? -1 : 1;
      arm.shoulder.rotation.set(0.11, 0, sign * 0.138);
      arm.elbow.rotation.set(-0.49, 0, 0);
      arm.hand.rotation.set(0, 0, 0);
      curlFingers(rig, arm.isRight ? 1 : 0, gun ? 0.9 : 0.23);
    }
    if (gun && rig.toolMesh) {
      rig.toolMesh.position.set(-0.048, 0.765, 0.455);
      rig.toolMesh.rotation.set(0.27, 0, 0);
    }
    if (role === 'lollipop') rig.rightArmIK.shoulder.rotation.x = -0.57;
  }
}
