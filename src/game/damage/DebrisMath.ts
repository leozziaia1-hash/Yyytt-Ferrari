/**
 * DebrisMath.ts - Pure Zero-GC Rigid-Body Debris, Wing Tether Wear & Tire Hazard Math
 *
 * Powers Entrega 2 & Grounded Center-of-Mass Debris Fixes:
 * - Multi-stage wing tether degradation (hanging/dragging carbon wings wear down & snap off mid-lap)
 * - Exact quaternion-projected oriented AABB support clearance (zero mid-air floating or floor clipping)
 * - 3D ballistic + aerodynamic glide/flutter simulation for detached F1 wing parts
 * - On-track debris tire hazard detection (sharp carbon shards risking punctures at racing speed)
 */

export type DetachablePartId =
  | 'fw_endplate_l'
  | 'fw_endplate_r'
  | 'fw_upper_l'
  | 'fw_upper_r'
  | 'fw_main_l'
  | 'fw_main_r'
  | 'rw_endplate_l'
  | 'rw_endplate_r';

// Seconds of simulated motion after first contact, shared by both cars.
export const FRACTURE_TIME = { endplate: 0.018, flap: 0.039, main: 0.066 } as const;

export interface DetachablePartSpec {
  readonly id: DetachablePartId;
  readonly localFwd: number;
  readonly localRight: number;
  readonly radius: number;
  readonly mass: number;
  /** Higher value means flat aero wing element that floats/flutters more in the air */
  readonly aeroArea: number;
  /** Horizontal shear impulse away from car centerline when snapped off (m/s) */
  readonly shearOutwardSpeed: number;
  /** Upward hop when sheared or kicked (m/s) */
  readonly shearUpSpeed: number;
  /** Puncture probability multiplier when driven over at > 90 km/h */
  readonly punctureRisk: number;
}

export const DETACHABLE_PART_SPECS: Record<DetachablePartId, DetachablePartSpec> = {
  fw_endplate_l: {
    id: 'fw_endplate_l',
    localFwd: 2.04,
    localRight: -0.96,
    radius: 0.20,
    mass: 1.1,
    aeroArea: 0.42,
    shearOutwardSpeed: -4.2,
    shearUpSpeed: 2.2,
    punctureRisk: 0.85,
  },
  fw_endplate_r: {
    id: 'fw_endplate_r',
    localFwd: 2.04,
    localRight: 0.96,
    radius: 0.20,
    mass: 1.1,
    aeroArea: 0.42,
    shearOutwardSpeed: 4.2,
    shearUpSpeed: 2.2,
    punctureRisk: 0.85,
  },
  fw_upper_l: {
    id: 'fw_upper_l',
    localFwd: 2.08,
    localRight: -0.58,
    radius: 0.26,
    mass: 1.8,
    aeroArea: 0.78,
    shearOutwardSpeed: -2.4,
    shearUpSpeed: 2.9,
    punctureRisk: 0.65,
  },
  fw_upper_r: {
    id: 'fw_upper_r',
    localFwd: 2.08,
    localRight: 0.58,
    radius: 0.26,
    mass: 1.8,
    aeroArea: 0.78,
    shearOutwardSpeed: 2.4,
    shearUpSpeed: 2.9,
    punctureRisk: 0.65,
  },
  fw_main_l: {
    id: 'fw_main_l',
    localFwd: 2.02,
    localRight: -0.56,
    radius: 0.34,
    mass: 4.4,
    aeroArea: 0.56,
    shearOutwardSpeed: -3.1,
    shearUpSpeed: 1.8,
    punctureRisk: 1.0,
  },
  fw_main_r: {
    id: 'fw_main_r',
    localFwd: 2.02,
    localRight: 0.56,
    radius: 0.34,
    mass: 4.4,
    aeroArea: 0.56,
    shearOutwardSpeed: 3.1,
    shearUpSpeed: 1.8,
    punctureRisk: 1.0,
  },
  rw_endplate_l: {
    id: 'rw_endplate_l',
    localFwd: -2.02,
    localRight: -0.52,
    radius: 0.28,
    mass: 2.6,
    aeroArea: 0.65,
    shearOutwardSpeed: -3.4,
    shearUpSpeed: 2.4,
    punctureRisk: 0.75,
  },
  rw_endplate_r: {
    id: 'rw_endplate_r',
    localFwd: -2.02,
    localRight: 0.52,
    radius: 0.28,
    mass: 2.6,
    aeroArea: 0.65,
    shearOutwardSpeed: 3.4,
    shearUpSpeed: 2.4,
    punctureRisk: 0.75,
  },
};

export interface RigidDebrisKinematics {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  angVx: number;
  angVy: number;
  angVz: number;
  radius: number;
  mass: number;
  aeroArea: number;
  halfX?: number;
  halfY?: number;
  halfZ?: number;
  isSleeping: boolean;
  restTimer: number;
}

export interface DebrisStepEvent {
  bouncedOnGround: boolean;
  bounceSpeed: number;
}

/**
 * Computes exact half-height of an oriented box (hx, hy, hz) projected onto world Y+
 * given unit quaternion (qx, qy, qz, qw). Zero allocations.
 * Ensures the lowest corner of any tumbling wing/endplate rests flush on the asphalt.
 */
export function computeSupportHalfHeightFromQuat(
  qx: number,
  qy: number,
  qz: number,
  qw: number,
  hx: number,
  hy: number,
  hz: number
): number {
  const m10 = 2 * (qx * qy + qw * qz);
  const m11 = 1 - 2 * (qx * qx + qz * qz);
  const m12 = 2 * (qy * qz - qw * qx);
  return Math.max(0.012, Math.abs(m10) * hx + Math.abs(m11) * hy + Math.abs(m12) * hz);
}

