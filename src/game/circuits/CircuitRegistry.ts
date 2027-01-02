/**
 * CircuitRegistry.ts - Central Catalog & Factory for all Simulation Tracks
 * Decouples circuit selection completely from physics and game loops.
 */

import { CircuitId, ICircuitDefinition } from './ICircuit';
import { SquareCircuitConfig } from './square/SquareCircuitConfig';
import { MonacoCircuitConfig } from './monaco/MonacoCircuitConfig';
import { BarcelonaCircuitConfig } from './barcelona/BarcelonaCircuitConfig';

export const AVAILABLE_CIRCUITS: ICircuitDefinition[] = [
  SquareCircuitConfig,
  BarcelonaCircuitConfig,
  MonacoCircuitConfig,
];

export { DEFAULT_CIRCUIT_ID } from './ICircuit';

export function getCircuit(id?: CircuitId | string | null): ICircuitDefinition {
  if (!id) return SquareCircuitConfig;
  const found = AVAILABLE_CIRCUITS.find((c) => c.id === id);
  return found || SquareCircuitConfig;
}
