import type { ICircuitDefinition } from '../ICircuit';
import { LAP_LENGTH, PIT_ZONE, STEP, interpolate, projectTrack, sampleTrack } from './BarcelonaLayout';
import { BarcelonaTrackBuilder } from './BarcelonaTrackBuilder';

// Corner speeds are targets. Braking and acceleration are handled by the driver.
const speeds = [
  [0, 342],
  [755, 342],
  [825, 155],
  [857, 142],
  [962, 181],
  [1075, 223],
  [1190, 243],
  [1370, 277],
  [1540, 306],
  [1635, 306],
  [1720, 169],
  [1750, 165],
  [1820, 198],
  [1990, 260],
  [2070, 261],
  [2135, 111],
  [2160, 116],
  [2280, 228],
  [2440, 277],
  [2480, 277],
  [2545, 137],
  [2560, 137],
  [2650, 195],
  [2800, 261],
  [2914, 244],
  [2990, 279],
  [3320, 328],
  [3390, 328],
  [3480, 100],
  [3500, 100],
  [3560, 147],
  [3626, 189],
  [3720, 211],
  [3840, 149],
  [3880, 149],
  [3970, 231],
  [4090, 206],
  [4120, 205],
  [4280, 264],
  [4350, 261],
  [4410, 289],
  [4657, 342],
];
const waypoints = Array.from({ length: Math.round(LAP_LENGTH / STEP) }, (_, i) => {
  const { x, z, dx, dz, s } = sampleTrack(i * STEP);
  return {
    x,
    z,
    yaw: Math.atan2(dx, dz),
    accumulatedDistance: i * STEP,
    segmentLength: STEP,
    speedLimitKmh: Math.round(interpolate(speeds, s)),
  };
});
function grid(slot: number) {
  return { x: 122 - 8 * slot, z: slot % 2 === 0 ? -133 : -127, yaw: Math.PI / 2 };
}
const bounds = { minX: -365, maxX: 1080, minZ: -651, maxZ: 794 };
function mapPoint({ x, z }: { x: number; z: number }) {
  return [
    (10 + (80 * (x - bounds.minX)) / 1445).toFixed(2),
    (10 + (80 * (z - bounds.minZ)) / 1445).toFixed(2),
  ].join(' ');
}
export const BarcelonaCircuitConfig: ICircuitDefinition = {
  id: 'barcelona_catalunya',
  name: 'Circuit de Barcelona-Catalunya',
  country: 'España',
  flagEmoji: '🇪🇸',
  tagline: 'Montmeló · 14 curvas, dos zonas de DRS y el último sector sin chicane',
  totalLength: LAP_LENGTH,
  racePaceSpeed: LAP_LENGTH / 79.6,
  expectedLapTimeSec: 79.6,
  cornersCount: 14,
  topSpeedKmh: 342,
  drsZonesCount: 2,
  drsZones: [
    {
      id: 'bcn-back',
      name: 'Campsa – La Caixa',
      detectionDistance: 2828,
      startDistance: 2954,
      endDistance: 3375,
    },
    {
      id: 'bcn-main',
      name: 'Recta principal',
      detectionDistance: 4240,
      startDistance: 4512,
      endDistance: 705,
    },
  ],
  waypoints,
  pitZone: PIT_ZONE,
  gridSlots: { player: grid(0), ai: (slot) => grid(Math.max(1, slot - 1)) },
  checkSectorProgress(x, z, currentSector) {
    const { s, distance } = projectTrack(x, z);
    let next = currentSector;
    if (distance < 80) {
      if (currentSector === 0 && s >= 1679 && s < 1830) next = 1;
      if (currentSector === 1 && s >= 3404 && s < 3554) next = 2;
      if (currentSector === 2 && s >= 4090 && s < 4300) next = 3;
      if (currentSector === 3 && x >= 0 && x < 60 && z >= -145 && z <= -104) next = 0;
    }
    return { newSector: next, lapCompleted: currentSector === 3 && next === 0 };
  },
  minimapConfig: {
    viewBox: '0 0 100 100',
    bounds,
    svgTrackPath:
      'M ' +
      waypoints
        .filter((_, i) => i % 3 === 0)
        .map(mapPoint)
        .join(' L ') +
      ' Z',
    pitLaneSvgPath:
      'M ' +
      [
        [-322, 20],
        [-311, -39],
        [-290, -86],
        [-247, -111],
        [-217, -115],
        [355, -115],
        [563, -127],
      ]
        .map(([x, z]) => mapPoint({ x, z }))
        .join(' L '),
  },
  createTrackBuilder: () => new BarcelonaTrackBuilder(),
};
