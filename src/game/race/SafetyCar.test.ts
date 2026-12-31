import { VehiclePhysics } from '../physics/VehiclePhysics';
import { CareerRaceManager } from '../career/CareerRaceManager';
import { RaceOperations } from './RaceOperations';
import { wheelExchange } from '../pit/RivalService';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Group, Mesh, PlaneGeometry, Vector3, Scene, PerspectiveCamera } from 'three';
import { TrackPose, deltaS } from '../ai/Racecraft';
import { AICarController } from '../ai/AICarController';
import { getCircuit } from '../circuits/CircuitRegistry';
import { RACE_TEAMS } from '../career/CareerTypes';
import { SafetyCar } from './SafetyCar';
import { TimingTrace } from './RaceControl';
import { RaceLoopManager } from './RaceLoopManager';
import { anchorShadow } from '../models/ContactShadow';
import { BarcelonaRunoff } from '../circuits/barcelona/BarcelonaRunoff';
import { sampleTrack, projectTrack } from '../circuits/barcelona/BarcelonaLayout';
import type { ITrackWorld } from '../circuits/ICircuit';
import type { ParticleSystem } from '../particles/ParticleSystem';

const square = getCircuit('square_apex'),
  dt = 1 / 120;
const far = new Vector3(-500, 0, -500);
function rival(circuit = square) {
  const ai = new AICarController(RACE_TEAMS[1], 'hard', 'medium', 9, {
    group: new Group(),
    setTireCompoundVisuals() {},
    repairWingVisuals() {},
    setDRS() {},
    update() {},
    dispose() {},
  });
  ai.setCircuit(circuit);
  ai.setGridPosition(2);
  ai.physics.rollingRadius = 0.357;
  ai.hasReactedToLights = true;
  return ai;
}
function drive(a: AICarController) {
  a.update(dt, far, 0, [a], null as unknown as ParticleSystem, true, false);
}

