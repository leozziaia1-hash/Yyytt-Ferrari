import * as Monaco from '../circuits/monaco/MonacoLayout';
import { monacoLine } from './MonacoAI';
import { sectorAt } from '../race/Formation';
import * as THREE from 'three';
import type { CarModel } from '../models/CarModel';
import { TeamLiveryConfig, RaceDifficulty, DriverLeaderboardEntry } from '../career/CareerTypes';
import { TireCompoundType, TIRE_COMPOUNDS } from '../physics/TireCompound';
import { ParticleSystem } from '../particles/ParticleSystem';
import { DamageState, VehiclePhysics, CarInputs } from '../physics/VehiclePhysics';
import { TrackPose, Racecraft, raceDistance, skills, styles, type Maneuver } from './Racecraft';
import { SplinePoint, SHARED_CIRCUIT_WAYPOINTS, CIRCUIT_TOTAL_LENGTH } from '../career/CircuitWaypoints';
import { ICircuitDefinition } from '../circuits/ICircuit';
import { BarcelonaRunoff } from '../circuits/barcelona/BarcelonaRunoff';
import { projectTrack, racingOffset, roadAttitude, sampleTrack } from '../circuits/barcelona/BarcelonaLayout';
import { StintStrategy, damageUrgency, serviceTime } from './StintStrategy';
import { getMobilityMaxSpeedKmh } from '../damage/VehicleDamageMath';
import { SquareCircuitConfig } from '../circuits/square/SquareCircuitConfig';
import { anchorShadow } from '../models/ContactShadow';
import { serviceLift } from '../pit/RivalService';
import { crossingTime } from '../race/RaceControl';
import { isInsideDrsZone } from '../race/DrsLogic';

export type { SplinePoint };

export type AIRacingState =
  | 'RACING'
  | 'ATTACKING'
  | 'DEFENDING'
  | 'SWITCHBACK'
  | 'IN_LAP'
  | 'IN_LAP_EMERGENCY';

function getNearestAngle(currentAngle: number, targetAngle: number): number {
  let diff = (targetAngle - currentAngle) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return currentAngle + diff;
}

export type RivalModel = Pick<
  CarModel,
  | 'group'
  | 'onPartDetached'
  | 'contactShadowMesh'
  | 'setTireCompoundVisuals'
  | 'repairWingVisuals'
  | 'setDRS'
  | 'update'
  | 'dispose'
> & {
  service?: (progress: number, detail: number) => void;
  setImpactTime?: (seconds?: number, damage?: DamageState, rotation?: number) => void;
};

export class AICarController {
  public team: TeamLiveryConfig;
  public carModel: RivalModel;
  public difficulty: RaceDifficulty;

  // Real Vehicle Physics Engine for this AI Car
  public physics: VehiclePhysics;

  // Per-driver traffic memory and track-relative pose.
  readonly pose = new TrackPose();
  private opponent = new TrackPose();
  traffic = new Racecraft();
  style = styles[0];
  gridSlot = 2;
  private shift = 0;
  public raceState: AIRacingState = 'RACING';
  public currentManeuver: Maneuver = 'follow';

  // Track position & metrics
  public distanceAlongTrack: number = 0; // 0 to TrackLength
  public trackProgressNormalized: number = 0; // 0.0 to 1.0 per lap
  public currentLap: number = 1;
  public currentSector: number = 0;
  public lateralOffset: number = 0; // Smooth offset from optimal racing line (-3.5 to +3.5)
  public targetLateralOffset: number = 0;

  // Starting Grid Anchor & Lane Discipline
  public gridStartX: number = -26.0;
  public gridStartZ: number = -132.0;
  public gridStartYaw: number = Math.PI / 2;
  public initialLaneOffset: number = 0;

  // Cached vector for external systems
  public position = new THREE.Vector3();

  // Starting Procedure & Reaction Time
  public hasReactedToLights: boolean = false;
  public reactionTimer: number = 0;

  // Autonomous Stuck Detection & Recovery State Machine
  public neutralLimit = Infinity;
  public immobilised = 0;
  public assistedRepair = false;
  private strandedX = 0;
  private strandedZ = 0;
  public stuckTimer: number = 0;
  public recoveryPhase: 'none' | 'reverse' | 'turn_in' = 'none';
  public recoveryTimer: number = 0;
  private clearTime = 0.18;
  private recoveryAttempts = 0;

  // Active Overtaking, Slipstream & Official F1 DRS State
  public drsGranted = false;
  public slipstreamActive = false;
  public isDrsZoneActive: boolean = false;
  // Tire Compound & Degradation
  public chooseStint(slot: number) {
    this.startCompound = slot === 2 ? 'medium' : slot % 5 === 0 ? 'soft' : slot % 3 === 0 ? 'hard' : 'medium';
  }
  private startCompound: TireCompoundType;
  public currentCompound: TireCompoundType = 'medium';
  public nextPitCompound: TireCompoundType = 'hard';
  public compoundsUsed: Set<TireCompoundType> = new Set();
  public pitStopsCount: number = 0;

  // Emergency Damage & Pit Stop State
  public isInEmergencyPitLap: boolean = false;
  public isEnteringPitTransition: boolean = false;
  public isInPitLane: boolean = false;
  public isStationaryInBox: boolean = false;
  public hasServicedInBox: boolean = false;
  private pitEntryDistance = 0;
  private pitEntryOffset = 0;
  public pitProgress: number = 0;
  public pitTimer: number = 0;
  public pitDuration = 4.5;
  public stint = new StintStrategy(false);
  private pitCallAge = 0;

  private repairPace = 1;
  public plannedPitLaps: number[] = [];

  // Timing & Telemetry
  public totalLaps: number = 20;
  public currentLapTime: number = 0;
  public lastLapTime: number | null = null;
  public bestLapTime: number | null = null;
  public totalRaceTime: number = 0;
  public isFinished: boolean = false;
  public disqualified = false;
  public retired = false;
  public finishTime: number = 0;

  // Track geometry metrics
  public totalTrackLength: number = 974.76;
  public waypoints: SplinePoint[] = [];
  public activeCircuit: ICircuitDefinition = SquareCircuitConfig;
  private lastClosestIdx: number = 0;
  public currentInputs: CarInputs = {
    throttle: 0,
    brake: 0,
    steering: 0,
    handbrake: false,
    drs: false,
  };
  private perceptionTimer: number = 0;
  private controlTimer: number = 0;
  private strategyTimer: number = 0;
  private cachedTargetSpeedMs: number = 60.0;
  constructor(
    team: TeamLiveryConfig,
    difficulty: RaceDifficulty = 'hard',
    startingCompound: TireCompoundType = 'medium',
    totalRaceLaps: number = 20,
    visual: RivalModel
  ) {
    this.team = team;
    this.difficulty = difficulty;
    this.totalLaps = totalRaceLaps;
    this.startCompound = this.currentCompound = startingCompound;
    this.compoundsUsed.add(startingCompound);
    this.carModel = visual;
    this.carModel.setTireCompoundVisuals(startingCompound);

    // Initialize dedicated vehicle physics instance
    this.physics = new VehiclePhysics(-26.0, -132.0, Math.PI / 2);
    this.physics.setTireCompound(startingCompound);

    this.waypoints = SHARED_CIRCUIT_WAYPOINTS;
    this.totalTrackLength = CIRCUIT_TOTAL_LENGTH;
    this.planPitStrategy(totalRaceLaps);
  }

  public applyDifficultySettings(diff: RaceDifficulty) {
    this.difficulty = diff;
  }

  public setCircuit(circuit: ICircuitDefinition): void {
    this.activeCircuit = circuit;
    this.physics.monacoRack = circuit.id === 'monaco';
    this.physics.runoff = circuit.id === 'barcelona_catalunya' ? new BarcelonaRunoff() : undefined;
    this.waypoints = circuit.waypoints;
    this.totalTrackLength = circuit.totalLength;
  }

  public get speedKmh(): number {
    return Math.abs(this.physics.speed) * 3.6;
  }

  public get speedMs(): number {
    return Math.abs(this.physics.speed);
  }

  public get yaw(): number {
    return this.physics.yaw;
  }

  public get damage(): DamageState {
    return this.physics.damage;
  }

  public get tireWear(): [number, number, number, number] {
    return this.physics.tireWear;
  }

  /**
   * Plans realistic AI pit stop strategy based on race length and compound rules
   */
  public planPitStrategy(totalLaps: number): void {
    const barcelona = this.activeCircuit?.id === 'barcelona_catalunya';
    if (totalLaps === 9) {
      if (this.currentCompound === 'soft') {
        this.plannedPitLaps = [3 + (this.gridSlot % 2)];
        this.nextPitCompound = barcelona ? 'hard' : 'medium';
      } else if (barcelona && this.currentCompound === 'medium') {
        this.plannedPitLaps = [4 + ((this.gridSlot * 5) % 3)];
        this.nextPitCompound = 'hard';
      } else {
        this.plannedPitLaps = [];
      }
    } else if (totalLaps === 20) {
      const pitLap =
        this.currentCompound === 'soft'
          ? 4 + (this.gridSlot % 3)
          : (this.currentCompound === 'hard' ? 11 : 8) + ((this.gridSlot * 3) % 5);
      this.plannedPitLaps = [pitLap];
      if (this.currentCompound === 'soft') {
        this.nextPitCompound = 'medium';
      } else if (this.currentCompound === 'medium') {
        this.nextPitCompound = 'hard';
      } else {
        this.nextPitCompound = 'medium';
      }
    } else {
      this.plannedPitLaps = [13 + ((this.gridSlot * 3) % 8), 30 + ((this.gridSlot * 3) % 8)];
      this.nextPitCompound = this.currentCompound === 'hard' ? 'medium' : 'hard';
    }
  }

