import test from 'node:test';
import assert from 'node:assert/strict';
import { VehiclePhysics } from './VehiclePhysics';

const dt = 1 / 120;
const pedals = { throttle: 1, brake: 0, steering: 0, handbrake: false };

test('all seven gears engage in order up and down, including hard mode without DRS', () => {
  const hard = { driveScale: 0.88, topSpeedReductionKmh: 12 };
  for (const { tuning, drs, top } of [
    { tuning: hard, drs: false, top: 310 },
    { tuning: undefined, drs: false, top: 322 },
    { tuning: undefined, drs: true, top: 373 },
  ]) {
    const car = new VehiclePhysics(0, 0, 0);
    const gears = [1];
    let shifts = 0;
    car.onBackfire = () => shifts++;
    for (let i = 0; i < 1200; i++) {
      car.isDrsAvailable = drs;
      car.update(dt, { ...pedals, drs }, tuning);
      assert.ok(car.rpm >= 1000 && car.rpm <= 9500);
      if (car.gear !== gears.at(-1)) gears.push(car.gear);
    }
    assert.equal(shifts, 6);
    assert.ok(Math.abs(car.speed * 3.6 - top) < 1);
    for (let i = 0; i < 600 && car.speed > 0.1; i++) {
      car.update(dt, { ...pedals, throttle: 0, brake: 1 }, tuning);
      if (car.gear !== gears.at(-1)) gears.push(car.gear);
    }
    assert.deepEqual(gears, [1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1]);
  }
});

test('scripted handover matches road speed, standing revs stay in first and reverse remains available', () => {
  const car = new VehiclePhysics(0, 0, 0);
  car.speed = 85;
  car.matchGearToSpeed();
  assert.equal(car.gear, 7);
  car.speed = 16.67;
  car.matchGearToSpeed();
  assert.equal(car.gear, 1);
  assert.ok(car.rpm > 4000 && car.rpm < 5100);
  car.speed = 0;
  for (let i = 0; i < 120; i++) car.update(dt, { ...pedals, handbrake: true });
  assert.equal(car.gear, 1);
  for (let i = 0; i < 100; i++) car.update(dt, { ...pedals, throttle: 0, brake: 1 });
  assert.equal(car.gear, -1);
  assert.ok(car.speed < 0);
});
