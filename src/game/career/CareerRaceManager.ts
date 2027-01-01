/**
 * CareerRaceManager.ts - Multi-car Grand Prix Race Coordinator (Player vs Rival)
 * Manages grid positions, authentic 5-red-lights start countdown, live race telemetry leaderboard,
 * FIA mandatory 2-compound rules enforcement, and podium finish.
 */

import { MAJOR_IMPACT_KMH, SafetyCar } from '../race/SafetyCar';
import { CarModel } from '../models/CarModel';
import { findTeam } from './Teams';
import { GridTemplate, GridCar } from '../models/GridCar';
import * as THREE from 'three';
import { TrackPose, Airflow, raceDistance } from '../ai/Racecraft';
import { coordinateStops } from '../ai/StintStrategy';
import { AICarController } from '../ai/AICarController';
import type { DetachablePartId } from '../damage/DebrisMath';
import {
  DEFAULT_LIVERY_SETTINGS,
  raceField,
  RACE_TEAMS,
  CareerRaceConfig,
  DriverLeaderboardEntry,
  CustomLiverySettings,
} from './CareerTypes';
import { formatF1TimeGap } from './CircuitWaypoints';
import { ICircuitDefinition } from '../circuits/ICircuit';
import { getCircuit } from '../circuits/CircuitRegistry';
import {
  TimingTrace,
  RaceResult,
  compareRaceResults,
  DetectionLoops,
  crossingTime,
} from '../race/RaceControl';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import { ParticleSystem } from '../particles/ParticleSystem';
import { EngineSound } from '../audio/EngineSound';
import { TireCompoundType } from '../physics/TireCompound';

export class CareerRaceManager {
  public safety = new SafetyCar();
  get playerMoving() {
    return Math.hypot(this.playerPose.speed, this.playerPose.lateral) > 2;
  }
  get playerHeading() {
    return this.playerPose.tangent;
  }
  public onPlayerImpact?: (x: number, z: number, speed: number, rival?: VehiclePhysics, nx?: number, nz?: number) => void;
  public onPlayerRepaired?: (lap: number) => void;

  // Associate the incident with its actual participants, never the nearest
  // car. Minor contacts still use normal damage, including in a pile-up.
  reportImpact(player: VehiclePhysics, x: number, z: number, speed: number, first: VehiclePhysics, second?: VehiclePhysics, nx = 0, nz = 0) {
    if (!this.isRaceStarted || this.isRaceFinished || this.isControlsLocked) return;
    const severe = speed >= MAJOR_IMPACT_KMH;
    if (!severe && !first.damage.isTotaled && !second?.damage.isTotaled) return;
    const involved = (ph: VehiclePhysics) => (first === ph || second === ph) && (severe || ph.damage.isTotaled);
    const playerCrash = !this.playerDone && !player.isManagedPitSequence && !player.isInPitStop && involved(player);
    // Capture the impulse before disqualification zeroes the rival's velocity.
    if (playerCrash && !this.safety.recoveringPlayer) {
      const firstIsPlayer = first === player;
      this.onPlayerImpact?.(x, z, speed, firstIsPlayer ? second : first,
        firstIsPlayer ? nx : -nx, firstIsPlayer ? nz : -nz);
    }
    let affected = playerCrash;
    for (const ai of this.aiCars) {
      if (ai.retired || ai.isFinished || !involved(ai.physics)) continue;
      ai.disqualify();
      affected = true;
    }
    if (!affected) return;
    this.leaderboardTimer = 1;
    this.safety.report(x, z, Math.max(MAJOR_IMPACT_KMH, speed), playerCrash);
  }

  public cleanSite?: (x: number, z: number) => void;
  public penalise?: (reason: string) => void;
  public scene: THREE.Scene;
  public config: CareerRaceConfig;
  private template?: GridTemplate;
  private fieldTeam?: string;
  public rivalLevel = 1;
  public aiCars: AICarController[] = [];
  public onAiPartDetached?: (
    partId: DetachablePartId,
    clone: THREE.Group,
    worldPos: THREE.Vector3,
    worldQuat: THREE.Quaternion,
    aiPhysics: VehiclePhysics
  ) => void;
  public activeCircuit: ICircuitDefinition = getCircuit('square_apex');
  public playerLivery?: CustomLiverySettings;