/**
 * Integrates one step of rigid-body debris motion including gravity, aerodynamic drag/flutter,
 * exact oriented ground clearance, bounce, friction sliding, and sleep detection. Zero allocations.
 */
export function stepRigidDebris(
  body: RigidDebrisKinematics,
  dt: number,
  groundY: number,
  outEvent: DebrisStepEvent,
  supportHalfHeight?: number
): void {
  outEvent.bouncedOnGround = false;
  outEvent.bounceSpeed = 0;

  if (body.isSleeping || dt <= 0) return;

  const gravity = 20.5;
  const speedSq = body.vx * body.vx + body.vy * body.vy + body.vz * body.vz;
  const speed = Math.sqrt(speedSq);

  // Anisotropic air drag: flat carbon flaps decelerate rapidly with gentle flutter
  if (speed > 0.1) {
    const airDrag = Math.min(0.92, (0.28 + body.aeroArea * 0.65) * (speed * 0.045) * dt);
    const factor = 1.0 - airDrag;
    body.vx *= factor;
    body.vz *= factor;
    body.vy *= 1.0 - airDrag * 0.65;

    const minClearance = supportHalfHeight ?? body.radius * 0.55;
    if (body.y > groundY + minClearance + 0.06 && body.aeroArea > 0.5) {
      const lift = Math.min(gravity * 0.42, body.aeroArea * speed * 0.28);
      body.vy += lift * dt;
    }
  }

  body.vy -= gravity * dt;

  body.x += body.vx * dt;
  body.y += body.vy * dt;
  body.z += body.vz * dt;

  const clearance = supportHalfHeight !== undefined
    ? Math.max(0.012, supportHalfHeight)
    : body.radius * 0.55;
  const floorY = groundY + clearance;

  if (body.y <= floorY) {
    const downSpeed = -body.vy;
    body.y = floorY;

    if (downSpeed > 1.35) {
      body.vy = downSpeed * 0.28;
      body.vx *= 0.72;
      body.vz *= 0.72;
      body.angVx = body.angVx * 0.58 + body.vz * 0.22;
      body.angVy = body.angVy * 0.68;
      body.angVz = body.angVz * 0.58 - body.vx * 0.22;
      outEvent.bouncedOnGround = true;
      outEvent.bounceSpeed = downSpeed;
    } else {
      body.vy = 0;
      const slideDamp = Math.exp(-5.6 * dt);
      body.vx *= slideDamp;
      body.vz *= slideDamp;
      const spinDamp = Math.exp(-7.2 * dt);
      body.angVx *= spinDamp;
      body.angVy *= spinDamp;
      body.angVz *= spinDamp;
    }
  } else {
    const airSpinDamp = Math.exp(-0.75 * dt);
    body.angVx *= airSpinDamp;
    body.angVy *= airSpinDamp;
    body.angVz *= airSpinDamp;
  }

  const hSpeedSq = body.vx * body.vx + body.vz * body.vz;
  const angSq = body.angVx * body.angVx + body.angVy * body.angVy + body.angVz * body.angVz;
  if (body.y <= floorY + 0.015 && hSpeedSq < 0.06 && Math.abs(body.vy) < 0.08 && angSq < 0.08) {
    body.restTimer += dt;
    if (body.restTimer > 0.45) {
      body.vx = 0;
      body.vy = 0;
      body.vz = 0;
      body.angVx = 0;
      body.angVy = 0;
      body.angVz = 0;
      body.y = floorY;
      body.isSleeping = true;
    }
  } else {
    body.restTimer = 0;
  }
}

/**
 * Computes tether health wear while a cracked/hanging front wing drags across the asphalt.
 * Returns { nextTetherHealth, severed }.
 */
export function stepWingTetherWear(
  currentTetherHealth: number,
  dragIntensity: number,
  speedKmh: number,
  dt: number
): { nextTetherHealth: number; severed: boolean } {
  if (currentTetherHealth <= 0) {
    return { nextTetherHealth: 0, severed: false };
  }
  if (dragIntensity <= 0.05 || speedKmh <= 12) {
    return { nextTetherHealth: currentTetherHealth, severed: false };
  }

  const speedNorm = Math.min(2.0, speedKmh / 140);
  const wearRate = (0.045 + dragIntensity * 0.125) * speedNorm;
  const next = Math.max(0, currentTetherHealth - wearRate * dt);
  return {
    nextTetherHealth: next,
    severed: next <= 0,
  };
}

/**
 * Evaluates whether a car wheel hits a resting or sliding carbon debris piece on track.
 * Returns contact distance & whether puncture probability was triggered.
 */
export function evaluateDebrisWheelContact(
  debrisX: number,
  debrisY: number,
  debrisZ: number,
  debrisRadius: number,
  wheelX: number,
  wheelZ: number,
  wheelRadius: number = 0.38
): { hit: boolean; dx: number; dz: number; dist: number } {
  if (debrisY > 0.85) {
    return { hit: false, dx: 0, dz: 0, dist: 999 };
  }
  const dx = debrisX - wheelX;
  const dz = debrisZ - wheelZ;
  const minD = debrisRadius + wheelRadius;
  const distSq = dx * dx + dz * dz;
  if (distSq >= minD * minD) {
    return { hit: false, dx: 0, dz: 0, dist: 999 };
  }
  return { hit: true, dx, dz, dist: Math.sqrt(distSq) || 0.001 };
}
