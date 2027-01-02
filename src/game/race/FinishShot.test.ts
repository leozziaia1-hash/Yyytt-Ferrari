import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import * as T from 'three';
import type { CarModel } from '../models/CarModel';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import type { AICarController } from '../ai/AICarController';
import { FinishShot, FINISH_SECONDS } from './FinishShot';

test('finish plays a continuous, synchronized crossing without rewriting physics or classification', () => {
  const player = new VehiclePhysics(0, -130, Math.PI / 2);
  const rival = new VehiclePhysics(0, -132, Math.PI / 2);
  player.speed = rival.speed = 60;
  let spin = 0;
  const model = {
    group: new T.Group(),
    update(_steer: number, wheels: number[]) {
      spin = wheels[0];
    },
  } as unknown as CarModel;
  const cars = [{ physics: rival, carModel: { group: new T.Group() } } as AICarController];
  const shot = new FinishShot(1);
  for (let i = -240; i <= 0; i++) {
    player.position.x = i * 0.5;
    rival.position.x = player.position.x - 2;
    player.wheelRotations.fill((i * 0.5) / player.rollingRadius);
    shot.record(player, cars);
  }
  shot.begin(player, cars, false);
  assert.equal(shot.sampleTime(0), -0.9);
  rival.position.x = 750;
  rival.speed = 0;
  let last = -55,
    prevSpin = -Infinity;
  for (let i = 0; i < FINISH_SECONDS * 120; i++) {
    shot.update(i / 120, 1 / 120, i % 2 ? 2 : 0.49, model, player, cars, 'square_apex');
    const x = model.group.position.x;
    assert.ok(x > last && x - last < 1.01);
    assert.ok(spin > prevSpin);
    assert.ok(Math.abs(spin * player.rollingRadius - x) < 1e-5);
    assert.ok(Math.abs(cars[0].carModel.group.position.x - x + 2) < 1e-5);
    assert.ok(shot.camera.position.toArray().every(Number.isFinite));
    last = x;
    prevSpin = spin;
  }
  assert.equal(rival.position.x, 750);
  assert.equal(player.position.x, 0);
  assert.equal(player.wheelRotations[0], 0);
  assert.ok(last > 10);
  const h = 0.0001;
  assert.ok(Math.abs(shot.sampleTime(2.92 + h) + shot.sampleTime(2.92 - h)) < 1e-7);
});

test('a tow resets the history and a retirement never stages a fictitious finish', () => {
  const player = new VehiclePhysics(0, -130, Math.PI / 2);
  const shot = new FinishShot(0);
  shot.record(player, []);
  player.position.x = 1400;
  shot.record(player, []);
  assert.equal(Math.abs(shot.sampleTime(0)), 0);
  const model = { group: new T.Group() } as CarModel;
  model.group.position.set(1, 2, 3);
  shot.begin(player, [], true);
  shot.update(3, 0.016, 2, model, player, [], 'square_apex');
  assert.deepEqual(model.group.position.toArray(), [1, 2, 3]);
});