  // Race Progress
  public isRaceStarted: boolean = false;
  public isRaceFinished: boolean = false;
  public isControlsLocked: boolean = true;
  public totalRaceTime: number = 0;
  public playerTotalDistance: number = 0;
  public playerCompoundsUsed: Set<TireCompoundType> = new Set();
  public playerPitStopsCount: number = 0;

  // Stored Leaderboard (Pre-allocated pool for the full field)
  public leaderboard: DriverLeaderboardEntry[] = [];
  public raceWinner: DriverLeaderboardEntry | null = null;
  public playerFinishPosition: number | null = null;
  private leaderboardTimer: number = 0;
  private _cachedCompoundsArray: TireCompoundType[] = [];

  // Final Results
  public isShowingPodium: boolean = false;
  private _scratchPlayerPos: THREE.Vector3 = new THREE.Vector3();
  private playerPose = new TrackPose();
  private airflow = new Airflow();
  private traces = new Map<string, TimingTrace>();
  private results: RaceResult[] = [];
  private raceId = '';
  private classified = new Map<string, DriverLeaderboardEntry>();
  private flagTime = Infinity;
  private detection!: DetectionLoops;
  get playerDone() {
    return this.results[0]?.done ?? false;
  }
  private _competitorsPool: Array<{
    id: string;
    isPlayer: boolean;
    score: number;
    result: RaceResult;
    ai?: AICarController;
  }> = Array.from({ length: RACE_TEAMS.length }, () => ({
    id: '',
    isPlayer: false,
    score: 0,
    result: new RaceResult(),
    ai: undefined,
  }));
  private _leaderboardPool: DriverLeaderboardEntry[] = [];

  constructor(
    scene: THREE.Scene,
    config?: Partial<CareerRaceConfig>,
    private carAssembly?: () => THREE.Group
  ) {
    this.scene = scene;
    this.config = {
      gridSize: config?.gridSize ?? 6,
      totalLaps: config?.totalLaps || 20,
      difficulty: config?.difficulty || 'medium',
      startingCompound: config?.startingCompound || 'soft',
      requiresTwoCompounds: (config?.totalLaps || 20) >= 20,
    };

    this.playerCompoundsUsed.add(this.config.startingCompound);
  }

  /**
   * Ensures AI rival car exists in scene only when required for Career Grand Prix mode
   */
  public ensureAiGrid(): void {
    if (
      this.fieldTeam === this.playerLivery?.teamId &&
      this.aiCars.length === (this.config.gridSize ?? 6) - 1
    )
      return;
    this.initAiGrid();
  }

  /**
   * Cleans up AI rival car 3D model and controller from the scene when entering Practice or Multiplayer
   */
  public clearAiGrid(): void {
    for (const car of this.aiCars) {
      this.scene.remove(car.carModel.group);
      car.carModel.dispose();
    }
    this.aiCars = [];
    this.template?.dispose();
    this.template = undefined;
    this.leaderboard = [];
    this.isRaceStarted = false;
    this.safety = new SafetyCar();
  }

  private initAiGrid(): void {
    this.clearAiGrid();
    if (!this.carAssembly) throw new Error('Falta el modelo 3D de la parrilla');
    this.fieldTeam = this.playerLivery?.teamId;
    const field = raceField(this.playerLivery, this.config.gridSize ?? 6);
    this.template = new GridTemplate(new CarModel(undefined, true, this.carAssembly()));
    for (let i = 1; i < (this.config.gridSize ?? 6); i++) {
      const ai = new AICarController(
        field[i],
        this.config.difficulty,
        'medium',
        this.config.totalLaps,
        new GridCar(this.template, field[i])
      );
      ai.physics.rollingRadius = 0.357;
      ai.setCircuit(this.activeCircuit);
      ai.setGridPosition(i + 1);
      ai.carModel.onPartDetached = (partId, clone, worldPos, worldQuat) => {
        if (this.onAiPartDetached) {
          this.onAiPartDetached(partId, clone, worldPos, worldQuat, ai.physics);
        }
      };
      this.scene.add(ai.carModel.group);
      this.aiCars.push(ai);
    }
  }

