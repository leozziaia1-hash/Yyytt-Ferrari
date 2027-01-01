import type { BarcelonaRunoff } from '../circuits/barcelona/BarcelonaRunoff';

const unit = (value: number) => Math.min(1, Math.max(0, value));

// WheelContact.spin already includes partial tread contact and the direction
// of drive (including reverse). A stationary car can still throw stones.
export class GravelMix {
  blend = 0;
  churn = 0;
  stones = 0;
  rate = 1;
  cutoff = 0;
  pan = 0;

  read(surface: BarcelonaRunoff, speed: number) {
    const [fl, fr, rl, rr] = surface.wheels;
    const left = rl.gravel ? rl.spin : 0;
    const right = rr.gravel ? rr.spin : 0;
    const spin = (left + right) * 0.5;
    const roll = unit(speed / 5);
    const motion = spin + 0.28 * surface.gravel * roll;
    // Crossfade into the existing high-speed runoff bed as the car escapes.
    this.blend = unit((14 - speed) / 9);
    const strength = this.blend * Math.sqrt(unit(motion));
    const contact = rl.gravel + rr.gravel || 1;
    const depth = unit((rl.sink * rl.gravel + rr.sink * rr.gravel) / (0.13 * contact));
    const packed = (rl.compaction * rl.gravel + rr.compaction * rr.gravel) / contact;
    const balance = right - left + 0.14 * roll * (fr.gravel + rr.gravel - fl.gravel - rl.gravel);
    this.pan = (0.58 * balance) / Math.max(0.1, 2 * motion);
    this.churn = strength * (0.5 + 0.34 * depth);
    this.stones = strength * (0.41 + 0.47 * Math.max(left, right)) * (1 - 0.33 * packed);
    this.rate = 0.64 + 0.47 * Math.max(left, right) + 0.18 * roll - 0.14 * depth;
    this.cutoff = 1500 + 480 * spin - 870 * depth;
  }
}

function layer(output: AudioNode, buffer: AudioBuffer, type: BiquadFilterType, offset: number) {
  const ctx = output.context;
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  source.buffer = buffer;
  source.loop = true;
  filter.type = type;
  filter.frequency.value = 1200;
  filter.Q.value = 0;
  gain.gain.value = 0;
  source.connect(filter).connect(gain).connect(output);
  source.start(0, offset);
  return { source, filter, gain };
}

// Two independent bands of the same seamless recording. The stones keep
// bouncing for a fraction of a second after the tyres stop digging.
export class GravelAudio {
  private readonly pan: StereoPannerNode;
  private readonly tyre: ReturnType<typeof layer>;
  private readonly spray: ReturnType<typeof layer>;
  private active = false;

  constructor(output: AudioNode, buffer: AudioBuffer) {
    this.pan = output.context.createStereoPanner();
    this.pan.connect(output);
    // Different stones on each throttle burst without another decoded sample.
    const phase = output.context.currentTime % buffer.duration;
    this.tyre = layer(this.pan, buffer, 'lowpass', phase);
    this.spray = layer(this.pan, buffer, 'highpass', (phase + buffer.duration * 0.37) % buffer.duration);
  }

  update(m: GravelMix) {
    const t = this.pan.context.currentTime;
    this.active = true;
    this.pan.pan.setTargetAtTime(m.pan, t, 0.05);
    this.tyre.gain.gain.setTargetAtTime(m.churn, t, 0.03);
    this.tyre.filter.frequency.setTargetAtTime(m.cutoff, t, 0.06);
    this.tyre.source.playbackRate.setTargetAtTime(m.rate, t, 0.055);
    this.spray.gain.gain.setTargetAtTime(m.stones, t, 0.022);
    this.spray.source.playbackRate.setTargetAtTime(0.47 + 0.67 * m.rate, t, 0.04);
  }

  release() {
    if (!this.active) return;
    this.active = false;
    const t = this.pan.context.currentTime;
    this.tyre.gain.gain.setTargetAtTime(0, t, 0.034);
    this.spray.gain.gain.setTargetAtTime(0, t, 0.095);
    this.spray.source.playbackRate.setTargetAtTime(0.73, t, 0.08);
  }

  dispose() {
    for (const { source, filter, gain } of [this.tyre, this.spray]) {
      source.stop();
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    }
    this.pan.disconnect();
  }
}
