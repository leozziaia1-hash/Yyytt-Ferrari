import { GridFlyover, GRID_SECONDS, CEREMONY_SECONDS } from './race/GridFlyover';
import { FinishShot, FINISH_SECONDS } from './race/FinishShot';
import { Podium } from './race/Podium';
export type RaceShot = 'grid' | 'flag' | 'podium' | 'results';
import * as Monaco from './circuits/monaco/MonacoLayout';
import { MonacoLighting } from './circuits/monaco/MonacoLighting';
import { MonacoTrackBuilder } from './circuits/monaco/MonacoTrackBuilder';
import { SUN } from './circuits/monaco/MonacoLightField';
import { portalCamera, streetCamera } from './circuits/monaco/MonacoCamera';
import { BarcelonaSpray } from './circuits/barcelona/BarcelonaSpray';
import { plankContact } from './particles/TrackEffects';
import { BarcelonaRunoff } from './circuits/barcelona/BarcelonaRunoff';
import { projectTrack, roadAttitude } from './circuits/barcelona/BarcelonaLayout';
/**
 * RacingGameEngine.ts - Master 3D Game Coordinator (Refactored Architecture)
 * High-performance orchestrator delegating to specialized subsystems:
 * - CameraSystem (Choreography, multi-views, FOV scaling, trauma)
 * - RaceLoopManager (Lap timing, sector splits, best lap, DRS)
 * - CollisionSubsystem (Spatial 28m grid, dual-sphere car collisions, wall scraping)
 * - MathPool (Centralized zero-GC scratch math pool)
 * - Fixed 120Hz Physics Timestep with alpha sub-frame interpolation
 */

import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { DynamicSkySystem } from './environment/DynamicSkySystem';
import { EngineSound, EngineAudioLayersState } from './audio/EngineSound';
import { ferrariFactory } from './models/Ferrari';
import { TEAMS, teamSettings } from './career/Teams';
import { anchorShadow } from './models/ContactShadow';
import { CarModel } from './models/CarModel';
import { ParticleSystem } from './particles/ParticleSystem';
import { DebrisRigidBodySystem } from './damage/DebrisRigidBodySystem';
import { WallScuffSystem } from './damage/WallScuffSystem';
import { stepWingTetherWear } from './damage/DebrisMath';
import { isWheelTetherTriggered } from './damage/VehicleDamageMath';
import { HeatHazeEffect } from './effects/HeatHazeEffect';
import { SpeedPostEffect } from './effects/SpeedPostEffect';
import { CinematicPostEffect } from './effects/CinematicPostEffect';
import { PitStopManager } from './pit/PitStopManager';
import { CarInputs, type ForwardPerformance, VehiclePhysics } from './physics/VehiclePhysics';
import { RivalTelemetryData } from './multiplayer/MultiplayerClient';
import { RivalCarInterpolator } from './multiplayer/RivalCarInterpolator';
import { TireCompoundType } from './physics/TireCompound';
import { sectorAt } from './race/Formation';
import { RaceOperations } from './race/RaceOperations';
import type {Neutralisation} from './race/SafetyCar';
import { CareerRaceManager } from './career/CareerRaceManager';
import { type GridSize, CareerRaceConfig, DriverLeaderboardEntry, RaceDifficulty, RaceLapOption, CustomLiverySettings, DEFAULT_LIVERY_SETTINGS, liverySettingsToTeamConfig } from './career/CareerTypes';
import { AICarController } from './ai/AICarController';
import { CircuitId, ICircuitDefinition, ITrackWorld } from './circuits/ICircuit';
import { getCircuit } from './circuits/CircuitRegistry';
import { MathPool } from './utils/MathPool';
import { CameraSystem, CameraViewMode, CameraDistanceMode } from './camera/CameraSystem';
import { CinematicDirector } from './camera/CinematicDirector';
import { RaceLoopManager } from './race/RaceLoopManager';
import { hasDrsBlockingDamageOrState, toggleManualDrsInput } from './race/DrsLogic';
import { CollisionSubsystem } from './collisions/CollisionSubsystem';
import { RivalMechanicActor } from './pit/PitStopManager';
import { playF1BoxRadioConfirmation, playPenaltyVoiceAudio, preloadPenaltyVoiceAudio } from '../utils/uiAudio';
import { GraphicsQualityManager, GraphicsQualityPreset, GRAPHICS_PROFILES } from './graphics/GraphicsQualityManager';
import { PilotWalkManager, PilotCameraPreset } from './pilot/PilotWalkManager';
export type { CameraViewMode, CameraDistanceMode, GraphicsQualityPreset, EngineAudioLayersState, PilotCameraPreset };

// Only the local driver in Grand Prix and Season receives this adjustment.
// Keep the same performance throughout the race, independent of track position.
const playerRacePerformance = {
  easy:    { driveScale: 0.976, topSpeedReductionKmh: 2.4 },
  amateur: { driveScale: 0.952, topSpeedReductionKmh: 4.8 },
  medium:  { driveScale: 0.928, topSpeedReductionKmh: 7.2 },
  expert:  { driveScale: 0.904, topSpeedReductionKmh: 9.6 },
  hard:    { driveScale: 0.880, topSpeedReductionKmh: 12 },
} satisfies Record<RaceDifficulty, ForwardPerformance>;

export interface GameTelemetry {
  circuitId?: CircuitId;
  speedKmh: number;
  rpm: number;
  engineTemp: number;
  gear: number;
  health: number;
  engineHealth: number;
  suspLeft: number;
  suspRight: number;
  lapTime: number;
  bestLap: number | null;
  lapCount: number;
  isDrifting: boolean;
  isInPit: boolean;
  pitProgress: number;
  pitPhase: string;
  pitTimeRemaining: number;
  pitTotalTime: number;
  radioMessage: string | null;
  isGreenLightExit?: boolean;
  broadcastCamName: string | null;
  isMuted: boolean;
  isEngineSoundOn: boolean;
  audioLayers?: EngineAudioLayersState;
  audioSoloLayer?: keyof EngineAudioLayersState | 'all' | 'none';
  cameraMode: CameraViewMode;
  cameraDistance: CameraDistanceMode;
  carName: string;
  isCustomCar: boolean;
  crewName: string;
  isCustomCrew: boolean;
  carX: number;
  carZ: number;
  carYaw: number;
  tireCompound: TireCompoundType;
  nextPitTireCompound: TireCompoundType;
  tireWear: [number, number, number, number];
  isPunctured: [boolean, boolean, boolean, boolean];
  wheelEffectiveGrip: [number, number, number, number];
  wheelGripIndex: [number, number, number, number];
  tireFlatSpot: [number, number, number, number];
  isTireCliffActive: boolean;
  tireWheelspinActive: boolean;
  hasAnyPuncture: boolean;
  isDrsAvailable: boolean;
  isDrsOpen: boolean;
  isBoxRequested: boolean;
  isPreparedPitStop?: boolean;
  dynamicMaxSpeedKmh: number;
  isDamageLimiterActive: boolean;
  structuralIntegrity: number;
  isTotaled?: boolean;
  dnfReason?: string | null;
  coolantLeakIntensity?: number;
  oilLeakIntensity?: number;
  graphicsQuality?: GraphicsQualityPreset;
  careerResultsFinal?: boolean;
  careerLeaderboard?: DriverLeaderboardEntry[];
  careerConfig?: CareerRaceConfig;
  isFreePractice?: boolean;
  safety?:Neutralisation;
  penaltySeconds: number;
  penaltyAlert?: { text: string; subtext: string; remainingTime: number } | null;
}

export class RacingGameEngine {
  public isFreePractice: boolean = false;
  public isFreeCamera: boolean = false;
  public freeCamPos = new THREE.Vector3(0, 60, 0);
  public freeCamYaw = 0;
  public freeCamPitch = -Math.PI / 3;
  public freeCameraInputs = { forward: 0, right: 0, altitude: 0 };
  private container: HTMLElement;
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  public renderer: THREE.WebGLRenderer;

  // Graphics Quality & Adaptive Frame Pacer
  public qualityManager: GraphicsQualityManager;

  // Primary Subsystems
  public audio: EngineSound;
  private repairVisualsPending = false;
  private impactSound?: Parameters<EngineSound['triggerCrash']>;
  private spray?: BarcelonaSpray;
  private readonly asphaltSlip = [0, 0, 0, 0];
  public physics: VehiclePhysics;
  private readonly carAssembly: () => THREE.Group;
  public carModel: CarModel;
  public activeCircuit: ICircuitDefinition;
  public track: ITrackWorld;
  public particles: ParticleSystem;
  public heatHaze: HeatHazeEffect;
  public speedEffect: SpeedPostEffect;
  public cinematicOptics: CinematicPostEffect;
  public pitStop: PitStopManager;
  public operations?: RaceOperations;
  public careerRaceManager: CareerRaceManager;

  // Modular Subsystem Handlers
  public cameraSystem: CameraSystem;
  public cinematicDirector: CinematicDirector;
  public isCinematicPlaying: boolean = false;
  public pilotWalkManager: PilotWalkManager;
  public isPilotPresentationPlaying: boolean = false;
  public raceLoopManager: RaceLoopManager;
  public collisionSubsystem: CollisionSubsystem;
  public debrisSystem: DebrisRigidBodySystem;
  public wallScuffs: WallScuffSystem;

  // Environmental Lighting & Sky
  public dynamicSky!: DynamicSkySystem;
  private dirLight!: THREE.DirectionalLight;
  private lastShadowCarX: number = -9999;
  private lastShadowCarZ: number = -9999;
  private hemiLight!: THREE.HemisphereLight;
  private skyBounce!: THREE.DirectionalLight;
  private monacoLight?: MonacoLighting;
  private daySkyTexture?: THREE.Texture;
  private envMapTexture?: THREE.Texture;
  private barcelonaHdrEnvironmentTarget?: THREE.WebGLRenderTarget;
  private barcelonaHdrSkyTexture?: THREE.DataTexture;
  private barcelonaHdrEnvironmentPromise?: Promise<THREE.WebGLRenderTarget | null>;
  private isDisposed = false;

  // Simulation Timing & 120Hz Physics Determinism
  private static readonly FIXED_PHYSICS_DT: number = 1 / 120; // 120 Hz deterministic physics
  private static readonly MAX_PHYSICS_SUB_STEPS: number = 5; // Absorbs up to 41.6ms spikes cleanly
  private clock = new THREE.Clock();
  private isRunning = false;
  private animFrameId: number | null = null;
  public isPaused = false;
  private physicsAccumulator: number = 0;
  private lastFrameTimestamp: number = 0;

  // Controls input buffer
  public inputs: CarInputs = {
    throttle: 0,
    brake: 0,
    steering: 0,
    handbrake: false,
    drs: false,
  };

  // 1v1 Multiplayer State & Rival Car Model
  public isMultiplayer: boolean = false;
  public myPlayerId: 'p1' | 'p2' = 'p1';
  public rivalCarModel: CarModel | null = null;
  public rivalPhysics: VehiclePhysics = new VehiclePhysics();
  public rivalInterpolator: RivalCarInterpolator = new RivalCarInterpolator();
  public isControlsLocked: boolean = false;
  public onRaceShot?: (shot: RaceShot | null) => void;
  private shot: RaceShot | null = null;
  private shotAge = 0;
  private gridFlyover?: GridFlyover;
  private stage?: Podium;
  private finishShot?: FinishShot;
  private ceremonyAge = 0;

  private cutTo(shot: RaceShot | null) {
    this.shot = shot;
    this.shotAge = 0;
    this.onRaceShot?.(shot);
  }

  public startGridFlyover() {
    if (!this.isControlsLocked || this.isMultiplayer || this.isFreePractice || this.shot) return;
    const pole = this.activeCircuit.gridSlots.player;
    this.inputs.handbrake = false;
    this.inputs.brake = 0;
    this.gridFlyover = new GridFlyover(
      {x: pole.x, y: .35, z: pole.z}, pole.yaw, this.careerRaceManager.aiCars.map(ai => ai.physics.position)
    );
    this.cutTo('grid');
  }

  public skipRaceShot() {
    if (this.shot === 'grid') {
      this.gridFlyover = undefined;
      this.cutTo(null);
    } else if (this.shot === 'podium') {
      this.cutTo('results');
    }
  }

  private preparePodium() {
    if (!this.finishShot || this.stage) return;
    const race = this.careerRaceManager;
    try {
      this.stage = new Podium([], this.scene.environment, [
        liverySettingsToTeamConfig(race.playerLivery ?? DEFAULT_LIVERY_SETTINGS),
        ...race.aiCars.map(ai => ai.team)
      ]);
      this.stage.prepare(this.renderer);
    } catch (error) {
      this.releasePodium();
      console.warn('Podio no disponible, se mostrará la clasificación', error);
    }
  }

  private releasePodium() {
    // The full-resolution dissolve texture belongs to RaceOperations.
    if (this.operations) this.stage?.scene.remove(this.operations.blend.quad);
    this.stage?.dispose();
    this.stage = undefined;
  }

  private renderFinish(dt: number) {
    const race = this.careerRaceManager;
    const shot = this.finishShot;
    const blend = this.operations?.blend;
    if (!shot) return;
    if (!this.shot) {
      this.audio.fadeFinish();
      this.inputs.throttle = this.inputs.steering = this.inputs.brake = 0;
      this.inputs.handbrake = this.inputs.drs = false;
      this.heatHaze.group.visible = false;
      this.speedEffect.update(0, 0, false);
      shot.begin(this.physics, race.aiCars, !!race.leaderboard.find(r => r.isPlayer)?.retired);
      this.cutTo('flag');
    }
    this.shotAge += dt;
    if (this.shot === 'results' && (this.shotAge > .9 || !this.ceremonyAge)) return;
    blend?.advance(dt);
    if (this.shot === 'flag') {
      const elapsed = shot.update(this.shotAge, dt, this.camera.aspect, this.carModel, this.physics,
        race.aiCars, this.activeCircuit.id);
      blend?.prepare(this.renderer);
      this.track.updateDynamicProps(elapsed);
      this.prepareMonacoView(shot.camera, dt);
      this.renderer.render(this.scene, shot.camera);

      // Leave room for compositing and input even with a full grid.
      const deadline = performance.now() + THREE.MathUtils.clamp(dt * 160, 1.5, 3.5);
      for (let n = 0; !race.isRaceFinished && n < 90 && (!n || performance.now() < deadline); n++) {
        const step = RacingGameEngine.FIXED_PHYSICS_DT;
        this.updateClassification(step, true);
        if (!race.isRaceFinished && !race.safety.handover) this.resolveTraffic(step, true);
      }
      if (this.shotAge < FINISH_SECONDS || !race.isRaceFinished) return;
      this.audio.pause();
      this.dispatchTelemetry(0);
      if (!this.stage?.setResults(race.leaderboard)) {
        this.cutTo('results');
        return;
      }
      // Copy the just-rendered buffer before the browser discards it.
      // Reuse the same transition pass and never draw both scenes in one tick.
      if (blend?.cut(this.renderer, .72)) this.stage.scene.add(blend.quad);
      this.cutTo('podium');
      return;
    }
    if (this.stage) {
      this.ceremonyAge += dt;
      this.stage.update(this.ceremonyAge, this.camera.aspect);
      this.renderer.render(this.stage.scene, this.stage.camera);
      if (this.shot === 'podium' && this.shotAge >= CEREMONY_SECONDS) this.skipRaceShot();
    }
  }
  public totalRaceLaps: number = 3;
  public rivalLapCount: number = 1;
  public rivalCurrentSector: number = 0;
  public rivalSpeedKmh: number = 0;
  public rivalTelemetry: RivalTelemetryData | null = null;