  /**
   * Sets the active circuit for Career Grand Prix mode
   */
  public setCircuit(circuit: ICircuitDefinition): void {
    this.activeCircuit = circuit;
    this.aiCars.forEach((ai, index) => {
      ai.setCircuit(circuit);
      ai.setGridPosition(index + 2);
    });
  }

  /**
   * Resets and starts the Grand Prix on official F1 Grid
   */
  public startRace(playerPhysics: VehiclePhysics): void {
    this.isRaceFinished = false;
    this.isControlsLocked = true;
    this.totalRaceTime = 0;
    this.playerTotalDistance = 0;
    this._cachedCompoundsArray = [];
    this.playerCompoundsUsed.clear();
    this.playerCompoundsUsed.add(playerPhysics.tireCompound);
    this.playerPitStopsCount = 0;
    this.playerFinishPosition = null;
    this.leaderboard = [];
    this._leaderboardPool = [];
    this.leaderboardTimer = 0;
    this.playerPose = new TrackPose();
    this.raceWinner = null;
    this.isShowingPodium = false;

    // Set player to Pole Position based on active circuit grid slots
    if (this.activeCircuit?.gridSlots) {
      const pPose = this.activeCircuit.gridSlots.player;
      playerPhysics.reset(pPose.x, pPose.z, pPose.yaw);
    } else {
      playerPhysics.reset(-18.0, -128.0, Math.PI / 2);
    }
    playerPhysics.speed = 0;
    playerPhysics.gear = 1;

    // Ensure AI rival car exists if previously disposed (e.g. after Free Practice)
    this.ensureAiGrid();

    this.safety = new SafetyCar();
    this.traces.clear();
    this.traces.set('player', new TimingTrace());
    for (const ai of this.aiCars) this.traces.set(ai.team.id, new TimingTrace());
    this.classified.clear();
    this.raceId = globalThis.crypto?.randomUUID?.() ?? THREE.MathUtils.generateUUID();
    this.results = Array.from({ length: this.aiCars.length + 1 }, () => new RaceResult());
    this.detection = new DetectionLoops(
      this.activeCircuit.drsZones,
      this.activeCircuit.totalLength,
      this.results.length
    );
    this.flagTime = Infinity;
    playerPhysics.isDrsAvailable = false;
    this.isRaceStarted = true;
    this.aiCars.forEach((ai, index) => {
      ai.applyDifficultySettings(this.config.difficulty);
      ai.totalLaps = this.config.totalLaps;
      ai.chooseStint(index + 2);

      ai.setCircuit(this.activeCircuit);
      if (ai.physics.runoff && playerPhysics.runoff) ai.physics.runoff.bed = playerPhysics.runoff.bed;
      ai.setGridPosition(index + 2);
      ai.planPitStrategy(this.config.totalLaps);
    });
  }

  /**
   * Triggered when starting lights go out
   */
  public onLightsOut(): void {
    this.isControlsLocked = false;
    this.aiCars.forEach((ai) => {
      ai.onLightsOut();
    });
  }

  /**
   * Registers a pit stop compound change for the player
   */
  public registerPlayerPitStop(newCompound: TireCompoundType): void {
    if (this.playerDone) return;
    this.playerCompoundsUsed.add(newCompound);
    this.playerPitStopsCount++;
  }

