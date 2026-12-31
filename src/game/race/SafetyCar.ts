import { MathUtils } from 'three';
import { deltaS, raceDistance, type TrackPose } from '../ai/Racecraft';
import type { AICarController } from '../ai/AICarController';
import type { ICircuitDefinition } from '../circuits/ICircuit';

export type Neutralisation = {
  phase: 'deploy' | 'train' | 'in' | 'green';
  limit: number;
  remaining: number;
  warning: string;
  gap: number;
  cleanup: boolean;
  handover?: number;
};
type Incident = { x: number; z: number; age: number; removed: boolean };
const wrap = (s: number, length: number) => ((s % length) + length) % length;

// The course car occupies physical metres on the circuit, independent of lap
// numbering. Backmarkers queue behind it too. Timers use race time, never RAF.
export class SafetyCar {
  active = false;
  elapsed = 0;
  green = 0;
  s = 0;
  speed = 0;
  travel = 0;
  limit = 0;
  leaving = 0;
  warning = '';
  gap = 0;
  sites: Incident[] = [];
  private cooldown = 0;
  private grace = 0;
  private over = 0;
  private speeding = false;
  private targets = new Set<string>();
  private passed = new Map<string, number>();
  private health = new Float32Array(21).fill(100);
  private stranded = new Set<number>();
  private queue: { x: number; z: number }[] = [];
  private length = 1;
  private penaltyWait = 0;
  private lastPlayerS = 0;
  private playerTravel = 0;
  private initialGap = 0;
  private passedSC = false;
  private contact = false;
  private train: (AICarController | null)[] = [];

  // Preserve order across lanes. A normal radar follows a car in the same
  // lane and two drivers can otherwise settle side by side under yellow.
  // Leave room for stalled vehicles and reinsert cars coming out of the pits.
  private paceTrain(cars: AICarController[], pose: TrackPose, playerOut: boolean) {
    const train = this.train,
      length = this.length;
    const valid = (c: AICarController | null) =>
      c
        ? !c.isInPitLane &&
          !c.isEnteringPitTransition &&
          !c.retired &&
          !c.isFinished &&
          !c.damage.isTotaled &&
          c.immobilised < 2 &&
          Math.abs(c.pose.d) < 6 &&
          c.speedMs > 1
        : !playerOut && pose.speed > 1 && Math.abs(pose.d) < 6;
    const gapToSC = (c: AICarController | null) => wrap(this.s - (c?.distanceAlongTrack ?? pose.s), length);
    for (let i = train.length - 1; i >= 0; i--) if (!valid(train[i])) train.splice(i, 1);
    for (let i = -1; i < cars.length; i++) {
      const c = i < 0 ? null : cars[i];
      if (!valid(c) || train.includes(c)) continue;
      const gap = gapToSC(c);
      let slot = 0;
      while (slot < train.length && gapToSC(train[slot]) <= gap) slot++;
      train.splice(slot, 0, c);
    }
    for (let i = 1; i < train.length; i++) {
      const c = train[i],
        prev = train[i - 1];
      if (!c) continue;
      const gap = deltaS(prev?.distanceAlongTrack ?? pose.s, c.distanceAlongTrack, length);
      if (gap < -12 || gap > 105) continue;
      const v = prev?.speedMs ?? pose.speed;
      const wanted = 8 + 0.3 * Math.min(this.speed, v);
      c.neutralLimit = Math.min(c.neutralLimit, Math.max(0, v + 0.65 * (gap - wanted)));
    }
  }

  report(x: number, z: number) {
    if (this.queue.some((p) => Math.hypot(x - p.x, z - p.z) < 15)) return;
    this.queue.push({ x, z });
  }
  observe(index: number, health: number, blocked: boolean, x: number, z: number) {
    if (this.health[index] - health >= 15 || (blocked && !this.stranded.has(index))) this.report(x, z);
    if (blocked) this.stranded.add(index);
    else this.stranded.delete(index);
    this.health[index] = health;
  }

  get incident() {
    return this.sites.find((p) => p.age < 13);
  }
  get phase(): Neutralisation['phase'] {
    return !this.active ? 'green' : this.leaving > 0 ? 'in' : this.elapsed < 6 ? 'deploy' : 'train';
  }
  snapshot(): Neutralisation | undefined {
    if (!this.active && this.green <= 0) return;
    return {
      phase: this.phase,
      limit: this.limit,
      remaining: Math.max(0, Math.ceil(this.length - this.travel)),
      warning: this.warning,
      gap: Math.round(this.gap),
      cleanup: !!this.incident,
    };
  }
  private deploy(
    circuit: ICircuitDefinition,
    pose: TrackPose,
    score: number,
    playerOut: boolean,
    cars: AICarController[]
  ) {
    const square = circuit.id === 'square_apex';
    this.length = circuit.totalLength;
    let lead = playerOut ? -Infinity : score,
      start = pose.s;
    for (const a of cars) {
      if (a.retired || a.isFinished || a.damage.isTotaled || a.isInPitLane || a.immobilised > 3) continue;
      const d = raceDistance(a.currentLap, a.currentSector, a.distanceAlongTrack, this.length, square);
      if (d > lead) {
        lead = d;
        start = a.distanceAlongTrack;
      }
    }
    this.limit = square ? 90 : 120;
    this.speed = (this.limit - 21) / 3.6;
    this.s = wrap(start + (square ? 106 : 148), this.length);
    // Find a clean gap if a lapped car is close to the deployment point.
    for (
      let i = 0;
      i < 24 && cars.some((c) => Math.abs(deltaS(c.distanceAlongTrack, this.s, this.length)) < 14);
      i++
    )
      this.s = wrap(this.s + 18, this.length);
    this.active = true;
    this.targets.clear();
    this.passed.clear();
    this.sites.length = 0;
    this.travel =
      this.elapsed =
      this.leaving =
      this.over =
      this.green =
      this.penaltyWait =
      this.playerTravel =
        0;
    this.lastPlayerS = pose.s;
    this.initialGap = wrap(this.s - pose.s, this.length);
    this.train.length = 0;
    this.contact = this.passedSC = this.speeding = false;
    this.grace = 4;
    this.warning = '';
  }

