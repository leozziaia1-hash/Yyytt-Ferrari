import { MathUtils } from 'three';
import type { RaceDifficulty } from '../career/CareerTypes';
import type { SplinePoint } from '../career/CircuitWaypoints';

export const skills = {
  easy: { pace: 0.76, brake: 19, reaction: 0.31, gap: 0.57, attack: 0.34, accuracy: 0.52 },
  amateur: { pace: 0.81, brake: 21, reaction: 0.26, gap: 0.48, attack: 0.48, accuracy: 0.66 },
  medium: { pace: 0.86, brake: 23, reaction: 0.21, gap: 0.39, attack: 0.63, accuracy: 0.79 },
  expert: { pace: 0.9, brake: 25, reaction: 0.16, gap: 0.32, attack: 0.78, accuracy: 0.9 },
  hard: { pace: 0.94, brake: 27, reaction: 0.12, gap: 0.26, attack: 0.91, accuracy: 0.97 },
} satisfies Record<RaceDifficulty, object>;

export const styles = [
  { name: 'Equilibrado', pace: 1, attack: 1, defend: 1, braking: 1 },
  { name: 'Estratega', pace: 0.987, attack: 0.86, defend: 1.04, braking: 0.96 },
  { name: 'Especialista en frenada', pace: 0.994, attack: 1.08, defend: 0.94, braking: 1.05 },
  { name: 'Defensivo', pace: 0.979, attack: 0.91, defend: 1.16, braking: 0.98 },
  { name: 'Atacante', pace: 0.99, attack: 1.14, defend: 0.87, braking: 1.01 },
];

const clamp = MathUtils.clamp;
export const deltaS = (a: number, b: number, length: number) => {
  const d = a - b;
  return d > length / 2 ? d - length : d < -length / 2 ? d + length : d;
};

// One signed frame for sensing, steering and track boundaries. Positive d
// points along (-dz,dx), i.e. to the driver's left.
export class TrackPose {
  s = 0;
  d = 0;
  speed = 0;
  lateral = 0;
  idx = 0;
  along = 0;
  tangent = 0;
  locate(pts: SplinePoint[], x: number, z: number, yaw: number, speed: number, side = 0) {
    const n = pts.length;
    let best = Infinity,
      nearest = this.idx;
    for (let i = -5; i <= 8; i++) {
      const k = (this.idx + i + n) % n,
        p = pts[k];
      const dist = (x - p.x) ** 2 + (z - p.z) ** 2;
      if (dist < best) {
        best = dist;
        nearest = k;
      }
    }
    if (best > 18 ** 2)
      for (let k = 0; k < n; k++) {
        const p = pts[k],
          dist = (x - p.x) ** 2 + (z - p.z) ** 2;
        if (dist < best) {
          best = dist;
          nearest = k;
        }
      }
    best = Infinity;
    for (let i = -1; i <= 0; i++) {
      const k = (nearest + i + n) % n,
        p = pts[k],
        q = pts[(k + 1) % n];
      const dx = q.x - p.x,
        dz = q.z - p.z,
        u = x - p.x,
        v = z - p.z;
      const t = clamp((u * dx + v * dz) / Math.max(0.00001, dx * dx + dz * dz), 0, 1);
      const err = (u - dx * t) ** 2 + (v - dz * t) ** 2;
      if (err >= best) continue;
      best = err;
      this.idx = k;
      this.along = t * p.segmentLength!;
      this.s = p.accumulatedDistance! + this.along;
      this.d = (v * dx - u * dz) / Math.hypot(dx, dz);
      this.tangent = p.yaw;
    }
    const a = yaw - this.tangent;
    this.speed = speed * Math.cos(a) - side * Math.sin(a);
    this.lateral = -speed * Math.sin(a) - side * Math.cos(a);
    return this;
  }
}

export type Maneuver = 'follow' | 'draft' | 'pass' | 'defend' | 'alongside' | 'yield' | 'cutback';
export class Racecraft {
  state: Maneuver = 'follow';
  target = 0;
  limit = Infinity;
  emergency = false;
  private passSide = 0;
  private commit = 0;
  private defend = 0;
  private cooldown = 0;
  private defenseLine = 0;
  private lastSide = 0;
  private front = Infinity;
  private carD = 0;
  private speed = 0;
  private threat = Infinity;
  private left = Infinity;
  private right = -Infinity;
  private blockedLeft = false;
  private blockedRight = false;
  private min = 0;
  private max = 0;
  private tight = false;
  private closingLimit = Infinity;
  rearClear = true;

