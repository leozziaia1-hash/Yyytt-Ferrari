import { MathUtils } from 'three';
import { Formation, FORMATION_SECONDS } from './Formation';
import { deltaS, type TrackPose } from '../ai/Racecraft';
import type { AICarController } from '../ai/AICarController';
import type { ICircuitDefinition } from '../circuits/ICircuit';

export type Neutralisation = {
  phase: 'deploy' | 'train' | 'in' | 'green';
  remaining: number;
  warning: string;
  gap: number;
  cleanup: boolean;
  handover?: number;
  trackside?: boolean;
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
  private cruise = 0;
  readonly formation = new Formation();
  get handover() {
    return this.active ? Math.max(0, FORMATION_SECONDS - this.elapsed) : 0;
  }
  leaving = 0;
  warning = '';
  gap = 0;
  sites: Incident[] = [];
  private cooldown = 0;
  private targets = new Set<string>();
  private passed = new Map<string, number>();
  private queue: { x: number; z: number }[] = [];
  private length = 1;
  private penaltyWait = 0;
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

  // Use the normal closing velocity from the collision solver. Neither a
  // high speed scrape, a stranded car nor loose bodywork can deploy the SC.
  report(x: number, z: number, impactKmh: number) {
    if (!(impactKmh >= 70) || (!this.active && this.cooldown > 0)) return;
    if (this.queue.some((p) => Math.hypot(x - p.x, z - p.z) < 15)) return;
    this.queue.push({ x, z });
  }
  get incident() {
    return this.sites.find((p) => p.age < FORMATION_SECONDS);
  }
  get phase(): Neutralisation['phase'] {
    return !this.active ? 'green' : this.leaving > 0 ? 'in' : this.handover > 0 ? 'deploy' : 'train';
  }
  snapshot(): Neutralisation | undefined {
    if (!this.active && this.green <= 0) return;
    return {
      phase: this.phase,
      handover: this.handover,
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
    this.speed = this.cruise = (square ? 69 : 99) / 3.6;
    this.s = wrap(this.formation.start(circuit, pose, score, playerOut, cars, this.cruise), this.length);
    this.active = true;
    this.targets.clear();
    this.passed.clear();
    this.sites.length = this.train.length = 0;
    this.travel = this.elapsed = this.leaving = this.green = this.penaltyWait = this.gap = 0;
    this.contact = this.passedSC = false;
    this.warning = '';
  }

  step(
    dt: number,
    circuit: ICircuitDefinition,
    pose: TrackPose,
    score: number,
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
      const site = this.sites.find((p) => Math.hypot(p.x - point.x, p.z - point.z) < 40 && p.age < 5);
      if (!site) this.sites.push({ ...point, age: 0, removed: false });
    }
    this.queue.length = 0;
    const assembling = this.handover > 0;
    this.elapsed += dt;
    if (Math.abs(this.elapsed - FORMATION_SECONDS) < 1e-8) this.elapsed = FORMATION_SECONDS;
    if (!assembling) this.formation.clear();
    this.penaltyWait = Math.max(0, this.penaltyWait - dt);
    const incident = this.incident;
    if (incident) {
      incident.age += dt;
      if (incident.age >= 5.85 && !incident.removed) {
        clean?.(incident.x, incident.z);
        incident.removed = true;
      }
    }
    const length = this.length;
    const remaining = length - this.travel;
    if (!incident && remaining < 105) this.leaving = Math.min(1, this.leaving + dt / 3.3);
    this.speed = MathUtils.damp(this.speed, this.cruise + this.leaving * 10, 1.4, dt);
    if (!assembling) this.travel += dt * this.speed;
    this.s = wrap(this.s + dt * this.speed, length);
    const previousGap = this.gap;
    this.gap = deltaS(this.s, pose.s, length);
    this.warning = '';
    let infraction = '';
    if (playerOut || assembling) {
      this.targets.clear();
      this.passed.clear();
    }
    for (const a of cars) {
      const s = a.distanceAlongTrack;
      const ahead = wrap(this.s - s, length);
      // Catch up at normal racing pace until braking for the car ahead.
      a.neutralLimit = Number.MAX_VALUE;
      if (this.leaving < 0.7 && ahead < 190)
        a.neutralLimit = Math.min(
          a.neutralLimit,
          Math.max(
            0,
            Math.min(
              this.speed + 0.6 * (ahead - 16),
              Math.sqrt(this.speed ** 2 + 32 * Math.max(0, ahead - 17))
            )
          )
        );
      const id = a.team.id;
      const rel = deltaS(s, pose.s, length);
      if (
        assembling ||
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
    if (assembling) this.train.length = 0;
    this.paceTrain(cars, pose, playerOut);
    if (!playerOut && !assembling) {
      if (this.gap >= 0 && this.gap < 12 && this.leaving < 0.7) this.warning = 'Guarda distancia con el SC';
      // Contact with the rear of the pace car removes the closing speed.
      // Keep steering manual and allow an illegal pass in a different lane.
      const touching = this.leaving === 0 && this.gap > 0 && this.gap < 5.35 && Math.abs(pose.d) < 1.86;
      if (touching && pose.speed > this.speed) {
        impact?.(this.speed - 1);
        if (!this.contact) infraction = 'Contacto con el coche de seguridad';
        this.contact = true;
      }
      if (this.gap > 9) this.contact = false;
      if (
        previousGap >= -3 &&
        previousGap < 10 &&
        this.gap < -3 &&
        this.gap > -10 &&
        !this.passedSC &&
        this.leaving < 0.7
      ) {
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
