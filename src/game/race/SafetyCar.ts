import { MathUtils } from 'three';
import type { DebrisRigidBodySystem, RecoverySite } from '../damage/DebrisRigidBodySystem';
import { Formation, FORMATION_SECONDS, road } from './Formation';
import { deltaS, type TrackPose } from '../ai/Racecraft';
import type { AICarController } from '../ai/AICarController';
import type { ICircuitDefinition } from '../circuits/ICircuit';

export const MAJOR_IMPACT_KMH = 70;
export const SAFETY_SECONDS = 10;
const EXIT_SECONDS = 1.8;
const DECISION_SECONDS = 6;
export type Neutralisation = {
  impact?: boolean;
  repairSeconds?: number;
  repaired?: boolean;
  phase: 'deploy' | 'train' | 'in' | 'green';
  remaining: number;
  warning: string;
  gap: number;
  cleanup: boolean;
  handover?: number;
};
const wrap = (s: number, length: number) => ((s % length) + length) % length;

// The course car occupies physical metres on the circuit, independent of lap
// numbering. Backmarkers queue behind it too. Timers use race time, never RAF.
export class SafetyCar {
  active = false;
  elapsed = 0;
  green = 0;
  s = 0;
  speed = 0;
  private cruise = 0;
  readonly formation = new Formation();
  get handover() {
    return this.active ? Math.max(0, FORMATION_SECONDS - this.elapsed) : 0;
  }
  leaving = 0;
  warning = '';
  gap = 0;
  sites: RecoverySite[] = [];
  debris?: Pick<DebrisRigidBodySystem, 'manageIncident'>;
  private cooldown = 0;
  private playerCrash = false;
  private decision?: 'repair' | 'continue';
  repairPending = false;
  repaired = false;

  chooseRepair(repair: boolean) {
    if (!this.repairPending || this.decision) return;
    this.decision = repair ? 'repair' : 'continue';
  }

  // The decision clock starts only after slow motion has finished.
  resolveRepair(totaled: boolean) {
    if (!this.repairPending || this.elapsed < 0.15) return false;
    if (totaled && this.decision === 'continue') this.decision = undefined;
    if (!this.decision && this.elapsed < DECISION_SECONDS) return false;
    this.repairPending = false;
    this.repaired = this.decision !== 'continue';
    return this.repaired;
  }

