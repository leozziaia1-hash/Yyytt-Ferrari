import { ICircuitDefinition, ITrackWorld } from '../circuits/ICircuit';
import { hasBrokenSuspension } from '../damage/VehicleDamageMath';
import { VehiclePhysics, CarInputs } from '../physics/VehiclePhysics';
import { sectorAt } from './Formation';
import { TrackPose } from '../ai/Racecraft';
import { crossingTime } from './RaceControl';
import { evaluatePlayerDrsState } from './DrsLogic';

/**
 * RaceLoopManager - Lap Timing, Sector Splits, DRS Zones, and Telemetry Records
 * Handles racing logic cleanly, saving records without frame drops.
 */
export class RaceLoopManager {
  private escortPose = new TrackPose();
  private escortedLap = false;
  public lastLapTime: number | null = null;
  public currentLapTime: number = 0;
  public bestLapTime: number | null = null;
  public lapCount: number = 1;
  public currentSector: number = 0;

  // DRS Management
  public playerDrsEligible: boolean = false;
  public playerInDrsZone: boolean = false;
  public lastPlayerDrsDetectionId: string | null = null;

  public activeCircuit: ICircuitDefinition;

  constructor(activeCircuit: ICircuitDefinition) {
    this.activeCircuit = activeCircuit;
    this.loadStoredBestLap();
  }

  public setCircuit(newCircuit: ICircuitDefinition): void {
    this.activeCircuit = newCircuit;
    this.currentSector = 0;
    this.currentLapTime = 0;
    this.lastLapTime = null;
    this.escortedLap = false;
    this.lapCount = 1;
    this.playerDrsEligible = false;
    this.playerInDrsZone = false;
    this.lastPlayerDrsDetectionId = null;
    this.loadStoredBestLap();
  }

  public resetRaceState(laps: number = 1): void {
    this.currentSector = 0;
    this.currentLapTime = 0;
    this.lastLapTime = null;
    this.escortedLap = false;
    this.lapCount = laps;
    this.playerDrsEligible = true;
    this.playerInDrsZone = false;
    this.lastPlayerDrsDetectionId = null;
  }

  public loadStoredBestLap(): void {
    try {
      const stored = localStorage.getItem(`apex_best_lap_${this.activeCircuit.id}`);
      this.bestLapTime = stored ? parseFloat(stored) : null;
    } catch {
      this.bestLapTime = null;
    }
  }

  public saveBestLap(time: number): void {
    this.bestLapTime = time;
    try {
      localStorage.setItem(`apex_best_lap_${this.activeCircuit.id}`, time.toString());
    } catch {}
  }

  public updateLapProgress(
    x: number,
    z: number,
    track: ITrackWorld,
    dt = 0,
    previousX = x,
    escorted = false
  ) {
    this.escortedLap ||= escorted;
    this.currentLapTime += dt;
    if (escorted) {
      const pose = this.escortPose.locate(this.activeCircuit.waypoints, x, z, 0, 0);
      this.currentSector = sectorAt(this.activeCircuit, pose.s);
      return { newSector: this.currentSector, lapCompleted: false };
    }
    const result = this.activeCircuit.checkSectorProgress(x, z, this.currentSector);
    this.currentSector = result.newSector;
    if (result.lapCompleted) {
      const line = this.activeCircuit.id === 'square_apex' ? -10 : 0;
      const split = crossingTime(this.currentLapTime, dt, line, previousX, x);
      this.lastLapTime = split;
      this.currentLapTime -= split;
      if (!this.escortedLap && split > 0 && (!this.bestLapTime || split < this.bestLapTime))
        this.saveBestLap(split);
      this.lapCount++;
      this.escortedLap = false;
      track?.resetDynamicProps?.();
    }
    return result;
  }

  public updateDRSSystem(
    _dt: number,
    physics: VehiclePhysics,
    inputs: CarInputs,
    _isFreePractice: boolean,
    _isMultiplayer: boolean,
    isControlsLocked: boolean = false
  ): void {
    const drsZones = this.activeCircuit?.drsZones;
    const evaluation = evaluatePlayerDrsState({
      circuitId: this.activeCircuit.id,
      drsZones,
      brake: inputs.brake,
      inputDrs: Boolean(inputs.drs),
      hasAnyPuncture: physics.hasAnyPuncture,
      hasBrokenSuspension: hasBrokenSuspension(physics.damage),
      drsFlapBroken: physics.damage.drsFlapBroken,
      rearWingLeftDetached: physics.damage.rearWingLeftDetached,
      rearWingRightDetached: physics.damage.rearWingRightDetached,
      isTotaled: Boolean(physics.damage.isTotaled),
      isInPitStop: physics.isInPitStop,
      isManagedPitSequence: physics.isManagedPitSequence,
      isControlsLocked,
      carX: physics.position.x,
      carZ: physics.position.z,
    });

    this.playerInDrsZone = evaluation.inDrsZone;
    this.playerDrsEligible = evaluation.isDrsAvailable;
    physics.isDrsAvailable = evaluation.isDrsAvailable;
    physics.isDrsOpen = evaluation.isDrsOpen;

    if (evaluation.shouldClearInputDrs) {
      inputs.drs = false;
    }
  }
}