for (const circuit of [square, getCircuit('barcelona_catalunya')]) {
  test(circuit.id + ' clears debris once, paces the field and releases it after a full lap', () => {
    const sc = new SafetyCar(),
      pose = new TrackPose(),
      car = rival(circuit);
    const removed: number[] = [];
    const phases = new Set<string>();
    sc.observe(1, 99, false, 0, -130);
    sc.step(dt, circuit, pose, 0, 0, true, [car]);
    assert.ok(!sc.active);
    sc.observe(1, 69, false, 0, -130);
    sc.report(2, -131);
    let minimum = Infinity;
    for (let i = 0; i < 120 * 195; i++) {
      const fault = sc.step(dt, circuit, pose, 0, 0, true, [car], (x) => removed.push(x));
      assert.equal(fault, undefined);
      phases.add(sc.phase);
      if (!sc.active) break;
      assert.ok(Number.isFinite(car.neutralLimit));
      drive(car);
      const gap = deltaS(sc.s, car.distanceAlongTrack, circuit.totalLength);
      if (!sc.leaving) minimum = Math.min(minimum, gap);
    }
    assert.deepEqual([...phases], ['deploy', 'train', 'in', 'green']);
    assert.deepEqual(removed, [0]);
    assert.ok(sc.travel >= circuit.totalLength && sc.travel < circuit.totalLength + 15);
    assert.ok(minimum > 5 && minimum < 25, 'distance to leader ' + minimum);
    assert.equal(car.neutralLimit, Infinity);
    assert.ok(car.speedMs > 10);
    sc.step(3.1, circuit, pose, 0, 0, true, [car]);
    assert.equal(sc.snapshot(), undefined);
  });
  test(circuit.id + ' a wreck is cleared, repaired and exits the pits without a free lap', () => {
    const car = rival(circuit);
    car.currentSector = circuit === square ? 4 : 3;
    car.damage.isTotaled = true;
    car.damage.engineHealth = 0;
    car.physics.speed = 53;
    let arrived = 0;
    for (let i = 0; i < 120 * 100; i++) {
      drive(car);
      if (car.isStationaryInBox && !arrived) arrived = i * dt;
      if (car.pitStopsCount && !car.isInPitLane) break;
    }
    assert.ok(arrived >= 11.99 && arrived <= 18.1, 'tow at ' + arrived);
    assert.ok(!car.retired && !car.damage.isTotaled && !car.isInPitLane);
    assert.equal(car.currentLap, 1);
    assert.equal(car.pitStopsCount, 1);
    assert.ok(car.speedMs > 5);
    assert.ok(car.currentLapTime > 39);
  });
  test(circuit.id + ' the lap clock retains the sub-step after crossing the line', () => {
    const clock = new RaceLoopManager(circuit),
      line = circuit === square ? -10 : 0;
    clock.currentSector = circuit === square ? 4 : 3;
    clock.currentLapTime = 50;
    clock.updateLapProgress(line + 0.3, -130, {} as ITrackWorld, 0.01, line - 0.2);
    assert.equal(clock.lapCount, 2);
    assert.ok(Math.abs(clock.lastLapTime! - 50.004) < 1e-6);
    assert.ok(Math.abs(clock.currentLapTime - 0.006) < 1e-6);
  });
}
test('speeding has a reaction window, one penalty per offence and a pit exemption', () => {
  const sc = new SafetyCar(),
    pose = new TrackPose();
  sc.report(6, -128);
  const tick = (speed: number, pit = false) => sc.step(0.1, square, pose, 0, speed, pit, []);
  for (let i = 0; i < 48; i++) assert.equal(tick(200), undefined);
  const faults = Array.from({ length: 35 }, () => tick(180)).filter(Boolean);
  assert.deepEqual(faults, ['Exceso de velocidad bajo SC']);
  tick(85);
  for (let i = 0; i < 90; i++) assert.equal(tick(200, true), undefined);
});
test('a driver can give a place back but keeping it under yellow is penalised', () => {
  const sc = new SafetyCar(),
    pose = new TrackPose(),
    a = rival();
  sc.report(0, -130);
  a.physics.speed = 19;
  const tick = (s: number) => {
    a.distanceAlongTrack = s;
    return sc.step(0.1, square, pose, 0, 70, false, [a]);
  };
  tick(8);
  for (let i = 0; i < 16; i++) assert.equal(tick(square.totalLength - 5), undefined);
  tick(6);
  const faults = Array.from({ length: 35 }, () => tick(square.totalLength - 6)).filter(Boolean);
  assert.deepEqual(faults, ['Adelantamiento bajo SC']);
});
test('live gaps interpolate measured times, wrap safely and discard the abandoned lap after a tow', () => {
  const tr = new TimingTrace();
  for (let i = 0; i < 2300; i++) tr.sample(i * 5, i * 0.1);
  assert.equal(tr.gap(5, 240), null);
  assert.ok(Math.abs(tr.gap(11492.5, 240)! - 10.15) < 1e-6);
  tr.sample(20, 241);
  assert.equal(tr.gap(11492, 242), null);
  tr.sample(25, 243);
  assert.equal(tr.gap(22.5, 244), 2);
});
test('the contact patch stays on terrain across heave, pitch, roll, runoff and circuit change', () => {
  const car = new Group(),
    shadow = new Mesh(new PlaneGeometry(2.8, 6.4, 5, 12).rotateX(-Math.PI / 2));
  car.add(shadow);
  const runoff = new BarcelonaRunoff(),
    v = new Vector3();
  for (const s of [160, 902, 1720, 2760, 4100]) {
    const p = sampleTrack(s);
    car.position.set(p.x - p.dz * 13, p.y + 0.91, p.z + p.dx * 13);
    const yaw = Math.atan2(p.dx, p.dz) + 0.34;
    car.rotation.set(0.21, yaw, 0.26, 'YXZ');
    anchorShadow(car, shadow, yaw, runoff);
    car.updateMatrixWorld(true);
    const attr = shadow.geometry.attributes.position;
    for (let i = 0; i < attr.count; i++) {
      v.fromBufferAttribute(attr, i).applyMatrix4(shadow.matrixWorld);
      const ground = projectTrack(v.x, v.z).y;
      assert.ok(Math.abs(ground - v.y) < 0.13);
    }
  }
  anchorShadow(car, shadow, 0.2);
  car.updateMatrixWorld(true);
  assert.ok(Math.abs(shadow.getWorldPosition(v).y - 0.015) < 1e-6);
  assert.ok(Math.abs(shadow.geometry.attributes.position.getY(0)) < 1e-6);
});