  begin(width: number, corner: boolean) {
    this.min = -width;
    this.max = width;
    this.front = this.threat = this.left = this.closingLimit = Infinity;
    this.right = -Infinity;
    this.blockedLeft = this.blockedRight = this.emergency = false;
    this.rearClear = true;
    this.tight = corner;
  }

  observe(me: TrackPose, other: TrackPose, length: number) {
    const gap = deltaS(other.s, me.s, length);
    if (gap > 100 || gap < -45 || Math.abs(other.d) > Math.max(8, this.max + 3)) return;
    const side = other.d - me.d,
      sep = Math.abs(side),
      closing = me.speed - other.speed;
    const eta = clamp((gap - 5.5) / Math.max(1, closing), 0, 0.55);
    const predicted = side + clamp((other.lateral - me.lateral) * eta, -1.8, 1.8);
    const clearance = this.tight ? 3.45 : 3.1;
    if (gap < 0 && sep < 3 && gap > -Math.max(9, other.speed * 0.8)) this.rearClear = false;
    if (gap < -6 && closing < -1.5 && sep < 3.6) this.threat = Math.min(this.threat, -gap);
    // Reserve lateral space before overlap when a faster car is about to
    // arrive. A move already under way takes time to unwind at the steering rack.
    const overlapSoon = gap > -9 - Math.max(0, -closing) * 0.48 && gap < 10 + Math.max(0, closing) * 0.48;
    if (overlapSoon && sep > 1.3) {
      const convergence = clamp(-Math.sign(side) * (other.lateral - me.lateral) * 0.32, 0, 1.1);
      const space = clearance + convergence;
      if (side > 0) this.left = Math.min(this.left, other.d - space);
      else this.right = Math.max(this.right, other.d + space);
    }
    if (gap > -Math.max(8, -closing * 0.9) && gap < 15) {
      if (side > 1.3 && side < 6.2) this.blockedLeft = true;
      if (side < -1.3 && side > -6.2) this.blockedRight = true;
    }
    if (gap > 0 && overlapSoon && closing > 4 && sep > 2.35 && Math.abs(predicted) < 3.05) {
      this.closingLimit = Math.min(
        this.closingLimit,
        Math.max(0, other.speed) + Math.max(3, (gap - 5.5) * 0.8)
      );
    }
    if (gap <= 0 || (sep > clearance && Math.abs(predicted) > clearance)) return;
    const room = gap - 5.5;
    if (sep < 2.35 || Math.abs(predicted) < 2.35) {
      // Stop behind an uncooperative car even if an intended pass is blocked.
      const forward = Math.max(0, other.speed);
      const safe = Math.sqrt(forward ** 2 + 2 * 32 * Math.max(0, room - Math.max(0, closing) * 0.13));
      this.closingLimit = Math.min(this.closingLimit, safe);
      if (room < Math.max(0.6, closing * 0.32) && sep < 2.35 && closing > 1) this.emergency = true;
    }
    if (gap < this.front && (sep < 2.35 || Math.abs(predicted) < 2.35)) {
      this.front = gap;
      this.carD = other.d;
      this.speed = other.speed;
    }
  }