  private targets = new Set<string>();
  private passed = new Map<string, number>();
  private queue: { x: number; z: number }[] = [];
  private length = 1;
  lateral = 0;
  private side = 1;
  braking = false;
  get remaining() {
    return Math.max(0, SAFETY_SECONDS - this.elapsed);
  }
  get separated() {
    return Math.abs(this.lateral) >= 2.45;
  }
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
  report(x: number, z: number, impactKmh: number, playerCrash = false) {
    if (!(impactKmh >= MAJOR_IMPACT_KMH) || !Number.isFinite(x) || !Number.isFinite(z)) return;
    if (playerCrash && !this.handover) {
      this.playerCrash = true;
      this.cooldown = 0;
    }
    if (!this.active && this.cooldown > 0) return;
    if (this.queue.some((p) => Math.hypot(x - p.x, z - p.z) < 6)) return;
    this.queue.push({ x, z });
  }
  get recoveringPlayer() {
    return this.playerCrash || this.repairPending;
  }
  get incident() {
    return this.sites[0];
  }
  get phase(): Neutralisation['phase'] {
    return !this.active ? 'green' : this.leaving > 0 ? 'in' : this.handover > 0 ? 'deploy' : 'train';
  }
  snapshot(): Neutralisation | undefined {
    if (!this.active && this.green <= 0) return;
    return {
      phase: this.phase,
      repairSeconds: this.repairPending ? Math.max(0, DECISION_SECONDS - this.elapsed) : undefined,
      repaired: this.handover > 0 && this.repaired,
      handover: this.handover,
      remaining: Math.max(0, Math.ceil(this.remaining)),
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
    cars: AICarController[],
    playerLap: number
  ) {
    const square = circuit.id === 'square_apex';
    this.repairPending = this.playerCrash && !playerOut;
    this.playerCrash = this.repaired = false;
    this.decision = undefined;
    this.length = circuit.totalLength;
    this.speed = this.cruise = (square ? 69 : circuit.id === 'monaco' ? 78 : 99) / 3.6;
    this.s = wrap(
      this.formation.start(circuit, pose, score, playerOut, cars, this.cruise, playerLap),
      this.length
    );
    // Pick the outside of the upcoming bend once. Never weave across
    // the train when the road changes direction in a chicane.
    const start = road(circuit, this.s + this.speed * (SAFETY_SECONDS - EXIT_SECONDS));
    const end = road(circuit, this.s + this.speed * SAFETY_SECONDS);
    this.side = start.dx * end.dz - start.dz * end.dx > 0 ? -1 : 1;
    this.lateral = 0;
    this.braking = false;
    this.active = true;
    this.targets.clear();
    this.passed.clear();
    this.train.length = 0;
    this.elapsed = this.leaving = this.green = this.gap = 0;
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
    impact?: (speed: number) => void,
    playerLap = 1,
    finishing = false
  ) {
    this.green = Math.max(0, this.green - dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    if ((!this.active || this.playerCrash) && this.queue.length && this.cooldown <= 0)
      this.deploy(circuit, pose, score, playerOut, cars, playerLap);
    if (!this.active) return;
    dt = Math.min(dt, this.remaining);
    for (const point of this.queue) {
      const site = this.sites.find((p) => Math.hypot(p.x - point.x, p.z - point.z) < 6 && p.age < 1);
      if (!site) this.sites.push({ ...point, age: 0 });
    }
    this.queue.length = 0;
    const assembling = this.handover > 0;
    this.elapsed += dt;
    if (Math.abs(this.elapsed - FORMATION_SECONDS) < 1e-8) this.elapsed = FORMATION_SECONDS;
    if (this.remaining < 1e-8) this.elapsed = SAFETY_SECONDS;
    const release = this.remaining === 0;
    if (!assembling || release) this.formation.clear();
    // Clear only pieces owned by this accident. This runs on the race clock
    // even if the driver is in the pits or a render frame is skipped.
    for (const site of this.sites) {
      site.age += dt;
      const expired = release || site.age >= FORMATION_SECONDS - 1e-8;
      if (site.age <= 1.5 || expired) this.debris?.manageIncident(site, expired);
    }
    while (this.sites.length && (release || this.sites[0].age >= FORMATION_SECONDS - 1e-8))
      this.sites.shift();
    const length = this.length;
    this.leaving = MathUtils.clamp(1 - this.remaining / EXIT_SECONDS, 0, 1);
    const exit = MathUtils.smootherstep(this.leaving, 0, 0.93);
    this.braking = exit > 0.4;
    this.speed = this.cruise * (1 - 0.18 * MathUtils.smoothstep(exit, 0.4, 1));
    this.s = wrap(this.s + dt * this.speed, length);
    // Keep room for the body, even along the narrowest Armco in Monaco.
    if (this.leaving) {
      this.lateral = this.side * exit * Math.min(4.6, road(circuit, this.s).halfWidth - 1.65);
    }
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
      if (ahead < 190 && !this.separated)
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
      // Keep the leader at formation pace after the course car turns off.
      if (this.separated) a.neutralLimit = this.cruise;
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
        (Math.abs(rel) > 140 && !this.passed.has(id))
      ) {
        this.targets.delete(id);
        this.passed.delete(id);
        continue;
      }
      if (rel > 2 || (this.passed.has(id) && rel > 0.3)) {
        this.targets.add(id);
        this.passed.delete(id);
      }
      if (this.passed.has(id) || (rel < (release || finishing ? -0.3 : -3) && this.targets.has(id))) {
        const age = (this.passed.get(id) ?? 0) + dt;
        this.passed.set(id, age);
        this.warning =
          'Devuelve la posición · ' +
          Math.max(0, Math.min(this.remaining, 2 - age))
            .toFixed(1)
            .replace('.', ',') +
          ' s';
        // At green or the chequered flag there is no further opportunity
        // to give the position back. Judge the order at that instant.
        if (age >= 2 || release || finishing) {
          infraction = 'Adelantamiento bajo SC';
          this.targets.delete(id);
          this.passed.delete(id);
          this.warning = '';
        }
      }
    }
    if (assembling) this.train.length = 0;
    this.paceTrain(cars, pose, playerOut);
    if (!playerOut && !assembling) {
      if (!this.warning && this.gap >= 0 && this.gap < 12 && !this.separated)
        this.warning = 'Guarda distancia con el SC';
      // Contact with the rear of the pace car removes the closing speed.
      // Keep steering manual and allow an illegal pass in a different lane.
      const touching =
        !this.leaving && this.gap > 0 && this.gap < 5.35 && Math.abs(pose.d - this.lateral) < 1.86;
      if (touching && pose.speed > this.speed) {
        impact?.(this.speed - 1);
        if (!this.contact) infraction = 'Contacto con el coche de seguridad';
        this.contact = true;
      }
      if (this.gap > 9) {
        this.contact = false;
        this.passedSC = false;
      }
      if (
        previousGap >= -3 &&
        previousGap < 10 &&
        this.gap < -3 &&
        this.gap > -10 &&
        !this.passedSC &&
        !this.separated
      ) {
        this.passedSC = true;
        infraction = 'Adelantar al coche de seguridad';
      }
    }
    if (release) {
      this.active = false;
      this.train.length = 0;
      this.targets.clear();
      this.passed.clear();
      this.green = 3;
      this.cooldown = 5;
      this.warning = '';
      for (const a of cars) a.neutralLimit = Infinity;
    }
    // Per-rival state and contact latches already de-duplicate the event.
    // A global cooldown could swallow another illegal pass on the next tick.
    if (infraction) return infraction;
  }
}
