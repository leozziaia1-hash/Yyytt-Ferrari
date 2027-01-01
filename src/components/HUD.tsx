/**
 * HUD.tsx - Clean High-Performance Racing Telemetry Heads-Up Display
 * Features:
 * - Speedometer, gear display, and dynamic RPM tachometer
 * - Mini-radar circuit track map and lap chronometer
 * - Compact & subtle Top-Right 4-wheel tire degradation widget
 * - Modern, non-invasive Next Pit Stop compound strategy selector (Soft / Medium / Hard)
 * - Fullscreen browser toggle button with responsive layout safeguarding against element clipping
 */

import React, { useRef, useCallback, useState, useEffect } from 'react';
import { Camera, Flame, Pause, Trophy, Disc, Maximize, Minimize, Check, Wind, LayoutGrid, Lock, Radio } from 'lucide-react';
import { GameTelemetry, RacingGameEngine } from '../game/RacingGameEngine';
import { TIRE_COMPOUNDS, TireCompoundType } from '../game/physics/TireCompound';
import { acousticRpm } from '../game/audio/V12Synth';
import { getCircuit } from '../game/circuits/CircuitRegistry';
import { sampleTrack } from '../game/circuits/barcelona/BarcelonaLayout';
import { computeMinimapPoint } from '../game/circuits/square/squareCircuitHelpers';

interface HUDProps {
  telemetry: GameTelemetry;
  engine?: RacingGameEngine | null;
  carPosition?: { x: number; z: number; yaw: number };
  onSwitchCamera: () => void;
  onOpenPause: () => void;
  onReturnToModes?: () => void;
  onResetCar?: () => void;
  onToggleDRS?: () => void;
  onRequestPitStop?: () => void;
  onSelectNextPitTireCompound?: (compound: TireCompoundType) => void;
  onChangeTireCompound?: (compound: TireCompoundType) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  isMultiplayer?: boolean;
  totalLaps?: number;
  myPlayerName?: string;
  myPlayerId?: 'p1' | 'p2';
  rivalPlayerName?: string;
  rivalLap?: number;
  raceWinner?: { id: string; name: string } | null;
}