  plan(
    dt: number,
    me: TrackPose,
    line: number,
    turn: number,
    skill: (typeof skills)[RaceDifficulty],
    style: (typeof styles)[number],
    launch: boolean
  ) {
    const gap = this.front,
      closing = me.speed - this.speed;
    this.commit = Math.max(0, this.commit - dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.defend = Math.max(0, this.defend - dt);
    this.limit = this.closingLimit;
    const alongside = Number.isFinite(this.left) || Number.isFinite(this.right);
    const canLeft = !this.blockedLeft && this.carD + 3.1 <= this.max;
    const canRight = !this.blockedRight && this.carD - 3.1 >= this.min;
    const intent = skill.attack * style.attack;
    const attackRange = clamp(14 + closing * 0.85 + intent * 15, 15, 53);
    const stalled = gap < 20 && this.speed < 1 && me.speed < 12;
    const eligible =
      !launch &&
      gap < attackRange &&
      (this.speed < 2 || closing > 1.8 - intent * 1.5) &&
      (!this.tight || this.speed < 9);
    this.state = 'follow';
    this.target = line;
    const outsideFree =
      stalled &&
      ((canLeft && this.right > -Infinity && this.left === Infinity) ||
        (canRight && this.left < Infinity && this.right === -Infinity));
    if (
      (!alongside || outsideFree) &&
      !this.commit &&
      (!this.cooldown || stalled) &&
      eligible &&
      (canLeft || canRight)
    ) {
      const preferred =
        this.speed < 2 && Math.abs(this.carD) > 1.5 ? Math.sign(this.carD) : turn || (this.carD > 0 ? -1 : 1);
      this.passSide = canLeft && canRight ? preferred : canLeft ? 1 : -1;
      this.commit = 1.6;
      this.defend = 0;
    }
    if (alongside && !outsideFree) {
      // Never cross a car's occupied lane, including on corner exit.
      const lo = Math.max(this.min, this.right),
        hi = Math.min(this.max, this.left);
      this.state = 'alongside';
      this.target = lo <= hi ? clamp(me.d, lo, hi) : clamp(me.d, this.min, this.max);
      if (lo > hi) this.limit = Math.min(this.limit, Math.max(0, me.speed - 1));
      // Keep the chosen side through the short gap between a projected
      // overlap and an actual one. Otherwise slowing briefly in the slipstream
      // can send the pursuer back across the same car's nose.
      const holding =
        this.commit > 0 && (this.passSide > 0 ? this.left === Infinity : this.right === -Infinity);
      this.commit = holding ? 0.6 : 0;
      this.defend = 0;
      this.cooldown = 0.65;
    } else if (this.commit > 0) {
      if (gap < 55 && closing > -2 && (this.passSide > 0 ? canLeft : canRight)) {
        this.state = this.lastSide && this.lastSide !== this.passSide ? 'cutback' : 'pass';
        this.target = this.carD + this.passSide * 3.25;
        this.commit = Math.max(0.35, this.commit);
      } else if (gap === Infinity) {
        this.state = 'pass';
        this.target = me.d;
        this.commit = Math.min(this.commit, 0.85);
      } else {
        this.lastSide = this.passSide;
        this.commit = 0;
        this.cooldown = 0.65;
        this.state = 'yield';
      }
    } else if (!launch && gap > 35) {
      if (!this.cooldown && this.threat < 12 + skill.attack * style.defend * 17 && turn && !this.tight) {
        this.defend = 1.25;
        this.cooldown = 4;
        this.defenseLine = turn * 2.35;
      }
      if (this.defend > 0) {
        this.state = 'defend';
        this.target = this.defenseLine;
      } else if (gap < 55 && closing > 0 && !this.tight) {
        this.state = 'draft';
        this.target = this.carD;
      }
    }
    if (gap < 75 && Math.abs(this.carD - me.d) < 2.35) {
      const passing = this.commit > 0;
      const margin =
        (!passing && this.speed < 2 && gap > 9 ? 9.5 : 5.8) +
        me.speed * (passing ? 0.065 : skill.gap * (this.tight ? 1 : 0.7));
      const catchSpeed = Math.max(0, this.speed + (gap - margin) * (passing ? 1.4 : 0.85));
      this.limit = Math.min(this.limit, catchSpeed);
      if (
        stalled &&
        passing &&
        (gap > 4.8 || (gap > 3.9 && Math.abs(this.carD - me.d) > 1.65 && (me.d - this.carD) * me.lateral > 0))
      ) {
        this.limit = Math.min(3.2, Math.max(this.limit, 1.1));
        if (me.speed < 1.6) this.emergency = false;
      }
      if (!passing && this.limit < me.speed) this.state = 'yield';
    }
    if (this.emergency) {
      this.state = 'yield';
      this.limit = 0;
    }
    this.target = clamp(this.target, this.min, this.max);
  }
}