test('director shows a moving course car, hands back the camera and clears the crew on reset', () => {
  const scene = new Scene(),
    cam = new PerspectiveCamera(),
    pose = new TrackPose();
  const ops = new RaceOperations(scene, 1);
  const race = new CareerRaceManager(scene, { gridSize: 2, totalLaps: 9 });
  race.setCircuit(square);
  const ai = rival();
  race.aiCars = [ai];
  const sc = race.safety;
  sc.report(0, -130);
  sc.step(dt, square, pose, 0, 50, false, [ai]);
  assert.notEqual(ops.update(race, 0.02, cam, far, false), cam);
  const start = ops.vehicle.position.clone();
  assert.ok(ops.vehicle.visible);
  const remaining = ops.intro;
  ops.update(race, 0, cam, far, false);
  assert.equal(ops.intro, remaining);
  for (let i = 0; i < 99; i++) ops.update(race, 1 / 30, cam, far, false);
  assert.equal(ops.update(race, 0.02, cam, far, false), cam);
  assert.ok(ops.vehicle.position.distanceTo(start) > 40);
  ai.isInPitLane = ai.isStationaryInBox = true;
  ai.physics.position.x = ai.team.pitStallX;
  ai.physics.position.z = -110.5;
  ai.position.set(ai.team.pitStallX, 0.35, -110.5);
  for (let i = 0; i <= 30; i++) {
    ai.pitProgress = i / 30;
    race.totalRaceTime = i * 0.1;
    ops.service(race, 0.1, ai.position);
    scene.updateMatrixWorld(true);
    for (let k = 0; k < 4; k++) {
      const a = wheelExchange(ai.pitProgress, k, true),
        b = wheelExchange(ai.pitProgress, k, false);
      assert.ok(Math.hypot(a.out - b.out, a.along - b.along) > 0.72);
    }
  }
  let crew = 0;
  scene.traverseVisible((obj) => {
    if (obj.name === 'CrewSuit') crew++;
    assert.ok(obj.matrixWorld.elements.every(Number.isFinite), obj.name);
  });
  assert.ok(crew >= 17);
  race.safety = new SafetyCar();
  assert.equal(ops.update(race, 0.02, cam, far, false), cam);
  assert.ok(!ops.vehicle.visible);
  ops.dispose();
  assert.equal(scene.children.length, 0);
});

test('two lanes converge to a single queue without a pass under the safety car', () => {
  const sc = new SafetyCar(),
    pose = new TrackPose();
  const a = rival(),
    b = rival();
  a.pose.d = 2;
  b.pose.d = -2;
  a.physics.speed = b.physics.speed = 20;
  a.distanceAlongTrack = 90;
  b.distanceAlongTrack = 88;
  sc.report(0, -130);
  sc.step(dt, square, pose, 0, 0, true, [a, b]);
  assert.ok(b.neutralLimit < 18 && a.neutralLimit > 20);
});

test('a rival trapped in a gravel oscillation is recovered with its previous wear and damage', () => {
  const car = rival(getCircuit('barcelona_catalunya'));
  const p = sampleTrack(930);
  const x = p.x - p.dz * 12,
    z = p.z + p.dx * 12;
  car.physics.tireWear[0] = 23;
  car.damage.frontWingLeftDamage = 0.34;
  for (let i = 0; i < 120 * 12; i++) {
    car.physics.position.x = x + Math.sin(i * 0.05);
    car.physics.position.z = z;
    car.physics.speed = 0;
    drive(car);
    if (Math.hypot(car.physics.position.x - x, car.physics.position.z - z) > 4) break;
  }
  assert.ok(Math.abs(car.pose.d) < 5);
  assert.ok(car.physics.tireWear[0] >= 23 && car.damage.frontWingLeftDamage >= 0.34);
  assert.equal(car.currentLap, 1);
});

test('a stationary pit interval belongs to the stop and does not inflate the following split', () => {
  const trace = new TimingTrace();
  trace.sample(100, 10);
  trace.sample(100, 30);
  trace.sample(110, 31);
  assert.equal(trace.gap(100, 32), 22);
  assert.equal(trace.gap(105, 32), 1.5);
});

test('neutralisation disables DRS and records the penalty separately from lap time, then resets', () => {
  const race = new CareerRaceManager(new Scene(), { gridSize: 2, totalLaps: 9 });
  const player = new VehiclePhysics(-18, -128, Math.PI / 2);
  race.setCircuit(square);
  race.aiCars = [rival()];
  race.startRace(player);
  race.onLightsOut();
  race.safety.report(86, -130);
  let cost = 0;
  race.penalise = () => {
    cost += 5;
  };
  player.isDrsAvailable = player.isDrsOpen = true;
  player.speed = 49;
  for (let i = 0; i < 720; i++) {
    race.update(
      dt,
      player,
      1,
      0,
      (i + 1) * dt,
      null,
      false,
      null as unknown as ParticleSystem,
      undefined,
      false,
      cost
    );
    assert.ok(!player.isDrsOpen && !player.isDrsAvailable);
  }
  assert.equal(cost, 5);
  const row = race.leaderboard.find((c) => c.isPlayer)!;
  assert.equal(row.penaltySeconds, 5);
  assert.ok(row.currentLapTime <= 6);
  race.startRace(player);
  assert.equal(race.safety.snapshot(), undefined);
  assert.equal(race.aiCars[0].neutralLimit, Infinity);
});