  // Telemetry Callbacks & Subscribers
  public onTelemetryUpdate?: (data: GameTelemetry) => void;
  private _telemetrySubscribers: Array<(data: GameTelemetry) => void> = [];
  private telemetryTimer: number = 0;
  private resizeObserver?: ResizeObserver;

  private _telemetryPayload: GameTelemetry = {
    circuitId: 'square_apex',
    speedKmh: 0,
    rpm: 1000,
    engineTemp: 85,
    gear: 1,
    health: 100,
    engineHealth: 100,
    suspLeft: 100,
    suspRight: 100,
    lapTime: 0,
    bestLap: null,
    lapCount: 1,
    isDrifting: false,
    isInPit: false,
    pitProgress: 0,
    pitPhase: 'none',
    pitTimeRemaining: 0,
    pitTotalTime: 0,
    radioMessage: null,
    broadcastCamName: null,
    isMuted: false,
    isEngineSoundOn: true,
    audioSoloLayer: 'all',
    audioLayers: {
      base: true,
      v12: true,
      whistle: true,
      intake: true,
      engineFilter: true,
      dcBlock: true,
    },
    cameraMode: 'chase',
    cameraDistance: 'medium',
    carName: 'Ferrari · 16',
    isCustomCar: false,
    crewName: 'Pit Crew Apex Scuderia',
    isCustomCrew: false,
    carX: -35,
    carZ: -130,
    carYaw: Math.PI / 2,
    tireCompound: 'soft',
    nextPitTireCompound: 'soft',
    tireWear: [0, 0, 0, 0],
    isPunctured: [false, false, false, false],
    wheelEffectiveGrip: [1.0, 1.0, 1.0, 1.0],
    wheelGripIndex: [1.0, 1.0, 1.0, 1.0],
    tireFlatSpot: [0, 0, 0, 0],
    isTireCliffActive: false,
    tireWheelspinActive: false,
    hasAnyPuncture: false,
    isDrsAvailable: true,
    isDrsOpen: false,
    isBoxRequested: false,
    dynamicMaxSpeedKmh: 325,
    isDamageLimiterActive: false,
    structuralIntegrity: 1.0,
    isTotaled: false,
    dnfReason: null,
    coolantLeakIntensity: 0,
    oilLeakIntensity: 0,
    graphicsQuality: 'high',
    isFreePractice: false,
    careerLeaderboard: [],
    careerConfig: undefined,
    penaltySeconds: 0,
    penaltyAlert: null,
  };

  public totalPenaltySeconds: number = 0;
  public penaltyAlert: { text: string; subtext: string; remainingTime: number } | null = null;
  public lastMechanicPenaltyLap: number = -1;
  public lastBoxRequestTimestamp: number = 0;