  /**
   * Sets vehicle cleanly on its designated F1 Starting Grid slot
   */
  public setGridPosition(gridSlot: number): void {
    let gridX = -18.0;
    let gridZ = -132.0;
    let gridYaw = Math.PI / 2;
    const isLeft = gridSlot % 2 === 1;

    if (this.activeCircuit?.gridSlots) {
      const slotPose = this.activeCircuit.gridSlots.ai(gridSlot);
      gridX = slotPose.x;
      gridZ = slotPose.z;
      gridYaw = slotPose.yaw;
    } else {
      gridX = -18.0 - (gridSlot - 1) * 8.0;
      gridZ = isLeft ? -128.0 : -132.0;
      gridYaw = Math.PI / 2;
    }

    if (this.activeCircuit?.id === 'square_apex') {
      // Leave launch room behind pole and fit the back row on the straight.
      gridX = -18 - Math.min(2, gridSlot - 1) * 7.5 - Math.max(0, gridSlot - 3) * 3.35;
      gridZ = gridSlot % 2 === 0 ? -132 : -128;
    }
    this.physics.reset(gridX, gridZ, gridYaw);
    this.gridStartX = gridX;
    this.gridStartZ = gridZ;
    this.gridStartYaw = gridYaw;

    this.position.set(gridX, 0.35, gridZ);
    this.carModel.group.position.set(gridX, 0.35, gridZ);
    this.carModel.group.rotation.set(0, gridYaw, 0);

    this.currentCompound = this.startCompound;
    this.compoundsUsed.clear();
    this.compoundsUsed.add(this.currentCompound);
    this.physics.setTireCompound(this.currentCompound);
    this.carModel.setTireCompoundVisuals(this.currentCompound);
    this.carModel.repairWingVisuals();
    this.gridSlot = gridSlot;
    const base = styles[(gridSlot - 2 + styles.length) % styles.length];
    const variation = gridSlot <= 2 ? 0 : Math.sin(gridSlot * 2.39);
    this.style = {
      ...base,
      pace: base.pace + 0.006 * variation,
      attack: base.attack + 0.06 * variation,
      braking: base.braking - 0.012 * variation,
    };
    this.drsGranted = this.isDrsZoneActive = this.slipstreamActive = false;
    this.physics.isDrsAvailable = false;
    this.pose.locate(this.waypoints, gridX, gridZ, gridYaw, 0);
    this.initialLaneOffset = this.lateralOffset = this.targetLateralOffset = this.pose.d;
    this.distanceAlongTrack = this.pose.s;
    this.currentLap = 1;
    this.currentSector = this.currentLapTime = this.totalRaceTime = 0;
    this.lastLapTime = this.bestLapTime = null;
    this.isFinished = this.retired = false;
    this.disqualified = false;
    this.finishTime = this.immobilised = 0;
    this.assistedRepair = false;
    this.neutralLimit = Infinity;
    this.escortedLap = false;
    this.strandedX = gridX;
    this.strandedZ = gridZ;
    this.carModel.group.visible = true;
    this.pitStopsCount = this.pitTimer = this.pitProgress = this.pitCallAge = 0;
    this.stint = new StintStrategy(this.activeCircuit?.id === 'barcelona_catalunya');
    if (this.physics.monacoRack) this.stint.mediumWear = 8.5;

    this.repairPace = 1;
    this.pitDuration = 4.5;
    this.lastClosestIdx = this.pose.idx;
    this.recoveryTimer = 0;
    this.clearTime = 0.18;
    this.recoveryAttempts = 0;
    this.shift = 0;
    this.controlTimer = this.perceptionTimer = -(gridSlot % 2) / 120;
    this.strategyTimer = -(gridSlot % 4) / 120;
    this.currentManeuver = 'follow';
    this.traffic = new Racecraft();
    this.reactionTimer = skills[this.difficulty].reaction + Math.random() * 0.045;
    this.currentInputs = { throttle: 0, brake: 0, steering: 0, handbrake: false, drs: false };
    this.hasReactedToLights = false;
    this.stuckTimer = 0;
    this.recoveryPhase = 'none';
    this.isInEmergencyPitLap = false;
    this.isEnteringPitTransition = false;
    this.isInPitLane = false;
    this.isStationaryInBox = false;
    this.hasServicedInBox = false;
    this.trackProgressNormalized = this.distanceAlongTrack / this.totalTrackLength;
    this.raceState = 'RACING';
  }

  /**
   * Called when starting lights go out
   */
  public onLightsOut(): void {
    this.hasReactedToLights = false;
  }

