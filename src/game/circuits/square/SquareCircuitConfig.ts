/**
 * SquareCircuitConfig.ts - Original Square Apex Circuit Definition
 * Encapsulates the existing 974.76m square track layout into the ICircuitDefinition standard.
 * Retains 100% backward compatibility and identical gameplay physics.
 */

import { ICircuitDefinition, ITrackWorld } from '../ICircuit';
import { TrackBuilder } from '../../world/TrackBuilder';
import {
  SHARED_CIRCUIT_WAYPOINTS,
  CIRCUIT_TOTAL_LENGTH,
  CIRCUIT_RACE_PACE_SPEED,
  SQUARE_CIRCUIT_PIT_ZONE,
} from '../../career/CircuitWaypoints';

export const SquareCircuitConfig: ICircuitDefinition = {
  id: 'square_apex',
  name: 'Circuit 1',
  tagline: 'Circuito urbano técnico de 4 vértices de 90° con alta exigencia de tracción',
  country: 'Monaco / Urban',
  flagEmoji: '🇲🇨',
  totalLength: CIRCUIT_TOTAL_LENGTH,
  racePaceSpeed: CIRCUIT_RACE_PACE_SPEED,
  expectedLapTimeSec: 16.8,
  cornersCount: 4,
  topSpeedKmh: 345,
  drsZonesCount: 0,
  drsZones: [],
  waypoints: SHARED_CIRCUIT_WAYPOINTS,
  pitZone: { ...SQUARE_CIRCUIT_PIT_ZONE },
  gridSlots: {
    player: {
      x: -18.0,
      z: -128.0,
      yaw: Math.PI / 2,
    },
    ai: (slot: number) => {
      const isOffsetLane = slot % 2 === 1;
      return {
        x: -18.0 - slot * 8.0,
        z: isOffsetLane ? -132.0 : -128.0,
        yaw: Math.PI / 2,
      };
    },
  },
  checkSectorProgress: (x: number, z: number, currentSector: number) => {
    // Exact original sector trigger bounds
    if (currentSector === 0 && x > 40 && z < -50) {
      return { newSector: 1, lapCompleted: false };
    } else if (currentSector === 1 && x > 50 && z > 40) {
      return { newSector: 2, lapCompleted: false };
    } else if (currentSector === 2 && x < -40 && z > 50) {
      return { newSector: 3, lapCompleted: false };
    } else if (currentSector === 3 && x < -50 && z < -40) {
      return { newSector: 4, lapCompleted: false };
    } else if (currentSector === 4 && z < -105 && x >= -10.0 && x <= 15.0) {
      return { newSector: 0, lapCompleted: true };
    }
    return { newSector: currentSector, lapCompleted: false };
  },
  minimapConfig: {
    viewBox: '0 0 100 100',
    svgTrackPath:
      'M 23.7 12.9 L 76.3 12.9 Q 87.1 12.9 87.1 23.7 L 87.1 76.3 Q 87.1 87.1 76.3 87.1 L 23.7 87.1 Q 12.9 87.1 12.9 76.3 L 12.9 23.7 Q 12.9 12.9 23.7 12.9 Z',
    pitLaneSvgPath: 'M 30.6 17.6 L 64.3 17.6',
    bounds: {
      minX: -140,
      maxX: 140,
      minZ: -140,
      maxZ: 140,
    },
  },
  createTrackBuilder: (): ITrackWorld => {
    return new TrackBuilder();
  },
};
