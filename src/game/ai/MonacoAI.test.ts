import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { getCircuit } from '../circuits/CircuitRegistry';
import { RACE_TEAMS, type RaceDifficulty } from '../career/CareerTypes';
import { monacoWalls } from '../circuits/monaco/MonacoTrackBuilder';
import { sampleTrack } from '../circuits/monaco/MonacoLayout';
import type { ITrackWorld } from '../circuits/ICircuit';
import { CollisionSubsystem } from '../collisions/CollisionSubsystem';
import type { CarModel } from '../models/CarModel';
import type { ParticleSystem } from '../particles/ParticleSystem';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import { AICarController } from './AICarController';

const dt = 1 / 120;
const far = new Vector3(-600, 0, 0);
const hidden = null as unknown as ParticleSystem;

function driver(slot: number, difficulty: RaceDifficulty) {
  const car = new AICarController(RACE_TEAMS[slot - 1], difficulty, 'medium', 9, {
    group: new Group(),
    setTireCompoundVisuals() {},
    repairWingVisuals() {},
    setDRS() {},
    update() {},
    dispose() {},
  });
  car.setCircuit(getCircuit('monaco'));
  car.setGridPosition(slot);
  car.physics.rollingRadius = 0.357;
  car.hasReactedToLights = true;
  return car;
}

test('Monaco rack extends low-speed steering only and resets when changing circuit', () => {
  const ai = driver(2, 'hard'),
    standard = new VehiclePhysics();
  assert.ok(ai.physics.steeringLock(45) > standard.steeringLock(45));
  assert.equal(ai.physics.steeringLock(150), standard.steeringLock(150));
  ai.setCircuit(getCircuit('square_apex'));
  assert.equal(ai.physics.steeringLock(45), standard.steeringLock(45));
});

test('both extremes of difficulty negotiate all Monaco sectors without touching the actual walls', () => {
  const collisions = new CollisionSubsystem();
  collisions.buildObstacleSpatialGrid({ staticObstacles: monacoWalls() } as ITrackWorld);
  const times = [];
  for (const level of ['easy', 'hard'] as const) {
    const car = driver(2, level);
    const field = [car];
    let height = 0,
      apexSpeed = Infinity;
    collisions.onRaceIncident = () => assert.fail('Wall strike at ' + car.distanceAlongTrack);
    for (let i = 0; i < 120 * 110 && car.currentLap === 1; i++) {
      car.update(dt, far, 0, field, hidden, true);
      collisions.checkAiStaticCollisions(field);
      height = Math.max(height, car.physics.position.y);
      if (car.pose.s > 1365 && car.pose.s < 1385) apexSpeed = Math.min(apexSpeed, car.speedKmh);
    }
    assert.equal(car.currentLap, 2);
    assert.ok(height > 39);
    assert.ok(apexSpeed > 25 && apexSpeed < 60);
    assert.ok(car.lastLapTime);
    times.push(car.lastLapTime);
  }
  assert.ok(times[0] - times[1] > 5);
});

test('a stalled car on pole leaves two safe paths for the grid on the curved boulevard', () => {
  const grid = getCircuit('monaco').gridSlots.player;
  const player = new VehiclePhysics(grid.x, grid.z, grid.yaw);
  const position = new Vector3(grid.x, 0.35, grid.z);
  const model = { ferrari: true } as unknown as CarModel;
  const field = Array.from({ length: 8 }, (_, i) => driver(i + 2, 'hard'));
  const collisions = new CollisionSubsystem();
  collisions.buildObstacleSpatialGrid({ staticObstacles: monacoWalls() } as ITrackWorld);
  collisions.onRaceIncident = () => assert.fail('Contact while avoiding the stationary car');
  for (let i = 0; i < 120 * 10; i++) {
    for (const car of field) car.update(dt, position, 0, field, hidden, true, false, grid.yaw);
    collisions.checkCarToCarCollisions(dt, player, model, field);
    collisions.checkAiStaticCollisions(field);
    if (field.every((car) => car.pose.s > 125)) return;
  }
  assert.fail('The grid did not clear the stationary car');
});

for (let first = 3; first < 20; first += 2) {
  test(
    'Monaco teammates in slots ' +
      first +
      ' and ' +
      (first + 1) +
      ' queue at their stall and rejoin with one lap each',
    () => {
      const cars = [driver(first, 'medium'), driver(first + 1, 'medium')];
      assert.equal(cars[0].team.pitStallX, cars[1].team.pitStallX);
      for (const [i, car] of cars.entries()) {
        const p = sampleTrack(3061 - i * 13);
        car.physics.reset(p.x, p.z, Math.atan2(p.dx, p.dz));
        car.physics.speed = 15;
        car.currentSector = 3;
        car.currentLap = 4;
        car.plannedPitLaps = [4];
        car.totalRaceTime = 200;
        car.distanceAlongTrack = p.s;
        car.lateralOffset = car.targetLateralOffset = 0;
        car.pose.locate(car.waypoints, p.x, p.z, car.yaw, car.speedMs);
      }
      const entries = new Set<AICarController>();
      for (let i = 0; i < 120 * 55; i++) {
        for (const car of cars) {
          car.update(dt, far, 0, cars, hidden, true);
          if (car.isEnteringPitTransition) entries.add(car);
          if (car.pitStopsCount && !car.isInPitLane && car.pose.s < 165) {
            assert.ok(Math.abs(car.pose.d) < 1.5, 'Pit release must not swing across the boulevard');
          }
          if (car.isStationaryInBox) {
            assert.ok(Math.abs(car.position.x - car.team.pitStallX) < 0.01);
            assert.ok(Math.abs(car.position.z + 110.5) < 0.01);
          }
        }
        assert.ok(cars[0].position.distanceTo(cars[1].position) > 5.5);
        if (cars.every((c) => c.pitStopsCount === 1 && !c.isInPitLane)) break;
      }
      assert.equal(entries.size, 2);
      for (const car of cars) {
        assert.equal(car.pitStopsCount, 1);
        assert.equal(car.currentLap, 5);
        assert.ok(!car.isInPitLane && !car.isEnteringPitTransition);
        assert.ok(car.pose.s > 116 && car.pose.s < 700);
      }
    }
  );
}