export const HUD = React.memo<HUDProps>(({
  telemetry,
  engine,
  carPosition,
  onSwitchCamera,
  onOpenPause,
  onReturnToModes,
  onResetCar,
  onToggleDRS,
  onRequestPitStop,
  onSelectNextPitTireCompound,
  onChangeTireCompound,
  isFullscreen = false,
  onToggleFullscreen,
  isMultiplayer,
  totalLaps = 3,
  myPlayerName,
  myPlayerId = 'p1',
  rivalPlayerName,
  rivalLap = 1,
  raceWinner,
}) => {
  const [liveTelemetry, setLiveTelemetry] = useState<GameTelemetry>(telemetry);
  const telemetryData = engine ? liveTelemetry : telemetry;
  const playerIndex = telemetryData.careerLeaderboard?.findIndex(entry => entry.isPlayer) ?? -1;

  const speedValRef = useRef<HTMLSpanElement>(null);
  const gearValRef = useRef<HTMLSpanElement>(null);
  const lapTimeValRef = useRef<HTMLDivElement>(null);
  const rpmBarRef = useRef<HTMLDivElement>(null);
  const rpmValRef = useRef<HTMLSpanElement>(null);
  const radarDotRef = useRef<SVGGElement>(null);
  const fieldDots = useRef<SVGGElement>(null);
  const [bigMap, setBigMap] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [tyres, showTyres] = useState(() => {
    try {return localStorage.getItem('apex_tyres') !== 'hidden'} catch {return true}
  });
  const practiceClock = useRef<HTMLSpanElement>(null);
  const pitProgressRef = useRef<HTMLDivElement>(null);
  const pitTimeRef = useRef<HTMLSpanElement>(null);

  const lastStateUpdateRef = useRef(0);
  const lastStateHashRef = useRef('');
  const lastUrgentFlagsRef = useRef<{ drsOpen: boolean; drsAvail: boolean; boxReq: boolean }>({
    drsOpen: telemetry.isDrsOpen,
    drsAvail: telemetry.isDrsAvailable,
    boxReq: telemetry.isBoxRequested,
  });

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds * 1000) % 1000);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')},${ms.toString().padStart(3, '0')}`;
  };

  useEffect(() => {
    if (!engine) return;
    const initial = engine.getTelemetry();
    lastUrgentFlagsRef.current.drsOpen = initial.isDrsOpen;
    lastUrgentFlagsRef.current.drsAvail = initial.isDrsAvailable;
    lastUrgentFlagsRef.current.boxReq = initial.isBoxRequested;
    setLiveTelemetry({ ...initial });

    let lastImpact = !!initial.safety?.impact;
    let lastRows=initial.careerLeaderboard;
    const unsubscribe = engine.subscribeTelemetry((t) => {
      // 1. Keep the lap clock and map in sync with the same telemetry sample.
      if (speedValRef.current) {
        speedValRef.current.textContent = String(t.speedKmh);
      }
      if (gearValRef.current) {
        gearValRef.current.textContent = t.gear === -1 ? 'R' : t.gear === 0 ? 'N' : String(t.gear);
        gearValRef.current.className = `text-sm sm:text-base font-black font-mono leading-none ${
          t.gear === -1 ? 'text-rose-400 animate-pulse' : 'text-amber-400'
        }`;
      }
      if (lapTimeValRef.current) {
        lapTimeValRef.current.textContent = formatTime(t.lapTime);
      }
      if (rpmBarRef.current) {
        const pct = Math.min(100, Math.max(0, ((t.rpm - 1000) / 8500) * 100));
        rpmBarRef.current.style.width = `${pct}%`;
      }
      if (rpmValRef.current) {
        rpmValRef.current.textContent = `${(acousticRpm(t.rpm) / 1000).toFixed(1)}k`;
      }
      if (practiceClock.current) practiceClock.current.textContent = formatTime(t.lapTime);
      if (radarDotRef.current) {
        const bounds = getCircuit(t.circuitId).minimapConfig.bounds;
        const pt = computeMinimapPoint(t.carX,t.carZ,bounds);
        radarDotRef.current.setAttribute('transform',`translate(${pt.x} ${pt.y}) rotate(${180-t.carYaw*180/Math.PI})`);
        const dots = fieldDots.current?.children;
        const cars = engine.careerRaceManager.aiCars;
        if(dots)for(let i=0;i<dots.length;i++){
          const dot=dots[i];
          const car=cars[i];
          const pos = i===20 ? (engine.careerRaceManager.safety.active ? engine.operations?.vehicle.position : undefined)
            : i===19 ? (engine.isMultiplayer && engine.rivalTelemetry ? engine.rivalCarModel?.group.position : undefined)
            : car && !car.retired ? car.physics.position : undefined;
          if (!pos) {
            if(!dot.hasAttribute('display'))dot.setAttribute('display','none');
            continue;
          }
          dot.removeAttribute('display');
          const loc=computeMinimapPoint(pos.x,pos.z,bounds);
          dot.setAttribute('transform',`translate(${loc.x} ${loc.y})`);
        }
      }
      if (pitProgressRef.current) {
        pitProgressRef.current.style.width = `${Math.min(100, t.pitProgress * 100)}%`;
      }
      if (pitTimeRef.current) {
        pitTimeRef.current.textContent = t.pitPhase === 'entry_autopilot' ? '60 KM/H' : t.pitPhase === 'none' ? 'LIBRE' : `${t.pitTimeRemaining.toFixed(1)}s`;
      }

      // 2. Throttled React state update for slower-frequency UI elements (tire wear, leaderboard, banners)
      const now = performance.now();
      const stateHash = `${t.lapCount}_${t.pitPhase}_${t.isDrifting}_${t.isDrsOpen}_${t.isDrsAvailable}_${t.hasAnyPuncture}_${t.isDamageLimiterActive}_${t.isTireCliffActive}_${t.tireWheelspinActive}_${t.tireCompound}_${t.nextPitTireCompound}_${t.isBoxRequested}_${t.isPreparedPitStop}_${!!t.isTotaled}_${(t.coolantLeakIntensity ?? 0) > 0.15}_${(t.oilLeakIntensity ?? 0) > 0.15}_${t.engineTemp >= 112}_${t.radioMessage || ''}_${t.penaltySeconds || 0}_${t.penaltyAlert?.text || ''}_${t.penaltyAlert ? Math.ceil(t.penaltyAlert.remainingTime * 4) : 0}`;
      
      const significantChange = stateHash !== lastStateHashRef.current;
      const drsChanged =
        lastUrgentFlagsRef.current.drsOpen !== t.isDrsOpen ||
        lastUrgentFlagsRef.current.drsAvail !== t.isDrsAvailable;
      const boxChanged = lastUrgentFlagsRef.current.boxReq !== t.isBoxRequested;
      const isUrgentUserAction = significantChange && (
        drsChanged ||
        boxChanged ||
        Boolean(t.penaltyAlert) ||
        (t.penaltySeconds || 0) > 0
      );
      const timeElapsed = now - lastStateUpdateRef.current >= (t.safety ? 100 : 250);
      const timingChanged = lastRows !== t.careerLeaderboard || lastImpact !== !!t.safety?.impact;
      lastImpact = !!t.safety?.impact;
      lastRows=t.careerLeaderboard;
      const minThrottlePassed = now - lastStateUpdateRef.current > 100;

      if (isUrgentUserAction || timingChanged || (significantChange && minThrottlePassed) || timeElapsed) {
        lastStateUpdateRef.current = now;
        lastStateHashRef.current = stateHash;
        lastUrgentFlagsRef.current.drsOpen = t.isDrsOpen;
        lastUrgentFlagsRef.current.drsAvail = t.isDrsAvailable;
        lastUrgentFlagsRef.current.boxReq = t.isBoxRequested;
        setLiveTelemetry({ ...t });
      }
    });

    return () => {
      unsubscribe();
    };
  }, [engine]);

  // The bar uses the simulation range. The readout shows the V12 crank speed.
  const rpmPercent = Math.min(100, Math.max(0, ((telemetryData.rpm - 1000) / 8500) * 100));
  const isRedline = telemetryData.rpm > 8700;

  const lastDrsTriggerRef = useRef(0);
  const handleDrsTrigger = useCallback((e?: React.SyntheticEvent) => {
    if (e) {
      if (e.type !== 'click') {
        e.preventDefault();
      }
      e.stopPropagation();
    }
    const now = performance.now();
    if (now - lastDrsTriggerRef.current < 140) return;
    lastDrsTriggerRef.current = now;
    if (onToggleDRS) {
      onToggleDRS();
    }
  }, [onToggleDRS]);

  // Active circuit metrics and Mini-map coordinates translation
  const activeCircuit = getCircuit(telemetryData.circuitId);
  // Use the survey projection for both the course markings and the live position.
  const barcelonaMap = React.useMemo(() => {
    if (activeCircuit.id !== 'barcelona_catalunya') return null;
    const project = (s: number) => {
      const { x, z } = sampleTrack(s);
      return computeMinimapPoint(x, z, activeCircuit.minimapConfig.bounds);
    };
    const drsPaths = activeCircuit.drsZones.map(({ startDistance, endDistance }) => {
      const end = endDistance < startDistance ? endDistance + activeCircuit.totalLength : endDistance;
      const segments = Math.ceil((end - startDistance) / 20) || 1;
      return Array.from({ length: segments + 1 }, (_, i) => {
        const p = project(startDistance + (end - startDistance) * i / segments);
        return (i ? 'L' : 'M') + p.x.toFixed(2) + ' ' + p.y.toFixed(2);
      }).join('');
    });
    return { finish: project(0), drsPaths };
  }, [activeCircuit]);

  const posX = carPosition ? carPosition.x : telemetryData.carX;
  const posZ = carPosition ? carPosition.z : telemetryData.carZ;
  const yaw = carPosition ? carPosition.yaw : telemetryData.carYaw;

  const minimapPt = computeMinimapPoint(posX, posZ, activeCircuit.minimapConfig.bounds);
  const mapX = minimapPt.x;
  const mapY = minimapPt.y;

  const carHeadingDeg = (yaw * 180) / Math.PI;

  const currentCompound = TIRE_COMPOUNDS[telemetryData.tireCompound] || TIRE_COMPOUNDS.soft;
  const nextCompoundType = telemetryData.nextPitTireCompound || telemetryData.tireCompound || 'soft';
  const hasPuncture = telemetryData.hasAnyPuncture;
  const wear = telemetryData.tireWear || [0, 0, 0, 0];
  const punctures = telemetryData.isPunctured || [false, false, false, false];
  const gripIndices = telemetryData.wheelGripIndex || [1.0, 1.0, 1.0, 1.0];
  const flatSpots = telemetryData.tireFlatSpot || [0, 0, 0, 0];
  const isTireCliff = telemetryData.isTireCliffActive;
  const isWheelspin = telemetryData.tireWheelspinActive;

  const getTireStatusBadge = (idx: number) => {
    if (punctures[idx]) {
      return {
        bg: 'bg-red-600/90 text-white border-red-400 animate-pulse',
        text: 'PINCHADO',
        isCritical: true,
      };
    }
    const w = wear[idx];
    if (w >= 78) {
      return {
        bg: 'bg-red-500/35 text-red-200 border-red-400 animate-pulse font-black',
        text: `CLIFF ${w.toFixed(1)}%`,
        isCritical: true,
      };
    }
    if (w > 60) {
      return {
        bg: 'bg-orange-500/25 text-orange-200 border-orange-500/40',
        text: `${w.toFixed(1)}%`,
        isCritical: false,
      };
    }
    if (w > 30) {
      return {
        bg: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
        text: `${w.toFixed(1)}%`,
        isCritical: false,
      };
    }
    return {
      bg: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
      text: `${w.toFixed(1)}%`,
      isCritical: false,
    };
  };

  const handleChooseNextCompound = (e: React.MouseEvent | React.TouchEvent | React.PointerEvent, comp: TireCompoundType) => {
    e.stopPropagation();
    // Strictly forbid compound change once inside pit lane
    if (telemetryData.isInPit) return;
    if (onSelectNextPitTireCompound) {
      onSelectNextPitTireCompound(comp);
    }
    if (onChangeTireCompound) {
      onChangeTireCompound(comp);
    }
  };

  if (telemetryData.safety?.impact) {
    return (
      <div className="absolute inset-0 z-40 pointer-events-none">
        <button type="button" className="absolute top-3 right-3 pointer-events-auto p-2 rounded-lg bg-black/50 text-white" aria-label="Pausa" onClick={onOpenPause}>
          <Pause className="w-5 h-5" />
        </button>
        <div className="absolute bottom-4 left-4 border-l-2 border-amber-300 bg-black/60 px-3 py-1 text-[10px] font-bold tracking-widest text-white">
          REPETICIÓN · CÁMARA LENTA
        </div>
      </div>
    );
  }

  if (telemetryData.safety?.trackside) {
    const { handover: remaining = 0, repairSeconds, repaired } = telemetryData.safety;
    return (
      <div className="absolute inset-0 z-40 pointer-events-none text-white">
        <div className="absolute top-3 inset-x-3 flex items-start justify-between">
          <div className="rounded-md overflow-hidden bg-neutral-950/85 text-[11px] font-bold">
            <div className="bg-amber-300 text-black px-3 py-1 tracking-wider">SAFETY CAR · {remaining > 2.2 ? 'LIMPIEZA EN PISTA' : 'REAGRUPAMIENTO'}</div>
            <div className="px-3 py-1 tabular-nums">Retomas el control en {Math.ceil(remaining)} s</div>
          </div>
          <button type="button" className="pointer-events-auto p-2 rounded-lg bg-black/70" aria-label="Pausa" onClick={onOpenPause}>
            <Pause className="w-5 h-5" />
          </button>
        </div>
        {repairSeconds !== undefined ? (
          <section aria-label="Asistencia tras el accidente" className="absolute bottom-3 inset-x-3 mx-auto max-w-md rounded-xl bg-neutral-950/95 border border-white/15 p-3 text-center text-xs font-bold">
            <p className="mb-2 tabular-nums">{telemetryData.isTotaled ? 'Daño crítico' : 'Accidente'} · Reparación automática en {Math.ceil(repairSeconds)} s</p>
            <div className="flex items-stretch justify-center gap-2">
              <button type="button" onClick={() => engine?.chooseCrashRecovery(true)}
                className="pointer-events-auto flex-1 min-h-12 rounded-lg bg-amber-300 text-black px-2">
                Reparar y volver en última posición <span className="block text-[10px] opacity-70">A / Intro</span>
              </button>
              {!telemetryData.isTotaled && (
                <button type="button" onClick={() => engine?.chooseCrashRecovery(false)}
                  className="pointer-events-auto flex-1 min-h-12 rounded-lg bg-white/15 px-2">
                  Seguir con daños <span className="block text-[10px] opacity-70">B / N</span>
                </button>
              )}
              {onReturnToModes && (
                <button type="button" className="pointer-events-auto rounded-lg bg-white/15 px-3" onClick={onReturnToModes}>Salir a modos</button>
              )}
            </div>
          </section>
        ) : repaired && (
          <div role="status" className="absolute bottom-4 inset-x-3 mx-auto w-fit rounded-lg bg-black/85 px-4 py-2 text-xs font-bold">Coche reparado · Al final de la fila</div>
        )}
      </div>
    );
  }

  return (
    <div className="absolute inset-0 pointer-events-none flex flex-col p-2 sm:p-3 select-none overflow-hidden">
      {/* Top Header Section */}
      <div className="w-full flex flex-col gap-1 z-30 relative">
        {/* Main Telemetry & Actions Navigation Bar */}
        <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-1.5 sm:gap-2.5 w-full bg-neutral-950/90 border border-white/10 rounded-2xl px-2.5 sm:px-3.5 py-1.5 shadow-2xl">
          
          {/* Left: Compact Circuit Mini-Map & Lap Chrono */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button data-pad-hud="map" type="button" aria-label="Ampliar o reducir el minimapa" aria-expanded={bigMap} onClick={()=>setBigMap(v=>!v)}
              className={`${bigMap ? 'fixed left-2 top-[11dvh] w-[min(93vw,78dvh)] aspect-square z-50' : 'relative w-9 h-9 sm:w-12 sm:h-12'} bg-neutral-900/95 rounded-xl border border-white/10 overflow-hidden shrink-0 flex items-center justify-center shadow-inner`}
              title={activeCircuit.name}>
              {/* Keep the map and live dot in the same square even in the wide Barcelona viewport. */}
              <div className="relative w-full aspect-square shrink-0">
                <svg
                  viewBox={activeCircuit.minimapConfig.viewBox}
                  className="w-full h-full overflow-visible"
                >
                  <path
                    d={activeCircuit.minimapConfig.svgTrackPath}
                    fill="none"
                    stroke="#52525b"
                    strokeWidth={barcelonaMap ? '5.5' : '7'}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d={activeCircuit.minimapConfig.svgTrackPath}
                    fill="none"
                    stroke={barcelonaMap ? '#e2e8f0' : '#18181b'}
                    strokeWidth={barcelonaMap ? '2.6' : '4'}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {barcelonaMap && (
                    <g>
                      {barcelonaMap.drsPaths.map((d, i) => (
                        <path key={i} d={d} fill="none" stroke="#34d399" strokeWidth="3.5" />
                      ))}
                      {activeCircuit.minimapConfig.pitLaneSvgPath && (
                        <path d={activeCircuit.minimapConfig.pitLaneSvgPath} fill="none" stroke="#38bdf8" strokeWidth="1.5" />
                      )}
                      <line
                        x1={barcelonaMap.finish.x} x2={barcelonaMap.finish.x}
                        y1={barcelonaMap.finish.y - 4} y2={barcelonaMap.finish.y + 4}
                        stroke="#fbbf24" strokeWidth="2.5"
                      />
                    </g>
                  )}
                  {activeCircuit.id === 'square_apex' && activeCircuit.minimapConfig.pitLaneSvgPath && (
                    <path
                      d={activeCircuit.minimapConfig.pitLaneSvgPath}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="2.5"
                      strokeDasharray="2.5,2"
                      strokeLinecap="round"
                    />
                  )}
                  {activeCircuit.id === 'square_apex' && (
                    <line x1="47.1" y1="9.4" x2="47.1" y2="16.4" stroke="#ef4444" strokeWidth="3" />
                  )}
                  <g ref={fieldDots}>
                    {Array.from({length:21},(_,i)=>{
                      const car=engine?.careerRaceManager.aiCars[i];
                      const sc=i===20;
                      return <g key={i} display="none">
                        <circle r={sc?2.7:bigMap?1.15:3.2} fill={sc?'#ffbf00':car?.team.teamColorCss??'#76dafa'} stroke="#090b10" strokeWidth=".65" />
                        {bigMap&&<text y="-2.6" fontSize="3.2" fill="white" stroke="#111" strokeWidth=".7" paintOrder="stroke" textAnchor="middle">{sc?'SC':car?.team.driverCode??'J2'}</text>}
                      </g>
                    })}
                  </g>
                  <g ref={radarDotRef} transform={`translate(${mapX} ${mapY}) rotate(${180-carHeadingDeg})`}>
                    <path transform={bigMap?'scale(.54)':undefined} d="M0 -7L5 5L0 3L-5 5Z" fill="#fff" stroke="#ef3232" strokeWidth="1.5" />
                  </g>
                </svg>
              </div>
            </button>

            {/* Lap Counter & Chronometer */}
            <div className="flex flex-col justify-center">
              <div className="flex items-center gap-1 text-[8.5px] sm:text-[9.5px] font-bold text-neutral-400 uppercase tracking-wider">
                <span>VUELTA {telemetryData.lapCount}{totalLaps < 900 ? `/${totalLaps}` : ' (LIBRE)'}</span>
                {telemetryData.isDrifting && (
                  <span className="flex items-center gap-0.5 text-amber-400 font-black text-[8.5px] animate-pulse">
                    <Flame className="w-2.5 h-2.5" /> BLOQUEO
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <div ref={lapTimeValRef} className="text-xs sm:text-sm font-black font-mono tracking-tight text-white tabular-nums leading-tight">
                  {formatTime(telemetryData.lapTime)}
                </div>
                {telemetryData.penaltySeconds > 0 && (
                  <span className="text-[8px] sm:text-[8.5px] font-mono font-bold text-red-400 bg-red-950/80 border border-red-500/40 px-1 py-0.5 rounded tabular-nums">
                    +{telemetryData.penaltySeconds}s
                  </span>
                )}
              </div>
              <div className="hidden xs:block text-[8px] sm:text-[8.5px] text-neutral-400 font-mono tabular-nums leading-none">
                Mejor: {telemetryData.bestLap ? formatTime(telemetryData.bestLap) : '--:--.---'}
              </div>
            </div>
          </div>

          {/* Center: High-Performance Speedometer & Tachometer */}
          <div className="flex items-center gap-2 sm:gap-3 bg-neutral-900/80 border border-white/10 rounded-xl px-2 sm:px-3 py-1 shadow-inner">
            {/* Gear Indicator */}
            <div className="flex items-center gap-0.5">
              <span className="text-[7.5px] sm:text-[8.5px] uppercase font-bold text-neutral-400">M</span>
              <span ref={gearValRef} className={`text-sm sm:text-base font-black font-mono leading-none ${telemetryData.gear === -1 ? 'text-rose-400 animate-pulse' : 'text-amber-400'}`}>
                {telemetryData.gear === -1 ? 'R' : telemetryData.gear === 0 ? 'N' : telemetryData.gear}
              </span>
            </div>

            <div className="w-px h-3.5 bg-white/15" />

            {/* Speed Display */}
            <div className="flex items-baseline gap-1">
              <span ref={speedValRef} className={`text-sm sm:text-lg font-black font-mono tracking-tight tabular-nums leading-none ${
                hasPuncture
                  ? 'text-red-400 animate-pulse'
                  : telemetryData.isDamageLimiterActive && telemetryData.speedKmh >= (telemetryData.dynamicMaxSpeedKmh || 325) - 4
                  ? 'text-amber-400'
                  : 'text-white'
              }`}>
                {telemetryData.speedKmh}
              </span>
              <div className="flex flex-col leading-none">
                <span className="text-[7.5px] sm:text-[8.5px] font-bold text-neutral-400">KM/H</span>
                {telemetryData.isDamageLimiterActive && (
                  <span className={`text-[7px] font-mono font-black ${
                    (telemetryData.structuralIntegrity || 1) <= 0.22 ? 'text-red-400 animate-pulse' : 'text-amber-400'
                  }`}>
                    MÁX:{telemetryData.dynamicMaxSpeedKmh}
                  </span>
                )}
              </div>
            </div>

            <div className="hidden sm:block w-px h-3.5 bg-white/15" />

            {/* RPM Tachometer */}
            <div className="hidden lg:flex items-center gap-1.5">
              <div className="w-14 sm:w-20 h-1.5 bg-neutral-950 rounded-full overflow-hidden border border-white/10">
                <div
                  ref={rpmBarRef}
                  className={`h-full rounded-full ${
                    isRedline
                      ? 'bg-gradient-to-r from-emerald-500 via-amber-400 to-red-600 animate-pulse'
                      : 'bg-gradient-to-r from-emerald-500 via-amber-400 to-red-500'
                  }`}
                  style={{ width: `${rpmPercent}%` }}
                />
              </div>
              <span ref={rpmValRef} className={`text-[8.5px] font-mono font-bold tabular-nums ${isRedline ? 'text-red-400 animate-pulse' : 'text-neutral-400'}`}>
                {(acousticRpm(telemetryData.rpm) / 1000).toFixed(1)}k
              </span>
            </div>
          </div>

          {/* F1 DRS Cockpit Control Button (Header) */}
          {onToggleDRS && (
            <button
              type="button"
              disabled={!telemetryData.isDrsAvailable}
              aria-pressed={telemetryData.isDrsOpen}
              onPointerDown={handleDrsTrigger}
              onClick={handleDrsTrigger}
              title={
                !telemetryData.isDrsAvailable
                  ? barcelonaMap
                    ? 'DRS no disponible. Las zonas de activación aparecen en verde en el mapa.'
                    : 'DRS bloqueado (en boxes, salida o alerón/neumáticos dañados)'
                  : telemetryData.isDrsOpen
                    ? 'Cerrar DRS (Freno automático o Tocar botón)'
                    : 'Activar DRS Manual (Boost de velocidad y aceleración)'
              }
              className={`pointer-events-auto px-2 sm:px-3 py-1 sm:py-1.5 rounded-xl border transition-all active:scale-95 flex items-center gap-1.5 select-none shadow-lg touch-none ${
                !telemetryData.isDrsAvailable
                  ? 'bg-neutral-900/60 text-neutral-500 border-white/10 opacity-60 cursor-not-allowed'
                  : telemetryData.isDrsOpen
                    ? 'bg-emerald-500 text-neutral-950 border-emerald-300 shadow-[0_0_24px_rgba(16,185,129,0.85)] ring-2 ring-emerald-400 font-black scale-105 cursor-pointer'
                    : 'bg-neutral-900/90 text-cyan-300 border-cyan-400/60 shadow-[0_0_16px_rgba(6,182,212,0.3)] hover:border-cyan-300 font-extrabold ring-1 ring-cyan-400/30 cursor-pointer'
              }`}
            >
              <Wind className={`w-3.5 h-3.5 ${telemetryData.isDrsOpen ? 'animate-bounce text-neutral-950' : telemetryData.isDrsAvailable ? 'text-cyan-300' : 'text-neutral-500'}`} />
              <div className="flex flex-col text-left leading-none">
                <div className="flex items-center gap-1">
                  <span className="text-[9.5px] sm:text-[10.5px] font-black tracking-wider uppercase">
                    DRS
                  </span>
                  {telemetryData.isDrsOpen && (
                    <span className="text-[7.5px] px-1 py-0.2 bg-neutral-950 text-emerald-400 rounded font-black tracking-tight">
                      +BOOST
                    </span>
                  )}
                </div>
                <span className={`text-[6.5px] sm:text-[7.5px] uppercase font-bold tracking-tight ${
                  telemetryData.isDrsOpen
                    ? 'text-neutral-900'
                    : telemetryData.isDrsAvailable
                      ? 'text-cyan-200'
                      : 'text-neutral-500'
                }`}>
                  {telemetryData.isDrsOpen ? 'ABIERTO' : telemetryData.isDrsAvailable ? 'LISTO' : 'BLOQ.'}
                </span>
              </div>
            </button>
          )}

          {/* Right: Quick Action Controls (Camera, Fullscreen, Pit Stop, Pause) */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 max-[510px]:basis-full max-[510px]:justify-evenly">
            {/* Quick Camera Switcher */}
            <button
              onClick={onSwitchCamera}
              title="Cambiar vista de cámara"
              className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl bg-neutral-800/80 hover:bg-neutral-700 text-neutral-300 hover:text-white border border-white/5 transition-all active:scale-95 flex items-center gap-1"
            >
              <Camera className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="hidden lg:inline text-[9px] font-bold uppercase tracking-wider text-neutral-300">
                {telemetryData.cameraMode === 'hood' && 'Morro'}
                {telemetryData.cameraMode === 'bumper' && 'Alerón'}
                {telemetryData.cameraMode === 'orbit' && 'Aéreo'}
                {telemetryData.cameraMode === 'chase' && (telemetryData.cameraDistance === 'near' ? 'Cerca' : telemetryData.cameraDistance === 'far' ? 'Lejos' : 'Cámara')}
              </span>
            </button>

            {/* Fullscreen Toggle Button */}
            {onToggleFullscreen && (
              <button
                onClick={onToggleFullscreen}
                title={isFullscreen ? 'Salir de pantalla completa' : 'Poner juego en pantalla completa'}
                className="p-1.5 sm:px-2 sm:py-1.5 rounded-xl bg-neutral-800/80 hover:bg-neutral-700 text-neutral-300 hover:text-white border border-white/5 transition-all active:scale-95 flex items-center gap-1"
              >
                {isFullscreen ? (
                  <Minimize className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                ) : (
                  <Maximize className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                )}
                <span className="hidden lg:inline text-[9px] font-bold uppercase tracking-wider text-neutral-300">
                  {isFullscreen ? 'Ventana' : 'Pantalla Completa'}
                </span>
              </button>
            )}

            {/* Quick Pit Stop Request Button */}
            {onRequestPitStop && (
              <button
                onClick={onRequestPitStop}
                title="Avisar al equipo / Entrar a Boxes para cambio de neumáticos"
                disabled={telemetryData.isInPit}
                className={`p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border transition-all active:scale-95 flex items-center gap-1.5 font-bold ${
                  telemetryData.isInPit
                    ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40 cursor-default'
                    : hasPuncture
                    ? 'bg-red-600 text-white border-red-400 shadow-lg shadow-red-950/80 animate-bounce'
                    : telemetryData.isBoxRequested
                    ? 'bg-amber-500/90 text-neutral-950 border-amber-300 shadow-[0_0_14px_rgba(245,158,11,0.5)] ring-1 ring-amber-400 animate-pulse font-black'
                    : 'bg-neutral-900/80 hover:bg-neutral-800 text-neutral-300 hover:text-white border-white/10 hover:border-amber-400/40'
                }`}
              >
                <Radio className={`w-3.5 h-3.5 shrink-0 ${telemetryData.isBoxRequested ? 'text-neutral-950 animate-pulse' : 'text-amber-400'}`} />
                <span className="text-[9px] uppercase tracking-wider hidden xs:inline">
                  {telemetryData.isInPit
                    ? 'En Boxes'
                    : hasPuncture
                    ? '¡BOX NOW!'
                    : telemetryData.isBoxRequested
                    ? 'BOX: LISTO'
                    : 'BOX'}
                </span>
              </button>
            )}

            {/* Subtle Return to Mode Selection Button */}
            {onReturnToModes && (
              <button
                onClick={onReturnToModes}
                title="Volver a la selección de modos"
                className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl bg-neutral-800/80 hover:bg-neutral-700 text-neutral-300 hover:text-cyan-300 border border-white/10 transition-all active:scale-95 flex items-center gap-1"
              >
                <LayoutGrid className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span className="hidden lg:inline text-[9px] font-bold uppercase tracking-wider">
                  Modos
                </span>
              </button>
            )}

            {/* Audio Diagnostic Solo Active Badge */}
            {telemetryData.audioSoloLayer && telemetryData.audioSoloLayer !== 'all' && (
              <button
                onClick={onOpenPause}
                title="Capa de audio en Solo. Pulsa para abrir diagnóstico en pausa"
                className="px-2 py-1 rounded-xl bg-teal-500/20 hover:bg-teal-500/30 text-teal-300 border border-teal-500/40 text-[9px] font-black uppercase flex items-center gap-1 transition-all active:scale-95"
              >
                <Radio className="w-3 h-3 text-teal-400 animate-pulse" />
                <span>Solo: {telemetryData.audioSoloLayer}</span>
              </button>
            )}

            {/* Pause Menu Trigger Button */}
            <button
              onClick={onOpenPause}
              title="Menú de Pausa"
              className="p-1.5 sm:p-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 hover:text-white border border-amber-500/40 transition-all active:scale-95 flex items-center justify-center font-bold"
            >
              <Pause className="w-3.5 h-3.5 fill-current" />
            </button>
          </div>
        </div>

        <div className="self-center empty:hidden flex flex-col gap-1 items-center text-[10px] sm:text-xs font-semibold max-w-[92vw] min-[740px]:max-w-[calc(100vw-510px)] min-[740px]:absolute min-[740px]:top-[calc(100%+6px)] z-30" role="status">
          {telemetryData.safety && <div className={`rounded px-2 py-1 text-center font-bold tabular-nums text-black ${telemetryData.safety.phase==='green'?'bg-emerald-400':'bg-amber-300'}`}>
            {telemetryData.safety.phase==='green' ? 'BANDERA VERDE · RELANZAMIENTO' : <>
              <div>{telemetryData.safety.phase==='in'?'SC SE RETIRA':'SAFETY CAR'} · {telemetryData.safety.handover?'REAGRUPAMIENTO':'SIN ADELANTAR'}</div>
              <div>{telemetryData.safety.handover ? 'Retomas el control en '+Math.ceil(telemetryData.safety.handover)+' s' : telemetryData.safety.warning || (telemetryData.safety.cleanup?'Comisarios en pista':telemetryData.safety.phase==='in'?'Espera la bandera verde':telemetryData.safety.gap>0&&telemetryData.safety.gap<110?'A '+telemetryData.safety.gap+' m del SC':'Sigue al coche de delante')} · {telemetryData.safety.remaining} m</div>
            </>}
          </div>}
          {telemetryData.penaltyAlert&&<span className="rounded border-l-2 border-rose-500 bg-black/85 px-2 py-1 text-white">+5 s · {telemetryData.penaltyAlert.subtext}</span>}
          {!telemetryData.isInPit && (telemetryData.isTotaled||hasPuncture||telemetryData.isDamageLimiterActive||telemetryData.engineTemp>=112||
            (telemetryData.coolantLeakIntensity??0)>.15||(telemetryData.oilLeakIntensity??0)>.15||isTireCliff||isWheelspin) &&
            <div className="bg-neutral-950/85 text-amber-200 rounded border-l-2 border-orange-400 px-2 py-1 flex gap-2 items-center">
              {telemetryData.isTotaled ? 'Abandono · '+(telemetryData.dnfReason || 'Daño crítico') :
                hasPuncture ? 'Pinchazo · Entra en boxes' : telemetryData.engineTemp>=112 ? 'Motor · '+telemetryData.engineTemp+' °C' :
                (telemetryData.coolantLeakIntensity??0)>.15?'Fuga de refrigerante':(telemetryData.oilLeakIntensity??0)>.15?'Fuga de aceite':
                telemetryData.isDamageLimiterActive ? 'Daños · Máx. '+telemetryData.dynamicMaxSpeedKmh+' km/h' : isTireCliff?'Neumáticos al límite':'Pérdida de tracción'}
              {telemetryData.isTotaled&&onResetCar&&<button className="pointer-events-auto underline" onClick={onResetCar}>Reiniciar</button>}
            </div>}
        </div>

        {/* Top: Compact Non-Intrusive Pit Telemetry Pill */}
        {telemetryData.isInPit && (
          <div className="bg-neutral-950/85 backdrop-blur-md border border-emerald-500/40 rounded-xl px-2.5 py-1 text-center shadow-lg shadow-black/70 max-w-[215px] sm:max-w-[230px] mx-auto flex flex-col gap-0.5 pointer-events-auto animate-in fade-in zoom-in-95 duration-200 transition-all">
            {telemetryData.broadcastCamName && (
              <div className="flex items-center justify-center gap-1 text-[7px] font-bold text-red-300 uppercase tracking-widest leading-none">
                <span className="w-1 h-1 rounded-full bg-red-500 animate-ping inline-block shrink-0" />
                <span>DIRECTO · {telemetryData.broadcastCamName}</span>
              </div>
            )}
            <div className="flex items-center justify-between text-[8px] font-bold tracking-wider uppercase">
              <span className="text-emerald-400 flex items-center gap-1 font-semibold truncate max-w-[140px]">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse inline-block shrink-0" />
                <span>
                  BOX · {
                    (telemetryData.pitPhase === 'servicing' || telemetryData.pitPhase === 'service') ? 'SERVICIO' :
                    (telemetryData.pitPhase === 'docking') ? 'EN CAJÓN' :
                    (telemetryData.pitPhase === 'jacks_up' || telemetryData.pitPhase === 'jacking') ? 'ELEVANDO' :
                    (telemetryData.pitPhase === 'jacks_down') ? 'LISTO' :
                    (telemetryData.pitPhase === 'released' || telemetryData.pitPhase === 'exit_autopilot' || telemetryData.pitPhase === 'exit') ? 'SALIDA' :
                    (telemetryData.pitPhase === 'entry_autopilot' || telemetryData.pitPhase === 'entry') ? 'ENTRADA' : 'PARADA'
                  }
                </span>
              </span>
              <span ref={pitTimeRef} className="font-mono font-bold text-emerald-300 tabular-nums text-[10.5px]">
                {(telemetryData.pitPhase === 'entry_autopilot' || telemetryData.pitPhase === 'exit_autopilot' || telemetryData.pitPhase === 'released') ? '60 KM/H' : telemetryData.pitPhase === 'none' ? 'LIBRE' : `${telemetryData.pitTimeRemaining.toFixed(1)}s`}
              </span>
            </div>
            <div className="w-full h-1 bg-neutral-800/80 rounded-full overflow-hidden mt-0.5">
              <div
                ref={pitProgressRef}
                className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-150"
                style={{ width: `${Math.min(100, telemetryData.pitProgress * 100)}%` }}
              />
            </div>
          </div>
        )}

        {/* LUZ VERDE, ¡SAL! BANNER (0.6s) */}
        {telemetryData.isGreenLightExit && (
          <div className="bg-gradient-to-r from-emerald-600 via-green-500 to-emerald-600 border-2 border-emerald-300 text-neutral-950 font-black rounded-2xl px-6 py-2 text-center shadow-2xl shadow-emerald-500/80 max-w-sm mx-auto flex items-center justify-center gap-2 pointer-events-none animate-in zoom-in-105 duration-150">
            <span className="w-3.5 h-3.5 rounded-full bg-white animate-ping shrink-0" />
            <span className="text-sm sm:text-base tracking-wider uppercase font-black drop-shadow">
              Luz verde, ¡ Sal !
            </span>
          </div>
        )}

        {/* Victory Banner (Multiplayer Finish) */}
        {raceWinner && (
          <div className="bg-gradient-to-r from-amber-600 via-yellow-500 to-amber-600 border-2 border-yellow-300 rounded-3xl px-5 py-2.5 text-center shadow-2xl shadow-amber-950/80 max-w-md mx-auto flex items-center justify-center gap-3 pointer-events-auto animate-bounce">
            <Trophy className="w-6 h-6 text-neutral-950 fill-current shrink-0" />
            <div className="flex flex-col text-left">
              <span className="text-[9px] font-black uppercase tracking-widest text-neutral-950">
                ¡GANADOR DE LA CARRERA 1 VS 1!
              </span>
              <span className="text-base sm:text-lg font-black text-neutral-950 font-mono tracking-tight leading-none">
                {raceWinner.name} ({raceWinner.id === myPlayerId ? '¡ERES TÚ!' : 'RIVAL'})
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="flex w-full justify-between items-start gap-1 mt-1.5">
      {/* Top Left Floating Solo Free Practice / Time Trial Timing Widget */}
      {telemetryData.isFreePractice && (
        <div className="pointer-events-auto z-10 flex flex-col gap-1.5 w-[min(45vw,185px)] sm:w-[220px] bg-neutral-950/90 border border-cyan-500/30 rounded-2xl p-2.5 shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/10 pb-1 text-[8px] sm:text-[8.5px] font-black tracking-widest text-cyan-400 uppercase">
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping inline-block" />
              VUELTAS LIBRES · TIME TRIAL
            </span>
          </div>

          <div className="flex flex-col gap-1 font-mono text-[9px] sm:text-[10px]">
            <div className="flex items-center justify-between px-2 py-1 rounded-xl bg-neutral-900/80 border border-white/5">
              <span className="text-neutral-400 text-[8px] uppercase font-bold">RÉCORD PERSONAL:</span>
              <span className="font-black text-amber-400 tabular-nums">
                {telemetryData.bestLap ? formatTime(telemetryData.bestLap) : '--:--,---'}
              </span>
            </div>

            <div className="flex items-center justify-between px-2 py-1 rounded-xl bg-neutral-900/80 border border-white/5">
              <span className="text-neutral-400 text-[8px] uppercase font-bold">VUELTA ACTUAL:</span>
              <span className="font-bold text-white tabular-nums">
                <span ref={practiceClock}>{formatTime(telemetryData.lapTime)}</span>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Live timing */}
      {!telemetryData.isFreePractice && telemetryData.careerLeaderboard && telemetryData.careerLeaderboard.length > 0 && (
        <div className="pointer-events-auto z-10 flex flex-col gap-1 w-[min(45vw,190px)] sm:w-[230px] bg-neutral-950/90 border border-white/10 rounded-2xl p-2 shadow-2xl">
          <button data-pad-hud="positions" onClick={()=>setExpanded(v=>!v)} aria-expanded={expanded||!!telemetryData.careerResultsFinal} className="flex items-center justify-between border-b border-white/10 py-1 text-[9px] uppercase font-bold">
            <span>{telemetryData.careerResultsFinal?'Resultado final':`P${playerIndex+1} / ${telemetryData.careerLeaderboard.length}`}</span>
            <span>{telemetryData.careerResultsFinal?'Tiempo':expanded?'Contraer −':'Clasificación +'}</span>
          </button>

          {/* Keep the leader and cars fighting the player in view */}
          <div className={expanded || telemetryData.careerResultsFinal ? 'flex flex-col gap-1 max-h-[45dvh] overflow-y-auto touch-pan-y' : 'flex flex-col gap-1'}>
            {telemetryData.careerLeaderboard.filter((_, idx) =>
              expanded || telemetryData.careerResultsFinal || idx === 0 || Math.abs(idx - playerIndex) <= 1 || (playerIndex <= 1 && idx < 4)
            ).map((entry) => {
              const compCss = TIRE_COMPOUNDS[entry.currentCompound]?.colorCss || '#ef4444';
              return (
                <div
                  key={entry.id}
                  className={`flex items-center justify-between px-1.5 py-1 rounded-xl text-[8px] sm:text-[9px] font-mono font-bold transition-all border ${
                    entry.isPlayer
                       ? 'bg-blue-600/25 border-blue-500/50 text-white shadow-sm ring-1 ring-blue-400/30'
                      : 'bg-neutral-900/60 border-white/5 text-neutral-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 overflow-hidden">
                    {/* Position */}
                    <span className={`w-3.5 text-center font-black ${entry.position === 1 ? 'text-amber-400' : 'text-neutral-400'}`}>
                      P{entry.position}
                    </span>
                    {/* Team Color Strip */}
                    <span className="w-1 h-3 rounded-full shrink-0" style={{ backgroundColor: entry.teamColorCss }} />
                    {/* Driver Code */}
                    <span className="font-black text-white tracking-wider truncate max-w-[42px] sm:max-w-[65px]">
                      {entry.driverCode}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {expanded&&entry.lastLapTime!=null&&<span className="hidden sm:inline text-neutral-400" title="Última vuelta">{formatTime(entry.lastLapTime)}</span>}
                    {/* Gap */}
                    <span className={`text-[7.5px] sm:text-[8.5px] tabular-nums font-mono ${entry.position === 1 ? 'text-amber-400 font-black' : 'text-neutral-200 font-bold'}`}>
                      {entry.isFinished && entry.position===1 ? formatTime(entry.totalRaceTime) : entry.gapToLeaderFormatted}
                    </span>

                    {entry.hasPenalty && <span className="text-amber-400">+{entry.penaltySeconds}s</span>}
                    {/* Compound Badge */}
                    <span
                      className="px-1 py-0.5 rounded text-[7px] font-black uppercase border leading-none shrink-0"
                      style={{
                        backgroundColor: `${compCss}22`,
                        borderColor: `${compCss}66`,
                        color: compCss,
                      }}
                    >
                      {entry.currentCompound.charAt(0).toUpperCase()}
                    </span>

                    {/* Pit count / Box indicator */}
                    <span className="text-[7px] text-neutral-400 font-bold shrink-0">
                      {entry.disqualified ? 'DSQ' : entry.retired ? 'DNF' : entry.isFinished ? 'FIN' : entry.isInPit ? 'BOX' : `×${entry.pitStopsCount}`}
                    </span>

                    {/* Mandatory 2-Compound Rule Status Badge */}
                    {telemetryData.careerConfig?.requiresTwoCompounds && (
                      <span title={entry.hasSatisfiedTireRule ? 'Cumple regla de 2 compuestos' : 'Pendiente usar 2º compuesto'}>
                        {entry.hasSatisfiedTireRule ? (
                          <span className="text-emerald-400 text-[8px]">✓</span>
                        ) : (
                          <span className="text-amber-400 text-[8px] animate-pulse">⚠️</span>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Top Right Floating Compact & Subtle Tire Status & Next Pit Strategy Selector */}
      <div className="pointer-events-auto ml-auto z-20 flex flex-col items-end gap-1.5">
        <div className="bg-neutral-950/95 hover:bg-neutral-950 transition-colors border border-white/10 rounded-2xl p-2 shadow-2xl flex flex-col gap-1.5 w-[min(45vw,185px)] sm:w-[215px] max-h-[60dvh] overflow-y-auto touch-pan-y">
          
          <button data-pad-hud="tyres" className="flex items-center justify-between gap-1 min-h-6 font-bold text-[10px]" aria-expanded={tyres} onClick={()=>{
            try {localStorage.setItem('apex_tyres',tyres?'hidden':'visible')}catch{}
            showTyres(!tyres)
          }}>
            <Disc className="w-3 h-3" style={{ color: currentCompound.colorCss }} />
            <span>NEUMÁTICOS · {currentCompound.code}</span>
            <span>{tyres?'−':'+'}</span>
          </button>
          {tyres && <>
          {/* Micro 4-Wheel Degradation Grid (FL, FR, RL, RR) */}
          <div className="grid grid-cols-2 gap-1 text-[7.5px]">
            {[
              { idx: 0, label: 'D-IZQ' },
              { idx: 1, label: 'D-DER' },
              { idx: 2, label: 'T-IZQ' },
              { idx: 3, label: 'T-DER' },
            ].map(({ idx, label }) => {
              const b = getTireStatusBadge(idx);
              const gripPct = Math.round((gripIndices[idx] || 1) * 100);
              const isFlat = (flatSpots[idx] || 0) > 0.15;

              return (
                <div key={label} className={`rounded-md border p-1 flex flex-col justify-between gap-0.5 ${b.bg}`}>
                  <div className="flex items-center justify-between font-bold leading-tight">
                    <span className="opacity-80 flex items-center gap-0.5">
                      {label}
                      {isFlat && <span className="bg-red-600 text-white rounded px-0.5 text-[6px] font-black">PLN</span>}
                    </span>
                    <span className="tabular-nums">{b.text}</span>
                  </div>
                  <div className="flex items-center justify-between text-[6.5px] leading-none mt-0.5">
                    <span className="text-neutral-400 font-medium">AGARRE</span>
                    <span className="opacity-75 font-mono">G:{gripPct}%</span>
                  </div>
                  {/* Micro Grip Meter */}
                  <div className="w-full bg-neutral-900/80 rounded-full h-1 overflow-hidden mt-0.5 border border-white/5">
                    <div
                      className={`h-full transition-all duration-300 ${
                        gripPct > 75 ? 'bg-emerald-400' : gripPct > 45 ? 'bg-amber-400' : 'bg-red-500 animate-pulse'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(5, gripPct))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Modern & Non-Invasive Next Pit Stop Compound Selector */}
          <div className="flex flex-col gap-1 pt-1 border-t border-white/10">
            <div className="flex items-center justify-between text-[7px] uppercase font-bold tracking-wider text-neutral-400">
              {telemetryData.isInPit ? (
                <span className="flex items-center gap-1 text-amber-300 font-black">
                  <Lock className="w-2.5 h-2.5 stroke-[2.5] text-amber-400" />
                  BOX · BLOQUEADO
                </span>
              ) : (
                <span>SIGUIENTE PARADA</span>
              )}
              <span className="font-mono text-white font-black">
                {nextCompoundType === 'soft' && 'SOFT'}
                {nextCompoundType === 'medium' && 'MED'}
                {nextCompoundType === 'hard' && 'HARD'}
              </span>
            </div>

            {/* Segmented Selector Buttons */}
            <div className={`grid grid-cols-3 gap-1 bg-neutral-900/90 p-0.5 rounded-lg border transition-opacity ${
              telemetryData.isInPit ? 'border-amber-500/30 opacity-50 pointer-events-none' : 'border-white/5 pointer-events-auto'
            }`}>
              {/* Soft (C3 Red) */}
              <button
                type="button"
                disabled={telemetryData.isInPit}
                onClick={(e) => handleChooseNextCompound(e, 'soft')}
                onPointerDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                title={telemetryData.isInPit ? 'Estrategia bloqueada en boxes' : 'Elegir compuesto Blando (C3 Rojo) para el próximo cambio'}
                className={`py-1 rounded-md text-[7.5px] sm:text-[8px] font-black uppercase transition-all flex items-center justify-center gap-1 select-none touch-manipulation ${
                  telemetryData.isInPit ? 'cursor-not-allowed' : 'cursor-pointer pointer-events-auto'
                } ${
                  nextCompoundType === 'soft'
                    ? 'bg-red-600 text-white shadow-md shadow-red-950/80 ring-1 ring-red-400'
                    : 'text-neutral-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
                <span>S</span>
                {nextCompoundType === 'soft' && <Check className="w-2.5 h-2.5 stroke-[3]" />}
              </button>

              {/* Medium (C2 Yellow) */}
              <button
                type="button"
                disabled={telemetryData.isInPit}
                onClick={(e) => handleChooseNextCompound(e, 'medium')}
                onPointerDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                title={telemetryData.isInPit ? 'Estrategia bloqueada en boxes' : 'Elegir compuesto Medio (C2 Amarillo) para el próximo cambio'}
                className={`py-1 rounded-md text-[7.5px] sm:text-[8px] font-black uppercase transition-all flex items-center justify-center gap-1 select-none touch-manipulation ${
                  telemetryData.isInPit ? 'cursor-not-allowed' : 'cursor-pointer pointer-events-auto'
                } ${
                  nextCompoundType === 'medium'
                    ? 'bg-amber-500 text-neutral-950 shadow-md shadow-amber-950/80 ring-1 ring-amber-300 font-black'
                    : 'text-neutral-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-yellow-400" />
                <span>M</span>
                {nextCompoundType === 'medium' && <Check className="w-2.5 h-2.5 stroke-[3]" />}
              </button>

              {/* Hard (C1 White) */}
              <button
                type="button"
                disabled={telemetryData.isInPit}
                onClick={(e) => handleChooseNextCompound(e, 'hard')}
                onPointerDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                title={telemetryData.isInPit ? 'Estrategia bloqueada en boxes' : 'Elegir compuesto Duro (C1 Blanco) para el próximo cambio'}
                className={`py-1 rounded-md text-[7.5px] sm:text-[8px] font-black uppercase transition-all flex items-center justify-center gap-1 select-none touch-manipulation ${
                  telemetryData.isInPit ? 'cursor-not-allowed' : 'cursor-pointer pointer-events-auto'
                } ${
                  nextCompoundType === 'hard'
                    ? 'bg-neutral-100 text-neutral-950 shadow-md ring-1 ring-white font-black'
                    : 'text-neutral-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-white" />
                <span>H</span>
                {nextCompoundType === 'hard' && <Check className="w-2.5 h-2.5 stroke-[3]" />}
              </button>
            </div>
          </div>
          </>}
        </div>
      </div>
      </div>
    </div>
  );
});
