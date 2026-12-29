/**
 * PitStopManager.ts - Ultra-Realistic Professional F1 / WEC 3D Pit Stop System
 * 
 * Hyper-Realistic Features:
 * 1. Full 14-Member Coordinated F1 Crew:
 *    - 4 Dedicated Wheel Gunners with Analytical Two-Bone IK and Paoli DP 6000 pneumatic impact wrenches.
 *    - 4 Tyre-Off Mechanics who physically dismount and carry away the used, worn race slicks.
 *    - 4 Tyre-On Mechanics who lift brand new Pirelli soft slicks from thermal stands and slide them flush onto the spindle.
 *    - Front & Rear Quick-Release Trolley Jack Operators with mechanical lever kinematics.
 *    - Front Wing Aero Tech & Radiator Cooling Specialist.
 *    - Chief Pit Controller (Lollipop Marshal) with animated digital Red/Green signal.
 * 2. True Mechanical 4-Wheel Physical Exchange:
 *    - Old worn tires detach physically from the spindle, exposing the bare ventilated carbon ceramic discs & Brembo calipers!
 *    - Dismounted tires are pulled outward into the hands of the Tyre-Off crew.
 *    - Brand new, glossy Pirelli P-Zero soft slicks arc gracefully in 3D Bézier trajectories from their tire blankets onto the axle hubs!
 *    - Monolug centerlock nuts tightened with 3000 Nm high-torque rattle, golden friction sparks, and nitrogen exhaust bursts.
 * 3. Gravity Freefall & Suspension Slam Dynamics:
 *    - Hydraulic jacks dump pressure: 1180 kg prototype drops under gravitational acceleration.
 *    - Hard suspension bump & damped dual-cycle rebound squat upon tarmac contact.
 *    - Heavy mechanical chassis thud audio and camera shock.
 * 4. Realistic F1 Team Radio & Digital Pit Gantry Timing Screen.
 */

import * as THREE from 'three';
import { EngineSound } from '../audio/EngineSound';
import { CarModel } from '../models/CarModel';
import { ParticleSystem } from '../particles/ParticleSystem';
import { VehiclePhysics, CarInputs } from '../physics/VehiclePhysics';
import { CrewModelImporter } from '../loaders/CrewModelImporter';
import { TIRE_COMPOUNDS, TireCompoundType } from '../physics/TireCompound';
import { CrewModelRigFactory as HumanCrewMeshBuilder, OFFICIAL_TEAM_CONFIGS, type BuiltMechanicRig } from './CrewModelRigFactory';
import { safeMergeBufferGeometries } from '../utils/GeometryUtils';
import { CircuitId } from '../circuits/ICircuit';
import { computePitRepairEstimate } from '../damage/VehicleDamageMath';
import {
  buildPitBoxFrame,
  computeCrewSlotWorld,
  computePitApproachStep,
  computeSafePelvisY,
  computeScramblePathLocal,
  computeTrackBFreshRestLocal,
  evalScramblePathLocal,
  evaluatePitEntryGate,
  FRONT_JACK_WING_ASIDE_LOCAL,
  FRONT_WHEEL_RADIUS_M,
  FRONT_WHEEL_WIDTH_M,
  localToWorld,
  REAR_WHEEL_RADIUS_M,
  REAR_WHEEL_WIDTH_M,
  solveAnalyticalTwoBoneArm,
  SPARE_WHEEL_LOCAL,
  type PitBoxFrame,
  type PitEntryGateEvaluation,
  type ScramblePathSample,
} from './PitBoxLayoutMath';
import { computeGroundedLegIK, computeRunningGaitPose, computeSteppingGaitPose } from './CrewSkinningMath';
import {
  computeDrsCalibrationTargetLocal,
  computeFrontJackWingClearancePhase,
  computeFrontWingSwapPhase,
  computeJackKinematics,
  computePitStopTiming,
  computeRearDrsSwapPhase,
  FRONT_WING_MOUNT_FWD,
  JACK_DIMENSIONS,
  REAR_DRS_MOUNT_FWD,
  REAR_DRS_MOUNT_Y,
} from './PitCrewChoreographyMath';

export type PitStopPhase = 'none' | 'entry_autopilot' | 'docking' | 'jacks_up' | 'servicing' | 'jacks_down' | 'released' | 'exit_autopilot';

export interface ArmIKJoints {
  shoulder: THREE.Group;
  upperArm: THREE.Mesh;
  elbow: THREE.Group;
  forearm: THREE.Mesh;
  hand: THREE.Group;
  l1: number;
  l2: number;
  isRight: boolean;
  restUpperDir: THREE.Vector3;
  restForeDir: THREE.Vector3;
  restUpperBasisInv: THREE.Quaternion;
}

export interface LegJoints {
  hip: THREE.Group;
  thigh: THREE.Mesh;
  knee: THREE.Group;
  shin: THREE.Mesh;
  ankle: THREE.Group;
  boot: THREE.Mesh;
  l1: number;
  l2: number;
  isRight: boolean;
}

export type CrewRoleType =
  | 'front_jack'
  | 'rear_jack'
  | 'tyre_tech_fl' | 'tyre_tech_fr' | 'tyre_tech_rl' | 'tyre_tech_rr'
  | 'tyre_off_fl' | 'tyre_off_fr' | 'tyre_off_rl' | 'tyre_off_rr'
  | 'side_stab_l' | 'side_stab_r'
  | 'aero_front' | 'aero_front_r'
  | 'aero_rear'
  | 'lollipop';

export interface PitCrewMember {
  group: THREE.Group;
  proceduralBody: THREE.Group;
  customBody?: THREE.Group;
  basePos: THREE.Vector3;
  baseRotY: number;
  standbyPos: THREE.Vector3;
  servicePos: THREE.Vector3;
  floorRestPos?: THREE.Vector3;
  exitPos: THREE.Vector3;
  type: CrewRoleType;
  toolMesh?: THREE.Object3D;
  leftArmIK?: ArmIKJoints;
  rightArmIK?: ArmIKJoints;
  leftLeg?: LegJoints;
  rightLeg?: LegJoints;
  torsoGroup?: THREE.Group;
  pelvisGroup?: THREE.Group;
  headGroup?: THREE.Group;
  wheelIndex?: number;
  balancerCable?: THREE.Line;
  balancerHarness?: THREE.Group;
  rig?: BuiltMechanicRig;
  pelvisBaseY: number;
}

// Math utility to find the congruent target angle nearest to current angle (eliminates 360-degree flip bugs across laps)
function getNearestAngle(currentAngle: number, targetAngle: number): number {
  let diff = (targetAngle - currentAngle) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return currentAngle + diff;
}

