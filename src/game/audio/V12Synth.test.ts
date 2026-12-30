import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acousticRpm, createV12, type EngineFrame } from './V12Synth';

const frame: EngineFrame = {
  rpm: 12000,
  throttle: 1,
  speed: 57,
  gear: 3,
  braking: false,
  health: 1,
  bang: 0,
  mix: 31,
};

function rms(data: Float32Array) {
  return Math.sqrt(data.reduce((s, n) => s + n * n, 0) / data.length);
}
test('V12 firing frequency follows six evenly spaced ignitions per revolution', () => {
  assert.equal(acousticRpm(9500), 15500);
  assert.equal(acousticRpm(0), 0);
  const rate = 48000;
  const synth = createV12(rate);
  const a = new Float32Array(12000),
    b = a.slice();
  synth(a, b, { ...frame, mix: 2 });
  synth(a, b, { ...frame, mix: 2 });
  // The collector tone has natural cycle jitter. Measure a band, not one FFT bin.
  function power(hz: number) {
    let sum = 0;
    for (let offset = -12; offset <= 12; offset += 4) {
      let re = 0,
        im = 0;
      for (let j = 0; j < a.length; j++) {
        const phase = (2 * Math.PI * j * (hz + offset)) / rate;
        re += a[j] * Math.cos(phase);
        im += a[j] * Math.sin(phase);
      }
      sum += re * re + im * im;
    }
    return sum;
  }
  assert.ok(power(1200) > power(1000) * 5);
  assert.ok(power(600) > power(500) * 3);
});
test('Stereo V12 remains bounded through changes, damage, overrun and silence', () => {
  for (const rate of [44100, 48000, 96000]) {
    const synth = createV12(rate, 44);
    const a = new Float32Array(rate / 5),
      b = a.slice();
    for (const tweak of [
      { rpm: 1600 },
      { gear: 4 },
      { throttle: 0, braking: true },
      { gear: 2, health: 0.12, bang: 1 },
      { rpm: 15500 },
    ]) {
      synth(a, b, { ...frame, ...tweak });
      assert.ok(a.every((v) => Math.abs(v) < 1) && b.every((v) => Math.abs(v) < 1));
      assert.ok(rms(a) > 0.012 && rms(b) > 0.012);
      assert.ok(a.some((v, i) => Math.abs(v - b[i]) > 0.001));
    }
    synth(a, b, { ...frame, mix: 16 });
    assert.ok(rms(a.subarray(-512)) < 0.0001);
    synth(a, b, { ...frame, rpm: 0 });
    assert.ok(rms(b.subarray(-512)) < 0.0001);
  }
});
test('Sound is independent of audio buffer length', () => {
  const synth = createV12(48000),
    chunked = createV12(48000);
  const a = new Float32Array(8192),
    b = a.slice(),
    c = a.slice(),
    d = b.slice();
  synth(a, b, frame);
  for (let i = 0; i < c.length; i += 128) chunked(c.subarray(i, i + 128), d.subarray(i, i + 128), frame);
  assert.deepEqual(c, a);
  assert.deepEqual(d, b);
});
