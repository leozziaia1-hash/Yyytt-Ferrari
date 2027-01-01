import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import { BarcelonaRunoff } from '../circuits/barcelona/BarcelonaRunoff';
import { sampleTrack } from '../circuits/barcelona/BarcelonaLayout';
import { GravelMix } from './GravelAudio';

test('a trapped car churns gravel at zero ground speed and falls silent with the wheels locked', () => {
  const p = sampleTrack(1110);
  const car = new VehiclePhysics(p.x + p.dz * 17, p.z - p.dx * 17, Math.atan2(p.dx, p.dz));
  car.runoff = new BarcelonaRunoff();
  car.gear = 1;
  const mix = new GravelMix();
  for (let i = 0; i < 240; i++) car.update(1 / 120, { throttle: 1, brake: 0, steering: 0, handbrake: false });
  assert.ok(Math.abs(car.speed) < 0.1);
  mix.read(car.runoff, Math.hypot(car.speed, car.lateralSpeed));
  assert.ok(mix.churn > 0.65 && mix.stones > 0.4);
  car.update(1 / 120, { throttle: 1, brake: 0, steering: 0, handbrake: true });
  mix.read(car.runoff, Math.hypot(car.speed, car.lateralSpeed));
  assert.equal(mix.churn + mix.stones, 0);
});

test('one driven tyre on gravel pans to its side, grass and stationary front contacts stay quiet', () => {
  const surface = new BarcelonaRunoff();
  const mix = new GravelMix();
  for (const index of [2, 3]) {
    surface.reset();
    surface.gravel = 0.25;
    surface.wheels[index].spin = surface.wheels[index].gravel = 1;
    mix.read(surface, 0);
    assert.ok(mix.churn > 0 && mix.stones > 0);
    assert.equal(Math.sign(mix.pan), index === 2 ? -1 : 1);
    surface.wheels[index].grass = 1;
    surface.wheels[index].gravel = 0;
    surface.wheels[0].gravel = 1;
    mix.read(surface, 0);
    assert.equal(mix.churn + mix.stones, 0);
  }
});

test('sink adds weight, packing softens spray, rising speed hands off to rolling audio', () => {
  const surface = new BarcelonaRunoff();
  const mix = new GravelMix();
  const rear = surface.wheels.slice(2);
  surface.gravel = 1;
  for (const w of rear) w.gravel = w.spin = 1;
  mix.read(surface, 0);
  const { churn, stones, rate, cutoff } = mix;
  for (const w of rear) {
    w.sink = 0.12;
    w.compaction = 0.9;
  }
  mix.read(surface, 0);
  assert.ok(mix.churn > churn && mix.stones < stones && mix.rate < rate && mix.cutoff < cutoff);
  mix.read(surface, 10);
  assert.ok(mix.blend > 0 && mix.blend < 1);
  mix.read(surface, 14);
  assert.equal(mix.churn + mix.stones, 0);
  surface.reset();
  mix.read(surface, 2);
  assert.equal(mix.churn + mix.stones, 0);
});
