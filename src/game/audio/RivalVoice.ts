import { V12Audio } from './V12Audio';
import { acousticRpm } from './V12Synth';

export function rivalGain(distance: number) {
  return (0.17 * Math.max(0, 1 - distance / 90) ** 2) / (1 + distance / 18);
}

/** Keep the same spatial channel for a car as it moves from behind to ahead. */
export class RivalVoice {
  readonly synth: V12Audio;
  private gain: GainNode;
  private filter: BiquadFilterNode;
  private pan?: StereoPannerNode;
  private distance = 0;
  private radial = 0;
  id = '';

  constructor(
    private ctx: AudioContext,
    bus: AudioNode,
    seed: number
  ) {
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.Q.value = -0.5;
    this.filter.connect(this.gain);
    if (ctx.createStereoPanner) {
      this.pan = ctx.createStereoPanner();
      this.gain.connect(this.pan).connect(bus);
    } else this.gain.connect(bus);
    this.synth = new V12Audio(ctx, this.filter, seed);
  }

  update(
    id: string,
    dx: number,
    dz: number,
    yaw: number,
    rpm: number,
    gear: number,
    speed: number,
    dt: number,
    gain: number,
    throttle?: number,
    brake?: number
  ) {
    const d = Math.hypot(dx, dz);
    if (d >= 90 || gain <= 0 || !rpm) {
      this.silence();
      return;
    }
    const t = this.ctx.currentTime;
    const same = this.id === id;
    const radial = Math.max(-92, Math.min(92, (d - this.distance) / Math.max(dt, 0.001)));
    this.radial = same ? this.radial + (radial - this.radial) * (1 - Math.exp(-dt * 12)) : 0;
    this.distance = d;
    this.id = id;
    const side = (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / Math.max(1, d);
    this.pan?.pan.setTargetAtTime(Math.max(-1, Math.min(1, side * 1.25)), t, 0.048);
    this.filter.frequency.setTargetAtTime(1400 + 10100 / (1 + d / 18), t, 0.06);
    this.gain.gain.setTargetAtTime(gain, t, 0.045);
    const f = this.synth.frame;
    f.rpm = (acousticRpm(rpm) * 343) / (343 + this.radial);
    f.braking = brake === undefined ? same && f.speed - speed > dt * 3 : brake > 0.08;
    f.throttle = throttle ?? (f.braking ? 0 : Math.min(1, Math.abs(speed) / 30));
    f.gear = gear;
    f.speed = speed;
    this.synth.send();
  }

  silence() {
    if (!this.id) return;
    this.id = '';
    this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
    this.synth.frame.rpm = 0;
    this.synth.send();
  }
  dispose() {
    this.synth.dispose();
    this.filter.disconnect();
    this.pan?.disconnect();
    this.gain.disconnect();
  }
}
