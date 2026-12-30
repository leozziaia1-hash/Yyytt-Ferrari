import * as THREE from 'three';
import { CarModel } from '../models/CarModel';
import { TeamLiveryConfig, RaceDifficulty, DriverLeaderboardEntry } from '../career/CareerTypes';
import { TireCompoundType, TIRE_COMPOUNDS } from '../physics/TireCompound';
import { ParticleSystem } from '../particles/ParticleSystem';
import { DamageState, VehiclePhysics, CarInputs } from '../physics/VehiclePhysics';
import { TrackPose, Racecraft, skills, styles, type Maneuver } from './Racecraft';
import { SplinePoint, SHARED_CIRCUIT_WAYPOINTS, CIRCUIT_TOTAL_LENGTH } from '../career/CircuitWaypoints';
import { ICircuitDefinition } from '../circuits/ICircuit';
import { BarcelonaRunoff } from '../circuits/barcelona/BarcelonaRunoff';
import { projectTrack, racingOffset, roadAttitude, sampleTrack } from '../circuits/barcelona/BarcelonaLayout';
import { isInsideDrsZone } from '../race/DrsLogic';

export type { SplinePoint };

export type AIRacingState = 'RACING' | 'ATTACKING' | 'DEFENDING' | 'SWITCHBACK' | 'IN_LAP_EMERGENCY';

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
>;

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
  public stuckTimer: number = 0;
  public recoveryPhase: 'none' | 'reverse' | 'turn_in' = 'none';
  public recoveryTimer: number = 0;

  // Active Overtaking, Slipstream & Official F1 DRS State
  public slipstreamActive = false;
  public isDrsZoneActive: boolean = false;
  // Tire Compound & Degradation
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
  public readonly pitDuration: number = 4.0; // Calibrated 4.0s pit service duration
  public plannedPitLaps: number[] = [];

  // Timing & Telemetry
  public totalLaps: number = 20;
  public currentLapTime: number = 0;
  public lastLapTime: number | null = null;
  public bestLapTime: number | null = null;
  public totalRaceTime: number = 0;
  public isFinished: boolean = false;
  private stoppedTime = 0;
  public retired = false;
  public finishTime: number = 0;

  // Track geometry metrics
  public totalTrackLength: number = 974.76;
  public waypoints: SplinePoint[] = [];
  public activeCircuit?: ICircuitDefinition;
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
    visual?: RivalModel
  ) {
    this.team = team;
    this.difficulty = difficulty;
    this.totalLaps = totalRaceLaps;
    this.startCompound = this.currentCompound = startingCompound;
    this.compoundsUsed.add(startingCompound);
    this.carModel = visual ?? new CarModel(team, true);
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
    if (totalLaps === 9) {
      if (this.currentCompound === 'soft') {
        this.plannedPitLaps = [4];
        this.nextPitCompound = 'medium';
      } else {
        this.plannedPitLaps = [];
      }
    } else if (totalLaps === 20) {
      const pitLap = 7 + ((this.gridSlot * 3) % 8);
      this.plannedPitLaps = [pitLap];
      if (this.currentCompound === 'soft') {
        this.nextPitCompound = 'medium';
      } else if (this.currentCompound === 'medium') {
        this.nextPitCompound = 'hard';
      } else {
        this.nextPitCompound = 'soft';
      }
    } else {
      this.plannedPitLaps = [13 + ((this.gridSlot * 3) % 8), 30 + ((this.gridSlot * 3) % 8)];
      this.nextPitCompound = this.currentCompound === 'soft' ? 'medium' : 'hard';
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
    this.style = styles[(gridSlot - 2 + styles.length) % styles.length];
    this.pose.locate(this.waypoints, gridX, gridZ, gridYaw, 0);
    this.initialLaneOffset = this.lateralOffset = this.targetLateralOffset = this.pose.d;
    this.distanceAlongTrack = this.pose.s;
    this.currentLap = 1;
    this.currentSector = this.currentLapTime = this.totalRaceTime = 0;
    this.lastLapTime = this.bestLapTime = null;
    this.isFinished = this.retired = false;
    this.stoppedTime = this.finishTime = 0;
    this.carModel.group.visible = true;
    this.pitStopsCount = this.pitTimer = this.pitProgress = 0;
    this.controlTimer = this.perceptionTimer = this.strategyTimer = this.shift = 0;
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
    playerIsInPit = false
  ): void {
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

    // Reaction delay after lights out before launch
    if (!this.hasReactedToLights) {
      this.reactionTimer -= dt;
      if (this.reactionTimer <= 0) {
        this.hasReactedToLights = true;
      } else {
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

    if (this.retired) return;
    this.totalRaceTime += dt;
    // Leave the wreck as a physical obstacle during the incident, then clear it.
    if (this.damage.isTotaled) {
      this.physics.update(dt, this.currentInputs);
      this.pose.locate(
        this.waypoints,
        this.physics.position.x,
        this.physics.position.z,
        this.yaw,
        this.physics.speed
      );
      if (this.speedMs < 1) this.stoppedTime += dt;
      if (this.stoppedTime > 8) {
        this.retired = true;
        this.carModel.group.visible = false;
      }
      return;
    }
    const barcelona = this.activeCircuit?.id === 'barcelona_catalunya';
    this.currentInputs.handbrake = false;

    // 2. Autonomous Collision Recovery State Machine (Reversing & Turn-in)
    if (this.recoveryPhase !== 'none') {
      const numPts = this.waypoints.length;
      const cPt = this.waypoints[this.lastClosestIdx % numPts];
      const nextPt = this.waypoints[(this.lastClosestIdx + 3) % numPts];
      const targetYaw = Math.atan2(nextPt.x - cPt.x, nextPt.z - cPt.z);
      let headingErr = targetYaw - this.physics.yaw;
      while (headingErr > Math.PI) headingErr -= Math.PI * 2;
      while (headingErr < -Math.PI) headingErr += Math.PI * 2;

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
        this.recoveryTimer -= dt;
        this.physics.gear = 1;
        this.currentInputs.throttle = this.physics.runoff?.gravel ? 0.48 : 0.85;
        this.currentInputs.brake = 0;
        this.currentInputs.steering = THREE.MathUtils.clamp(headingErr * 1.5, -1.0, 1.0);
        this.currentInputs.handbrake = false;
        this.physics.update(dt, this.currentInputs);

        if (this.recoveryTimer <= 0 || (this.speedKmh > 18.0 && Math.abs(headingErr) < 0.35)) {
          this.recoveryPhase = 'none';
          this.stuckTimer = 0;
        }
      }

      if (barcelona)
        this.physics.position.y = projectTrack(this.physics.position.x, this.physics.position.z).y + 0.35;
      this.position.set(this.physics.position.x, this.physics.position.y, this.physics.position.z);
      return;
    }

    // 3. Pit Lane Trajectory & Timed Stop
    if (barcelona && (this.isEnteringPitTransition || this.isInPitLane)) {
      this.updateBarcelonaPit(dt);
      return;
    }
    if (this.isInPitLane || this.isEnteringPitTransition) {
      this.driveSquarePit(dt, particles);
      return;
    }

    const myX = this.physics.position.x;
    const myZ = this.physics.position.z;
    const mySpeed = Math.abs(this.physics.speed);
    const mySpeedKmh = mySpeed * 3.6;

    // Check emergency damage: only true disabling damage triggers an emergency pit lap
    const hasCriticalDamage =
      this.physics.damage.engineHealth < 40 ||
      this.physics.damage.overallHealth < 30 ||
      this.physics.isPunctured.some((p) => p) ||
      this.physics.damage.frontWingLeftDetached ||
      this.physics.damage.frontWingRightDetached;

    const needsPit =
      hasCriticalDamage ||
      this.plannedPitLaps.includes(this.currentLap) ||
      (this.currentLap < this.totalLaps &&
        Math.max(...this.physics.tireWear) >
          TIRE_COMPOUNDS[this.currentCompound].cliffThreshold - (barcelona ? 13 : 5));

    if (hasCriticalDamage) {
      this.isInEmergencyPitLap = true;
      this.raceState = 'IN_LAP_EMERGENCY';
    }

    // Dynamic Pit Lane Entry Navigation using active circuit topology
    const pz = this.activeCircuit?.pitZone || { minX: -65.0, maxX: 45.0, minZ: -120.0, maxZ: -106.0 };

    if (!this.isFinished && needsPit && barcelona) {
      // Commit on the short straight after T13, before the entry line on the right.
      const { s, lateral } = projectTrack(myX, myZ);
      if (s >= 4160 && s < 4210 && Math.abs(lateral) <= 9) {
        this.isEnteringPitTransition = true;
        this.pitEntryDistance = this.distanceAlongTrack = s;
        this.pitEntryOffset = lateral;
        this.plannedPitLaps = this.plannedPitLaps.filter((lap) => lap !== this.currentLap);
        this.pitTimer = this.pitProgress = 0;
        this.updateBarcelonaPit(dt);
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
      this.driveSquarePit(dt, particles);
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
    const launch = this.currentLap === 1 && this.totalRaceTime < (barcelona ? 3.4 : 1.55);
    // Interpolate the target within a segment, including across the lap seam.
    const look =
      mySpeed < 10 && (this.currentManeuver === 'pass' || this.currentManeuver === 'cutback')
        ? 3.4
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
    const tight = a.speedLimitKmh < 225 || Math.abs(Math.sin(yaw - pose.tangent)) > 0.24;
    const width = barcelona ? sampleTrack(a.accumulatedDistance!).halfWidth : 8;
    const line = launch
      ? this.initialLaneOffset
      : barcelona
        ? racingOffset(a.accumulatedDistance! + distance) * 0.67
        : 0;
    this.perceptionTimer -= dt;
    if (this.perceptionTimer <= 0) {
      const step = 1 / 60;
      this.perceptionTimer += step;
      const traffic = this.traffic;
      traffic.begin(Math.min(width - 1.6, barcelona ? 4.5 : 5.35), tight);
      if (!playerIsInPit && (playerPos.x - myX) ** 2 + (playerPos.z - myZ) ** 2 < 105 ** 2) {
        this.opponent.locate(
          pts,
          playerPos.x,
          playerPos.z,
          playerYaw,
          playerSpeedKmh / 3.6,
          playerLateralSpeed
        );
        traffic.observe(pose, this.opponent, this.totalTrackLength);
      }
      for (const rival of otherAiCars) {
        if (rival === this || rival.retired || rival.isInPitLane || rival.isEnteringPitTransition) continue;
        if ((rival.physics.position.x - myX) ** 2 + (rival.physics.position.z - myZ) ** 2 < 105 ** 2)
          traffic.observe(pose, rival.pose, this.totalTrackLength);
      }
      const error = (1 - skill.accuracy) * 0.45 * Math.sin(this.totalRaceTime * 1.7 + this.gridSlot);
      traffic.plan(step, pose, line + (launch ? 0 : error), turn, skill, style, launch);
      this.targetLateralOffset = traffic.target;
      this.currentManeuver = traffic.state;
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
        (barcelona ? this.currentSector === 3 : this.currentSector === 4) &&
        traffic.state !== 'alongside'
      ) {
        this.targetLateralOffset = barcelona ? 2 : 4.5;
        this.raceState = 'IN_LAP_EMERGENCY';
      }
      this.slipstreamActive = traffic.state === 'draft';
    }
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
      const health =
        Math.pow(Math.max(0.1, car.damage.engineHealth / 100), 0.35) * (this.isInEmergencyPitLap ? 0.65 : 1);
      const brake = skill.brake * style.braking * grip;
      let limit = Infinity,
        scan = -pose.along;
      // Backwards braking envelope over the next 250 metres. Include the
      // current segment at fractional distance to avoid pedal chatter.
      for (let j = 0; j < Math.min(n, 68) && scan < 250; j++) {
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
        const scale = THREE.MathUtils.lerp(skill.pace * grip, 0.925 + skill.attack * 0.081, straight);
        const speed = (kmh / 3.6) * scale * health * style.pace;
        const remaining = Math.max(0, scan - mySpeed * 0.1);
        limit = Math.min(limit, Math.sqrt(speed * speed + 2 * brake * remaining));
        scan += p.segmentLength!;
      }
      this.cachedTargetSpeedMs = limit;
      const zones = this.activeCircuit?.drsZones;
      this.isDrsZoneActive = !!zones?.length && Math.abs(pose.d) < width && isInsideDrsZone(pose.s, zones);
    }
    const inputs = this.currentInputs;
    this.controlTimer -= dt;
    if (this.controlTimer <= 0) {
      this.controlTimer += 1 / 60;
      const dx = destX - myX - Math.sin(car.yaw) * 1.35,
        dz = destZ - myZ - Math.cos(car.yaw) * 1.35;
      const curvature =
        (2 * (dx * Math.cos(car.yaw) - dz * Math.sin(car.yaw))) / Math.max(4, dx * dx + dz * dz);
      const lock = THREE.MathUtils.lerp(0.52, 0.22, Math.min(1, mySpeedKmh / 280) ** 0.85);
      // Pure pursuit loses steering authority with the target behind the
      // axle. Recover the heading first after a spin, then blend back in.
      const errorYaw = getNearestAngle(car.yaw, Math.atan2(dx, dz)) - car.yaw;
      const outside = Math.abs(pose.d) > width - 0.6;
      const recovery = outside || Math.abs(errorYaw) > 1.05;
      const steering = THREE.MathUtils.clamp(
        recovery ? errorYaw * 1.35 : (Math.max(mySpeed, 16) * curvature) / (3.1 * lock),
        -1,
        1
      );
      inputs.steering += THREE.MathUtils.clamp(steering - inputs.steering, -0.135, 0.135);
      const compromised = this.currentManeuver === 'alongside' || this.currentManeuver === 'pass';
      const pace =
        this.cachedTargetSpeedMs * (this.slipstreamActive ? 1.012 : tight && compromised ? 0.94 : 1);
      const target = Math.min(
        this.traffic.limit,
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
        0.82 + skill.attack * 0.2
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
      if (car.runoff?.gravel && mySpeed < 7) inputs.throttle = Math.min(0.46, inputs.throttle);
      inputs.drs =
        this.isDrsZoneActive && mySpeedKmh > 120 && !car.isDamageLimiterActive && inputs.brake < 0.05;
    }
    if (this.isFinished) inputs.drs = false;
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
        this.recoveryTimer = 0.95;
      }
    } else this.stuckTimer = 0;
    car.update(dt, inputs);
    const pos = car.position;
    if (barcelona) pos.y = projectTrack(pos.x, pos.z).y + 0.35;
    this.position.set(pos.x, pos.y, pos.z);
    this.updateLapTiming(dt, pos.x, pos.z);
    this.distanceAlongTrack = (pose.s + car.speed * dt + this.totalTrackLength) % this.totalTrackLength;
    this.trackProgressNormalized = this.distanceAlongTrack / this.totalTrackLength;
  }

  private updateLapTiming(dt: number, myX: number, myZ: number): void {
    if (this.activeCircuit?.checkSectorProgress) {
      const res = this.activeCircuit.checkSectorProgress(myX, myZ, this.currentSector);
      if (res.lapCompleted) {
        this.lastLapTime = this.currentLapTime;
        if (!this.bestLapTime || this.currentLapTime < this.bestLapTime) {
          this.bestLapTime = this.currentLapTime;
        }
        this.currentLap++;
        this.currentLapTime = 0;
        this.currentSector = 0;
      } else {
        this.currentSector = res.newSector;
      }
    } else {
      if (this.currentSector === 0 && myX > 40 && myZ < -50) this.currentSector = 1;
      else if (this.currentSector === 1 && myX > 50 && myZ > 40) this.currentSector = 2;
      else if (this.currentSector === 2 && myX < -40 && myZ > 50) this.currentSector = 3;
      else if (this.currentSector === 3 && myX < -50 && myZ < -40) this.currentSector = 4;
      else if (this.currentSector === 4 && myZ < -115 && myX >= -20 && myX <= 20) {
        this.lastLapTime = this.currentLapTime;
        if (!this.bestLapTime || this.currentLapTime < this.bestLapTime) {
          this.bestLapTime = this.currentLapTime;
        }
        this.currentLap++;
        this.currentLapTime = 0;
        this.currentSector = 0;
      }
    }

    this.currentLapTime += dt;
  }

  /** Run down the inside of T14, stop at the team's stall, then merge after the pit wall. */
  private updateBarcelonaPit(dt: number): void {
    const car = this.physics;
    car.runoff?.sample(car, dt, 0);
    const pos = car.position;
    const laneZ = -115.5;
    const boxZ = -110.5;
    const stallX = this.team.pitStallX;
    const limit = 60 / 3.6;
    Object.assign(car.prevPosition, pos);
    car.prevYaw = car.yaw;
    car.prevRoll = car.roll;
    car.prevPitch = car.pitch;
    car.pitch = 0;
    car.isDrsOpen = this.currentInputs.drs = this.isDrsZoneActive = false;
    car.angularVelocity = car.lateralSpeed = car.roll = 0;
    const prevSpeed = car.speed;

    if (this.isEnteringPitTransition) {
      const remaining = this.totalTrackLength - 217 - this.distanceAlongTrack;
      // Brake progressively to reach the limiter before the pit wall.
      const target = Math.sqrt(limit ** 2 + 2 * 11 * Math.max(0, remaining - 20));
      car.speed = THREE.MathUtils.clamp(target, car.speed - 18 * dt, car.speed + 3 * dt);
      this.distanceAlongTrack += car.speed * dt;
      const p = sampleTrack(this.distanceAlongTrack);
      const blend = THREE.MathUtils.smoothstep(p.s, this.pitEntryDistance, 4320);
      const offset =
        THREE.MathUtils.lerp(this.pitEntryOffset, 9.6, blend) +
        4.9 * THREE.MathUtils.smoothstep(p.s, 4320, 4440);
      pos.x = p.x - p.dz * offset;
      pos.z = p.z + p.dx * offset;
      if (pos.x >= -217) {
        this.isEnteringPitTransition = false;
        this.isInPitLane = true;
      }
    } else if (this.isStationaryInBox) {
      this.servicePitBox(dt);
    } else if (!this.hasServicedInBox) {
      const remaining = Math.max(0, stallX - pos.x);
      car.speed = Math.min(limit, Math.sqrt(2 * 8 * remaining));
      pos.x = Math.min(stallX, pos.x + car.speed * dt);
      pos.z = THREE.MathUtils.lerp(laneZ, boxZ, THREE.MathUtils.smoothstep(pos.x, stallX - 18, stallX));
      if (pos.x >= stallX) {
        this.isStationaryInBox = true;
        car.speed = 0;
      }
    } else {
      const exiting = pos.x >= 355;
      car.speed = Math.min(exiting ? 60 : limit, car.speed + (exiting ? 10 : 7) * dt);
      pos.x += car.speed * dt;
      const fastLane = THREE.MathUtils.lerp(
        boxZ,
        laneZ,
        THREE.MathUtils.smoothstep(pos.x, stallX, stallX + 18)
      );
      const merge = THREE.MathUtils.smoothstep(pos.x, 355, 560);
      pos.z = THREE.MathUtils.lerp(fastLane, -127, merge);
      if (merge >= 1) {
        this.isInPitLane = this.hasServicedInBox = false;
        this.lateralOffset = this.targetLateralOffset = 3;
        this.lastClosestIdx = Math.round((pos.x * this.waypoints.length) / this.totalTrackLength);
        this.strategyTimer = this.controlTimer = this.perceptionTimer = 0;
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
    for (let i = 0; i < 4; i++) car.wheelRotations[i] += travelled / 0.326;
    this.currentInputs.brake = car.speed < prevSpeed || this.isStationaryInBox ? 0.65 : 0;
    this.currentInputs.throttle = car.speed > prevSpeed ? 0.7 : 0;
    car.gear = Math.max(1, Math.min(6, Math.floor(car.speed / 16)));
    car.rpm = 1700 + (130 * car.speed) / car.gear;
    const track = projectTrack(pos.x, pos.z);
    pos.y = track.y + 0.35;
    this.position.set(pos.x, pos.y, pos.z);
    if (!this.isEnteringPitTransition) this.distanceAlongTrack = track.s;
    this.trackProgressNormalized = this.distanceAlongTrack / this.totalTrackLength;
    this.updateLapTiming(dt, pos.x, pos.z);
  }

  /**
   * Smooth pit entry transition approach
   * Prevents teleports and sudden snaps by progressively braking down to 60 km/h
   * and smoothly guiding the vehicle from track edge into Fast Lane at Z = -119.0.
   */
  private driveSquarePit(dt: number, particles: ParticleSystem) {
    const car = this.physics;
    Object.assign(car.prevPosition, car.position);
    car.prevYaw = car.yaw;
    car.prevPitch = car.pitch;
    car.prevRoll = car.roll;
    if (this.isEnteringPitTransition) this.updatePitEntryTransition(dt);
    else this.updatePitLane(dt, particles);
    car.isDrsOpen = false;
    car.angularVelocity = car.lateralSpeed = 0;
    car.rpm = 1700 + car.speed * 130;
    car.gear = 1;
    const travelled = Math.hypot(car.position.x - car.prevPosition.x, car.position.z - car.prevPosition.z);
    for (let i = 0; i < 4; i++) car.wheelRotations[i] += travelled / 0.326;
    this.pose.locate(this.waypoints, car.position.x, car.position.z, car.yaw, car.speed);
    this.distanceAlongTrack = this.pose.s;
    this.updateLapTiming(dt, car.position.x, car.position.z);
  }

  private updatePitEntryTransition(dt: number): boolean {
    const pz = this.activeCircuit?.pitZone || { minX: -65.0, maxX: 45.0, minZ: -120.0, maxZ: -106.0 };
    const pitSpeedMs = 60.0 / 3.6;
    const fastLaneZ = -119.0;

    // Smooth braking deceleration towards pit limiter speed
    this.physics.speed = THREE.MathUtils.damp(this.physics.speed, pitSpeedMs, 4.0, dt);
    // Smooth lateral alignment towards fast lane
    this.physics.position.z = THREE.MathUtils.damp(this.physics.position.z, fastLaneZ, 4.8, dt);
    // Smooth yaw alignment
    const targetYaw = getNearestAngle(this.physics.yaw, Math.PI / 2);
    this.physics.yaw += (targetYaw - this.physics.yaw) * Math.min(1.0, 6.0 * dt);

    this.physics.position.x += this.physics.speed * dt;
    this.position.set(this.physics.position.x, this.physics.position.y, this.physics.position.z);

    this.currentInputs.brake = 0.35;
    this.currentInputs.throttle = 0.15;
    this.currentInputs.steering = 0;

    // Handover to main pit lane sequence once entering the gantry area
    if (this.physics.position.x >= pz.minX + 8.0) {
      this.isEnteringPitTransition = false;
      this.isInPitLane = true;
      this.isStationaryInBox = false;
      this.hasServicedInBox = false;
      this.pitTimer = 0;
      this.plannedPitLaps = this.plannedPitLaps.filter((l) => l !== this.currentLap);
      this.isInEmergencyPitLap = false;
    }

    return true;
  }

  /**
   * Dedicated Pit Lane Trajectory & Complete Emergency Mechanical Pit Stop Service
   * Moves along Fast Lane at Z = -119.0, peels off into team's dedicated pit box at Z = -110.5,
   * repairs 100% of damage, replaces tires, and launches back into the race.
   */
  private updatePitLane(dt: number, particles: ParticleSystem): void {
    const stallX = this.team.pitStallX;
    const fastLaneZ = -119.0;
    const pitBoxZ = -110.5;
    const pitSpeedMs = 60.0 / 3.6; // 60 km/h pit limiter
    const peelOffStartX = stallX - 12.0;

    if (!this.isStationaryInBox) {
      if (!this.hasServicedInBox) {
        // Phase 1: Fast Lane Cruise and Smooth S-Curve Peel-off
        this.physics.speed = Math.min(
          pitSpeedMs,
          Math.sqrt(16 * Math.max(0, stallX - this.physics.position.x))
        );
        this.physics.position.x += this.physics.speed * dt;

        if (this.physics.position.x < peelOffStartX) {
          this.physics.position.z = THREE.MathUtils.damp(this.physics.position.z, fastLaneZ, 5.0, dt);
          const targetYaw = getNearestAngle(this.physics.yaw, Math.PI / 2);
          this.physics.yaw += (targetYaw - this.physics.yaw) * Math.min(1.0, 6.0 * dt);
        } else {
          const progress = Math.max(0, Math.min(1.0, (this.physics.position.x - peelOffStartX) / 12.0));
          const smoothS = progress * progress * (3 - 2 * progress);
          this.physics.position.z = THREE.MathUtils.lerp(fastLaneZ, pitBoxZ, smoothS);

          const steerOffset = Math.sin(progress * Math.PI) * 0.2;
          const targetYaw = getNearestAngle(this.physics.yaw, Math.PI / 2 - steerOffset);
          this.physics.yaw += (targetYaw - this.physics.yaw) * Math.min(1.0, 7.0 * dt);
        }

        // Arrived at team's specific pit box
        if (
          Math.abs(this.physics.position.x - stallX) < 0.02 ||
          (this.physics.position.x >= stallX && this.physics.position.x < stallX + 2.5)
        ) {
          this.physics.position.x = stallX;
          this.physics.position.z = pitBoxZ;
          this.physics.yaw = Math.PI / 2;
          this.physics.speed = 0;
          this.isStationaryInBox = true;
          this.pitTimer = 0;
        }
      } else {
        // Phase 2: Post-service launch and S-curve merge back into Fast Lane
        this.physics.speed = Math.min(pitSpeedMs, this.physics.speed + 8 * dt);
        this.physics.position.x += this.physics.speed * dt;

        const mergeEndX = stallX + 12.0;
        if (this.physics.position.x < mergeEndX) {
          const exitProg = Math.max(0, Math.min(1.0, (this.physics.position.x - stallX) / 12.0));
          const smoothExit = exitProg * exitProg * (3 - 2 * exitProg);
          this.physics.position.z = THREE.MathUtils.lerp(pitBoxZ, fastLaneZ, smoothExit);

          const steerExitYaw = getNearestAngle(
            this.physics.yaw,
            Math.PI / 2 + Math.sin(exitProg * Math.PI) * 0.16
          );
          this.physics.yaw += (steerExitYaw - this.physics.yaw) * Math.min(1.0, 7.0 * dt);
        } else {
          this.physics.position.z = THREE.MathUtils.damp(this.physics.position.z, fastLaneZ, 5.0, dt);
          const targetYaw = getNearestAngle(this.physics.yaw, Math.PI / 2);
          this.physics.yaw += (targetYaw - this.physics.yaw) * Math.min(1.0, 6.0 * dt);
        }

        // Pit exit transition back onto the main straight
        if (this.physics.position.x > 38.0) {
          this.physics.position.z += (-128.0 - this.physics.position.z) * Math.min(1.0, 3.5 * dt);
        }

        if (this.physics.position.x >= 48.0) {
          // Rejoin main track smoothly at racing speed
          this.isInPitLane = false;
          this.hasServicedInBox = false;
          this.targetLateralOffset = this.lateralOffset = 2;
          this.lastClosestIdx = 0;
          particles?.emitTireSmoke(this.position, 4, 0.75);
        }
      }
    } else {
      // Stationary in box getting serviced by pit crew
      this.physics.speed = 0;
      this.physics.position.x = stallX;
      this.physics.position.z = pitBoxZ;
      this.physics.yaw = Math.PI / 2;
      this.servicePitBox(dt);
    }

    this.position.set(this.physics.position.x, this.physics.position.y, this.physics.position.z);
    this.currentInputs.brake =
      this.isStationaryInBox || (!this.hasServicedInBox && this.physics.speed < pitSpeedMs) ? 0.45 : 0;
    this.currentInputs.throttle = this.currentInputs.brake ? 0 : 0.2;
    this.currentInputs.steering = 0;
  }

  private servicePitBox(dt: number): void {
    this.pitTimer += dt;
    this.pitProgress = Math.min(1.0, this.pitTimer / this.pitDuration);

    // Midway through stop: Full vehicle repair (bodywork, wings, engine, suspension, tires)
    if (this.pitTimer >= this.pitDuration * 0.5 && !this.hasServicedInBox) {
      // A wear-triggered stop replaces an imminent scheduled stop. Leave
      // enough tyre life for the long Barcelona lap, including the pit entry.
      this.plannedPitLaps = this.plannedPitLaps.filter((lap) => lap > this.currentLap + 2);
      const remaining = this.totalLaps - this.currentLap;
      if (this.activeCircuit?.id === 'barcelona_catalunya' && remaining >= 5) {
        this.currentCompound = 'hard';
      } else if (this.currentCompound !== this.nextPitCompound) {
        this.currentCompound = this.nextPitCompound;
      } else {
        this.currentCompound = remaining <= 2 && this.currentCompound !== 'soft' ? 'soft' : 'medium';
      }
      this.compoundsUsed.add(this.currentCompound);
      this.carModel.setTireCompoundVisuals(this.currentCompound);
      this.physics.setTireCompound(this.currentCompound);
      this.physics.repairFull();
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
  public syncVisuals(dt: number, alpha: number = 1.0, cameraPos?: THREE.Vector3): void {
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

    const surface = this.activeCircuit?.id === 'barcelona_catalunya' ? roadAttitude(x, z, yaw) : null;
    const vehicleWorldY = surface ? surface.y + 0.35 + (this.physics.runoff?.heave ?? 0) : y;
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
    if (this.carModel.contactShadowMesh) {
      this.carModel.contactShadowMesh.rotation.x = -pitch;
      this.carModel.contactShadowMesh.rotation.z = -roll;
      this.carModel.contactShadowMesh.position.y = 0.008 - (vehicleWorldY - (surface?.y ?? 0));
    }

    const camDist = cameraPos ? Math.hypot(x - cameraPos.x, z - cameraPos.z) : 0;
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
