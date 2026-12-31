import * as T from 'three';
import type { ICircuitDefinition } from '../circuits/ICircuit';
import { sampleTrack } from '../circuits/barcelona/BarcelonaLayout';
import type { AICarController } from '../ai/AICarController';
import type { VehiclePhysics } from '../physics/VehiclePhysics';
import { raceDistance, type TrackPose } from '../ai/Racecraft';

export const FORMATION_SECONDS = 8;
export const CLEANUP_SHOT_SECONDS = 6.85;
const CATCH_UP_SECONDS = 6.8;

export function road(circuit: ICircuitDefinition, s: number) {
  if (circuit.id === 'barcelona_catalunya') return sampleTrack(s);
  s = ((s % circuit.totalLength) + circuit.totalLength) % circuit.totalLength;
  const pts = circuit.waypoints;
  let a = 0,
    b = pts.length;
  while (a + 1 < b) {
    const mid = (a + b) >>> 1;
    if (pts[mid].accumulatedDistance! <= s) a = mid;
    else b = mid;
  }
  const p = pts[a],
    q = pts[b % pts.length];
  const f = T.MathUtils.clamp((s - p.accumulatedDistance!) / p.segmentLength!, 0, 1);
  const prev = pts[(a + pts.length - 1) % pts.length];
  const before = Math.atan2(Math.sin(prev.yaw - p.yaw), Math.cos(prev.yaw - p.yaw));
  const after = Math.atan2(Math.sin(q.yaw - p.yaw), Math.cos(q.yaw - p.yaw));
  const yaw = p.yaw + 0.5 * T.MathUtils.lerp(before, after, f);
  return {
    x: T.MathUtils.lerp(p.x, q.x, f),
    z: T.MathUtils.lerp(p.z, q.z, f),
    y: 0,
    dx: Math.sin(yaw),
    dz: Math.cos(yaw),
    halfWidth: 8,
  };
}

type Driver = AICarController | null;
type Slot = { driver: Driver; score: number; start: number; lateral: number; catchup: number };

// Capture the order once, before the cars converge. Compress gaps along
// the course, never across its infield. Whole laps down stay laps down.
export class Formation {
  private slots = new Map<Driver, Slot>();
  private pace = 0;
  start(
    circuit: ICircuitDefinition,
    pose: TrackPose,
    score: number,
    out: boolean,
    cars: AICarController[],
    pace: number
  ) {
    this.slots.clear();
    this.pace = pace;
    const field: Slot[] = [];
    const length = circuit.totalLength;
    if (!out) field.push({ driver: null, score, start: pose.s, lateral: pose.d, catchup: 0 });
    for (const c of cars) {
      if (c.retired || c.isFinished || c.isInPitLane || c.isEnteringPitTransition || c.damage.isTotaled)
        continue;
      field.push({
        driver: c,
        score: raceDistance(
          c.currentLap,
          c.currentSector,
          c.distanceAlongTrack,
          length,
          circuit.id === 'square_apex'
        ),
        start: c.distanceAlongTrack,
        lateral: c.pose.d,
        catchup: 0,
      });
    }
    field.sort((a, b) => b.score - a.score);
    if (!field.length) return pose.s + 80;
    const leader = field[0];
    const spacing = 9 + 0.3 * pace;
    // Allow room to open the full queue even after a start-line pileup.
    let leadIn = 90;
    for (const [i, slot] of field.entries()) {
      const deficit = (leader.score - slot.score) % length;
      slot.catchup = deficit - i * spacing;
      leadIn = Math.max(leadIn, -slot.catchup - pace * 3);
      this.slots.set(slot.driver, slot);
    }
    for (const slot of field) slot.catchup += leadIn;
    return leader.start + leadIn + 17;
  }

  has(driver: Driver) {
    return this.slots.has(driver);
  }
  clear() {
    this.slots.clear();
  }

  drive(circuit: ICircuitDefinition, driver: Driver, car: VehiclePhysics, elapsed: number, dt: number) {
    const slot = this.slots.get(driver);
    if (!slot || elapsed > FORMATION_SECONDS + 1e-8) return false;
    if (
      car.damage.isTotaled ||
      car.isManagedPitSequence ||
      car.isInPitStop ||
      (driver &&
        (driver.retired || driver.isFinished || driver.isInPitLane || driver.isEnteringPitTransition))
    ) {
      this.slots.delete(driver);
      return false;
    }
    const t = Math.min(FORMATION_SECONDS, elapsed);
    // Finish closing the gaps before the last camera move. Both velocity
    // and acceleration match the escort at handover.
    const blend = T.MathUtils.smootherstep(t, 0, CATCH_UP_SECONDS);
    const s = slot.start + this.pace * t + slot.catchup * blend;
    const point = road(circuit, s);
    const d = slot.lateral * (1 - T.MathUtils.smootherstep(t, 0, 2.1));
    const pos = car.position;
    Object.assign(car.prevPosition, pos);
    car.prevYaw = car.yaw;
    car.prevRoll = car.roll;
    car.prevPitch = car.pitch;
    pos.x = point.x - point.dz * d;
    pos.y = point.y + 0.35;
    pos.z = point.z + point.dx * d;
    const forward = Math.atan2(point.dx, point.dz);
    const diff = Math.atan2(Math.sin(forward - car.yaw), Math.cos(forward - car.yaw));
    car.yaw += diff * Math.min(1, dt * 12);
    car.angularVelocity = T.MathUtils.clamp(diff * 12, -1.2, 1.2);
    car.roll = car.pitch = car.lateralSpeed = car.slipRatio = 0;
    car.isDrsOpen = car.isDrsAvailable = car.isDrifting = car.isShifting = false;
    const u = Math.min(1, t / CATCH_UP_SECONDS);
    // During the broadcast distant cars advance in compressed race time.
    // Avoid feeding the time compression to the engine and tyre systems.
    car.speed = Math.min(85, this.pace + (slot.catchup * 30 * u * u * (1 - u) * (1 - u)) / CATCH_UP_SECONDS);
    car.gear = Math.min(6, 1 + Math.floor(car.speed / 16));
    car.rpm = 2600 + (car.speed * 240) / car.gear;
    car.steerAngle = car.visualSteerAngle = Math.atan((car.angularVelocity * car.wheelbase) / car.speed);
    for (let i = 0; i < 4; i++) car.wheelRotations[i] += (car.speed * dt) / car.rollingRadius;
    if (t <= dt * 2.1) car.runoff?.reset();
    return true;
  }
}
