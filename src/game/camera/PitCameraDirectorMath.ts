/**
 * PitCameraDirectorMath.ts - Pure car-local TV broadcast pit camera choreography
 *
 * Generates multi-angle broadcast shots in the active `PitBoxFrame` so framing works
 * identically on Circuit 1 (East-facing) and Singapore Marina Bay (South-facing)
 * with zero clipping into garages or pit walls.
 */

import { localToWorld, type PitBoxFrame, type Vec3 } from '../pit/PitBoxLayoutMath';

export interface PitCameraShot {
  id: 'dock_front' | 'service_sweep' | 'wing_swap' | 'drs_rear' | 'drop_slam';
  label: string;
  position: Vec3;
  target: Vec3;
  fov: number;
}

export interface PitCameraDirectorInput {
  phase: string;
  elapsedTime: number;
  totalDuration: number;
  carElevatedY: number;
  needsFrontWingSwap: boolean;
  needsRearWingRepair: boolean;
}

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/**
 * Selects and computes the active TV broadcast camera shot in world coordinates
 * using the car's exact `PitBoxFrame`.
 *
 * Coordinate notes (CarModel basis):
 *   - `fwd > 0` is toward the nose / front jack.
 *   - `latL < 0` (`sideR`) is the open pit-wall side (never clips garage roofs!).
 */
export function computePitBroadcastShot(
  frame: PitBoxFrame,
  input: PitCameraDirectorInput
): PitCameraShot {
  const total = Math.max(1.5, input.totalDuration);
  const progress = clamp01(input.elapsedTime / total);
  const elev = Math.max(0, input.carElevatedY);

  // 1. Docking & Jack Lift: low dramatic front-3/4 angle watching nose slide onto the front jack
  if (input.phase === 'docking' || input.phase === 'jacks_up') {
    const pushT = clamp01(input.elapsedTime / 1.0);
    const fwd = 5.4 - pushT * 0.6;
    const latL = -4.2;
    const y = 1.65 + pushT * 0.25;
    return {
      id: 'dock_front',
      label: 'CÁMARA FRONTAL · GATOS Y FRENADA',
      position: localToWorld(frame, fwd, latL, y),
      target: localToWorld(frame, 1.35, 0.0, 0.62 + elev * 0.5),
      fov: 54,
    };
  }

  // 2. Jacks Down / Drop Slam: low dynamic side-rear shot capturing the suspension slam
  if (input.phase === 'jacks_down') {
    const dropT = clamp01((input.elapsedTime - (total - 0.6)) / 0.6);
    const fwd = -3.8 + dropT * 1.4;
    const latL = -4.8;
    const y = 1.42 + dropT * 0.35;
    return {
      id: 'drop_slam',
      label: 'CÁMARA BAJA · CAÍDA Y SALIDA',
      position: localToWorld(frame, fwd, latL, y),
      target: localToWorld(frame, 0.2, 0.0, 0.58 + elev * 0.4),
      fov: 58 + dropT * 4,
    };
  }

  // 3. Servicing sub-cuts: Front Wing Swap close-up or Rear Wing / DRS Actuator close-up
  const serviceDuration = Math.max(0.5, total - 1.6);
  const serviceT = clamp01((input.elapsedTime - 1.0) / serviceDuration);

  if (input.needsFrontWingSwap && serviceT >= 0.08 && serviceT < 0.72) {
    const w = clamp01((serviceT - 0.08) / 0.64);
    return {
      id: 'wing_swap',
      label: 'DETALLE MORRO · CAMBIO DE ALERÓN',
      position: localToWorld(frame, 5.65 - w * 0.50, -3.95, 2.35),
      target: localToWorld(frame, 2.45, 0.15, 0.36 + elev * 0.5),
      fov: 52,
    };
  }

  if (input.needsRearWingRepair && serviceT >= 0.72 && serviceT < 0.94) {
    const w = clamp01((serviceT - 0.72) / 0.22);
    return {
      id: 'drs_rear',
      label: 'DETALLE TRASERO · CAMBIO DRS',
      position: localToWorld(frame, -4.65 + w * 0.35, -3.25, 2.15),
      target: localToWorld(frame, -1.85, 0.18, 0.88 + elev * 0.5),
      fov: 50,
    };
  }

  // 4. Default Hero Shot: sweeping pit-wall jib camera framing all 16 specialists cleanly
  const fwd = 5.6 - progress * 11.0;
  const latL = -5.7 - Math.sin(progress * Math.PI) * 0.55;
  const y = 3.15 + Math.sin(input.elapsedTime * 0.65) * 0.08;
  return {
    id: 'service_sweep',
    label: 'CÁMARA PIT LANE 4K · BOX APEX SCUDERIA',
    position: localToWorld(frame, fwd, latL, y),
    target: localToWorld(frame, 0.35 - progress * 0.70, 0.0, 0.72 + elev * 0.5),
    fov: 58,
  };
}