// 5th-order Quintic Hermite smoothstep (C2-continuous: zero velocity and zero acceleration at endpoints)
function quinticSmooth(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

// 1st spatial derivative of Quintic Hermite smoothstep: S'(t) = 30 * t^2 * (1 - t)^2
function quinticSmoothDeriv(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 30 * c * c * (1 - c) * (1 - c);
}

// 2nd spatial derivative of Quintic Hermite smoothstep: S''(t) = 60 * t * (1 - t) * (1 - 2*t)
function quinticSmoothSecondDeriv(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 60 * c * (1 - c) * (1 - 2 * c);
}

// Cubic Bézier curve in 3D (evaluated in-place into out vector, 0 GC allocation)
function cubicBezier3D(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  p3: THREE.Vector3,
  t: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  out.x = uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x;
  out.y = uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y;
  out.z = uuu * p0.z + 3 * uu * t * p1.z + 3 * u * tt * p2.z + ttt * p3.z;
  return out;
}

export interface RivalMechanicActor {
  id: string;
  role: CrewRoleType;
  group: THREE.Group;
  built: ReturnType<typeof HumanCrewMeshBuilder.buildPhotorealisticMechanic>;
  isCrouched: boolean;
  hasGun: boolean;

  // Pristine rest transform for exact 4s restoration
  restPos: THREE.Vector3;
  restRotY: number;

  // Dynamic physics states
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  rotation: THREE.Euler;
  angularVelocity: THREE.Vector3;

  isAirborne: boolean;
  airborneTimer: number;
  radius: number;
  height: number;
  flailPhase: number;
  flailSpeed: number;
  lastHitTime?: number;
}

export class PitStopManager {
  public group: THREE.Group;
  public rivalCrewGroup: THREE.Group = new THREE.Group();
  public rivalMechanics: RivalMechanicActor[] = [];
  private crewMembers: PitCrewMember[] = [];
  private crewByRole: Map<string, PitCrewMember> = new Map();
  private staticStandbyCrewGroup: THREE.Group | null = null;

  // Zero-Allocation Reusable Static Scratch Variables
  private static readonly _sSpindlePos = new THREE.Vector3();
  private static readonly _sAxleOutDir = new THREE.Vector3();
  private static readonly _sHubQuat = new THREE.Quaternion();
  private static readonly _sGripL = new THREE.Vector3();
  private static readonly _sGripR = new THREE.Vector3();
  private static readonly _sP0 = new THREE.Vector3();
  private static readonly _sP1 = new THREE.Vector3();
  private static readonly _sP2 = new THREE.Vector3();
  private static readonly _sP3 = new THREE.Vector3();
  private static readonly _sWheelInterpPos = new THREE.Vector3();
  private static readonly _sTechTorsoQuat = new THREE.Quaternion();
  private static readonly _sFloorQuat = new THREE.Quaternion();
  private static readonly _sFloorEuler = new THREE.Euler();
  private static readonly _sFloorPos = new THREE.Vector3();
  private static readonly _sSlidePos = new THREE.Vector3();
  private static readonly _sGunTipPos = new THREE.Vector3();
  private static readonly _sHipHangPos = new THREE.Vector3();
  private static readonly _sAlignPos = new THREE.Vector3();
  private static readonly _sFloorGripL = new THREE.Vector3();
  private static readonly _sFloorGripR = new THREE.Vector3();
  private static readonly _sRackGripL = new THREE.Vector3();
  private static readonly _sRackGripR = new THREE.Vector3();
  private static readonly _sHarnessWorld = new THREE.Vector3();
  private static readonly _sTempV1 = new THREE.Vector3();
  private static readonly _sTempV2 = new THREE.Vector3();
  private static readonly _sBezP0 = new THREE.Vector3();
  private static readonly _sBezP1 = new THREE.Vector3();
  private static readonly _sBezP2 = new THREE.Vector3();
  private static readonly _sBezP3 = new THREE.Vector3();
  private static readonly _sForwardDir = new THREE.Vector3();
  private static readonly _sSideDir = new THREE.Vector3();
  private static readonly _sTangentDir = new THREE.Vector3();
  private static readonly _sGaragePos = new THREE.Vector3();
  private static readonly _sCarryQuat = new THREE.Quaternion();
  private static readonly _sHipQuat = new THREE.Quaternion();
  private static readonly _sFreshRestPos = new THREE.Vector3();
  private static readonly _sChestHoldPos = new THREE.Vector3();
  private static readonly _sGunQuat = new THREE.Quaternion();
  private static readonly _sHolsterPos = new THREE.Vector3();
  private static readonly _sHolsterQuat = new THREE.Quaternion();
  private static readonly _sHolsterEuler = new THREE.Euler();
  private static readonly _sYawRotQuat = new THREE.Quaternion();
  private static readonly _sRollRotQuat = new THREE.Quaternion();
  private static readonly _sSignalTarget = new THREE.Vector3();
  private static readonly _sHandRaiseStart = new THREE.Vector3();
  private static readonly _sStandbyRelaxTarget = new THREE.Vector3();
  private static readonly _sScrambleSample: ScramblePathSample = {
    fwd: 0,
    latL: 0,
    tangentFwd: 0,
    tangentLatL: -1,
  };

  // Custom User-Uploaded 3D Pit Crew Mechanics State
  public isCustomCrew: boolean = false;
  public currentCrewName: string = 'Pit Crew Apex Scuderia';
  private customCrewProto: THREE.Group | null = null;
  private crewLoadGeneration: number = 0;

  // Driver BOX notification status for this lap
  public isBoxNotified: boolean = false;
  public hasCrossedPitEntryLine: boolean = false;
  public isPreparedPitStop: boolean = false;
  public tyreChangeDuration: number = 3.0;
  public repairExtraDuration: number = 0;
  public repairSummaryLabel: string = '';

  // Real 3D Wheel Props: Fresh New Slicks & Dismounted Used Tires
  private spareWheels: THREE.Group[] = [];        // Fresh Pirelli Soft Slicks on thermal stands
  private dismountedWheels: THREE.Group[] = [];   // Used worn tires pulled off the car
  private spareStripeMeshes: THREE.Mesh[] = [];   // Sidewall ring meshes of spare tires
  private spareLedMaterials: THREE.MeshBasicMaterial[] = []; // Temperature LEDs of thermal cradles
  private spareShadows: THREE.Mesh[] = [];        // Ambient occlusion contact shadow blobs
  private dismountedShadows: THREE.Mesh[] = [];   // Used wheel contact shadow blobs
  private contactShadowTex!: THREE.CanvasTexture;
  private freshPzeroStripeMat!: THREE.MeshStandardMaterial;
  private dismountedPzeroStripeMat!: THREE.MeshStandardMaterial;

  // Overhead air tool boom & hanging coiled hoses
  private airBoomsGroup!: THREE.Group;
  private airHoses: THREE.Mesh[] = [];

  // Digital Pit Wall Timing Screen
  private pitWallDisplayCanvas!: HTMLCanvasElement;
  private pitWallDisplayTex!: THREE.CanvasTexture;
  private pitWallDisplayMesh!: THREE.Mesh;

  // Active Lollipop sign
  private lollipopSignGroup!: THREE.Group;
  private lollipopDiscMat!: THREE.MeshStandardMaterial;
  private lollipopLeftGrip?: THREE.Object3D;
  private lollipopRightGrip?: THREE.Object3D;

  // Articulated trolley jack rigs (grounded base + lifting cradle + pivoting lever + dual hand grips)
  private jackRigs = new Map<string, {
    root: THREE.Group;
    cradle: THREE.Group;
    leverPivot: THREE.Group;
    leftGrip: THREE.Object3D;
    rightGrip: THREE.Object3D;
  }>();
  private drsToolMesh?: THREE.Object3D;
  private spareFrontWingLeftGrip?: THREE.Object3D;
  private spareFrontWingRightGrip?: THREE.Object3D;
  private lastDrsSparkTime = 0;

  // Pit Box Geometry (Centered at x = 0, z = -110.5)
  public readonly pitCenter = new THREE.Vector3(0, 0.35, -110.5);

  // Strategy: Next tire compound chosen for the pit stop
  public nextTireCompound: TireCompoundType = 'soft';

  // State Machine
  public phase: PitStopPhase = 'none';
  public totalDuration = 0;
  public elapsedTime = 0;
  public repairProgress = 0;
  public initialDamageFraction = 0;
  public carElevatedY = 0;
  private pitInitialDamage = {
    overallHealth: 100,
    engineHealth: 100,
    suspensionLeft: 100,
    suspensionRight: 100,
    frontCrumple: 0,
    rearCrumple: 0,
    frontWingLeftDamage: 0,
    frontWingRightDamage: 0,
    wingDamageAmount: 0,
    camberFL: 0,
    camberFR: 0,
    camberRL: 0,
    camberRR: 0,
    coolantLeak: 0,
    oilLeak: 0,
    endplateRightDetached: false,
  };
  public pitNeedsFrontWingSwap = false;
  public pitNeedsRearWingRepair = false;
  private pitNeedsBodyworkRepair = false;
  private hasAppliedFrontWingDetach = false;
  private hasAppliedFrontWingRefit = false;
  private hasAppliedRearDrsDetach = false;
  private hasAppliedRearWingRefit = false;
  private hasFinalizedRepairInJacksDown = false;
  private hasTintedAeroProps = false;
  public tyreServiceDuration = 3.0;
  private spareFrontWingGroup?: THREE.Group;
  private damagedFrontWingGroup?: THREE.Group;
  private damagedFrontWingLeftGrip?: THREE.Object3D;
  private damagedFrontWingRightGrip?: THREE.Object3D;
  private spareDrsFlapGroup?: THREE.Group;
  private damagedDrsFlapGroup?: THREE.Group;
  private spareWingLiveryMats: THREE.MeshStandardMaterial[] = [];
  private damagedWingLiveryMats: THREE.MeshStandardMaterial[] = [];
  private damagedWingEndplateR?: THREE.Mesh;
  private pendingCameraTrauma = 0;
  private gunBurstWheelCursor = 0;
  private sparkWheelCursor = 0;
  private unsubscribeRigHydrated?: () => void;

  // F1 Team Radio & TV Broadcast Metadata
  public radioMessage: string | null = null;
  public broadcastCamName: string | null = null;

  public consumePendingCameraTrauma(): number {
    const out = this.pendingCameraTrauma;
    this.pendingCameraTrauma = 0;
    return out;
  }

  // Auto-docking and fluid entry tracking state
  private dockStartPos = { x: 0, z: 0, yaw: 0 };
  private dockDuration = 0.5;

  // Dynamic C2 Quintic Spline Entry Trajectory Path (Continuous, Non-Clipping)
  private trajP0 = { x: 0, z: 0, zPrime: 0 };
  private trajMid = { x: 0, z: 0, zPrime: 0 };
  private trajEnd = { x: 0, z: 0, zPrime: 0 };
  private trajHasMid = false;

  // Parametric Bézier trajectory for circuit-independent autopilot
  private trajParamU: number = 0;
  private trajParamDist: number = 1.0;
  private readonly trajB0 = new THREE.Vector3();
  private readonly trajB1 = new THREE.Vector3();
  private readonly trajB2 = new THREE.Vector3();
  private readonly trajB3 = new THREE.Vector3();

  // Cooldown to prevent repeating pit stops while exiting
  public cooldownTimer = 0;
  public greenLightAlertTimer = 0;

  // Audio & effects single-shot triggers
  private lastGunSoundTime = 0;
  private lastSparkTime = 0;
  private lastAirBurstTime = 0;
  private hasTriggeredJackUpSound = false;
  private hasTriggeredJackDownSound = false;

  // Pre-allocated static scratchpads for Zero-Allocation IK and servicing loops (0 bytes GC churn!)
  private static readonly _ikShoulderWorld = new THREE.Vector3();
  private static readonly _ikToTarget = new THREE.Vector3();
  private static readonly _ikTargetDir = new THREE.Vector3();
  private static readonly _ikTorsoRight = new THREE.Vector3();
  private static readonly _ikTorsoFwd = new THREE.Vector3();
  private static readonly _ikTorsoUp = new THREE.Vector3();
  private static readonly _ikPole = new THREE.Vector3();
  private static readonly _ikLimbNormal = new THREE.Vector3();
  private static readonly _ikBendAxis = new THREE.Vector3();
  private static readonly _ikUpperArmDirWorld = new THREE.Vector3();
  private static readonly _ikParentWorldQuat = new THREE.Quaternion();
  private static readonly _ikInvParentQuat = new THREE.Quaternion();
  private static readonly _ikLocalUpperArmDir = new THREE.Vector3();
  private static readonly _ikQAim = new THREE.Quaternion();
  private static readonly _ikBasisMat = new THREE.Matrix4();
  private static readonly _ikXAxis = new THREE.Vector3();
  private static readonly _ikYAxis = new THREE.Vector3();
  private static readonly _ikZAxis = new THREE.Vector3();
  private static readonly _ikShoulderWorldQuat = new THREE.Quaternion();
  private static readonly _ikLocalForeDir = new THREE.Vector3();
  private static readonly _toolParentQuat = new THREE.Quaternion();
  private static readonly _toolParentInvQuat = new THREE.Quaternion();
  private static readonly _toolLocalPos = new THREE.Vector3();
  private static readonly _toolWorldPos = new THREE.Vector3();
  private static readonly _toolWorldQuat = new THREE.Quaternion();
  private static readonly _toolLocalQuat = new THREE.Quaternion();
  private static readonly _sCarFwd = new THREE.Vector3();
  private static readonly _sCarSideL = new THREE.Vector3();
  private static readonly _sTargetAxisZ = new THREE.Vector3(0, 0, 1);
  private static readonly _sUnitY = new THREE.Vector3(0, 1, 0);
  private static readonly _sUnitZ = new THREE.Vector3(0, 0, 1);

  private readonly _spindlePos = new THREE.Vector3();
  private readonly _axleOutDir = new THREE.Vector3();
  private readonly _hubQuat = new THREE.Quaternion();
  private readonly _gripL = new THREE.Vector3();
  private readonly _gripR = new THREE.Vector3();
  private readonly _p0 = new THREE.Vector3();
  private readonly _p1 = new THREE.Vector3();
  private readonly _p2 = new THREE.Vector3();
  private readonly _p3 = new THREE.Vector3();
  private readonly _wheelInterpolatedPos = new THREE.Vector3();
  private readonly _techTorsoQuat = new THREE.Quaternion();
  private readonly _gunTipPos = new THREE.Vector3();
  private readonly _hipHangPos = new THREE.Vector3();
  private readonly _harnessWorld = new THREE.Vector3();
  private readonly _localGunPos = new THREE.Vector3();
  private readonly _tempFloorPos = new THREE.Vector3();
  private readonly _floorGripL = new THREE.Vector3();
  private readonly _floorGripR = new THREE.Vector3();
  private readonly _rackGripL = new THREE.Vector3();
  private readonly _rackGripR = new THREE.Vector3();
  private readonly _tempSlidePos = new THREE.Vector3();
  private readonly _tempOffset = new THREE.Vector3();
  private hasTriggeredChime = false;
  private hasTriggeredRadioEntry = false;
  private hasTriggeredRadioTyres = false;
  private hasTriggeredRadioExit = false;
  private hasAppliedNewTireVisualsToCar = false;
  private lastDisplayBoardPhase: PitStopPhase = 'none';
  private displayBoardTimer: number = 0;

  // Dedicated Pit Box coordinates and orientation
  public pitBoxX: number = -22.0;
  public rivalPitBoxX: number = 22.0;
  public pitBoxPosition: THREE.Vector3 = new THREE.Vector3(-22.0, 0, -110.5);
  public pitBoxYaw: number = Math.PI / 2;
  public activeCircuitId: CircuitId = 'square_apex';
  public wheelPropsGroup: THREE.Group = new THREE.Group();

  constructor() {
    HumanCrewMeshBuilder.acquire();
    this.group = new THREE.Group();
    this.group.add(this.rivalCrewGroup);
    this.group.add(this.wheelPropsGroup);
    this.buildPitStallEnvironment();
    this.buildPitCrew();
    this.buildPhysicalWheelProps();
    this.buildSpareFrontWingProp();
    this.buildAirBooms();
    this.buildRivalPitCrewsAndGarages();
    this.updateDisplayBoard();

    // Disable real-time shadow depth pass on static pit crew and garage equipment
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = false;
        obj.receiveShadow = true;
      }
    });
  }

  private buildPitStallEnvironment(): void {
    const stallGroup = new THREE.Group();
    // Digital Pit Wall Display Board / "CAR RELEASED" sign completely removed per user request
    this.group.add(stallGroup);
  }

  private createFrontWingPropAssembly(
    isDamaged: boolean,
    liveryMat: THREE.MeshStandardMaterial,
    carbonMat: THREE.MeshStandardMaterial
  ): { group: THREE.Group; leftGrip: THREE.Object3D; rightGrip: THREE.Object3D; endplateR?: THREE.Mesh } {
    const fw = new THREE.Group();
    fw.rotation.order = 'YXZ';

    // Centered at local z = 0 (mounted at FRONT_WING_MOUNT_FWD = 2.14m on car) so rotations pivot
    // cleanly around the wing's true centroid without lateral 2.1m swings into nearby mechanics.
    const mainBlade = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.026, 0.44), carbonMat);
    mainBlade.position.set(0, 0.115, 0.08);
    mainBlade.castShadow = true;
    fw.add(mainBlade);

    const flap2 = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.018, 0.26), carbonMat);
    flap2.position.set(0, 0.145, -0.02);
    flap2.rotation.x = -0.12;
    fw.add(flap2);

    const upperFlap = new THREE.Mesh(new THREE.BoxGeometry(1.84, 0.016, 0.21), liveryMat);
    upperFlap.position.set(0, 0.175, -0.10);
    upperFlap.rotation.x = isDamaged ? -0.05 : -0.19;
    upperFlap.rotation.z = isDamaged ? 0.08 : 0;
    fw.add(upperFlap);

    const endplateGeo = new THREE.BoxGeometry(0.028, 0.22, 0.50);
    const epL = new THREE.Mesh(endplateGeo, liveryMat);
    epL.position.set(-0.96, 0.165, 0.0);
    if (isDamaged) epL.rotation.z = 0.24;
    const epR = new THREE.Mesh(endplateGeo, liveryMat);
    epR.position.set(0.96, 0.165, 0.0);
    if (isDamaged) epR.rotation.z = -0.18;
    fw.add(epL, epR);

    // Aerodynamic endplate footplates and pylon mounts
    const footGeo = new THREE.BoxGeometry(0.08, 0.014, 0.48);
    const footL = new THREE.Mesh(footGeo, carbonMat);
    footL.position.set(-0.92, 0.075, 0.0);
    const footR = new THREE.Mesh(footGeo, carbonMat);
    footR.position.set(0.92, 0.075, 0.0);
    fw.add(footL, footR);

    const noseStub = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.13, 0.52), liveryMat);
    noseStub.position.set(0, 0.22, -0.18);
    noseStub.rotation.x = 0.14;
    fw.add(noseStub);

    if (isDamaged) {
      // Exposed frayed carbon splinter strip on damaged wing so removal reads unmistakably
      const splinterMat = new THREE.MeshStandardMaterial({ color: 0x3b3328, roughness: 0.92, metalness: 0.08 });
      const crack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.022, 0.12), splinterMat);
      crack.position.set(-0.56, 0.165, 0.12);
      crack.rotation.set(0.18, 0.35, 0.22);
      fw.add(crack);
    }

    const leftGrip = new THREE.Object3D();
    leftGrip.position.set(-0.88, 0.16, 0.02);
    const rightGrip = new THREE.Object3D();
    rightGrip.position.set(0.88, 0.16, 0.02);
    fw.add(leftGrip, rightGrip);

    fw.visible = false;
    return { group: fw, leftGrip, rightGrip, endplateR: epR };
  }

  private createDrsFlapPropAssembly(
    isDamaged: boolean,
    liveryMat: THREE.MeshStandardMaterial,
    carbonMat: THREE.MeshStandardMaterial
  ): THREE.Group {
    const g = new THREE.Group();
    g.rotation.order = 'YXZ';
    const flap = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.026, 0.22), isDamaged ? carbonMat : liveryMat);
    flap.position.set(0, 0, 0.11);
    if (isDamaged) flap.rotation.z = 0.14;
    g.add(flap);

    const gurney = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.035, 0.02), liveryMat);
    gurney.position.set(0, 0.022, 0.20);
    g.add(gurney);

    g.visible = false;
    return g;
  }

  private buildSpareFrontWingProp(): void {
    const carbonMat = new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.42, metalness: 0.35 });
    const spareLiveryMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.30, metalness: 0.28 });
    const damagedLiveryMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.72, metalness: 0.15 });
    this.spareWingLiveryMats = [spareLiveryMat];
    this.damagedWingLiveryMats = [damagedLiveryMat];

    const spareBuilt = this.createFrontWingPropAssembly(false, spareLiveryMat, carbonMat);
    this.spareFrontWingLeftGrip = spareBuilt.leftGrip;
    this.spareFrontWingRightGrip = spareBuilt.rightGrip;
    this.spareFrontWingGroup = spareBuilt.group;
    this.group.add(spareBuilt.group);

    const damagedBuilt = this.createFrontWingPropAssembly(true, damagedLiveryMat, carbonMat);
    this.damagedFrontWingLeftGrip = damagedBuilt.leftGrip;
    this.damagedFrontWingRightGrip = damagedBuilt.rightGrip;
    this.damagedFrontWingGroup = damagedBuilt.group;
    this.damagedWingEndplateR = damagedBuilt.endplateR;
    this.group.add(damagedBuilt.group);

    const spareDrs = this.createDrsFlapPropAssembly(false, spareLiveryMat, carbonMat);
    this.spareDrsFlapGroup = spareDrs;
    this.group.add(spareDrs);

    const damagedDrs = this.createDrsFlapPropAssembly(true, damagedLiveryMat, carbonMat);
    this.damagedDrsFlapGroup = damagedDrs;
    this.group.add(damagedDrs);
  }

  private tintAeroSwapProps(carModel: CarModel): void {
    const primaryHex = carModel.liveryConfig?.primaryColor || '#dc2626';
    const tmpCol = new THREE.Color(primaryHex);
    for (const mat of this.spareWingLiveryMats) {
      mat.color.copy(tmpCol);
    }
    // Slightly darkened / scuffed tint for removed broken pieces
    tmpCol.multiplyScalar(0.55);
    for (const mat of this.damagedWingLiveryMats) {
      mat.color.copy(tmpCol);
    }
    if (this.damagedWingEndplateR) {
      this.damagedWingEndplateR.visible = !this.pitInitialDamage.endplateRightDetached;
    }
  }

  /**
   * Build realistic 3D Pit Crew Mechanics with articulated Two-Bone IK skeletal arms
   */
  private buildPitCrew(): void {
    const suitMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626, // Team Rosso Corsa racing fire suit
      roughness: 0.6,
      metalness: 0.1,
    });
    const suitBlackMat = new THREE.MeshStandardMaterial({
      color: 0x18181b, // Carbon black contrast panels
      roughness: 0.5,
    });
    const helmetMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      metalness: 0.4,
      roughness: 0.2,
    });
    const visorMat = new THREE.MeshPhysicalMaterial({
      color: 0x050505,
      metalness: 0.95,
      roughness: 0.05,
      clearcoat: 1.0,
    });
    const toolMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.85,
      roughness: 0.2,
    });

    const createHumanCrewMember = (
      type: CrewRoleType,
      standbyPos: THREE.Vector3,
      servicePos: THREE.Vector3,
      exitPos: THREE.Vector3,
      rotationY: number,
      wheelIndex?: number,
      hasTwoBoneIK: boolean = false,
      floorRestPos?: THREE.Vector3
    ): PitCrewMember => {
      const memberGroup = new THREE.Group();
      memberGroup.position.copy(standbyPos);
      memberGroup.rotation.y = rotationY;

      // Build ultra-detailed photorealistic human mechanic with Nomex fire suit, FIA helmet & racing gear
      const built = HumanCrewMeshBuilder.buildPhotorealisticMechanic(
        type,
        OFFICIAL_TEAM_CONFIGS.apex,
        hasTwoBoneIK
      );

      memberGroup.add(built.proceduralBody);

      let toolMesh: THREE.Object3D | undefined = built.toolMesh;

      if (!hasTwoBoneIK) {
        if (type === 'front_jack' || type === 'rear_jack') {
          const jackGroup = new THREE.Group();
          jackGroup.name = `ArticulatedJack_${type}`;
          const frameMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, metalness: 0.82, roughness: 0.26 });
          const carbonMat = new THREE.MeshStandardMaterial({ color: 0x18181b, metalness: 0.72, roughness: 0.34 });
          const wheelMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.82 });

          // Both front_jack and rear_jack face the car along +Z_mech
          const sideRailGeo = new THREE.BoxGeometry(0.045, 0.055, 0.76);
          const railL = new THREE.Mesh(sideRailGeo, frameMat);
          railL.position.set(0.18, 0.06, 0.72);
          const railR = new THREE.Mesh(sideRailGeo, frameMat);
          railR.position.set(-0.18, 0.06, 0.72);
          const crossBar = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.05, 0.08), carbonMat);
          crossBar.position.set(0, 0.065, JACK_DIMENSIONS.pivotZ);
          jackGroup.add(railL, railR, crossBar);

          // 4 grounded caster wheels touching y = 0
          const casterGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.028, 12);
          casterGeo.rotateZ(Math.PI / 2);
          const casterCoords: Array<[number, number]> = [
            [0.21, 0.44], [-0.21, 0.44], [0.21, 1.04], [-0.21, 1.04],
          ];
          for (const [cx, cz] of casterCoords) {
            const cw = new THREE.Mesh(casterGeo, wheelMat);
            cw.position.set(cx, 0.032, cz);
            jackGroup.add(cw);
          }

          // Hinged lifting cradle extending forward under the nose / rear crash structure
          const cradle = new THREE.Group();
          cradle.position.set(0, JACK_DIMENSIONS.cradleBaseY, 0.88);
          const plate = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.028, 0.34), carbonMat);
          plate.position.set(0, 0, 0.14);
          const pad = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.02, 0.10), frameMat);
          pad.position.set(0, 0.02, 0.24);
          cradle.add(plate, pad);
          jackGroup.add(cradle);

          // Articulated lever arm & T-handle bar with exact IK grip markers
          const leverPivot = new THREE.Group();
          leverPivot.position.set(0, JACK_DIMENSIONS.pivotY, JACK_DIMENSIONS.pivotZ);
          const shaft = new THREE.Mesh(
            new THREE.CylinderGeometry(0.018, 0.022, JACK_DIMENSIONS.leverLength, 10),
            carbonMat
          );
          shaft.position.set(0, JACK_DIMENSIONS.leverLength * 0.5, 0);
          const tBar = new THREE.Mesh(
            new THREE.CylinderGeometry(0.020, 0.020, JACK_DIMENSIONS.handleHalfWidth * 2.2, 10),
            frameMat
          );
          tBar.rotation.z = Math.PI / 2;
          tBar.position.set(0, JACK_DIMENSIONS.leverLength, 0);
          const leftGrip = new THREE.Object3D();
          leftGrip.position.set(JACK_DIMENSIONS.handleHalfWidth, JACK_DIMENSIONS.leverLength, 0);
          const rightGrip = new THREE.Object3D();
          rightGrip.position.set(-JACK_DIMENSIONS.handleHalfWidth, JACK_DIMENSIONS.leverLength, 0);
          leverPivot.add(shaft, tBar, leftGrip, rightGrip);
          leverPivot.rotation.x = -JACK_DIMENSIONS.restLeverBackRad;
          jackGroup.add(leverPivot);

          built.proceduralBody.add(jackGroup);
          toolMesh = jackGroup;
          this.jackRigs.set(type, { root: jackGroup, cradle, leverPivot, leftGrip, rightGrip });
        } else if (type === 'aero_rear') {
          const drsTool = new THREE.Group();
          drsTool.name = 'DrsCalibrationDriver';
          const body = new THREE.Mesh(
            new THREE.BoxGeometry(0.07, 0.09, 0.16),
            new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.85, roughness: 0.25 })
          );
          const tip = new THREE.Mesh(
            new THREE.CylinderGeometry(0.014, 0.02, 0.14, 10),
            new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.9, roughness: 0.2 })
          );
          tip.rotation.x = Math.PI / 2;
          tip.position.set(0, 0.01, 0.14);
          const led = new THREE.Mesh(
            new THREE.SphereGeometry(0.014, 8, 8),
            new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 2.0 })
          );
          led.position.set(0, 0.05, 0.04);
          drsTool.add(body, tip, led);
          drsTool.visible = false;
          built.proceduralBody.add(drsTool);
          toolMesh = drsTool;
          this.drsToolMesh = drsTool;
        } else if (type === 'lollipop') {
          this.lollipopSignGroup = new THREE.Group();
          // Pivot beside operator right hip/waist so both hands stay locked cleanly onto the carbon boom
          this.lollipopSignGroup.position.set(-0.18, 0.98, 0.12);
          this.lollipopSignGroup.rotation.order = 'YXZ';

          const poleGeo = new THREE.CylinderGeometry(0.020, 0.024, 2.35, 10);
          poleGeo.rotateX(Math.PI / 2);
          const poleMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.78, roughness: 0.28 });
          const pole = new THREE.Mesh(poleGeo, poleMat);
          pole.position.set(0.0, 0.36, 1.12);
          pole.rotation.x = -0.30;
          this.lollipopSignGroup.add(pole);

          const bezelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.04, 24);
          bezelGeo.rotateX(Math.PI / 2);
          const bezelMat = new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.72, roughness: 0.28 });
          const bezel = new THREE.Mesh(bezelGeo, bezelMat);
          bezel.position.set(0, 0.72, 2.25);
          this.lollipopSignGroup.add(bezel);

          const discGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.055, 24);
          discGeo.rotateX(Math.PI / 2);
          this.lollipopDiscMat = new THREE.MeshStandardMaterial({
            color: 0xdc2626,
            emissive: 0xef4444,
            emissiveIntensity: 1.8,
            roughness: 0.3,
          });
          const disc = new THREE.Mesh(discGeo, this.lollipopDiscMat);
          disc.position.set(0, 0.72, 2.25);
          this.lollipopSignGroup.add(disc);

          const rightGrip = new THREE.Object3D();
          rightGrip.position.set(0, 0.10, 0.24);
          const leftGrip = new THREE.Object3D();
          leftGrip.position.set(0.04, 0.24, 0.72);
          this.lollipopSignGroup.add(rightGrip, leftGrip);
          this.lollipopRightGrip = rightGrip;
          this.lollipopLeftGrip = leftGrip;

          built.proceduralBody.add(this.lollipopSignGroup);
          toolMesh = this.lollipopSignGroup;
        }
      }

      this.group.add(memberGroup);

      return {
        group: memberGroup,
        proceduralBody: built.proceduralBody,
        basePos: standbyPos.clone(),
        baseRotY: rotationY,
        standbyPos,
        servicePos,
        floorRestPos,
        exitPos,
        type,
        toolMesh,
        leftArmIK: built.leftArmIK,
        rightArmIK: built.rightArmIK,
        leftLeg: built.leftLeg,
        rightLeg: built.rightLeg,
        torsoGroup: built.torsoGroup,
        pelvisGroup: built.pelvisGroup,
        headGroup: built.headGroup,
        wheelIndex,
        balancerCable: built.balancerCable,
        balancerHarness: built.balancerHarness,
        rig: built,
        pelvisBaseY: built.pelvisBaseY,
      };
    };

    const initialFrame = this.getPitBoxFrame();
    const layoutRoles: Array<{ role: CrewRoleType; hasIK: boolean }> = [
      { role: 'front_jack', hasIK: false },
      { role: 'rear_jack', hasIK: false },
      { role: 'tyre_tech_fl', hasIK: true },
      { role: 'tyre_tech_fr', hasIK: true },
      { role: 'tyre_tech_rl', hasIK: true },
      { role: 'tyre_tech_rr', hasIK: true },
      { role: 'tyre_off_fl', hasIK: false },
      { role: 'tyre_off_fr', hasIK: false },
      { role: 'tyre_off_rl', hasIK: false },
      { role: 'tyre_off_rr', hasIK: false },
      { role: 'side_stab_l', hasIK: false },
      { role: 'side_stab_r', hasIK: false },
      { role: 'lollipop', hasIK: false },
      { role: 'aero_front', hasIK: false },
      { role: 'aero_front_r', hasIK: false },
      { role: 'aero_rear', hasIK: false },
    ];
    for (const entry of layoutRoles) {
      const slot = computeCrewSlotWorld(initialFrame, entry.role);
      this.crewMembers.push(createHumanCrewMember(
        entry.role,
        new THREE.Vector3(slot.standbyPos.x, slot.standbyPos.y, slot.standbyPos.z),
        new THREE.Vector3(slot.servicePos.x, slot.servicePos.y, slot.servicePos.z),
        new THREE.Vector3(slot.exitPos.x, slot.exitPos.y, slot.exitPos.z),
        slot.baseRotY,
        slot.wheelIndex,
        entry.hasIK,
        slot.floorRestPos
          ? new THREE.Vector3(slot.floorRestPos.x, slot.floorRestPos.y, slot.floorRestPos.z)
          : undefined
      ));
    }

    this.crewByRole.clear();
    for (const m of this.crewMembers) {
      this.crewByRole.set(m.type, m);
    }

    // Build initial standby batch and rebuild automatically once the GLB model hydrates
    this.rebuildStaticStandbyCrew();
    if (this.unsubscribeRigHydrated) {
      this.unsubscribeRigHydrated();
    }
    this.unsubscribeRigHydrated = HumanCrewMeshBuilder.onTemplateHydrated(() => {
      this.rebuildStaticStandbyCrew();
    });
  }

  /**
   * Re-consolidates the 16 standby pit crew mechanics into a batched static mesh group.
   * Called after initial crew creation, after async GLB hydration, and on circuit switch.
   */
  private rebuildStaticStandbyCrew(): void {
    if (this.staticStandbyCrewGroup) {
      this.group.remove(this.staticStandbyCrewGroup);
    }
    const standbyCrewGroup = new THREE.Group();
    for (let i = 0; i < this.crewMembers.length; i++) {
      const m = this.crewMembers[i];
      const wasVisible = m.proceduralBody.visible;
      m.proceduralBody.visible = true;
      standbyCrewGroup.add(m.group.clone(true));
      m.proceduralBody.visible = wasVisible;
    }
    this.staticStandbyCrewGroup = this.consolidateStaticGroup(standbyCrewGroup);
    this.group.add(this.staticStandbyCrewGroup);
    const showStandby = this.phase === 'none';
    this.staticStandbyCrewGroup.visible = showStandby;
    for (let i = 0; i < this.crewMembers.length; i++) {
      this.crewMembers[i].proceduralBody.visible = !showStandby;
    }
  }

  /**
   * Resets any mechanic rig cleanly to standing rest pose with flat grounded boots.
   */
  private resetCrewPose(member: PitCrewMember): void {
    if (member.pelvisGroup) {
      member.pelvisGroup.position.y = this.getSafePelvisY(member, 0);
      member.pelvisGroup.scale.set(1, 1, 1);
    }
    if (member.torsoGroup) member.torsoGroup.rotation.set(0, 0, 0);
    if (member.headGroup) member.headGroup.rotation.set(0, 0, 0);
    if (member.leftLeg && member.rightLeg) {
      this.solveLegIK(member.leftLeg, 0, 0);
      this.solveLegIK(member.rightLeg, 0, 0);
    }
    if (member.type === 'lollipop') {
      this.applyLollipopKinematics(member, 0);
    } else if (member.leftArmIK && member.rightArmIK) {
      member.leftArmIK.shoulder.rotation.set(0.18, 0, 0);
      member.leftArmIK.elbow.rotation.set(0.28, 0, 0);
      member.rightArmIK.shoulder.rotation.set(0.18, 0, 0);
      member.rightArmIK.elbow.rotation.set(0.28, 0, 0);
    }
    if (member.toolMesh && member.type.startsWith('tyre_tech_')) {
      this.computeHipHolsterTransform(member, PitStopManager._sHolsterPos, PitStopManager._sHolsterQuat);
      this.setToolWorldTransform(member.toolMesh, PitStopManager._sHolsterPos, PitStopManager._sHolsterQuat);
    }
    const jackRig = this.jackRigs.get(member.type);
    if (jackRig) {
      jackRig.cradle.position.y = JACK_DIMENSIONS.cradleBaseY;
      jackRig.cradle.rotation.x = 0;
      jackRig.leverPivot.rotation.x = -JACK_DIMENSIONS.restLeverBackRad;
    }
  }

  /**
   * Build 3D Wheel Props: Fresh New Slicks (on illuminated thermal racks) and Dismounted Worn Wheels
   */
  private buildPhysicalWheelProps(): void {
    this.spareStripeMeshes = [];
    this.spareLedMaterials = [];
    this.spareWheels = [];
    this.dismountedWheels = [];
    this.spareShadows = [];
    this.dismountedShadows = [];

    // Fresh Pirelli Soft Slick Material (deep gloss, red soft compound stripe)
    const freshTireMat = new THREE.MeshStandardMaterial({
      color: 0x141416,
      roughness: 0.28, // Glossy fresh rubber straight from 100°C warmers!
      metalness: 0.05,
    });
    const freshRimMat = new THREE.MeshStandardMaterial({
      color: 0x27272a,
      metalness: 0.90,
      roughness: 0.20,
    });
    const pzeroRedMat = new THREE.MeshStandardMaterial({
      color: 0xef4444, // Pirelli P-Zero Soft Red
      roughness: 0.4,
      metalness: 0.1,
    });
    this.freshPzeroStripeMat = pzeroRedMat;

    // Used Dismounted Wheel Material (dull matte, brake dust patina)
    const usedTireMat = new THREE.MeshStandardMaterial({
      color: 0x222226,
      roughness: 0.92,
      metalness: 0.02,
    });
    const usedRimMat = new THREE.MeshStandardMaterial({
      color: 0x3f3f46,
      metalness: 0.65,
      roughness: 0.45,
    });
    const pzeroWornMat = new THREE.MeshStandardMaterial({
      color: 0x991b1b,
      roughness: 0.8,
    });
    this.dismountedPzeroStripeMat = pzeroWornMat;

    const pYaw = this.pitBoxYaw;
    const frame = this.getPitBoxFrame();
    const sparePositions = SPARE_WHEEL_LOCAL.map((sp) => {
      const w = localToWorld(frame, sp.fwd, sp.latL, 0);
      return { x: w.x, z: w.z };
    });

    // Parked car orientation quaternion for active circuit
    const parkedQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), pYaw);

    // 1. Build 4 Illuminated Thermal Tire Warmer Cradles
    const standAlloyMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.85,
      roughness: 0.25,
    });
    const thermalCoilMat = new THREE.MeshStandardMaterial({
      color: 0xff4400,
      emissive: 0xff3300,
      emissiveIntensity: 1.6,
      roughness: 0.35,
    });

    sparePositions.forEach((sp, idx) => {
      const isFront = idx < 2;
      const r = isFront ? FRONT_WHEEL_RADIUS_M : REAR_WHEEL_RADIUS_M;
      const w = isFront ? FRONT_WHEEL_WIDTH_M : REAR_WHEEL_WIDTH_M;
      const standGroup = new THREE.Group();
      standGroup.position.set(sp.x, 0, sp.z);
      standGroup.rotation.y = pYaw;

      const baseGeo = new THREE.BoxGeometry(w + 0.16, 0.055, 0.46);
      const baseMesh = new THREE.Mesh(baseGeo, standAlloyMat);
      baseMesh.position.y = 0.028;
      standGroup.add(baseMesh);

      const cradleGeo = new THREE.CylinderGeometry(r + 0.03, r + 0.03, w + 0.04, 16, 1, true, -Math.PI * 0.35, Math.PI * 0.7);
      cradleGeo.rotateZ(Math.PI / 2);
      const cradle = new THREE.Mesh(cradleGeo, standAlloyMat);
      cradle.position.y = r + 0.01;
      standGroup.add(cradle);

      const coilGeo = new THREE.TorusGeometry(r + 0.02, 0.013, 6, 16, Math.PI * 0.65);
      coilGeo.rotateY(Math.PI / 2);
      const coil = new THREE.Mesh(coilGeo, thermalCoilMat);
      coil.position.y = r + 0.01;
      standGroup.add(coil);

      const ledGeo = new THREE.BoxGeometry(0.14, 0.05, 0.03);
      const ledMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
      this.spareLedMaterials.push(ledMat);
      const led = new THREE.Mesh(ledGeo, ledMat);
      led.position.set(0, 0.12, idx % 2 === 1 ? -0.24 : 0.24);
      standGroup.add(led);

      this.wheelPropsGroup.add(standGroup);
    });

    const buildWheelMeshDetail = (
      targetGroup: THREE.Group,
      idx: number,
      tireMat: THREE.MeshStandardMaterial,
      rimMat: THREE.MeshStandardMaterial,
      stripeMat: THREE.MeshStandardMaterial,
      isFresh: boolean
    ): THREE.Mesh => {
      const isRight = idx === 1 || idx === 3;
      const isFront = idx < 2;
      const tireRadius = isFront ? FRONT_WHEEL_RADIUS_M : REAR_WHEEL_RADIUS_M;
      const tireWidth = isFront ? FRONT_WHEEL_WIDTH_M : REAR_WHEEL_WIDTH_M;
      const outSign = isRight ? 1 : -1;

      // Main slick tread + rounded shoulder chamfers matching CarModel proportions
      const mainWidth = tireWidth * 0.86;
      const tireGeo = new THREE.CylinderGeometry(tireRadius, tireRadius, mainWidth, 24);
      tireGeo.rotateZ(Math.PI / 2);
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = false;
      targetGroup.add(tire);

      const shoulderGeo = new THREE.TorusGeometry(tireRadius - 0.022, 0.024, 8, 24);
      shoulderGeo.rotateY(Math.PI / 2);
      const shoulderOut = new THREE.Mesh(shoulderGeo, tireMat);
      shoulderOut.position.x = outSign * (mainWidth * 0.5);
      const shoulderIn = new THREE.Mesh(shoulderGeo, tireMat);
      shoulderIn.position.x = -outSign * (mainWidth * 0.5);
      targetGroup.add(shoulderOut, shoulderIn);

      // Deep 18" BBS Forged Rim Barrel + 10 radial spokes
      const rimRadius = tireRadius * 0.64;
      const rimGeo = new THREE.CylinderGeometry(rimRadius, rimRadius, tireWidth * 0.88, 18);
      rimGeo.rotateZ(Math.PI / 2);
      const rim = new THREE.Mesh(rimGeo, rimMat);
      targetGroup.add(rim);

      const spokeGeo = new THREE.BoxGeometry(0.016, rimRadius * 1.86, 0.026);
      const spokeX = outSign * (tireWidth * 0.44);
      for (let s = 0; s < 5; s++) {
        const spoke = new THREE.Mesh(spokeGeo, rimMat);
        spoke.position.x = spokeX;
        spoke.rotation.x = (s * Math.PI) / 5;
        targetGroup.add(spoke);
      }

      // Pirelli Sidewall Compound Ring
      const pzeroGeo = new THREE.TorusGeometry(tireRadius * 0.80, isFresh ? 0.010 : 0.008, 6, 24);
      pzeroGeo.rotateY(Math.PI / 2);
      const pzeroRing = new THREE.Mesh(pzeroGeo, stripeMat);
      pzeroRing.position.x = outSign * (tireWidth * 0.5 + 0.004);
      targetGroup.add(pzeroRing);

      // Monolug Centerlock Nut (Red Left / Blue Right)
      const nutGeo = new THREE.CylinderGeometry(0.058, 0.072, 0.07, 8);
      nutGeo.rotateZ(Math.PI / 2);
      const nutMat = new THREE.MeshStandardMaterial({
        color: isFresh ? (isRight ? 0x1e40af : 0x991b1b) : (isRight ? 0x1e3a5f : 0x7f1d1d),
        metalness: isFresh ? 0.92 : 0.80,
        roughness: isFresh ? 0.20 : 0.45,
      });
      const nut = new THREE.Mesh(nutGeo, nutMat);
      nut.position.x = outSign * (tireWidth * 0.5 + 0.024);
      targetGroup.add(nut);

      return pzeroRing;
    };

    // 2. Build 4 Fresh Pirelli Slicks
    sparePositions.forEach((sp, idx) => {
      const isFront = idx < 2;
      const r = isFront ? FRONT_WHEEL_RADIUS_M : REAR_WHEEL_RADIUS_M;
      const wheelGroup = new THREE.Group();
      wheelGroup.position.set(sp.x, r, sp.z);
      wheelGroup.quaternion.copy(parkedQuat);
      wheelGroup.userData = {
        basePos: wheelGroup.position.clone(),
        baseQuat: wheelGroup.quaternion.clone(),
        wheelIndex: idx,
      };

      const ring = buildWheelMeshDetail(wheelGroup, idx, freshTireMat, freshRimMat, pzeroRedMat, true);
      this.spareStripeMeshes.push(ring);
      this.spareWheels.push(wheelGroup);
      this.wheelPropsGroup.add(wheelGroup);
    });

    // 3. Build 4 Dismounted Worn Wheels (Initially hidden)
    for (let i = 0; i < 4; i++) {
      const dismountedGroup = new THREE.Group();
      dismountedGroup.visible = false;
      dismountedGroup.quaternion.copy(parkedQuat);
      buildWheelMeshDetail(dismountedGroup, i, usedTireMat, usedRimMat, pzeroWornMat, false);
      this.dismountedWheels.push(dismountedGroup);
      this.wheelPropsGroup.add(dismountedGroup);
    }

    // 4. Build Contact Ambient Occlusion Shadow Blobs
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const shadowCtx = shadowCanvas.getContext('2d')!;
    const grad = shadowCtx.createRadialGradient(64, 64, 12, 64, 64, 60);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.75)');
    grad.addColorStop(0.5, 'rgba(0, 0, 0, 0.3)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    shadowCtx.fillStyle = grad;
    shadowCtx.fillRect(0, 0, 128, 128);
    this.contactShadowTex = new THREE.CanvasTexture(shadowCanvas);

    const shadowGeo = new THREE.PlaneGeometry(0.85, 0.85);
    shadowGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < 4; i++) {
      const sMat = new THREE.MeshBasicMaterial({
        map: this.contactShadowTex,
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3.0,
        polygonOffsetUnits: -3.0,
      });
      const spareShadow = new THREE.Mesh(shadowGeo, sMat);
      spareShadow.position.set(sparePositions[i].x, 0.010, sparePositions[i].z);
      spareShadow.renderOrder = 3;
      this.spareShadows.push(spareShadow);
      this.wheelPropsGroup.add(spareShadow);

      const dMat = new THREE.MeshBasicMaterial({
        map: this.contactShadowTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3.0,
        polygonOffsetUnits: -3.0,
      });
      const dismountedShadow = new THREE.Mesh(shadowGeo, dMat);
      dismountedShadow.position.set(sparePositions[i].x, 0.010, sparePositions[i].z);
      dismountedShadow.renderOrder = 3;
      dismountedShadow.visible = false;
      this.dismountedShadows.push(dismountedShadow);
      this.wheelPropsGroup.add(dismountedShadow);
    }
  }

  /**
   * Evaluates if the driver notified the team at the exact instant of crossing the white pit entry line (x = -54.0)
   */
  public evaluatePitLineCrossing(notified: boolean): void {
    if (this.hasCrossedPitEntryLine) return;
    this.hasCrossedPitEntryLine = true;
    this.isPreparedPitStop = Boolean(notified);

    if (this.isPreparedPitStop) {
      // Prepared pit stop: crisp 2.7s–3.1s tyre service + parallel damage repair, strictly <= 10.0s total
      const rawBase = 2.7 + Math.random() * 0.4;
      const timing = computePitStopTiming(rawBase, this.repairExtraDuration);
      this.tyreServiceDuration = timing.tyreServiceDuration;
      this.tyreChangeDuration = timing.serviceDuration;
      this.totalDuration = timing.totalDuration;
      this.radioMessage = `BOX PROGRAMADO${this.repairSummaryLabel} (${timing.totalDuration.toFixed(1)}s)`;
    } else {
      // Unprepared scramble pit stop: decoupled wheel rush + repair, strictly <= 10.0s total
      const rawBase = 5.0 + Math.random() * 0.7;
      const timing = computePitStopTiming(rawBase, this.repairExtraDuration);
      this.tyreServiceDuration = timing.tyreServiceDuration;
      this.tyreChangeDuration = timing.serviceDuration;
      this.totalDuration = timing.totalDuration;
      this.radioMessage = `¡BOX NO PROGRAMADO!${this.repairSummaryLabel} (${timing.totalDuration.toFixed(1)}s)`;
    }

    this.resetWheelProps();
  }

  /**
   * Reset spare wheels and dismounted wheels to resting positions
   */
  public resetWheelProps(): void {
    this.hasAppliedNewTireVisualsToCar = false;
    const isUnprep = !this.isPreparedPitStop;
    const frame = this.getPitBoxFrame();
    const carSideL = PitStopManager._sCarSideL.set(frame.sideL.x, 0, frame.sideL.z);

    this.spareWheels.forEach((w, idx) => {
      const wheelY = idx < 2 ? FRONT_WHEEL_RADIUS_M : REAR_WHEEL_RADIUS_M;
      if (w.userData?.basePos) {
        if (isUnprep) {
          // When unprepared, spare wheels start inside the garage on the racks (car-local frame!)
          const path = computeScramblePathLocal(idx);
          const startWorld = localToWorld(frame, path[0].fwd, path[0].latL, wheelY);
          w.position.set(startWorld.x, startWorld.y, startWorld.z);
          w.quaternion.copy(w.userData.baseQuat);
          w.visible = true;
        } else {
          w.position.copy(w.userData.basePos);
          w.quaternion.copy(w.userData.baseQuat);
          w.visible = true;
        }
      }
    });
    this.dismountedWheels.forEach((w) => {
      w.visible = false;
    });
    this.spareShadows.forEach((s, idx) => {
      if (isUnprep) {
        s.visible = false;
      } else {
        const sp = this.spareWheels[idx]?.userData?.basePos;
        if (sp) s.position.set(sp.x, 0.009, sp.z);
        s.visible = true;
        (s.material as THREE.MeshBasicMaterial).opacity = 0.6;
      }
    });
    this.dismountedShadows.forEach((s) => {
      s.visible = false;
      (s.material as THREE.MeshBasicMaterial).opacity = 0;
    });

    // Reset all 16 crew poses cleanly (garaging tyre techs during unprepared Track-B scramble)
    for (let i = 0; i < this.crewMembers.length; i++) {
      const m = this.crewMembers[i];
      if (isUnprep && m.type.startsWith('tyre_tech_') && m.wheelIndex !== undefined) {
        const path = computeScramblePathLocal(m.wheelIndex);
        const startWorld = localToWorld(frame, path[0].fwd, path[0].latL, 0);
        m.group.position.set(startWorld.x, 0, startWorld.z);
        m.group.rotation.y = Math.atan2(-carSideL.x, -carSideL.z); // Facing toward pit lane
      } else {
        m.group.position.copy(m.standbyPos);
        m.group.rotation.y = m.baseRotY;
      }
      this.resetCrewPose(m);
    }
  }

  /**
   * Build overhead high-pressure pneumatic tool booms extending from the pit wall
   * Unified into CurvedPitBuildingBuilder to prevent duplicate overhead cranes and reduce draw calls.
   */
  private buildAirBooms(): void {
    this.airBoomsGroup = new THREE.Group();
    this.airHoses = [];
    this.group.add(this.airBoomsGroup);
  }

  /** Returns the unified right-handed CarModel coordinate frame at the active pit box. */
  private getPitBoxFrame(): PitBoxFrame {
    return buildPitBoxFrame(this.pitBoxPosition, this.pitBoxYaw);
  }

  /** Evaluates exact visual pit-entry line gate crossing & lane boundaries for the active circuit. */
  public evaluateEntryGate(
    prevPos: { x: number; z: number },
    currPos: { x: number; z: number },
    carYaw: number,
    speed: number
  ): PitEntryGateEvaluation {
    return evaluatePitEntryGate(
      this.activeCircuitId,
      this.getPitBoxFrame(),
      prevPos,
      currPos,
      carYaw,
      speed
    );
  }

  /**
   * Returns a ground-safe pelvis height using the mechanic rig's true normalized pelvisBaseY.
   * Prevents unsegmented GLB legs from sinking below the tarmac.
   */
  private getSafePelvisY(member: PitCrewMember, requestedDrop: number): number {
    const baseY = member.rig?.pelvisBaseY ?? member.pelvisBaseY;
    return computeSafePelvisY(baseY, requestedDrop, Boolean(member.rig?.isSegmented));
  }

  /**
   * Positions a child tool (e.g. Paoli wheel gun) accurately using world-space coordinates & rotation.
   */
  private setToolWorldTransform(
    tool: THREE.Object3D,
    worldPos: THREE.Vector3,
    worldQuat?: THREE.Quaternion
  ): void {
    const parent = tool.parent;
    if (!parent) {
      tool.position.copy(worldPos);
      if (worldQuat) tool.quaternion.copy(worldQuat);
      return;
    }
    parent.updateMatrixWorld(false);
    PitStopManager._toolLocalPos.copy(worldPos);
    parent.worldToLocal(PitStopManager._toolLocalPos);
    tool.position.copy(PitStopManager._toolLocalPos);

    if (worldQuat) {
      parent.getWorldQuaternion(PitStopManager._toolParentQuat);
      PitStopManager._toolParentInvQuat.copy(PitStopManager._toolParentQuat).invert();
      PitStopManager._toolLocalQuat.multiplyQuaternions(PitStopManager._toolParentInvQuat, worldQuat);
      tool.quaternion.copy(PitStopManager._toolLocalQuat);
    }
  }

  /** Smoothly slerps both 3D position and world quaternion toward a target 6-DOF pose. */
  private slerpToolWorldTransform(
    tool: THREE.Object3D,
    targetWorldPos: THREE.Vector3,
    targetWorldQuat: THREE.Quaternion,
    alpha: number
  ): void {
    const a = Math.max(0, Math.min(1, alpha));
    tool.getWorldPosition(PitStopManager._toolWorldPos);
    tool.getWorldQuaternion(PitStopManager._toolWorldQuat);
    PitStopManager._toolWorldPos.lerp(targetWorldPos, a);
    PitStopManager._toolWorldQuat.slerp(targetWorldQuat, a);
    this.setToolWorldTransform(tool, PitStopManager._toolWorldPos, PitStopManager._toolWorldQuat);
  }

  /** Computes the right-hip holster pose for a Paoli wheel gun pointing cleanly downward-forward. */
  private computeHipHolsterTransform(
    tech: PitCrewMember,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion
  ): void {
    const yaw = tech.group.rotation.y;
    const hipSide = PitStopManager._sSideDir.set(Math.cos(yaw), 0, -Math.sin(yaw));
    const hipFwd = PitStopManager._sForwardDir.set(Math.sin(yaw), 0, Math.cos(yaw));
    outPos
      .copy(tech.group.position)
      .addScaledVector(hipSide, -0.27)
      .addScaledVector(hipFwd, 0.12);
    outPos.y = Math.max(0.55, this.getSafePelvisY(tech, 0) - 0.16);
    PitStopManager._sHolsterEuler.set(1.12, yaw + 0.15, -0.18, 'YXZ');
    outQuat.setFromEuler(PitStopManager._sHolsterEuler);
  }

  /**
   * Analytical Two-Bone Arm Inverse Kinematics using the GLB's true diagonal rest axes
   * (`restUpperDir`, `restForeDir`, `restUpperBasisInv`) so hands lock onto targets to the millimeter.
   */
  private solveTwoBoneIK(
    arm: ArmIKJoints,
    targetWorld: THREE.Vector3,
    torsoQuat: THREE.Quaternion
  ): void {
    arm.shoulder.getWorldPosition(PitStopManager._ikShoulderWorld);

    // Outward & slightly backward natural human elbow pole vector
    const torsoRight = PitStopManager._ikTorsoRight.set(arm.isRight ? -1 : 1, 0, 0).applyQuaternion(torsoQuat);
    const torsoFwd = PitStopManager._ikTorsoFwd.set(0, 0, 1).applyQuaternion(torsoQuat);
    const torsoUp = PitStopManager._ikTorsoUp.set(0, 1, 0).applyQuaternion(torsoQuat);

    const pole = PitStopManager._ikPole
      .copy(torsoRight)
      .multiplyScalar(0.85)
      .addScaledVector(torsoFwd, -0.35)
      .addScaledVector(torsoUp, targetWorld.y < 0.45 ? 0.30 : -0.15);

    const sol = solveAnalyticalTwoBoneArm(
      PitStopManager._ikShoulderWorld,
      targetWorld,
      pole,
      arm.l1,
      arm.l2
    );

    // Build target upper-arm world frame (local X = planeNormal, local -Y = upperDir)
    PitStopManager._ikXAxis.set(sol.planeNormal.x, sol.planeNormal.y, sol.planeNormal.z);
    PitStopManager._ikYAxis.set(-sol.upperDir.x, -sol.upperDir.y, -sol.upperDir.z);
    PitStopManager._ikZAxis.crossVectors(PitStopManager._ikXAxis, PitStopManager._ikYAxis).normalize();
    PitStopManager._ikBasisMat.makeBasis(
      PitStopManager._ikXAxis,
      PitStopManager._ikYAxis,
      PitStopManager._ikZAxis
    );
    PitStopManager._ikShoulderWorldQuat
      .setFromRotationMatrix(PitStopManager._ikBasisMat)
      .multiply(arm.restUpperBasisInv);

    // Convert shoulder world quaternion into parent (torso) local space
    if (arm.shoulder.parent) {
      arm.shoulder.parent.getWorldQuaternion(PitStopManager._ikParentWorldQuat);
      PitStopManager._ikInvParentQuat.copy(PitStopManager._ikParentWorldQuat).invert();
      arm.shoulder.quaternion.multiplyQuaternions(
        PitStopManager._ikInvParentQuat,
        PitStopManager._ikShoulderWorldQuat
      );
    } else {
      arm.shoulder.quaternion.copy(PitStopManager._ikShoulderWorldQuat);
    }

    // Align resting GLB forearm axis toward solved forearmDir inside shoulder's new local frame
    PitStopManager._ikInvParentQuat.copy(PitStopManager._ikShoulderWorldQuat).invert();
    PitStopManager._ikLocalForeDir
      .set(sol.forearmDir.x, sol.forearmDir.y, sol.forearmDir.z)
      .applyQuaternion(PitStopManager._ikInvParentQuat)
      .normalize();
    PitStopManager._ikQAim.setFromUnitVectors(arm.restForeDir, PitStopManager._ikLocalForeDir);
    arm.elbow.quaternion.copy(PitStopManager._ikQAim);
  }

  /**
   * Analytical Leg Inverse Kinematics using real leg segment lengths and flat-sole constraint.
   */
  private solveLegIK(leg: LegJoints, pelvisDrop: number, yawSplay: number = 0): void {
    const ik = computeGroundedLegIK(leg.l1, leg.l2, pelvisDrop);
    // Right-handed +Y rotation turns +Z toward +X (left), so left uses +yawSplay and right uses -yawSplay
    leg.hip.rotation.set(ik.hipPitch, yawSplay * (leg.isRight ? -1 : 1), 0);
    leg.knee.rotation.set(ik.kneePitch, 0, 0);
    leg.ankle.rotation.set(ik.anklePitch, 0, 0);
  }

  /**
   * Applies alternating stepping leg gait + subtle torso twist while transitioning between positions,
   * tapering smoothly back to foot-pinned grounded IK at endpoints (`moveBlend = 0` or `1`).
   */
  private applySteppingLocomotion(
    member: PitCrewMember,
    moveBlend: number,
    strideCycles: number,
    basePelvisDrop: number,
    baseTorsoPitch: number,
    yawSplay: number = 0.10,
    torsoYawBias: number = 0
  ): void {
    const l1 = member.leftLeg?.l1 ?? 0.44;
    const l2 = member.leftLeg?.l2 ?? 0.44;
    const stepL = computeSteppingGaitPose(l1, l2, basePelvisDrop, moveBlend, strideCycles, false);
    const stepR = computeSteppingGaitPose(l1, l2, basePelvisDrop, moveBlend, strideCycles, true);
    const drop = basePelvisDrop + stepL.pelvisDropOffset;
    if (member.pelvisGroup) {
      member.pelvisGroup.position.y = this.getSafePelvisY(member, drop);
    }
    if (member.leftLeg) {
      member.leftLeg.hip.rotation.set(stepL.hipPitch, yawSplay, 0);
      member.leftLeg.knee.rotation.set(stepL.kneePitch, 0, 0);
      member.leftLeg.ankle.rotation.set(stepL.anklePitch, 0, 0);
    }
    if (member.rightLeg) {
      member.rightLeg.hip.rotation.set(stepR.hipPitch, -yawSplay, 0);
      member.rightLeg.knee.rotation.set(stepR.kneePitch, 0, 0);
      member.rightLeg.ankle.rotation.set(stepR.anklePitch, 0, 0);
    }
    if (member.torsoGroup) {
      member.torsoGroup.rotation.set(baseTorsoPitch + stepL.torsoPitchOffset, torsoYawBias + stepL.torsoYaw, 0);
    }
  }

  /**
   * Drives the lollipop sign height/angle and locks both operator hands onto the carbon shaft.
   */
  private applyLollipopKinematics(member: PitCrewMember, greenLiftProgress: number): void {
    const lift = Math.max(0, Math.min(1, greenLiftProgress));
    if (this.lollipopSignGroup) {
      this.lollipopSignGroup.rotation.set(-0.68 * lift, 0.22 * lift, 0);
    }
    if (member.torsoGroup) {
      member.torsoGroup.rotation.set(0.06 * (1 - lift) - 0.10 * lift, 0, 0);
    }
    if (member.headGroup) {
      member.headGroup.rotation.set(-0.14 * lift, 0, 0);
    }
    member.group.updateMatrixWorld(true);
    if (
      member.leftArmIK &&
      member.rightArmIK &&
      member.torsoGroup &&
      this.lollipopLeftGrip &&
      this.lollipopRightGrip
    ) {
      member.torsoGroup.getWorldQuaternion(PitStopManager._sTechTorsoQuat);
      this.lollipopLeftGrip.getWorldPosition(PitStopManager._sGripL);
      this.lollipopRightGrip.getWorldPosition(PitStopManager._sGripR);
      this.solveTwoBoneIK(member.leftArmIK, PitStopManager._sGripL, PitStopManager._sTechTorsoQuat);
      this.solveTwoBoneIK(member.rightArmIK, PitStopManager._sGripR, PitStopManager._sTechTorsoQuat);
    }
  }

  /**
   * Drives an articulated trolley jack (cradle lift + lever tilt) and locks both operator
   * hands onto the moving T-handle bar via orthonormal two-bone arm IK.
   */
  private applyJackKinematics(
    member: PitCrewMember,
    liftProgress: number,
    skipLowerBody: boolean = false
  ): void {
    const rig = this.jackRigs.get(member.type);
    const kin = computeJackKinematics(liftProgress);

    if (!skipLowerBody) {
      if (member.pelvisGroup) {
        member.pelvisGroup.position.y = this.getSafePelvisY(member, kin.operatorPelvisDrop);
      }
      if (member.leftLeg && member.rightLeg) {
        this.solveLegIK(member.leftLeg, kin.operatorPelvisDrop, 0.14 * liftProgress);
        this.solveLegIK(member.rightLeg, kin.operatorPelvisDrop, 0.14 * liftProgress);
      }
      if (member.torsoGroup) {
        member.torsoGroup.rotation.set(kin.operatorTorsoPitch, 0, 0);
      }
      if (member.headGroup) {
        member.headGroup.rotation.set(-0.18 * liftProgress, 0, 0);
      }
    }

    if (rig) {
      rig.cradle.position.y = kin.cradleHeightY;
      rig.cradle.rotation.x = kin.cradlePitchX;
      rig.leverPivot.rotation.x = kin.leverAngleX;

      member.group.updateMatrixWorld(true);
      if (member.leftArmIK && member.rightArmIK && member.torsoGroup) {
        member.torsoGroup.getWorldQuaternion(PitStopManager._sTechTorsoQuat);
        rig.leftGrip.getWorldPosition(PitStopManager._sGripL);
        rig.rightGrip.getWorldPosition(PitStopManager._sGripR);
        this.solveTwoBoneIK(member.leftArmIK, PitStopManager._sGripL, PitStopManager._sTechTorsoQuat);
        this.solveTwoBoneIK(member.rightArmIK, PitStopManager._sGripR, PitStopManager._sTechTorsoQuat);
      }
    }
  }

  public isCarAtPitEntry(carPos: { x: number; z: number }, speed: number): boolean {
    if (this.cooldownTimer > 0 || this.phase !== 'none') return false;
    const inEntryCorridor = carPos.x >= -74 && carPos.x <= -45 && carPos.z >= -126.0 && carPos.z <= -112.0;
    return inEntryCorridor && speed > 0.3;
  }

  /**
   * Helper: update tool balancer coiled cable in correct local space without laser streaks across the track
   */
  private updateGunBalancerCable(tech: PitCrewMember, gunWorldPos: THREE.Vector3): void {
    if (tech.balancerCable && tech.balancerHarness) {
      tech.balancerHarness.getWorldPosition(PitStopManager._sHarnessWorld);
      PitStopManager._sTempV1.copy(gunWorldPos).sub(PitStopManager._sHarnessWorld);
      const targetY = PitStopManager._sTempV1.y + 0.12;
      const posAttr = tech.balancerCable.geometry.attributes.position as THREE.BufferAttribute;
      if (
        Math.abs(posAttr.getX(1) - PitStopManager._sTempV1.x) > 0.04 ||
        Math.abs(posAttr.getY(1) - targetY) > 0.04 ||
        Math.abs(posAttr.getZ(1) - PitStopManager._sTempV1.z) > 0.04
      ) {
        posAttr.setXYZ(0, 0, 3.4, 0);
        posAttr.setXYZ(1, PitStopManager._sTempV1.x, targetY, PitStopManager._sTempV1.z);
        posAttr.needsUpdate = true;
      }
    }
  }

  /**
   * Consolidate an entire static group into a minimal number of merged meshes
   */
  private consolidateStaticGroup(group: THREE.Group): THREE.Group {
    group.updateMatrixWorld(true);
    const groupInverse = group.matrixWorld.clone().invert();

    const materialGeos = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const multiMaterialMeshes: THREE.Mesh[] = [];

    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (Array.isArray(obj.material)) {
          // Multi-material mesh (e.g. torso box with 6 face materials)
          const cloneMesh = obj.clone();
          const relMatrix = obj.matrixWorld.clone().premultiply(groupInverse);
          cloneMesh.geometry = obj.geometry.clone().applyMatrix4(relMatrix);
          cloneMesh.position.set(0, 0, 0);
          cloneMesh.rotation.set(0, 0, 0);
          cloneMesh.scale.set(1, 1, 1);
          cloneMesh.matrixAutoUpdate = false;
          cloneMesh.updateMatrix();
          cloneMesh.castShadow = false;
          cloneMesh.receiveShadow = true;
          multiMaterialMeshes.push(cloneMesh);
        } else if (obj.material && obj.geometry && obj.geometry.attributes.position) {
          const mat = obj.material;
          const relMatrix = obj.matrixWorld.clone().premultiply(groupInverse);
          const geo = obj.geometry.clone();
          geo.deleteAttribute('skinIndex');
          geo.deleteAttribute('skinWeight');
          geo.applyMatrix4(relMatrix);
          if (!geo.attributes.normal) {
            geo.computeVertexNormals();
          }

          if (!materialGeos.has(mat)) {
            materialGeos.set(mat, []);
          }
          materialGeos.get(mat)!.push(geo);
        }
      }
    });

    const consolidatedGroup = new THREE.Group();
    consolidatedGroup.position.copy(group.position);
    consolidatedGroup.rotation.copy(group.rotation);

    for (const [mat, geos] of materialGeos.entries()) {
      try {
        const merged = safeMergeBufferGeometries(geos, false);
        if (merged) {
          const mergedMesh = new THREE.Mesh(merged, mat);
          mergedMesh.castShadow = false;
          mergedMesh.receiveShadow = true;
          mergedMesh.matrixAutoUpdate = false;
          mergedMesh.updateMatrix();
          consolidatedGroup.add(mergedMesh);
        }
      } catch {
        for (const g of geos) {
          const m = new THREE.Mesh(g, mat);
          m.castShadow = false;
          m.receiveShadow = true;
          m.matrixAutoUpdate = false;
          consolidatedGroup.add(m);
        }
      }
      // Critical cleanup: dispose cloned input geometries to prevent VRAM and heap retention
      for (let i = 0; i < geos.length; i++) {
        geos[i].dispose();
      }
    }

    for (const mm of multiMaterialMeshes) {
      consolidatedGroup.add(mm);
    }

    return consolidatedGroup;
  }

  /**
   * Evaluates the C2 Quintic Hermite Spline at distance x along pit lane
   * Returns exact target Z, first spatial derivative (zPrime), and second spatial derivative (zDoublePrime)
   * 100% Zero Heap Allocation - mathematical determinism
   */
  public evaluateEntryTrajectory(x: number): { targetZ: number; zPrime: number; zDoublePrime: number } {
    const useMid = this.trajHasMid && x < this.trajMid.x;
    const xA = useMid ? this.trajP0.x : (this.trajHasMid ? this.trajMid.x : this.trajP0.x);
    const xB = useMid ? this.trajMid.x : this.trajEnd.x;
    const zA = useMid ? this.trajP0.z : (this.trajHasMid ? this.trajMid.z : this.trajP0.z);
    const zB = useMid ? this.trajMid.z : this.trajEnd.z;
    const zPrimeA = useMid ? this.trajP0.zPrime : (this.trajHasMid ? this.trajMid.zPrime : this.trajP0.zPrime);
    const zPrimeB = useMid ? this.trajMid.zPrime : this.trajEnd.zPrime;

    const L = Math.max(1.0, xB - xA);
    const progress = Math.max(0, Math.min(1.0, (x - xA) / L));
    const c = progress;

    const c2 = c * c;
    const c3 = c2 * c;
    const c4 = c3 * c;
    const c5 = c4 * c;

    // Quintic Hermite basis polynomials (C2 continuous: zero jerk at endpoints)
    const h0 = 1 - 10 * c3 + 15 * c4 - 6 * c5;
    const h1 = 10 * c3 - 15 * c4 + 6 * c5;
    const h2 = c - 6 * c3 + 8 * c4 - 3 * c5;
    const h3 = -4 * c3 + 7 * c4 - 3 * c5;

    const MA = L * zPrimeA;
    const MB = L * zPrimeB;

    let targetZ = zA * h0 + zB * h1 + MA * h2 + MB * h3;

    // Pit Wall Hard Physical Clearance Barrier:
    // When past the wall start (x >= -49.0), ensure target is strictly >= -119.8 (1.7m clear of pit wall at z = -121.5)
    if (x >= -49.0) {
      targetZ = Math.max(-119.8, targetZ);
    }

    const h0Prime = -30 * c2 + 60 * c3 - 30 * c4;
    const h1Prime = 30 * c2 - 60 * c3 + 30 * c4;
    const h2Prime = 1 - 18 * c2 + 32 * c3 - 15 * c4;
    const h3Prime = -12 * c2 + 28 * c3 - 15 * c4;

    const zPrime = (zA * h0Prime + zB * h1Prime + MA * h2Prime + MB * h3Prime) / L;

    const h0Second = -60 * c + 180 * c2 - 120 * c3;
    const h1Second = 60 * c - 180 * c2 + 120 * c3;
    const h2Second = -36 * c + 96 * c2 - 60 * c3;
    const h3Second = -24 * c + 84 * c2 - 60 * c3;

    const zDoublePrime = (zA * h0Second + zB * h1Second + MA * h2Second + MB * h3Second) / (L * L);

    return { targetZ, zPrime, zDoublePrime };
  }

  public startPitEntryAutopilot(physics: VehiclePhysics, audio?: EngineSound): void {
    if (this.phase !== 'none' || this.cooldownTimer > 0) return;

    this.dockStartPos = {
      x: physics.position.x,
      z: physics.position.z,
      yaw: physics.yaw,
    };

    // Initialize C2 Quintic Spline Entry Trajectory from car's exact entry state
    this.trajP0.x = physics.position.x;
    this.trajP0.z = physics.position.z;

    // Calculate forward heading tangent
    const forwardX = Math.sin(physics.yaw);
    const forwardZ = Math.cos(physics.yaw);
    let initialZPrime = 0;
    if (forwardX > 0.15) {
      initialZPrime = forwardZ / forwardX;
    }
    // Clamped tangent ensures smooth non-violent entry curve
    this.trajP0.zPrime = THREE.MathUtils.clamp(initialZPrime, -0.65, 0.65);

    this.trajEnd.x = this.pitBoxPosition.x;
    this.trajEnd.z = this.pitBoxPosition.z;
    this.trajEnd.zPrime = 0;

    if (this.activeCircuitId === 'singapore_marina') {
      this.trajHasMid = false;
      this.trajB0.set(physics.position.x, 0, physics.position.z);
      this.trajB3.copy(this.pitBoxPosition);
      const d = Math.max(1.5, this.trajB0.distanceTo(this.trajB3));
      this.trajParamU = 0;

      const carFwdX = Math.sin(physics.yaw);
      const carFwdZ = Math.cos(physics.yaw);
      this.trajB1.set(this.trajB0.x + carFwdX * (d * 0.35), 0, this.trajB0.z + carFwdZ * (d * 0.35));

      const pitFwdX = Math.sin(this.pitBoxYaw);
      const pitFwdZ = Math.cos(this.pitBoxYaw);
      this.trajB2.set(this.trajB3.x - pitFwdX * (d * 0.35), 0, this.trajB3.z - pitFwdZ * (d * 0.35));

      // Compute accurate sampled cubic Bezier arc length so u stays calibrated on curved entries
      let curveLen = 0;
      let prevX = this.trajB0.x;
      let prevZ = this.trajB0.z;
      for (let s = 1; s <= 8; s++) {
        const su = s / 8;
        const si = 1 - su;
        const sx =
          si * si * si * this.trajB0.x +
          3 * si * si * su * this.trajB1.x +
          3 * si * su * su * this.trajB2.x +
          su * su * su * this.trajB3.x;
        const sz =
          si * si * si * this.trajB0.z +
          3 * si * si * su * this.trajB1.z +
          3 * si * su * su * this.trajB2.z +
          su * su * su * this.trajB3.z;
        curveLen += Math.hypot(sx - prevX, sz - prevZ);
        prevX = sx;
        prevZ = sz;
      }
      this.trajParamDist = Math.max(d, curveLen);
    } else {
      if (this.trajP0.x < -38.0) {
        // Approach from pit entry lane: guide to safe center lane (Z = -114.5) >7m clear of pit wall
        const midX = Math.min(-36.0, this.trajP0.x + Math.max(10.0, (-36.0 - this.trajP0.x) * 0.72));
        this.trajMid.x = midX;
        this.trajMid.z = -114.5;
        this.trajMid.zPrime = 0;
        this.trajHasMid = true;
      } else {
        // Approaching when already past -38.0: seamless single-curve blend directly into pit box
        this.trajHasMid = false;
      }
    }

    this.greenLightAlertTimer = 0;

    const healthDamage = (100 - physics.damage.overallHealth) / 100;
    const engineDamage = (100 - physics.damage.engineHealth) / 100;
    const crumpleDamage = Math.max(physics.damage.frontCrumple, physics.damage.rearCrumple);
    const suspDamage = (200 - (physics.damage.suspensionLeft + physics.damage.suspensionRight)) / 200;

    const avgDamage = Math.max(0, Math.min(1.0, (healthDamage * 0.4 + engineDamage * 0.3 + crumpleDamage * 0.2 + suspDamage * 0.1)));
    this.initialDamageFraction = avgDamage;

    const repairEst = computePitRepairEstimate({
      overallHealth: physics.damage.overallHealth,
      engineHealth: physics.damage.engineHealth,
      frontCrumple: physics.damage.frontCrumple,
      rearCrumple: physics.damage.rearCrumple,
      frontWingLeftDamage: physics.damage.frontWingLeftDamage,
      frontWingRightDamage: physics.damage.frontWingRightDamage,
      frontWingLeftDetached: physics.damage.frontWingLeftDetached,
      frontWingRightDetached: physics.damage.frontWingRightDetached,
      rearWingLeftDetached: physics.damage.rearWingLeftDetached,
      rearWingRightDetached: physics.damage.rearWingRightDetached,
      drsFlapBroken: physics.damage.drsFlapBroken,
      wingDamageAmount: physics.damage.wingDamageAmount,
    });
    this.pitInitialDamage = {
      overallHealth: physics.damage.overallHealth,
      engineHealth: physics.damage.engineHealth,
      suspensionLeft: physics.damage.suspensionLeft,
      suspensionRight: physics.damage.suspensionRight,
      frontCrumple: physics.damage.frontCrumple,
      rearCrumple: physics.damage.rearCrumple,
      frontWingLeftDamage: physics.damage.frontWingLeftDamage || 0,
      frontWingRightDamage: physics.damage.frontWingRightDamage || 0,
      wingDamageAmount: physics.damage.wingDamageAmount || 0,
      camberFL: physics.damage.suspensionCamberFL || 0,
      camberFR: physics.damage.suspensionCamberFR || 0,
      camberRL: physics.damage.suspensionCamberRL || 0,
      camberRR: physics.damage.suspensionCamberRR || 0,
      coolantLeak: physics.damage.coolantLeakIntensity || 0,
      oilLeak: physics.damage.oilLeakIntensity || 0,
      endplateRightDetached: Boolean(physics.damage.endplateRightDetached),
    };
    this.pitNeedsFrontWingSwap = repairEst.hasFrontWingSwap;
    this.pitNeedsRearWingRepair = repairEst.hasRearWingRepair;
    this.pitNeedsBodyworkRepair = repairEst.hasBodyworkPatch || avgDamage > 0.05;
    this.hasAppliedFrontWingDetach = false;
    this.hasAppliedFrontWingRefit = false;
    this.hasAppliedRearDrsDetach = false;
    this.hasAppliedRearWingRefit = false;
    this.hasFinalizedRepairInJacksDown = false;
    this.hasTintedAeroProps = false;

    this.repairExtraDuration = repairEst.extraSeconds;
    this.repairSummaryLabel = repairEst.hasFrontWingSwap
      ? ` · CAMBIO ALERÓN +${repairEst.extraSeconds.toFixed(1)}s`
      : repairEst.extraSeconds > 0
        ? ` · REPARACIÓN +${repairEst.extraSeconds.toFixed(1)}s`
        : ' · EQUIPO LISTO';

    // Pit Stop Readiness Evaluation at exact pit entry line crossing (unified across all circuits):
    this.hasCrossedPitEntryLine = false;
    this.evaluatePitLineCrossing(this.isBoxNotified);

    this.elapsedTime = 0;
    this.repairProgress = 0;
    this.phase = 'entry_autopilot';
    this.group.visible = true;
    this.hasTriggeredJackUpSound = false;
    this.hasTriggeredJackDownSound = false;
    this.pendingCameraTrauma = 0;
    this.gunBurstWheelCursor = 0;
    this.sparkWheelCursor = 0;
    this.hasTriggeredChime = false;
    this.hasTriggeredRadioEntry = true;
    this.hasTriggeredRadioTyres = false;
    this.hasTriggeredRadioExit = false;
    this.hasAppliedNewTireVisualsToCar = false;
    this.carElevatedY = 0;

    this.resetWheelProps();
    if (this.spareFrontWingGroup) this.spareFrontWingGroup.visible = false;
    if (this.damagedFrontWingGroup) this.damagedFrontWingGroup.visible = false;
    if (this.spareDrsFlapGroup) this.spareDrsFlapGroup.visible = false;
    if (this.damagedDrsFlapGroup) this.damagedDrsFlapGroup.visible = false;
    if (this.drsToolMesh) this.drsToolMesh.visible = false;
    this.lastDrsSparkTime = 0;
    this.jackRigs.forEach((rig) => {
      rig.cradle.position.y = JACK_DIMENSIONS.cradleBaseY;
      rig.cradle.rotation.x = 0;
      rig.leverPivot.rotation.x = -JACK_DIMENSIONS.restLeverBackRad;
    });

    this.radioMessage = 'ENTRADA A BOXES · LIMITADOR 60 KM/H ACTIVADO';
    if (audio) {
      audio.triggerPitRadio('box');
    }

    this.updateSpareTireVisuals(this.nextTireCompound);
    const oldConfig = TIRE_COMPOUNDS[physics.tireCompound] || TIRE_COMPOUNDS.soft;
    if (this.dismountedPzeroStripeMat) {
      this.dismountedPzeroStripeMat.color.setHex(oldConfig.stripeColorHex);
      this.dismountedPzeroStripeMat.needsUpdate = true;
    }

    if (this.lollipopDiscMat) {
      this.lollipopDiscMat.color.setHex(0xdc2626);
      this.lollipopDiscMat.emissive.setHex(0xef4444);
    }
    if (this.lollipopSignGroup) {
      this.lollipopSignGroup.rotation.y = 0;
      this.lollipopSignGroup.rotation.x = 0;
    }
  }

  public startPitStop(physics: VehiclePhysics, audio?: EngineSound): void {
    // Forward seamlessly to startPitEntryAutopilot to prevent abrupt snap / cut on entry
    this.startPitEntryAutopilot(physics, audio);
  }

  /**
   * Synchronize all spare wheel props, thermal cradles and LEDs to the target compound color
   * Ensures the spare tires that mechanics handle immediately match the chosen compound.
   */
  public updateSpareTireVisuals(compound: TireCompoundType): void {
    this.nextTireCompound = compound;
    const nextConfig = TIRE_COMPOUNDS[compound] || TIRE_COMPOUNDS.soft;

    if (this.freshPzeroStripeMat) {
      this.freshPzeroStripeMat.color.setHex(nextConfig.stripeColorHex);
      this.freshPzeroStripeMat.emissive.setHex(nextConfig.stripeColorHex);
      this.freshPzeroStripeMat.emissiveIntensity = 0.35;
      this.freshPzeroStripeMat.needsUpdate = true;
    }

    for (let i = 0; i < this.spareStripeMeshes.length; i++) {
      const ringMesh = this.spareStripeMeshes[i];
      const mat = ringMesh.material as THREE.MeshStandardMaterial;
      if (mat) {
        mat.color.setHex(nextConfig.stripeColorHex);
        mat.emissive.setHex(nextConfig.stripeColorHex);
        mat.emissiveIntensity = 0.35;
        mat.needsUpdate = true;
      }
    }

    for (let i = 0; i < this.spareLedMaterials.length; i++) {
      this.spareLedMaterials[i].color.setHex(nextConfig.stripeColorHex);
      this.spareLedMaterials[i].needsUpdate = true;
    }
  }

  public setNextTireCompound(compound: TireCompoundType): void {
    this.updateSpareTireVisuals(compound);
  }

  /**
   * Main Pit Stop Frame Update: Coreographed Multi-Stage 4-Wheel Mechanical Simulation
   */
  public update(
    dt: number,
    physics: VehiclePhysics,
    carModel: CarModel,
    particles: ParticleSystem,
    audio: EngineSound,
    inputs?: CarInputs
  ): void {
    if (this.cooldownTimer > 0) {
      this.cooldownTimer = Math.max(0, this.cooldownTimer - dt);
    }
    if (this.greenLightAlertTimer > 0) {
      this.greenLightAlertTimer = Math.max(0, this.greenLightAlertTimer - dt);
    }

    // Always update dynamic rival pit crew physics & limb animations every frame
    this.updateRivalMechanics(dt, particles);

    if (this.phase === 'none') {
      if (this.greenLightAlertTimer <= 0) {
        this.radioMessage = null;
      }
      if (this.lastDisplayBoardPhase !== 'none') {
        this.updateDisplayBoard();
        this.lastDisplayBoardPhase = 'none';
        if (this.staticStandbyCrewGroup) {
          this.staticStandbyCrewGroup.visible = true;
          for (let i = 0; i < this.crewMembers.length; i++) {
            this.crewMembers[i].proceduralBody.visible = false;
          }
        }
      }
      this.group.visible = true;
      return;
    }

    // Active pit servicing in progress (phase !== 'none'): activate individual articulated mechanics
    if (this.staticStandbyCrewGroup && this.staticStandbyCrewGroup.visible) {
      this.staticStandbyCrewGroup.visible = false;
      for (let i = 0; i < this.crewMembers.length; i++) {
        this.crewMembers[i].proceduralBody.visible = true;
      }
    }
    this.group.visible = true;
    this.lastDisplayBoardPhase = this.phase;

    // =========================================================================
    // STAGE 0: FLUID ENTRY AUTOPILOT (Smooth Kinematic Steering & Safe Corridor Guidance)
    // =========================================================================
    if (this.phase === 'entry_autopilot') {
      this.elapsedTime += dt;
      const frame = this.getPitBoxFrame();
      const approach = computePitApproachStep(frame, physics.position, physics.speed, dt);
      const pitLimitSpeed = 16.67; // 60 km/h FIA speed limit

      if (this.activeCircuitId === 'singapore_marina') {
        if (!this.hasCrossedPitEntryLine) {
          this.evaluatePitLineCrossing(this.isBoxNotified);
        }

        physics.lateralSpeed = 0;
        physics.angularVelocity = 0;

        const wheelDelta = (physics.speed / 0.33) * dt;
        for (let w = 0; w < 4; w++) {
          physics.wheelRotations[w] += wheelDelta;
        }
        physics.prevPosition.x = physics.position.x;
        physics.prevPosition.y = physics.position.y;
        physics.prevPosition.z = physics.position.z;
        physics.prevYaw = physics.yaw;

        const distToStop = Math.hypot(this.pitBoxPosition.x - physics.position.x, this.pitBoxPosition.z - physics.position.z);
        const prevSpeed = physics.speed;
        physics.speed = approach.targetSpeed;
        if (inputs) inputs.brake = approach.targetSpeed < prevSpeed - 0.1 || approach.remainingFwd < 10.0 ? 1.0 : 0.0;
        physics.gear = physics.speed > 10 ? 2 : 1;
        physics.rpm = (approach.remainingFwd > 10.0 ? 1200 : 1000) + (physics.speed / pitLimitSpeed) * 2400;

        // Jack & lollipop operators step smoothly into service marks without 1-frame snap on stop
        if (distToStop < 6.5) {
          const stepT = Math.max(0, Math.min(1.0, (6.5 - distToStop) / 6.05));
          const fj = this.crewByRole.get('front_jack');
          if (fj) {
            fj.group.position.lerpVectors(fj.standbyPos, fj.servicePos, stepT);
            fj.group.rotation.y = fj.baseRotY;
            this.applyJackKinematics(fj, 0);
            this.applySteppingLocomotion(fj, stepT, 1.5, 0, 0.04, 0.08);
          }
          const rj = this.crewByRole.get('rear_jack');
          if (rj) {
            rj.group.position.lerpVectors(rj.standbyPos, rj.servicePos, stepT);
            rj.group.rotation.y = rj.baseRotY;
            this.applyJackKinematics(rj, 0);
            this.applySteppingLocomotion(rj, stepT, 1.5, 0, 0.04, 0.08);
          }
          const lp = this.crewByRole.get('lollipop');
          if (lp) {
            lp.group.position.lerpVectors(lp.standbyPos, lp.servicePos, stepT);
            lp.group.rotation.y = lp.baseRotY;
            this.applyLollipopKinematics(lp, 0);
          }
        }

        const du = (Math.max(0.6, physics.speed) * dt) / Math.max(0.5, this.trajParamDist);
        this.trajParamU = Math.min(1.0, this.trajParamU + du);
        const u = this.trajParamU;
        const invU = 1.0 - u;
        const invU2 = invU * invU;
        const u2 = u * u;

        const px = invU2 * invU * this.trajB0.x + 3 * invU2 * u * this.trajB1.x + 3 * invU * u2 * this.trajB2.x + u2 * u * this.trajB3.x;
        const pz = invU2 * invU * this.trajB0.z + 3 * invU2 * u * this.trajB1.z + 3 * invU * u2 * this.trajB2.z + u2 * u * this.trajB3.z;

        const tangX = 3 * invU2 * (this.trajB1.x - this.trajB0.x) + 6 * invU * u * (this.trajB2.x - this.trajB1.x) + 3 * u2 * (this.trajB3.x - this.trajB2.x);
        const tangZ = 3 * invU2 * (this.trajB1.z - this.trajB0.z) + 6 * invU * u * (this.trajB2.z - this.trajB1.z) + 3 * u2 * (this.trajB3.z - this.trajB2.z);
        const targetYaw = (Math.hypot(tangX, tangZ) > 0.01) ? Math.atan2(tangX, tangZ) : this.pitBoxYaw;

        physics.position.x = px;
        physics.position.z = pz;
        physics.yaw = getNearestAngle(physics.yaw, targetYaw);
        physics.visualSteerAngle = THREE.MathUtils.damp(physics.visualSteerAngle, 0, 12.0, dt);
        physics.steerAngle = 0;

        if (u >= 0.992 || approach.shouldStop) {
          physics.position.x = this.pitBoxPosition.x;
          physics.position.z = this.pitBoxPosition.z;
          physics.yaw = getNearestAngle(physics.yaw, this.pitBoxYaw);
          physics.speed = 0;
          physics.visualSteerAngle = 0;
          physics.steerAngle = 0;
          physics.rpm = 1000;
          physics.gear = 1;
          physics.isLockedInPit = true;
          physics.prevPosition.x = physics.position.x;
          physics.prevPosition.y = physics.position.y;
          physics.prevPosition.z = physics.position.z;
          physics.prevYaw = physics.yaw;

          this.phase = 'jacks_up';
          this.elapsedTime = 0.5;
        }
        return;
      }

      if (!this.hasCrossedPitEntryLine) {
        this.evaluatePitLineCrossing(this.isBoxNotified);
      }

      physics.lateralSpeed = 0;
      physics.angularVelocity = 0;

      // Wheel rotation proportional to forward motion
      const wheelDelta = (physics.speed / 0.33) * dt;
      for (let w = 0; w < 4; w++) {
        physics.wheelRotations[w] += wheelDelta;
      }
      physics.prevPosition.x = physics.position.x;
      physics.prevPosition.y = physics.position.y;
      physics.prevPosition.z = physics.position.z;
      physics.prevYaw = physics.yaw;

      // Evaluate C2 Quintic Spline Trajectory (Continuous, zero teleportation cuts)
      const { targetZ, zPrime, zDoublePrime } = this.evaluateEntryTrajectory(physics.position.x);

      const trajTheta = Math.atan(zPrime);
      const curvature = zDoublePrime / Math.pow(1.0 + zPrime * zPrime, 1.5);
      // Realistic Ackermann wheel steering proportional to path curvature
      const targetSteer = THREE.MathUtils.clamp(-3.6 * curvature, -0.42, 0.42);

      const distToStop = Math.hypot(this.pitBoxPosition.x - physics.position.x, this.pitBoxPosition.z - physics.position.z);
      const prevSpeed = physics.speed;
      physics.speed = approach.targetSpeed;
      if (inputs) inputs.brake = approach.targetSpeed < prevSpeed - 0.1 || approach.remainingFwd < 10.0 ? 1.0 : 0.0;
      physics.gear = physics.speed > 10 ? 2 : 1;
      physics.rpm = (approach.remainingFwd > 10.0 ? 1200 : 1000) + (physics.speed / pitLimitSpeed) * 2400;

      // Jack & lollipop operators roll cleanly into servicePos with stepping gait
      if (distToStop < 6.5) {
        const stepT = Math.max(0, Math.min(1.0, (6.5 - distToStop) / 6.05));
        const fj = this.crewByRole.get('front_jack');
        if (fj) {
          fj.group.position.lerpVectors(fj.standbyPos, fj.servicePos, stepT);
          fj.group.rotation.y = fj.baseRotY;
          this.applyJackKinematics(fj, 0);
          this.applySteppingLocomotion(fj, stepT, 1.5, 0, 0.04, 0.08);
        }
        const rj = this.crewByRole.get('rear_jack');
        if (rj) {
          rj.group.position.lerpVectors(rj.standbyPos, rj.servicePos, stepT);
          rj.group.rotation.y = rj.baseRotY;
          this.applyJackKinematics(rj, 0);
          this.applySteppingLocomotion(rj, stepT, 1.5, 0, 0.04, 0.08);
        }
        const lp = this.crewByRole.get('lollipop');
        if (lp) {
          lp.group.position.lerpVectors(lp.standbyPos, lp.servicePos, stepT);
          lp.group.rotation.y = lp.baseRotY;
          this.applyLollipopKinematics(lp, 0);
        }
      }

      if (approach.shouldStop) {
        physics.position.x = this.pitBoxPosition.x;
        physics.position.z = this.pitBoxPosition.z;
        physics.yaw = getNearestAngle(physics.yaw, this.pitBoxYaw);
        physics.speed = 0;
        physics.visualSteerAngle = 0;
        physics.steerAngle = 0;
        physics.rpm = 1000;
        physics.gear = 1;
        physics.isLockedInPit = true;
        physics.prevPosition.x = physics.position.x;
        physics.prevPosition.y = physics.position.y;
        physics.prevPosition.z = physics.position.z;
        physics.prevYaw = physics.yaw;

        this.phase = 'jacks_up';
        this.elapsedTime = 0.5;
        return;
      }

      // Kinematic wheel steering and chassis yaw alignment (Ackermann steering - avoids feeling of floating!)
      const targetYaw = getNearestAngle(physics.yaw, (Math.PI / 2) - trajTheta);
      physics.yaw = THREE.MathUtils.damp(physics.yaw, targetYaw, 16.0, dt);
      physics.visualSteerAngle = THREE.MathUtils.damp(physics.visualSteerAngle, targetSteer, 14.0, dt);
      physics.steerAngle = physics.visualSteerAngle;

      // Realistic chassis suspension roll and pitch under turning & braking
      physics.roll = THREE.MathUtils.damp(physics.roll, -physics.visualSteerAngle * 0.07, 8.0, dt);
      physics.pitch = THREE.MathUtils.damp(physics.pitch, (inputs?.brake || 0) * 0.03, 8.0, dt);

      // Tangential physical advance clamped strictly before pitBoxPosition.x so overshoot is impossible
      const rawDX = physics.speed * Math.cos(trajTheta) * dt;
      const dX = Math.min(rawDX, Math.max(0, this.pitBoxPosition.x - physics.position.x));
      physics.position.x += dX;
      const latDampRate = approach.remainingFwd < 4.0 ? 28.0 : 20.0;
      physics.position.z = THREE.MathUtils.damp(physics.position.z, targetZ, latDampRate, dt);

      // Pit Wall Hard Physical Clearance Barrier:
      // When along pit wall (x >= -49.0), strictly guarantee vehicle never clips wall (wall is at z = -121.5)
      if (physics.position.x >= -49.0) {
        physics.position.z = Math.max(-119.8, physics.position.z);
      }

      return;
    }

    this.elapsedTime += dt;
    const t = this.elapsedTime;
    const total = Math.max(1, this.totalDuration);
    this.repairProgress = Math.min(1.0, t / total);

    // Subtle sway of hanging pneumatic hoses
    this.airHoses.forEach((hose, idx) => {
      hose.rotation.z = Math.sin(t * 3.5 + idx) * 0.05;
      hose.rotation.x = Math.cos(t * 3.0 + idx) * 0.03;
    });

    // =========================================================================
    // STAGE 1: DOCKING (0.0s - 0.5s)
    // =========================================================================
    if (t < this.dockDuration) {
      this.phase = 'docking';
      const dockT = Math.min(1.0, t / this.dockDuration);
      const easeDock = Math.sin(dockT * Math.PI * 0.5);

      physics.position.x = THREE.MathUtils.lerp(this.dockStartPos.x, this.pitBoxPosition.x, easeDock);
      physics.position.z = THREE.MathUtils.lerp(this.dockStartPos.z, this.pitBoxPosition.z, easeDock);
      physics.prevPosition.x = physics.position.x;
      physics.prevPosition.y = physics.position.y;
      physics.prevPosition.z = physics.position.z;

      const targetYaw = getNearestAngle(this.dockStartPos.yaw, this.pitBoxYaw);
      physics.yaw = THREE.MathUtils.lerp(this.dockStartPos.yaw, targetYaw, easeDock);
      physics.prevYaw = physics.yaw;

      physics.speed *= 0.80;
      physics.lateralSpeed = 0;
      physics.angularVelocity = 0;
      physics.pitch = THREE.MathUtils.lerp(physics.pitch, 0, 0.25);
      physics.roll = THREE.MathUtils.lerp(physics.roll, 0, 0.25);
      physics.isLockedInPit = true;

      if (!this.hasTriggeredRadioEntry) {
        this.radioMessage = 'BOX, BOX, BOX! STOP CONFIRMADO';
        audio.triggerPitRadio('box');
        this.hasTriggeredRadioEntry = true;
      }

      // Keep jack operators cleanly at servicePos (entry_autopilot already glided them to 1.0!)
      const fjDock = this.crewByRole.get('front_jack');
      if (fjDock) {
        fjDock.group.position.copy(fjDock.servicePos);
        fjDock.group.rotation.y = fjDock.baseRotY;
        this.applyJackKinematics(fjDock, 0);
      }
      const rjDock = this.crewByRole.get('rear_jack');
      if (rjDock) {
        rjDock.group.position.copy(rjDock.servicePos);
        rjDock.group.rotation.y = rjDock.baseRotY;
        this.applyJackKinematics(rjDock, 0);
      }
      const lpDock = this.crewByRole.get('lollipop');
      if (lpDock) {
        lpDock.group.position.lerpVectors(lpDock.standbyPos, lpDock.servicePos, easeDock);
        lpDock.group.rotation.y = lpDock.baseRotY;
        this.applyLollipopKinematics(lpDock, 0);
      }
    }
    // =========================================================================
    // STAGE 2: HYDRAULIC AIR JACKS ELEVATION (0.5s - 1.0s)
    // =========================================================================
    else if (t < 1.0) {
      this.phase = 'jacks_up';
      physics.position.x = this.pitBoxPosition.x;
      physics.position.z = this.pitBoxPosition.z;
      physics.prevPosition.x = this.pitBoxPosition.x;
      physics.prevPosition.y = physics.position.y;
      physics.prevPosition.z = this.pitBoxPosition.z;
      physics.yaw = getNearestAngle(physics.yaw, this.pitBoxYaw);
      physics.prevYaw = physics.yaw;
      physics.speed = 0;
      physics.isLockedInPit = true;

      if (!this.hasTriggeredJackUpSound) {
        audio.triggerPneumaticJack(true);
        this.hasTriggeredJackUpSound = true;
        this.pendingCameraTrauma = Math.min(1.0, this.pendingCameraTrauma + 0.22);
        const fwd = PitStopManager._sForwardDir.set(Math.sin(this.pitBoxYaw), 0, Math.cos(this.pitBoxYaw));
        PitStopManager._sTempV1.copy(this.pitBoxPosition).addScaledVector(fwd, 2.4);
        PitStopManager._sTempV1.y = 0.12;
        particles.emitPneumaticBlast(PitStopManager._sTempV1, PitStopManager._sTempV2.set(0, 0.8, 0), 6);
        PitStopManager._sTempV1.copy(this.pitBoxPosition).addScaledVector(fwd, -2.4);
        PitStopManager._sTempV1.y = 0.12;
        particles.emitPneumaticBlast(PitStopManager._sTempV1, PitStopManager._sTempV2.set(0, 0.8, 0), 6);
      }

      const liftT = (t - 0.5) / 0.5;
      // High-pressure lift to 0.20m
      this.carElevatedY = Math.sin(liftT * Math.PI * 0.5) * 0.20;

      // Articulated trolley jacks push lever down while raising nose & rear crash structure
      const fj = this.crewByRole.get('front_jack');
      if (fj) {
        fj.group.position.copy(fj.servicePos);
        fj.group.position.y = 0;
        fj.group.rotation.y = fj.baseRotY;
        this.applyJackKinematics(fj, liftT);
      }
      const rj = this.crewByRole.get('rear_jack');
      if (rj) {
        rj.group.position.copy(rj.servicePos);
        rj.group.position.y = 0;
        rj.group.rotation.y = rj.baseRotY;
        this.applyJackKinematics(rj, liftT);
      }
      const lpUp = this.crewByRole.get('lollipop');
      if (lpUp) {
        lpUp.group.position.copy(lpUp.servicePos);
        lpUp.group.rotation.y = lpUp.baseRotY;
        this.applyLollipopKinematics(lpUp, 0);
      }
    }
    // =========================================================================
    // STAGE 3: FULL COMPONENT SERVICE & PHYSICAL 4-WHEEL TIRE SWAP (1.0s to total - 0.6s)
    // =========================================================================
    else if (t < total - 0.6) {
      this.phase = 'servicing';
      this.carElevatedY = 0.20;
      physics.position.x = this.pitBoxPosition.x;
      physics.position.z = this.pitBoxPosition.z;
      physics.prevPosition.x = this.pitBoxPosition.x;
      physics.prevPosition.y = physics.position.y;
      physics.prevPosition.z = this.pitBoxPosition.z;
      physics.yaw = getNearestAngle(physics.yaw, this.pitBoxYaw);
      physics.prevYaw = physics.yaw;
      physics.speed = 0;
      physics.isLockedInPit = true;

      const serviceDuration = Math.max(0.5, (total - 0.6) - 1.0);
      const serviceT = Math.max(0, Math.min(1.0, (t - 1.0) / serviceDuration));
      // Decoupled real-time clock for the 4 tyre crews so they finish in real F1 speed (~2.8–3.1s) even during wing swaps
      const tyreClock = Math.max(0, Math.min(1.0, (t - 1.0) / Math.max(2.4, Math.min(serviceDuration, this.tyreServiceDuration))));
      const toolDamp = 1.0 - Math.exp(-16.0 * dt);

      if (!this.hasTintedAeroProps) {
        this.tintAeroSwapProps(carModel);
        this.hasTintedAeroProps = true;
      }

      const targetComp = this.nextTireCompound || physics.tireCompound;

      if (!this.hasTriggeredRadioTyres) {
        const compConfig = TIRE_COMPOUNDS[targetComp] || TIRE_COMPOUNDS.soft;
        const oldCompConfig = TIRE_COMPOUNDS[physics.tireCompound] || TIRE_COMPOUNDS.soft;
        this.updateSpareTireVisuals(targetComp);
        if (this.dismountedPzeroStripeMat) {
          this.dismountedPzeroStripeMat.color.setHex(oldCompConfig.stripeColorHex);
          this.dismountedPzeroStripeMat.needsUpdate = true;
        }
        carModel.setTireCompoundVisuals(physics.tireCompound);
        this.hasAppliedNewTireVisualsToCar = false;

        this.radioMessage = `PISTOLAS ACTIVADAS · CAMBIO COMPLETO A ${compConfig.name.toUpperCase()} NUEVOS`;
        audio.triggerPitRadio('tyres');
        this.hasTriggeredRadioTyres = true;
      }

      const areOldWheelsDismounted = this.isPreparedPitStop ? (tyreClock >= 0.22) : (tyreClock >= 0.70);
      if (areOldWheelsDismounted && !this.hasAppliedNewTireVisualsToCar) {
        carModel.setTireCompoundVisuals(targetComp);
        this.hasAppliedNewTireVisualsToCar = true;
      }

      // Real-time progressive thermal dissipation on ventilated carbon ceramic discs
      const brakeGlow = Math.max(0.15, 1.0 - serviceT * 0.80);
      carModel.setBrakeDiscThermalGlow(brakeGlow);

      const spindlePos = PitStopManager._sSpindlePos;
      const axleOutDir = PitStopManager._sAxleOutDir;
      const hubQuat = PitStopManager._sHubQuat;
      const gripL = PitStopManager._sGripL;
      const gripR = PitStopManager._sGripR;
      const p0 = PitStopManager._sP0;
      const p1 = PitStopManager._sP1;
      const p2 = PitStopManager._sP2;
      const p3 = PitStopManager._sP3;
      const wheelInterpolatedPos = PitStopManager._sWheelInterpPos;
      const techTorsoQuat = PitStopManager._sTechTorsoQuat;

      const frame = this.getPitBoxFrame();
      const carFwd = PitStopManager._sCarFwd.set(frame.forward.x, 0, frame.forward.z);
      const carSideL = PitStopManager._sCarSideL.set(frame.sideL.x, 0, frame.sideL.z);
      const yawRotQuat = PitStopManager._sYawRotQuat.setFromAxisAngle(PitStopManager._sUnitY, this.pitBoxYaw);

      const sampleGunGrips = (
        tech: PitCrewMember,
        gunTipPos: THREE.Vector3,
        outDir: THREE.Vector3,
        rightOff: number
      ): void => {
        const rg = tech.toolMesh?.userData?.rightGrip as THREE.Object3D | undefined;
        const lg = tech.toolMesh?.userData?.leftGrip as THREE.Object3D | undefined;
        if (tech.toolMesh && rg && lg) {
          tech.toolMesh.updateMatrixWorld(true);
          rg.getWorldPosition(gripR);
          lg.getWorldPosition(gripL);
        } else {
          gripR.copy(gunTipPos).addScaledVector(outDir, 0.08).addScaledVector(carFwd, -0.05 * rightOff);
          gripR.y -= 0.06;
          gripL.copy(gunTipPos).addScaledVector(outDir, 0.04).addScaledVector(carFwd, 0.07 * rightOff);
          gripL.y += 0.05;
        }
      };

      // --- PHYSICAL 4-WHEEL TIRE REPLACEMENT CHOREOGRAPHY (Car-Local Basis & Ground-Safe Rigs) ---
      for (let i = 0; i < 4; i++) {
        carModel.getSpindleWorldTransform(i, spindlePos, axleOutDir, hubQuat);
        const spare = this.spareWheels[i];
        const dismounted = this.dismountedWheels[i];
        const spareShadow = this.spareShadows[i];
        const dismountedShadow = this.dismountedShadows[i];
        const spareBasePos = spare.userData.basePos as THREE.Vector3;
        const cornerName = ['fl', 'fr', 'rl', 'rr'][i];
        const isLeft = (i % 2 === 0);
        const isFront = (i < 2);
        const tech = this.crewByRole.get(`tyre_tech_${cornerName}`);
        if (!tech) continue;

        const outSign = isLeft ? 1 : -1;
        // Facing car from sideL: mechanic's right (-X_mech) is -carFwd; from sideR: +carFwd
        const techRightOffset = isLeft ? -1 : 1;

        const wheelWidth = isFront ? FRONT_WHEEL_WIDTH_M : REAR_WHEEL_WIDTH_M;
        const floorY = wheelWidth * 0.5;
        const floorPos = tech.floorRestPos || PitStopManager._sFloorPos
          .copy(spindlePos)
          .addScaledVector(carFwd, isFront ? 0.75 : -0.75)
          .addScaledVector(carSideL, outSign * 1.23);
        floorPos.y = floorY;

        // Strictly flat on tarmac with outer face (+X for R, -X for L) pointing +Y skyward
        PitStopManager._sRollRotQuat.setFromAxisAngle(
          PitStopManager._sUnitZ,
          isLeft ? -Math.PI / 2 : Math.PI / 2
        );
        const floorQuat = PitStopManager._sFloorQuat.multiplyQuaternions(yawRotQuat, PitStopManager._sRollRotQuat);

        this.computeHipHolsterTransform(tech, PitStopManager._sHolsterPos, PitStopManager._sHolsterQuat);
        const hipHangPos = PitStopManager._sHolsterPos;
        const hipHangQuat = PitStopManager._sHolsterQuat;

        const gunTipPos = PitStopManager._sGunTipPos.copy(spindlePos).addScaledVector(axleOutDir, 0.20);
        const gunNutQuat = PitStopManager._sGunQuat.setFromUnitVectors(
          PitStopManager._sTargetAxisZ,
          PitStopManager._sTempV1.copy(axleOutDir).negate()
        );

        // =====================================================================
        // CHOREOGRAPHY TRACK A: PREPARED ULTRA-FAST F1 PIT STOP (Decoupled Gunner + Tyre-Off)
        // =====================================================================
        if (this.isPreparedPitStop) {
          // A.1 (0.00 to 0.08): STEP IN, CROUCH & DRAW PAOLI GUN TO NUT
          if (tyreClock < 0.08) {
            const w = quinticSmooth(tyreClock / 0.08);
            tech.group.position.lerpVectors(tech.standbyPos, tech.servicePos, w);
            tech.group.rotation.y = tech.baseRotY;
            this.applySteppingLocomotion(tech, w, 1.0, 0.24 * w, 0.16 * w, 0.15 * w);
            if (tech.headGroup) tech.headGroup.rotation.set(0.10 * w, 0, 0);

            spare.visible = true;
            spare.position.copy(spareBasePos);
            spare.quaternion.copy(spare.userData.baseQuat);
            if (spareShadow) {
              spareShadow.position.set(spareBasePos.x, 0.009, spareBasePos.z);
              spareShadow.visible = true;
            }
            carModel.setWheelVisible(i, true);
            carModel.setWheelOffset(i, 0);
            dismounted.visible = false;
            if (dismountedShadow) dismountedShadow.visible = false;

            if (tech.toolMesh) {
              this.slerpToolWorldTransform(tech.toolMesh, gunTipPos, gunNutQuat, w);
              tech.toolMesh.getWorldPosition(PitStopManager._sTempV2);
              this.updateGunBalancerCable(tech, PitStopManager._sTempV2);
            }
            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            sampleGunGrips(tech, gunTipPos, axleOutDir, techRightOffset);
            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
          // A.2 (0.08 to 0.20): HIGH-TORQUE UNBOLTING
          else if (tyreClock < 0.20) {
            tech.group.position.copy(tech.servicePos);
            tech.group.rotation.y = tech.baseRotY;
            if (tech.pelvisGroup) tech.pelvisGroup.position.y = this.getSafePelvisY(tech, 0.24);
            if (tech.leftLeg && tech.rightLeg) {
              this.solveLegIK(tech.leftLeg, 0.24, 0.15);
              this.solveLegIK(tech.rightLeg, 0.24, 0.15);
            }
            if (tech.torsoGroup) tech.torsoGroup.rotation.set(0.16, 0, 0);
            if (tech.headGroup) tech.headGroup.rotation.set(0.10, 0, 0);

            spare.visible = true;
            spare.position.copy(spareBasePos);
            spare.quaternion.copy(spare.userData.baseQuat);
            carModel.setWheelVisible(i, true);
            carModel.setWheelOffset(i, 0);
            dismounted.visible = false;
            if (dismountedShadow) dismountedShadow.visible = false;

            const recoil = Math.sin(t * 68) * 0.010;
            gunTipPos.copy(spindlePos).addScaledVector(axleOutDir, 0.20 + recoil);
            if (tech.toolMesh) {
              this.setToolWorldTransform(tech.toolMesh, gunTipPos, gunNutQuat);
              this.updateGunBalancerCable(tech, gunTipPos);
            }
            carModel.setCenterlockNutSpin(i, -t * 150);

            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            sampleGunGrips(tech, gunTipPos, axleOutDir, techRightOffset);
            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
          // A.3 (0.20 to 0.34): TYRE-OFF YANKS WORN WHEEL OUT, GUNNER HOLSTERS & REACHES FOR FRESH SLICK
          else if (tyreClock < 0.34) {
            const w = quinticSmooth((tyreClock - 0.20) / 0.14);
            tech.group.position.copy(tech.servicePos);
            tech.group.rotation.y = tech.baseRotY;

            const pelvisDrop = THREE.MathUtils.lerp(0.24, 0.20, w);
            if (tech.pelvisGroup) tech.pelvisGroup.position.y = this.getSafePelvisY(tech, pelvisDrop);
            if (tech.leftLeg && tech.rightLeg) {
              this.solveLegIK(tech.leftLeg, pelvisDrop, 0.15);
              this.solveLegIK(tech.rightLeg, pelvisDrop, 0.15);
            }

            const rackYaw = (isFront ? -0.44 : 0.44) * outSign;
            if (tech.torsoGroup) tech.torsoGroup.rotation.set(0.14, rackYaw * w, 0);
            if (tech.headGroup) tech.headGroup.rotation.set(0.12, rackYaw * w * 1.1, 0);

            // Dismounted tire slides straight off the spindle along axleOutDir (held by tyre_off!)
            carModel.setWheelVisible(i, false);
            dismounted.visible = true;
            dismounted.position.copy(spindlePos).addScaledVector(axleOutDir, w * 0.48);
            dismounted.quaternion.copy(hubQuat);
            if (dismountedShadow) {
              dismountedShadow.visible = true;
              dismountedShadow.position.set(dismounted.position.x, 0.009, dismounted.position.z);
              (dismountedShadow.material as THREE.MeshBasicMaterial).opacity = 0.55;
            }

            spare.visible = true;
            spare.position.copy(spareBasePos);
            spare.quaternion.copy(spare.userData.baseQuat);

            if (tech.toolMesh) {
              this.slerpToolWorldTransform(tech.toolMesh, hipHangPos, hipHangQuat, Math.min(1, w * 1.4));
              this.updateGunBalancerCable(tech, hipHangPos);
            }

            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            const startGripR = PitStopManager._sFloorGripR.copy(gunTipPos).addScaledVector(axleOutDir, 0.04);
            const startGripL = PitStopManager._sFloorGripL.copy(gunTipPos).addScaledVector(axleOutDir, 0.02);
            const rackGripL = PitStopManager._sRackGripL.copy(spareBasePos).addScaledVector(carFwd, -0.20 * techRightOffset);
            const rackGripR = PitStopManager._sRackGripR.copy(spareBasePos).addScaledVector(carFwd, 0.20 * techRightOffset);
            const reachLift = Math.sin(w * Math.PI) * 0.14;
            gripL.lerpVectors(startGripL, rackGripL, w);
            gripL.y += reachLift;
            gripR.lerpVectors(startGripR, rackGripR, w);
            gripR.y += reachLift;
            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
          // A.4 (0.34 to 0.56): TYRE-OFF SETS OLD TIRE FLAT AT FLOOR, GUNNER ARCS FRESH TIRE TO ALIGNPOS
          else if (tyreClock < 0.56) {
            const w = quinticSmooth((tyreClock - 0.34) / 0.22);
            tech.group.position.copy(tech.servicePos);
            tech.group.rotation.y = tech.baseRotY;
            carModel.setWheelVisible(i, false);

            // Dismounted tire arcs smoothly from spindle + 0.48 -> floorPos flat on tarmac (tyre_off hands!)
            dismounted.visible = true;
            const slidePos = p0.copy(spindlePos).addScaledVector(axleOutDir, 0.48);
            p1.copy(slidePos);
            p1.y += 0.08;
            PitStopManager._sTempV1.copy(floorPos).sub(slidePos);
            p1.addScaledVector(PitStopManager._sTempV1, 0.35);
            p2.copy(floorPos);
            p2.y += 0.16;
            p3.copy(floorPos);
            cubicBezier3D(p0, p1, p2, p3, w, wheelInterpolatedPos);
            dismounted.position.copy(wheelInterpolatedPos);
            dismounted.quaternion.slerpQuaternions(hubQuat, floorQuat, w);
            if (dismountedShadow) {
              dismountedShadow.visible = true;
              dismountedShadow.position.set(dismounted.position.x, 0.009, dismounted.position.z);
              const h = Math.max(0, dismounted.position.y - floorY);
              (dismountedShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.18, 0.75 - h * 1.4);
            }

            // Fresh wheel lifted in elevated Bézier arc off thermal cradle to alignPos outside hub
            const pelvisDrop = THREE.MathUtils.lerp(0.20, 0.24, w);
            if (tech.pelvisGroup) tech.pelvisGroup.position.y = this.getSafePelvisY(tech, pelvisDrop);
            if (tech.leftLeg && tech.rightLeg) {
              this.solveLegIK(tech.leftLeg, pelvisDrop, 0.15);
              this.solveLegIK(tech.rightLeg, pelvisDrop, 0.15);
            }
            const rackYaw = (isFront ? -0.44 : 0.44) * outSign;
            if (tech.torsoGroup) tech.torsoGroup.rotation.set(0.14, rackYaw * (1 - w), 0);
            if (tech.headGroup) tech.headGroup.rotation.set(0.12, rackYaw * (1 - w), 0);

            const alignPos = PitStopManager._sAlignPos.copy(spindlePos).addScaledVector(axleOutDir, 0.46);
            p0.copy(spareBasePos);
            p1.copy(spareBasePos);
            p1.y += 0.26;
            p2.copy(alignPos);
            p2.y += 0.14;
            p3.copy(alignPos);
            cubicBezier3D(p0, p1, p2, p3, w, wheelInterpolatedPos);
            spare.visible = true;
            spare.position.copy(wheelInterpolatedPos);
            spare.quaternion.slerpQuaternions(spare.userData.baseQuat, hubQuat, w);
            if (spareShadow) {
              spareShadow.visible = true;
              spareShadow.position.set(spare.position.x, 0.009, spare.position.z);
              const h = Math.max(0, spare.position.y - floorY);
              (spareShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.12, 0.72 - h * 1.3);
            }

            if (tech.toolMesh) {
              this.setToolWorldTransform(tech.toolMesh, hipHangPos, hipHangQuat);
              this.updateGunBalancerCable(tech, hipHangPos);
            }

            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            gripL.copy(spare.position).addScaledVector(carFwd, -0.20 * techRightOffset);
            gripR.copy(spare.position).addScaledVector(carFwd, 0.20 * techRightOffset);
            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
          // A.5 (0.56 to 0.72): AXIAL SPINDLE SEATING WITH SHUDDER & ZERO-POP CAR HANDOFF
          else if (tyreClock < 0.72) {
            const w = quinticSmooth((tyreClock - 0.56) / 0.16);
            tech.group.position.copy(tech.servicePos);
            tech.group.rotation.y = tech.baseRotY;
            dismounted.visible = true;
            dismounted.position.copy(floorPos);
            dismounted.quaternion.copy(floorQuat);
            if (dismountedShadow) {
              dismountedShadow.position.set(floorPos.x, 0.009, floorPos.z);
              (dismountedShadow.material as THREE.MeshBasicMaterial).opacity = 0.75;
            }

            const pelvisDrop = 0.24;
            if (tech.pelvisGroup) tech.pelvisGroup.position.y = this.getSafePelvisY(tech, pelvisDrop);
            if (tech.leftLeg && tech.rightLeg) {
              this.solveLegIK(tech.leftLeg, pelvisDrop, 0.15);
              this.solveLegIK(tech.rightLeg, pelvisDrop, 0.15);
            }
            if (tech.torsoGroup) tech.torsoGroup.rotation.set(0.15, 0, 0);
            if (tech.headGroup) tech.headGroup.rotation.set(0.10, 0, 0);

            const alignPos = PitStopManager._sAlignPos.copy(spindlePos).addScaledVector(axleOutDir, 0.46);
            const pegWobble = Math.sin(w * Math.PI * 3.5) * (1.0 - w) * 0.065;
            spare.position.lerpVectors(alignPos, spindlePos, w);
            spare.quaternion.copy(hubQuat);
            spare.rotateX(pegWobble);

            if (w >= 0.92) {
              const shudderP = (w - 0.92) / 0.08;
              const shudder = Math.sin(shudderP * Math.PI * 5.0) * Math.exp(-shudderP * 5.0) * 0.014;
              spare.position.addScaledVector(axleOutDir, shudder);
            }

            if (w >= 0.95) {
              if (!this.hasAppliedNewTireVisualsToCar) {
                carModel.setTireCompoundVisuals(targetComp);
                this.hasAppliedNewTireVisualsToCar = true;
              }
              spare.visible = false;
              if (spareShadow) spareShadow.visible = false;
              carModel.setWheelVisible(i, true);
              carModel.setWheelOffset(i, 0);
            } else {
              spare.visible = true;
              carModel.setWheelVisible(i, false);
              if (spareShadow) {
                spareShadow.visible = true;
                spareShadow.position.set(spare.position.x, 0.009, spare.position.z);
                (spareShadow.material as THREE.MeshBasicMaterial).opacity = 0.65;
              }
            }

            if (tech.toolMesh) {
              this.setToolWorldTransform(tech.toolMesh, hipHangPos, hipHangQuat);
              this.updateGunBalancerCable(tech, hipHangPos);
            }

            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            const wheelPos = spare.visible ? spare.position : spindlePos;
            gripL.copy(wheelPos).addScaledVector(carFwd, -0.20 * techRightOffset);
            gripR.copy(wheelPos).addScaledVector(carFwd, 0.20 * techRightOffset);
            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
          // A.6 (0.72 to 0.88): SMOOTH 6-DOF UNHOLSTER & 3000 Nm FASTENING
          else if (tyreClock < 0.88) {
            const w = quinticSmooth((tyreClock - 0.72) / 0.16);
            tech.group.position.copy(tech.servicePos);
            tech.group.rotation.y = tech.baseRotY;
            if (!this.hasAppliedNewTireVisualsToCar) {
              carModel.setTireCompoundVisuals(targetComp);
              this.hasAppliedNewTireVisualsToCar = true;
            }
            carModel.setWheelVisible(i, true);
            carModel.setWheelOffset(i, 0);
            spare.visible = false;
            if (spareShadow) spareShadow.visible = false;
            dismounted.visible = true;
            dismounted.position.copy(floorPos);
            dismounted.quaternion.copy(floorQuat);

            const pelvisDrop = 0.24;
            if (tech.pelvisGroup) tech.pelvisGroup.position.y = this.getSafePelvisY(tech, pelvisDrop);
            if (tech.leftLeg && tech.rightLeg) {
              this.solveLegIK(tech.leftLeg, pelvisDrop, 0.15);
              this.solveLegIK(tech.rightLeg, pelvisDrop, 0.15);
            }
            if (tech.torsoGroup) tech.torsoGroup.rotation.set(0.16, 0, 0);
            if (tech.headGroup) tech.headGroup.rotation.set(0.12, 0, 0);

            if (w < 0.30) {
              const drawT = quinticSmooth(w / 0.30);
              if (tech.toolMesh) {
                this.slerpToolWorldTransform(tech.toolMesh, gunTipPos, gunNutQuat, drawT);
                tech.toolMesh.getWorldPosition(PitStopManager._sTempV2);
                this.updateGunBalancerCable(tech, PitStopManager._sTempV2);
              }
            } else {
              const recoil = Math.sin(t * 72) * 0.012;
              gunTipPos.copy(spindlePos).addScaledVector(axleOutDir, 0.20 + recoil);
              if (tech.toolMesh) {
                this.setToolWorldTransform(tech.toolMesh, gunTipPos, gunNutQuat);
                this.updateGunBalancerCable(tech, gunTipPos);
              }
              carModel.setCenterlockNutSpin(i, t * 160);
            }

            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            sampleGunGrips(tech, gunTipPos, axleOutDir, techRightOffset);
            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
          // A.7 (0.88 to 1.00): 6-DOF HOLSTER, STEP TO EXITPOS & CONTINUOUS IK HAND SIGNAL
          else {
            const u = quinticSmooth((tyreClock - 0.88) / 0.12);
            if (!this.hasAppliedNewTireVisualsToCar) {
              carModel.setTireCompoundVisuals(targetComp);
              this.hasAppliedNewTireVisualsToCar = true;
            }
            carModel.setWheelVisible(i, true);
            carModel.setWheelOffset(i, 0);
            spare.visible = false;
            if (spareShadow) spareShadow.visible = false;
            dismounted.visible = true;
            dismounted.position.copy(floorPos);
            dismounted.quaternion.copy(floorQuat);

            tech.group.position.lerpVectors(tech.servicePos, tech.exitPos, u);
            tech.group.rotation.y = tech.baseRotY;
            this.applySteppingLocomotion(tech, u, 1.5, 0.24 * (1 - u), 0.16 * (1 - u), 0.15 * (1 - u));
            if (tech.headGroup) tech.headGroup.rotation.set(-0.12 * u, (isLeft ? -0.15 : 0.15) * u, 0);

            this.computeHipHolsterTransform(tech, hipHangPos, hipHangQuat);
            if (tech.toolMesh) {
              this.slerpToolWorldTransform(tech.toolMesh, hipHangPos, hipHangQuat, Math.min(1, toolDamp + 0.12));
              tech.toolMesh.getWorldPosition(PitStopManager._sTempV2);
              this.updateGunBalancerCable(tech, PitStopManager._sTempV2);
            }

            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            // Smooth continuous IK hand raise for LEFT hand + smooth IK holster rest for RIGHT hand
            tech.leftArmIK?.shoulder.getWorldPosition(PitStopManager._sHandRaiseStart);
            const raisedSignalPos = PitStopManager._sSignalTarget
              .copy(PitStopManager._sHandRaiseStart)
              .addScaledVector(carSideL, outSign * 0.14);
            raisedSignalPos.y += 0.56;

            sampleGunGrips(tech, gunTipPos, axleOutDir, techRightOffset);
            const startLeft = PitStopManager._sFloorGripL.copy(gripL);
            const signalLerp = Math.min(1, u * 1.35);
            gripL.lerpVectors(startLeft, raisedSignalPos, signalLerp);

            // Right hand rests naturally holding gun butt beside hip
            const rightHipRest = PitStopManager._sFloorGripR.copy(hipHangPos);
            rightHipRest.y += 0.08;
            gripR.lerpVectors(gripR, rightHipRest, Math.min(1, u * 1.25));

            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
        }
        // =====================================================================
        // CHOREOGRAPHY TRACK B: UNPREPARED SCRAMBLE PIT STOP (Car-Local Paths!)
        // =====================================================================
        else {
          const localPath = computeScramblePathLocal(i);
          const p0W = localToWorld(frame, localPath[0].fwd, localPath[0].latL, 0);
          const p1W = localToWorld(frame, localPath[1].fwd, localPath[1].latL, 0);
          const p2W = localToWorld(frame, localPath[2].fwd, localPath[2].latL, 0);
          const p3W = localToWorld(frame, localPath[3].fwd, localPath[3].latL, 0);

          const garageStartPos = PitStopManager._sGaragePos.set(p0W.x, 0, p0W.z);
          // Dedicated non-overlapping upright fresh tire staging slot clear of floorPos & stands
          const trackBFreshLocal = computeTrackBFreshRestLocal(i);
          const freshWorld = localToWorld(
            frame,
            trackBFreshLocal.fwd,
            trackBFreshLocal.latL,
            isFront ? FRONT_WHEEL_RADIUS_M : REAR_WHEEL_RADIUS_M
          );
          const freshRestPos = PitStopManager._sFreshRestPos.set(freshWorld.x, freshWorld.y, freshWorld.z);
          const freshRestQuat = spare.userData.baseQuat as THREE.Quaternion;

          // 1. SUB-PHASE B.1 (0.00 to 0.12): GARAGE REACTION & SQUAT-LIFT COLD SLICKS
          if (tyreClock < 0.12) {
            const w = quinticSmooth(tyreClock / 0.12);
            tech.group.position.copy(garageStartPos);
            tech.group.rotation.y = Math.atan2(-carSideL.x, -carSideL.z);

            const pelvisDrop = Math.sin(w * Math.PI) * 0.22;
            if (tech.pelvisGroup) tech.pelvisGroup.position.y = this.getSafePelvisY(tech, pelvisDrop);
            if (tech.leftLeg && tech.rightLeg) {
              this.solveLegIK(tech.leftLeg, pelvisDrop, 0.14);
              this.solveLegIK(tech.rightLeg, pelvisDrop, 0.14);
            }
            if (tech.torsoGroup) tech.torsoGroup.rotation.set(0.14 * Math.sin(w * Math.PI), 0, 0);
            if (tech.headGroup) tech.headGroup.rotation.set(0.10, 0, 0);

            carModel.setWheelVisible(i, true);
            carModel.setWheelOffset(i, 0);
            dismounted.visible = false;
            if (dismountedShadow) dismountedShadow.visible = false;

            const liftHeight = THREE.MathUtils.lerp(freshRestPos.y, 0.88, w);
            const techFwd = PitStopManager._sForwardDir.set(Math.sin(tech.group.rotation.y), 0, Math.cos(tech.group.rotation.y));
            const techSide = PitStopManager._sSideDir.set(Math.cos(tech.group.rotation.y), 0, -Math.sin(tech.group.rotation.y));
            spare.visible = true;
            spare.position.copy(garageStartPos).addScaledVector(techFwd, 0.30 * w).setY(liftHeight);
            spare.quaternion.copy(freshRestQuat);
            if (spareShadow) spareShadow.visible = false;

            this.computeHipHolsterTransform(tech, hipHangPos, hipHangQuat);
            if (tech.toolMesh) {
              this.setToolWorldTransform(tech.toolMesh, hipHangPos, hipHangQuat);
              this.updateGunBalancerCable(tech, hipHangPos);
            }

            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            gripL.copy(spare.position).addScaledVector(techSide, 0.19);
            gripR.copy(spare.position).addScaledVector(techSide, -0.19);
            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
          // 2. SUB-PHASE B.2 (0.12 to 0.48): SPRINT TO PIT BOX ROUNDING WINGS & JACKS (CAR-LOCAL POLYLINE!)
          else if (tyreClock < 0.48) {
            const runW = quinticSmooth((tyreClock - 0.12) / 0.36);

            const sample = evalScramblePathLocal(i, runW, PitStopManager._sScrambleSample);
            tech.group.position.set(
              frame.origin.x + frame.forward.x * sample.fwd + frame.sideL.x * sample.latL,
              0,
              frame.origin.z + frame.forward.z * sample.fwd + frame.sideL.z * sample.latL
            );

            const tangX = frame.forward.x * sample.tangentFwd + frame.sideL.x * sample.tangentLatL;
            const tangZ = frame.forward.z * sample.tangentFwd + frame.sideL.z * sample.tangentLatL;
            if (tangX * tangX + tangZ * tangZ > 0.0001) {
              let heading = Math.atan2(tangX, tangZ);
              if (runW > 0.72) {
                const blendT = quinticSmooth((runW - 0.72) / 0.28);
                heading = THREE.MathUtils.lerp(heading, getNearestAngle(heading, tech.baseRotY), blendT);
              }
              tech.group.rotation.y = heading;
            }

            const strideCycle = runW * Math.PI * 10.0;
            const leftGait = computeRunningGaitPose(strideCycle, false, 1.0);
            const rightGait = computeRunningGaitPose(strideCycle, true, 1.0);
            const runBounce = -leftGait.pelvisBounceY;
            if (tech.pelvisGroup) tech.pelvisGroup.position.y = this.getSafePelvisY(tech, runBounce);
            if (tech.leftLeg) {
              tech.leftLeg.hip.rotation.set(leftGait.hipPitch, 0.04, 0);
              tech.leftLeg.knee.rotation.set(leftGait.kneePitch, 0, 0);
              tech.leftLeg.ankle.rotation.set(leftGait.anklePitch, 0, 0);
            }
            if (tech.rightLeg) {
              tech.rightLeg.hip.rotation.set(rightGait.hipPitch, -0.04, 0);
              tech.rightLeg.knee.rotation.set(rightGait.kneePitch, 0, 0);
              tech.rightLeg.ankle.rotation.set(rightGait.anklePitch, 0, 0);
            }
            if (tech.torsoGroup) {
              tech.torsoGroup.rotation.set(leftGait.torsoPitch, leftGait.torsoYaw, 0);
            }
            if (tech.headGroup) {
              tech.headGroup.rotation.set(-0.14, -leftGait.torsoYaw * 0.6, 0);
            }

            carModel.setWheelVisible(i, true);
            carModel.setWheelOffset(i, 0);
            dismounted.visible = false;
            if (dismountedShadow) dismountedShadow.visible = false;

            const fwd = PitStopManager._sForwardDir.set(Math.sin(tech.group.rotation.y), 0, Math.cos(tech.group.rotation.y));
            const side = PitStopManager._sSideDir.set(Math.cos(tech.group.rotation.y), 0, -Math.sin(tech.group.rotation.y));

            spare.visible = true;
            spare.position.copy(tech.group.position).addScaledVector(fwd, 0.30).setY(0.88 - runBounce * 0.5);
            spare.quaternion.copy(tech.group.quaternion);
            if (spareShadow) spareShadow.visible = false;

            this.computeHipHolsterTransform(tech, hipHangPos, hipHangQuat);
            if (tech.toolMesh) {
              this.setToolWorldTransform(tech.toolMesh, hipHangPos, hipHangQuat);
              this.updateGunBalancerCable(tech, hipHangPos);
            }

            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            gripL.copy(spare.position).addScaledVector(side, 0.19);
            gripR.copy(spare.position).addScaledVector(side, -0.19);
            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
          // 3. SUB-PHASE B.3 (0.48 to 0.58): ARRIVAL STEP, CROUCH & SET DOWN FRESH TIRE IN ITS OWN BAY
          else if (tyreClock < 0.58) {
            const w = quinticSmooth((tyreClock - 0.48) / 0.10);
            tech.group.position.set(p3W.x, 0, p3W.z).lerp(tech.servicePos, w);
            tech.group.rotation.y = tech.baseRotY;

            const pelvisDrop = THREE.MathUtils.lerp(0.0, 0.24, w);
            this.applySteppingLocomotion(tech, w, 1.0, pelvisDrop, 0.14 * w, 0.15 * w, (isFront ? 0.25 : -0.25) * w * outSign);
            if (tech.headGroup) tech.headGroup.rotation.set(0.12 * w, 0, 0);

            carModel.setWheelVisible(i, true);
            carModel.setWheelOffset(i, 0);
            dismounted.visible = false;
            if (dismountedShadow) dismountedShadow.visible = false;

            const chestHoldPos = PitStopManager._sChestHoldPos.set(p3W.x, 0.88, p3W.z);
            const fwd = PitStopManager._sForwardDir.set(Math.sin(tech.baseRotY), 0, Math.cos(tech.baseRotY));
            chestHoldPos.addScaledVector(fwd, 0.30);

            spare.visible = true;
            spare.position.lerpVectors(chestHoldPos, freshRestPos, w);
            spare.quaternion.slerpQuaternions(tech.group.quaternion, freshRestQuat, w);

            if (spareShadow) {
              spareShadow.visible = true;
              spareShadow.position.set(spare.position.x, 0.009, spare.position.z);
              (spareShadow.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.lerp(0.2, 0.65, w);
            }

            this.computeHipHolsterTransform(tech, hipHangPos, hipHangQuat);
            if (tech.toolMesh) {
              this.setToolWorldTransform(tech.toolMesh, hipHangPos, hipHangQuat);
              this.updateGunBalancerCable(tech, hipHangPos);
            }

            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            gripL.copy(spare.position).addScaledVector(carFwd, -0.19 * techRightOffset);
            gripR.copy(spare.position).addScaledVector(carFwd, 0.19 * techRightOffset);
            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
          // 4. SUB-PHASE B.4 (0.58 to 0.70): DRAW WHEEL GUN & UNBOLT CENTERLOCK NUT
          else if (tyreClock < 0.70) {
            const w = quinticSmooth((tyreClock - 0.58) / 0.12);
            tech.group.position.copy(tech.servicePos);
            tech.group.rotation.y = tech.baseRotY;

            const pelvisDrop = 0.24;
            if (tech.pelvisGroup) tech.pelvisGroup.position.y = this.getSafePelvisY(tech, pelvisDrop);
            if (tech.leftLeg && tech.rightLeg) {
              this.solveLegIK(tech.leftLeg, pelvisDrop, 0.15);
              this.solveLegIK(tech.rightLeg, pelvisDrop, 0.15);
            }
            if (tech.torsoGroup) tech.torsoGroup.rotation.set(0.16, 0, 0);
            if (tech.headGroup) tech.headGroup.rotation.set(0.12, 0, 0);

            spare.visible = true;
            spare.position.copy(freshRestPos);
            spare.quaternion.copy(freshRestQuat);

            carModel.setWheelVisible(i, true);
            carModel.setWheelOffset(i, 0);
            dismounted.visible = false;
            if (dismountedShadow) dismountedShadow.visible = false;

            const recoil = Math.sin(t * 70) * 0.010;
            gunTipPos.copy(spindlePos).addScaledVector(axleOutDir, 0.20 + recoil);

            if (w < 0.30) {
              const drawT = quinticSmooth(w / 0.30);
              if (tech.toolMesh) {
                this.slerpToolWorldTransform(tech.toolMesh, gunTipPos, gunNutQuat, drawT);
                tech.toolMesh.getWorldPosition(PitStopManager._sTempV2);
                this.updateGunBalancerCable(tech, PitStopManager._sTempV2);
              }
            } else if (w < 0.80) {
              if (tech.toolMesh) {
                this.setToolWorldTransform(tech.toolMesh, gunTipPos, gunNutQuat);
                this.updateGunBalancerCable(tech, gunTipPos);
              }
              carModel.setCenterlockNutSpin(i, -t * 150);
            } else {
              const dockT = quinticSmooth((w - 0.80) / 0.20);
              if (tech.toolMesh) {
                this.slerpToolWorldTransform(tech.toolMesh, hipHangPos, hipHangQuat, dockT);
                tech.toolMesh.getWorldPosition(PitStopManager._sTempV2);
                this.updateGunBalancerCable(tech, PitStopManager._sTempV2);
              }
            }

            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            sampleGunGrips(tech, gunTipPos, axleOutDir, techRightOffset);
            if (w >= 0.80) {
              const reachT = quinticSmooth((w - 0.80) / 0.20);
              const rackGripL = PitStopManager._sRackGripL.copy(freshRestPos).addScaledVector(carFwd, -0.20 * techRightOffset);
              const rackGripR = PitStopManager._sRackGripR.copy(freshRestPos).addScaledVector(carFwd, 0.20 * techRightOffset);
              gripL.lerp(rackGripL, reachT);
              gripR.lerp(rackGripR, reachT);
            }
            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
          // 5. SUB-PHASE B.5 (0.70 to 0.82): TYRE-OFF PULLS WORN TIRE FLAT, TECH PREPARES FRESH TIRE
          else if (tyreClock < 0.82) {
            const w = quinticSmooth((tyreClock - 0.70) / 0.12);
            tech.group.position.copy(tech.servicePos);
            tech.group.rotation.y = tech.baseRotY;

            const pelvisDrop = 0.24;
            if (tech.pelvisGroup) tech.pelvisGroup.position.y = this.getSafePelvisY(tech, pelvisDrop);
            if (tech.leftLeg && tech.rightLeg) {
              this.solveLegIK(tech.leftLeg, pelvisDrop, 0.15);
              this.solveLegIK(tech.rightLeg, pelvisDrop, 0.15);
            }

            spare.visible = true;
            spare.position.copy(freshRestPos);
            spare.quaternion.copy(freshRestQuat);

            carModel.setWheelVisible(i, false);
            dismounted.visible = true;

            if (tech.toolMesh) {
              this.setToolWorldTransform(tech.toolMesh, hipHangPos, hipHangQuat);
              this.updateGunBalancerCable(tech, hipHangPos);
            }

            const slidePos = p0.copy(spindlePos).addScaledVector(axleOutDir, 0.45);
            if (w < 0.40) {
              const slideT = quinticSmooth(w / 0.40);
              dismounted.position.copy(spindlePos).addScaledVector(axleOutDir, slideT * 0.45);
              dismounted.quaternion.copy(hubQuat);
              if (dismountedShadow) {
                dismountedShadow.visible = true;
                dismountedShadow.position.set(dismounted.position.x, 0.009, dismounted.position.z);
                (dismountedShadow.material as THREE.MeshBasicMaterial).opacity = 0.55;
              }
            } else {
              const arcT = quinticSmooth((w - 0.40) / 0.60);
              p1.copy(slidePos);
              p1.y += 0.06;
              PitStopManager._sTempV1.copy(floorPos).sub(slidePos);
              p1.addScaledVector(PitStopManager._sTempV1, 0.35);
              p2.copy(floorPos);
              p2.y += 0.16;
              p3.copy(floorPos);
              cubicBezier3D(p0, p1, p2, p3, arcT, wheelInterpolatedPos);
              dismounted.position.copy(wheelInterpolatedPos);
              dismounted.quaternion.slerpQuaternions(hubQuat, floorQuat, arcT);
              if (dismountedShadow) {
                dismountedShadow.visible = true;
                dismountedShadow.position.set(dismounted.position.x, 0.009, dismounted.position.z);
                const h = Math.max(0, dismounted.position.y - floorY);
                (dismountedShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.2, 0.75 - h * 1.5);
              }
            }

            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            gripL.copy(freshRestPos).addScaledVector(carFwd, -0.20 * techRightOffset);
            gripR.copy(freshRestPos).addScaledVector(carFwd, 0.20 * techRightOffset);
            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
          // 6. SUB-PHASE B.6 (0.82 to 0.92): LIFT FRESH TIRE FROM FRESH BAY & SLIDE ONTO SPINDLE
          else if (tyreClock < 0.92) {
            const w = quinticSmooth((tyreClock - 0.82) / 0.10);
            tech.group.position.copy(tech.servicePos);
            tech.group.rotation.y = tech.baseRotY;

            const pelvisDrop = 0.25;
            if (tech.pelvisGroup) tech.pelvisGroup.position.y = this.getSafePelvisY(tech, pelvisDrop);
            if (tech.leftLeg && tech.rightLeg) {
              this.solveLegIK(tech.leftLeg, pelvisDrop, 0.14);
              this.solveLegIK(tech.rightLeg, pelvisDrop, 0.14);
            }

            dismounted.visible = true;
            dismounted.position.copy(floorPos);
            dismounted.quaternion.copy(floorQuat);
            if (dismountedShadow) {
              dismountedShadow.visible = true;
              dismountedShadow.position.set(floorPos.x, 0.009, floorPos.z);
              (dismountedShadow.material as THREE.MeshBasicMaterial).opacity = 0.75;
            }

            const alignPos = PitStopManager._sAlignPos.copy(spindlePos).addScaledVector(axleOutDir, 0.45);
            if (tech.toolMesh) {
              this.setToolWorldTransform(tech.toolMesh, hipHangPos, hipHangQuat);
              this.updateGunBalancerCable(tech, hipHangPos);
            }

            if (w < 0.65) {
              const u = quinticSmooth(w / 0.65);
              spare.visible = true;
              carModel.setWheelVisible(i, false);
              spare.position.lerpVectors(freshRestPos, alignPos, u);
              spare.position.y += Math.sin(u * Math.PI) * 0.24;
              spare.quaternion.slerpQuaternions(freshRestQuat, hubQuat, u);
              if (spareShadow) {
                spareShadow.visible = true;
                spareShadow.position.set(spare.position.x, 0.009, spare.position.z);
                (spareShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.15, 0.75 - Math.sin(u * Math.PI) * 0.5);
              }
            } else {
              const u = quinticSmooth((w - 0.65) / 0.35);
              spare.position.lerpVectors(alignPos, spindlePos, u);
              spare.quaternion.copy(hubQuat);
              if (spareShadow) {
                spareShadow.position.set(spare.position.x, 0.009, spare.position.z);
                (spareShadow.material as THREE.MeshBasicMaterial).opacity = 0.65;
              }
              if (w >= 0.95) {
                if (!this.hasAppliedNewTireVisualsToCar) {
                  carModel.setTireCompoundVisuals(targetComp);
                  this.hasAppliedNewTireVisualsToCar = true;
                }
                spare.visible = false;
                if (spareShadow) spareShadow.visible = false;
                carModel.setWheelVisible(i, true);
                carModel.setWheelOffset(i, 0);
              } else {
                spare.visible = true;
                carModel.setWheelVisible(i, false);
              }
            }

            tech.group.updateMatrixWorld(true);
            tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
            const wheelCenter = spare.visible ? spare.position : spindlePos;
            gripL.copy(wheelCenter).addScaledVector(carFwd, -0.19 * techRightOffset);
            gripR.copy(wheelCenter).addScaledVector(carFwd, 0.19 * techRightOffset);
            if (tech.leftArmIK && tech.rightArmIK) {
              this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            }
          }
          // 7. SUB-PHASE B.7 (0.92 to 1.00): FAST TORQUING, STEP BACK & CONTINUOUS IK SIGNAL OK
          else {
            const w = quinticSmooth((tyreClock - 0.92) / 0.08);
            if (!this.hasAppliedNewTireVisualsToCar) {
              carModel.setTireCompoundVisuals(targetComp);
              this.hasAppliedNewTireVisualsToCar = true;
            }
            carModel.setWheelVisible(i, true);
            carModel.setWheelOffset(i, 0);
            spare.visible = false;
            if (spareShadow) spareShadow.visible = false;
            dismounted.visible = true;
            dismounted.position.copy(floorPos);
            dismounted.quaternion.copy(floorQuat);

            const recoil = Math.sin(t * 75) * 0.010;
            gunTipPos.copy(spindlePos).addScaledVector(axleOutDir, 0.20 + recoil);

            if (w < 0.55) {
              if (tech.toolMesh) {
                this.setToolWorldTransform(tech.toolMesh, gunTipPos, gunNutQuat);
                this.updateGunBalancerCable(tech, gunTipPos);
              }
              carModel.setCenterlockNutSpin(i, t * 160);

              tech.group.updateMatrixWorld(true);
              tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
              sampleGunGrips(tech, gunTipPos, axleOutDir, techRightOffset);
              if (tech.leftArmIK && tech.rightArmIK) {
                this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
                this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
              }
            } else {
              const u = quinticSmooth((w - 0.55) / 0.45);
              tech.group.position.lerpVectors(tech.servicePos, tech.exitPos, u);
              tech.group.rotation.y = tech.baseRotY;
              this.applySteppingLocomotion(tech, u, 1.4, 0.24 * (1 - u), 0.16 * (1 - u), 0.15 * (1 - u));
              if (tech.headGroup) tech.headGroup.rotation.set(-0.12 * u, 0, 0);

              this.computeHipHolsterTransform(tech, hipHangPos, hipHangQuat);
              if (tech.toolMesh) {
                this.slerpToolWorldTransform(tech.toolMesh, hipHangPos, hipHangQuat, Math.min(1, toolDamp + 0.12));
                tech.toolMesh.getWorldPosition(PitStopManager._sTempV2);
                this.updateGunBalancerCable(tech, PitStopManager._sTempV2);
              }

              tech.group.updateMatrixWorld(true);
              tech.torsoGroup?.getWorldQuaternion(techTorsoQuat);
              tech.leftArmIK?.shoulder.getWorldPosition(PitStopManager._sHandRaiseStart);
              const raisedSignalPos = PitStopManager._sSignalTarget
                .copy(PitStopManager._sHandRaiseStart)
                .addScaledVector(carSideL, outSign * 0.14);
              raisedSignalPos.y += 0.56;

              sampleGunGrips(tech, gunTipPos, axleOutDir, techRightOffset);
              gripL.lerp(raisedSignalPos, Math.min(1, u * 1.35));
              const rightHipRest = PitStopManager._sFloorGripR.copy(hipHangPos);
              rightHipRest.y += 0.08;
              gripR.lerp(rightHipRest, Math.min(1, u * 1.25));

              if (tech.leftArmIK && tech.rightArmIK) {
                this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
                this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
              }
            }
          }
        }
      }

      // --- HIGH-SPEED PNEUMATIC IMPACT WRENCH SOUNDS, AIR BLASTS, TORQUE SPARKS & CRYOGENIC NITROGEN ---
      const isBolting = this.isPreparedPitStop
        ? ((tyreClock < 0.21) || (tyreClock > 0.74 && tyreClock < 0.89))
        : ((tyreClock > 0.58 && tyreClock < 0.70) || (tyreClock > 0.92 && tyreClock < 0.98));

      if (isBolting && t - this.lastGunSoundTime > 0.24) {
        audio.triggerWheelGunRattle();
        this.lastGunSoundTime = t;
      }

      if (isBolting && t - this.lastAirBurstTime > 0.16) {
        const cornerIdx = this.gunBurstWheelCursor % 4;
        this.gunBurstWheelCursor++;
        carModel.getSpindleWorldTransform(cornerIdx, spindlePos, axleOutDir, hubQuat);
        particles.emitPneumaticBlast(spindlePos, axleOutDir, 4);
        particles.emitCryogenicNitrogenPlume(spindlePos, axleOutDir, 4);
        this.lastAirBurstTime = t;
      }

      const isSparks = this.isPreparedPitStop
        ? (tyreClock > 0.74 && tyreClock < 0.89)
        : (tyreClock > 0.90 && tyreClock < 0.98);

      if (isSparks && t - this.lastSparkTime > 0.11) {
        const cornerIdx = this.sparkWheelCursor % 4;
        this.sparkWheelCursor++;
        carModel.getSpindleWorldTransform(cornerIdx, spindlePos, axleOutDir, hubQuat);
        particles.emitNutTorqueSparks(spindlePos, 9);
        this.pendingCameraTrauma = Math.min(1.0, this.pendingCameraTrauma + 0.065);
        this.lastSparkTime = t;
      }

      // Front jack: steps cleanly aside after lifting if front wing is being swapped, then returns before jacks_down
      const fjHold = this.crewByRole.get('front_jack');
      if (fjHold) {
        const fjPhase = computeFrontJackWingClearancePhase(serviceT, this.pitNeedsFrontWingSwap);
        const fjAsideWorld = PitStopManager._sTempV1
          .copy(this.pitBoxPosition)
          .addScaledVector(carFwd, FRONT_JACK_WING_ASIDE_LOCAL.fwd)
          .addScaledVector(carSideL, FRONT_JACK_WING_ASIDE_LOCAL.latL);
        fjAsideWorld.y = 0;

        fjHold.group.position.lerpVectors(fjHold.servicePos, fjAsideWorld, fjPhase.asideBlend);
        fjHold.group.position.y = 0;
        fjHold.group.rotation.y = fjHold.baseRotY + fjPhase.facingAngleOffset;

        const isWalkingWithJack = fjPhase.walkBlend > 0.01 && fjPhase.walkBlend < 0.99;
        if (isWalkingWithJack) {
          this.applySteppingLocomotion(fjHold, fjPhase.walkBlend, 1.4, 0.04, 0.10, 0.08);
          this.applyJackKinematics(fjHold, fjPhase.jackLift, true);
        } else {
          this.applyJackKinematics(fjHold, fjPhase.jackLift, false);
        }
      }
      const rjHold = this.crewByRole.get('rear_jack');
      if (rjHold) {
        rjHold.group.position.copy(rjHold.servicePos);
        rjHold.group.rotation.y = rjHold.baseRotY;
        this.applyJackKinematics(rjHold, 1.0);
      }

      // Keep lollipop operator gripping the stop sign cleanly throughout servicing
      const lpServ = this.crewByRole.get('lollipop');
      if (lpServ) {
        lpServ.group.position.copy(lpServ.servicePos);
        lpServ.group.rotation.y = lpServ.baseRotY;
        this.applyLollipopKinematics(lpServ, 0);
      }

      // 4 dedicated Tyre-Off specialists pull & lower each dismounted worn wheel (exclusive hands on worn tire!)
      const tyreCorners = ['fl', 'fr', 'rl', 'rr'] as const;
      const offReadyStartT = this.isPreparedPitStop ? 0.0 : 0.48;
      for (let ci = 0; ci < 4; ci++) {
        const offTech = this.crewByRole.get(`tyre_off_${tyreCorners[ci]}`);
        if (!offTech) continue;
        if (tyreClock < offReadyStartT) {
          offTech.group.position.copy(offTech.standbyPos);
          offTech.group.rotation.y = offTech.baseRotY;
          this.resetCrewPose(offTech);
          continue;
        }
        const localT = (tyreClock - offReadyStartT) / Math.max(0.2, 1.0 - offReadyStartT);
        const enterW = quinticSmooth(Math.min(1.0, localT / 0.14));
        const exitW = localT > 0.66 ? quinticSmooth(Math.min(1.0, (localT - 0.66) / 0.24)) : 0;
        const crouchAmt = 0.20 * enterW * (1 - exitW);

        if (exitW > 0) {
          offTech.group.position.lerpVectors(offTech.servicePos, offTech.exitPos, exitW);
          this.applySteppingLocomotion(offTech, exitW, 1.5, crouchAmt, 0.24 * (1 - exitW), 0.12 * (1 - exitW));
        } else {
          offTech.group.position.lerpVectors(offTech.standbyPos, offTech.servicePos, enterW);
          this.applySteppingLocomotion(offTech, enterW, 1.2, crouchAmt, 0.24 * enterW, 0.14 * enterW);
        }
        offTech.group.rotation.y = offTech.baseRotY;

        const worn = this.dismountedWheels[ci];
        if (worn && worn.visible && exitW < 0.25 && offTech.leftArmIK && offTech.rightArmIK && offTech.torsoGroup) {
          offTech.group.updateMatrixWorld(true);
          offTech.torsoGroup.getWorldQuaternion(techTorsoQuat);
          gripL.copy(worn.position).addScaledVector(carFwd, 0.22);
          gripR.copy(worn.position).addScaledVector(carFwd, -0.22);
          this.solveTwoBoneIK(offTech.leftArmIK, gripL, techTorsoQuat);
          this.solveTwoBoneIK(offTech.rightArmIK, gripR, techTorsoQuat);
        } else if (offTech.leftArmIK && offTech.rightArmIK && offTech.torsoGroup) {
          // Poised ready beside wheel perimeter before pull-off, or lowering hands cleanly at exit
          offTech.group.updateMatrixWorld(true);
          offTech.torsoGroup.getWorldQuaternion(techTorsoQuat);
          carModel.getSpindleWorldTransform(ci, spindlePos, axleOutDir, hubQuat);
          const readyBlend = enterW * (1 - exitW);
          const readyPos = PitStopManager._sTempV1.copy(spindlePos).addScaledVector(axleOutDir, 0.22);
          offTech.pelvisGroup?.getWorldPosition(PitStopManager._sStandbyRelaxTarget);
          PitStopManager._sStandbyRelaxTarget.y -= 0.16;
          gripL.lerpVectors(PitStopManager._sStandbyRelaxTarget, readyPos, readyBlend).addScaledVector(carFwd, 0.22 * readyBlend);
          gripR.lerpVectors(PitStopManager._sStandbyRelaxTarget, readyPos, readyBlend).addScaledVector(carFwd, -0.22 * readyBlend);
          this.solveTwoBoneIK(offTech.leftArmIK, gripL, techTorsoQuat);
          this.solveTwoBoneIK(offTech.rightArmIK, gripR, techTorsoQuat);
        }
      }

      // 2 Sidepod Stabilizers brace the car mid-chassis during pneumatic wheel-gun torque
      const sideStabSpecs: Array<{ role: CrewRoleType; latSign: number }> = [
        { role: 'side_stab_l', latSign: 1 },
        { role: 'side_stab_r', latSign: -1 },
      ];
      for (const spec of sideStabSpecs) {
        const stab = this.crewByRole.get(spec.role);
        if (!stab) continue;
        const enterW = quinticSmooth(Math.min(1.0, tyreClock / 0.12));
        const exitW = tyreClock > 0.88 ? quinticSmooth(Math.min(1.0, (tyreClock - 0.88) / 0.12)) : 0;
        const drop = 0.12 * enterW * (1 - exitW);
        if (exitW > 0) {
          stab.group.position.lerpVectors(stab.servicePos, stab.exitPos, exitW);
          this.applySteppingLocomotion(stab, exitW, 1.3, drop, 0.18 * (1 - exitW), 0.10 * (1 - exitW));
        } else {
          stab.group.position.lerpVectors(stab.standbyPos, stab.servicePos, enterW);
          this.applySteppingLocomotion(stab, enterW, 1.2, drop, 0.18 * enterW, 0.12 * enterW);
        }
        stab.group.rotation.y = stab.baseRotY;
        if (enterW > 0.45 && exitW < 0.25 && stab.leftArmIK && stab.rightArmIK && stab.torsoGroup) {
          stab.group.updateMatrixWorld(true);
          stab.torsoGroup.getWorldQuaternion(techTorsoQuat);
          const podBase = PitStopManager._sTempV1
            .copy(this.pitBoxPosition)
            .addScaledVector(carSideL, spec.latSign * 0.72);
          podBase.y = this.carElevatedY + 0.56;
          gripL.copy(podBase).addScaledVector(carFwd, spec.latSign * 0.22);
          gripR.copy(podBase).addScaledVector(carFwd, -spec.latSign * 0.22);
          this.solveTwoBoneIK(stab.leftArmIK, gripL, techTorsoQuat);
          this.solveTwoBoneIK(stab.rightArmIK, gripR, techTorsoQuat);
        }
      }

      // --- TRUE F1 REMOVE-AND-REPLACE AERO CHOREOGRAPHY ---
      const needsAnyFrontWork =
        this.pitNeedsFrontWingSwap ||
        this.pitInitialDamage.frontWingLeftDamage >= 0.16 ||
        this.pitInitialDamage.frontWingRightDamage >= 0.16 ||
        this.pitInitialDamage.frontCrumple > 0.1;
      const needsAnyRearWork =
        this.pitNeedsRearWingRepair ||
        this.pitInitialDamage.rearCrumple > 0.1 ||
        this.pitInitialDamage.oilLeak > 0.05;

      const aeroFrontL = this.crewByRole.get('aero_front');
      const aeroFrontR = this.crewByRole.get('aero_front_r');
      const fwActive = needsAnyFrontWork || this.pitNeedsBodyworkRepair;

      const applyLocalPropPose = (
        obj: THREE.Object3D,
        rootFwd: number,
        rootY: number,
        pose: { fwd: number; latL: number; y: number; pitchX: number; yawY: number },
        minFloorY: number = -0.025
      ): void => {
        obj.position
          .copy(this.pitBoxPosition)
          .addScaledVector(carFwd, rootFwd + pose.fwd)
          .addScaledVector(carSideL, pose.latL);
        obj.position.y = Math.max(minFloorY, rootY + pose.y);
        obj.rotation.order = 'YXZ';
        obj.rotation.set(pose.pitchX, this.pitBoxYaw + pose.yawY, 0);
        obj.updateMatrixWorld(true);
      };

      let fwSwapPhase: ReturnType<typeof computeFrontWingSwapPhase> | null = null;
      if (fwActive && this.pitNeedsFrontWingSwap) {
        const fwSwapT = Math.max(0, Math.min(1.0, serviceT / 0.88));
        fwSwapPhase = computeFrontWingSwapPhase(fwSwapT);

        // Toggle car wing atomically with exact zero-pop handoff at FRONT_WING_MOUNT_FWD
        if (!fwSwapPhase.carWingAttached && !this.hasAppliedFrontWingDetach) {
          this.hasAppliedFrontWingDetach = true;
          carModel.setFrontWingAssemblyVisible(false);
          const popPos = PitStopManager._sTempV1.copy(this.pitBoxPosition).addScaledVector(carFwd, 2.02);
          popPos.y = this.carElevatedY + 0.24;
          particles.emitPneumaticBlast(popPos, PitStopManager._sTempV2.set(0, 0.7, 0), 5);
          audio.triggerWheelGunRattle();
          this.radioMessage = 'RETIRANDO ALERÓN DAÑADO · PREPARANDO REPUESTO';
        }
        if (fwSwapPhase.stage === 'lock' && !this.hasAppliedFrontWingRefit) {
          this.hasAppliedFrontWingRefit = true;
          physics.damage.frontWingLeftDetached = false;
          physics.damage.frontWingRightDetached = false;
          physics.damage.frontWingLeftUpperFlapDetached = false;
          physics.damage.frontWingRightUpperFlapDetached = false;
          physics.damage.endplateLeftDetached = false;
          physics.damage.endplateRightDetached = false;
          physics.damage.frontWingLeftDragging = false;
          physics.damage.frontWingRightDragging = false;
          physics.damage.frontWingLeftTetherHealth = 1.0;
          physics.damage.frontWingRightTetherHealth = 1.0;
          physics.damage.frontWingLeftDamage = 0;
          physics.damage.frontWingRightDamage = 0;
          physics.damage.frontCrumple = 0;
          carModel.repairFrontWingVisuals();
          const lockPos = PitStopManager._sTempV1.copy(this.pitBoxPosition).addScaledVector(carFwd, 2.08);
          lockPos.y = this.carElevatedY + 0.22;
          particles.emitPneumaticBlast(lockPos, PitStopManager._sTempV2.set(0, 1, 0), 6);
          particles.emitNutTorqueSparks(lockPos, 6);
          this.pendingCameraTrauma = Math.min(1.0, this.pendingCameraTrauma + 0.16);
          audio.triggerWheelGunRattle();
          this.radioMessage = this.pitNeedsRearWingRepair
            ? 'MORRO NUEVO ANCLADO · CAMBIANDO DRS TRASERO'
            : 'MORRO Y ALERÓN NUEVOS ANCLADOS';
        }

        carModel.setFrontWingAssemblyVisible(fwSwapPhase.carWingAttached);

        if (this.damagedFrontWingGroup) {
          this.damagedFrontWingGroup.visible = fwSwapPhase.showDamagedWing;
          if (fwSwapPhase.showDamagedWing) {
            applyLocalPropPose(
              this.damagedFrontWingGroup,
              FRONT_WING_MOUNT_FWD,
              this.carElevatedY,
              fwSwapPhase.damagedWingPose,
              -0.025
            );
          }
        }
        if (this.spareFrontWingGroup) {
          this.spareFrontWingGroup.visible = fwSwapPhase.showNewWing;
          if (fwSwapPhase.showNewWing) {
            applyLocalPropPose(
              this.spareFrontWingGroup,
              FRONT_WING_MOUNT_FWD,
              this.carElevatedY,
              fwSwapPhase.newWingPose,
              -0.025
            );
          }
        }
      } else {
        if (this.spareFrontWingGroup) this.spareFrontWingGroup.visible = false;
        if (this.damagedFrontWingGroup) this.damagedFrontWingGroup.visible = false;
        carModel.setFrontWingAssemblyVisible(true);
      }

      const animateFrontAeroPair = (tech: PitCrewMember | undefined, isLeftSide: boolean): void => {
        if (!tech) return;
        if (!fwActive) {
          tech.group.position.copy(tech.standbyPos);
          tech.group.rotation.y = tech.baseRotY;
          this.resetCrewPose(tech);
          return;
        }
        if (fwSwapPhase) {
          if (fwSwapPhase.exitBlend > 0) {
            const u = fwSwapPhase.exitBlend;
            tech.group.position.lerpVectors(tech.servicePos, tech.exitPos, u);
            tech.group.rotation.y = tech.baseRotY;
            const drop = 0.22 * (1 - u);
            this.applySteppingLocomotion(tech, u, 1.4, drop, 0.22 * (1 - u), 0.12 * (1 - u));
            if (tech.leftArmIK) {
              tech.leftArmIK.shoulder.rotation.set(0.20 * u, 0, 0);
              tech.leftArmIK.elbow.rotation.set(0.30 * u, 0, 0);
            }
            if (tech.rightArmIK) {
              tech.rightArmIK.shoulder.rotation.set(0.20 * u, 0, 0);
              tech.rightArmIK.elbow.rotation.set(0.30 * u, 0, 0);
            }
          } else {
            const basePos = PitStopManager._sTempV1.lerpVectors(
              tech.standbyPos,
              tech.servicePos,
              fwSwapPhase.enterBlend
            );
            basePos
              .addScaledVector(carFwd, fwSwapPhase.mechanicOffsetFwd)
              .addScaledVector(carSideL, fwSwapPhase.mechanicOffsetLatL);
            const carryOffsetDist = Math.hypot(fwSwapPhase.mechanicOffsetFwd, fwSwapPhase.mechanicOffsetLatL);
            const walkBlend = fwSwapPhase.enterBlend < 0.99
              ? fwSwapPhase.enterBlend
              : Math.min(1, carryOffsetDist / 2.0);

            tech.group.position.copy(basePos);
            // Face naturally toward wing endplate center while carrying/working
            let targetYaw = tech.baseRotY;
            if (carryOffsetDist > 0.15) {
              const targetWingGroup =
                fwSwapPhase.handsTarget === 'damaged_wing'
                  ? this.damagedFrontWingGroup
                  : fwSwapPhase.handsTarget === 'new_wing'
                    ? this.spareFrontWingGroup
                    : undefined;
              if (targetWingGroup) {
                const dxW = targetWingGroup.position.x - tech.group.position.x;
                const dzW = targetWingGroup.position.z - tech.group.position.z;
                if (dxW * dxW + dzW * dzW > 0.04) {
                  targetYaw = getNearestAngle(tech.baseRotY, Math.atan2(dxW, dzW));
                }
              }
            }
            tech.group.rotation.y = targetYaw;

            const drop = 0.22 * fwSwapPhase.crouch;
            this.applySteppingLocomotion(tech, walkBlend, 1.8, drop, 0.24 * fwSwapPhase.crouch, 0.13 * fwSwapPhase.crouch);

            if (tech.leftArmIK && tech.rightArmIK && tech.torsoGroup) {
              tech.group.updateMatrixWorld(true);
              tech.torsoGroup.getWorldQuaternion(techTorsoQuat);
              let marker: THREE.Object3D | undefined;
              if (fwSwapPhase.handsTarget === 'damaged_wing') {
                marker = isLeftSide ? this.damagedFrontWingLeftGrip : this.damagedFrontWingRightGrip;
              } else if (fwSwapPhase.handsTarget === 'new_wing') {
                marker = isLeftSide ? this.spareFrontWingLeftGrip : this.spareFrontWingRightGrip;
              }
              if (marker) {
                marker.getWorldPosition(PitStopManager._sTempV2);
                gripL.copy(PitStopManager._sTempV2).addScaledVector(carFwd, isLeftSide ? 0.08 : -0.08);
                gripR.copy(PitStopManager._sTempV2).addScaledVector(carFwd, isLeftSide ? -0.08 : 0.08);
                gripL.y += 0.025;
                gripR.y -= 0.025;
                this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
                this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              } else if (fwSwapPhase.handsTarget === 'car_wing') {
                const ep = PitStopManager._sTempV2
                  .copy(this.pitBoxPosition)
                  .addScaledVector(carFwd, FRONT_WING_MOUNT_FWD + 0.02)
                  .addScaledVector(carSideL, isLeftSide ? 0.88 : -0.88);
                ep.y = this.carElevatedY + 0.18 + Math.sin(t * 14.0) * 0.015;
                gripL.copy(ep).addScaledVector(carFwd, 0.08);
                gripR.copy(ep).addScaledVector(carFwd, -0.08);
                this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
                this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
              } else {
                tech.leftArmIK.shoulder.rotation.set(0.28, 0, 0);
                tech.leftArmIK.elbow.rotation.set(0.42, 0, 0);
                tech.rightArmIK.shoulder.rotation.set(0.28, 0, 0);
                tech.rightArmIK.elbow.rotation.set(0.42, 0, 0);
              }
            }
          }
          return;
        }

        // Minor front wing flap adjustment (no wing removal needed!)
        const minorDoneT = 0.45;
        if (serviceT < 0.14) {
          const w = quinticSmooth(serviceT / 0.14);
          tech.group.position.lerpVectors(tech.standbyPos, tech.servicePos, w);
          tech.group.rotation.y = tech.baseRotY;
          this.applySteppingLocomotion(tech, w, 1.2, 0.20 * w, 0.20 * w, 0.12 * w);
        } else if (serviceT < minorDoneT) {
          tech.group.position.copy(tech.servicePos);
          tech.group.rotation.y = tech.baseRotY;
          const workWave = Math.sin(t * 10.5 + (isLeftSide ? 0 : 0.7));
          if (tech.pelvisGroup) tech.pelvisGroup.position.y = this.getSafePelvisY(tech, 0.20);
          if (tech.torsoGroup) tech.torsoGroup.rotation.set(0.22 + workWave * 0.025, 0, 0);
          if (tech.leftLeg && tech.rightLeg) {
            this.solveLegIK(tech.leftLeg, 0.20, 0.12);
            this.solveLegIK(tech.rightLeg, 0.20, 0.12);
          }
          if (tech.leftArmIK && tech.rightArmIK && tech.torsoGroup) {
            tech.group.updateMatrixWorld(true);
            tech.torsoGroup.getWorldQuaternion(techTorsoQuat);
            const ep = PitStopManager._sTempV2
              .copy(this.pitBoxPosition)
              .addScaledVector(carFwd, FRONT_WING_MOUNT_FWD + 0.04)
              .addScaledVector(carSideL, isLeftSide ? 0.88 : -0.88);
            ep.y = this.carElevatedY + 0.20 + workWave * 0.025;
            gripL.copy(ep).addScaledVector(carFwd, 0.08);
            gripR.copy(ep).addScaledVector(carFwd, -0.08);
            this.solveTwoBoneIK(tech.leftArmIK, gripL, techTorsoQuat);
            this.solveTwoBoneIK(tech.rightArmIK, gripR, techTorsoQuat);
          }
        } else {
          const u = quinticSmooth(Math.min(1.0, (serviceT - minorDoneT) / 0.18));
          tech.group.position.lerpVectors(tech.servicePos, tech.exitPos, u);
          this.applySteppingLocomotion(tech, u, 1.3, 0.20 * (1 - u), 0.20 * (1 - u), 0.12 * (1 - u));
          if (tech.leftArmIK) {
            tech.leftArmIK.shoulder.rotation.set(0.22 * u, 0, 0);
            tech.leftArmIK.elbow.rotation.set(0.32 * u, 0, 0);
          }
          if (tech.rightArmIK) {
            tech.rightArmIK.shoulder.rotation.set(0.22 * u, 0, 0);
            tech.rightArmIK.elbow.rotation.set(0.32 * u, 0, 0);
          }
        }
      };
      animateFrontAeroPair(aeroFrontL, true);
      animateFrontAeroPair(aeroFrontR, false);

      // Rear Wing DRS Remove-and-Replace & Calibration
      const aeroRear = this.crewByRole.get('aero_rear');
      if (aeroRear) {
        if (needsAnyRearWork || this.pitNeedsBodyworkRepair) {
          if (this.pitNeedsRearWingRepair) {
            const rwSwapPhase = computeRearDrsSwapPhase(Math.max(0, Math.min(1.0, serviceT / 0.94)));
            if (!rwSwapPhase.carDrsAttached && !this.hasAppliedRearDrsDetach) {
              this.hasAppliedRearDrsDetach = true;
              carModel.setDrsFlapVisible(false);
              const popPos = PitStopManager._sTempV1.copy(this.pitBoxPosition).addScaledVector(carFwd, REAR_DRS_MOUNT_FWD);
              popPos.y = this.carElevatedY + REAR_DRS_MOUNT_Y;
              particles.emitPneumaticBlast(popPos, PitStopManager._sTempV2.set(0, 0.8, 0), 4);
              audio.triggerWheelGunRattle();
            }
            if (rwSwapPhase.stage === 'calibrate' && !this.hasAppliedRearWingRefit) {
              this.hasAppliedRearWingRefit = true;
              physics.damage.rearWingLeftDetached = false;
              physics.damage.rearWingRightDetached = false;
              physics.damage.drsFlapBroken = false;
              physics.damage.wingLoose = false;
              physics.damage.wingDamageAmount = 0;
              carModel.repairRearWingVisuals();
              const rwPos = PitStopManager._sTempV1.copy(this.pitBoxPosition).addScaledVector(carFwd, REAR_DRS_MOUNT_FWD);
              rwPos.y = this.carElevatedY + REAR_DRS_MOUNT_Y;
              particles.emitPneumaticBlast(rwPos, PitStopManager._sTempV2.set(0, 0.8, 0), 6);
              particles.emitNutTorqueSparks(rwPos, 7);
              this.pendingCameraTrauma = Math.min(1.0, this.pendingCameraTrauma + 0.14);
              audio.triggerWheelGunRattle();
              this.radioMessage = 'ALERÓN TRASERO Y DRS NUEVOS · BAJANDO GATOS';
            }

            carModel.setDrsFlapVisible(rwSwapPhase.carDrsAttached);
            if (this.damagedDrsFlapGroup) {
              this.damagedDrsFlapGroup.visible = rwSwapPhase.showDamagedFlap;
              if (rwSwapPhase.showDamagedFlap) {
                applyLocalPropPose(
                  this.damagedDrsFlapGroup,
                  REAR_DRS_MOUNT_FWD,
                  this.carElevatedY + REAR_DRS_MOUNT_Y,
                  rwSwapPhase.damagedFlapOffset,
                  0.05
                );
              }
            }
            if (this.spareDrsFlapGroup) {
              this.spareDrsFlapGroup.visible = rwSwapPhase.showNewFlap;
              if (rwSwapPhase.showNewFlap) {
                applyLocalPropPose(
                  this.spareDrsFlapGroup,
                  REAR_DRS_MOUNT_FWD,
                  this.carElevatedY + REAR_DRS_MOUNT_Y,
                  rwSwapPhase.newFlapOffset,
                  0.05
                );
              }
            }

            if (rwSwapPhase.exitBlend > 0) {
              const u = rwSwapPhase.exitBlend;
              aeroRear.group.position
                .lerpVectors(aeroRear.servicePos, aeroRear.exitPos, u)
                .addScaledVector(carFwd, -0.24 * Math.sin(u * Math.PI));
              this.applySteppingLocomotion(aeroRear, u, 1.3, 0.16 * (1 - u), 0.18 * (1 - u), 0.10 * (1 - u));
              if (aeroRear.leftArmIK) {
                aeroRear.leftArmIK.shoulder.rotation.set(0.22 * u, 0, 0);
                aeroRear.leftArmIK.elbow.rotation.set(0.32 * u, 0, 0);
              }
              if (aeroRear.rightArmIK) {
                aeroRear.rightArmIK.shoulder.rotation.set(0.22 * u, 0, 0);
                aeroRear.rightArmIK.elbow.rotation.set(0.32 * u, 0, 0);
              }
              if (this.drsToolMesh) this.drsToolMesh.visible = false;
            } else {
              aeroRear.group.position
                .lerpVectors(aeroRear.standbyPos, aeroRear.servicePos, rwSwapPhase.enterBlend)
                .addScaledVector(carFwd, -0.24 * Math.sin(rwSwapPhase.enterBlend * Math.PI));
              aeroRear.group.rotation.y = aeroRear.baseRotY;
              this.applySteppingLocomotion(
                aeroRear,
                rwSwapPhase.enterBlend,
                1.2,
                0.16 * rwSwapPhase.enterBlend,
                0.20 * rwSwapPhase.enterBlend,
                0.11 * rwSwapPhase.enterBlend
              );
              if (aeroRear.headGroup) aeroRear.headGroup.rotation.set(-0.22 * rwSwapPhase.enterBlend, 0, 0);

              const targetObj = rwSwapPhase.showDamagedFlap
                ? this.damagedDrsFlapGroup
                : rwSwapPhase.showNewFlap
                  ? this.spareDrsFlapGroup
                  : undefined;
              const drsLocal = computeDrsCalibrationTargetLocal(t, this.carElevatedY);
              const drsWorld = PitStopManager._sTempV1
                .copy(this.pitBoxPosition)
                .addScaledVector(carFwd, drsLocal.fwd)
                .addScaledVector(carSideL, drsLocal.latL);
              drsWorld.y = drsLocal.y;
              if (targetObj) {
                drsWorld.copy(targetObj.position).addScaledVector(carSideL, 0.38);
              }
              if (aeroRear.leftArmIK && aeroRear.rightArmIK && aeroRear.torsoGroup) {
                aeroRear.group.updateMatrixWorld(true);
                aeroRear.torsoGroup.getWorldQuaternion(techTorsoQuat);
                gripR.copy(drsWorld);
                gripL.copy(drsWorld).addScaledVector(carSideL, 0.16);
                gripL.y -= 0.08;
                this.solveTwoBoneIK(aeroRear.rightArmIK, gripR, techTorsoQuat);
                this.solveTwoBoneIK(aeroRear.leftArmIK, gripL, techTorsoQuat);
              }
              const showTool = rwSwapPhase.stage === 'unbolt' || rwSwapPhase.stage === 'calibrate';
              if (this.drsToolMesh) {
                this.drsToolMesh.visible = showTool;
                if (showTool) {
                  aeroRear.torsoGroup?.getWorldQuaternion(techTorsoQuat);
                  this.setToolWorldTransform(this.drsToolMesh, drsWorld, techTorsoQuat);
                }
              }
              if (showTool && t - this.lastDrsSparkTime > 0.22) {
                particles.emitNutTorqueSparks(drsWorld, 3);
                this.lastDrsSparkTime = t;
              }
            }
          } else {
            // Minor rear calibration (no DRS flap removal)
            if (this.damagedDrsFlapGroup) this.damagedDrsFlapGroup.visible = false;
            if (this.spareDrsFlapGroup) this.spareDrsFlapGroup.visible = false;
            carModel.setDrsFlapVisible(true);
            const rwDoneT = 0.72;
            if (serviceT < 0.14) {
              const w = quinticSmooth(serviceT / 0.14);
              aeroRear.group.position
                .lerpVectors(aeroRear.standbyPos, aeroRear.servicePos, w)
                .addScaledVector(carFwd, -0.24 * Math.sin(w * Math.PI));
              aeroRear.group.rotation.y = aeroRear.baseRotY;
              this.applySteppingLocomotion(aeroRear, w, 1.2, 0.16 * w, 0.18 * w, 0.10 * w);
              if (this.drsToolMesh) this.drsToolMesh.visible = false;
            } else if (serviceT < rwDoneT) {
              aeroRear.group.position.copy(aeroRear.servicePos);
              aeroRear.group.rotation.y = aeroRear.baseRotY;
              const drsLocal = computeDrsCalibrationTargetLocal(t, this.carElevatedY);
              const drsWorld = PitStopManager._sTempV1
                .copy(this.pitBoxPosition)
                .addScaledVector(carFwd, drsLocal.fwd)
                .addScaledVector(carSideL, drsLocal.latL);
              drsWorld.y = drsLocal.y;
              if (aeroRear.pelvisGroup) aeroRear.pelvisGroup.position.y = this.getSafePelvisY(aeroRear, 0.16);
              if (aeroRear.leftLeg && aeroRear.rightLeg) {
                this.solveLegIK(aeroRear.leftLeg, 0.16, 0.12);
                this.solveLegIK(aeroRear.rightLeg, 0.16, 0.12);
              }
              if (aeroRear.torsoGroup) aeroRear.torsoGroup.rotation.set(0.20 + Math.sin(t * 9.0) * 0.025, 0, 0);
              if (aeroRear.headGroup) aeroRear.headGroup.rotation.set(-0.22, 0, 0);
              if (aeroRear.leftArmIK && aeroRear.rightArmIK && aeroRear.torsoGroup) {
                aeroRear.group.updateMatrixWorld(true);
                aeroRear.torsoGroup.getWorldQuaternion(techTorsoQuat);
                gripR.copy(drsWorld);
                gripL.copy(drsWorld).addScaledVector(carSideL, 0.16);
                gripL.y -= 0.08;
                this.solveTwoBoneIK(aeroRear.rightArmIK, gripR, techTorsoQuat);
                this.solveTwoBoneIK(aeroRear.leftArmIK, gripL, techTorsoQuat);
              }
              if (this.drsToolMesh) {
                this.drsToolMesh.visible = true;
                aeroRear.torsoGroup?.getWorldQuaternion(techTorsoQuat);
                this.setToolWorldTransform(this.drsToolMesh, drsWorld, techTorsoQuat);
              }
              if (needsAnyRearWork && t - this.lastDrsSparkTime > 0.24) {
                particles.emitNutTorqueSparks(drsWorld, 3);
                this.lastDrsSparkTime = t;
              }
            } else {
              const u = quinticSmooth(Math.min(1.0, (serviceT - rwDoneT) / 0.14));
              aeroRear.group.position
                .lerpVectors(aeroRear.servicePos, aeroRear.exitPos, u)
                .addScaledVector(carFwd, -0.24 * Math.sin(u * Math.PI));
              this.applySteppingLocomotion(aeroRear, u, 1.2, 0.16 * (1 - u), 0.18 * (1 - u), 0.10 * (1 - u));
              if (aeroRear.leftArmIK) {
                aeroRear.leftArmIK.shoulder.rotation.set(0.22 * u, 0, 0);
                aeroRear.leftArmIK.elbow.rotation.set(0.32 * u, 0, 0);
              }
              if (aeroRear.rightArmIK) {
                aeroRear.rightArmIK.shoulder.rotation.set(0.22 * u, 0, 0);
                aeroRear.rightArmIK.elbow.rotation.set(0.32 * u, 0, 0);
              }
              if (this.drsToolMesh) this.drsToolMesh.visible = false;
            }
          }
        } else {
          aeroRear.group.position.copy(aeroRear.standbyPos);
          aeroRear.group.rotation.y = aeroRear.baseRotY;
          this.resetCrewPose(aeroRear);
          if (this.damagedDrsFlapGroup) this.damagedDrsFlapGroup.visible = false;
          if (this.spareDrsFlapGroup) this.spareDrsFlapGroup.visible = false;
          if (this.drsToolMesh) this.drsToolMesh.visible = false;
          carModel.setDrsFlapVisible(true);
        }
      }

      // Staged mechanical/structural restoration calibrated smoothly across the service window
      const mechT = quinticSmooth(Math.max(0, Math.min(1.0, (serviceT - 0.12) / 0.78)));
      physics.damage.overallHealth = THREE.MathUtils.lerp(this.pitInitialDamage.overallHealth, 100, mechT);
      physics.damage.engineHealth = THREE.MathUtils.lerp(this.pitInitialDamage.engineHealth, 100, mechT);
      physics.damage.suspensionLeft = THREE.MathUtils.lerp(this.pitInitialDamage.suspensionLeft, 100, mechT);
      physics.damage.suspensionRight = THREE.MathUtils.lerp(this.pitInitialDamage.suspensionRight, 100, mechT);
      physics.damage.rearCrumple = THREE.MathUtils.lerp(this.pitInitialDamage.rearCrumple, 0, mechT);
      physics.damage.suspensionCamberFL = THREE.MathUtils.lerp(this.pitInitialDamage.camberFL, 0, mechT);
      physics.damage.suspensionCamberFR = THREE.MathUtils.lerp(this.pitInitialDamage.camberFR, 0, mechT);
      physics.damage.suspensionCamberRL = THREE.MathUtils.lerp(this.pitInitialDamage.camberRL, 0, mechT);
      physics.damage.suspensionCamberRR = THREE.MathUtils.lerp(this.pitInitialDamage.camberRR, 0, mechT);
      physics.damage.coolantLeakIntensity = THREE.MathUtils.lerp(this.pitInitialDamage.coolantLeak, 0, Math.min(1.0, mechT * 1.25));
      physics.damage.oilLeakIntensity = THREE.MathUtils.lerp(this.pitInitialDamage.oilLeak, 0, Math.min(1.0, mechT * 1.25));
      physics.damage.isTotaled = false;
      physics.damage.dnfReason = null;

      // Minor front wing trim fade (full swaps already restored atomically at lock!)
      if (!this.pitNeedsFrontWingSwap) {
        const fwFadeT = quinticSmooth(Math.min(1.0, serviceT / 0.42));
        physics.damage.frontCrumple = THREE.MathUtils.lerp(this.pitInitialDamage.frontCrumple, 0, fwFadeT);
        physics.damage.frontWingLeftDamage = THREE.MathUtils.lerp(this.pitInitialDamage.frontWingLeftDamage, 0, fwFadeT);
        physics.damage.frontWingRightDamage = THREE.MathUtils.lerp(this.pitInitialDamage.frontWingRightDamage, 0, fwFadeT);
        if (serviceT >= 0.42 && !this.hasAppliedFrontWingRefit) {
          this.hasAppliedFrontWingRefit = true;
          carModel.repairFrontWingVisuals();
        }
      }

      // Minor rear wing fade (full DRS swaps already restored atomically at calibrate!)
      if (!this.pitNeedsRearWingRepair) {
        const rwFadeT = quinticSmooth(Math.min(1.0, serviceT / 0.55));
        physics.damage.wingDamageAmount = THREE.MathUtils.lerp(this.pitInitialDamage.wingDamageAmount, 0, rwFadeT);
        if (serviceT >= 0.55 && !this.hasAppliedRearWingRefit) {
          this.hasAppliedRearWingRefit = true;
          carModel.repairRearWingVisuals();
        }
      }

      physics.pitRepairProgress = serviceT;
    }
    // =========================================================================
    // STAGE 4: JACKS DROP & SUSPENSION SLAM PHYSICS (total - 0.6s to total)
    // =========================================================================
    else if (t < total) {
      this.phase = 'jacks_down';

      // One-shot final vehicle & tire restoration on entering jacks_down (avoids resetting visuals 60x/s!)
      if (!this.hasFinalizedRepairInJacksDown) {
        this.hasFinalizedRepairInJacksDown = true;
        physics.setTireCompound(this.nextTireCompound);
        physics.repairFull();
        carModel.setTireCompoundVisuals(physics.tireCompound);
        carModel.repairWingVisuals();
        carModel.setFrontWingAssemblyVisible(true);
        carModel.setDrsFlapVisible(true);
        carModel.setAllWheelsVisible(true);
        carModel.resetWheelOffsets();
        carModel.setBrakeDiscThermalGlow(0.0);
        if (this.spareFrontWingGroup) this.spareFrontWingGroup.visible = false;
        if (this.spareDrsFlapGroup) this.spareDrsFlapGroup.visible = false;
        if (this.damagedDrsFlapGroup) this.damagedDrsFlapGroup.visible = false;
      }

      physics.position.x = this.pitBoxPosition.x;
      physics.position.z = this.pitBoxPosition.z;
      physics.prevPosition.x = this.pitBoxPosition.x;
      physics.prevPosition.y = physics.position.y;
      physics.prevPosition.z = this.pitBoxPosition.z;
      physics.yaw = getNearestAngle(physics.yaw, this.pitBoxYaw);
      physics.prevYaw = physics.yaw;

      const dropTimeProgress = Math.max(0, Math.min(1.0, (t - (total - 0.6)) / 0.6));

      // Realistic gravitational drop & suspension compression settle
      if (dropTimeProgress < 0.28) {
        // Fast gravitational drop (0.20m -> 0.0m)
        const fallRatio = dropTimeProgress / 0.28;
        this.carElevatedY = (1.0 - Math.pow(fallRatio, 2)) * 0.20;

        if (!this.hasTriggeredJackDownSound && fallRatio > 0.85) {
          audio.triggerPneumaticJack(false);
          this.hasTriggeredJackDownSound = true;
          this.pendingCameraTrauma = Math.min(1.0, this.pendingCameraTrauma + 0.42);
          const fwdDrop = PitStopManager._sForwardDir.set(Math.sin(this.pitBoxYaw), 0, Math.cos(this.pitBoxYaw));
          PitStopManager._sTempV1.copy(this.pitBoxPosition).addScaledVector(fwdDrop, 1.45);
          PitStopManager._sTempV1.y = 0.08;
          particles.emitPneumaticBlast(PitStopManager._sTempV1, PitStopManager._sTempV2.set(0, 0.85, 0), 7);
          PitStopManager._sTempV1.copy(this.pitBoxPosition).addScaledVector(fwdDrop, -1.45);
          PitStopManager._sTempV1.y = 0.08;
          particles.emitPneumaticBlast(PitStopManager._sTempV1, PitStopManager._sTempV2.set(0, 0.85, 0), 7);
        }
      } else {
        // Touchdown: Fluid critically-damped suspension settle smoothly dissipating to 0.0 before launch
        const bounceT = (dropTimeProgress - 0.28) / 0.72;
        this.carElevatedY = Math.sin(bounceT * Math.PI) * Math.exp(-bounceT * 4.2) * -0.016;
      }

      if (!this.hasTriggeredRadioExit) {
        this.radioMessage = '¡LUZ VERDE! 3, 2, 1... ¡GO GO GO!';
        audio.triggerPitRadio('go');
        this.hasTriggeredRadioExit = true;
      }

      // FRONT JACK OPERATOR: Releases articulated lever & steps back cleanly pulling trolley jack clear
      const fj = this.crewByRole.get('front_jack');
      if (fj) {
        fj.group.position.lerpVectors(fj.servicePos, fj.exitPos, dropTimeProgress);
        fj.group.position.y = 0;
        fj.group.rotation.y = fj.baseRotY;
        this.applyJackKinematics(fj, 1 - dropTimeProgress);
        this.applySteppingLocomotion(fj, dropTimeProgress, 1.4, 0.20 * (1 - dropTimeProgress), 0.18 * (1 - dropTimeProgress), 0.10);
      }

      // REAR JACK OPERATOR: Releases articulated lever & steps aside cleanly
      const rj = this.crewByRole.get('rear_jack');
      if (rj) {
        rj.group.position.lerpVectors(rj.servicePos, rj.exitPos, dropTimeProgress);
        rj.group.position.y = 0;
        rj.group.rotation.y = rj.baseRotY;
        this.applyJackKinematics(rj, 1 - dropTimeProgress);
        this.applySteppingLocomotion(rj, dropTimeProgress, 1.4, 0.20 * (1 - dropTimeProgress), 0.18 * (1 - dropTimeProgress), 0.10);
      }
      if (this.drsToolMesh) this.drsToolMesh.visible = false;

      // Crew mechanics smoothly step into exit slots and relax arms/torso without 1-frame snaps
      const exitLerp = 1.0 - Math.exp(-12.0 * dt);
      const relaxArms = 1.0 - Math.exp(-10.0 * dt);
      this.crewMembers.forEach((m) => {
        if (!m.type.includes('jack') && m.type !== 'lollipop') {
          const distRemaining = m.group.position.distanceTo(m.exitPos);
          m.group.position.lerpVectors(m.group.position, m.exitPos, exitLerp);
          m.group.position.y = THREE.MathUtils.lerp(m.group.position.y, 0, exitLerp);
          if (distRemaining > 0.04) {
            this.applySteppingLocomotion(m, dropTimeProgress, 1.5, 0, 0, 0.05);
          } else {
            if (m.pelvisGroup) {
              m.pelvisGroup.position.y = THREE.MathUtils.lerp(m.pelvisGroup.position.y, this.getSafePelvisY(m, 0), exitLerp);
            }
            if (m.leftLeg && m.rightLeg) {
              m.leftLeg.hip.rotation.x = THREE.MathUtils.lerp(m.leftLeg.hip.rotation.x, 0, exitLerp);
              m.leftLeg.knee.rotation.x = THREE.MathUtils.lerp(m.leftLeg.knee.rotation.x, 0, exitLerp);
              m.leftLeg.ankle.rotation.x = THREE.MathUtils.lerp(m.leftLeg.ankle.rotation.x, 0, exitLerp);
              m.rightLeg.hip.rotation.x = THREE.MathUtils.lerp(m.rightLeg.hip.rotation.x, 0, exitLerp);
              m.rightLeg.knee.rotation.x = THREE.MathUtils.lerp(m.rightLeg.knee.rotation.x, 0, exitLerp);
              m.rightLeg.ankle.rotation.x = THREE.MathUtils.lerp(m.rightLeg.ankle.rotation.x, 0, exitLerp);
            }
          }
          if (m.torsoGroup) {
            m.torsoGroup.rotation.x = THREE.MathUtils.lerp(m.torsoGroup.rotation.x, 0, exitLerp);
            m.torsoGroup.rotation.y = THREE.MathUtils.lerp(m.torsoGroup.rotation.y, 0, exitLerp);
            m.torsoGroup.rotation.z = THREE.MathUtils.lerp(m.torsoGroup.rotation.z, 0, exitLerp);
          }
          if (m.rightArmIK) {
            m.rightArmIK.shoulder.rotation.x = THREE.MathUtils.lerp(m.rightArmIK.shoulder.rotation.x, 0.22, relaxArms);
            m.rightArmIK.shoulder.rotation.y = THREE.MathUtils.lerp(m.rightArmIK.shoulder.rotation.y, 0, relaxArms);
            m.rightArmIK.shoulder.rotation.z = THREE.MathUtils.lerp(m.rightArmIK.shoulder.rotation.z, -0.06, relaxArms);
            m.rightArmIK.elbow.rotation.x = THREE.MathUtils.lerp(m.rightArmIK.elbow.rotation.x, 0.30, relaxArms);
            m.rightArmIK.elbow.rotation.y = THREE.MathUtils.lerp(m.rightArmIK.elbow.rotation.y, 0, relaxArms);
            m.rightArmIK.elbow.rotation.z = THREE.MathUtils.lerp(m.rightArmIK.elbow.rotation.z, 0, relaxArms);
          }
          if (m.leftArmIK) {
            m.leftArmIK.shoulder.rotation.x = THREE.MathUtils.lerp(m.leftArmIK.shoulder.rotation.x, 0.22, relaxArms);
            m.leftArmIK.shoulder.rotation.y = THREE.MathUtils.lerp(m.leftArmIK.shoulder.rotation.y, 0, relaxArms);
            m.leftArmIK.shoulder.rotation.z = THREE.MathUtils.lerp(m.leftArmIK.shoulder.rotation.z, 0.06, relaxArms);
            m.leftArmIK.elbow.rotation.x = THREE.MathUtils.lerp(m.leftArmIK.elbow.rotation.x, 0.30, relaxArms);
            m.leftArmIK.elbow.rotation.y = THREE.MathUtils.lerp(m.leftArmIK.elbow.rotation.y, 0, relaxArms);
            m.leftArmIK.elbow.rotation.z = THREE.MathUtils.lerp(m.leftArmIK.elbow.rotation.z, 0, relaxArms);
          }
        }
      });

      // LOLLIPOP: Flips to bright green "GO!" & swings pole high while keeping both hands locked on grip markers
      if (this.lollipopDiscMat) {
        this.lollipopDiscMat.color.setHex(0x10b981);
        this.lollipopDiscMat.emissive.setHex(0x34d399);
      }
      const lpExit = this.crewByRole.get('lollipop');
      if (lpExit) {
        lpExit.group.position.lerpVectors(lpExit.servicePos, lpExit.exitPos, quinticSmooth(dropTimeProgress));
        lpExit.group.rotation.y = lpExit.baseRotY;
        this.applySteppingLocomotion(lpExit, dropTimeProgress, 1.0, 0, 0, 0.06);
        this.applyLollipopKinematics(lpExit, quinticSmooth(dropTimeProgress));
      }
    }
    // =========================================================================
    // STAGE 5: PIT SERVICE COMPLETE - IMMEDIATE HANDOVER TO DRIVER ON GREEN LIGHT!
    // =========================================================================
    else {
      // Jacks down complete, wheels changed, green light lit!
      // Immediately terminate pit animation, unlock controls at 0 km/h and display "¡LUZ VERDE, SAL!" for 0.6s
      this.phase = 'none';
      this.isBoxNotified = false;
      this.hasCrossedPitEntryLine = false;
      this.carElevatedY = 0;
      carModel.setAllWheelsVisible(true);
      carModel.resetWheelOffsets();
      if (this.spareFrontWingGroup) this.spareFrontWingGroup.visible = false;
      if (this.damagedFrontWingGroup) this.damagedFrontWingGroup.visible = false;
      if (this.spareDrsFlapGroup) this.spareDrsFlapGroup.visible = false;
      if (this.damagedDrsFlapGroup) this.damagedDrsFlapGroup.visible = false;

      physics.setTireCompound(this.nextTireCompound);
      physics.repairFull();
      carModel.setTireCompoundVisuals(physics.tireCompound);
      carModel.repairWingVisuals();
      carModel.setFrontWingAssemblyVisible(true);
      carModel.setDrsFlapVisible(true);

      if (!this.hasTriggeredChime) {
        audio.triggerPitChime();
        this.hasTriggeredChime = true;
      }

      physics.isLockedInPit = false;
      physics.speed = 0; // Stationary at 0 km/h for player manual acceleration launch
      physics.gear = 1;
      physics.rpm = 1200;
      physics.visualSteerAngle = 0;
      physics.steerAngle = 0;
      physics.pitch = 0;
      physics.roll = 0;
      if (inputs) {
        inputs.brake = 0;
        inputs.handbrake = false;
      }

      // Crew mechanics step into clear exit positions
      this.crewMembers.forEach((m) => {
        m.group.position.copy(m.exitPos);
        m.group.position.y = 0;
      });

      // Keep lollipop green and raised
      if (this.lollipopDiscMat) {
        this.lollipopDiscMat.color.setHex(0x10b981);
        this.lollipopDiscMat.emissive.setHex(0x34d399);
      }

      this.cooldownTimer = 8.0;
      this.greenLightAlertTimer = 0.6; // 0.6s green light HUD notification
      this.radioMessage = 'Luz verde, ¡ Sal !';
      if (audio) {
        audio.triggerPitRadio('go');
      }

      this.resetWheelProps();
      if (this.drsToolMesh) this.drsToolMesh.visible = false;
      this.pendingCameraTrauma = 0;
      this.crewMembers.forEach((m) => {
        m.group.position.copy(m.exitPos);
        m.group.position.y = 0;
        m.group.rotation.y = m.baseRotY;
        this.resetCrewPose(m);
        if (m.type === 'lollipop') {
          this.applyLollipopKinematics(m, 1.0);
        }
      });
    }

    this.displayBoardTimer += dt;
    if (this.displayBoardTimer >= 0.4) {
      this.displayBoardTimer = 0;
      this.updateDisplayBoard();
    }
  }

  /**
   * Update the Pit Wall LED telemetry texture - eliminated per user request
   */
  private updateDisplayBoard(): void {
    // Digital Pit Wall Billboard and "CAR RELEASED" sign eliminated
  }

  /**
   * Deep cleanup of cloned/custom crew 3D geometries, materials and textures
   */
  private disposeCustomCrewBody(obj: THREE.Object3D): void {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposedTextures = new Set<THREE.Texture>();

    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        if (child.geometry && !disposedGeos.has(child.geometry)) {
          disposedGeos.add(child.geometry);
          child.geometry.dispose();
        }
        if (child.material) {
          const mats = (Array.isArray(child.material) ? child.material : [child.material]) as THREE.Material[];
          mats.forEach((m: THREE.Material) => {
            if (disposedMats.has(m)) return;
            disposedMats.add(m);
            const anyMat = m as any;
            const texProps = [
              'map', 'lightMap', 'aoMap', 'emissiveMap', 'bumpMap',
              'normalMap', 'displacementMap', 'roughnessMap', 'metalnessMap',
              'alphaMap', 'envMap'
            ];
            for (let i = 0; i < texProps.length; i++) {
              const tex = anyMat[texProps[i]];
              if (tex && typeof tex.dispose === 'function' && !disposedTextures.has(tex)) {
                disposedTextures.add(tex);
                tex.dispose();
              }
            }
            m.dispose();
          });
        }
      }
    });
  }

  /**
   * Load custom 3D model for pit crew mechanics (.glb, .gltf, .zip, .obj)
   */
  public async loadCustomCrewModel(file: File): Promise<{ success: boolean; name: string; error?: string }> {
    const gen = ++this.crewLoadGeneration;
    try {
      const importedData = await CrewModelImporter.loadFromFile(file);
      if (gen !== this.crewLoadGeneration) {
        // Obsolete or superseded async load; clean up imported group and abort
        this.disposeCustomCrewBody(importedData.rootGroup);
        return { success: false, name: file.name, error: 'Carga cancelada.' };
      }

      // Clean up existing crew member instances first
      this.crewMembers.forEach((m) => {
        m.proceduralBody.visible = false;
        if (m.customBody) {
          m.group.remove(m.customBody);
          m.customBody.visible = false;
          m.customBody = undefined;
        }
      });

      // Clean up previous custom prototype
      if (this.customCrewProto) {
        this.disposeCustomCrewBody(this.customCrewProto);
        this.customCrewProto = null;
      }

      this.isCustomCrew = true;
      this.currentCrewName = importedData.name;
      this.customCrewProto = importedData.rootGroup;

      // Hide consolidated static procedural crew during custom crew usage
      if (this.staticStandbyCrewGroup) {
        this.staticStandbyCrewGroup.visible = false;
      }

      this.crewMembers.forEach((m) => {
        const clone = importedData.rootGroup.clone(true);
        m.customBody = clone;
        m.group.add(clone);
        clone.visible = true;
      });

      return { success: true, name: importedData.name };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, name: '', error: msg };
    }
  }

  /**
   * Restore default high-detail procedural pit crew mechanics
   */
  public restoreDefaultCrew(): void {
    this.crewLoadGeneration++;
    this.isCustomCrew = false;
    this.currentCrewName = 'Pit Crew Apex Scuderia';

    this.crewMembers.forEach((m) => {
      if (m.customBody) {
        m.customBody.visible = false;
        m.group.remove(m.customBody);
        m.customBody = undefined;
      }
      m.proceduralBody.visible = (this.phase !== 'none');
    });

    if (this.customCrewProto) {
      this.disposeCustomCrewBody(this.customCrewProto);
      this.customCrewProto = null;
    }

    if (this.staticStandbyCrewGroup) {
      this.staticStandbyCrewGroup.visible = (this.phase === 'none');
    }
  }

  /**
   * Build 3D Pit Crew Mechanics and Equipment for Garage 02 (Rival/Player 2 at X = 22.0)
   * Guaranteed: EXACTLY TWO garages with mechanics in the entire pit lane (Garage 01 at -22.0, Garage 02 at +22.0)
   * Separated by 44 meters with the central VIP Paddock Club Lounge in between.
   * 
   * Fully static matrix-frozen architecture (0 CPU bone calculations & 0 texture uploads during races)
   */
  private buildRivalPitCrewsAndGarages(): void {
    const isSingapore = this.activeCircuitId === 'singapore_marina';
    const pBox = this.pitBoxPosition;
    const pYaw = this.pitBoxYaw;
    const F = isSingapore
      ? new THREE.Vector3(Math.sin(pYaw), 0, Math.cos(pYaw))
      : new THREE.Vector3(1, 0, 0);
    const L = isSingapore
      ? new THREE.Vector3(-0.989358, 0, 0.1455)
      : new THREE.Vector3(0, 0, 1);
    const R = isSingapore
      ? new THREE.Vector3(0.989358, 0, -0.1455)
      : new THREE.Vector3(0, 0, -1);

    const rivalTeams = isSingapore
      ? [
          {
            id: 'rival_garage2',
            name: 'GARAGE 02 · RIVAL NORD',
            center: pBox.clone().addScaledVector(F, -18.0),
            yaw: pYaw,
            suitColor: 0x2563eb,
            accentColor: 0x38bdf8,
            helmetColor: 0xf8fafc,
            jackColor: 0x1d4ed8,
          },
          {
            id: 'rival_garage4',
            name: 'GARAGE 04 · RIVAL SUD',
            center: pBox.clone().addScaledVector(F, 18.0),
            yaw: pYaw,
            suitColor: 0xdc2626,
            accentColor: 0xfacc15,
            helmetColor: 0x18181b,
            jackColor: 0xb91c1c,
          },
        ]
      : [
          {
            id: 'rival_p2',
            name: 'GARAGE 02 · PILOTO 2',
            center: new THREE.Vector3(this.rivalPitBoxX, 0, -110.5),
            yaw: Math.PI / 2,
            suitColor: 0xdc2626,
            accentColor: 0xfacc15,
            helmetColor: 0xf8fafc,
            jackColor: 0xdc2626,
          },
        ];

    const carbonBlackMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.5,
    });
    const visorMat = new THREE.MeshPhysicalMaterial({
      color: 0x050505,
      metalness: 0.95,
      roughness: 0.05,
      clearcoat: 1.0,
    });
    const toolMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.85,
      roughness: 0.2,
    });
    const alloyRimMat = new THREE.MeshStandardMaterial({
      color: 0x27272a,
      metalness: 0.9,
      roughness: 0.2,
    });
    const freshTireMat = new THREE.MeshStandardMaterial({
      color: 0x141416,
      roughness: 0.35,
    });

    const pzeroColors = [0xef4444, 0xfacc15, 0xffffff]; // Soft, Medium, Hard

    rivalTeams.forEach((team) => {
      const teamGroup = new THREE.Group();
      const center = team.center;
      const yaw = team.yaw;
      const teamF = isSingapore ? F : new THREE.Vector3(1, 0, 0);
      const teamL = isSingapore ? L : new THREE.Vector3(0, 0, 1);
      const teamR = isSingapore ? R : new THREE.Vector3(0, 0, -1);

      const suitMat = new THREE.MeshStandardMaterial({
        color: team.suitColor,
        roughness: 0.6,
        metalness: 0.1,
      });
      const helmetMat = new THREE.MeshStandardMaterial({
        color: team.helmetColor,
        metalness: 0.4,
        roughness: 0.2,
      });
      const jackMat = new THREE.MeshStandardMaterial({
        color: team.jackColor,
        metalness: 0.75,
        roughness: 0.25,
      });

      // Helper to build a photorealistic human mechanic in team suit & gear
      const buildStaticMechanic = (
        x: number,
        z: number,
        rotY: number,
        hasGun: boolean = false,
        isCrouched: boolean = false,
        role: CrewRoleType = 'tyre_tech_fl'
      ) => {
        const mech = new THREE.Group();
        mech.position.set(x, 0, z);
        mech.rotation.y = rotY;

        const teamConfig = OFFICIAL_TEAM_CONFIGS[team.id] || OFFICIAL_TEAM_CONFIGS.apex;
        const built = HumanCrewMeshBuilder.buildPhotorealisticMechanic(
          role,
          teamConfig,
          false
        );

        HumanCrewMeshBuilder.poseStaticMechanic(built, role, isCrouched, hasGun);

        mech.add(built.proceduralBody);
        this.rivalCrewGroup.add(mech);

        const actor: RivalMechanicActor = {
          id: `rival_${team.id}_${role}`,
          role,
          group: mech,
          built,
          isCrouched,
          hasGun,
          restPos: new THREE.Vector3(x, 0, z),
          restRotY: rotY,
          position: new THREE.Vector3(x, 0, z),
          velocity: new THREE.Vector3(0, 0, 0),
          rotation: new THREE.Euler(0, rotY, 0),
          angularVelocity: new THREE.Vector3(0, 0, 0),
          isAirborne: false,
          airborneTimer: 0,
          radius: 0.65,
          height: 1.8,
          flailPhase: 0,
          flailSpeed: 0,
        };
        this.rivalMechanics.push(actor);
        return mech;
      };

      // 1. Front and Rear Quick-Lift Jack Operators
      const fPos = center.clone().addScaledVector(teamF, 2.8);
      buildStaticMechanic(fPos.x, fPos.z, yaw + Math.PI, false, false, 'front_jack');
      const rPos = center.clone().addScaledVector(teamF, -2.8);
      buildStaticMechanic(rPos.x, rPos.z, yaw, false, false, 'rear_jack');

      // Front & Rear Quick-Lift Trolley Jacks
      const fJackGeo = new THREE.BoxGeometry(1.6, 0.16, 0.55);
      const fJack = new THREE.Mesh(fJackGeo, jackMat);
      const fjPos = center.clone().addScaledVector(teamF, 2.1);
      fJack.position.set(fjPos.x, 0.09, fjPos.z);
      fJack.rotation.y = yaw - Math.PI / 2;
      teamGroup.add(fJack);

      const rJackGeo = new THREE.BoxGeometry(1.6, 0.16, 0.55);
      const rJack = new THREE.Mesh(rJackGeo, jackMat);
      const rjPos = center.clone().addScaledVector(teamF, -2.1);
      rJack.position.set(rjPos.x, 0.09, rjPos.z);
      rJack.rotation.y = yaw - Math.PI / 2;
      teamGroup.add(rJack);

      // 2. 4 Dedicated Master Tyre Technicians (FL, FR, RL, RR)
      const flPos = center.clone().addScaledVector(teamF, 1.25).addScaledVector(teamL, 1.85);
      buildStaticMechanic(flPos.x, flPos.z, yaw + Math.PI / 2, true, true, 'tyre_tech_fl');
      const frPos = center.clone().addScaledVector(teamF, 1.25).addScaledVector(teamR, 1.85);
      buildStaticMechanic(frPos.x, frPos.z, yaw - Math.PI / 2, true, true, 'tyre_tech_fr');
      const rlPos = center.clone().addScaledVector(teamF, -1.25).addScaledVector(teamL, 1.85);
      buildStaticMechanic(rlPos.x, rlPos.z, yaw + Math.PI / 2, true, true, 'tyre_tech_rl');
      const rrPos = center.clone().addScaledVector(teamF, -1.25).addScaledVector(teamR, 1.85);
      buildStaticMechanic(rrPos.x, rrPos.z, yaw - Math.PI / 2, true, true, 'tyre_tech_rr');

      // 3. Chief Pit Controller with Overhead Lollipop Boom Sign
      const lpPos = center.clone().addScaledVector(teamF, 2.65).addScaledVector(teamL, 2.8);
      buildStaticMechanic(lpPos.x, lpPos.z, yaw + Math.PI * 0.88, false, false, 'lollipop');

      const boomGeo = new THREE.CylinderGeometry(0.035, 0.045, 3.4, 8);
      boomGeo.rotateZ(Math.PI / 3);
      const boom = new THREE.Mesh(boomGeo, carbonBlackMat);
      const bmPos = center.clone().addScaledVector(teamF, 1.5).addScaledVector(teamL, 2.8);
      boom.position.set(bmPos.x, 2.4, bmPos.z);
      teamGroup.add(boom);

      const signGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.05, 16);
      signGeo.rotateX(Math.PI / 2);
      const signMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.8 });
      const sign = new THREE.Mesh(signGeo, signMat);
      const snPos = center.clone().addScaledVector(teamF, 0.1).addScaledVector(teamL, 2.8);
      sign.position.set(snPos.x, 3.8, snPos.z);
      teamGroup.add(sign);

      // 4. Thermal Tire Warmer Racks with Fresh Pirelli Slicks
      const rackLocations = [
        center.clone().addScaledVector(teamF, 0.55).addScaledVector(teamL, 2.2),
        center.clone().addScaledVector(teamF, 0.55).addScaledVector(teamR, 2.2),
        center.clone().addScaledVector(teamF, -0.55).addScaledVector(teamL, 2.2),
        center.clone().addScaledVector(teamF, -0.55).addScaledVector(teamR, 2.2),
      ];

      rackLocations.forEach((loc, rIdx) => {
        const tireGroup = new THREE.Group();
        tireGroup.position.set(loc.x, 0.35, loc.z);

        const tireGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.32, 16);
        tireGeo.rotateZ(Math.PI / 2);
        const tireMesh = new THREE.Mesh(tireGeo, freshTireMat);
        tireGroup.add(tireMesh);

        const rimGeo = new THREE.CylinderGeometry(0.23, 0.23, 0.33, 14);
        rimGeo.rotateZ(Math.PI / 2);
        const rimMesh = new THREE.Mesh(rimGeo, alloyRimMat);
        tireGroup.add(rimMesh);

        const stripeCol = pzeroColors[rIdx % pzeroColors.length];
        const stripeMat = new THREE.MeshBasicMaterial({ color: stripeCol });
        const stripeRingGeo = new THREE.RingGeometry(0.24, 0.32, 16);
        stripeRingGeo.rotateY(Math.PI / 2);
        const stripeRing = new THREE.Mesh(stripeRingGeo, stripeMat);
        stripeRing.position.set(0.165, 0, 0);
        tireGroup.add(stripeRing);

        teamGroup.add(tireGroup);
      });

      // Consolidate static geometries into batched meshes for 60 FPS performance
      const batchedTeamGroup = this.consolidateStaticGroup(teamGroup);
      this.rivalCrewGroup.add(batchedTeamGroup);
    });
  }

  /**
   * Reconfigures player pit crew, wheel props, and rival mechanics for the active circuit
   */
  public configureForCircuit(circuitId: CircuitId): void {
    this.activeCircuitId = circuitId;
    const isSingapore = circuitId === 'singapore_marina';

    let pBox: THREE.Vector3;
    let pYaw: number;

    if (isSingapore) {
      // Singapore Marina Bay: Paddock Garages complex at (687.89, 0, -108.18) with yaw -2.996
      pBox = new THREE.Vector3(704.71, 0, -110.65);
      pYaw = -2.996;
      this.pitBoxX = pBox.x;
      this.rivalPitBoxX = 702.09;
    } else {
      pBox = new THREE.Vector3(-22.0, 0, -110.5);
      pYaw = Math.PI / 2;
      this.pitBoxX = -22.0;
      this.rivalPitBoxX = 22.0;
    }

    this.pitBoxPosition.copy(pBox);
    this.pitBoxYaw = pYaw;

    // 1. Reposition all active player pit crew members using the unified right-handed CarModel frame
    const frame = buildPitBoxFrame(pBox, pYaw);
    for (const m of this.crewMembers) {
      const slot = computeCrewSlotWorld(frame, m.type);
      m.standbyPos.set(slot.standbyPos.x, slot.standbyPos.y, slot.standbyPos.z);
      m.servicePos.set(slot.servicePos.x, slot.servicePos.y, slot.servicePos.z);
      m.exitPos.set(slot.exitPos.x, slot.exitPos.y, slot.exitPos.z);
      if (slot.floorRestPos && m.floorRestPos) {
        m.floorRestPos.set(slot.floorRestPos.x, slot.floorRestPos.y, slot.floorRestPos.z);
      }
      m.baseRotY = slot.baseRotY;
      m.group.position.copy(m.standbyPos);
      m.group.rotation.y = m.baseRotY;
      m.basePos.copy(m.standbyPos);
      this.resetCrewPose(m);
    }
    if (this.spareFrontWingGroup) this.spareFrontWingGroup.visible = false;
    if (this.damagedFrontWingGroup) this.damagedFrontWingGroup.visible = false;
    if (this.spareDrsFlapGroup) this.spareDrsFlapGroup.visible = false;
    if (this.damagedDrsFlapGroup) this.damagedDrsFlapGroup.visible = false;
    if (this.drsToolMesh) this.drsToolMesh.visible = false;

    // 2. Re-consolidate static standby crew batch mesh
    this.rebuildStaticStandbyCrew();

    // 3. Clear and rebuild wheel props for the circuit
    while (this.wheelPropsGroup.children.length > 0) {
      this.wheelPropsGroup.remove(this.wheelPropsGroup.children[0]);
    }
    this.spareStripeMeshes = [];
    this.spareLedMaterials = [];
    this.spareWheels = [];
    this.dismountedWheels = [];
    this.spareShadows = [];
    this.dismountedShadows = [];
    this.buildPhysicalWheelProps();

    // 4. Clear and rebuild rival pit crews for the circuit
    while (this.rivalCrewGroup.children.length > 0) {
      this.rivalCrewGroup.remove(this.rivalCrewGroup.children[0]);
    }
    this.rivalMechanics = [];
    this.buildRivalPitCrewsAndGarages();
  }

  /**
   * Imparts realistic ballistic trajectory and tumble momentum to hit rival mechanics
   */
  public impartImpulseToMechanic(
    mech: RivalMechanicActor,
    carVelocity: THREE.Vector3,
    contactNormal: THREE.Vector3
  ): void {
    mech.isAirborne = true;
    mech.airborneTimer = 0;

    const impactSpeed = carVelocity.length();
    const carDirX = impactSpeed > 0.1 ? carVelocity.x / impactSpeed : contactNormal.x;
    const carDirZ = impactSpeed > 0.1 ? carVelocity.z / impactSpeed : contactNormal.z;

    const forwardImpulse = Math.max(14, impactSpeed * 0.95);
    const deflectImpulse = Math.max(5, impactSpeed * 0.38);

    mech.velocity.x = carDirX * forwardImpulse + contactNormal.x * deflectImpulse;
    mech.velocity.z = carDirZ * forwardImpulse + contactNormal.z * deflectImpulse;
    mech.velocity.y = Math.min(18, 5.5 + impactSpeed * 0.28);

    const tumblePower = Math.min(16, 5.0 + impactSpeed * 0.25);
    mech.angularVelocity.x = (Math.random() - 0.5) * tumblePower * 2.0;
    mech.angularVelocity.y = (Math.random() - 0.5) * tumblePower * 1.5;
    mech.angularVelocity.z = (Math.random() - 0.5) * tumblePower * 2.0;

    mech.flailPhase = Math.random() * Math.PI * 2;
    mech.flailSpeed = 16.0 + Math.random() * 8.0;
  }

  /**
   * Dynamic update for airborne rival mechanics:
   * - Realistic ballistic physics (gravity 22m/s², aerodynamic drag, ground bounces)
   * - Biomechanical limb flailing (chaotic, realistic arms/legs oscillations)
   * - Exactly 4.0s respawn back to pristine pit stance
   */
  public updateRivalMechanics(dt: number, particles?: ParticleSystem): void {
    if (!this.rivalMechanics || this.rivalMechanics.length === 0) return;

    const gravity = 22.0;
    const airDrag = 0.985;
    const groundFriction = 0.78;

    for (let i = 0; i < this.rivalMechanics.length; i++) {
      const mech = this.rivalMechanics[i];
      if (!mech.isAirborne) continue;

      mech.airborneTimer += dt;

      // Integrate velocity & gravity
      mech.velocity.y -= gravity * dt;
      mech.velocity.x *= airDrag;
      mech.velocity.z *= airDrag;

      mech.position.x += mech.velocity.x * dt;
      mech.position.y += mech.velocity.y * dt;
      mech.position.z += mech.velocity.z * dt;

      // Ground impact / bounce
      if (mech.position.y <= 0) {
        mech.position.y = 0;
        if (mech.velocity.y < -1.5) {
          mech.velocity.y = -mech.velocity.y * 0.35; // Ground bounce
          mech.velocity.x *= groundFriction;
          mech.velocity.z *= groundFriction;
          mech.angularVelocity.x *= 0.65;
          mech.angularVelocity.y *= 0.65;
          mech.angularVelocity.z *= 0.65;
        } else {
          mech.velocity.y = 0;
          mech.velocity.x *= 0.80;
          mech.velocity.z *= 0.80;
          mech.angularVelocity.x *= 0.75;
          mech.angularVelocity.y *= 0.75;
          mech.angularVelocity.z *= 0.75;
        }
      }

      // Integrate angular velocity
      mech.rotation.x += mech.angularVelocity.x * dt;
      mech.rotation.y += mech.angularVelocity.y * dt;
      mech.rotation.z += mech.angularVelocity.z * dt;

      // Update mesh transforms
      mech.group.position.copy(mech.position);
      mech.group.rotation.copy(mech.rotation);

      // Frantic ragdoll limb flailing animation
      mech.flailPhase += mech.flailSpeed * dt;
      const p = mech.flailPhase;

      if (mech.built.leftArmIK) {
        mech.built.leftArmIK.shoulder.rotation.x = Math.sin(p * 1.3) * 1.4;
        mech.built.leftArmIK.shoulder.rotation.z = Math.cos(p * 1.1) * 0.7 + 0.6;
        mech.built.leftArmIK.elbow.rotation.x = Math.max(0.1, (Math.sin(p * 1.7) + 1.0) * 0.75);
      }
      if (mech.built.rightArmIK) {
        mech.built.rightArmIK.shoulder.rotation.x = Math.cos(p * 1.2) * 1.4;
        mech.built.rightArmIK.shoulder.rotation.z = -(Math.sin(p * 1.0) * 0.7 + 0.6);
        mech.built.rightArmIK.elbow.rotation.x = Math.max(0.1, (Math.cos(p * 1.5) + 1.0) * 0.75);
      }
      if (mech.built.leftLeg) {
        mech.built.leftLeg.hip.rotation.x = Math.sin(p * 1.4) * 0.9;
        mech.built.leftLeg.hip.rotation.z = Math.cos(p * 0.9) * 0.4;
        mech.built.leftLeg.knee.rotation.x = Math.max(0.1, (Math.sin(p * 1.6) + 1.0) * 0.75);
      }
      if (mech.built.rightLeg) {
        mech.built.rightLeg.hip.rotation.x = -Math.sin(p * 1.4) * 0.9;
        mech.built.rightLeg.hip.rotation.z = -Math.cos(p * 0.9) * 0.4;
        mech.built.rightLeg.knee.rotation.x = Math.max(0.1, (Math.cos(p * 1.6) + 1.0) * 0.75);
      }
      if (mech.built.torsoGroup) {
        mech.built.torsoGroup.rotation.x = Math.sin(p * 0.8) * 0.35;
        mech.built.torsoGroup.rotation.z = Math.cos(p * 0.7) * 0.25;
      }
      if (mech.built.headGroup) {
        mech.built.headGroup.rotation.x = Math.sin(p * 1.5) * 0.35;
      }

      // Check 4.0-second respawn threshold
      if (mech.airborneTimer >= 4.0) {
        mech.position.copy(mech.restPos);
        mech.group.position.copy(mech.restPos);
        mech.rotation.set(0, mech.restRotY, 0);
        mech.group.rotation.set(0, mech.restRotY, 0);
        mech.velocity.set(0, 0, 0);
        mech.angularVelocity.set(0, 0, 0);
        mech.isAirborne = false;
        mech.airborneTimer = 0;
        HumanCrewMeshBuilder.poseStaticMechanic(mech.built, mech.role, mech.isCrouched, mech.hasGun);

        if (particles) {
          particles.emitPneumaticBlast(mech.restPos, new THREE.Vector3(0, 1.2, 0), 8);
        }
      }
    }
  }

  /**
   * Resets all rival mechanics back to their initial positions and stances
   */
  public resetRivalMechanics(): void {
    for (let i = 0; i < this.rivalMechanics.length; i++) {
      const mech = this.rivalMechanics[i];
      mech.position.copy(mech.restPos);
      mech.group.position.copy(mech.restPos);
      mech.rotation.set(0, mech.restRotY, 0);
      mech.group.rotation.set(0, mech.restRotY, 0);
      mech.velocity.set(0, 0, 0);
      mech.angularVelocity.set(0, 0, 0);
      mech.isAirborne = false;
      mech.airborneTimer = 0;
      HumanCrewMeshBuilder.poseStaticMechanic(mech.built, mech.role, mech.isCrouched, mech.hasGun);
    }
  }

  /**
   * Complete cleanup of pit crew meshes, geometries, and materials
   */
  public dispose(): void {
    if (this.unsubscribeRigHydrated) {
      this.unsubscribeRigHydrated();
      this.unsubscribeRigHydrated = undefined;
    }
    this.restoreDefaultCrew();
    HumanCrewMeshBuilder.release();

    if (this.pitWallDisplayTex) {
      this.pitWallDisplayTex.dispose();
    }
    if (this.contactShadowTex) {
      this.contactShadowTex.dispose();
    }

    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        if (obj.geometry && !obj.geometry.userData?.sharedCrewAsset) {
          obj.geometry.dispose();
        }
        if (obj.material) {
          const disposeMat = (m: THREE.Material) => {
            if (m.userData?.sharedCrewAsset) return;
            const anyMat = m as any;
            const texProps = [
              'map', 'lightMap', 'aoMap', 'emissiveMap', 'bumpMap',
              'normalMap', 'displacementMap', 'roughnessMap', 'metalnessMap',
              'alphaMap', 'envMap'
            ];
            for (let i = 0; i < texProps.length; i++) {
              const tex = anyMat[texProps[i]];
              if (tex && typeof tex.dispose === 'function') {
                tex.dispose();
              }
            }
            m.dispose();
          };

          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => disposeMat(m));
          } else {
            disposeMat(obj.material);
          }
        }
      }
    });
  }
}
