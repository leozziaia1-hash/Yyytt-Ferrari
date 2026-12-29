import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import { CollisionSubsystem } from './CollisionSubsystem';
import { FERRARI_ZONES, isZonePresent } from './CollisionMath';
import { computePitRepairEstimate } from '../damage/VehicleDamageMath';
import type { CarModel } from '../models/CarModel';
import type { ITrackWorld } from '../circuits/ICircuit';

test('Ferrari contact points match the wheelbase and span the full nose and tail', () => {
  assert.equal(FERRARI_ZONES.length, 14);
  const reach = FERRARI_ZONES.map((z) => z.localFwd + z.radius);
  const tail = FERRARI_ZONES.map((z) => z.localFwd - z.radius);
  assert.ok(Math.abs(Math.max(...reach) - 2.95) < 0.001);
  assert.ok(Math.abs(Math.min(...tail) + 2.47) < 0.02);
  for (const zone of FERRARI_ZONES.filter((z) => z.id.startsWith('WHEEL'))) {
    assert.equal(Math.abs(zone.localFwd), 1.8);
    assert.equal(Math.sign(zone.localRight), zone.id.endsWith('L') ? -1 : 1);
  }
});

test('light taps, endplate loss and main plane failure produce distinct repairs', () => {
  const car = new VehiclePhysics();
  car.applyZoneDamage('FW_L', 6);
  assert.equal(computePitRepairEstimate(car.damage).extraSeconds, 0);
  car.applyZoneDamage('FW_L', 20);
  assert.ok(car.damage.endplateLeftDetached);
  assert.ok(isZonePresent('FW_L', car.damage));
  assert.ok(computePitRepairEstimate(car.damage).hasFrontWingSwap);
  car.applyZoneDamage('FW_L', 65);
  assert.ok(!isZonePresent('FW_L', car.damage));
  assert.ok(isZonePresent('FW_R', car.damage));
  assert.ok(isZonePresent('WHEEL_FL', car.damage));
  car.repairFull();
  assert.ok(isZonePresent('FW_L', car.damage));
  assert.equal(computePitRepairEstimate(car.damage).extraSeconds, 0);
});

test('rear corner hits are independent and a hard hit also jams DRS', () => {
  for (const side of ['RW_L', 'RW_R'] as const) {
    const car = new VehiclePhysics();
    car.applyZoneDamage(side, 33);
    assert.equal(car.damage.rearWingLeftDetached, side === 'RW_L');
    assert.equal(car.damage.rearWingRightDetached, side === 'RW_R');
    assert.ok(!isZonePresent(side, car.damage));
    assert.ok(!car.damage.drsFlapBroken);
    assert.ok(computePitRepairEstimate(car.damage).hasRearWingRepair);
    car.repairFull();
    car.applyZoneDamage(side, 52);
    assert.ok(car.damage.drsFlapBroken);
  }
});

test('an actual glancing wall collision cannot catch a missing wing twice', () => {
  const collisions = new CollisionSubsystem();
  const car = new VehiclePhysics(0, 0, 0);
  const model = { ferrari: {} } as CarModel;
  const wall = { isWallSegment: true, p1: { x: -0.96, z: 3.19 }, p2: { x: -2, z: 3.19 } };
  collisions.buildObstacleSpatialGrid({ staticObstacles: [wall] } as unknown as ITrackWorld);
  const effects = new Proxy({}, { get: () => () => {} }) as never;
  function driveIntoWall() {
    car.position.x = car.position.z = car.yaw = 0;
    car.speed = 24;
    car.lateralSpeed = 0;
    collisions.checkStaticCollisions(1 / 120, car, effects, effects, () => {}, undefined, model);
  }
  driveIntoWall();
  assert.ok(car.damage.frontWingLeftDetached);
  assert.ok(!car.damage.frontWingRightDetached);
  assert.ok(car.speed < 24);
  driveIntoWall();
  assert.equal(car.speed, 24);
  assert.equal(car.position.z, 0);
});