  private _fourWheelsArray: THREE.Vector3[] = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];

  // Getters/Setters delegating to subsystems for seamless backwards compatibility
  public get cameraMode(): CameraViewMode {
    return this.cameraSystem.cameraMode;
  }
  public set cameraMode(mode: CameraViewMode) {
    this.cameraSystem.cameraMode = mode;
  }
  public get cameraDistance(): CameraDistanceMode {
    return this.cameraSystem.cameraDistance;
  }
  public set cameraDistance(dist: CameraDistanceMode) {
    this.cameraSystem.cameraDistance = dist;
  }
  public get currentLapTime(): number {
    return this.raceLoopManager.currentLapTime;
  }
  public set currentLapTime(val: number) {
    this.raceLoopManager.currentLapTime = val;
  }
  public get bestLapTime(): number | null {
    return this.raceLoopManager.bestLapTime;
  }
  public set bestLapTime(val: number | null) {
    this.raceLoopManager.bestLapTime = val;
  }
  public get lapCount(): number {
    return this.raceLoopManager.lapCount;
  }
  public set lapCount(val: number) {
    this.raceLoopManager.lapCount = val;
  }
  public get currentSector(): number {
    return this.raceLoopManager.currentSector;
  }
  public set currentSector(val: number) {
    this.raceLoopManager.currentSector = val;
  }
  public get playerDrsEligible(): boolean {
    return this.raceLoopManager.playerDrsEligible;
  }
  public set playerDrsEligible(val: boolean) {
    this.raceLoopManager.playerDrsEligible = val;
  }
  public get playerInDrsZone(): boolean {
    return this.raceLoopManager.playerInDrsZone;
  }
  public set playerInDrsZone(val: boolean) {
    this.raceLoopManager.playerInDrsZone = val;
  }

  constructor(container: HTMLElement, initialCircuitId: CircuitId, ferrariScene: THREE.Group) {
    this.container = container;
    this.activeCircuit = getCircuit(initialCircuitId);

    // 1. Three.js Scene with atmospheric horizon depth fog
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x1a2638, 380, 1250);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    const isLandscapeMobile = w > h && h < 650;

    // 2. Camera setup
    this.camera = new THREE.PerspectiveCamera(
      isLandscapeMobile ? 50 : 56,
      w / h,
      0.25,
      1200
    );
    this.camera.position.set(-45, 5, -130);

    // 3. Renderer with hardware-accelerated PCF Shadow Map and HDR tone mapping
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      precision: 'highp',
      stencil: false,
      depth: true,
    });
    this.renderer.setPixelRatio(Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 1.75));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    // Quality Manager & Frame Pacer Initialization
    this.qualityManager = new GraphicsQualityManager(this.renderer, this.container);
    this.qualityManager.applyProfile(this.qualityManager.getPreset(), false);
    this.qualityManager.onQualityChanged = (_preset, profile) => {
      this.heatHaze.group.visible = profile.heatHazeEnabled;
      this.cinematicOptics.group.visible = profile.cinematicOpticsEnabled;
    };

    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    // Continuous Sub-pixel Responsive Layout Engine with ResizeObserver
    if (typeof ResizeObserver !== 'undefined' && this.container) {
      this.resizeObserver = new ResizeObserver(() => {
        this.onResize();
      });
      this.resizeObserver.observe(this.container);
    }

    // 4. Subsystem initialization
    this.audio = new EngineSound();
    const pPose = this.activeCircuit.gridSlots.player;
    this.physics = new VehiclePhysics(pPose.x, pPose.z, pPose.yaw);
    this.carAssembly = ferrariFactory(ferrariScene);
    this.carModel = new CarModel(undefined, false, this.carAssembly());
    this.physics.rollingRadius = this.rivalPhysics.rollingRadius = .357;
    this.track = this.activeCircuit.createTrackBuilder();
    this.particles = new ParticleSystem();
    this.heatHaze = new HeatHazeEffect();
    this.speedEffect = new SpeedPostEffect(this.camera);
    this.cinematicOptics = new CinematicPostEffect(this.camera);
    this.pitStop = new PitStopManager(this.carModel);
    this.careerRaceManager = new CareerRaceManager(this.scene, undefined, this.carAssembly);
    this.careerRaceManager.setCircuit(this.activeCircuit);

    // 5. Modular Subsystems
    this.cameraSystem = new CameraSystem(this.camera);
    this.cinematicDirector = new CinematicDirector(this.camera);
    this.pilotWalkManager = new PilotWalkManager(this.scene);
    this.raceLoopManager = new RaceLoopManager(this.activeCircuit);
    this.collisionSubsystem = new CollisionSubsystem();
    this.collisionSubsystem.buildObstacleSpatialGrid(this.track);
    this.debrisSystem = new DebrisRigidBodySystem(28);
    this.wallScuffs = new WallScuffSystem(48);
    const race=this.careerRaceManager;
    this.collisionSubsystem.onRaceIncident = (x, z, impact, first, second, nx, nz) => {
      if (!this.isFreePractice && !this.isMultiplayer && !this.isControlsLocked)
        race.reportImpact(this.physics, x, z, impact, first, second, nx, nz);
    };
    race.onPlayerImpact = (x, z, speed, rival, nx, nz) => {
      this.operations?.impact.begin(this.physics, race.aiCars, x, z, speed, rival, nx, nz);
      // A neighbouring collision can consume the spark cooldown. The
      // principal strike still needs exactly one sound at visual contact.
      if (this.showingImpact && !this.impactSound)
        this.impactSound = [speed / 3.6, rival ? 'carbon_f1' : 'concrete_armco'];
    };
    race.onPlayerRepaired = (lap) => {
      this.raceLoopManager.lapCount = lap;
      this.pitStop.isBoxNotified = false;
      this.repairVisualsPending = true;
      this.inputs.drs = false;
      this.cameraSystem.cameraTrauma = 0;
    };
    race.penalise=reason=>{
      this.totalPenaltySeconds+=5;
      this.penaltyAlert={text:'DIRECCIÓN DE CARRERA · +5 s',subtext:reason,remainingTime:3.5};
      this.audio.triggerPenaltyAlertTone();
    };
    this.carModel.onPartDetached = (partId, clone, worldPos, worldQuat) => {
      const replay = this.operations?.impact;
      const origin = this.carModel.group.position;
      const launch = replay?.playerLaunch(this.physics, origin) ?? this.physics;
      this.debrisSystem.spawnDetachedPart(partId, clone, worldPos, worldQuat, launch, 'player', origin);
      const sY = Math.sin(launch.yaw);
      const cY = Math.cos(launch.yaw);
      const v = MathPool.V0.set(
        sY * launch.speed + cY * launch.lateralSpeed,
        0,
        cY * launch.speed - sY * launch.lateralSpeed
      );
      const normal = replay?.active ? replay.fractureDirection(worldPos, MathPool.V1) : MathPool.UP;
      this.particles.emitCarbonFracture(worldPos, normal, Math.max(55, Math.abs(launch.speed) * 3.6), 'carbon_f1', v);
      this.cameraSystem.addTrauma(0.18);
    };
    this.careerRaceManager.onAiPartDetached = (partId, clone, worldPos, worldQuat, aiPhysics) => {
      const launch = this.operations?.impact.rivalLaunch(aiPhysics) ?? aiPhysics;
      this.debrisSystem.spawnDetachedPart(partId, clone, worldPos, worldQuat, launch, 'ai');
      const sY = Math.sin(launch.yaw);
      const cY = Math.cos(launch.yaw);
      const v = MathPool.V0.set(
        sY * launch.speed + cY * launch.lateralSpeed,
        0,
        cY * launch.speed - sY * launch.lateralSpeed
      );
      this.particles.emitCarbonFracture(worldPos, MathPool.UP, Math.max(45, Math.abs(launch.speed) * 3.6), 'carbon_f1', v);
    };
    preloadPenaltyVoiceAudio();

    // Add visual objects to scene graph
    this.scene.add(this.track.group);
    this.scene.add(this.carModel.group);
    this.scene.add(this.particles.group);
    this.scene.add(this.debrisSystem.group);
    this.scene.add(this.wallScuffs.group);
    this.scene.add(this.heatHaze.group);
    this.scene.add(this.speedEffect.group);
    this.scene.add(this.cinematicOptics.group);
    this.scene.add(this.pitStop.group);
    this.scene.add(this.camera);

    // 6. Environmental Lighting & Realistic Skybox
    this.setupLighting();
    this.setupSkybox();
    this.applyCircuitAtmosphere(this.activeCircuit.id);
    this.pitStop.configureForCircuit(this.activeCircuit.id);

    // 7. Connect Vehicle Physics Audio & Particle Event Hooks
    this.physics.onBackfire = (isHighRpm) => {
      this.audio.triggerBackfire(isHighRpm);
      this.carModel.triggerBackfire(isHighRpm);

      const leftPipe = MathPool.V0;
      const rightPipe = MathPool.V1;
      const rearDir = MathPool.V2;
      this.carModel.getExhaustWorldPositions(leftPipe, rightPipe, rearDir);
      this.particles.emitRealisticExhaust(leftPipe, rearDir, 'backfire');
      this.particles.emitRealisticExhaust(rightPipe, rearDir, 'backfire');
    };
    this.physics.onCrash = (force) => {
      this.audio.triggerCrash(force);
    };
    this.physics.onWallImpactAudio = (force, material, zoneId) => {
      // Resolve the collision before deciding whether its sound belongs
      // to this frame or to the contact frame of a slow-motion replay.
      if (!this.operations) this.audio.triggerCrash(force, material, zoneId);
      else if (!this.impactSound || force > this.impactSound[0]) this.impactSound = [force, material, zoneId];
    };
    this.physics.onPitFinish = () => {
      this.audio.triggerPitChime();
    };
    this.physics.onTireBlowout = (wheelIdx) => {
      this.audio.triggerTireBlowout();
      this.audio.triggerPitRadio('puncture');
      this.cameraSystem.addTrauma(0.65);

      const wheelPos = MathPool.V0;
      this.carModel.getSingleWheelWorldPosition(wheelIdx, wheelPos);
      this.particles.emitSparks(wheelPos, MathPool.UP, 30);
      this.particles.emitImpactDust(wheelPos, MathPool.UP);
      this.particles.emitTireSmoke(wheelPos, 8, 1.0);
    };

    window.addEventListener('resize', this.onResize);

    // Initialize camera from the active circuit's player grid slot.
    const playerGridPose = this.activeCircuit.gridSlots.player;
    this.cameraSystem.resetToPose(playerGridPose.x, 0.35, playerGridPose.z, playerGridPose.yaw);

    // Pre-warm GPU pipelines
    try {
      this.renderer.compile(this.scene, this.camera);
    } catch {}

    // Start loop
    this.isRunning = true;
    this.clock.start();
    // Publish the selected circuit and actual grid pose on the first frame.
    this.telemetryTimer = 0.05;
    this.loop();
  }

  private setupLighting(): void {
    this.hemiLight = new THREE.HemisphereLight(0x9fc5e5, 0x342b28, 0.72);
    this.hemiLight.position.set(0, 100, 0);
    this.scene.add(this.hemiLight);

    // Broad sky bounce without a shadow map.
    const skyBounce = new THREE.DirectionalLight(0x78a9d6, 0.32);
    this.skyBounce = skyBounce;
    skyBounce.castShadow = false;
    this.scene.add(skyBounce);
    this.scene.add(skyBounce.target);

    this.dirLight = new THREE.DirectionalLight(0xffeed6, 2.6);
    const initCarX = -35;
    const initCarZ = -130;
    this.dirLight.position.set(initCarX - 64, 36.0, initCarZ - 60);
    this.dirLight.target.position.set(initCarX + 4, 0.2, initCarZ + 4);
    this.dirLight.castShadow = true;

    this.dirLight.shadow.mapSize.width = 1024;
    this.dirLight.shadow.mapSize.height = 1024;
    this.dirLight.shadow.camera.near = 5;
    this.dirLight.shadow.camera.far = 190;
    const shadowD = 60; // Focused 60m radius delivering 1.56x higher shadow texel density and ~35% lower shadow caster overhead
    this.dirLight.shadow.camera.left = -shadowD;
    this.dirLight.shadow.camera.right = shadowD;
    this.dirLight.shadow.camera.top = shadowD;
    this.dirLight.shadow.camera.bottom = -shadowD;
    this.dirLight.shadow.bias = -0.0003;
    this.dirLight.shadow.normalBias = 0.012;
    this.dirLight.shadow.camera.updateProjectionMatrix();

    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);
    this.dirLight.target.updateMatrixWorld();
    this.dirLight.updateMatrixWorld();

    // Delegate shadow map sizing and state to QualityManager
    this.qualityManager.setDirectionalLight(this.dirLight);

    const sunVec = MathPool.V0.copy(this.dirLight.position).sub(this.dirLight.target.position).normalize();
    this.particles.setSunDirection(sunVec);
    this.cinematicOptics.setSunDirection(sunVec);
  }

  private setupSkybox(): void {
    this.dynamicSky = new DynamicSkySystem({
      zenithColor: new THREE.Color(0x061434),
      horizonColor: new THREE.Color(0xf48838),
      sunColor: new THREE.Color(0xffeed6),
      groundHazeColor: new THREE.Color(0x121620),
    });
    this.scene.add(this.dynamicSky.group);

    const sunDir = this.dirLight.position.clone().sub(this.dirLight.target.position).normalize();
    this.dynamicSky.setSunDirection(sunDir);

    const envMap = this.dynamicSky.generateEnvironmentMap(this.renderer);
    this.envMapTexture = envMap;
    this.scene.environment = envMap;
    this.scene.environmentIntensity = 1.15;
    this.scene.background = null;
  }

  public onResize = (): void => {
    if (!this.container) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return;

    const isLandscapeMobile = w > h && h < 650;
    const aspect = w / h;
    this.camera.fov = isLandscapeMobile ? 50 : 56;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    if (this.cameraSystem) {
      this.cameraSystem.currentTargetFov = this.camera.fov;
    }

    this.qualityManager.applyProfile(this.qualityManager.getPreset(), false);

    // Propagate aspect ratio to screen-space optical shaders to prevent distortion
    if (this.speedEffect) {
      this.speedEffect.setAspect(aspect);
    }
    if (this.cinematicOptics) {
      this.cinematicOptics.setAspect(aspect);
    }
  };

  /**
   * Deterministic 120Hz Physics Timestep Loop with Alpha Sub-Frame Interpolation
   */
  private loop = (timestamp?: number): void => {
    if (!this.isRunning) return;
    this.animFrameId = requestAnimationFrame(this.loop);

    const now = typeof timestamp === 'number' ? timestamp : performance.now();
    let rawDt = this.lastFrameTimestamp > 0 ? (now - this.lastFrameTimestamp) * 0.001 : 1 / 60;
    this.lastFrameTimestamp = now;

    // Safety clamp (minimum 1ms, maximum 50ms)
    rawDt = Math.min(Math.max(rawDt, 0.001), 0.050);

    if (this.isFreeCamera) {
      this.audio.silenceRunoff();
      const moveSpeed = 65.0 * rawDt;
      const fwd = this.freeCameraInputs.forward;
      const rt = this.freeCameraInputs.right;
      const alt = this.freeCameraInputs.altitude;

      const dirX = Math.sin(this.freeCamYaw);
      const dirZ = Math.cos(this.freeCamYaw);
      const perpX = Math.cos(this.freeCamYaw);
      const perpZ = -Math.sin(this.freeCamYaw);

      this.freeCamPos.x += (dirX * fwd + perpX * rt) * moveSpeed;
      this.freeCamPos.z += (dirZ * fwd + perpZ * rt) * moveSpeed;
      this.freeCamPos.y += alt * moveSpeed;
      this.freeCamPos.y = Math.max(5, Math.min(400, this.freeCamPos.y));

      this.camera.position.copy(this.freeCamPos);
      this.camera.lookAt(
        this.freeCamPos.x + dirX * 15,
        this.freeCamPos.y - 20,
        this.freeCamPos.z + dirZ * 15
      );
      if (this.monacoLight) {
        this.track.updateDynamicProps(rawDt);
        this.prepareMonacoView(this.camera, rawDt, true);
      }
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const dt = this.isPaused ? 0 : rawDt;
    if (!this.isFreePractice && !this.isMultiplayer && this.careerRaceManager.playerDone) {
      if (!this.isPaused) this.renderFinish(dt);
      return;
    }
    if (this.gridFlyover) {
      this.shotAge += dt;
      if (this.shotAge >= GRID_SECONDS) this.skipRaceShot();
    }
    const replay = this.operations?.impact;
    if (replay?.complete && !this.isPaused) {
      this.operations?.finishImpact();
      // A car-to-car hit arrives after the race-control tick. Commit its
      // queued deployment before revealing the formation even above 120 Hz.
      this.physicsAccumulator = Math.max(0, RacingGameEngine.FIXED_PHYSICS_DT - dt);
    }
    if (replay?.active && this.renderImpact(dt)) return;

    if (!this.isPaused) {
      // 1. Fixed Timestep Physics Integration (120 Hz deterministic lockstep)
      if (!this.isPilotPresentationPlaying) {
        this.physicsAccumulator += dt;
        replay?.rememberDamage(this.physics);
        let substeps = 0;

        while (
          this.physicsAccumulator >= RacingGameEngine.FIXED_PHYSICS_DT &&
          substeps < RacingGameEngine.MAX_PHYSICS_SUB_STEPS
        ) {
          replay?.record(this.physics, this.careerRaceManager.aiCars);
          this.stepPhysics(RacingGameEngine.FIXED_PHYSICS_DT);
          if (!this.isControlsLocked) this.finishShot?.record(this.physics, this.careerRaceManager.aiCars);
          if (this.impactSound && !replay?.active) this.playImpactSound();
          this.track.updateDynamicProps(RacingGameEngine.FIXED_PHYSICS_DT);
          this.physicsAccumulator -= RacingGameEngine.FIXED_PHYSICS_DT;
          if (!this.isFreePractice && !this.isMultiplayer && this.careerRaceManager.playerDone) {
            this.physicsAccumulator = RacingGameEngine.FIXED_PHYSICS_DT;
            break;
          }
          substeps++;
          if (replay?.active) {
            // Complete the impact tick exactly once. Discard wall-clock debt
            // so there is no burst of catch-up collisions at the cut.
            this.physicsAccumulator = 0;
            // The collision light is already armed. Keep it dark on
            // the driving view until the replay reaches the actual hit.
            const light = this.particles.impactLight;
            const intensity = light.intensity;
            light.intensity = 0;
            const cut = this.operations?.blend.cut(this.renderer, 0.16, { scene: this.scene, camera: this.camera });
            light.intensity = intensity;
            if (cut) {
              this.dispatchTelemetry(Math.abs(this.physics.speed));
              return;
            }
            if (this.renderImpact(dt)) return;
            break;
          }
        }

        // Clamp excess accumulator to at most 1 fixed step to prevent accumulation debt
        if (this.physicsAccumulator > RacingGameEngine.FIXED_PHYSICS_DT) {
          this.physicsAccumulator = RacingGameEngine.FIXED_PHYSICS_DT;
        }
      } else {
        this.physicsAccumulator = 0;
      }
    }

    const safety = this.careerRaceManager.safety;
    const leavingWreck = this.operations?.holdingImpact && !safety.repairPending;
    const view = this.gridFlyover?.sample(this.shotAge, this.camera.aspect)
      ?? this.operations?.decisionCamera(safety.repairPending, this.camera) ?? this.camera;
    const viewingWreck = !this.gridFlyover && view !== this.camera;
    if (leavingWreck && replay && this.operations?.blend.cut(this.renderer, 0.29, {
      scene: this.scene, camera: replay.camera,
    })) {
      this.telemetryTimer = 0.05;
      return;
    }
    if (!this.isPaused) {
      const alpha = Math.min(1.0, Math.max(0.0, this.physicsAccumulator / RacingGameEngine.FIXED_PHYSICS_DT));

      // 2. Multiplayer Rival Car Interpolation
      if (this.isMultiplayer && this.rivalCarModel) {
        this.updateRivalCarInterpolation(dt);
      }

      // 3. Sync 3D Car Model transforms with sub-frame visual interpolation
      if (!viewingWreck) {
        if (this.repairVisualsPending) {
          this.carModel.repairWingVisuals();
          this.repairVisualsPending = false;
        }
        const { x, y, z } = this.physics.position;
        const pos = this.carModel.group.position;
        // The formation can be hundreds of metres away. Never pan through
        // the infield from the wreck to the player's assigned slot.
        if (safety.handover && Math.hypot(pos.x - x, pos.z - z) > 5)
          this.cameraSystem.resetToPose(x, y, z, this.physics.yaw);
        this.syncCarModel(dt, alpha);
      }
      if (!this.isFreePractice && !this.isMultiplayer) {
        this.careerRaceManager.updateVisuals(dt, alpha, view.position, this.qualityManager.gridDetail);
        this.pitStop.rivalCrewGroup.visible = !this.operations?.service(this.careerRaceManager,dt,this.camera.position);
        this.audio.updateGrid(this.careerRaceManager.aiCars, this.physics, dt, this.careerRaceManager.rivalLevel);
      }

      // 4. Dynamic Props sub-frame visual interpolation & Grandstand Crowd Dynamics
      if (this.track.syncDynamicPropsVisuals) {
        this.track.syncDynamicPropsVisuals(alpha);
      }
      if (this.track.crowdSystem) {
        this.track.crowdSystem.update(dt, this.physics.position, Math.abs(this.physics.speed) * 3.6);
      }

      // 5. Particle System updates
      if (viewingWreck) {
        // Keep settling debris and smoke in the final impact frame while the
        // simulation regroups the field. Do not emit new driving effects.
        this.debrisSystem.update(dt, this.collisionSubsystem, this.particles, undefined, this.particles.elevationAt ?? 0);
        const body = this.carModel.group;
        this.particles.update(dt, body.position, body.getWorldDirection(MathPool.V0), MathPool.V1.set(0, 0, 0));
      } else this.updateParticles(dt);
    }

    // 5.5 Adaptive Frame Pacer Tick (tracks rolling frametime for 60/120 FPS target)
    this.qualityManager.tick(rawDt);
    // Dynamic resolution may change the framebuffer without a resize event.
    this.operations?.blend.prepare(this.renderer);

    const currentSpeedKmh = viewingWreck ? 0 : Math.abs(this.physics.speed) * 3.6;

    // 6. Atmospheric Heat Haze & Thermal Refraction Simulation
    if (!viewingWreck && this.qualityManager.getProfile().heatHazeEnabled) {
      this.heatHaze.group.visible = true;
      const carPosScratch = MathPool.V0.set(this.physics.position.x, this.physics.position.y, this.physics.position.z);
      this.heatHaze.update(rawDt, {
        engineTemp: this.physics.engineTemp,
        rpm: this.physics.rpm,
        speedKmh: currentSpeedKmh,
        throttle: this.isPaused ? 0 : this.inputs.throttle,
        carPosition: carPosScratch,
        carYaw: this.physics.yaw,
      });
    } else {
      this.heatHaze.group.visible = false;
    }

    // 7. High-Speed Optical Motion Streaks & Cinematic Broadcast Optics
    this.speedEffect.update(rawDt, currentSpeedKmh, this.isPaused);

    // 8. Camera Choreography (delegated to PilotWalkManager, CinematicDirector, or CameraSystem)
    if (this.isPilotPresentationPlaying) {
      this.pilotWalkManager.update(rawDt);
      this.pilotWalkManager.updateCamera(this.camera, rawDt);
    } else if (this.isCinematicPlaying) {
      const stillPlaying = this.cinematicDirector.update(rawDt);
      if (!stillPlaying) {
        this.isCinematicPlaying = false;
      }
    } else {
      this.cameraSystem.update(
        rawDt,
        this.carModel.group.position,
        this.carModel.group.rotation.y,
        this.physics.speed,
        this.physics.isDrifting,
        this.pitStop,
        this.activeCircuit.id !== 'square_apex'
          ? Math.tan(this.physics.pitch - this.carModel.group.rotation.x) : 0
      );
    }

    if (this.activeCircuit.id === 'monaco' && !this.isPilotPresentationPlaying && !this.isCinematicPlaying) {
      const car = this.carModel.group.position;
      if (!viewingWreck && this.pitStop.phase === 'none' && !this.cameraSystem.rearView) {
        if (this.cameraSystem.cameraMode === 'chase') streetCamera(this.camera, car);
        if (this.cameraSystem.cameraMode === 'orbit') {
          portalCamera(this.camera, car, Monaco.projectTrack(car.x, car.z).s);
        }
      }
    }
    const solarVisibility = this.prepareMonacoView(view, dt);
    this.cinematicOptics.update(rawDt, currentSpeedKmh, this.isPaused, view, solarVisibility);

    // 9. Audio update (strictly silenced during pilot presentation so voice narration is 100% crystal clear)
    const speedMs = this.isPaused || viewingWreck ? 0 : Math.abs(this.physics.speed);
    if (this.isPilotPresentationPlaying || this.isCinematicPlaying) {
      this.audio.pause();
    } else {
      const audioRpm = this.isPaused || viewingWreck ? 0 : this.physics.rpm;
      const audioThrottle = this.isPaused || viewingWreck ? 0 : safety.handover ? .12 : this.inputs.throttle;
      this.audio.update(
        audioRpm,
        audioThrottle,
        this.isPaused || viewingWreck ? 0 : this.physics.slipRatio * (1 - (this.physics.runoff?.loose ?? 0)),
        speedMs,
        this.physics.damage.engineHealth / 100,
        !this.isPaused && !viewingWreck && this.physics.isDrifting && (this.physics.runoff?.loose ?? 0) < 0.5,
        this.physics.gear,
        this.inputs.brake > 0.1 || this.inputs.handbrake
      );
      const surface = this.physics.runoff;
      if (surface && !this.isPaused && !this.isControlsLocked && !this.physics.isManagedPitSequence &&
          !safety.handover && !safety.recoveringPlayer) {
        this.audio.updateRunoff(surface, Math.hypot(speedMs, this.physics.lateralSpeed));
      } else {
        this.audio.silenceRunoff();
      }
      this.audio.updateFlatTireSound(this.physics.hasAnyPuncture, speedMs);
    }

    // 10. Advance dynamic sky simulation
    if (this.dynamicSky) {
      this.dynamicSky.update(rawDt, this.camera.position);
    }

    // 10.5 Advance Stewards Penalty Alert Timer (3.0s window)
    if (this.penaltyAlert) {
      this.penaltyAlert.remainingTime -= dt;
      if (this.penaltyAlert.remainingTime <= 0) {
        this.penaltyAlert = null;
      }
    }

    this.operations?.blend.advance(dt);
    this.operations?.update(this.careerRaceManager, dt);
    this.renderer.render(this.scene, view);
    if (this.finishShot && this.careerRaceManager.playerDone && !this.shot && !this.isPaused) {
      this.operations?.blend.cut(this.renderer, .36);
    }

    // 12. Dispatch Telemetry (Throttled to 20Hz / 50ms without allocations)
    this.telemetryTimer += rawDt;
    if (this.telemetryTimer >= 0.050) {
      this.telemetryTimer %= 0.050;
      this.dispatchTelemetry(speedMs);
    }
  };

  /**
   * Official FIA Stewards Penalty:
   * Adds +5.0s to the classified race time, broadcasts 3.0s visual alert banner on HUD and sounds alert chime
   */
  public handleRivalMechanicPenalty(_mech: RivalMechanicActor): void {
    const currentLap = this.raceLoopManager.lapCount;
    if (this.lastMechanicPenaltyLap === currentLap) {
      // Regla FIA: aunque se atropelle a varios mecánicos a la vez en la misma vuelta, solo se penaliza una vez por vuelta.
      return;
    }
    this.lastMechanicPenaltyLap = currentLap;
    this.totalPenaltySeconds += 5;

    this.penaltyAlert = {
      text: 'DIRECCIÓN DE CARRERA · +5 s',
      subtext: 'Contacto con personal de boxes',
      remainingTime: 3.0,
    };
    this.audio.triggerPenaltyAlertTone();
    playPenaltyVoiceAudio();
  }

  private playImpactSound() {
    const sound = this.impactSound;
    this.impactSound = undefined;
    if (sound) this.audio.triggerCrash(...sound);
  }

  private renderImpact(dt: number) {
    const replay = this.operations!.impact;
    try {
      replay.update(dt, this.camera.aspect, this.activeCircuit, this.physics, this.carModel,
        this.careerRaceManager.aiCars, this.debrisSystem, this.particles, this.collisionSubsystem);
      // These effects draw in screen space even with a different camera.
      // Avoid frozen speed lines and a sun flare tied to the driver's view.
      this.speedEffect.update(dt, 0, this.isPaused);
      const sunlight = this.prepareMonacoView(replay.camera, dt);
      this.cinematicOptics.update(dt, 0, this.isPaused, replay.camera, sunlight);
      const duringApproach = replay.time < 0;
      const debris = this.debrisSystem.group, visible = debris.visible;
      const flash = this.particles.impactLight.intensity;
      const haze = this.heatHaze.group.visible;
      try {
        this.heatHaze.group.visible = false;
        if (duringApproach) {
          debris.visible = false;
          this.particles.impactLight.intensity = 0;
        } else if (this.impactSound) this.playImpactSound();
        const blend = this.operations!.blend;
        blend.advance(dt);
        this.renderer.render(this.scene, replay.camera);
        if (replay.complete && dt > 0) blend.cut(this.renderer, 0.19);
      } finally {
        debris.visible = visible;
        this.particles.impactLight.intensity = flash;
        this.heatHaze.group.visible = haze;
      }
    } catch (error) {
      // A custom car with missing parts must never trap the player in replay.
      console.warn('Se omite la repetición del impacto', error);
      this.operations?.blend.cancel();
      replay.reset();
      this.playImpactSound();
      return false;
    }
    const decay = Math.exp(-5 * Math.max(0, replay.time));
    this.audio.update(this.isPaused ? 0 : replay.rpm * decay, 0, 0,
      this.isPaused ? 0 : Math.abs(replay.speed) * decay,
      this.physics.damage.engineHealth / 100, false, this.physics.gear, false);
    this.audio.silenceRunoff();
    this.audio.updateFlatTireSound(false, 0);
    if (!this._telemetryPayload.safety?.impact) this.dispatchTelemetry(Math.abs(this.physics.speed));
    this.telemetryTimer = 0.05;
    return true;
  }

  private stepPhysics(fixedDt: number): void {
    const isPitAutomated =
      this.pitStop.phase === 'entry_autopilot' ||
      this.pitStop.phase === 'docking' ||
      this.pitStop.phase === 'jacks_up' ||
      this.pitStop.phase === 'servicing' ||
      this.pitStop.phase === 'jacks_down' ||
      this.pitStop.phase === 'released' ||
      this.pitStop.phase === 'exit_autopilot';

    if (this.inputs.brake > 0.05 || !this.physics.isDrsAvailable) {
      this.inputs.drs = false;
      this.physics.isDrsOpen = false;
    }

    let activeInputs: CarInputs;
    if (this.isControlsLocked) {
      activeInputs = {
        throttle: this.inputs.throttle,
        brake: 1.0,
        steering: 0,
        handbrake: true,
        drs: false,
      };
    } else if (isPitAutomated) {
      this.inputs.throttle = 0;
      this.inputs.brake = 0;
      this.inputs.steering = 0;
      this.inputs.handbrake = false;
      this.inputs.drs = false;
      activeInputs = {
        throttle: 0,
        brake: 0,
        steering: 0,
        handbrake: false,
        drs: false,
      };
    } else {
      activeInputs = {
        throttle: this.inputs.throttle,
        brake: this.inputs.brake,
        steering: this.inputs.steering,
        handbrake: this.inputs.handbrake,
        drs: this.inputs.drs,
      };
    }

    this.physics.isManagedPitSequence = this.pitStop.phase !== 'none';

    const sc = this.careerRaceManager.safety;
    const guided = sc.handover > 0 && !this.isControlsLocked && !isPitAutomated &&
      sc.formation.drive(this.activeCircuit, null, this.physics, sc.elapsed + fixedDt, fixedDt);
    if (!isPitAutomated && !guided && !sc.recoveringPlayer) {
      const playerTuning = !this.isFreePractice && !this.isMultiplayer && this.careerRaceManager.isRaceStarted
        ? playerRacePerformance[this.careerRaceManager.config.difficulty]
        : undefined;
      this.physics.update(fixedDt, activeInputs, playerTuning);
    } else if (isPitAutomated) {
      this.physics.runoff?.sample(this.physics, fixedDt, 0);
      this.physics.lateralSpeed = 0;
      this.physics.angularVelocity = 0;
    }

    if (this.isControlsLocked) {
      this.physics.speed = 0;
      this.physics.lateralSpeed = 0;
      this.physics.angularVelocity = 0;
      const gridSlot = this.isMultiplayer
        ? (this.myPlayerId === 'p1' ? this.activeCircuit.gridSlots.player : this.activeCircuit.gridSlots.ai(1))
        : this.activeCircuit.gridSlots.player;
      this.physics.position.x = gridSlot.x;
      this.physics.position.y = 0.35;
      this.physics.position.z = gridSlot.z;
      this.physics.yaw = gridSlot.yaw;
      this.physics.gear = 1;
    }

    if (this.activeCircuit.id !== 'square_apex') {
      const ph = this.physics;
      const road = (this.activeCircuit.id === 'monaco' ? Monaco.projectTrack : projectTrack)(ph.position.x, ph.position.z);
      ph.position.y = road.y + 0.35;
      if (!guided && !isPitAutomated && !this.isControlsLocked && Math.abs(ph.speed) > 0.5) {
        const grade = road.slope * (Math.sin(ph.yaw) * road.dx + Math.cos(ph.yaw) * road.dz);
        ph.speed -= fixedDt * 9.81 * grade;
      }
    }

    if (!isPitAutomated && !guided && !sc.recoveringPlayer) {
      this.collisionSubsystem.checkStaticCollisions(
        fixedDt,
        this.physics,
        this.particles,
        this.audio,
        (trauma) => this.cameraSystem.addTrauma(trauma),
        this.wallScuffs,
        this.carModel
      );
      this.collisionSubsystem.checkDynamicPropCollisions(
        this.physics,
        this.track,
        this.audio
      );
      this.collisionSubsystem.checkRivalMechanicCollisions(
        this.physics,
        this.pitStop,
        this.audio,
        this.particles,
        (mech) => {
          this.handleRivalMechanicPenalty(mech);
        }
      );
    }

    // Check exact visual pit entry line crossing BEFORE PitStopManager.update so entry starts on the exact frame
    if (!guided && !sc.recoveringPlayer) this.checkPitStopArea();

    // Pit stop update & Crew animations
    const servicing = this.pitStop.phase === 'servicing';
    this.pitStop.update(fixedDt, this.physics, this.carModel, this.particles, this.audio, this.inputs);
    if (servicing && this.pitStop.phase === 'jacks_down' && !this.isFreePractice && !this.isMultiplayer) {
      this.careerRaceManager.registerPlayerPitStop(this.physics.tireCompound);
    }
    this.physics.isManagedPitSequence = this.pitStop.phase !== 'none';
    this.physics.isLockedInPit = (this.pitStop.phase === 'jacks_up' || this.pitStop.phase === 'servicing' || this.pitStop.phase === 'jacks_down');

    // Lap tracking & Career simulation
    const timing = !this.isControlsLocked && (this.isMultiplayer || this.isFreePractice || !this.careerRaceManager.playerDone);
    if (timing && this.raceLoopManager.updateLapProgress(this.physics.position.x, this.physics.position.z, this.track, fixedDt, this.physics.prevPosition.x, guided).lapCompleted) {
      // If the driver crosses the finish line into a new lap without entering the pit lane, auto-cancel the box call
      // (Grace period: do not cancel if it was requested within the last 3.5 seconds for the upcoming lap)
      const timeSinceRequest = (performance.now() - this.lastBoxRequestTimestamp) * 0.001;
      if (this.pitStop.phase === 'none' && !this.physics.isInPitStop && this.pitStop.isBoxNotified && timeSinceRequest > 3.5) {
        this.pitStop.isBoxNotified = false;
      }
    }
    this.raceLoopManager.updateDRSSystem(
      fixedDt,
      this.physics,
      this.inputs,
      this.isFreePractice,
      this.isMultiplayer,
      this.isControlsLocked
    );


    if (!this.isFreePractice && !this.isMultiplayer) {
      this.updateClassification(fixedDt, false);
      this.raceLoopManager.playerDrsEligible = this.physics.isDrsAvailable;
      if (!this.physics.isDrsAvailable) this.inputs.drs = false;
    }

    // The compressed procession follows the course independently of the
    // wrecks. Do not feed scripted displacement into the contact solver.
    if (sc.handover > 0 || guided || (!this.isFreePractice && !this.isMultiplayer && this.careerRaceManager.playerDone)) return;

    this.resolveTraffic(fixedDt, false);
  }

  private updateClassification(fixedDt: number, closing: boolean) {
    this.careerRaceManager.update(
      fixedDt,
      this.physics,
      this.raceLoopManager.lapCount,
      this.raceLoopManager.currentSector,
      this.raceLoopManager.currentLapTime,
      this.raceLoopManager.bestLapTime,
      this.pitStop.phase !== 'none' || this.physics.isInPitStop,
      this.particles,
      closing ? undefined : this.audio,
      this.isControlsLocked,
      this.totalPenaltySeconds,
      this.raceLoopManager.lastLapTime
    );
  }

  private resolveTraffic(fixedDt: number, closing: boolean) {
    this.collisionSubsystem.checkCarToCarCollisions(
      fixedDt,
      this.physics,
      this.carModel,
      this.careerRaceManager.aiCars,
      this.rivalPhysics,
      this.rivalCarModel ?? undefined,
      this.isMultiplayer,
      this.isControlsLocked,
      this.isFreePractice,
      this.particles,
      closing ? undefined : this.audio,
      (amt) => this.cameraSystem.addTrauma(amt),
      (car) => (closing && car.isPlayer) || this.isVehicleInPitLane(car)
    );
    this.collisionSubsystem.checkAiStaticCollisions(
      this.careerRaceManager.aiCars,
      this.isControlsLocked,
      this.isFreePractice,
      this.particles,
      closing || this.showingImpact ? undefined : this.audio,
      this.wallScuffs,
      this.camera.position
    );
  }

  public isVehicleInPitLane(car: { id: string; physics: VehiclePhysics; isPlayer: boolean; aiRef?: AICarController }): boolean {
    if (car.isPlayer) {
      if (this.pitStop.phase !== 'none' || this.physics.isInPitStop) return true;
    }
    const pz = this.track.pitZone || { minX: -65.0, maxX: 45.0, minZ: -120.0, maxZ: -106.0 };
    const x = car.physics.position.x;
    const z = car.physics.position.z;
    if (x >= (pz.minX - 18.0) && x <= (pz.maxX + 18.0) && z >= (pz.minZ - 0.8) && z <= (pz.maxZ + 6.0)) {
      return true;
    }
    if (car.aiRef) {
      if (car.aiRef.isInPitLane || car.aiRef.isStationaryInBox || car.aiRef.isEnteringPitTransition) return true;
    }
    return false;
  }

  private checkPitStopArea(): void {
    const gate = this.pitStop.evaluateEntryGate(
      this.physics.prevPosition,
      this.physics.position,
      this.physics.yaw,
      this.physics.speed
    );
    this.physics.isInPitStop = gate.isInPitLaneAfterEntryLine || this.pitStop.phase !== 'none';

    if (this.pitStop.phase === 'none' && this.pitStop.cooldownTimer <= 0 && gate.shouldTriggerAutopilot) {
      this.pitStop.startPitEntryAutopilot(this.physics, this.audio);
    }
  }

  public requestPitStop(): void {
    if (this.pitStop.phase !== 'none') return;
    this.pitStop.cooldownTimer = 0;

    const gate = this.pitStop.evaluateEntryGate(
      this.physics.prevPosition,
      this.physics.position,
      this.physics.yaw,
      this.physics.speed
    );

    if (gate.isPastEntryLineBeforeBox && this.physics.speed >= 0) {
      this.pitStop.isBoxNotified = true;
      this.lastBoxRequestTimestamp = performance.now();
      playF1BoxRadioConfirmation();
      this.pitStop.startPitEntryAutopilot(this.physics, this.audio);
    } else {
      // Outside pit limiter line (even on pit entry apron before the line): notify crew so animation triggers right on line crossing
      this.toggleBoxCall();
    }
  }

  private syncCarModel(dt: number, alpha: number = 1.0): void {
    const curX = this.physics.position.x;
    const curY = this.physics.position.y;
    const curZ = this.physics.position.z;
    const prevX = this.physics.prevPosition.x;
    const prevY = this.physics.prevPosition.y;
    const prevZ = this.physics.prevPosition.z;

    const interpX = THREE.MathUtils.lerp(prevX, curX, alpha);
    const interpY = THREE.MathUtils.lerp(prevY, curY, alpha);
    const interpZ = THREE.MathUtils.lerp(prevZ, curZ, alpha);

    let yawDiff = this.physics.yaw - this.physics.prevYaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    const interpYaw = this.physics.prevYaw + yawDiff * alpha;

    const lift = this.pitStop.carElevatedY;
    const road = this.activeCircuit.id !== 'square_apex'
      ? (this.activeCircuit.id === 'monaco' ? Monaco.roadAttitude : roadAttitude)(interpX, interpZ, interpYaw) : undefined;
    const vehicleWorldY = interpY + lift + (this.physics.runoff?.heave ?? 0);
    this.carModel.group.position.set(interpX, vehicleWorldY, interpZ);
    this.carModel.group.rotation.set(
      this.physics.pitch + (road?.pitch ?? 0),
      interpYaw,
      this.physics.roll + (road?.roll ?? 0),
      'YXZ'
    );

    if (this.carModel.contactShadowMesh) {
      anchorShadow(this.carModel.group, this.carModel.contactShadowMesh, interpYaw, this.physics.runoff, true, this.activeCircuit.id === 'monaco');
      if (this.pitStop.carElevatedY > 0.001) {
        (this.carModel.contactShadowMesh.material as THREE.MeshBasicMaterial).opacity = Math.max(
          0.30,
          0.88 - this.pitStop.carElevatedY * 2.2
        );
      } else {
        (this.carModel.contactShadowMesh.material as THREE.MeshBasicMaterial).opacity = 0.92;
      }
    }

    const speedKmh = Math.abs(this.physics.speed) * 3.6;
    this.carModel.setDRS(this.physics.isDrsOpen, dt, speedKmh);
    this.carModel.update(
      this.physics.visualSteerAngle,
      this.physics.wheelRotations,
      this.inputs.brake,
      speedKmh,
      this.physics.damage,
      this.physics.isShifting,
      this.physics.rpm,
      this.physics.wheelSuspensionCompression,
      this.physics.isPunctured,
      this.physics.tireWear,
      dt,
      this.inputs.throttle
    );

    // Directional shadow tracking with 1.2m hysteresis deadzone to prevent invalidating shadow map unnecessarily
    const shadowDistSq =
      (interpX - this.lastShadowCarX) * (interpX - this.lastShadowCarX) +
      (interpZ - this.lastShadowCarZ) * (interpZ - this.lastShadowCarZ);
    if (!this.monacoLight && shadowDistSq > 1.44) {
      this.lastShadowCarX = interpX;
      this.lastShadowCarZ = interpZ;
      this.dirLight.position.set(interpX - 64, road ? road.y + 74 : 36.0, interpZ - 60);
      this.dirLight.target.position.set(interpX + 4, (road?.y ?? 0) + 0.2, interpZ + 4);
      this.dirLight.target.updateMatrixWorld();
      this.dirLight.updateMatrixWorld();
    }
  }

  private updateParticles(dt: number): void {
    const carPos = this.carModel.group.position;
    const groundY = this.activeCircuit.id !== 'square_apex' ? carPos.y - 0.35 - this.pitStop.carElevatedY : 0;
    const yaw = this.physics.yaw;
    const speedKmh = Math.abs(this.physics.speed) * 3.6;

    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    const wFL = this._fourWheelsArray[0];
    const wFR = this._fourWheelsArray[1];
    const wRL = this._fourWheelsArray[2];
    const wRR = this._fourWheelsArray[3];
    this.carModel.getFourWheelWorldPositions(wFL, wFR, wRL, wRR);

    const carForward = MathPool.V0.set(sinY, 0, cosY);
    const carVel = MathPool.V1.set(
      sinY * this.physics.speed + cosY * this.physics.lateralSpeed,
      0,
      cosY * this.physics.speed - sinY * this.physics.lateralSpeed
    );

    const runoff = this.physics.runoff;
    let slips = this.physics.wheelSlipRatios;
    if (this.spray && runoff) {
      this.spray.emit(this.physics, this.particles, dt, true);
      this.carModel.ferrari?.updateSurfaceDust(runoff.wheels, runoff.film);
      if (this.isMultiplayer && this.rivalCarModel) {
        this.spray.emit(this.rivalPhysics, this.particles, dt);
      } else if (!this.isFreePractice) {
        for (const ai of this.careerRaceManager.aiCars) {
          if (!ai.retired && ai.carModel.group.position.distanceToSquared(carPos) < 160 * 160)
            this.spray.emit(ai.physics, this.particles, dt);
        }
      }
      this.spray.step(dt);
      this.track.gravel?.update(carPos);
      for (let i = 0; i < 4; i++) this.asphaltSlip[i] = runoff.wheels[i].loose > 0.5 ? 0 : slips[i];
      slips = this.asphaltSlip;
    }
    this.particles.addFourWheelSkidmarks(this._fourWheelsArray, slips, carForward);

    const isDriftingAtSpeed = this.physics.isDrifting && speedKmh > 10;
    const isBurnout = (this.inputs.throttle > 0.82 && speedKmh < 12 && this.physics.gear === 1) || this.physics.tireWheelspinActive;

    const slipRL = Math.max(slips[2], isDriftingAtSpeed ? 0.75 : isBurnout ? 0.95 : 0);
    const slipRR = Math.max(slips[3], isDriftingAtSpeed ? 0.75 : isBurnout ? 0.95 : 0);

    if (runoff?.wheels[2].loose) this.particles.breakTireSmokeTrail(2);
    else this.particles.emitContinuousTireSmoke(2, wRL, slipRL, carVel, speedKmh, isBurnout, dt);
    if (runoff?.wheels[3].loose) this.particles.breakTireSmokeTrail(3);
    else this.particles.emitContinuousTireSmoke(3, wRR, slipRR, carVel, speedKmh, isBurnout, dt);

    if (this.physics.isDrifting && speedKmh > 18) {
      if (slips[0] > 0.22) this.particles.emitContinuousTireSmoke(0, wFL, slips[0] * 0.85, carVel, speedKmh, false, dt);
      else this.particles.breakTireSmokeTrail(0);
      if (slips[1] > 0.22) this.particles.emitContinuousTireSmoke(1, wFR, slips[1] * 0.85, carVel, speedKmh, false, dt);
      else this.particles.breakTireSmokeTrail(1);
    } else {
      this.particles.breakTireSmokeTrail(0);
      this.particles.breakTireSmokeTrail(1);
    }

    if (this.physics.hasAnyPuncture && speedKmh > 2.0) {
      if (this.physics.isPunctured[0] && !runoff?.wheels[0].loose) {
        this.particles.emitContinuousScrapeSparks(wFL, MathPool.UP, carVel, dt, 0.75);
        if (Math.random() < 0.25) this.particles.emitTireSmoke(wFL, 1, 0.45, carVel);
      }
      if (this.physics.isPunctured[1] && !runoff?.wheels[1].loose) {
        this.particles.emitContinuousScrapeSparks(wFR, MathPool.UP, carVel, dt, 0.75);
        if (Math.random() < 0.25) this.particles.emitTireSmoke(wFR, 1, 0.45, carVel);
      }
      if (this.physics.isPunctured[2] && !runoff?.wheels[2].loose) {
        this.particles.emitContinuousScrapeSparks(wRL, MathPool.UP, carVel, dt, 0.75);
        if (Math.random() < 0.25) this.particles.emitTireSmoke(wRL, 1, 0.45, carVel);
      }
      if (this.physics.isPunctured[3] && !runoff?.wheels[3].loose) {
        this.particles.emitContinuousScrapeSparks(wRR, MathPool.UP, carVel, dt, 0.75);
        if (Math.random() < 0.25) this.particles.emitTireSmoke(wRR, 1, 0.45, carVel);
      }
    }

    if (this.physics.damage.engineHealth < 45) {
      const engineCover = MathPool.V2.set(
        carPos.x - sinY * 0.88,
        carPos.y + 0.49,
        carPos.z - cosY * 0.88
      );
      this.particles.emitEngineDamageSmoke(engineCover, this.physics.damage.engineHealth, carVel, dt);
    }

    const coolantLeak = this.physics.damage.coolantLeakIntensity ?? 0;
    if (coolantLeak > 0.12 && Math.random() < 0.28 + coolantLeak * 0.45) {
      const sideSign = this.physics.damage.suspensionLeft < this.physics.damage.suspensionRight ? -1 : 1;
      const sidepodPos = MathPool.V2.set(
        carPos.x + cosY * (0.58 * sideSign) - sinY * 0.2,
        carPos.y + 0.42,
        carPos.z - sinY * (0.58 * sideSign) - cosY * 0.2
      );
      this.particles.emitCoolantSteam(sidepodPos, coolantLeak, carVel);
    }

    const oilLeak = this.physics.damage.oilLeakIntensity ?? 0;
    if (oilLeak > 0.15 && Math.random() < 0.24 + oilLeak * 0.45) {
      const rearCoverPos = MathPool.V3.set(
        carPos.x - sinY * 1.15,
        carPos.y + 0.36,
        carPos.z - cosY * 1.15
      );
      this.particles.emitOilLeakSmoke(rearCoverPos, oilLeak, carVel);
    }

    const contact = runoff?.loose ? 0 : plankContact(speedKmh, this.physics.wheelSuspensionCompression, carPos.x, carPos.z);
    const rearDirVec = MathPool.V6.set(-sinY, 0, -cosY);
    if (contact > 0 && !this.physics.isInPitStop) {
      const plank = MathPool.V3.set(carPos.x - sinY * 1.39, groundY + 0.015, carPos.z - cosY * 1.39);
      this.particles.emitUnderbodyTitaniumSparks(plank, rearDirVec, carVel, dt, contact);
    }

    // --- Hanging / Dragging Damaged Elements: Front Wing, Rear Wing, Broken Suspension & Crushed Floor Sparks ---
    const dragL = this.carModel.frontWingDragIntensity.left;
    const dragR = this.carModel.frontWingDragIntensity.right;
    this.physics.damage.frontWingLeftDragging = dragL > 0.04 && !this.physics.damage.frontWingLeftDetached;
    this.physics.damage.frontWingRightDragging = dragR > 0.04 && !this.physics.damage.frontWingRightDetached;

    let maxAnyGroundDrag = 0;

    if ((dragL > 0.04 || dragR > 0.04) && speedKmh > 6) {
      const leftTip = MathPool.V4;
      const rightTip = MathPool.V5;
      this.carModel.getFrontWingScrapeWorldPositions(leftTip, rightTip, this.particles.elevationAt);

      if (dragL > 0.04 && leftTip.y > -100) {
        const sparkIntensity = Math.max(0.45, dragL);
        this.particles.emitGroundDragSparks(leftTip, rearDirVec, carVel, dt, sparkIntensity);
        if (Math.random() < dragL * 0.14) {
          this.particles.emitCarbonDebrisBurst(leftTip, MathPool.UP, carVel, 1);
        }
        const wearL = stepWingTetherWear(this.physics.damage.frontWingLeftTetherHealth, dragL, speedKmh, dt);
        this.physics.damage.frontWingLeftTetherHealth = wearL.nextTetherHealth;
        if (wearL.severed) {
          this.physics.damage.frontWingLeftDetached = true;
          this.physics.damage.frontWingLeftDragging = false;
          this.audio.triggerCrash(12, 'carbon_f1', 'FW_L');
          this.cameraSystem.addTrauma(0.28);
        }
        maxAnyGroundDrag = Math.max(maxAnyGroundDrag, dragL);
      }
      if (dragR > 0.04 && rightTip.y > -100) {
        const sparkIntensity = Math.max(0.45, dragR);
        this.particles.emitGroundDragSparks(rightTip, rearDirVec, carVel, dt, sparkIntensity);
        if (Math.random() < dragR * 0.14) {
          this.particles.emitCarbonDebrisBurst(rightTip, MathPool.UP, carVel, 1);
        }
        const wearR = stepWingTetherWear(this.physics.damage.frontWingRightTetherHealth, dragR, speedKmh, dt);
        this.physics.damage.frontWingRightTetherHealth = wearR.nextTetherHealth;
        if (wearR.severed) {
          this.physics.damage.frontWingRightDetached = true;
          this.physics.damage.frontWingRightDragging = false;
          this.audio.triggerCrash(12, 'carbon_f1', 'FW_R');
          this.cameraSystem.addTrauma(0.28);
        }
        maxAnyGroundDrag = Math.max(maxAnyGroundDrag, dragR);
      }
    }

    const rwDragL = this.carModel.rearWingDragIntensity.left;
    const rwDragR = this.carModel.rearWingDragIntensity.right;
    if ((rwDragL > 0.04 || rwDragR > 0.04) && speedKmh > 6) {
      const rwLeft = MathPool.V4;
      const rwRight = MathPool.V5;
      this.carModel.getRearWingScrapeWorldPositions(rwLeft, rwRight, this.particles.elevationAt);
      if (rwDragL > 0.04 && rwLeft.y > -100) {
        this.particles.emitGroundDragSparks(rwLeft, rearDirVec, carVel, dt, Math.max(0.45, rwDragL));
        if (Math.random() < rwDragL * 0.10) {
          this.particles.emitCarbonDebrisBurst(rwLeft, MathPool.UP, carVel, 1);
        }
        maxAnyGroundDrag = Math.max(maxAnyGroundDrag, rwDragL);
      }
      if (rwDragR > 0.04 && rwRight.y > -100) {
        this.particles.emitGroundDragSparks(rwRight, rearDirVec, carVel, dt, Math.max(0.45, rwDragR));
        if (Math.random() < rwDragR * 0.10) {
          this.particles.emitCarbonDebrisBurst(rwRight, MathPool.UP, carVel, 1);
        }
        maxAnyGroundDrag = Math.max(maxAnyGroundDrag, rwDragR);
      }
    }

    if (speedKmh > 8) {
      const cambers = [
        this.physics.damage.suspensionCamberFL || 0,
        this.physics.damage.suspensionCamberFR || 0,
        this.physics.damage.suspensionCamberRL || 0,
        this.physics.damage.suspensionCamberRR || 0,
      ];
      for (let w = 0; w < 4; w++) {
        if (isWheelTetherTriggered(cambers[w])) {
          const cornerScrape = MathPool.V2.copy(this._fourWheelsArray[w]);
          cornerScrape.y = groundY + 0.04;
          const cornerDrag = Math.min(1.0, Math.max(0.45, speedKmh / 100.0));
          this.particles.emitGroundDragSparks(cornerScrape, rearDirVec, carVel, dt, cornerDrag);
          maxAnyGroundDrag = Math.max(maxAnyGroundDrag, cornerDrag);
        }
      }

      if (speedKmh > 12 && (this.physics.damage.frontCrumple > 0.45 || this.physics.damage.rearCrumple > 0.45)) {
        const floorSpeedFactor = Math.min(1.0, Math.max(0.35, speedKmh / 110.0));
        if (this.physics.damage.frontCrumple > 0.45) {
          const frontFloorPos = MathPool.V2.set(carPos.x + sinY * 1.45, groundY + 0.03, carPos.z + cosY * 1.45);
          const fDrag = Math.min(1.0, (this.physics.damage.frontCrumple - 0.3) * floorSpeedFactor);
          this.particles.emitGroundDragSparks(frontFloorPos, rearDirVec, carVel, dt, fDrag);
          maxAnyGroundDrag = Math.max(maxAnyGroundDrag, fDrag);
        }
        if (this.physics.damage.rearCrumple > 0.45) {
          const rearFloorPos = MathPool.V3.set(carPos.x - sinY * 1.45, groundY + 0.03, carPos.z - cosY * 1.45);
          const rDrag = Math.min(1.0, (this.physics.damage.rearCrumple - 0.3) * floorSpeedFactor);
          this.particles.emitGroundDragSparks(rearFloorPos, rearDirVec, carVel, dt, rDrag);
          maxAnyGroundDrag = Math.max(maxAnyGroundDrag, rDrag);
        }
      }
    }

    if (maxAnyGroundDrag > this.collisionSubsystem.currentScrapeIntensity) {
      this.audio.updateScrape(maxAnyGroundDrag * 0.85, speedKmh, 'concrete_armco');
    }

    // Update persistent rigid-body detached car parts & tire puncture hazards calibrated to circuit tarmac Y
    this.debrisSystem.update(dt, this.collisionSubsystem, this.particles, this.audio, this.particles.elevationAt ?? groundY);
    if (!this.careerRaceManager.safety.handover) this.debrisSystem.checkVehicleTireHazards(this.physics, this._fourWheelsArray, this.particles, this.audio);

    this.particles.update(dt, carPos, carForward, carVel);

    // Aerodynamic Wingtip Condensation Streamer Ribbons
    const leftWingtip = MathPool.V4;
    const rightWingtip = MathPool.V5;
    const rearDir = MathPool.V6;
    this.carModel.getWingtipWorldPositions(leftWingtip, rightWingtip, rearDir);
    this.particles.updateWingtipVortices(leftWingtip, rightWingtip, rearDir, speedKmh, dt);
  }

  private dispatchTelemetry(speedMs: number): void {
    const t = this._telemetryPayload;
    t.circuitId = this.activeCircuit.id;
    t.speedKmh = Math.round(speedMs * 3.6);
    t.rpm = Math.round(this.physics.rpm);
    t.engineTemp = Math.round(this.physics.engineTemp);
    t.gear = this.physics.gear;
    t.health = Math.round(this.physics.damage.overallHealth);
    t.engineHealth = Math.round(this.physics.damage.engineHealth);
    t.suspLeft = Math.round(this.physics.damage.suspensionLeft);
    t.suspRight = Math.round(this.physics.damage.suspensionRight);
    const finished = !this.isFreePractice && !this.isMultiplayer && this.careerRaceManager.playerDone;
    const classified = finished ? this.careerRaceManager.leaderboard.find(e => e.isPlayer) : undefined;
    t.lapTime = classified?.currentLapTime ?? this.currentLapTime;
    t.bestLap = this.raceLoopManager.bestLapTime;
    t.lapCount = classified?.currentLap ?? this.raceLoopManager.lapCount;
    t.isDrifting = this.physics.isDrifting;
    t.isInPit = this.pitStop.phase !== 'none' || this.physics.isInPitStop;
    t.pitProgress = this.pitStop.phase !== 'none' ? this.pitStop.repairProgress : this.physics.pitRepairProgress;
    t.pitPhase = this.pitStop.phase;
    t.pitTimeRemaining = Math.max(0, this.pitStop.totalDuration - this.pitStop.elapsedTime);
    t.pitTotalTime = this.pitStop.totalDuration;
    t.radioMessage = this.pitStop.radioMessage;
    t.isPreparedPitStop = this.pitStop.isPreparedPitStop;
    t.isBoxRequested = this.pitStop.isBoxNotified;
    t.isGreenLightExit = this.pitStop.greenLightAlertTimer > 0;
    t.broadcastCamName = this.pitStop.broadcastCamName;
    t.isMuted = this.audio.getMuted();
    t.isEngineSoundOn = this.audio.isEngineSoundOn();
    t.audioLayers = this.audio.getLayersState();
    t.audioSoloLayer = this.audio.getSoloLayer();
    t.cameraMode = this.cameraSystem.cameraMode;
    t.cameraDistance = this.cameraSystem.cameraDistance;
    t.carName = this.carModel.currentModelName;
    t.isCustomCar = this.carModel.isCustomModel;
    t.crewName = this.pitStop.currentCrewName;
    t.isCustomCrew = this.pitStop.isCustomCrew;
    t.carX = this.physics.position.x;
    t.carZ = this.physics.position.z;
    t.carYaw = this.physics.yaw;
    t.tireCompound = this.physics.tireCompound;
    t.nextPitTireCompound = this.pitStop.nextTireCompound;
    for (let i = 0; i < 4; i++) {
      t.tireWear[i] = this.physics.tireWear[i];
      t.isPunctured[i] = this.physics.isPunctured[i];
      t.wheelEffectiveGrip[i] = this.physics.wheelEffectiveGrip[i];
      t.wheelGripIndex[i] = this.physics.wheelGripIndex[i];
      t.tireFlatSpot[i] = this.physics.tireFlatSpot[i];
    }
    t.isTireCliffActive = this.physics.isTireCliffActive;
    t.tireWheelspinActive = this.physics.tireWheelspinActive;
    t.hasAnyPuncture = this.physics.hasAnyPuncture;
    t.isDrsAvailable = this.physics.isDrsAvailable;
    t.isDrsOpen = this.physics.isDrsOpen;
    t.isBoxRequested = this.pitStop.isBoxNotified;
    t.dynamicMaxSpeedKmh = Math.round(this.physics.dynamicMaxSpeedKmh);
    t.isDamageLimiterActive = this.physics.isDamageLimiterActive;
    t.structuralIntegrity = this.physics.structuralIntegrity;
    t.isTotaled = !!this.physics.damage.isTotaled;
    t.dnfReason = this.physics.damage.dnfReason ?? null;
    t.coolantLeakIntensity = this.physics.damage.coolantLeakIntensity ?? 0;
    t.oilLeakIntensity = this.physics.damage.oilLeakIntensity ?? 0;
    t.graphicsQuality = this.qualityManager.getPreset();
    t.isFreePractice = this.isFreePractice;
    t.careerResultsFinal = !this.isFreePractice && !this.isMultiplayer && this.careerRaceManager.isRaceFinished;
    t.careerLeaderboard = this.isFreePractice||this.isMultiplayer ? undefined : this.careerRaceManager.leaderboard;
    t.careerConfig = this.isFreePractice ? undefined : this.careerRaceManager.config;
    t.safety = this.careerRaceManager.safety.snapshot();
    if (this.operations?.impact.active) {
      t.safety = { impact: true, phase: 'deploy', remaining: 0,
        cleanup: false, warning: '', gap: 0 };
    } else if (t.safety) {
      const sc = this.careerRaceManager.safety;
      // The recovery prompt is tied to race time, including if the director
      // has fallen back to the player's own camera.
      t.safety.handover = sc.formation.has(null) ? sc.handover : 0;
    }
    t.penaltySeconds = this.totalPenaltySeconds;
    t.penaltyAlert = this.penaltyAlert ? { ...this.penaltyAlert } : null;

    this.track.updatePitDisplay?.(t);
    if (this.onTelemetryUpdate) {
      this.onTelemetryUpdate(t);
    }
    for (let i = 0; i < this._telemetrySubscribers.length; i++) {
      this._telemetrySubscribers[i](t);
    }
  }

  public setGraphicsQuality(preset: GraphicsQualityPreset): void {
    this.qualityManager.setPreset(preset);
  }

  public getGraphicsQuality(): GraphicsQualityPreset {
    return this.qualityManager.getPreset();
  }

  public subscribeTelemetry(listener: (data: GameTelemetry) => void): () => void {
    this._telemetrySubscribers.push(listener);
    return () => {
      const idx = this._telemetrySubscribers.indexOf(listener);
      if (idx !== -1) this._telemetrySubscribers.splice(idx, 1);
    };
  }

  public getTelemetry(): GameTelemetry {
    return this._telemetryPayload;
  }

  public setInputs(inputs: CarInputs): void {
    this.inputs = inputs;
  }

  public toggleDRS(): boolean {
    const blocked = hasDrsBlockingDamageOrState({
      hasAnyPuncture: this.physics.hasAnyPuncture,
      drsFlapBroken: this.physics.damage.drsFlapBroken,
      rearWingLeftDetached: this.physics.damage.rearWingLeftDetached,
      rearWingRightDetached: this.physics.damage.rearWingRightDetached,
      isTotaled: Boolean(this.physics.damage.isTotaled),
      isInPitStop: this.physics.isInPitStop,
      isManagedPitSequence: this.pitStop.phase !== 'none' || this.physics.isManagedPitSequence,
      isControlsLocked: this.isControlsLocked,
    });
    const canUseDrs = !blocked && (this.physics.isDrsAvailable || ((this.isFreePractice || this.isMultiplayer) && !this.activeCircuit?.drsZones?.length));
    this.physics.isDrsAvailable = canUseDrs;

    const toggled = toggleManualDrsInput(Boolean(this.inputs.drs), canUseDrs, this.inputs.brake);
    this.inputs.drs = toggled.nextInputDrs;
    this.physics.isDrsOpen = toggled.isDrsOpen;
    this.dispatchTelemetry(Math.abs(this.physics.speed));
    return this.physics.isDrsOpen;
  }

  public setPaused(paused: boolean): void {
    this.isPaused = paused;
    this.physicsAccumulator = 0;
    if (paused) {
      this.inputs.throttle = 0;
      this.inputs.brake = 0;
      this.inputs.steering = 0;
      this.inputs.handbrake = false;
      this.inputs.drs = false;
    }
  }

  public setCameraMode(mode: CameraViewMode): void {
    this.cameraSystem.setCameraMode(mode);
  }

  public setCameraDistance(distance: CameraDistanceMode): void {
    this.cameraSystem.setCameraDistance(distance);
  }

  public nextCameraDistance(): CameraDistanceMode {
    return this.cameraSystem.nextCameraDistance();
  }

  public nextCameraMode(): CameraViewMode {
    return this.cameraSystem.nextCameraMode();
  }

  public get showingImpact() {
    return !!this.operations?.impact.active;
  }

  public chooseCrashRecovery(repair: boolean) {
    if (this.isPaused || this.showingImpact || (!repair && this.physics.damage.isTotaled)) return;
    this.careerRaceManager.safety.chooseRepair(repair);
  }

  public repairCar(): void {
    if (this.showingImpact || this.careerRaceManager.safety.handover) return;
    this.physics.repairFull();
    this.audio.triggerPitChime();
  }

  public resetCarToTrack(): void {
    if (this.showingImpact || this.careerRaceManager.safety.handover) return;
    const pose = this.activeCircuit.gridSlots.player;
    this.physics.reset(pose.x, pose.z, pose.yaw);
    this.carModel.repairWingVisuals();
    this.debrisSystem.clear();
    this.wallScuffs.clear();
    this.cameraSystem.resetToPose(pose.x, 0.35, pose.z, pose.yaw);
    this.audio.triggerPitChime();
    if (this.track?.resetDynamicProps) {
      this.track.resetDynamicProps();
    }
  }

  public toggleAudio(): boolean {
    return this.audio.toggleMute();
  }

  public toggleEngineSound(): boolean {
    return this.audio.toggleEngineSound();
  }

  public setEngineSoundEnabled(enabled: boolean): void {
    this.audio.setEngineSoundEnabled(enabled);
  }

  public isEngineSoundOn(): boolean {
    return this.audio.isEngineSoundOn();
  }

  public resumeAudio(): void {
    this.audio.resume();
  }

  public pauseAudio(): void {
    this.audio.pause();
  }

  public getAudioLayersState(): EngineAudioLayersState {
    return this.audio.getLayersState();
  }

  public setAudioSoloLayer(layer: keyof EngineAudioLayersState | 'all' | 'none'): void {
    this.audio.setSoloLayer(layer);
  }

  public toggleAudioLayer(layer: keyof EngineAudioLayersState): void {
    this.audio.toggleLayer(layer);
  }

  public getAudioSoloLayer(): keyof EngineAudioLayersState | 'all' | 'none' {
    return this.audio.getSoloLayer();
  }

  public async loadCustomCar(file: File): Promise<{ success: boolean; name: string; error?: string }> {
    return this.carModel.loadCustomModel(file);
  }

  public restoreDefaultCar(): void {
    this.carModel.restoreDefaultModel();
  }

  public async loadCustomCrew(file: File): Promise<{ success: boolean; name: string; error?: string }> {
    return this.pitStop.loadCustomCrewModel(file);
  }

  public restoreDefaultCrew(): void {
    this.pitStop.restoreDefaultCrew();
  }

  public setTireCompound(compound: TireCompoundType): void {
    this.physics.setTireCompound(compound);
    this.pitStop.nextTireCompound = compound;
    this.pitStop.updateSpareTireVisuals(compound);
    this.carModel.setTireCompoundVisuals(compound);
  }

  public setNextPitTireCompound(compound: TireCompoundType): void {
    this.pitStop.setNextTireCompound(compound);
  }

  public toggleBoxCall(): boolean {
    if (this.pitStop.phase !== 'none') return false;
    this.pitStop.isBoxNotified = !this.pitStop.isBoxNotified;
    if (this.pitStop.isBoxNotified) {
      this.lastBoxRequestTimestamp = performance.now();
      playF1BoxRadioConfirmation();
    }
    this.dispatchTelemetry(Math.abs(this.physics.speed));
    return this.pitStop.isBoxNotified;
  }

  public isBoxRequested(): boolean {
    return this.pitStop.isBoxNotified;
  }

  public repairTires(): void {
    this.physics.repairTires();
    this.carModel.setTireCompoundVisuals(this.physics.tireCompound);
  }

  public startCinematicPresentation(
    livery?: CustomLiverySettings,
    onFinished?: () => void
  ): void {
    this.isCinematicPlaying = true;
    this.physics.speed = 0;
    this.inputs.handbrake = true;
    this.inputs.throttle = 0;
    this.inputs.brake = 1;

    // Reset car position on official starting grid slot
    const pPose = this.activeCircuit.gridSlots.player;
    this.physics.reset(pPose.x, pPose.z, pPose.yaw);
    this.carModel.group.position.set(pPose.x, 0.45, pPose.z);
    this.carModel.group.rotation.set(0, pPose.yaw, 0);

    if (livery) {
      this.updatePlayerLivery(livery);
    }

    this.cinematicDirector.start(this.carModel.group.position, livery, () => {
      this.isCinematicPlaying = false;
      this.inputs.handbrake = false;
      this.inputs.brake = 0;
      if (onFinished) onFinished();
    });
  }

  public skipCinematic(): void {
    if (this.isCinematicPlaying) {
      this.cinematicDirector.skip();
    }
  }

  public startPilotPresentation(
    circuitId: CircuitId,
    livery?: CustomLiverySettings,
    onFinished?: () => void
  ): void {
    this.isPilotPresentationPlaying = true;
    this.isCinematicPlaying = false;
    this.audio.pause();
    this.physics.speed = 0;
    this.inputs.handbrake = true;
    this.inputs.throttle = 0;
    this.inputs.brake = 1;

    // Reset car position on official starting grid slot
    const pPose = this.activeCircuit.gridSlots.player;
    this.physics.reset(pPose.x, pPose.z, pPose.yaw);
    this.carModel.group.position.set(pPose.x, 0.45, pPose.z);
    this.carModel.group.rotation.set(0, pPose.yaw, 0);

    if (livery) {
      this.updatePlayerLivery(livery);
    }

    this.pilotWalkManager.activate(livery, () => {
      this.isPilotPresentationPlaying = false;
      this.pilotWalkManager.deactivate();
      this.inputs.handbrake = false;
      this.inputs.brake = 0;
      if (onFinished) onFinished();
    });
  }

  public skipPilotPresentation(): void {
    if (this.isPilotPresentationPlaying) {
      this.isPilotPresentationPlaying = false;
      this.pilotWalkManager.deactivate();
      this.inputs.handbrake = false;
      this.inputs.brake = 0;
    }
  }

  public setPilotCameraPreset(preset: PilotCameraPreset): void {
    this.pilotWalkManager.setCameraPreset(preset);
  }

  public setPilotPaused(paused: boolean): void {
    this.pilotWalkManager.setPaused(paused);
  }

  public setPilotPlaybackTime(timeSec: number): void {
    this.pilotWalkManager.setAudioTime(timeSec);
  }

  public async loadCustomPilotModel(file: File): Promise<boolean> {
    return this.pilotWalkManager.loadCustomGlbFile(file);
  }

  public updatePlayerLivery(settings: CustomLiverySettings): void {
    const teamConfig = liverySettingsToTeamConfig(settings);
    this.carModel.setLivery(teamConfig);
    this.pitStop.setCrewLivery(settings);
    this.particles.setLiveryColor(settings.primaryColor);
    this.wallScuffs.setLiveryColor(settings.accentColor || settings.primaryColor);
  }

  public setCircuit(circuitId: CircuitId): void {
    if (this.activeCircuit && this.activeCircuit.id === circuitId) return;
    const newCircuit = getCircuit(circuitId);
    this.activeCircuit = newCircuit;

    if (this.track) {
      this.scene.remove(this.track.group);
      if (this.track.dispose) {
        this.track.dispose();
      }
    }

    this.track = newCircuit.createTrackBuilder();
    this.collisionSubsystem.buildObstacleSpatialGrid(this.track);
    this.scene.add(this.track.group);

    this.careerRaceManager.setCircuit(newCircuit);
    this.raceLoopManager.setCircuit(newCircuit);
    this.pitStop.configureForCircuit(newCircuit.id);

    const pPose = newCircuit.gridSlots.player;
    this.physics.reset(pPose.x, pPose.z, pPose.yaw);
    this.carModel.repairWingVisuals();
    this.debrisSystem.clear();
    this.wallScuffs.clear();
    this.syncCarModel(0.016);
    this.cameraSystem.resetToPose(pPose.x, 0.35, pPose.z, pPose.yaw);

    this.applyCircuitAtmosphere(newCircuit.id);
    this.telemetryTimer = 0.05;

    try {
      this.renderer.compile(this.scene, this.camera);
    } catch {}
  }

  private loadBarcelonaHdrEnvironment(): Promise<THREE.WebGLRenderTarget | null> {
    if (this.barcelonaHdrEnvironmentTarget) return Promise.resolve(this.barcelonaHdrEnvironmentTarget);
    if (this.barcelonaHdrEnvironmentPromise) return this.barcelonaHdrEnvironmentPromise;

    const load = (async (): Promise<THREE.WebGLRenderTarget | null> => {
      let source: THREE.DataTexture | null = null;
      try {
        source = await new HDRLoader().loadAsync('/environments/c3-kloofendal_48d_partly_cloudy_puresky_2k.hdr');
        if (this.isDisposed) return null;

        source.mapping = THREE.EquirectangularReflectionMapping;
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        let target: THREE.WebGLRenderTarget;
        try {
          pmrem.compileEquirectangularShader();
          target = pmrem.fromEquirectangular(source);
        } finally {
          pmrem.dispose();
        }

        if (this.isDisposed) {
          target.dispose();
          return null;
        }
        this.barcelonaHdrEnvironmentTarget = target;
        // Keep the original equirectangular HDR as Barcelona's visible sky; PMREM stays
        // dedicated to image-based lighting and PBR reflections.
        this.barcelonaHdrSkyTexture = source;
        return target;
      } catch (error) {
        if (!this.isDisposed) console.warn('[Barcelona] No se pudo cargar el HDR de Kloofendal; se conserva el entorno de respaldo.', error);
        return null;
      } finally {
        if (source && source !== this.barcelonaHdrSkyTexture) source.dispose();
      }
    })();

    this.barcelonaHdrEnvironmentPromise = load;
    void load.finally(() => {
      if (this.barcelonaHdrEnvironmentPromise === load) this.barcelonaHdrEnvironmentPromise = undefined;
    });
    return load;
  }

  private prepareMonacoView(camera: THREE.Camera, dt: number, free = false): number {
    if (!this.monacoLight || !(this.track instanceof MonacoTrackBuilder)) return 1;
    this.track.updateDetail(camera.position, this.qualityManager.gridDetail, free);
    return this.monacoLight.update(camera, this.carModel.group.position, dt, free);
  }

  public applyCircuitAtmosphere(circuitId: CircuitId): void {
    this.monacoLight?.dispose();
    this.monacoLight = undefined;
    const isBarcelona = circuitId === 'barcelona_catalunya';
    const monaco = circuitId === 'monaco';
    this.physics.monacoRack = this.rivalPhysics.monacoRack = monaco;
    if (this.spray) {
      this.spray.dispose();
      this.particles.clearPlumes();
    }
    const bed = this.track.gravel?.bed;
    this.spray = isBarcelona ? new BarcelonaSpray(bed) : undefined;
    if (this.spray) this.scene.add(this.spray.group);
    this.carModel.ferrari?.setSurfaceDust(isBarcelona);
    this.physics.runoff = isBarcelona ? new BarcelonaRunoff(bed) : undefined;
    this.rivalPhysics.runoff = isBarcelona ? new BarcelonaRunoff(bed) : undefined;
    this.particles.elevationAt = monaco
      ? (x, z) => Monaco.projectTrack(x, z).y
      : isBarcelona ? (x, z) => projectTrack(x, z).y : undefined;
    this.camera.far = monaco ? 3500 : isBarcelona ? 5500 : 1200;
    this.camera.updateProjectionMatrix();

    if (this.dynamicSky) {
      if (isBarcelona || monaco) {
        this.dynamicSky.group.visible = monaco && !this.barcelonaHdrSkyTexture;
        this.scene.background = this.barcelonaHdrSkyTexture ?? null;
        this.scene.backgroundIntensity = 1.0;
      } else {
        this.dynamicSky.group.visible = true;
        this.dynamicSky.setNightMode(false);
        this.scene.background = null;
        this.scene.backgroundIntensity = 1.0;
      }
      if (isBarcelona || monaco) {
        const fallbackEnvMap = this.envMapTexture ?? this.dynamicSky.generateEnvironmentMap(this.renderer, false);
        this.envMapTexture = fallbackEnvMap;
        const barcelonaEnvironment = this.barcelonaHdrEnvironmentTarget?.texture;
        this.scene.environment = barcelonaEnvironment ?? fallbackEnvMap;
        this.scene.environmentIntensity = 0.73;
        void this.loadBarcelonaHdrEnvironment().then((target) => {
          if (this.isDisposed || this.activeCircuit.id !== circuitId) return;
          if (!target) {
            this.dynamicSky.group.visible = true;
            return;
          }
          this.dynamicSky.group.visible = false;
          this.scene.background = this.barcelonaHdrSkyTexture ?? null;
          this.scene.backgroundIntensity = 1.0;
          this.scene.environment = target.texture;
          this.scene.environmentIntensity = 0.73;
        });
      } else {
        const daySunDir = MathPool.V0.set(-68, 35.8, -64).normalize();
        this.dynamicSky.setSunDirection(daySunDir);
        const envMap = this.dynamicSky.generateEnvironmentMap(this.renderer, false);
        this.envMapTexture = envMap;
        this.scene.environment = envMap;
        this.scene.environmentIntensity = 1.15;
      }
    }

    if (this.cinematicOptics) {
      this.cinematicOptics.setNightMode(false);
    }

    if (isBarcelona || monaco) {
      this.scene.fog = monaco ? new THREE.Fog(0xbbd8e6, 125, 1400) : new THREE.Fog(0xb9cbd5, 245, 2500);
      this.hemiLight.color.setHex(0xcbe4ff);
      this.hemiLight.groundColor.setHex(0x958877);
      this.hemiLight.intensity = 0.51;
      this.dirLight.color.setHex(0xfff3dd);
      this.dirLight.intensity = 2.45;
      this.dirLight.position.set(58, 74, -193);
      this.dirLight.target.position.set(126, 0.2, -129);
      const sun = MathPool.V0.set(-68, 73.8, -64).normalize();
      this.particles.setSunDirection(sun);
      this.cinematicOptics.setSunDirection(sun);
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 0.98;
    } else {
      this.scene.fog = new THREE.Fog(0x1a2638, 380, 1250);
      if (this.hemiLight) {
        this.hemiLight.color.setHex(0x52729c); // Sky blue fill
        this.hemiLight.groundColor.setHex(0x2d3a24); // Warm earthy grass bounce
        this.hemiLight.intensity = 0.65;
      }
      if (this.dirLight) {
        this.dirLight.color.setHex(0xffeed6);
        this.dirLight.intensity = 2.6;
        this.dirLight.position.set(-35 - 64, 36.0, -130 - 60);
        this.dirLight.target.position.set(-35 + 4, 0.2, -130 + 4);
        const daySunDir = MathPool.V0.copy(this.dirLight.position).sub(this.dirLight.target.position).normalize();
        if (this.dynamicSky) {
          this.dynamicSky.setSunDirection(daySunDir);
        }
        this.particles.setSunDirection(daySunDir);
        this.cinematicOptics.setSunDirection(daySunDir);
      }
      this.renderer.toneMappingExposure = 1.15;
      if (this.dynamicSky) {
        this.dynamicSky.bakeClouds(this.renderer);
      }
    }

    if (monaco && this.track instanceof MonacoTrackBuilder) {
      this.monacoLight = new MonacoLighting(
        this.track.lightField, this.scene, this.renderer, this.dirLight,
        this.hemiLight, this.skyBounce, this.carModel.group
      );
      this.particles.setSunDirection(SUN);
      this.cinematicOptics.setSunDirection(SUN);
      this.dynamicSky.setSunDirection(SUN);
      this.monacoLight.update(this.camera, this.physics.position, 0);
    }
    if (this.dirLight) {
      this.dirLight.target.updateMatrixWorld();
      this.dirLight.updateMatrixWorld();
    }
  }

  public prewarmGPU(): void {
    this.preparePodium();
    try {
      this.scene.updateMatrixWorld(true);
      if (this.dirLight) {
        this.dirLight.target.updateMatrixWorld();
        this.dirLight.updateMatrixWorld();
      }
      this.renderer.compile(this.scene, this.camera);
      this.operations?.warmup(this.renderer, this.scene, [
        ...this.carModel.prepareImpactAssets(), ...this.particles.impactAssets(),
        ...this.wallScuffs.group.children.slice(0, 1)
      ]);
      this.renderer.render(this.scene, this.camera);
    } catch (e) {
      console.warn('Pre-warm completed with warning:', e);
    }
  }

  private resetRunoffEffects() {
    this.releasePodium();
    this.finishShot = undefined;
    this.ceremonyAge = 0;
    this.gridFlyover = undefined;
    if (this.shot) this.cutTo(null);
    this.audio.silenceRunoff();
    this.impactSound = undefined;
    this.repairVisualsPending = false;
    this.operations?.dispose();
    this.operations = undefined;
    this.pitStop.rivalCrewGroup.visible=true;
    this.debrisSystem.clear();
    if (!this.spray) return;
    this.spray.clear();
    this.track.gravel?.bed.clear();
    this.particles.clearPlumes();
    this.rivalPhysics.runoff?.reset();
  }

  public initCareerRace(laps: RaceLapOption, difficulty: RaceDifficulty, startingCompound: TireCompoundType,
    livery?: CustomLiverySettings, gridSize: GridSize = 6, rivalLevel = 100
  ): void {
    this.resetRunoffEffects();
    this.isMultiplayer = false;
    this.isFreePractice = false;
    this.physics.setTireCompound(startingCompound);
    this.pitStop.setNextTireCompound(startingCompound);
    this.carModel.setTireCompoundVisuals(startingCompound);

    if (livery) {
      this.updatePlayerLivery(livery);
      this.careerRaceManager.playerLivery = livery;
    }

    this.careerRaceManager.config.gridSize = gridSize;
    this.careerRaceManager.rivalLevel = rivalLevel / 100;
    this.careerRaceManager.config.totalLaps = laps;
    this.careerRaceManager.config.difficulty = difficulty;
    this.careerRaceManager.config.startingCompound = startingCompound;
    this.careerRaceManager.config.requiresTwoCompounds = laps >= 20;

    this.careerRaceManager.setCircuit(this.activeCircuit);
    this.careerRaceManager.startRace(this.physics);
    this.finishShot = new FinishShot(this.careerRaceManager.aiCars.length);
    this.pitStop.prepareRivalUniforms(this.careerRaceManager.aiCars);
    sectorAt(this.activeCircuit, 0);
    this.careerRaceManager.safety.debris = this.debrisSystem;
    this.operations=new RaceOperations(this.scene, Math.min(3,gridSize-1));
    this.raceLoopManager.resetRaceState(1);
    this.totalRaceLaps = laps;
    this.totalPenaltySeconds = 0;
    this.penaltyAlert = null;
    this.lastMechanicPenaltyLap = -1;
    this.pitStop.resetRivalMechanics();

    this.isControlsLocked = true;

    const p = this.physics.position;
    const pPose = this.activeCircuit.gridSlots.player;
    this.cameraSystem.resetToPose(p.x, 0.35, p.z, pPose.yaw);
  }

  public initFreePractice(startingCompound: TireCompoundType = 'soft'): void {
    this.resetRunoffEffects();
    this.isFreePractice = true;
    this.isMultiplayer = false;
    this.isControlsLocked = false;
    this.totalPenaltySeconds = 0;
    this.penaltyAlert = null;
    this.lastMechanicPenaltyLap = -1;
    this.pitStop.resetRivalMechanics();

    this.careerRaceManager.dispose();
    this.careerRaceManager.leaderboard = [];

    const pPose = this.activeCircuit.gridSlots.player;
    this.physics.reset(pPose.x, pPose.z, pPose.yaw);
    this.physics.setTireCompound(startingCompound);
    this.pitStop.setNextTireCompound(startingCompound);
    this.carModel.setTireCompoundVisuals(startingCompound);
    this.raceLoopManager.resetRaceState(1);
    this.totalRaceLaps = 999;

    const p = this.physics.position;
    this.cameraSystem.resetToPose(p.x, 0.35, p.z, pPose.yaw);
  }

  public initFreeCamera(): void {
    this.resetRunoffEffects();
    this.isFreeCamera = true;
    this.isFreePractice = true;
    this.isMultiplayer = false;
    this.isControlsLocked = false;
    this.totalPenaltySeconds = 0;
    this.penaltyAlert = null;
    this.lastMechanicPenaltyLap = -1;
    this.pitStop.resetRivalMechanics();

    this.careerRaceManager.dispose();
    this.careerRaceManager.leaderboard = [];

    const pPose = this.activeCircuit.gridSlots.player;
    this.freeCamPos.set(pPose.x, 50, pPose.z - 25);
    this.freeCamYaw = pPose.yaw;
    this.freeCamPitch = -Math.PI / 3;
    this.camera.position.copy(this.freeCamPos);
    this.camera.rotation.set(0, 0, 0);
    this.camera.lookAt(pPose.x, 0, pPose.z);
  }

  public setFreeCameraInput(inputs: { forward: number; right: number; altitude: number }): void {
    this.freeCameraInputs.forward = inputs.forward;
    this.freeCameraInputs.right = inputs.right;
    this.freeCameraInputs.altitude = inputs.altitude;
  }

  public initMultiplayer(playerId: 'p1' | 'p2', laps: number = 3): void {
    this.resetRunoffEffects();
    this.isMultiplayer = true;
    this.isFreePractice = false;
    this.myPlayerId = playerId;
    this.totalRaceLaps = laps;
    this.totalPenaltySeconds = 0;
    this.penaltyAlert = null;
    this.lastMechanicPenaltyLap = -1;
    this.pitStop.resetRivalMechanics();
    this.raceLoopManager.resetRaceState(1);

    this.careerRaceManager.clearAiGrid();
    this.careerRaceManager.leaderboard = [];

    this.ensureRivalCarModel();

    const p1Grid = this.activeCircuit.gridSlots.player;
    const p2Grid = this.activeCircuit.gridSlots.ai(1);

    if (playerId === 'p1') {
      this.physics.reset(p1Grid.x, p1Grid.z, p1Grid.yaw);
      this.rivalPhysics.reset(p2Grid.x, p2Grid.z, p2Grid.yaw);
      this.rivalCarModel!.group.position.set(p2Grid.x, 0.35, p2Grid.z);
      this.rivalCarModel!.group.rotation.set(0, p2Grid.yaw, 0);
      this.rivalInterpolator.reset(p2Grid.x, 0.35, p2Grid.z, p2Grid.yaw);
    } else {
      this.physics.reset(p2Grid.x, p2Grid.z, p2Grid.yaw);
      this.rivalPhysics.reset(p1Grid.x, p1Grid.z, p1Grid.yaw);
      this.rivalCarModel!.group.position.set(p1Grid.x, 0.35, p1Grid.z);
      this.rivalCarModel!.group.rotation.set(0, p1Grid.yaw, 0);
      this.rivalInterpolator.reset(p1Grid.x, 0.35, p1Grid.z, p1Grid.yaw);
    }

    this.isControlsLocked = true;
    const p = this.physics.position;
    this.cameraSystem.resetToPose(p.x, 0.35, p.z, playerId === 'p1' ? p1Grid.yaw : p2Grid.yaw);
  }

  private ensureRivalCarModel(): CarModel {
    if (!this.rivalCarModel) {
      const other = this.carModel.liveryConfig.teamId === 'ferrari' ? TEAMS[1] : TEAMS[0];
      this.rivalCarModel = new CarModel(liverySettingsToTeamConfig(teamSettings(other)), true, this.carAssembly());
      this.rivalCarModel.onPartDetached = (partId, clone, worldPos, worldQuat) => {
        this.debrisSystem.spawnDetachedPart(partId, clone, worldPos, worldQuat, this.rivalPhysics, 'rival');
        const sY = Math.sin(this.rivalPhysics.yaw);
        const cY = Math.cos(this.rivalPhysics.yaw);
        const v = MathPool.V0.set(
          sY * this.rivalPhysics.speed + cY * this.rivalPhysics.lateralSpeed,
          0,
          cY * this.rivalPhysics.speed - sY * this.rivalPhysics.lateralSpeed
        );
        this.particles.emitCarbonFracture(worldPos, MathPool.UP, Math.max(45, Math.abs(this.rivalPhysics.speed) * 3.6), 'carbon_f1', v);
      };
      this.scene.add(this.rivalCarModel.group);
    }
    return this.rivalCarModel;
  }

  public updateRivalCar(telemetry: RivalTelemetryData): void {
    const rival = this.ensureRivalCarModel();
    if (telemetry.driverCode && rival.liveryConfig.driverCode !== telemetry.driverCode) {
      const team = TEAMS.find(t => t.drivers.some(d => d[1] === telemetry.driverCode));
      if (team) {
        rival.setLivery(liverySettingsToTeamConfig(teamSettings(team, team.drivers.findIndex(d => d[1] === telemetry.driverCode))));
        this.pitStop.setAdjacentCrew(team);
      }
    }
    this.rivalTelemetry = telemetry;
    this.rivalLapCount = telemetry.lapCount;
    this.rivalCurrentSector = telemetry.currentSector;
    this.rivalSpeedKmh = telemetry.speedKmh;

    this.rivalInterpolator.pushSnapshot(telemetry);
  }

  public updateRivalCarInterpolation(dt: number): void {
    if (!this.rivalCarModel) return;
    const interp = this.rivalInterpolator.sample(dt);

    this.rivalPhysics.position.x = interp.x;
    this.rivalPhysics.position.y = interp.y;
    this.rivalPhysics.position.z = interp.z;
    this.rivalPhysics.yaw = interp.yaw;
    this.rivalPhysics.pitch = 0;
    this.rivalPhysics.roll = interp.roll;
    this.rivalPhysics.speed = interp.speed;
    this.rivalPhysics.steerAngle = interp.steerAngle;
    this.rivalPhysics.slipRatio = interp.slipRatio;

    if (this.rivalTelemetry) {
      this.audio.updateRival(this.rivalPhysics.position, this.physics.position, this.physics.yaw,
        interp.rpm, interp.gear, interp.speed, dt);
    }
    this.rivalPhysics.runoff?.sample(this.rivalPhysics, dt, 0);
    const rivalWorldY = interp.y + (this.rivalPhysics.runoff?.heave ?? 0);
    this.rivalCarModel.group.position.set(interp.x, rivalWorldY, interp.z);
    const road = this.activeCircuit.id !== 'square_apex'
      ? (this.activeCircuit.id === 'monaco' ? Monaco.roadAttitude : roadAttitude)(interp.x, interp.z, interp.yaw) : undefined;
    this.rivalCarModel.group.rotation.set(road?.pitch ?? 0, interp.yaw, interp.roll + (road?.roll ?? 0), road ? 'YXZ' : 'XYZ');
    if (this.rivalCarModel.contactShadowMesh) {
      anchorShadow(this.rivalCarModel.group, this.rivalCarModel.contactShadowMesh, interp.yaw, this.rivalPhysics.runoff, true, this.activeCircuit.id === 'monaco');
    }

    if (interp.damage) {
      this.rivalPhysics.damage.overallHealth = interp.damage.overallHealth ?? 100;
      this.rivalPhysics.damage.engineHealth = interp.damage.engineHealth ?? 100;
      this.rivalPhysics.damage.frontCrumple = interp.damage.frontCrumple ?? 0;
      this.rivalPhysics.damage.rearCrumple = interp.damage.rearCrumple ?? 0;
      this.rivalPhysics.damage.frontWingLeftDamage = interp.damage.frontWingLeftDamage ?? 0;
      this.rivalPhysics.damage.frontWingRightDamage = interp.damage.frontWingRightDamage ?? 0;
      this.rivalPhysics.damage.wingDamageAmount = interp.damage.wingDamageAmount ?? 0;
      this.rivalPhysics.damage.frontWingLeftDetached = !!interp.damage.frontWingLeftDetached;
      this.rivalPhysics.damage.frontWingRightDetached = !!interp.damage.frontWingRightDetached;
      this.rivalPhysics.damage.rearWingLeftDetached = !!interp.damage.rearWingLeftDetached;
      this.rivalPhysics.damage.rearWingRightDetached = !!interp.damage.rearWingRightDetached;
      this.rivalPhysics.damage.drsFlapBroken = !!interp.damage.drsFlapBroken;
      this.rivalPhysics.damage.wingLoose = !!interp.damage.wingLoose;
      this.rivalPhysics.damage.frontWingLeftTetherHealth = interp.damage.frontWingLeftTetherHealth ?? 1.0;
      this.rivalPhysics.damage.frontWingRightTetherHealth = interp.damage.frontWingRightTetherHealth ?? 1.0;
      this.rivalPhysics.damage.suspensionLeft = interp.damage.suspensionLeft ?? 100;
      this.rivalPhysics.damage.suspensionRight = interp.damage.suspensionRight ?? 100;
      this.rivalPhysics.damage.suspensionCamberFL = interp.damage.suspensionCamberFL ?? 0;
      this.rivalPhysics.damage.suspensionCamberFR = interp.damage.suspensionCamberFR ?? 0;
      this.rivalPhysics.damage.suspensionCamberRL = interp.damage.suspensionCamberRL ?? 0;
      this.rivalPhysics.damage.suspensionCamberRR = interp.damage.suspensionCamberRR ?? 0;
      this.rivalPhysics.damage.coolantLeakIntensity = interp.damage.coolantLeakIntensity ?? 0;
      this.rivalPhysics.damage.oilLeakIntensity = interp.damage.oilLeakIntensity ?? 0;
      this.rivalPhysics.damage.isTotaled = !!interp.damage.isTotaled;
      this.rivalPhysics.damage.dnfReason = interp.damage.dnfReason ?? null;
    }

    const wheelSpin = (interp.speed / 0.33);
    const rivalCamDist = this.camera.position.distanceTo(this.rivalCarModel.group.position);
    this.rivalCarModel.update(
      interp.steerAngle,
      [wheelSpin, wheelSpin, wheelSpin, wheelSpin],
      interp.brake,
      interp.speedKmh,
      this.rivalPhysics.damage,
      interp.isShifting,
      interp.rpm,
      interp.damage?.wheelSuspensionCompression,
      interp.damage?.isPunctured,
      interp.damage?.tireWear,
      dt,
      0,
      rivalCamDist
    );

    const rivalCoolant = this.rivalPhysics.damage.coolantLeakIntensity ?? 0;
    const rivalOil = this.rivalPhysics.damage.oilLeakIntensity ?? 0;
    if (rivalCoolant > 0.15 && Math.random() < 0.22 + rivalCoolant * 0.35) {
      const rp = this.rivalCarModel.group.position;
      const sidePos = MathPool.V2.set(rp.x, rp.y + 0.42, rp.z);
      this.particles.emitCoolantSteam(sidePos, rivalCoolant);
    }
    if (rivalOil > 0.15 && Math.random() < 0.22 + rivalOil * 0.35) {
      const rp = this.rivalCarModel.group.position;
      const cosY = Math.cos(interp.yaw);
      const sinY = Math.sin(interp.yaw);
      const rearPos = MathPool.V3.set(rp.x - sinY * 1.15, rp.y + 0.36, rp.z - cosY * 1.15);
      this.particles.emitOilLeakSmoke(rearPos, rivalOil);
    }

    if (interp.slipRatio > 0.18 && !this.rivalPhysics.runoff?.loose) {
      const p = this.rivalCarModel.group.position;
      const yaw = interp.yaw;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);

      const rL = MathPool.V0.set(p.x - cosY * 0.94 - sinY * 1.35, 0.024, p.z + sinY * 0.94 - cosY * 1.35);
      const rR = MathPool.V1.set(p.x + cosY * 0.94 - sinY * 1.35, 0.024, p.z - sinY * 0.94 - cosY * 1.35);
      this.particles.emitTireSmoke(rL, 1, interp.slipRatio);
      this.particles.emitTireSmoke(rR, 1, interp.slipRatio);
      this.particles.addSkidmark(rL, rR, interp.slipRatio);
    }
  }

  public async loadCustomRivalCar(file: File): Promise<{ success: boolean; name: string; error?: string }> {
    return this.ensureRivalCarModel().loadCustomModel(file);
  }

  public restoreDefaultRivalCar(): void {
    if (this.rivalCarModel) {
      this.rivalCarModel.restoreDefaultModel();
    }
  }

  public setControlsLocked(locked: boolean): void {
    this.isControlsLocked = locked;
    if (!locked) {
      this.physics.speed = 0.5;
      this.careerRaceManager.onLightsOut();
    }
  }

  public playStartingBeep(_isHighPitch: boolean = false): void {
    this.audio.triggerPitChime();
  }

  public dispose(): void {
    this.releasePodium();
    this.finishShot = undefined;
    this.onRaceShot = undefined;
    this.monacoLight?.dispose();
    this.spray?.dispose();
    this.isDisposed = true;
    this.isRunning = false;
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    window.removeEventListener('resize', this.onResize);
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = undefined;
    }

    if (this.daySkyTexture) {
      this.daySkyTexture.dispose();
      this.daySkyTexture = undefined;
    }
    if (this.envMapTexture && this.scene.environment === this.envMapTexture) {
      this.scene.environment = null;
    }
    if (this.dynamicSky) {
      this.dynamicSky.dispose();
    } else if (this.envMapTexture) {
      this.envMapTexture.dispose();
    }
    this.envMapTexture = undefined;
    if (this.barcelonaHdrEnvironmentTarget) {
      if (this.scene.environment === this.barcelonaHdrEnvironmentTarget.texture) this.scene.environment = null;
      this.barcelonaHdrEnvironmentTarget.dispose();
      this.barcelonaHdrEnvironmentTarget = undefined;
    }
    if (this.barcelonaHdrSkyTexture) {
      if (this.scene.background === this.barcelonaHdrSkyTexture) this.scene.background = null;
      this.barcelonaHdrSkyTexture.dispose();
      this.barcelonaHdrSkyTexture = undefined;
    }
    if (this.scene.environment && typeof (this.scene.environment as any).dispose === 'function') {
      (this.scene.environment as any).dispose();
      this.scene.environment = null;
    }

    CarModel.clearTireTextureCache();

    if (this.track && typeof this.track.dispose === 'function') {
      this.track.dispose();
    }
    if (this.carModel && typeof this.carModel.dispose === 'function') {
      this.carModel.dispose();
    }
    if (this.rivalCarModel && typeof this.rivalCarModel.dispose === 'function') {
      this.rivalCarModel.dispose();
    }
    if (this.debrisSystem) {
      this.debrisSystem.dispose();
    }
    if (this.wallScuffs) {
      this.wallScuffs.dispose();
    }
    if (this.particles && typeof this.particles.dispose === 'function') {
      this.particles.dispose();
    }
    this.operations?.dispose();
    if (this.pitStop && typeof this.pitStop.dispose === 'function') {
      this.pitStop.dispose();
    }
    if (this.careerRaceManager && typeof this.careerRaceManager.dispose === 'function') {
      this.careerRaceManager.dispose();
    }
    if (this.pilotWalkManager && typeof this.pilotWalkManager.dispose === 'function') {
      this.pilotWalkManager.dispose();
    }
    if (this.speedEffect && typeof this.speedEffect.dispose === 'function') {
      this.speedEffect.dispose();
    }
    if (this.cinematicOptics && typeof this.cinematicOptics.dispose === 'function') {
      this.cinematicOptics.dispose();
    }
    if (this.heatHaze && typeof this.heatHaze.dispose === 'function') {
      this.heatHaze.dispose();
    }
    if (this.audio && typeof this.audio.dispose === 'function') {
      this.audio.dispose();
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.domElement.remove();
    }
  }
}