  /**
   * Run grid, pit and recovery states before the normal driving controller.
   */
  public update(
    dt: number,
    playerPos: THREE.Vector3,
    playerSpeedKmh: number,
    otherAiCars: AICarController[],
    particles: ParticleSystem,
    isRaceActive: boolean,
    isControlsLocked: boolean = false,
    playerYaw: number = 0,
    playerLateralSpeed = 0,
    playerIsInPit = false,
    playerPose?: TrackPose,
    playerLap = 1,
    playerSector = 0,
    playerDone = false,
    playerDrs = false
  ): void {
    // A classified car is absent from both the road and the pit queue.
    const playerOnTrack = !playerIsInPit && !playerDone;
    // 1. Grid Locked State (Revving in place during 5 Red Lights sequence)
    if (!isRaceActive || isControlsLocked) {
      this.physics.speed = 0;
      this.physics.lateralSpeed = 0;
      this.physics.angularVelocity = 0;
      this.physics.position.x = this.gridStartX;
      this.physics.position.y = 0.35;
      this.physics.position.z = this.gridStartZ;
      this.physics.yaw = this.gridStartYaw;
      this.physics.gear = 1;

      this.physics.update(dt, {
        throttle: 0.65 + Math.sin(performance.now() * 0.008) * 0.25, // aggressive revving
        brake: 1.0,
        steering: 0,
        handbrake: true,
      });

      this.physics.position.x = this.gridStartX;
      this.physics.position.y = 0.35;
      this.physics.position.z = this.gridStartZ;
      this.physics.speed = 0;
      this.physics.lateralSpeed = 0;
      this.physics.angularVelocity = 0;
      this.physics.yaw = this.gridStartYaw;
      this.physics.gear = 1;

      this.position.set(this.gridStartX, 0.35, this.gridStartZ);
      this.currentInputs.throttle = 0.65;
      this.currentInputs.brake = 1.0;
      this.currentInputs.steering = 0;
      this.currentInputs.handbrake = true;
      return;
    }

    if (this.retired) return;
    if (!this.isFinished) this.totalRaceTime += dt;
    // Reaction delay after lights out before launch
    if (!this.hasReactedToLights) {
      this.reactionTimer -= dt;
      if (this.reactionTimer <= 0) {
        this.hasReactedToLights = true;
      } else {
        this.currentLapTime += dt;
        this.physics.speed = 0;
        this.physics.lateralSpeed = 0;
        this.physics.position.x = this.gridStartX;
        this.physics.position.y = 0.35;
        this.physics.position.z = this.gridStartZ;
        this.physics.yaw = this.gridStartYaw;
        this.physics.gear = 1;

        this.physics.update(dt, { throttle: 0.95, brake: 1.0, steering: 0, handbrake: true });

        this.physics.position.x = this.gridStartX;
        this.physics.position.y = 0.35;
        this.physics.position.z = this.gridStartZ;
        this.physics.speed = 0;
        this.physics.lateralSpeed = 0;
        this.physics.angularVelocity = 0;
        this.physics.yaw = this.gridStartYaw;
        this.physics.gear = 1;

        this.position.set(this.gridStartX, 0.35, this.gridStartZ);
        this.currentInputs.throttle = 0.95;
        this.currentInputs.brake = 1.0;
        this.currentInputs.steering = 0;
        this.currentInputs.handbrake = true;
        return;
      }
    }

    if (this.damage.isTotaled) {
      this.disqualify();
      return;
    }
    const barcelona = this.activeCircuit?.id === 'barcelona_catalunya';
    const monaco = this.activeCircuit?.id === 'monaco';
    this.currentInputs.handbrake = false;

    // Detect actual lack of progress, including oscillating between reverse
    // and first. Do not recover cars held by pit queues or the safety car.
    const posNow = this.physics.position;
    if (
      this.isInPitLane ||
      this.isEnteringPitTransition ||
      this.isFinished ||
      this.speedMs > 4 ||
      (posNow.x - this.strandedX) ** 2 + (posNow.z - this.strandedZ) ** 2 > 16
    ) {
      this.immobilised = 0;
      this.strandedX = posNow.x;
      this.strandedZ = posNow.z;
    } else if (
      this.recoveryPhase !== 'none' ||
      this.currentInputs.throttle > 0.18 ||
      Math.abs(this.pose.d) > 6 ||
      this.recoveryAttempts > 0 ||
      (this.neutralLimit === Infinity && this.speedMs < 0.5)
    ) {
      this.immobilised += dt;
    }
    if (this.immobilised > 10 && !this.isInPitLane && !this.isEnteringPitTransition) {
      const p = this.waypoints[this.pose.idx];
      const side = this.pose.d < 0 ? -1 : 1;
      const x = p.x - Math.cos(p.yaw) * side * 3.7,
        z = p.z + Math.sin(p.yaw) * side * 3.7;
      const unsafe = (px: number, pz: number, speed: number) =>
        (x - px) ** 2 + (z - pz) ** 2 < Math.max(14, speed * 1.35) ** 2;
      if (
        (!playerOnTrack || !unsafe(playerPos.x, playerPos.z, playerSpeedKmh / 3.6)) &&
        !otherAiCars.some(
          (o) =>
            o !== this &&
            !o.retired &&
            !o.isInPitLane &&
            unsafe(o.physics.position.x, o.physics.position.z, o.speedMs)
        )
      ) {
        this.relocate(x, z, p.yaw);
        this.lateralOffset = this.targetLateralOffset = side * 3.7;
        this.recoveryPhase = 'turn_in';
        this.recoveryTimer = 0.8;
      } else if (this.immobilised > 18) {
        this.towToBox(otherAiCars);
        if (this.assistedRepair) return;
      }
    }

    // 2. Autonomous Collision Recovery State Machine (Reversing & Turn-in)
    if (this.recoveryPhase !== 'none') {
      const numPts = this.waypoints.length;
      const cPt = this.waypoints[this.lastClosestIdx % numPts];
      const nextPt = this.waypoints[(this.lastClosestIdx + 3) % numPts];
      const targetYaw = Math.atan2(nextPt.x - cPt.x, nextPt.z - cPt.z);
      let headingErr = targetYaw - this.physics.yaw;
      while (headingErr > Math.PI) headingErr -= Math.PI * 2;
      while (headingErr < -Math.PI) headingErr += Math.PI * 2;

      this.currentInputs.drs = false;
      this.physics.dirtyAir = this.physics.wake = 0;
      if (this.recoveryPhase === 'reverse') {
        // Check the actual reversing corridor even when pointing across the track.
        const danger = (x: number, z: number, yaw: number, speed: number) => {
          const dx = x - this.physics.position.x,
            dz = z - this.physics.position.z;
          const along = dx * Math.sin(this.yaw) + dz * Math.cos(this.yaw);
          const side = dx * Math.cos(this.yaw) - dz * Math.sin(this.yaw);
          const closing = speed * Math.cos(yaw - this.yaw) - this.physics.speed;
          const t = THREE.MathUtils.clamp((-5 - along) / Math.max(1, closing), 0, 0.8);
          return (
            along < 1 &&
            along + closing * t > -9 &&
            Math.abs(side + speed * Math.sin(yaw - this.yaw) * t) < 3.3
          );
        };
        if (
          (playerOnTrack && danger(playerPos.x, playerPos.z, playerYaw, playerSpeedKmh / 3.6)) ||
          otherAiCars.some(
            (o) =>
              o !== this &&
              !o.retired &&
              !o.isInPitLane &&
              danger(o.physics.position.x, o.physics.position.z, o.yaw, o.physics.speed)
          )
        ) {
          this.recoveryPhase = 'turn_in';
          this.recoveryTimer = 0.65;
        }
      }
      if (this.recoveryPhase === 'reverse') {
        this.recoveryTimer -= dt;
        this.physics.gear = -1;
        this.currentInputs.throttle = 0;
        this.currentInputs.brake = 0.85;
        this.currentInputs.steering = -THREE.MathUtils.clamp(headingErr * 1.5, -1.0, 1.0);
        this.currentInputs.handbrake = false;
        this.physics.update(dt, this.currentInputs);

        if (this.recoveryTimer <= 0) {
          this.recoveryPhase = 'turn_in';
          this.recoveryTimer = 1.0;
          this.physics.gear = 1;
        }
      } else if (this.recoveryPhase === 'turn_in') {
        const blocked = this.rejoinBlocked(
          otherAiCars,
          playerPos,
          playerYaw,
          playerSpeedKmh / 3.6,
          !playerOnTrack
        );
        this.clearTime = blocked ? 0 : this.clearTime + dt;
        const hold = this.clearTime < 0.18;
        if (!hold) this.recoveryTimer -= dt;
        this.physics.gear = 1;
        this.currentInputs.throttle = hold
          ? 0
          : this.physics.runoff?.gravel
            ? 0.42
            : this.speedMs < 6
              ? 0.54
              : 0.3;
        this.currentInputs.brake = hold && this.physics.speed > 1 ? 0.48 : 0;
        this.currentInputs.steering = THREE.MathUtils.clamp(headingErr * 1.5, -1.0, 1.0);
        this.currentInputs.handbrake = hold;
        this.physics.update(dt, this.currentInputs);

        if (this.recoveryTimer <= 0 || (this.speedKmh > 18.0 && Math.abs(headingErr) < 0.35)) {
          this.recoveryPhase = 'none';
          this.stuckTimer = 0;
        }
      }

      if (monaco) this.physics.position.y = Monaco.projectTrack(posNow.x, posNow.z).y + 0.35;
      if (barcelona)
        this.physics.position.y = projectTrack(this.physics.position.x, this.physics.position.z).y + 0.35;
      this.position.set(this.physics.position.x, this.physics.position.y, this.physics.position.z);
      this.pose.locate(
        this.waypoints,
        this.position.x,
        this.position.z,
        this.yaw,
        this.physics.speed,
        this.physics.lateralSpeed
      );
      this.lastClosestIdx = this.pose.idx;
      this.distanceAlongTrack = this.pose.s;
      this.trackProgressNormalized = this.pose.s / this.totalTrackLength;
      this.updateLapTiming(dt, this.position.x, this.position.z);
      return;
    }

    // 3. Pit Lane Trajectory & Timed Stop
    if (this.isInPitLane || this.isEnteringPitTransition) {
      this.drivePit(dt, barcelona, otherAiCars, playerDone ? undefined : playerPos, playerSpeedKmh / 3.6, playerIsInPit);
      return;
    }

    const myX = this.physics.position.x;
    const myZ = this.physics.position.z;
    const mySpeed = Math.abs(this.physics.speed);
    const mySpeedKmh = mySpeed * 3.6;

    const urgency = damageUrgency(this.damage, this.physics.hasAnyPuncture);
    const hasCriticalDamage = urgency === 'urgent';
    this.isInEmergencyPitLap = hasCriticalDamage;
    const wear = Math.max(...this.tireWear);
    const remaining = this.totalLaps - this.currentLap;
    const mandatory = this.totalLaps >= 20 && remaining === 1 && this.compoundsUsed.size === 1;
    const life = this.stint.lapsLeft(wear, this.currentCompound);
    const wearStop =
      remaining > 0 &&
      (life < 1.1 ||
        wear > TIRE_COMPOUNDS[this.currentCompound].cliffThreshold - (barcelona ? 13 : monaco ? 10 : 5));
    const repair =
      urgency === 'repair' && remaining > 0 && (remaining >= (barcelona || monaco ? 2 : 5) || life < 2.1);
    const needsPit =
      !this.isFinished &&
      (hasCriticalDamage || mandatory || wearStop || repair || this.plannedPitLaps.includes(this.currentLap));
    this.pitCallAge = needsPit ? this.pitCallAge + dt : 0;
    this.repairPace = hasCriticalDamage ? 0.65 : urgency === 'repair' ? 0.93 : 1;
    if (hasCriticalDamage) this.raceState = 'IN_LAP_EMERGENCY';

    // Dynamic Pit Lane Entry Navigation using active circuit topology
    const pz = this.activeCircuit?.pitZone || { minX: -65.0, maxX: 45.0, minZ: -120.0, maxZ: -106.0 };

    if (
      needsPit &&
      monaco &&
      this.currentSector === 3 &&
      this.distanceAlongTrack >= 3070 &&
      this.distanceAlongTrack < 3078
    ) {
      this.isEnteringPitTransition = true;
      this.pitEntryDistance = this.distanceAlongTrack - 3070;
      this.pitEntryOffset = this.pose.d;
      this.plannedPitLaps = this.plannedPitLaps.filter((lap) => lap !== this.currentLap);
      this.pitTimer = this.pitProgress = 0;
      this.drivePit(dt, barcelona, otherAiCars, playerDone ? undefined : playerPos, playerSpeedKmh / 3.6, playerIsInPit);
      return;
    }
    if (!this.isFinished && needsPit && barcelona) {
      // Commit on the short straight after T13, before the entry line on the right.
      const { s, lateral } = projectTrack(myX, myZ);
      if (
        s >= 4160 &&
        s < 4210 &&
        Math.abs(lateral) <= 9 &&
        !otherAiCars.some(
          (o) =>
            o !== this &&
            o.isEnteringPitTransition &&
            o.distanceAlongTrack >= s &&
            o.distanceAlongTrack - s < 8
        )
      ) {
        this.isEnteringPitTransition = true;
        this.pitEntryDistance = this.distanceAlongTrack = s;
        this.pitEntryOffset = lateral;
        this.plannedPitLaps = this.plannedPitLaps.filter((lap) => lap !== this.currentLap);
        this.pitTimer = this.pitProgress = 0;
        this.drivePit(dt, barcelona, otherAiCars, playerDone ? undefined : playerPos, playerSpeedKmh / 3.6, playerIsInPit);
        return;
      }
    } else if (
      !this.isFinished &&
      needsPit &&
      !barcelona &&
      this.currentSector === 4 &&
      myX >= -95 &&
      myX < pz.minX &&
      myZ < -122
    ) {
      this.isEnteringPitTransition = true;
      this.pitEntryDistance = myX;
      this.pitEntryOffset = myZ;
      this.pitTimer = this.pitProgress = 0;
      this.drivePit(dt, barcelona, otherAiCars, playerDone ? undefined : playerPos, playerSpeedKmh / 3.6, playerIsInPit);
      return;
    }

    const car = this.physics,
      pose = this.pose,
      pts = this.waypoints,
      n = pts.length;
    pose.locate(pts, myX, myZ, car.yaw, car.speed, car.lateralSpeed);
    this.lastClosestIdx = pose.idx;
    const skill = skills[this.difficulty],
      style = this.style;
    const launch = this.currentLap === 1 && this.totalRaceTime < (barcelona ? 3.4 : monaco ? 2.45 : 1.55);
    // Interpolate the target within a segment, including across the lap seam.
    const look =
      mySpeed < 10 && (this.currentManeuver === 'pass' || this.currentManeuver === 'cutback')
        ? 3.4
        : monaco
          ? THREE.MathUtils.clamp(mySpeed * 0.29, 6, 18)
          : barcelona
            ? Math.max(9, mySpeed * 0.3)
            : Math.max(10, mySpeed * 0.32);
    let idx = pose.idx,
      distance = look + pose.along;
    while (distance > pts[idx].segmentLength!) {
      distance -= pts[idx].segmentLength!;
      idx = (idx + 1) % n;
    }
    const a = pts[idx],
      b = pts[(idx + 1) % n],
      t = distance / a.segmentLength!;
    const tx = THREE.MathUtils.lerp(a.x, b.x, t),
      tz = THREE.MathUtils.lerp(a.z, b.z, t);
    const yaw = a.yaw + Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw)) * t;
    const ahead = pts[(idx + (barcelona ? 10 : 6)) % n];
    const bend = Math.sin(pose.tangent - ahead.yaw);
    const turn = Math.abs(bend) > 0.085 ? Math.sign(bend) : 0;
    // Split the field before the tight sequences. Hold an
    // existing overlap but leave new attacks for the boulevard, the climb,
    // the tunnel and the run to Tabac, where there is room to complete one.
    const streetBend =
      monaco &&
      !(
        pose.s < 180 ||
        pose.s > 3210 ||
        (pose.s > 380 && pose.s < 505) ||
        (pose.s > 630 && pose.s < 700) ||
        (pose.s > 1610 && pose.s < 2070) ||
        (pose.s > 2300 && pose.s < 2390)
      );
    const tight = streetBend || a.speedLimitKmh < 225 || Math.abs(Math.sin(yaw - pose.tangent)) > 0.24;
    const width = monaco
      ? Monaco.sampleTrack(a.accumulatedDistance!).halfWidth
      : barcelona
        ? sampleTrack(a.accumulatedDistance!).halfWidth
        : 8;
    const line = Number.isFinite(this.neutralLimit)
      ? 0
      : launch
        ? this.initialLaneOffset
        : barcelona
          ? racingOffset(a.accumulatedDistance! + distance) * 0.67
          : monaco
            ? monacoLine(a.accumulatedDistance! + distance)
            : 0;
    this.perceptionTimer -= dt;
    if (this.perceptionTimer <= 0) {
      const step = 1 / 60;
      this.perceptionTimer += step;
      const traffic = this.traffic;
      const wallMargin = monaco ? (streetBend ? Math.max(width - 1.96, 2.7) : 2.6) : 1.6;
      traffic.begin(Math.min(width - wallMargin, barcelona ? 4.5 : 5.35), tight);
      if (playerOnTrack && (playerPos.x - myX) ** 2 + (playerPos.z - myZ) ** 2 < 105 ** 2) {
        const opponent =
          playerPose ??
          this.opponent.locate(
            pts,
            playerPos.x,
            playerPos.z,
            playerYaw,
            playerSpeedKmh / 3.6,
            playerLateralSpeed
          );
        traffic.observe(
          pose,
          opponent,
          this.totalTrackLength,
          this.lapDifference(opponent, playerLap, playerSector),
          playerDrs
        );
      }
      for (const rival of otherAiCars) {
        if (
          rival === this ||
          rival.retired ||
          (rival.isInPitLane && !(rival.hasServicedInBox && rival.physics.position.z < -122)) ||
          (rival.isEnteringPitTransition && Math.abs(rival.pose.d) > 7)
        )
          continue;
        if ((rival.physics.position.x - myX) ** 2 + (rival.physics.position.z - myZ) ** 2 < 105 ** 2)
          traffic.observe(
            pose,
            rival.pose,
            this.totalTrackLength,
            rival.isFinished ? -1 : this.lapDifference(rival.pose, rival.currentLap, rival.currentSector),
            rival.physics.isDrsOpen
          );
      }
      const error =
        (1 - skill.accuracy) *
        (0.45 + traffic.pressure * 0.6 + car.tireWear[0] * 0.004) *
        Math.sin(this.totalRaceTime * 1.7 + this.gridSlot);
      traffic.plan(
        step,
        pose,
        line + (launch ? 0 : error),
        turn,
        skill,
        style,
        launch || streetBend,
        Number.isFinite(this.neutralLimit)
      );
      if (needsPit && barcelona && pose.s >= 4000 && pose.s < 4210) {
        // Establish a single file before the pit entry branches off.
        for (const other of otherAiCars) {
          if (other === this || other.retired || other.isInPitLane) continue;
          const gap = other.distanceAlongTrack - pose.s;
          if (
            gap > 0 &&
            gap < 65 &&
            (other.isEnteringPitTransition ||
              other.raceState === 'IN_LAP_EMERGENCY' ||
              other.raceState === 'IN_LAP' ||
              Math.abs(other.pose.d - pose.d) < 2.8)
          ) {
            traffic.limit = Math.min(
              traffic.limit,
              Math.max(0, other.speedMs + (gap - 13 - mySpeed * 0.23) * 1.25)
            );
          }
        }
      }
      if (streetBend && traffic.state === 'alongside') {
        // In the Fairmont hairpin a car on the inside travels the
        // shorter arc and must slow down to stay parallel to its rival.
        const hairpin = pose.s > 1330 && pose.s < 1395;
        if (hairpin) traffic.limit = Math.min(traffic.limit, traffic.target < 0 ? 9 : 12);
      }
      this.targetLateralOffset = traffic.target;
      this.currentManeuver = traffic.state;
      // A stalled pole sitter is visible to the entire column on the start straight.
      // Set up two parallel paths early instead of weaving around each queue member.
      const grid = this.activeCircuit?.gridSlots.player;
      if (
        grid &&
        playerOnTrack &&
        this.currentLap === 1 &&
        playerLap === 1 &&
        this.currentSector === 0 &&
        this.totalRaceTime > 0.55 &&
        playerSpeedKmh < 5 &&
        Math.abs(playerPos.x - grid.x) < 6 &&
        Math.abs(playerPos.z - grid.z) < 0.8 &&
        myX < playerPos.x + 13
      ) {
        const blockedLane = monaco ? this.initialLaneOffset < 0 : Math.abs(this.gridStartZ - grid.z) < 1;
        this.targetLateralOffset = monaco
          ? blockedLane
            ? 0.6
            : 3.65
          : blockedLane
            ? barcelona
              ? 0
              : 5.25
            : this.initialLaneOffset;
        if (blockedLane) this.currentManeuver = 'pass';
      }
      this.raceState =
        traffic.state === 'defend'
          ? 'DEFENDING'
          : traffic.state === 'cutback'
            ? 'SWITCHBACK'
            : traffic.state === 'pass' || traffic.state === 'alongside'
              ? 'ATTACKING'
              : 'RACING';
      if (
        needsPit &&
        (monaco
          ? pose.s >= 3020 && pose.s < 3070
          : barcelona
            ? this.currentSector === 3
            : this.currentSector === 4) &&
        traffic.state !== 'alongside'
      ) {
        this.targetLateralOffset = monaco ? 0 : barcelona ? 2 : 4.5;
        this.raceState = hasCriticalDamage ? 'IN_LAP_EMERGENCY' : 'IN_LAP';
      }
      this.slipstreamActive = traffic.wake > 0.04;
      if (this.isInEmergencyPitLap) this.raceState = 'IN_LAP_EMERGENCY';
    }
    car.wake = THREE.MathUtils.damp(car.wake, this.traffic.wake, 6, dt);
    car.dirtyAir = THREE.MathUtils.damp(car.dirtyAir, this.traffic.air.turbulence, 4, dt);
    // Limit both lateral speed and acceleration. Do not jump between lanes.
    const rate = THREE.MathUtils.clamp((this.targetLateralOffset - this.lateralOffset) * 4, -5, 5);
    this.shift += THREE.MathUtils.clamp(rate - this.shift, -16 * dt, 16 * dt);
    this.lateralOffset += this.shift * dt;
    const destX = tx - Math.cos(yaw) * this.lateralOffset,
      destZ = tz + Math.sin(yaw) * this.lateralOffset;
    this.strategyTimer -= dt;
    if (this.strategyTimer <= 0) {
      this.strategyTimer += 1 / 30;
      const wear = Math.max(...car.tireWear) / 100;
      const grip = THREE.MathUtils.clamp(
        TIRE_COMPOUNDS[this.currentCompound].gripMultiplier * (1 - 0.18 * wear),
        0.72,
        1.04
      );
      const health = Math.pow(Math.max(0.1, car.damage.engineHealth / 100), 0.35) * this.repairPace;
      const brake =
        (monaco
          ? Math.min(24, skill.brake * style.braking)
          : barcelona
            ? Math.min(29, skill.brake * style.braking)
            : skill.brake * style.braking) *
        grip *
        (1 - 0.08 * car.dirtyAir);
      let limit = Infinity,
        scan = -pose.along;
      // Backwards braking envelope over the next 250 metres. Include the
      // current segment at fractional distance to avoid pedal chatter.
      for (let j = 0; j < Math.min(n, monaco ? 125 : 68) && scan < 250; j++) {
        const k = (pose.idx + j) % n,
          p = pts[k];
        const kmh = j
          ? p.speedLimitKmh
          : THREE.MathUtils.lerp(
              p.speedLimitKmh,
              pts[(k + 1) % n].speedLimitKmh,
              pose.along / p.segmentLength!
            );
        const straight = THREE.MathUtils.smoothstep(kmh, 245, 342);
        const scale = THREE.MathUtils.lerp(
          (barcelona || monaco ? Math.min(1.045, skill.pace) : skill.pace) * grip,
          0.925 + skill.attack * 0.081,
          straight
        );
        const speed = (kmh / 3.6) * scale * health * style.pace;
        const remaining = Math.max(0, scan - mySpeed * (monaco ? 0.16 : 0.1));
        limit = Math.min(limit, Math.sqrt(speed * speed + 2 * brake * remaining));
        scan += p.segmentLength!;
      }
      if (needsPit && monaco && pose.s > 3000 && pose.s < 3078) {
        limit = Math.min(limit, Math.sqrt(15 ** 2 + 32 * Math.max(0, 3063 - pose.s)));
      }
      if (needsPit && !barcelona && this.currentSector === 4 && myX < -65) {
        limit = Math.min(limit, Math.sqrt((60 / 3.6) ** 2 + 36 * Math.max(0, -70 - myX)));
      }
      this.cachedTargetSpeedMs = limit;
      const zones = this.activeCircuit?.drsZones;
      this.isDrsZoneActive = !!zones?.length && Math.abs(pose.d) < width && isInsideDrsZone(pose.s, zones);
    }
    const inputs = this.currentInputs;
    this.controlTimer -= dt;
    if (this.controlTimer <= 0) {
      this.controlTimer += 1 / 60;
      // The front axle cuts a substantially shorter arc at the hairpin.
      // Measure pursuit close to the chassis centre here to prevent the
      // inside wheels from clipping the barrier during a two-wide pass.
      const hairpin = monaco && pose.s > 1330 && pose.s < 1408;
      const axle = hairpin ? 0.18 : 1.35;
      const dx = destX - myX - Math.sin(car.yaw) * axle,
        dz = destZ - myZ - Math.cos(car.yaw) * axle;
      const curvature =
        (2 * (dx * Math.cos(car.yaw) - dz * Math.sin(car.yaw))) / Math.max(4, dx * dx + dz * dz);
      const lock = car.steeringLock(mySpeedKmh);
      // Pure pursuit loses steering authority with the target behind the
      // axle. Recover the heading first after a spin, then blend back in.
      const errorYaw = getNearestAngle(car.yaw, Math.atan2(dx, dz)) - car.yaw;
      const outside = Math.abs(pose.d) > width - 0.6;
      const recovery = outside || Math.abs(errorYaw) > 1.05;
      const steering = THREE.MathUtils.clamp(
        recovery ? errorYaw * 1.35 : (Math.max(mySpeed, hairpin ? 10 : 16) * curvature) / (3.1 * lock),
        -1,
        1
      );
      inputs.steering += THREE.MathUtils.clamp(steering - inputs.steering, -0.135, 0.135);
      const compromised = this.currentManeuver === 'alongside' || this.currentManeuver === 'pass';
      const pace = this.cachedTargetSpeedMs * (tight && compromised ? (monaco ? 0.84 : 0.94) : 1);
      const target = Math.min(
        this.traffic.limit,
        this.neutralLimit,
        pace,
        this.isFinished ? 33 : Infinity,
        recovery ? (this.traffic.rearClear ? 12 : 5) : Infinity
      );
      const error = target - mySpeed;
      const drag = (0.1 + 0.0003 * mySpeed ** 2) * (car.isDrsOpen ? 0.45 : 1);
      const force = THREE.MathUtils.clamp(error * 5 + drag, -42, 32);
      const throttle = THREE.MathUtils.clamp(
        force / (30 / Math.max(1, car.gear * 0.56)),
        0,
        Math.min(1, 0.82 + skill.attack * 0.2)
      );
      const brake = THREE.MathUtils.clamp(-force / 42, 0, 1);
      // A single signed pedal crosses through coasting, except in an emergency.
      const prev = inputs.throttle - inputs.brake;
      const pedal = this.traffic.emergency
        ? -1
        : prev + THREE.MathUtils.clamp(throttle - brake - prev, -0.24, 0.13);
      inputs.throttle = Math.max(0, pedal);
      inputs.brake = car.speed < 0.35 ? 0 : Math.max(0, -pedal);
      if (recovery) inputs.brake = Math.min(0.59, inputs.brake);
      if (
        outside &&
        mySpeed < 16 &&
        this.rejoinBlocked(otherAiCars, playerPos, playerYaw, playerSpeedKmh / 3.6, !playerOnTrack)
      ) {
        inputs.throttle = 0;
        inputs.brake = mySpeed > 1 ? 0.55 : 0;
        inputs.handbrake = mySpeed < 1.5;
      }
      if (car.runoff?.gravel && mySpeed < 7) inputs.throttle = Math.min(0.46, inputs.throttle);
      inputs.drs =
        this.isDrsZoneActive && mySpeedKmh > 120 && !car.isDamageLimiterActive && inputs.brake < 0.05;
    }
    if (this.isFinished || !this.drsGranted) inputs.drs = false;
    if (
      mySpeedKmh < 4 &&
      inputs.throttle > 0.35 &&
      this.traffic.limit > 5 &&
      this.traffic.rearClear &&
      !this.isFinished
    ) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 1.5) {
        this.recoveryPhase = 'reverse';
        this.recoveryTimer = 0.65 + Math.min(0.5, this.recoveryAttempts * 0.2);
        this.recoveryAttempts++;
        this.clearTime = 0;
      }
    } else this.stuckTimer = 0;
    if (mySpeedKmh > 35) this.recoveryAttempts = 0;
    car.update(dt, inputs);
    const pos = car.position;
    if (barcelona || monaco) {
      const road = monaco ? Monaco.projectTrack(pos.x, pos.z) : projectTrack(pos.x, pos.z);
      pos.y = road.y + 0.35;
      if (Math.abs(car.speed) > 0.5)
        car.speed -= dt * 9.81 * road.slope * (Math.sin(car.yaw) * road.dx + Math.cos(car.yaw) * road.dz);
    }
    this.position.set(pos.x, pos.y, pos.z);
    this.updateLapTiming(dt, pos.x, pos.z);
    this.distanceAlongTrack = (pose.s + pose.speed * dt + this.totalTrackLength) % this.totalTrackLength;
    this.trackProgressNormalized = this.distanceAlongTrack / this.totalTrackLength;
  }

  // Check a swept corridor for the first second of the manoeuvre. A car
  // approaching from the side can be invisible to the usual rear check.
  private rejoinBlocked(
    cars: AICarController[],
    player: THREE.Vector3,
    yaw: number,
    speed: number,
    inPit: boolean
  ) {
    const p = this.physics.position;
    const advance = Math.max(4, this.physics.speed);
    const vx = advance * Math.sin(this.yaw),
      vz = advance * Math.cos(this.yaw);
    const crosses = (x: number, z: number, heading: number, v: number) => {
      const dx = x - p.x,
        dz = z - p.z;
      if (dx * dx + dz * dz > 110 * 110) return false;
      const ux = v * Math.sin(heading) - vx,
        uz = v * Math.cos(heading) - vz;
      const dot = dx * ux + dz * uz;
      if (dot >= 0) return false;
      const t = Math.min(1.05, -dot / Math.max(0.01, ux * ux + uz * uz));
      const radius = 3.1 + 1.6 * Math.abs(Math.sin(this.yaw - heading));
      return (dx + ux * t) ** 2 + (dz + uz * t) ** 2 < radius * radius;
    };
    if (!inPit && crosses(player.x, player.z, yaw, speed)) return true;
    for (const o of cars) {
      if (o === this || o.retired || o.isInPitLane) continue;
      if (crosses(o.physics.position.x, o.physics.position.z, o.yaw, o.physics.speed)) return true;
    }
    return false;
  }

  // Convert the signed local gap into the lap advantage at the same track point.
  private lapDifference(other: TrackPose, lap: number, sector: number) {
    if (this.isFinished) return 1;
    const length = this.totalTrackLength;
    const square = this.activeCircuit?.id === 'square_apex';
    return Math.round(
      (raceDistance(lap, sector, other.s, length, square) -
        raceDistance(this.currentLap, this.currentSector, this.pose.s, length, square)) /
        length
    );
  }

  // Move only the chassis. A recovery cannot erase damage, tyre wear or time.
  private relocate(x: number, z: number, yaw: number) {
    const ph = this.physics;
    const y = 0.35 + (ph.monacoRack ? Monaco.projectTrack(x, z).y : ph.runoff ? projectTrack(x, z).y : 0);
    Object.assign(ph.position, { x, y, z });
    Object.assign(ph.prevPosition, ph.position);
    ph.yaw = ph.prevYaw = yaw;
    ph.speed = ph.angularVelocity = ph.lateralSpeed = ph.roll = ph.pitch = 0;
    ph.gear = 1;
    ph.runoff?.reset();
    this.position.set(x, y, z);
    this.pose.locate(this.waypoints, x, z, yaw, 0);
    this.lastClosestIdx = this.pose.idx;
    this.distanceAlongTrack = this.pose.s;
    this.stuckTimer = this.immobilised = this.recoveryAttempts = this.clearTime = 0;
    this.strandedX = x;
    this.strandedZ = z;
    this.recoveryPhase = 'none';
    this.controlTimer = this.perceptionTimer = this.strategyTimer = 0;
    this.currentInputs.handbrake = this.currentInputs.drs = false;
  }

  private towToBox(cars: AICarController[]) {
    const x = this.team.pitStallX;
    if (
      cars.some(
        (o) =>
          o !== this &&
          !o.retired &&
          Math.abs(o.physics.position.x - x) < 6 &&
          Math.abs(o.physics.position.z + 110.5) < 3
      )
    )
      return;
    this.relocate(x, -110.5, Math.PI / 2);
    // Discard the incomplete lap. Never credit a finish-line crossing on a tow.
    this.currentSector = 0;
    this.isEnteringPitTransition = this.hasServicedInBox = false;
    this.assistedRepair = this.isInPitLane = this.isStationaryInBox = true;
    this.pitDuration = 12;
    this.pitTimer = this.pitProgress = 0;
  }

  public disqualify() {
    if (this.retired || this.isFinished) return;
    // Emit the actual broken panels at the contact point before hiding the chassis.
    if (this.carModel.onPartDetached) this.syncVisuals(0, 1);
    this.disqualified = this.retired = true;
    this.carModel.group.visible = false;
    this.isInPitLane = this.isStationaryInBox = this.isEnteringPitTransition = this.assistedRepair = false;
    this.currentInputs.throttle = this.currentInputs.brake = this.currentInputs.steering = 0;
    this.currentInputs.drs = this.currentInputs.handbrake = false;
    this.physics.speed = this.physics.angularVelocity = this.physics.lateralSpeed = 0;
    this.plannedPitLaps.length = 0;
  }

  public followEscort(dt: number) {
    const ph = this.physics,
      p = ph.position;
    this.hasReactedToLights = true;
    this.totalRaceTime += dt;
    this.position.set(p.x, p.y, p.z);
    this.pose.locate(this.waypoints, p.x, p.z, ph.yaw, ph.speed);
    this.lastClosestIdx = this.pose.idx;
    this.distanceAlongTrack = this.pose.s;
    this.trackProgressNormalized = this.pose.s / this.totalTrackLength;
    this.lateralOffset = this.targetLateralOffset = this.pose.d;
    this.recoveryPhase = 'none';
    this.stuckTimer = this.recoveryAttempts = this.immobilised = this.clearTime = 0;
    this.strandedX = p.x;
    this.strandedZ = p.z;
    this.controlTimer = this.perceptionTimer = this.strategyTimer = 0;
    this.currentInputs.throttle = this.currentInputs.brake = this.currentInputs.steering = 0;
    this.currentInputs.handbrake = this.currentInputs.drs = false;
    this.escortedLap = true;
    this.currentLapTime += dt;
    this.currentSector = sectorAt(this.activeCircuit, this.distanceAlongTrack);
  }

  private escortedLap = false;
  private updateLapTiming(dt: number, x: number, z: number) {
    if (this.isFinished) return;
    this.currentLapTime += dt;
    const result = this.activeCircuit.checkSectorProgress(x, z, this.currentSector);
    this.currentSector = result.newSector;
    if (!result.lapCompleted) return;
    const line = this.activeCircuit.id === 'square_apex' ? -10 : 0;
    this.lastLapTime = crossingTime(this.currentLapTime, dt, line, this.physics.prevPosition.x, x);
    if (!this.escortedLap && (!this.bestLapTime || this.lastLapTime < this.bestLapTime))
      this.bestLapTime = this.lastLapTime;
    this.escortedLap = false;
    this.stint.finishLap(
      Math.max(...this.tireWear),
      this.currentCompound,
      this.isInPitLane || this.isEnteringPitTransition
    );
    this.currentLap++;
    this.currentLapTime -= this.lastLapTime;
  }

  // Both pit lanes run along +X. Reserve the box while its previous occupant
  // is pulling away, and keep a braking gap to the queue in the fast lane.
  private drivePit(
    dt: number,
    barcelona: boolean,
    cars: AICarController[],
    player: THREE.Vector3 | undefined,
    playerSpeed: number,
    playerInPit: boolean
  ) {
    const car = this.physics,
      pos = car.position;
    car.runoff?.sample(car, dt, 0);
    const monaco = this.activeCircuit.id === 'monaco';
    const laneZ = monaco ? -104 : barcelona ? -115.5 : -119,
      boxZ = -110.5,
      stallX = this.team.pitStallX;
    const entry = monaco ? -65 : barcelona ? -217 : -68,
      exit = monaco ? 48 : barcelona ? 355 : 48,
      mergeEnd = monaco ? 124 : barcelona ? 560 : 79;
    const speedCap = (getMobilityMaxSpeedKmh(car.hasAnyPuncture, car.damage) ?? Infinity) / 3.6;
    const limit = Math.min(60 / 3.6, speedCap);
    Object.assign(car.prevPosition, pos);
    car.prevYaw = car.yaw;
    car.prevRoll = car.roll;
    car.prevPitch = car.pitch;
    car.pitch = car.dirtyAir = car.wake = 0;
    car.isDrsOpen = car.isDrsAvailable = this.currentInputs.drs = this.isDrsZoneActive = false;
    car.angularVelocity = car.lateralSpeed = car.roll = 0;
    const prevSpeed = car.speed;
    const leaving = this.hasServicedInBox;
    let stop = leaving ? Infinity : stallX;
    let hardStop = Infinity;
    let release = true;
    let safeMerge = true;
    let following = Infinity;
    let approachStop = Infinity;
    const curved = barcelona && this.isEnteringPitTransition;
    const inspect = (x: number, z: number, speed: number, inPit: boolean, other?: AICarController) => {
      const gap = x - pos.x;
      if (inPit) {
        if (monaco && this.isEnteringPitTransition) {
          const ahead = other?.isEnteringPitTransition
            ? other.pitEntryDistance
            : x >= entry
              ? Monaco.entryLength + x - entry
              : Infinity;
          const gap = ahead - this.pitEntryDistance;
          if (gap > 0) {
            approachStop = Math.min(approachStop, Math.max(0, gap - 7));
            following = Math.min(following, Math.sqrt(speed ** 2 + 32 * Math.max(0, gap - 9)));
          }
          return;
        }
        if (curved) {
          // The entry turns through 90 degrees. X barely changes on its first leg.
          const s = other?.isEnteringPitTransition
            ? other.distanceAlongTrack
            : x >= entry
              ? this.totalTrackLength + x
              : projectTrack(x, z).s;
          const separation = s - this.distanceAlongTrack;
          if (separation > 0 && separation < 100) {
            approachStop = Math.min(approachStop, Math.max(0, separation - 8));
            following = Math.min(following, Math.sqrt(speed ** 2 + 32 * Math.max(0, separation - 10)));
          }
          return;
        }
        if (other?.isEnteringPitTransition && x < entry - 1 && !this.isEnteringPitTransition) return;
        const ahead = gap > 0 || (gap === 0 && (!other || other.gridSlot < this.gridSlot));
        const teammate = other?.team.pitStallX === stallX;
        if (!leaving && ahead && teammate && x < stallX + 7) stop = Math.min(stop, stallX - 18);
        // An occupied neighbouring bay also intersects the last metres of
        // the S-bend. Only through traffic may pass a parked car.
        const through = leaving ? pos.x > stallX + 14 : stallX - x > 15;
        const parked =
          (other?.isStationaryInBox || (!other && speed < 0.5 && Math.abs(z - boxZ) < 1)) &&
          !teammate &&
          through;
        if (ahead && !parked && gap < 65) {
          // A second departing car must not take over normal steering while
          // the first is still yielding just beyond the end of the white line.
          const queuedAtExit = leaving && x >= exit && pos.x > exit - 20;
          const clearance = queuedAtExit ? 15 : 6.4;
          following = Math.min(
            following,
            Math.sqrt(Math.max(0, speed) ** 2 + 20 * Math.max(0, gap - clearance - 0.6))
          );
          hardStop = Math.min(hardStop, Math.max(pos.x, x - clearance));
          if (queuedAtExit && gap < 22) safeMerge = false;
        }
        // Fast lane has priority over cars waiting at their marks.
        if (
          leaving &&
          pos.x <= stallX + 0.1 &&
          Math.abs(z - laneZ) < 3 &&
          speed > 2 &&
          gap < 0 &&
          gap > -speed * 1.35 &&
          (!other || other.team.pitStallX > stallX + 15)
        )
          release = false;
      } else if (monaco && leaving && pos.x >= exit - 5) {
        // Keep the pit exit clear of the pack before crossing the pit line.
        if (x > -110 && x < 170 && z < -105 && z > -145) {
          const remaining = Math.max(0, mergeEnd - pos.x);
          const time = Math.min(
            2.4,
            (2 * remaining) / Math.max(1, car.speed + Math.sqrt(car.speed ** 2 + 20 * remaining))
          );
          const forecast = gap + speed * time - remaining;
          if ((forecast > -30 && forecast < 13) || (gap < 0 && forecast > 0)) safeMerge = false;
        }
      } else if (
        leaving &&
        pos.x >= exit - 5 &&
        z < -121 &&
        z > -140 &&
        x < Math.max(pos.x, mergeEnd) + 25 &&
        x > pos.x - 190
      ) {
        if (gap > 0 && gap < 55 && Math.abs(z - pos.z) < 4) {
          following = Math.min(following, Math.sqrt(Math.max(0, speed) ** 2 + 30 * Math.max(0, gap - 10)));
          hardStop = Math.min(hardStop, Math.max(pos.x, x - 7));
        }
        // A stopped car still needs enough runway to steer into the lane.
        // Look beyond the painted line and account for closing speed as the
        // next group accelerates. Once committed, don't stop across the apex.
        const lateralRemaining = Math.max(0, pos.z + (barcelona ? 126.8 : 125));
        const remaining = Math.max(lateralRemaining / 0.42, mergeEnd - pos.x, 0);
        const mergeSpeed = Math.min(barcelona ? 60 : 34, Math.sqrt(car.speed ** 2 + 20 * remaining));
        const t = Math.min(2.4, (2 * remaining) / Math.max(1, car.speed + mergeSpeed));
        const acceleration = !barcelona && speed > 20 && speed < 65 ? 8 : 0;
        const atMerge = gap + speed * t + 0.5 * acceleration * t * t - remaining;
        const margin = 12 + Math.max(0, speed + acceleration * t - mergeSpeed) * (barcelona ? 0.85 : 1.28);
        if (
          Math.abs(gap) < 9 ||
          (atMerge > -margin && atMerge < 12) ||
          (gap < 0 && atMerge > 0) ||
          (gap > 0 && atMerge < 0 && x > mergeEnd - 15)
        )
          safeMerge = false;
      }
    };
    for (const other of cars) {
      if (other === this || other.retired) continue;
      const p = other.physics.position;
      inspect(p.x, p.z, other.speedMs, other.isInPitLane || other.isEnteringPitTransition, other);
    }
    if (player) inspect(player.x, player.z, playerSpeed, playerInPit);
    if (this.isStationaryInBox) {
      this.servicePitBox(dt);
    } else {
      const approaching = this.isEnteringPitTransition;
      const remaining = monaco
        ? 0
        : barcelona
          ? this.totalTrackLength + entry - this.distanceAlongTrack
          : entry - pos.x;
      const exiting = leaving && pos.x >= exit;
      const target = approaching
        ? Math.sqrt(limit ** 2 + 2 * (barcelona ? 11 : 18) * Math.max(0, remaining - (barcelona ? 20 : 1)))
        : exiting
          ? barcelona
            ? 60
            : 34
          : limit;
      const desired = Math.min(target, following, Math.sqrt(16 * Math.max(0, stop - pos.x)));
      car.speed = release
        ? Math.min(
            speedCap,
            THREE.MathUtils.clamp(desired, car.speed - 22 * dt, car.speed + (exiting ? 10 : 7) * dt)
          )
        : 0;
      if (!approaching && !exiting) car.speed = Math.min(limit, car.speed);
      if (approaching && monaco) {
        car.speed = Math.min(car.speed, approachStop / dt);
        this.pitEntryDistance = Math.min(Monaco.entryLength, this.pitEntryDistance + dt * car.speed);
        Monaco.entryAt(this.pitEntryDistance, pos);
        pos.x += this.pitEntryOffset * (1 - THREE.MathUtils.smoothstep(this.pitEntryDistance, 0, 13));
      } else if (approaching && barcelona) {
        car.speed = Math.min(car.speed, approachStop / dt);
        this.distanceAlongTrack += car.speed * dt;
        const p = sampleTrack(this.distanceAlongTrack);
        const blend = THREE.MathUtils.smoothstep(p.s, this.pitEntryDistance, 4320);
        const offset =
          THREE.MathUtils.lerp(this.pitEntryOffset, 9.6, blend) +
          4.9 * THREE.MathUtils.smoothstep(p.s, 4320, 4440);
        pos.x = p.x - p.dz * offset;
        pos.z = p.z + p.dx * offset;
      } else {
        const committed = monaco ? pos.x > 78 : pos.z <= (barcelona ? -123 : -122);
        if (exiting && !safeMerge && !committed) {
          const room = Math.max(0, mergeEnd - (monaco ? 46 : barcelona ? 40 : 11) - pos.x);
          car.speed = Math.max(car.speed - 22 * dt, Math.min(car.speed, Math.sqrt(30 * room)));
        }
        stop = Math.min(stop, hardStop);
        if (!safeMerge && exiting && !committed) stop = Math.min(stop, monaco ? 78 : barcelona ? 595 : 73);
        if (monaco && exiting) stop = Math.min(stop, mergeEnd);
        const nextX = Math.min(Math.max(pos.x, stop), pos.x + car.speed * dt);
        if (approaching) {
          pos.z = THREE.MathUtils.lerp(
            this.pitEntryOffset,
            laneZ,
            THREE.MathUtils.smoothstep(nextX, this.pitEntryDistance, entry)
          );
        } else if (!leaving) {
          pos.z = THREE.MathUtils.lerp(laneZ, boxZ, THREE.MathUtils.smoothstep(nextX, Math.max(entry, stallX - 18), stallX));
        } else {
          const fast = THREE.MathUtils.lerp(
            boxZ,
            laneZ,
            THREE.MathUtils.smoothstep(nextX, stallX, Math.min(exit, stallX + 18))
          );
          const merge = THREE.MathUtils.smoothstep(nextX, exit, mergeEnd);
          // Stay parallel to the circuit if the projected gap disappears.
          // Rejoin progressively once the passing car has cleared our nose.
          const desiredZ = THREE.MathUtils.lerp(fast, -127, merge);
          pos.z =
            nextX <= exit
              ? fast
              : monaco
                ? Monaco.exitAt(nextX)
                : Math.max(
                    desiredZ,
                    pos.z - Math.min(barcelona ? 6 : 9, car.speed * 0.45) * dt,
                    safeMerge || committed ? -Infinity : Math.min(pos.z, -120)
                  );
        }
        // Use arc length rather than X velocity through the two S bends.
        const length = Math.hypot(nextX - pos.x, pos.z - car.prevPosition.z);
        const fraction = length > 0 ? Math.min(1, (car.speed * dt) / length) : 1;
        pos.x += (nextX - pos.x) * fraction;
        pos.z = THREE.MathUtils.lerp(car.prevPosition.z, pos.z, fraction);
        if (nextX === stop && stop - pos.x < 0.001 && !(monaco && exiting && stop === mergeEnd)) {
          pos.x = stop;
          car.speed = Math.min(car.speed, (pos.x - car.prevPosition.x) / dt);
        }
      }
      if (approaching && pos.x >= entry) {
        this.isEnteringPitTransition = false;
        this.isInPitLane = true;
      }
      if (!leaving && pos.x >= stallX) {
        this.pitDuration = serviceTime(
          this.damage,
          this.pitCallAge >= 1.5 || !this.isInEmergencyPitLap,
          this.gridSlot
        );
        this.isStationaryInBox = true;
        car.speed = 0;
        this.pitTimer = 0;
      }
      if (leaving && pos.x >= mergeEnd && pos.z <= (monaco ? -116 : barcelona ? -126.8 : -125)) {
        this.isInPitLane = this.hasServicedInBox = false;
        this.lateralOffset = this.targetLateralOffset = monaco
          ? Monaco.projectTrack(pos.x, pos.z).d
          : pos.z + 130;
        this.strategyTimer = this.controlTimer = this.perceptionTimer = this.shift = 0;
      }
    }
    const dx = pos.x - car.prevPosition.x;
    const dz = pos.z - car.prevPosition.z;
    const travelled = Math.hypot(dx, dz);
    if (travelled > 1e-6) car.yaw = getNearestAngle(car.yaw, Math.atan2(dx, dz));
    car.visualSteerAngle = car.steerAngle =
      travelled > 1e-6
        ? THREE.MathUtils.clamp(((car.yaw - car.prevYaw) * car.wheelbase) / travelled, -0.5, 0.5)
        : 0;
    for (let i = 0; i < 4; i++) car.wheelRotations[i] += travelled / car.rollingRadius;
    this.currentInputs.brake = car.speed < prevSpeed || this.isStationaryInBox ? 0.65 : 0;
    this.currentInputs.throttle = car.speed > prevSpeed ? 0.7 : 0;
    car.matchGearToSpeed();
    if (barcelona) pos.y = projectTrack(pos.x, pos.z).y + 0.35;
    this.position.set(pos.x, pos.y, pos.z);
    this.pose.locate(this.waypoints, pos.x, pos.z, car.yaw, car.speed);
    this.lastClosestIdx = this.pose.idx;
    if (!this.isEnteringPitTransition || !barcelona) this.distanceAlongTrack = this.pose.s;
    if (monaco) {
      // The swimming pool section runs close by. Keep the queue on the
      // start/finish branch, even where that lane is further from the car.
      this.distanceAlongTrack = this.isEnteringPitTransition
        ? THREE.MathUtils.lerp(
            3070,
            this.totalTrackLength + entry,
            this.pitEntryDistance / Monaco.entryLength
          )
        : pos.x < 0
          ? this.totalTrackLength + pos.x
          : pos.x;
      this.pose.s = this.distanceAlongTrack;
      this.pose.idx = Math.floor(this.pose.s / Monaco.STEP) % this.waypoints.length;
    }
    this.trackProgressNormalized = this.distanceAlongTrack / this.totalTrackLength;
    this.updateLapTiming(dt, pos.x, pos.z);
  }

  private servicePitBox(dt: number): void {
    this.pitTimer += dt;
    // A long damage repair holds the chassis on the jacks. Keep the final
    // wheel exchange and release at normal speed even after a recovery.
    const choreography = Math.min(3.2, this.pitDuration);
    this.pitProgress = Math.min(
      1,
      this.pitTimer / choreography,
      Math.max(0.19, 1 - (this.pitDuration - this.pitTimer) / choreography)
    );

    // Finalize repairs at jack drop. Keep the damaged state for the repair interval.
    if (this.pitProgress >= 0.78 && !this.hasServicedInBox) {
      // A wear-triggered stop replaces an imminent scheduled stop. Leave
      // enough tyre life for the long Barcelona lap, including the pit entry.
      this.plannedPitLaps = this.plannedPitLaps.filter((lap) => lap > this.currentLap + 2);
      const stintEnd = this.plannedPitLaps[0] ?? this.totalLaps;
      const laps = Math.max(1, stintEnd - this.currentLap + (this.currentSector === 0 ? 1 : 0));
      this.nextPitCompound = this.stint.select(
        laps,
        this.currentCompound,
        this.totalLaps >= 20 && this.compoundsUsed.size === 1
      );
      this.currentCompound = this.nextPitCompound;
      this.stint.service();
      this.pitCallAge = 0;
      this.repairPace = 1;

      this.compoundsUsed.add(this.currentCompound);
      this.carModel.setTireCompoundVisuals(this.currentCompound);
      this.physics.setTireCompound(this.currentCompound);
      this.physics.repairFull();
      this.assistedRepair = false;
      this.carModel.repairWingVisuals();
      this.isInEmergencyPitLap = false;
      this.hasServicedInBox = true;
    }

    if (this.pitTimer >= this.pitDuration) {
      this.isStationaryInBox = false;
      this.pitStopsCount++;
    }
  }

  /**
   * Exports live data for F1 leaderboard
   */
  public getLeaderboardData(
    position: number,
    gapFormatted: string,
    aheadFormatted: string
  ): DriverLeaderboardEntry {
    const avgWear =
      (this.physics.tireWear[0] +
        this.physics.tireWear[1] +
        this.physics.tireWear[2] +
        this.physics.tireWear[3]) /
      4;
    return {
      id: this.team.id,
      position,
      driverCode: this.team.driverCode,
      driverName: this.team.driverName,
      driverNumber: this.team.driverNumber,
      teamName: this.team.teamName,
      teamColorCss: this.team.teamColorCss,
      currentLap: Math.min(this.currentLap, this.totalLaps),
      currentSector: this.currentSector,
      currentCompound: this.currentCompound,
      compoundsUsed: Array.from(this.compoundsUsed),
      hasSatisfiedTireRule: this.totalLaps < 20 || this.compoundsUsed.size >= 2,
      tireWearAvg: avgWear,
      pitStopsCount: this.pitStopsCount,
      isInPit: this.isInPitLane,
      gapToLeaderFormatted: gapFormatted,
      gapToAheadFormatted: aheadFormatted,
      lastLapTime: this.lastLapTime,
      bestLapTime: this.bestLapTime,
      currentLapTime: this.currentLapTime,
      totalRaceTime: this.isFinished ? this.finishTime : this.totalRaceTime,
      isPlayer: false,
      isFinished: this.isFinished,
      retired: this.retired,
      hasPenalty: false,
      penaltySeconds: 0,
    };
  }

  /**
   * Synchronizes 3D mesh transforms and dynamic visuals once per render frame with sub-frame interpolation
   */
  public syncVisuals(dt: number, alpha: number = 1.0, cameraPos?: THREE.Vector3, detail = 1): void {
    if (this.retired) return;
    const clampedAlpha = THREE.MathUtils.clamp(alpha, 0, 1);
    const prevPos = this.physics.prevPosition;
    const curPos = this.physics.position;

    const x = THREE.MathUtils.lerp(prevPos.x, curPos.x, clampedAlpha);
    const y = THREE.MathUtils.lerp(prevPos.y, curPos.y, clampedAlpha);
    const z = THREE.MathUtils.lerp(prevPos.z, curPos.z, clampedAlpha);

    let yawDiff = this.physics.yaw - this.physics.prevYaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    const yaw = this.physics.prevYaw + yawDiff * clampedAlpha;

    const roll = THREE.MathUtils.lerp(this.physics.prevRoll, this.physics.roll, clampedAlpha);

    const camDist = cameraPos ? Math.hypot(x - cameraPos.x, z - cameraPos.z) : 0;
    // GridCar culls distant meshes after detaching broken parts. Skipping
    // this step earlier would spawn debris only as the camera approaches.
    const surface = this.physics.monacoRack
      ? Monaco.roadAttitude(x, z, yaw)
      : this.activeCircuit?.id === 'barcelona_catalunya'
        ? roadAttitude(x, z, yaw)
        : null;
    const stop = this.isStationaryInBox ? this.pitProgress : 0;
    this.carModel.service?.(stop, detail);
    const vehicleWorldY =
      (surface ? surface.y + 0.35 + (this.physics.runoff?.heave ?? 0) : y) + serviceLift(stop);
    this.position.set(x, surface ? vehicleWorldY : y, z);
    this.carModel.group.position.set(x, vehicleWorldY, z);
    const pitch = surface
      ? THREE.MathUtils.lerp(this.physics.prevPitch, this.physics.pitch, clampedAlpha)
      : 0;
    this.carModel.group.rotation.set(
      (surface?.pitch ?? 0) + pitch,
      yaw,
      (surface?.roll ?? 0) + roll,
      surface ? 'YXZ' : 'XYZ'
    );
    if (this.carModel.contactShadowMesh && camDist < 165) {
      anchorShadow(
        this.carModel.group,
        this.carModel.contactShadowMesh,
        yaw,
        this.physics.runoff,
        camDist < 36,
        this.physics.monacoRack
      );
    }

    const speedKmh = Math.abs(this.physics.speed) * 3.6;
    this.carModel.setDRS(this.physics.isDrsOpen, dt, speedKmh);
    this.carModel.update(
      this.physics.visualSteerAngle,
      this.physics.wheelRotations,
      this.currentInputs.brake,
      speedKmh,
      this.physics.damage,
      this.physics.isShifting,
      this.physics.rpm,
      this.physics.wheelSuspensionCompression,
      this.physics.isPunctured,
      this.physics.tireWear,
      dt,
      this.currentInputs.throttle,
      camDist
    );
  }
}
