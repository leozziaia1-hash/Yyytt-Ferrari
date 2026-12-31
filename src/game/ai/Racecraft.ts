import { MathUtils } from 'three';
import type { RaceDifficulty } from '../career/CareerTypes';
import type { SplinePoint } from '../career/CircuitWaypoints';

export const skills = {
  easy: { pace: 0.83, brake: 21, reaction: 0.31, gap: 0.57, attack: 0.34, accuracy: 0.52 },
  amateur: { pace: 0.89, brake: 23.5, reaction: 0.26, gap: 0.48, attack: 0.48, accuracy: 0.66 },
  medium: { pace: 0.95, brake: 26, reaction: 0.21, gap: 0.39, attack: 0.63, accuracy: 0.79 },
  expert: { pace: 0.995, brake: 28, reaction: 0.16, gap: 0.32, attack: 0.78, accuracy: 0.9 },
  hard: { pace: 1.09, brake: 32, reaction: 0.12, gap: 0.26, attack: 0.91, accuracy: 0.97 },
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

// Grid slots start on both sides of the timing line in the spline coordinates.
export function raceDistance(lap: number, sector: number, s: number, length: number, square: boolean) {
  let progress = s - (square ? 82 : 0);
  if (sector === 0 && progress > length * 0.8) progress -= length;
  if (sector > 0 && progress <= 0) progress += length;
  return (lap - 1) * length + progress;
}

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

// Air reaches the follower along the leader's recent path, not its current
// lateral position. Strong changes of heading disperse the wake through turns.
export function wakeBehind(me: TrackPose, other: TrackPose, length: number) {
  const gap = deltaS(other.s, me.s, length);
  if (gap < 3 || gap > 95 || other.speed < 10 || me.speed < 10) return 0;
  const time = Math.min(0.85, gap / other.speed);
  const trail = other.d - clamp(other.lateral * time, -2.5, 2.5);
  const offset = (trail - me.d) / (1.65 + gap * 0.018);
  if (Math.abs(offset) > 1.8) return 0;
  const speed = Math.min(1, Math.min(me.speed, other.speed) / 66);
  const alignment = Math.max(0, Math.cos(other.tangent - me.tangent));
  return speed * speed * alignment ** 3 * Math.exp(-offset * offset) * (1 - gap / 95) ** 2;
}

// Combine partially overlapping wakes with diminishing returns. The low
// pressure core is narrower than the turbulence that unloads the front wing.
export class Airflow {
  drag = 0;
  turbulence = 0;
  reset() {
    this.drag = this.turbulence = 0;
  }
  add(me: TrackPose, other: TrackPose, length: number, open = false) {
    const strength = wakeBehind(me, other, length);
    if (!strength) return;
    const drag = strength * (open ? 0.82 : 1);
    const turbulent = Math.sqrt(strength) * (open ? 0.77 : 1);
    this.drag += (1 - this.drag) * drag;
    this.turbulence += (1 - this.turbulence) * turbulent;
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
  readonly air = new Airflow();
  get wake() {
    return this.air.drag;
  }
  // Reuse a small buffer for potential lane conflicts, including a third car
  // closing from behind or braking immediately beyond the intended pass.
  private neighbors = new Float64Array(4 * 20);
  private count = 0;
  pressure = 0;
  private blueFlag = false;
  private backmarker = false;

  begin(width: number, corner: boolean) {
    this.min = -width;
    this.max = width;
    this.front = this.threat = this.left = this.closingLimit = Infinity;
    this.right = -Infinity;
    this.blockedLeft = this.blockedRight = this.emergency = false;
    this.rearClear = true;
    this.tight = corner;
    this.air.reset();
    this.count = 0;
    this.blueFlag = this.backmarker = false;
  }

  observe(me: TrackPose, other: TrackPose, length: number, lapsAhead = 0, drs = false) {
    const gap = deltaS(other.s, me.s, length);
    if (gap > 100 || gap < -45 || Math.abs(other.d) > Math.max(8, this.max + 3)) return;
    this.air.add(me, other, length, drs);
    if (gap < 70 && this.count < this.neighbors.length) {
      this.neighbors[this.count++] = gap;
      this.neighbors[this.count++] = other.d;
      this.neighbors[this.count++] = other.speed - me.speed;
      this.neighbors[this.count++] = other.lateral;
    }
    if (gap < 0 && lapsAhead > 0 && other.speed > me.speed - 1) this.blueFlag = true;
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
    if (overlapSoon && sep > 1.3 && sep < 5.8 && !(gap > 5 && other.speed < 1 && sep < 2.35)) {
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
      this.backmarker = lapsAhead < 0;
      this.front = gap;
      this.carD = other.d;
      this.speed = other.speed;
    }
  }

  private laneClear(me: TrackPose, target: number) {
    const horizon = clamp((this.front - 5.5) / Math.max(1, me.speed - this.speed), 0.65, 1.35);
    for (let i = 0; i < this.count; i += 4) {
      const gap = this.neighbors[i],
        d = this.neighbors[i + 1],
        relative = this.neighbors[i + 2];
      if (gap === this.front && d === this.carD) continue;
      // A pursuer still directly behind isn't occupying the lane we move into.
      if (
        gap < -8 &&
        Math.abs(me.d - d) < 1 &&
        Math.abs(target - d) > 2 &&
        Math.abs(this.neighbors[i + 3]) < 0.6
      )
        continue;
      const t = relative === 0 ? horizon : clamp(-gap / relative, 0.35, horizon);
      const longitudinal = gap + relative * t;
      if (Math.abs(longitudinal) > 8 + Math.max(0, -relative) * 0.22) continue;
      const side = d + clamp(this.neighbors[i + 3] * t, -1.7, 1.7);
      if (Math.abs(target - side) < (this.tight ? 3.35 : 2.9)) return false;
    }
    return true;
  }

  plan(
    dt: number,
    me: TrackPose,
    line: number,
    turn: number,
    skill: (typeof skills)[RaceDifficulty],
    style: (typeof styles)[number],
    launch: boolean,
    neutral = false
  ) {
    const gap = this.front,
      closing = me.speed - this.speed;
    this.commit = Math.max(0, this.commit - dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.defend = Math.max(0, this.defend - dt);
    this.pressure = MathUtils.damp(this.pressure, Math.max(0, 1 - this.threat / 38), 1.6, dt);
    if (this.blueFlag) this.defend = 0;
    this.limit = this.closingLimit;
    const alongside = Number.isFinite(this.left) || Number.isFinite(this.right);
    let canLeft = !this.blockedLeft && this.carD + 3.1 <= Math.min(this.left, this.max);
    let canRight = !this.blockedRight && this.carD - 3.1 >= Math.max(this.right, this.min);
    const intent = skill.attack * style.attack + (this.backmarker ? 0.22 : 0);
    const attackRange = clamp(14 + closing * 0.85 + intent * 15, 15, 53);
    const stalled = gap < 32 && this.speed < 1 && me.speed < 24;
    if (neutral && !stalled) {
      this.commit = this.defend = 0;
      launch = true;
      if (gap < 75 && this.speed > 2)
        this.limit = Math.min(this.limit, Math.max(0, this.speed + 0.55 * (gap - 9 - me.speed * 0.32)));
    }
    const eligible =
      (!launch || stalled) &&
      gap < (stalled ? 32 : attackRange) &&
      (this.speed < 2 || closing > 1.8 - intent * 1.5) &&
      (!this.tight || this.speed < 9 || (intent > 0.82 && gap > 16 && closing > 3 && closing < 9 && !launch));
    this.state = 'follow';
    this.target = line;
    if (!stalled && this.count >= 8 && (eligible || this.commit > 0)) {
      canLeft = canLeft && this.laneClear(me, this.carD + 3.25);
      canRight = canRight && this.laneClear(me, this.carD - 3.25);
    }
    const outsideFree = stalled && (canLeft || canRight);
    if (
      (!alongside || outsideFree) &&
      !this.commit &&
      (!this.cooldown || stalled) &&
      eligible &&
      (canLeft || canRight)
    ) {
      const preferred = stalled
        ? Math.abs(me.d - this.carD) > 0.6
          ? Math.sign(me.d - this.carD)
          : Math.sign(this.carD) || 1
        : this.lastSide
          ? -this.lastSide
          : turn || (this.carD > 0 ? -1 : 1);
      this.passSide = canLeft && canRight ? preferred : canLeft ? 1 : -1;
      this.commit = 1.6;
      this.defend = 0;
    }
    if (alongside && !outsideFree) {
      // Never cross a car's occupied lane, including on corner exit.
      const lo = Math.max(this.min, this.right),
        hi = Math.min(this.max, this.left);
      this.state = 'alongside';

      // Opposite safety margins can overlap even with clear road ahead.
      // Centre within the remaining space and brake only for longitudinal risk.
      this.target = lo <= hi ? clamp(me.d, lo, hi) : clamp((lo + hi) * 0.5, this.min, this.max);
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
    } else if (this.blueFlag && !this.tight && !launch) {
      this.state = 'yield';
      this.target = me.d;
      this.limit = Math.min(this.limit, Math.max(28, me.speed - 0.45));
    } else if (!launch && gap > 35) {
      if (
        !this.cooldown &&
        this.threat < 12 + skill.attack * style.defend * 17 &&
        turn &&
        !this.tight &&
        this.laneClear(me, turn * 2.35)
      ) {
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
    if (
      this.state === 'follow' &&
      this.tight &&
      gap > 14 &&
      gap < 30 &&
      turn &&
      !launch &&
      !this.blueFlag &&
      intent > 0.55
    ) {
      this.target = line - turn * 0.75;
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
    if (!this.commit && gap > 65) this.lastSide = 0;
    if (this.emergency) {
      this.state = 'yield';
      this.limit = 0;
    }
    this.target = clamp(this.target, this.min, this.max);
  }
}
