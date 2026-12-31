import * as T from 'three';
import type { ICircuitDefinition } from '../circuits/ICircuit';
import { sampleTrack } from '../circuits/barcelona/BarcelonaLayout';
import type { AICarController } from '../ai/AICarController';
import type { VehiclePhysics } from '../physics/VehiclePhysics';
import { raceDistance, type TrackPose } from '../ai/Racecraft';

export const FORMATION_SECONDS = 8;
export const CLEANUP_SHOT_SECONDS = 6.85;
// Mesh fracture is committed in the first visual update after contact.
// Retain the impact pose for at least one render even with five physics ticks.
const IMPACT_HOLD = 0.1;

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

// Position the timing gates from the circuit's own checkpoints. A car moved
// behind a gate in the cutaway must pass it again, including the final sector.
const gates = new WeakMap<ICircuitDefinition, number[]>();
export function sectorAt(circuit: ICircuitDefinition, s: number) {
  const offset = circuit.id === 'square_apex' ? 82 : 0;
  let thresholds = gates.get(circuit);
  if (!thresholds) {
    thresholds = [];
    for (let d = 0; d < circuit.totalLength; d += 10) {
      const p = road(circuit, offset + d);
      const next = circuit.checkSectorProgress(p.x, p.z, thresholds.length);
      if (next.newSector > thresholds.length) {
        let lo = d - 10,
          hi = d;
        for (let i = 0; i < 12; i++) {
          const mid = (lo + hi) / 2;
          const point = road(circuit, offset + mid);
          if (circuit.checkSectorProgress(point.x, point.z, thresholds.length).newSector > thresholds.length)
            hi = mid;
          else lo = mid;
        }
        thresholds.push(hi);
      }
    }
    gates.set(circuit, thresholds);
  }
  const along = (s - offset + circuit.totalLength) % circuit.totalLength;
  let sector = 0;
  while (along >= thresholds[sector]) sector++;
  return sector;
}

type Driver = AICarController | null;
type Slot = { driver: Driver; score: number; start: number; lateral: number; snap?: boolean };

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
    pace: number,
    playerLap = 1
  ) {
    this.slots.clear();
    this.pace = pace;
    const field: Slot[] = [];
    const length = circuit.totalLength;
    if (!out) field.push({ driver: null, score, start: pose.s, lateral: pose.d });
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
      });
    }
    field.sort((a, b) => b.score - a.score);
    if (!field.length) return pose.s + 80;
    const leader = field[0];
    const spacing = 9 + 0.3 * pace;
    const line = circuit.id === 'square_apex' ? 82 : 0;
    const lap = (slot: Slot) => slot.driver?.currentLap ?? playerLap;
    const progress = (slot: Slot) => slot.score - (lap(slot) - 1) * length;
    // Keep the entire queue on the correct side of the timing line. Where
    // the field already straddles the line, keep that split between slots.
    const split = field.findIndex((slot) => lap(slot) < lap(leader) && leader.score - slot.score < length);
    const advance = pace * FORMATION_SECONDS;
    const head =
      split > 0
        ? (split - 0.5) * spacing
        : T.MathUtils.clamp(
            progress(leader) + advance + 35,
            (field.length - 1) * spacing + 2 * pace,
            length - 2 * pace
          );
    for (const [i, slot] of field.entries()) {
      let target = head - i * spacing;
      if (target < 0) target += length;
      slot.start = line + target - advance;
      this.slots.set(slot.driver, slot);
    }
    return head + line - advance + 17;
  }

  // Only move the player. Reordering every slot could move another car
  // backwards through the timing line during the hidden part of the shot.
  sendPlayerToBack(playerLap: number) {
    const player = this.slots.get(null);
    if (!player) return playerLap;
    let tail: Slot | undefined;
    for (const slot of this.slots.values()) {
      if (slot.driver && !slot.driver.retired && !slot.driver.isFinished) tail = slot;
    }
    player.lateral = 0;
    player.snap = true;
    if (!tail?.driver) return playerLap;
    const spacing = 9 + 0.3 * this.pace;
    player.start = tail.start - spacing;
    player.score = Math.min(player.score, tail.score - spacing);
    return Math.min(playerLap, tail.driver.currentLap);
  }

  score(driver: Driver, fallback: number) {
    return this.slots.get(driver)?.score ?? fallback;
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
      (driver && car.damage.isTotaled) ||
      car.isManagedPitSequence ||
      car.isInPitStop ||
      (driver &&
        (driver.retired || driver.isFinished || driver.isInPitLane || driver.isEnteringPitTransition))
    ) {
      this.slots.delete(driver);
      return false;
    }
    const t = Math.min(FORMATION_SECONDS, elapsed);
    if (t <= IMPACT_HOLD) {
      Object.assign(car.prevPosition, car.position);
      car.prevYaw = car.yaw;
      car.isDrsOpen = car.isDrsAvailable = false;
      return true;
    }
    // One staging cut while the car is hidden. Never feed an interpolated
    // multi-kilometre shortcut to timing, suspension or vehicle telemetry.
    const s = slot.start + this.pace * t;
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
    if (slot.snap || t <= IMPACT_HOLD + 2.1 * dt) {
      slot.snap = false;
      Object.assign(car.prevPosition, pos);
      car.prevYaw = car.yaw = forward;
    }
    const diff = Math.atan2(Math.sin(forward - car.yaw), Math.cos(forward - car.yaw));
    car.yaw += diff * Math.min(1, dt * 12);
    car.angularVelocity = T.MathUtils.clamp(diff * 12, -1.2, 1.2);
    car.roll = car.pitch = car.lateralSpeed = car.slipRatio = 0;
    car.isDrsOpen = car.isDrsAvailable = car.isDrifting = car.isShifting = false;
    car.speed = this.pace;
    car.gear = Math.min(6, 1 + Math.floor(car.speed / 16));
    car.rpm = 2600 + (car.speed * 240) / car.gear;
    car.steerAngle = car.visualSteerAngle = Math.atan((car.angularVelocity * car.wheelbase) / car.speed);
    for (let i = 0; i < 4; i++) car.wheelRotations[i] += (car.speed * dt) / car.rollingRadius;
    if (t <= IMPACT_HOLD + dt * 2.1) car.runoff?.reset();
    return true;
  }
}