  /**
   * Main Frame Update: Simulation of the grid and live race standings calculation
   */
  public update(
    dt: number,
    playerPhysics: VehiclePhysics,
    playerLapCount: number,
    playerCurrentSector: number,
    playerCurrentLapTime: number,
    playerBestLapTime: number | null,
    playerIsInPit: boolean,
    particles: ParticleSystem,
    audio?: EngineSound,
    isControlsLocked: boolean = false,
    playerPenalty = 0,
    playerLastLap: number | null = null
  ): void {
    if (!this.isRaceStarted) return;

    this.isControlsLocked = isControlsLocked;
    if (!isControlsLocked && !this.isRaceFinished) {
      this.totalRaceTime += dt;
    }

    // Dynamic player distance along track based on active circuit
    const playerSpeedKmh = playerPhysics.speed * 3.6;
    this._scratchPlayerPos.set(playerPhysics.position.x, playerPhysics.position.y, playerPhysics.position.z);
    const pPos = this._scratchPlayerPos;

    const trackLen = this.activeCircuit.totalLength;
    const pose = this.playerPose.locate(
      this.activeCircuit.waypoints,
      pPos.x,
      pPos.z,
      playerPhysics.yaw,
      playerPhysics.speed,
      playerPhysics.lateralSpeed
    );
    const square = this.activeCircuit.id === 'square_apex';
    const live = !isControlsLocked && !this.isRaceFinished;
    if (live) {
      const infringement = this.safety.step(
        dt,
        this.activeCircuit,
        pose,
        raceDistance(playerLapCount, playerCurrentSector, pose.s, trackLen, square),
        this.playerDone || playerIsInPit || (!!playerPhysics.damage.isTotaled && !this.safety.recoveringPlayer),
        this.aiCars,
        this.cleanSite,
        (speed) => {
          playerPhysics.speed = Math.min(playerPhysics.speed, speed);
        },
        playerLapCount,
        playerLapCount > this.config.totalLaps ||
          (Number.isFinite(this.flagTime) && playerLapCount > this.results[0].lap)
      );
      if (this.safety.resolveRepair(!!playerPhysics.damage.isTotaled)) {
        // Reset only the chassis, never the race, compound history or penalties.
        // Match a lapped tail without awarding the player a lap on relocation.
        playerLapCount = this.safety.formation.sendPlayerToBack(playerLapCount);
        const { x, z } = playerPhysics.position;
        playerPhysics.reset(x, z, playerPhysics.yaw);
        playerPhysics.isDrsAvailable = false;
        this.onPlayerRepaired?.(playerLapCount);
        this.traces.set('player', new TimingTrace());
        this.leaderboardTimer = 1;
      }
      if (infringement) {
        this.penalise?.(infringement);
        playerPenalty += 5;
        this.leaderboardTimer = 1;
      }
    }
    const playerRacing =
      live && !this.safety.active && !this.playerDone && !playerIsInPit && !playerPhysics.damage.isTotaled;
    const now = this.totalRaceTime;
    this.airflow.reset();
    let slot = 0;
    // Update all drivers
    for (const ai of this.aiCars) {
      if (
        live &&
        this.safety.active &&
        this.safety.formation.drive(this.activeCircuit, ai, ai.physics, this.safety.elapsed, dt)
      ) {
        ai.followEscort(dt);
      } else
        ai.update(
          dt,
          pPos,
          playerSpeedKmh,
          this.aiCars,
          particles,
          this.isRaceStarted,
          this.isControlsLocked,
          playerPhysics.yaw,
          playerPhysics.lateralSpeed,
          playerIsInPit,
          pose,
          playerLapCount,
          playerCurrentSector,
          this.playerDone,
          playerPhysics.isDrsOpen
        );

      const active =
        live &&
        !this.safety.active &&
        !ai.isFinished &&
        !ai.retired &&
        !ai.isEnteringPitTransition &&
        !ai.isInPitLane &&
        !ai.damage.isTotaled;
      ai.drsGranted = this.detection.sample(++slot, ai.distanceAlongTrack, now, ai.currentLap, active);
      if (!ai.drsGranted) ai.physics.isDrsAvailable = ai.physics.isDrsOpen = ai.currentInputs.drs = false;
      if (active && playerRacing) this.airflow.add(pose, ai.pose, trackLen, ai.physics.isDrsOpen);
    }
    const eligible = this.detection.sample(0, pose.s, now, playerLapCount, playerRacing);
    this.detection.endFrame(now);
    playerPhysics.wake = playerRacing
      ? THREE.MathUtils.damp(playerPhysics.wake, this.airflow.drag, 6, dt)
      : 0;
    playerPhysics.dirtyAir = playerRacing
      ? THREE.MathUtils.damp(playerPhysics.dirtyAir, this.airflow.turbulence, 4, dt)
      : 0;
    if (!eligible) playerPhysics.isDrsOpen = playerPhysics.isDrsAvailable = false;
    if (this.isRaceFinished) return;
    const paceSpeed = this.activeCircuit.racePaceSpeed;
    if (live) {
      // Find the first crossing before classifying anybody else in this tick.
      // A backmarker who passed the line just before the leader owes another lap.
      for (let i = 0; i < this.results.length; i++) {
        const r = this.results[i];
        if (r.done) continue;
        const ai = i ? this.aiCars[i - 1] : undefined;
        const lap = ai?.currentLap ?? playerLapCount;
        const ph = ai?.physics ?? playerPhysics;
        r.crossing =
          lap > r.lap ? crossingTime(now, dt, square ? -10 : 0, ph.prevPosition.x, ph.position.x) : Infinity;
        if (lap > this.config.totalLaps && !ai?.retired && !ph.damage.isTotaled)
          this.flagTime = Math.min(this.flagTime, r.crossing);
      }
      // Give lapped cars a full out-lap and time for a stop after the flag.
      const timeout = now - this.flagTime > 30 + (1.65 * trackLen) / paceSpeed;

      const player = this.results[0];
      if (!player.done) {
        player.record(
          playerLapCount,
          player.crossing,
          Number.isFinite(player.crossing) && player.crossing >= this.flagTime,
          timeout || (!!playerPhysics.damage.isTotaled && !this.safety.recoveringPlayer),
          playerPenalty + (this.config.requiresTwoCompounds && this.playerCompoundsUsed.size < 2 ? 30 : 0),
          raceDistance(playerLapCount, playerCurrentSector, pose.s, trackLen, square)
        );
        if (player.done) {
          this.leaderboardTimer = 1;
          audio?.triggerPitChime();
        }
      }
      for (let i = 0; i < this.aiCars.length; i++) {
        const ai = this.aiCars[i],
          result = this.results[i + 1];
        if (result.done) continue;
        result.record(
          ai.currentLap,
          result.crossing,
          Number.isFinite(result.crossing) && result.crossing >= this.flagTime && !ai.damage.isTotaled,
          ai.retired || timeout,
          this.config.requiresTwoCompounds && ai.compoundsUsed.size < 2 ? 30 : 0,
          raceDistance(ai.currentLap, ai.currentSector, ai.distanceAlongTrack, trackLen, square)
        );
        if (result.done) {
          this.leaderboardTimer = 1;
          ai.isFinished = !result.retired;
          ai.retired = result.retired;
          ai.finishTime = result.time;
          if (ai.retired) ai.carModel.group.visible = false;
        }
      }
      this.isRaceFinished = this.results.every((r) => r.done);
      if (this.isRaceFinished) {
        for (const ai of this.aiCars) ai.neutralLimit = Infinity;
        this.safety = new SafetyCar();
      }
    }
    this.leaderboardTimer += dt;
    if (this.leaderboardTimer < 0.1 && this.leaderboard.length) return;
    this.leaderboardTimer = 0;
    const playerDistOnLap = pose.s;

    const playerProgressScore = raceDistance(
      playerLapCount,
      playerCurrentSector,
      playerDistOnLap,
      trackLen,
      square
    );

    this.playerTotalDistance = playerProgressScore;
    let compCount = 0;

    // Slot 0: Player
    const playerComp = this._competitorsPool[compCount++];
    playerComp.id = 'player';
    playerComp.isPlayer = true;
    playerComp.result = this.results[0];
    playerComp.score = playerComp.result.done ? playerComp.result.laps * trackLen : playerProgressScore;
    playerComp.ai = undefined;

    // AI Cars
    for (let i = 0; i < this.aiCars.length; i++) {
      const ai = this.aiCars[i];
      const aiComp = this._competitorsPool[compCount++];
      aiComp.id = ai.team.id;
      aiComp.isPlayer = false;
      aiComp.result = this.results[i + 1];
      aiComp.score = aiComp.result.done
        ? aiComp.result.laps * trackLen
        : raceDistance(ai.currentLap, ai.currentSector, ai.distanceAlongTrack, trackLen, square);
      aiComp.ai = ai;
    }

    const competitors = this._competitorsPool.slice(0, compCount);
    // Don't infer passes or strategic gaps from the hidden re-grid.
    if (this.safety.handover > 0) {
      for (const c of competitors)
        if (!c.result.done) c.score = this.safety.formation.score(c.ai ?? null, c.score);
      this.playerTotalDistance = playerComp.score;
    }

    competitors.sort(compareRaceResults);
    // At 10 Hz, compare real progress with the car directly ahead. An
    // undercut only makes sense near the pit window and on worn tyres.
    for (let i = 1; !this.safety.active && i < competitors.length; i++) {
      const current = competitors[i],
        ai = current.ai;
      if (
        !ai ||
        current.result.done ||
        ai.isEnteringPitTransition ||
        ai.isInPitLane ||
        this.config.totalLaps < 20
      )
        continue;
      const window = ai.plannedPitLaps[0] - ai.currentLap;
      if (!(window >= 1 && window <= 2)) continue;
      const ahead = competitors[i - 1];
      if (ahead.result.done || ahead.score - current.score > paceSpeed * 2.5) continue;
      const cover = ahead.isPlayer
        ? playerIsInPit
        : ahead.ai?.isEnteringPitTransition || ahead.ai?.isInPitLane;
      const wear = Math.max(...ai.tireWear);
      const undercut = wear > 48 && ai.style.attack > 1 && ai.currentSector === 2;
      if (!cover && !undercut) continue;
      const lap = ai.currentLap + (undercut ? 0 : 1);
      const conflict = this.aiCars.some(
        (other) =>
          other !== ai &&
          other.team.pitStallX === ai.team.pitStallX &&
          (other.isInPitLane || other.isEnteringPitTransition || other.plannedPitLaps.includes(lap))
      );
      if (!conflict && lap < ai.plannedPitLaps[0]) ai.plannedPitLaps[0] = lap;
    }
    for (let i = 0; i < competitors.length; i++) {
      const front = competitors[i];
      if (!front.ai || front.result.done) continue;
      for (let j = i + 1; j < competitors.length; j++) {
        const back = competitors[j];
        if (!back.ai || back.result.done || back.ai.team.pitStallX !== front.ai.team.pitStallX) continue;
        const gap = (front.score - back.score) % trackLen;
        const nearby = Math.min(gap, trackLen - gap);
        if (gap <= trackLen * 0.5) coordinateStops(front.ai, back.ai, nearby / paceSpeed);
        else coordinateStops(back.ai, front.ai, nearby / paceSpeed);
      }
    }
    for (const c of competitors)
      if (!c.result.retired)
        this.traces.get(c.id)!.sample(c.score, Number.isFinite(c.result.time) ? c.result.time : now);
    const leader = competitors[0].result;

    // Build finalized leaderboard entries with official F1 millisecond gaps and comma format in-place
    const outLeaderboard = this._leaderboardPool;
    outLeaderboard.length = competitors.length;

    for (let idx = 0; idx < competitors.length; idx++) {
      const comp = competitors[idx];
      const position = idx + 1;
      const result = comp.result;
      const gapTo = (ref: typeof comp) => {
        if (result.retired) return '—';
        const completed = result.laps > 0;
        const behind = completed
          ? ref.result.laps - result.laps
          : Math.floor(Math.max(0, ref.score - comp.score) / trackLen);
        if (behind > 0) return '+' + behind + (behind === 1 ? ' VTA' : ' VTAS');
        const gap = completed
          ? result.adjusted - ref.result.adjusted
          : this.traces.get(ref.id)!.gap(comp.score, now);
        return gap === null ? '—' : formatF1TimeGap(gap);
      };
      const gapFormatted = idx ? gapTo(competitors[0]) : 'LÍDER';
      const aheadFormatted = idx ? gapTo(competitors[idx - 1]) : '—';
      const snapshot = this.classified.get(comp.id);
      if (snapshot) {
        outLeaderboard[idx] = {
          ...snapshot,
          position,
          gapToLeaderFormatted: gapFormatted,
          gapToAheadFormatted: aheadFormatted,
        };
      } else if (comp.isPlayer) {
        if (this._cachedCompoundsArray.length !== this.playerCompoundsUsed.size) {
          this._cachedCompoundsArray = Array.from(this.playerCompoundsUsed);
        }
        const compoundsArray = this._cachedCompoundsArray;
        const hasSatisfied = !this.config.requiresTwoCompounds || compoundsArray.length >= 2;
        const avgWear =
          (playerPhysics.tireWear[0] +
            playerPhysics.tireWear[1] +
            playerPhysics.tireWear[2] +
            playerPhysics.tireWear[3]) /
          4;

        const entry = {} as DriverLeaderboardEntry;
        outLeaderboard[idx] = entry;

        entry.id = 'player';
        entry.position = position;
        const livery = this.playerLivery ?? DEFAULT_LIVERY_SETTINGS;
        entry.driverCode = livery.driverCode;
        entry.driverName = livery.driverName;
        entry.driverNumber = livery.driverNumber;
        entry.teamName = livery.teamName;
        entry.teamColorCss = findTeam(livery.teamId).colors[3];
        entry.currentLap = Math.min(this.config.totalLaps, result.lap);
        entry.currentSector = playerCurrentSector;
        entry.currentCompound = playerPhysics.tireCompound;
        entry.compoundsUsed = compoundsArray;
        entry.hasSatisfiedTireRule = hasSatisfied;
        entry.tireWearAvg = avgWear;
        entry.pitStopsCount = this.playerPitStopsCount;
        entry.isInPit = playerIsInPit;
        entry.gapToLeaderFormatted = gapFormatted;
        entry.gapToAheadFormatted = aheadFormatted;
        entry.lastLapTime = playerLastLap;
        entry.bestLapTime = playerBestLapTime;
        entry.currentLapTime = playerCurrentLapTime;
        entry.totalRaceTime = this.totalRaceTime;
        entry.isPlayer = true;
      } else {
        const ai = comp.ai!;
        outLeaderboard[idx] = ai.getLeaderboardData(position, gapFormatted, aheadFormatted);
      }
      const row = outLeaderboard[idx];
      row.raceId = this.raceId;
      row.retired = result.retired;
      row.disqualified = comp.ai?.disqualified ?? false;
      row.isFinished = !!result.laps;
      row.finishPosition = result.laps ? position : undefined;
      row.penaltySeconds = comp.isPlayer && !result.done ? playerPenalty : result.penalty;
      row.hasPenalty = row.penaltySeconds > 0;
      if (result.laps) row.currentLapTime = row.lastLapTime ?? row.currentLapTime;
      if (result.laps) {
        row.totalRaceTime = result.adjusted;
        row.currentLap = result.laps;
      }
      if (result.retired) row.gapToLeaderFormatted = '—';
      if (comp.isPlayer && result.laps) this.playerFinishPosition = position;
      if (result.done && !snapshot) this.classified.set(comp.id, { ...row });
    }

    this.leaderboard = outLeaderboard.slice();
    this.raceWinner = this.isRaceFinished && leader.laps ? outLeaderboard[0] : null;
  }

  /**
   * Synchronizes AI car 3D mesh transforms, wheels, suspension, and visuals once per render frame
   */
  public updateVisuals(frameDt: number, alpha: number = 1.0, cameraPos?: THREE.Vector3, detail = 1, hiddenTrain = false): void {
    for (let i = 0; i < this.aiCars.length; i++) {
      if (hiddenTrain && this.safety.formation.has(this.aiCars[i])) continue;
      this.aiCars[i].syncVisuals(frameDt, alpha, cameraPos, detail);
    }
  }

  public dispose(): void {
    this.clearAiGrid();
  }
}
