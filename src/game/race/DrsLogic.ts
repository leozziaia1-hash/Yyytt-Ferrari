import * as Monaco from '../circuits/monaco/MonacoLayout';
import type { CircuitId, DrsZoneConfig } from '../circuits/ICircuit';
import { projectTrack } from '../circuits/barcelona/BarcelonaLayout';

export interface DrsEvaluationInput {
  circuitId?: CircuitId;
  drsZones: readonly DrsZoneConfig[] | undefined;
  brake: number;
  inputDrs: boolean;
  hasAnyPuncture: boolean;
  hasBrokenSuspension?: boolean;
  drsFlapBroken: boolean;
  rearWingLeftDetached: boolean;
  rearWingRightDetached: boolean;
  isTotaled: boolean;
  isInPitStop: boolean;
  isManagedPitSequence: boolean;
  isControlsLocked: boolean;
  carX?: number;
  carZ?: number;
}

export interface DrsEvaluationResult {
  isDrsAvailable: boolean;
  isDrsOpen: boolean;
  shouldClearInputDrs: boolean;
  inDrsZone: boolean;
}

export interface DrsToggleResult {
  nextInputDrs: boolean;
  isDrsOpen: boolean;
}

export function hasDrsBlockingDamageOrState(input: Pick<
  DrsEvaluationInput,
  | 'hasAnyPuncture'
  | 'hasBrokenSuspension'
  | 'drsFlapBroken'
  | 'rearWingLeftDetached'
  | 'rearWingRightDetached'
  | 'isTotaled'
  | 'isInPitStop'
  | 'isManagedPitSequence'
  | 'isControlsLocked'
>): boolean {
  return (
    input.hasAnyPuncture ||
    Boolean(input.hasBrokenSuspension) ||
    input.drsFlapBroken ||
    input.rearWingLeftDetached ||
    input.rearWingRightDetached ||
    input.isTotaled ||
    input.isInPitStop ||
    input.isManagedPitSequence ||
    input.isControlsLocked
  );
}

/** The main straight crosses the timing line, so its interval wraps through zero. */
export function isInsideDrsZone(s: number, zones: readonly DrsZoneConfig[]): boolean {
  return zones.some(({ startDistance, endDistance }) =>
    startDistance <= endDistance
      ? s >= startDistance && s < endDistance
      : s >= startDistance || s < endDistance
  );
}

/**
 * Evaluates whether DRS is available and open for the player vehicle.
 * When a circuit defines no automatic DRS zones (drsZones.length === 0),
 * manual cockpit DRS is available anywhere on track as long as the rear wing,
 * tires, and race state allow deployment.
 */
export function evaluatePlayerDrsState(input: DrsEvaluationInput): DrsEvaluationResult {
  if (hasDrsBlockingDamageOrState(input)) {
    return {
      isDrsAvailable: false,
      isDrsOpen: false,
      shouldClearInputDrs: true,
      inDrsZone: false,
    };
  }

  let inDrsZone = true;
  if ((input.circuitId === 'barcelona_catalunya' || input.circuitId === 'monaco') && input.drsZones?.length) {
    const { carX, carZ } = input;
    inDrsZone = false;
    if (carX !== undefined && carZ !== undefined && Number.isFinite(carX) && Number.isFinite(carZ)) {
      const { s, lateral } = input.circuitId === 'monaco' ? Monaco.projectTrack(carX, carZ) : projectTrack(carX, carZ);
      inDrsZone = Math.abs(lateral) <= 9 && isInsideDrsZone(s, input.drsZones);
    }
  }
  const isDrsAvailable = inDrsZone;

  if (!inDrsZone || input.brake > 0.05) {
    return {
      isDrsAvailable,
      isDrsOpen: false,
      shouldClearInputDrs: true,
      inDrsZone,
    };
  }

  return {
    isDrsAvailable,
    isDrsOpen: Boolean(input.inputDrs),
    shouldClearInputDrs: false,
    inDrsZone,
  };
}

/**
 * Computes the next DRS state when the driver presses the DRS button or key.
 */
export function toggleManualDrsInput(
  currentInputDrs: boolean,
  isDrsAvailable: boolean,
  brake: number
): DrsToggleResult {
  if (!isDrsAvailable || brake > 0.05) {
    return {
      nextInputDrs: false,
      isDrsOpen: false,
    };
  }

  const next = !currentInputDrs;
  return {
    nextInputDrs: next,
    isDrsOpen: next,
  };
}
