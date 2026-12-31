import type { DrsZoneConfig } from '../circuits/ICircuit';
import { deltaS } from '../ai/Racecraft';

/** Each detection loop measures the time between actual crossings. The
 * entitlement belongs to its next activation zone, including across lap zero. */
export class DetectionLoops {
  private last = new Float64Array(0);
  private previous = new Float64Array(0);
  private grants = new Int16Array(0);
  private crossings: { index: number; time: number; zone: number }[] = [];
  private previousTime = 0;
  constructor(
    private zones: readonly DrsZoneConfig[],
    private length: number,
    count: number
  ) {
    this.last = new Float64Array(zones.length).fill(-Infinity);
    this.previous = new Float64Array(count).fill(NaN);
    this.grants = new Int16Array(count).fill(-1);
  }
  sample(index: number, s: number, now: number, lap: number, active: boolean) {
    const from = this.previous[index];
    this.previous[index] = active ? s : NaN;
    if (!active) {
      this.grants[index] = -1;
      return false;
    }
    const step = deltaS(s, from, this.length);
    let allowed = false;
    for (let i = 0; i < this.zones.length; i++) {
      const zone = this.zones[i];
      const ahead = deltaS(zone.detectionDistance, from, this.length);
      if (step > 0 && step < 15 && ahead > 0 && ahead <= step) {
        const time = this.previousTime + ((now - this.previousTime) * ahead) / step;
        this.crossings.push({ index, time, zone: i });
      }
      const inside =
        zone.startDistance <= zone.endDistance
          ? s >= zone.startDistance && s < zone.endDistance
          : s >= zone.startDistance || s < zone.endDistance;
      if (inside && this.grants[index] === i && lap >= 2) allowed = true;
    }
    return allowed;
  }
  endFrame(now: number) {
    if (this.crossings.length) {
      this.crossings.sort((a, b) => a.time - b.time);
      for (const { index, time, zone } of this.crossings) {
        const gap = time - this.last[zone];
        this.grants[index] = gap >= 0 && gap < 1 ? zone : -1;
        this.last[zone] = time;
      }
      this.crossings.length = 0;
    }
    this.previousTime = now;
  }
}

// Both timing straights run in +X. Only interpolate a validated lap change,
// never a reset, a backwards crossing or a jump between distant poses.
export function crossingTime(now: number, dt: number, line: number, from: number, to: number) {
  return from < line && to >= line && to - from < 15 ? now - (dt * (to - line)) / (to - from) : now;
}

export class RaceResult {
  crossing = Infinity;
  retirementDistance = 0;
  lap = 1;
  time = Infinity;
  laps = 0;
  retired = false;
  penalty = 0;
  get done() {
    return this.retired || Number.isFinite(this.time);
  }
  get adjusted() {
    return this.time + this.penalty;
  }
  record(lap: number, time: number, flag: boolean, retired: boolean, penalty: number, progress = 0) {
    if (this.done) return;
    if (retired) {
      this.retired = true;
      this.retirementDistance = progress;
    } else if (flag && lap > this.lap) {
      this.time = time;
      this.laps = lap - 1;
      this.penalty = penalty;
    }
    this.lap = lap;
  }
}

export function compareRaceResults(
  a: { result: RaceResult; score: number },
  b: { result: RaceResult; score: number }
) {
  const x = a.result,
    y = b.result;
  if (x.retired && y.retired) return y.retirementDistance - x.retirementDistance;
  return (
    Number(x.retired) - Number(y.retired) || y.laps - x.laps || x.adjusted - y.adjusted || b.score - a.score
  );
}

// Ten samples per second for just over three minutes. Query the actual time
// the leading car crossed the trailing car's distance, including pit lane time.
export class TimingTrace {
  private distance = new Float64Array(2048);
  private time = new Float64Array(2048);
  private departure = new Float64Array(2048);
  private count = 0;
  sample(s: number, t: number) {
    if (this.count) {
      const delta = s - this.distance[(this.count - 1) & 2047];
      // A tow or a reset starts a new trace. Do not interpolate a fictional
      // split between the incident and the pit or retain the abandoned lap.
      if (Math.abs(delta) > 20) this.count = 0;
      else if (delta <= 0) {
        // Keep the arrival split at a stopped car, but interpolate the next
        // segment from its departure so a stop never becomes fictitious pace.
        this.departure[(this.count - 1) & 2047] = t;
        return;
      }
    }
    const i = this.count++ & 2047;
    this.distance[i] = s;
    this.time[i] = this.departure[i] = t;
  }
  gap(s: number, now: number) {
    let lo = Math.max(0, this.count - 2048),
      hi = this.count - 1;
    if (hi < lo || s < this.distance[lo & 2047] || s > this.distance[hi & 2047]) return null;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.distance[mid & 2047] < s) lo = mid + 1;
      else hi = mid;
    }
    const b = lo & 2047,
      a = (lo - 1) & 2047;
    if (s === this.distance[b]) return Math.max(0, now - this.time[b]);
    const f = (s - this.distance[a]) / (this.distance[b] - this.distance[a]);
    return Math.max(0, now - this.departure[a] - f * (this.time[b] - this.departure[a]));
  }
}
