/**
 * App.tsx - Apex GT: Square Circuit 3D Racing
 * High performance WebGL 3D racing simulator with realistic damage physics,
 * 1v1 Private Multiplayer Rooms, Host 3D Model Manager, FIA 5-Red-Lights Gantry,
 * synthesized engine audio, dynamic soft lighting and responsive mobile controls.
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { RacingGameEngine, GameTelemetry, CameraDistanceMode, CameraViewMode, GraphicsQualityPreset, EngineAudioLayersState } from './game/RacingGameEngine';
import { FERRARI_NAME, loadFerrari } from './game/models/Ferrari';
import { RaceBroadcast } from './components/RaceBroadcast';
import type { RaceShot } from './game/RacingGameEngine';
import { HUD } from './components/HUD';
import { GamepadControls } from './components/GamepadControls';
import { PauseMenu } from './components/PauseMenu';
import { TouchControls } from './components/TouchControls';
import { StartScreen } from './components/StartScreen';
import { StartingLights } from './components/StartingLights';
import { LoadingScreen } from './components/LoadingScreen';
import { MultiplayerClient, MultiplayerRoomState, RivalTelemetryData } from './game/multiplayer/MultiplayerClient';
import { CarInputs } from './game/physics/VehiclePhysics';
import { X, Upload, CheckCircle2, AlertCircle, RefreshCw, Car, Users, Wrench } from 'lucide-react';

import { TireCompoundType } from './game/physics/TireCompound';
import {
  RaceDifficulty,
  RaceLapOption,
  CustomLiverySettings,
  CareerSeasonState,
  loadSavedLivery,
  saveLivery,
  loadCareerSeason,
  saveCareerSeason,
  scoreRound, type GridSize,
} from './game/career/CareerTypes';
import { CircuitId } from './game/circuits/ICircuit';
import { getCircuit } from './game/circuits/CircuitRegistry';
import { AssetPreloader } from './game/preload/AssetPreloader';
import { CinematicOverlay } from './components/CinematicOverlay';
import { PilotPresentationOverlay } from './components/PilotPresentationOverlay';
import { carLabel, findTeam } from './game/career/Teams';
import { CareerIntroVideo } from './components/CareerIntroVideo';
import { CinematicShotInfo } from './game/camera/CinematicDirector';
import { preloadUiAssets } from './utils/uiAssetPreloader';
import { menuMusic } from './utils/menuMusicManager';

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<RacingGameEngine | null>(null);
  const multiplayerRef = useRef<MultiplayerClient | null>(null);
  const modelFileInputRef = useRef<HTMLInputElement>(null);

  // Graphics Quality Preset State
  const [graphicsQuality, setGraphicsQuality] = useState<GraphicsQualityPreset>(() => {
    try {
      const saved = localStorage.getItem('apex_graphics_quality') as GraphicsQualityPreset;
      if (saved && ['low', 'medium', 'high', 'ultra'].includes(saved)) return saved;
    } catch {}
    return 'high';
  });

  // Custom Livery & Career Season State
  const [customLivery, setCustomLivery] = useState<CustomLiverySettings>(() => loadSavedLivery());
  const scoringSeason = useRef(false);
  const [raceShot, setRaceShot] = useState<RaceShot | null>(null);
  const beforeRound = useRef<CareerSeasonState | null>(null);
  const [careerSeason, setCareerSeason] = useState<CareerSeasonState>(() => loadCareerSeason());
  const [isCinematicActive, setIsCinematicActive] = useState(false);
  const [isCareerVideoActive, setIsCareerVideoActive] = useState(false);
  const [isPilotPresentationActive, setIsPilotPresentationActive] = useState(false);
  const [cinematicShotInfo, setCinematicShotInfo] = useState<CinematicShotInfo | null>(null);

  // Game UI & Start States
  const [hasStarted, setHasStarted] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isStartingLightsActive, setIsStartingLightsActive] = useState(false);
  const [selectedCircuit, setSelectedCircuit] = useState<CircuitId>('square_apex');

  // Phased Navigation & Loading States
  const [menuPhase, setMenuPhase] = useState<'title' | 'dashboard'>('title');
  const [isLoadingRace, setIsLoadingRace] = useState(false);
  const [isFadingOutLoading, setIsFadingOutLoading] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [loadingStageText, setLoadingStageText] = useState('Inicializando motor 3D y renderizador WebGL2...');
  const [pendingRaceConfig, setPendingRaceConfig] = useState<{
    circuitId: CircuitId;
    mode: 'career' | 'practice' | 'multiplayer' | 'free_camera';
    dist: CameraDistanceMode;
    cameraMode: CameraViewMode;
    laps: RaceLapOption | number;
    difficulty: RaceDifficulty;
    startingCompound: TireCompoundType;
    isCareerCinematic?: boolean;
    gridSize?: GridSize;
    rivalLevel?: number;
  } | null>(null);

  const customFilesRef = useRef<{ car1?: File; car2?: File; crew?: File }>({});

  // 1v1 Multiplayer State
  const [isMultiplayer, setIsMultiplayer] = useState(false);
  const [myPlayerId, setMyPlayerId] = useState<'p1' | 'p2' | null>(null);
  const [myPlayerName, setMyPlayerName] = useState('Piloto');
  const [roomState, setRoomState] = useState<MultiplayerRoomState | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [multiplayerError, setMultiplayerError] = useState<string | null>(null);
  const [raceWinner, setRaceWinner] = useState<{ id: string; name: string } | null>(null);
  const [totalRaceLaps, setTotalRaceLaps] = useState(3);
  const [rivalLap, setRivalLap] = useState(1);

  // 3D Model Management
  const [car1Name, setCar1Name] = useState(() => carLabel(customLivery));
  const [car2Name, setCar2Name] = useState('Rival');
  const [crewName, setCrewName] = useState('Pit Crew Apex Scuderia');
  const [showModelModal, setShowModelModal] = useState(false);
  const [uploadTarget, setUploadTarget] = useState<'car1' | 'car2' | 'crew'>('car1');
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [uploadMessage, setUploadMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [telemetry, setTelemetry] = useState<GameTelemetry>({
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
    carName: FERRARI_NAME,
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
    isPreparedPitStop: false,
    dynamicMaxSpeedKmh: 325,
    isDamageLimiterActive: false,
    structuralIntegrity: 1.0,
    isTotaled: false,
    dnfReason: null,
    coolantLeakIntensity: 0,
    oilLeakIntensity: 0,
    penaltySeconds: 0,
    penaltyAlert: null,
  });

  const handleToggleDRS = useCallback(() => {
    if (!engineRef.current) return;
    engineRef.current.toggleDRS();
  }, []);

  const handleToggleBox = useCallback(() => {
    if (!engineRef.current) return;
    engineRef.current.toggleBoxCall();
  }, []);

  const startRaceWithLoadingScreenRef = useRef<
    (config: {
      circuitId: CircuitId;
      mode: 'career' | 'practice' | 'multiplayer' | 'free_camera';
      dist: CameraDistanceMode;
      cameraMode: CameraViewMode;
      laps: RaceLapOption | number;
      difficulty: RaceDifficulty;
      startingCompound: TireCompoundType;
      isCareerCinematic?: boolean;
      gridSize?: GridSize;
      rivalLevel?: number;
    }) => Promise<void>
  >(null!);

  // Multiplayer Client (mounted once, persistent lifecycle)
  const selectedCircuitRef = useRef<CircuitId>(selectedCircuit);
  selectedCircuitRef.current = selectedCircuit;

  const handleRequestPitStop = useCallback(() => {
    engineRef.current?.requestPitStop();
  }, []);

  const handleSelectNextPitTireCompound = useCallback((comp: TireCompoundType) => {
    engineRef.current?.setNextPitTireCompound(comp);
    setTelemetry((prev) => ({ ...prev, nextPitTireCompound: comp }));
  }, []);

  // Initialize UI Preload and Multiplayer Client once on mount
  useEffect(() => {
    preloadUiAssets();
    const client = new MultiplayerClient();
    multiplayerRef.current = client;

    // Client Events
    client.onRoomCreated = (room, pid) => {
      setRoomState(room);
      setMyPlayerId(pid as 'p1');
      setIsConnecting(false);
      setMultiplayerError(null);
    };

    client.onRoomJoined = (room, pid) => {
      setRoomState(room);
      setMyPlayerId(pid as 'p2');
      setIsConnecting(false);
      setMultiplayerError(null);
      if (room.circuitId) {
        setSelectedCircuit(room.circuitId as CircuitId);
        if (engineRef.current) {
          engineRef.current.setCircuit(room.circuitId as CircuitId);
        }
      }
    };

    client.onRoomUpdated = (room) => {
      setRoomState(room);
      if (room.circuitId) {
        setSelectedCircuit(room.circuitId as CircuitId);
        if (engineRef.current) {
          engineRef.current.setCircuit(room.circuitId as CircuitId);
        }
      }
      if (room.car1Name) setCar1Name(room.car1Name);
      if (room.car2Name) setCar2Name(room.car2Name);
      if (room.crewName) setCrewName(room.crewName);
    };

    client.onRaceStarting = (room) => {
      setRoomState(room);
      setRaceWinner(null);
      const cId = (room.circuitId as CircuitId) || selectedCircuitRef.current;
      startRaceWithLoadingScreenRef.current?.({
        circuitId: cId,
        mode: 'multiplayer',
        dist: 'medium',
        cameraMode: 'chase',
        laps: room.laps || 3,
        difficulty: 'medium',
        startingCompound: 'soft',
      });
    };

    client.onRivalTelemetry = (data) => {
      if (engineRef.current) {
        engineRef.current.updateRivalCar(data);
      }
      setRivalLap(data.lapCount);
    };

    client.onRaceWinner = (winnerId, winnerName) => {
      setRaceWinner({ id: winnerId, name: winnerName });
    };

    client.onPlayerLeft = (_pid, room) => {
      setRoomState(room);
      setMultiplayerError('El otro jugador ha abandonado la sala.');
    };

    client.onError = (msg) => {
      setIsConnecting(false);
      setMultiplayerError(msg);
    };

    return () => {
      client.dispose();
      if (engineRef.current) {
        engineRef.current.dispose();
        engineRef.current = null;
      }
      multiplayerRef.current = null;
    };
  }, []);

  // Real-time Ultra-Low Latency Telemetry Broadcast Loop (50 Hz / 20ms)
  useEffect(() => {
    if (!isMultiplayer || !hasStarted) return;

    let seq = 0;
    const interval = setInterval(() => {
      if (!engineRef.current || !multiplayerRef.current?.isConnected) return;
      const eng = engineRef.current;
      const p = eng.physics;

      const cosY = Math.cos(p.yaw);
      const sinY = Math.sin(p.yaw);
      const vx = sinY * p.speed + cosY * p.lateralSpeed;
      const vy = 0;
      const vz = cosY * p.speed - sinY * p.lateralSpeed;

      const data: RivalTelemetryData = {
        driverCode: eng.carModel.liveryConfig.driverCode,
        timestamp: performance.now(),
        seq: ++seq,
        x: Number(p.position.x.toFixed(3)),
        y: Number(p.position.y.toFixed(3)),
        z: Number(p.position.z.toFixed(3)),
        vx: Number(vx.toFixed(3)),
        vy: Number(vy.toFixed(3)),
        vz: Number(vz.toFixed(3)),
        yaw: Number(p.yaw.toFixed(4)),
        yawRate: Number((p.angularVelocity ?? 0).toFixed(4)),
        roll: Number(p.roll.toFixed(4)),
        speed: Number(p.speed.toFixed(3)),
        speedKmh: Math.round(Math.abs(p.speed) * 3.6),
        steerAngle: Number(p.visualSteerAngle.toFixed(4)),
        rpm: Math.round(p.rpm),
        gear: p.gear,
        slipRatio: Number(p.slipRatio.toFixed(3)),
        isDrifting: p.isDrifting,
        brake: Number(eng.inputs.brake.toFixed(2)),
        lapCount: eng.lapCount,
        lapTime: Number(eng.currentLapTime.toFixed(3)),
        currentSector: eng.currentSector,
        isShifting: p.isShifting,
        damage: {
          overallHealth: Math.round(p.damage.overallHealth),
          engineHealth: Math.round(p.damage.engineHealth),
          frontCrumple: Number(p.damage.frontCrumple.toFixed(2)),
          rearCrumple: Number(p.damage.rearCrumple.toFixed(2)),
          frontWingLeftDamage: Number(p.damage.frontWingLeftDamage.toFixed(2)),
          frontWingRightDamage: Number(p.damage.frontWingRightDamage.toFixed(2)),
          wingDamageAmount: Number(p.damage.wingDamageAmount.toFixed(2)),
          frontWingLeftDetached: p.damage.frontWingLeftDetached,
          frontWingRightDetached: p.damage.frontWingRightDetached,
          rearWingLeftDetached: p.damage.rearWingLeftDetached,
          rearWingRightDetached: p.damage.rearWingRightDetached,
          drsFlapBroken: p.damage.drsFlapBroken,
          wingLoose: p.damage.wingLoose,
          frontWingLeftTetherHealth: Number(p.damage.frontWingLeftTetherHealth.toFixed(2)),
          frontWingRightTetherHealth: Number(p.damage.frontWingRightTetherHealth.toFixed(2)),
          suspensionLeft: Math.round(p.damage.suspensionLeft),
          suspensionRight: Math.round(p.damage.suspensionRight),
          suspensionCamberFL: Number(p.damage.suspensionCamberFL.toFixed(3)),
          suspensionCamberFR: Number(p.damage.suspensionCamberFR.toFixed(3)),
          suspensionCamberRL: Number(p.damage.suspensionCamberRL.toFixed(3)),
          suspensionCamberRR: Number(p.damage.suspensionCamberRR.toFixed(3)),
          coolantLeakIntensity: Number((p.damage.coolantLeakIntensity ?? 0).toFixed(2)),
          oilLeakIntensity: Number((p.damage.oilLeakIntensity ?? 0).toFixed(2)),
          isTotaled: !!p.damage.isTotaled,
          dnfReason: p.damage.dnfReason ?? null,
          isPunctured: [p.isPunctured[0], p.isPunctured[1], p.isPunctured[2], p.isPunctured[3]],
          wheelSuspensionCompression: [p.wheelSuspensionCompression[0], p.wheelSuspensionCompression[1], p.wheelSuspensionCompression[2], p.wheelSuspensionCompression[3]],
          tireWear: [p.tireWear[0], p.tireWear[1], p.tireWear[2], p.tireWear[3]],
        },
      };

      multiplayerRef.current.sendTelemetry(data);

      // Check race victory condition
      if (eng.lapCount > totalRaceLaps && !raceWinner) {
        multiplayerRef.current.notifyRaceFinished(myPlayerName);
        setRaceWinner({ id: myPlayerId || 'p1', name: myPlayerName });
      }
    }, 35); // Optimized ~28.5 Hz network rate; client-side interpolator smoothly updates at 60/120 Hz

    return () => clearInterval(interval);
  }, [isMultiplayer, hasStarted, totalRaceLaps, raceWinner, myPlayerName, myPlayerId]);

  // Fullscreen Change Event Synchronization & Multi-frame Reflow Safeguard
  useEffect(() => {
    const triggerEngineResize = () => {
      if (engineRef.current) {
        engineRef.current.onResize();
      }
    };

    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
      // Synchronize immediately
      triggerEngineResize();
      // Deferred checks to capture the exact final layout bounding box when browser transitions complete
      requestAnimationFrame(() => {
        triggerEngineResize();
      });
      setTimeout(triggerEngineResize, 60);
      setTimeout(triggerEngineResize, 180);
      setTimeout(triggerEngineResize, 320);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    };
  }, []);

  // Desktop Keyboard Controller & Shortcuts (WASD / Arrows / Space / B / F)
  useEffect(() => {
    if (raceShot || !hasStarted || isPaused || isLoadingRace || isCinematicActive || isPilotPresentationActive || isCareerVideoActive) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (!engineRef.current) return;

      if (engineRef.current.showingImpact || engineRef.current.careerRaceManager.safety.handover > 0) {
        if (e.code === 'Enter' || e.code === 'KeyN') {
          e.preventDefault();
          if (!e.repeat) engineRef.current.chooseCrashRecovery(e.code === 'Enter');
        }
        return;
      }

      if (e.code === 'KeyB') {
        e.preventDefault();
        engineRef.current.toggleBoxCall();
      } else if (e.code === 'KeyF') {
        e.preventDefault();
        engineRef.current.toggleDRS();
      } else if (e.code === 'KeyW' || e.code === 'ArrowUp') {
        engineRef.current.inputs.throttle = 1.0;
      } else if (e.code === 'KeyS' || e.code === 'ArrowDown') {
        engineRef.current.inputs.brake = 1.0;
        engineRef.current.inputs.drs = false;
        engineRef.current.physics.isDrsOpen = false;
      } else if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
        engineRef.current.inputs.steering = -1.0;
      } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
        engineRef.current.inputs.steering = 1.0;
      } else if (e.code === 'Space') {
        engineRef.current.inputs.handbrake = true;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (!engineRef.current) return;
      if (e.code === 'KeyW' || e.code === 'ArrowUp') {
        engineRef.current.inputs.throttle = 0;
      } else if (e.code === 'KeyS' || e.code === 'ArrowDown') {
        engineRef.current.inputs.brake = 0;
      } else if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
        if (engineRef.current.inputs.steering < 0) engineRef.current.inputs.steering = 0;
      } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
        if (engineRef.current.inputs.steering > 0) engineRef.current.inputs.steering = 0;
      } else if (e.code === 'Space') {
        engineRef.current.inputs.handbrake = false;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [raceShot, hasStarted, isPaused, isLoadingRace, isCinematicActive, isPilotPresentationActive, isCareerVideoActive]);

  const handleToggleFullscreen = useCallback(() => {
    const triggerEngineResize = () => {
      if (engineRef.current) {
        engineRef.current.onResize();
      }
    };

    if (!document.fullscreenElement) {
      const el = document.documentElement;
      if (el.requestFullscreen) {
        el.requestFullscreen().then(() => {
          triggerEngineResize();
          setTimeout(triggerEngineResize, 80);
          setTimeout(triggerEngineResize, 250);
        }).catch(() => {});
      } else if ((el as any).webkitRequestFullscreen) {
        (el as any).webkitRequestFullscreen();
        setTimeout(triggerEngineResize, 80);
        setTimeout(triggerEngineResize, 250);
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().then(() => {
          triggerEngineResize();
          setTimeout(triggerEngineResize, 80);
          setTimeout(triggerEngineResize, 250);
        }).catch(() => {});
      } else if ((document as any).webkitExitFullscreen) {
        (document as any).webkitExitFullscreen();
        setTimeout(triggerEngineResize, 80);
        setTimeout(triggerEngineResize, 250);
      }
    }
  }, []);

  // Touch input handler
  const handleTouchInput = useCallback((inputs: Partial<CarInputs>) => {
    if (!engineRef.current || !hasStarted) return;
    if (inputs.throttle !== undefined) engineRef.current.inputs.throttle = inputs.throttle;
    if (inputs.brake !== undefined) {
      engineRef.current.inputs.brake = inputs.brake;
      if (inputs.brake > 0.05) {
        engineRef.current.inputs.drs = false;
        engineRef.current.physics.isDrsOpen = false;
      }
    }
    if (inputs.steering !== undefined) engineRef.current.inputs.steering = inputs.steering;
    if (inputs.handbrake !== undefined) engineRef.current.inputs.handbrake = inputs.handbrake;
    if (inputs.drs !== undefined) {
      if (inputs.drs && engineRef.current.physics.isDrsAvailable && engineRef.current.inputs.brake <= 0.05) {
        engineRef.current.inputs.drs = true;
        engineRef.current.physics.isDrsOpen = true;
      } else {
        engineRef.current.inputs.drs = false;
        engineRef.current.physics.isDrsOpen = false;
      }
    }
  }, [hasStarted]);

  // The model importer can instantiate the engine before the race loader.
  // Wire both creation paths once, including the grid-to-lights transition.
  const attachEngine = useCallback((eng: RacingGameEngine) => {
    engineRef.current = eng;
    eng.onRaceShot = shot => {
      setRaceShot(shot);
      if (!shot) setIsStartingLightsActive(true);
    };
    eng.cinematicDirector.onShotChange = (info) => setCinematicShotInfo(info);
    scoringSeason.current = false;
    eng.subscribeTelemetry((t) => {
      setTelemetry(t);
      // The engine reuses its telemetry object. Detect the finish here once per season start.
      const entries = t.careerLeaderboard;
      if (!scoringSeason.current || !t.careerResultsFinal || !entries?.length) return;
      scoringSeason.current = false;
      setCareerSeason(prev => {
        const next = scoreRound(prev, entries);
        saveCareerSeason(next);
        return next;
      });
    });
  }, []);

  const startRaceWithLoadingScreen = useCallback(
    async (config: {
      circuitId: CircuitId;
      mode: 'career' | 'practice' | 'multiplayer' | 'free_camera';
      dist: CameraDistanceMode;
      cameraMode: CameraViewMode;
      laps: RaceLapOption | number;
      difficulty: RaceDifficulty;
      startingCompound: TireCompoundType;
      isCareerCinematic?: boolean;
      gridSize?: GridSize;
      rivalLevel?: number;
    }) => {
      // Smooth, gradual fade-out of menu music as loading screen appears
      menuMusic.pause(1600);
      setSelectedCircuit(config.circuitId);
      setPendingRaceConfig(config);
      setIsFadingOutLoading(false);
      setLoadError(false);
      setIsLoadingRace(true);
      setLoadingProgress(6);
      setLoadingStageText('Preparando trazado oficial de competición...');

      // Yield frame so browser renders the pure black LoadingScreen UI immediately
      await new Promise((r) => setTimeout(r, 120));

      try {
        setLoadingProgress(15);
        setLoadingStageText('Cargando los recursos del circuito...');
        await AssetPreloader.preloadAll((pct, stage) => {
          // Leave room for building the circuit, cars and shaders after preloading.
          setLoadingProgress(15 + Math.round(pct * 0.35));
          setLoadingStageText(stage);
        }, config.circuitId);

        let eng = engineRef.current;
        if (!eng && containerRef.current) {
          setLoadingStageText('Montando ' + carLabel(customLivery) + '…');
          const ferrari = await loadFerrari();
          if (!containerRef.current) return;
          eng = new RacingGameEngine(containerRef.current, config.circuitId, ferrari);
          attachEngine(eng);
        } else if (eng && eng.activeCircuit.id !== config.circuitId) {
          eng.setCircuit(config.circuitId);
        } else if (eng) {
          const pPose = eng.activeCircuit.gridSlots.player;
          eng.physics.reset(pPose.x, pPose.z, pPose.yaw);
          eng.currentSector = 0;
          eng.currentLapTime = 0;
          eng.lapCount = 1;
        }

        setLoadingProgress(55);
        setLoadingStageText('Generando trazado geométrico, bordillos PBR y guardarraíles...');
        await new Promise((r) => setTimeout(r, 120));

        if (eng) {
          eng.setGraphicsQuality(graphicsQuality);
          eng.setCameraDistance(config.dist);
          eng.setCameraMode(config.cameraMode);

          // Apply player custom livery
          if (customLivery) {
            eng.updatePlayerLivery(customLivery);
          }

          // Custom models if provided
          if (customFilesRef.current.car1) {
            try { await eng.loadCustomCar(customFilesRef.current.car1); } catch {}
          }
          if (customFilesRef.current.car2) {
            try { await eng.loadCustomRivalCar(customFilesRef.current.car2); } catch {}
          }
          if (customFilesRef.current.crew) {
            try { await eng.loadCustomCrew(customFilesRef.current.crew); } catch {}
          }

          setLoadingProgress(68);
          setLoadingStageText('Instanciando vegetación orgánica, gradas y boxes...');
          await new Promise((r) => setTimeout(r, 140));

          // Race Mode Setup
          if (config.mode === 'career') {
            setIsMultiplayer(false);
            setTotalRaceLaps(config.laps as number);
            eng.initCareerRace(config.laps as RaceLapOption, config.difficulty, config.startingCompound, customLivery, config.gridSize, config.rivalLevel);
            scoringSeason.current = !!config.isCareerCinematic;
          } else if (config.mode === 'practice') {
            setIsMultiplayer(false);
            setTotalRaceLaps(999);
            eng.initFreePractice(config.startingCompound);
          } else if (config.mode === 'free_camera') {
            setIsMultiplayer(false);
            setTotalRaceLaps(999);
            eng.initFreeCamera();
          } else if (config.mode === 'multiplayer') {
            setIsMultiplayer(true);
            setTotalRaceLaps((config.laps as number) || 3);
            const pid = multiplayerRef.current?.playerId || 'p1';
            eng.initMultiplayer(pid, (config.laps as number) || 3);
          }

          setLoadingProgress(88);
          setLoadingStageText('Pre-calentando sombreadores GPU (Shaders) y mapas de sombras...');
          await new Promise((r) => setTimeout(r, 120));

          // Prewarm GPU shaders and shadow pass (forces driver compilation ahead of time)
          eng.prewarmGPU();

          setLoadingProgress(98);
          setLoadingStageText('Sincronizando telemetría y cuadrícula de salida FIA...');
          await new Promise((r) => setTimeout(r, 160));

          setLoadingProgress(100);
          setLoadingStageText('¡Circuito listo! Entrando a pista...');
          await new Promise((r) => setTimeout(r, 350));

          // 1. Scene is completely prepared and pre-rendered! Mount 3D scene behind the black screen
          setHasStarted(true);

          if (config.mode === 'career' && config.isCareerCinematic) {
            // Keep engine audio strictly silent
            if (eng) {
              eng.pauseAudio();
            }
            // Seamless black cut from Loading Screen directly into Career Intro Video
            setIsCareerVideoActive(true);
            setIsLoadingRace(false);
            setIsFadingOutLoading(false);
          } else {
            eng.resumeAudio();
            setIsFadingOutLoading(true);
            await new Promise((r) => setTimeout(r, 900));
            setIsLoadingRace(false);
            setIsFadingOutLoading(false);

            if (config.mode === 'career') {
              eng.startGridFlyover();
            } else if (config.mode === 'multiplayer') {
              setIsStartingLightsActive(true);
            } else {
              setIsStartingLightsActive(false);
              eng.setControlsLocked(false);
            }
          }
        }
      } catch (err) {
        console.error('Error during circuit loading:', err);
        setIsFadingOutLoading(false);
        setIsLoadingRace(false);
        setHasStarted(false);
        setLoadError(true);
      }
    },
    [customLivery, graphicsQuality, attachEngine]
  );

  startRaceWithLoadingScreenRef.current = startRaceWithLoadingScreen;

  // Start Official FIA Career Mode with Cinematic Video & Pilot Walk
  const handleStartCareerMode = (
    dist: CameraDistanceMode,
    mode: CameraViewMode,
    laps: RaceLapOption = 9,
    difficulty: RaceDifficulty = 'medium',
    startingCompound: TireCompoundType = 'soft',
    circuitId?: CircuitId,
    gridSize: GridSize = 6,
    rivalLevel = 100
  ) => {
    beforeRound.current = careerSeason;
    startRaceWithLoadingScreen({
      circuitId: circuitId || selectedCircuit,
      mode: 'career',
      dist,
      cameraMode: mode,
      laps,
      difficulty,
      startingCompound,
      isCareerCinematic: true,
      gridSize,
      rivalLevel,
    });
  };

  // Standard Solo Grand Prix
  const handleStartSolo = (
    dist: CameraDistanceMode,
    mode: CameraViewMode,
    laps: RaceLapOption = 20,
    difficulty: RaceDifficulty = 'medium',
    startingCompound: TireCompoundType = 'soft',
    circuitId?: CircuitId,
    gridSize: GridSize = 6,
    rivalLevel = 100
  ) => {
    startRaceWithLoadingScreen({
      circuitId: circuitId || selectedCircuit,
      mode: 'career',
      dist,
      cameraMode: mode,
      laps,
      difficulty,
      startingCompound,
      isCareerCinematic: false,
      gridSize,
      rivalLevel,
    });
  };

  // Finish Career Intro Video -> Smooth transition directly to Pilot Walking + Audio
  const handleFinishCareerVideo = useCallback(() => {
    setIsCareerVideoActive(false);
    if (engineRef.current) {
      // Keep engine audio strictly silent so narrator speech is 100% clean
      engineRef.current.pauseAudio();
      setIsPilotPresentationActive(true);
      engineRef.current.startPilotPresentation(selectedCircuit, customLivery, () => {
        setIsPilotPresentationActive(false);
        engineRef.current?.startGridFlyover();
        // Start engine audio when starting lights begin!
        engineRef.current?.resumeAudio();
      });
    }
  }, [selectedCircuit, customLivery]);

  const handleSkipCinematic = useCallback(() => {
    if (engineRef.current) {
      engineRef.current.skipCinematic();
      engineRef.current.pauseAudio();
      setIsCinematicActive(false);
      setIsPilotPresentationActive(true);
      engineRef.current.startPilotPresentation(selectedCircuit, customLivery, () => {
        setIsPilotPresentationActive(false);
        engineRef.current?.startGridFlyover();
        engineRef.current?.resumeAudio();
      });
    }
  }, [selectedCircuit, customLivery]);

  const handleFinishPilotPresentation = useCallback(() => {
    if (engineRef.current) {
      engineRef.current.skipPilotPresentation();
      // Resume engine audio when entering starting grid
      engineRef.current.resumeAudio();
    }
    setIsPilotPresentationActive(false);
    engineRef.current?.startGridFlyover();
  }, []);

  const handleSaveCustomLivery = useCallback((newLivery: CustomLiverySettings) => {
    delete customFilesRef.current.car1;
    if (engineRef.current?.carModel.isCustomModel) engineRef.current.restoreDefaultCar();
    setCar1Name(carLabel(newLivery));
    setCustomLivery(newLivery);
    saveLivery(newLivery);
    setCareerSeason((prev) => {
      const updatedStandings = prev.standings.map((driver) =>
        driver.isPlayer
          ? {
              ...driver,
              driverName: newLivery.driverName,
              driverCode: (newLivery.driverCode || 'PIL').toUpperCase().slice(0, 3),
              driverNumber: newLivery.driverNumber || '1',
              teamName: newLivery.teamName,
              teamColorCss: findTeam(newLivery.teamId).colors[3],
            }
          : driver
      );
      const updatedSeason: CareerSeasonState = { ...prev, standings: updatedStandings };
      saveCareerSeason(updatedSeason);
      return updatedSeason;
    });
    if (engineRef.current) {
      engineRef.current.updatePlayerLivery(newLivery);
    }
  }, []);

  const handleResetCareerSeason = useCallback(() => {
    localStorage.removeItem('apex_career_season');
    const fresh = loadCareerSeason();
    setCareerSeason(fresh);
  }, []);

  // Start Free Practice / Time Trial Solo Mode (Modo 1 Solo Jugador - Vueltas Libres)
  const handleStartFreePractice = (
    dist: CameraDistanceMode,
    mode: CameraViewMode,
    startingCompound: TireCompoundType = 'soft',
    circuitId?: CircuitId
  ) => {
    startRaceWithLoadingScreen({
      circuitId: circuitId || selectedCircuit,
      mode: 'practice',
      dist,
      cameraMode: mode,
      laps: 999,
      difficulty: 'medium',
      startingCompound,
    });
  };

  const handleStartFreeCamera = (circuitId?: CircuitId) => {
    startRaceWithLoadingScreen({
      circuitId: circuitId || selectedCircuit,
      mode: 'free_camera',
      dist: 'medium',
      cameraMode: 'orbit',
      laps: 999,
      difficulty: 'medium',
      startingCompound: 'soft',
    });
  };

  // Create Multiplayer Private Room
  const handleCreateRoom = async (options: {
    playerName: string;
    laps: number;
    car1Name: string;
    car2Name: string;
    crewName: string;
    cameraDistance: CameraDistanceMode;
    cameraMode: CameraViewMode;
  }) => {
    setMyPlayerName(options.playerName);
    setIsConnecting(true);
    setMultiplayerError(null);
    if (engineRef.current) {
      engineRef.current.setCircuit(selectedCircuit);
      engineRef.current.setCameraDistance(options.cameraDistance);
      engineRef.current.setCameraMode(options.cameraMode);
    }
    await multiplayerRef.current?.createRoom({
      ...options,
      circuitId: selectedCircuit,
    });
  };

  // Join Multiplayer Private Room
  const handleJoinRoom = async (
    code: string,
    name: string,
    dist: CameraDistanceMode,
    mode: CameraViewMode
  ) => {
    setMyPlayerName(name);
    setIsConnecting(true);
    setMultiplayerError(null);
    if (engineRef.current) {
      engineRef.current.setCameraDistance(dist);
      engineRef.current.setCameraMode(mode);
    }
    await multiplayerRef.current?.joinRoom(code, name, dist, mode);
  };

  // Start Multiplayer Race (Host Only)
  const handleStartMultiplayerRace = () => {
    multiplayerRef.current?.startRace();
  };

  // Set Ready Status (Guest Only)
  const handleSetReady = (isReady: boolean) => {
    multiplayerRef.current?.setReady(isReady);
  };

  // Leave Room
  const handleLeaveRoom = () => {
    multiplayerRef.current?.leaveRoom();
    setRoomState(null);
    setMyPlayerId(null);
    setIsMultiplayer(false);
    setMultiplayerError(null);
  };

  // Lights Out -> Unlock Controls Instantly!
  const handleLightsOut = useCallback(() => {
    engineRef.current?.setControlsLocked(false);
    setIsStartingLightsActive(false);
  }, []);

  const handlePlayAudioBeep = useCallback((isHighPitch: boolean) => {
    engineRef.current?.playStartingBeep(isHighPitch);
  }, []);

  const handleSwitchCamera = useCallback(() => {
    engineRef.current?.nextCameraMode();
  }, []);

  const handleSelectCameraDistance = useCallback((dist: CameraDistanceMode) => {
    engineRef.current?.setCameraDistance(dist);
  }, []);

  const handleSelectCameraMode = useCallback((mode: CameraViewMode) => {
    engineRef.current?.setCameraMode(mode);
  }, []);

  const handleSelectGraphicsQuality = useCallback((preset: GraphicsQualityPreset) => {
    setGraphicsQuality(preset);
    engineRef.current?.setGraphicsQuality(preset);
  }, []);

  const handleSetPaused = useCallback((paused: boolean) => {
    setIsPaused(paused);
    if (paused && engineRef.current) {
      setTelemetry({ ...engineRef.current.getTelemetry() });
    }
    engineRef.current?.setPaused(paused);
  }, []);

  const handleOpenPause = useCallback(() => {
    handleSetPaused(true);
  }, [handleSetPaused]);


  const handleRepair = useCallback(() => {
    engineRef.current?.repairCar();
  }, []);

  const handleReset = useCallback(() => {
    engineRef.current?.resetCarToTrack();
  }, []);

  const handleToggleAudio = useCallback(() => {
    engineRef.current?.toggleAudio();
  }, []);

  const handleToggleEngineSound = useCallback(() => {
    engineRef.current?.toggleEngineSound();
  }, []);

  const handleSetAudioSoloLayer = useCallback((layer: keyof EngineAudioLayersState | 'all' | 'none') => {
    engineRef.current?.setAudioSoloLayer(layer);
  }, []);

  const handleToggleAudioLayer = useCallback((layer: keyof EngineAudioLayersState) => {
    engineRef.current?.toggleAudioLayer(layer);
  }, []);

  const handlePhaseChange = useCallback((phase: 'title' | 'dashboard') => {
    setMenuPhase(phase);
    if (phase === 'title') {
      menuMusic.pause(1600);
      if (engineRef.current) {
        engineRef.current.dispose();
        engineRef.current = null;
      }
    } else {
      menuMusic.play({ fadeInMs: 5000 });
    }
  }, []);

  const handleRestartRace = () => {
    if (!engineRef.current || pendingRaceConfig?.mode !== 'career' || isLoadingRace) return;
    // Use the original launch options and a fresh engine. This also tears
    // down a pending impact replay, queued pit stops and GPU damage effects.
    if (pendingRaceConfig.isCareerCinematic && beforeRound.current && !scoringSeason.current) {
      saveCareerSeason(beforeRound.current);
      setCareerSeason(beforeRound.current);
    }
    scoringSeason.current = false;
    setRaceShot(null);
    setIsPaused(false);
    setIsStartingLightsActive(false);
    setHasStarted(false);
    engineRef.current.dispose();
    engineRef.current = null;
    void startRaceWithLoadingScreen(pendingRaceConfig);
  };

  const handleExitToMenu = useCallback(() => {
    setRaceShot(null);
    scoringSeason.current = false;
    beforeRound.current = null;
    setIsPaused(false);
    setHasStarted(false);
    setIsCareerVideoActive(false);
    setIsCinematicActive(false);
    setIsPilotPresentationActive(false);
    setIsStartingLightsActive(false);
    setIsLoadingRace(false);
    setIsFadingOutLoading(false);
    setMenuPhase('dashboard'); // Return directly to selectors dashboard
    menuMusic.play({ fadeInMs: 5000 });
    if (isMultiplayer) {
      multiplayerRef.current?.leaveRoom();
      setRoomState(null);
      setMyPlayerId(null);
      setIsMultiplayer(false);
    }
    if (engineRef.current) {
      engineRef.current.dispose();
      engineRef.current = null;
    }
  }, [isMultiplayer]);

  const handleSelectCircuit = useCallback((circuitId: CircuitId) => {
    setSelectedCircuit(circuitId);
    // Instant menu selection without freezing the main thread.
    // The circuit will load completely during the black loading screen when user launches.
  }, []);

  // 3D Model File Upload Handler
  const handleModelFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    customFilesRef.current[uploadTarget] = file;

    setIsLoadingFile(true);
    setUploadMessage({ type: 'info', text: `Procesando y cargando modelo 3D "${file.name}"...` });

    try {
      // Lazily instantiate engine if needed to parse and validate 3D model
      if (!engineRef.current && containerRef.current) {
        const ferrari = await loadFerrari();
        if (!containerRef.current) return;
        const eng = new RacingGameEngine(containerRef.current, selectedCircuit, ferrari);
        attachEngine(eng);
      }

      if (!engineRef.current) return;

      if (uploadTarget === 'car1') {
        const res = await engineRef.current.loadCustomCar(file);
        if (res.success) {
          setCar1Name(res.name);
          setUploadMessage({ type: 'success', text: `¡Coche J1 "${res.name}" asignado con éxito!` });
          multiplayerRef.current?.updateLobbyConfig({ car1Name: res.name });
          setTimeout(() => {
            setShowModelModal(false);
            setUploadMessage(null);
          }, 2000);
        } else {
          setUploadMessage({ type: 'error', text: res.error || 'Error al procesar el archivo 3D.' });
        }
      } else if (uploadTarget === 'car2') {
        const res = await engineRef.current.loadCustomRivalCar(file);
        if (res.success) {
          setCar2Name(res.name);
          setUploadMessage({ type: 'success', text: `¡Coche J2 "${res.name}" asignado para el rival!` });
          multiplayerRef.current?.updateLobbyConfig({ car2Name: res.name });
          setTimeout(() => {
            setShowModelModal(false);
            setUploadMessage(null);
          }, 2000);
        } else {
          setUploadMessage({ type: 'error', text: res.error || 'Error al procesar el archivo 3D.' });
        }
      } else {
        const res = await engineRef.current.loadCustomCrew(file);
        if (res.success) {
          setCrewName(res.name);
          setUploadMessage({ type: 'success', text: `¡Mecánicos "${res.name}" asignados al pit crew!` });
          multiplayerRef.current?.updateLobbyConfig({ crewName: res.name });
          setTimeout(() => {
            setShowModelModal(false);
            setUploadMessage(null);
          }, 2000);
        } else {
          setUploadMessage({ type: 'error', text: res.error || 'Error al procesar el archivo 3D.' });
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setUploadMessage({ type: 'error', text: msg });
    } finally {
      setIsLoadingFile(false);
      e.target.value = '';
    }
  };

  const handleOpenModelUpload = (target: 'car1' | 'car2' | 'crew') => {
    setUploadTarget(target);
    setShowModelModal(true);
  };

  return (
    <GamepadControls engine={engineRef} pause={handleSetPaused}
      mode={isLoadingRace ? 'loading' : !hasStarted ? 'menu' :
        raceShot === 'results' ? 'menu' :
        raceShot || isCinematicActive || isPilotPresentationActive || isCareerVideoActive ? 'intro' :
        isPaused ? 'paused' : 'drive'}>
    <div className="relative w-full h-full min-w-full min-h-full overflow-hidden bg-neutral-950 font-sans select-none touch-none">
      {loadError && (
        <div role="alert" className="absolute inset-x-4 top-4 z-[9999] mx-auto flex max-w-lg items-center gap-3 rounded-xl bg-neutral-900 p-4 text-sm text-white shadow-xl">
          <AlertCircle className="shrink-0 text-red-500" />
          No se pudo cargar la carrera. Vuelve a intentarlo desde el menú.
          <button aria-label="Cerrar" onClick={() => setLoadError(false)}><X size={20} /></button>
        </div>
      )}
      {/* Hidden File Input for 3D Models */}
      <input
        ref={modelFileInputRef}
        type="file"
        accept=".zip,.glb,.gltf,.obj"
        className="hidden"
        onChange={handleModelFileUpload}
      />

      {/* 3D WebGL Canvas Viewport */}
      <div
        ref={containerRef}
        className="w-full h-full cursor-grab active:cursor-grabbing overflow-hidden"
      />

      {/* Modern AAA Loading & Shader Pre-compilation Screen */}
      {isLoadingRace && pendingRaceConfig && (
        <LoadingScreen
          circuitId={pendingRaceConfig.circuitId}
          mode={pendingRaceConfig.mode}
          compound={pendingRaceConfig.startingCompound}
          laps={pendingRaceConfig.laps}
          difficulty={pendingRaceConfig.difficulty}
          progress={loadingProgress}
          stageText={loadingStageText}
          isFadingOut={isFadingOutLoading}
        />
      )}

      {/* Start Screen & Lobby Overlay */}
      {/* Start Screen & Lobby Overlay */}
      {!hasStarted && !isLoadingRace && (
        <StartScreen
          phase={menuPhase}
          onPhaseChange={handlePhaseChange}
          onStartSolo={handleStartSolo}
          onStartCareerMode={handleStartCareerMode}
          onSaveLivery={handleSaveCustomLivery}
          customLivery={customLivery}
          careerSeason={careerSeason}
          onResetCareerSeason={handleResetCareerSeason}
          onStartFreePractice={handleStartFreePractice}
          onStartFreeCamera={handleStartFreeCamera}
          selectedCircuit={selectedCircuit}
          onSelectCircuit={handleSelectCircuit}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          onStartMultiplayerRace={handleStartMultiplayerRace}
          onSetReady={handleSetReady}
          onLeaveRoom={handleLeaveRoom}
          roomState={roomState}
          playerId={myPlayerId}
          isConnecting={isConnecting}
          errorMessage={multiplayerError}
          onOpenModelUpload={handleOpenModelUpload}
          car1Name={car1Name}
          car2Name={car2Name}
          crewName={crewName}
        />
      )}

      {/* 3D Real-Time Cinematic Broadcast Overlay */}
      {isCinematicActive && hasStarted && (
        <CinematicOverlay
          shotInfo={cinematicShotInfo}
          onSkip={handleSkipCinematic}
          circuitName={getCircuit(selectedCircuit)?.name}
          country={getCircuit(selectedCircuit)?.country}
          flagEmoji={getCircuit(selectedCircuit)?.flagEmoji}
          seasonRound={careerSeason.currentRound}
          totalRounds={careerSeason.totalRounds}
        />
      )}

      {/* Official FIA Career Mode Intro Video */}
      {isCareerVideoActive && (
        <CareerIntroVideo onFinish={handleFinishCareerVideo} />
      )}

      {/* 3D Animated Pilot Presentation Overlay on Circuit 1 */}
      {isPilotPresentationActive && hasStarted && (
        <PilotPresentationOverlay
          onFinish={handleFinishPilotPresentation}
          onSetCameraPreset={(preset) => engineRef.current?.setPilotCameraPreset(preset)}
          onSetPaused={(paused) => engineRef.current?.setPilotPaused(paused)}
          onAudioTimeUpdate={(time) => engineRef.current?.setPilotPlaybackTime(time)}
          onLoadCustomModel={async (file) => {
            if (!engineRef.current) return false;
            return engineRef.current.loadCustomPilotModel(file);
          }}
          driverLivery={customLivery}
          circuitName={getCircuit(selectedCircuit)?.name}
          roundNumber={careerSeason.currentRound}
          totalRounds={careerSeason.totalRounds}
        />
      )}

      {raceShot && engineRef.current && (
        <RaceBroadcast key={raceShot} shot={raceShot} engine={engineRef.current} exit={handleExitToMenu}
          restart={handleRestartRace} season={!!pendingRaceConfig?.isCareerCinematic} />
      )}

      {/* FIA 5-Red-Light Starting Gantry */}
      <StartingLights
        isActive={isStartingLightsActive && (!isPaused || isMultiplayer) && !raceShot && !isLoadingRace && !isCinematicActive && !isPilotPresentationActive && !isCareerVideoActive}
        onLightsOut={handleLightsOut}
        playAudioBeep={handlePlayAudioBeep}
      />

      {/* Racing Telemetry HUD */}
      {hasStarted && !raceShot && !isLoadingRace && !isCinematicActive && !isPilotPresentationActive && !isCareerVideoActive && (
        <HUD
          telemetry={telemetry}
          engine={engineRef.current}
          onSwitchCamera={handleSwitchCamera}
          onOpenPause={handleOpenPause}
          onReturnToModes={handleExitToMenu}
          onResetCar={handleReset}
          onToggleDRS={handleToggleDRS}
          onRequestPitStop={handleRequestPitStop}
          onSelectNextPitTireCompound={handleSelectNextPitTireCompound}
          onChangeTireCompound={handleSelectNextPitTireCompound}
          isFullscreen={isFullscreen}
          onToggleFullscreen={handleToggleFullscreen}
          isMultiplayer={isMultiplayer}
          totalLaps={totalRaceLaps}
          myPlayerName={myPlayerName}
          myPlayerId={myPlayerId || 'p1'}
          rivalPlayerName={myPlayerId === 'p1' ? roomState?.players['p2']?.name : roomState?.players['p1']?.name}
          rivalLap={rivalLap}
          raceWinner={raceWinner}
        />
      )}

      {/* Pause Menu Modal */}
      <PauseMenu
        isOpen={isPaused}
        telemetry={telemetry}
        onResume={() => handleSetPaused(false)}
        onSelectCameraDistance={handleSelectCameraDistance}
        onSelectCameraMode={handleSelectCameraMode}
        onOpenCarUpload={() => {
          setUploadTarget('car1');
          setShowModelModal(true);
        }}
        onOpenCrewUpload={() => {
          setUploadTarget('crew');
          setShowModelModal(true);
        }}
        onRepair={handleRepair}
        onReset={handleReset}
        onRestartRace={pendingRaceConfig?.mode === 'career' ? handleRestartRace : undefined}
        onToggleAudio={handleToggleAudio}
        onToggleEngineSound={handleToggleEngineSound}
        onSetAudioSoloLayer={handleSetAudioSoloLayer}
        onToggleAudioLayer={handleToggleAudioLayer}
        onExitToMenu={handleExitToMenu}
        onChangeTireCompound={(cmp) => engineRef.current?.setTireCompound(cmp)}
        graphicsQuality={graphicsQuality}
        onChangeGraphicsQuality={handleSelectGraphicsQuality}
      />

      {/* Mobile Touch Controls */}
      {hasStarted && !raceShot && !isPaused && !isCinematicActive && !isPilotPresentationActive && !isCareerVideoActive && (
        <TouchControls
          onInputChange={handleTouchInput}
          engine={engineRef.current}
          isDrsOpen={telemetry.isDrsOpen}
          isDrsAvailable={telemetry.isDrsAvailable}
          onToggleDRS={handleToggleDRS}
          onToggleBox={handleToggleBox}
          isFreeCamera={engineRef.current?.isFreeCamera}
        />
      )}

    </div>
    </GamepadControls>
  );
}
