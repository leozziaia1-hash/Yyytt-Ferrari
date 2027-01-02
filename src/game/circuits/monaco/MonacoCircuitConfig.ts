import type { ICircuitDefinition } from '../ICircuit';
import { LAP_LENGTH, PIT_ZONE, pitEntry, pitExit, projectTrack, sampleTrack, STEP } from './MonacoLayout';
import { computeMinimapPoint } from '../square/squareCircuitHelpers';
import { monacoSpeed } from '../../ai/MonacoAI';
import { MonacoTrackBuilder } from './MonacoTrackBuilder';

const waypoints = Array.from({ length: Math.round(LAP_LENGTH / STEP) }, (_, i) => {
  const { x, z, dx, dz, s } = sampleTrack(i * STEP);
  return {
    x,
    z,
    yaw: Math.atan2(dx, dz),
    accumulatedDistance: i * STEP,
    segmentLength: STEP,
    speedLimitKmh: monacoSpeed(s),
  };
});
function grid(slot: number) {
  const p = sampleTrack(113 - 8 * slot),
    d = slot % 2 === 0 ? -2.45 : 2.45;
  return { x: p.x - p.dz * d, z: p.z + p.dx * d, yaw: Math.atan2(p.dx, p.dz) };
}
const bounds = { minX: -277, maxX: 647, minZ: -144, maxZ: 780 };
const map = (x: number, z: number) => {
  const pos = computeMinimapPoint(x, z, bounds);
  return pos.x.toFixed(2) + ' ' + pos.y.toFixed(2);
};
const gates = [1110, 2220, 2980];
export const MonacoCircuitConfig: ICircuitDefinition = {
  id: 'monaco',
  name: 'Circuit de Monaco',
  country: 'Mónaco',
  flagEmoji: '🇲🇨',
  tagline: 'Montecarlo · Sainte-Dévote, Casino, la horquilla y el túnel del puerto',
  totalLength: LAP_LENGTH,
  racePaceSpeed: LAP_LENGTH / 78,
  expectedLapTimeSec: 78,
  cornersCount: 19,
  topSpeedKmh: 290,
  drsZonesCount: 1,
  drsZones: [
    {
      id: 'mon-main',
      name: 'Boulevard Albert Ier',
      detectionDistance: 3065,
      startDistance: 3155,
      endDistance: 250,
    },
  ],
  waypoints,
  pitZone: PIT_ZONE,
  gridSlots: { player: grid(0), ai: (slot) => grid(Math.max(1, slot - 1)) },
  checkSectorProgress(x, z, currentSector) {
    // The pit lane and boulevard share the same timing line. Neither the
    // swimming pool nor the out-lap on the grid can complete the last gate.
    if (currentSector === 3 && x >= 0 && x < 8 && z >= -138 && z <= -99)
      return { newSector: 0, lapCompleted: true };
    if (currentSector === 3) return { newSector: 3, lapCompleted: false };
    const { s, distance, halfWidth } = projectTrack(x, z);
    const next = distance <= halfWidth + 2 && s >= gates[currentSector] && s < gates[currentSector] + 60;
    return { newSector: currentSector + Number(next), lapCompleted: false };
  },
  minimapConfig: {
    viewBox: '0 0 100 100',
    bounds,
    svgTrackPath:
      'M ' +
      waypoints
        .filter((_, i) => i % 2 === 0)
        .map((p) => map(p.x, p.z))
        .join(' L ') +
      ' Z',
    pitLaneSvgPath: 'M ' + [...pitEntry, ...pitExit].map(([x, z]) => map(x, z)).join(' L '),
  },
  createTrackBuilder: () => new MonacoTrackBuilder(),
};
