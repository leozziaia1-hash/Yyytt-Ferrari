/** Four-stroke engine inputs. The car's transmission uses a 1,000–9,500 rpm
 * scale. Map that range to a period V12 without changing wheel torque. */
export interface EngineFrame {
  rpm: number;
  throttle: number;
  gear: number;
  health: number;
  braking: boolean;
  speed: number;
  mix: number;
  bang: number;
}
export function acousticRpm(rpm: number) {
  return Math.max(0, Math.min(15500, rpm * (15500 / 9500)));
}

// This factory is also installed on the audio thread. Keep it self-contained,
// with persistent DSP state, no allocations inside the sample loop and no DOM.
export function createV12(rate: number, seed = 42012) {
  const dt = 1 / rate,
    pi = Math.PI,
    turn = pi * 2;
  let rng = seed;
  function noise() {
    rng = (Math.imul(rng, 1664525) + 1013904223) | 0;
    return rng / 2147483648;
  }
  const poles = (hz: number) => 1 - Math.exp(-turn * hz * dt);
  function resonator(hz: number, q: number) {
    const w = turn * hz * dt,
      alpha = Math.sin(w) / (2 * q),
      b = alpha / (1 + alpha),
      a1 = (2 * Math.cos(w)) / (1 + alpha),
      a2 = (1 - alpha) / (1 + alpha);
    let y1 = 0,
      y2 = 0,
      x1 = 0,
      x2 = 0;
    return (x: number) => {
      const y = b * (x - x2) + a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      return y;
    };
  }
  // Pressure waves travel down unequal headers and return from the collectors.
  // Each bank has an independent damped delay and open-end inversion.
  function collector(metres: number) {
    const tube = new Float32Array(Math.max(4, Math.round((2 * metres * rate) / 565)));
    let at = 0,
      returning = 0,
      edge = 0;
    const loss = poles(4850),
      rise = poles(7300);
    return (pulse: number) => {
      returning += (tube[at] - returning) * loss;
      edge += (pulse - edge) * rise;
      tube[at] = edge - 0.42 * returning;
      if (++at === tube.length) at = 0;
      return edge - 0.65 * returning;
    };
  }
  const left = collector(0.755),
    right = collector(0.812);
  const shell = resonator(248, 1.3),
    block = resonator(475, 1.83),
    trumpets = resonator(822, 1.68);
  const air = resonator(1820, 1.52),
    collectorFormant = resonator(2870, 1.43),
    rattle = resonator(4530, 1.1);
  const amplitudes = [1, 0.94, 0.98, 0.9, 1.05, 0.96, 1.01, 0.89, 0.97, 1.02, 0.92, 0.98];
  const offsets = [0.0, 0.008, -0.013, 0.018, -0.003, 0.009, -0.016, -0.007, 0.014, 0.006, -0.012, 0.013];
  const close = poles(65),
    tail = poles(154),
    puff = poles(1070),
    hiss = poles(2050),
    low = poles(24);
  const response = poles(7.6),
    loadResponse = poles(6.7),
    gate = poles(51),
    mixRate = poles(28);
  const pulseDecay = Math.exp(-dt / 0.000098);
  const limiterRelease = Math.exp(-dt / 0.043),
    burstDecay = Math.exp(-dt / 0.029);
  let rotation = 0,
    cycle = 0,
    event = 0,
    rpm = 0,
    load = 0,
    prevGear = 0;
  let previousThrottle = 0,
    cut = 0,
    blip = 0,
    thump = 0,
    afterfire = 0,
    overrun = 0;
  let first = 0,
    second = 0,
    oneNext = 0,
    twoNext = 0,
    interval = 1;
  let flutter = 0,
    airNoise = 0,
    deep = 0,
    body = 0,
    dc = 0,
    transmission = 0;
  let transPhase = 0,
    wet = 0,
    level = 0,
    cutLevel = 1,
    burstId = 0;
  let base = 0,
    exhaust = 0,
    intake = 0,
    gearbox = 0,
    filter = 0;
  const space = new Float32Array(Math.round(rate * 0.0147));
  let delayIndex = 0;
  // Nine phase-aligned PCM16 loops extracted from the approved seven-speed
  // cockpit take. Each spans a whole number of exhaust bank cycles, so the
  // same crank angle can read adjacent layers without beating or phase resets.
  const cycles = [32, 64, 64, 64, 128, 128, 256, 256, 512];
  let bankPhase = 0,
    bankGain = 0,
    tallGear = 0;
  function sample(data: Int16Array, band: number) {
    const position = bankPhase * (16384 / cycles[band]);
    const index = Math.floor(position);
    const start = band * 16384;
    const a = data[start + (index & 16383)];
    const b = data[start + ((index + 1) & 16383)];
    return (a + (b - a) * (position - index)) / 32768;
  }
  function render(l: Float32Array, r: Float32Array, frame: EngineFrame, bank?: Int16Array) {
    const throttle = Math.max(0, Math.min(1, frame.throttle)),
      mix = frame.mix;
    const health = Math.max(0, Math.min(1, frame.health));
    const target = Math.min(17000, Math.max(0, frame.rpm));
    if (!target && level < 0.00001) {
      l.fill(0);
      r.fill(0);
      prevGear = 0;
      rpm = 0;
      return;
    }
    const gear = frame.gear;
    if (prevGear > 0 && gear > 0 && gear !== prevGear) {
      if (gear > prevGear) {
        cut = 0.043;
        afterfire = 0.46;
      } else {
        blip = 0.112;
        afterfire = 0.28;
      }
      thump = 1;
    }
    if (previousThrottle - throttle > 0.33 && rpm > 6100) overrun = 0.215;
    if (frame.bang !== burstId) {
      afterfire = 0.75;
      burstId = frame.bang;
    }
    previousThrottle = throttle;
    prevGear = gear;
    const transHz = Math.min(4480, Math.abs(frame.speed) * 36 + 86);
    const idle = target > 0 ? 1 : 0;
    for (let i = 0; i < l.length; i++) {
      const n = noise();
      const blipping = blip > 0 ? Math.sin((blip * pi) / 0.112) : 0;
      rpm += (target + blipping * 920 - rpm) * response;
      const power = Math.min(1, rpm / 15500);
      load += (Math.max(throttle, blipping * 0.68) - load) * loadResponse;
      cutLevel += ((cut > 0 ? 0.06 : 1) - cutLevel) * gate;
      level += (idle - level) * mixRate;
      cut -= dt;
      blip -= dt;
      overrun -= dt;
      base += ((mix & 1 ? 1 : 0) - base) * mixRate;
      exhaust += ((mix & 2 ? 1 : 0) - exhaust) * mixRate;
      intake += ((mix & 4 ? 1 : 0) - intake) * mixRate;
      gearbox += ((mix & 8 ? 1 : 0) - gearbox) * mixRate;
      filter += ((mix & 16 ? 1 : 0) - filter) * mixRate;

      flutter += (n - flutter) * close;
      // Six firings per revolution, alternating exhaust banks. Split each impulse
      // between adjacent samples to avoid zipper noise during rapid acceleration.
      const delta = rpm * dt * 0.1 * (1 + flutter * (0.115 - 0.092 * power));
      rotation += delta;
      cycle += delta;
      if (cycle >= 12) cycle -= 12;
      first = first * pulseDecay + oneNext;
      second = second * pulseDecay + twoNext;
      oneNext = 0;
      twoNext = 0;
      if (rotation >= interval) {
        rotation -= interval;
        const f = rotation / Math.max(0.00001, delta);
        const jitter = noise();
        const miss = (health < 0.65 && noise() > 0.64 + health * 0.55) || (rpm > 15350 && event % 4 === 0);
        const energy = miss
          ? 0
          : (0.69 + load * 0.34) *
            cutLevel *
            amplitudes[event] *
            (1 + jitter * (0.14 - 0.09 * power)) *
            Math.sqrt(48000 / rate);
        if (event % 2 === 0) {
          first += energy * f;
          oneNext = energy * (1 - f);
        } else {
          second += energy * f;
          twoNext = energy * (1 - f);
        }
        const next = (event + 1) % 12;
        interval = 1 + offsets[next] - offsets[event] + jitter * (0.032 - 0.024 * power);
        event = next;
        if (overrun > 0 && noise() > 0.987) afterfire = 0.18 + Math.abs(jitter) * 0.48;
      }
      const a = left(first),
        b = right(second),
        sum = a + b,
        diff = a - b;
      const crank = (cycle * turn) / 12;
      // The intake and casing radiate lower crank orders than the headers.
      const mechanical =
        Math.sin(crank * 2) * 0.059 + Math.sin(crank * 4 + 0.52) * 0.047 + Math.sin(crank * 6 + 1.9) * 0.081;
      deep += (sum - deep) * tail;
      body += (n - body) * puff;
      airNoise += (n - airNoise) * hiss;
      const growl = block(diff * 1.6 + sum * 0.5 + body * 0.28) + shell(sum - deep + body * 0.36);
      const induction = trumpets(diff + 0.6 * sum + body * 0.71) + air(0.52 * airNoise + 0.25 * sum);
      const zip = collectorFormant(sum);
      const snap = rattle(n * (afterfire * 0.97 + thump * 0.29) + sum * 0.36);
      const blast = afterfire * (body * 1.45 + n * 0.22) + thump * body;
      const emissions = (sum - deep) * 0.39 + diff * 0.21 + zip * 0.28 + snap * 0.26;
      const engine =
        base * (0.78 * growl + mechanical * cutLevel + 0.46 * blast) +
        exhaust * (emissions + 0.5 * blast + afterfire * 0.58 * snap) +
        intake * induction * (0.15 + 0.87 * load);
      transPhase += turn * transHz * dt;
      if (transPhase >= turn) transPhase -= turn;
      transmission += (Math.min(1, Math.abs(frame.speed) / 39) - transmission) * response;
      const whine =
        gearbox *
        transmission *
        (0.012 + 0.023 * load) *
        (Math.sin(transPhase + flutter * 0.4) + 0.24 * Math.sin(2 * transPhase));
      const loudness = (0.47 + 0.28 * load + 0.15 * power) * (frame.braking ? 0.83 : 1);
      let combustion = engine;
      if (bank) {
        bankPhase += delta * 0.5;
        if (bankPhase >= 512) bankPhase -= 512;
        const band = Math.max(0, Math.min(7, rpm / 2000 - 1));
        const lower = Math.min(6, Math.floor(band));
        const a = sample(bank, lower);
        let tone = a + (sample(bank, lower + 1) - a) * (band - lower);
        // The long pull in seventh has a stronger upper exhaust harmonic.
        const resonance = gear >= 7 ? 0.76 : gear === 6 ? 0.32 : 0;
        tallGear += (resonance * power * load - tallGear) * loadResponse;
        if (tallGear > 0.001) tone += (sample(bank, 8) - tone) * tallGear;
        // Keep the live misfires, induction and gearbox. The V12 layer
        // follows the ignition cut, throttle blip and exhaust solo switch.
        bankGain += (exhaust * (0.46 + 0.54 * health) - bankGain) * response;
        const pressure = (0.59 + 0.73 * load) * cutLevel;
        combustion += bankGain * (tone * pressure - engine * (0.53 + 0.27 * load) * cutLevel);
      }
      combustion *= loudness;
      // Throttle-dependent high-frequency loss and an early cabin reflection.
      wet += (combustion - wet) * (0.29 + 0.3 * load + 0.16 * power);
      let v = (1 - filter) * combustion + filter * wet + whine;
      dc += (v - dc) * low;
      v = (v - dc) * level;
      const x = 1.96 * v;
      const main = x / (1 + Math.abs(x));
      const echo = space[delayIndex];
      const early = space[(delayIndex + Math.floor(space.length * 0.52)) % space.length];
      space[delayIndex] = main + echo * 0.18;
      delayIndex = (delayIndex + 1) % space.length;
      const side = diff * exhaust * level * loudness * 0.068;
      l[i] = main * 0.84 + echo * 0.116 + early * 0.06 + side;
      r[i] = main * 0.84 + early * 0.113 + echo * 0.056 - side;
      thump *= limiterRelease;
      afterfire *= burstDecay;
    }
  }
  return render;
}