  step(
    dt: number,
    circuit: ICircuitDefinition,
    pose: TrackPose,
    score: number,
    playerSpeed: number,
    playerOut: boolean,
    cars: AICarController[],
    clean?: (x: number, z: number) => void,
    impact?: (speed: number) => void
  ) {
    this.green = Math.max(0, this.green - dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (!this.active && this.queue.length && this.cooldown <= 0)
      this.deploy(circuit, pose, score, playerOut, cars);
    if (!this.active) return;
    for (const point of this.queue) {
      const site = this.sites.find((p) => Math.hypot(p.x - point.x, p.z - point.z) < 40 && p.age < 7);
      if (!site) this.sites.push({ ...point, age: 0, removed: false });
    }
    this.queue.length = 0;
    this.elapsed += dt;
    this.penaltyWait = Math.max(0, this.penaltyWait - dt);
    const incident = this.incident;
    if (incident) {
      incident.age += dt;
      if (incident.age >= 8 && !incident.removed) {
        clean?.(incident.x, incident.z);
        incident.removed = true;
      }
    }
    const length = this.length;
    const remaining = length - this.travel;
    if (!incident && remaining < 105) this.leaving = Math.min(1, this.leaving + dt / 3.3);
    const cruise = (this.limit - 21) / 3.6;
    this.speed = MathUtils.damp(this.speed, cruise + this.leaving * 10, 1.4, dt);
    this.travel += dt * this.speed;
    this.s = wrap(this.s + dt * this.speed, length);
    const delta = deltaS(pose.s, this.lastPlayerS, length);
    if (Math.abs(delta) < 10) this.playerTravel += delta;
    else this.initialGap = wrap(this.s - pose.s, length) - this.travel + this.playerTravel;
    this.lastPlayerS = pose.s;
    this.gap = this.initialGap + this.travel - this.playerTravel;
    this.warning = '';
    let infraction = '';
    if (playerOut) {
      this.targets.clear();
      this.passed.clear();
      this.grace = this.elapsed + 2;
      this.initialGap = wrap(this.s - pose.s, length) - this.travel + this.playerTravel;
      this.over = 0;
    }
    for (const a of cars) {
      const s = a.distanceAlongTrack;
      const ahead = wrap(this.s - s, length);
      a.neutralLimit = this.limit / 3.6 - 0.6;
      if (this.leaving < 0.7 && ahead < 120)
        a.neutralLimit = Math.min(a.neutralLimit, Math.max(0, this.speed + 0.6 * (ahead - 16)));
      const id = a.team.id;
      const rel = deltaS(s, pose.s, length);
      if (
        playerOut ||
        a.isInPitLane ||
        a.isEnteringPitTransition ||
        a.retired ||
        a.isFinished ||
        a.damage.isTotaled ||
        a.speedMs < 3 ||
        Math.abs(a.pose.d) > 6 ||
        Math.abs(rel) > 140
      ) {
        this.targets.delete(id);
        this.passed.delete(id);
        continue;
      }
      if (rel > 2) {
        this.targets.add(id);
        this.passed.delete(id);
      }
      if (rel < -3 && this.targets.has(id)) {
        this.warning = 'Devuelve la posición';
        const age = (this.passed.get(id) ?? 0) + dt;
        this.passed.set(id, age);
        if (age > 2) {
          infraction = 'Adelantamiento bajo SC';
          this.targets.delete(id);
          this.passed.delete(id);
        }
      }
    }
    this.paceTrain(cars, pose, playerOut);
    if (!playerOut) {
      if (playerSpeed > this.limit + 3) {
        this.warning = 'Reduce la velocidad';
        if (this.elapsed > this.grace) this.over += dt;
        if (this.over > 0.9 && !this.speeding) {
          infraction = 'Exceso de velocidad bajo SC';
          this.speeding = true;
        }
      } else {
        this.over = 0;
        this.speeding = false;
      }
      if (this.gap < 12 && this.leaving < 0.7) this.warning = 'Guarda distancia con el SC';
      // Contact with the rear of the pace car removes the closing speed.
      // Keep steering manual and allow an illegal pass in a different lane.
      const touching = this.leaving === 0 && this.gap > 0 && this.gap < 5.35 && Math.abs(pose.d) < 1.86;
      if (touching && pose.speed > this.speed) {
        impact?.(this.speed - 1);
        if (!this.contact) infraction = 'Contacto con el coche de seguridad';
        this.contact = true;
      }
      if (this.gap > 9) this.contact = false;
      if (this.gap < -3 && !this.passedSC && this.leaving < 0.7) {
        this.passedSC = true;
        infraction = 'Adelantar al coche de seguridad';
      }
    }
    if (this.travel >= length && this.leaving >= 1 && !this.incident) {
      this.active = false;
      this.green = 3;
      this.cooldown = 5;
      this.warning = '';
      for (const a of cars) a.neutralLimit = Infinity;
    }
    if (infraction && this.penaltyWait === 0) {
      this.penaltyWait = 3;
      return infraction;
    }
  }
}
