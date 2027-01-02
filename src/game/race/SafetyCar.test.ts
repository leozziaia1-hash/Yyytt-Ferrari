import { CollisionSubsystem } from '../collisions/CollisionSubsystem';
import type { CarModel } from '../models/CarModel';
import { DebrisRigidBodySystem } from '../damage/DebrisRigidBodySystem';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import { CareerRaceManager } from '../career/CareerRaceManager';
import { RaceOperations } from './RaceOperations';
import { wheelExchange } from '../pit/RivalService';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Group, Mesh, PlaneGeometry, Quaternion, Vector3, Scene, PerspectiveCamera } from 'three';
import { TrackPose, deltaS } from '../ai/Racecraft';
import { AICarController } from '../ai/AICarController';
import { getCircuit } from '../circuits/CircuitRegistry';
import { RACE_TEAMS } from '../career/CareerTypes';
import { road } from './Formation';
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

function rival(circuit = square, index = 1) {
  const ai = new AICarController(RACE_TEAMS[index], 'hard', 'medium', 9, {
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
const far = new Vector3(-500, 0, -500);
function drive(a: AICarController) {
  a.update(dt, far, 0, [a], null as unknown as ParticleSystem, true, false);
}

for (const circuit of [square, getCircuit('barcelona_catalunya')]) {
  test(circuit.id + ' clears debris once, paces the field and releases it after exactly ten seconds', () => {
    const sc = new SafetyCar(),
      pose = new TrackPose(),
      car = rival(circuit);
    const removed: number[] = [];
    sc.debris = {
      manageIncident(site, expired) {
        if (expired) removed.push(site.x);
        return !expired;
      },
    };
    const phases = new Set<string>();
    sc.report(0, -130, 69);
    sc.step(dt, circuit, pose, 0, true, [car]);
    assert.ok(!sc.active);
    sc.report(0, -130, 70);
    sc.report(2, -131, 85);
    let minimum = Infinity;
    for (let i = 0; i < 120 * 195; i++) {
      const fault = sc.step(dt, circuit, pose, 0, true, [car]);
      assert.equal(fault, undefined);
      phases.add(sc.phase);
      if (!sc.active) break;
      assert.ok(Number.isFinite(car.neutralLimit));
      if (sc.formation.drive(circuit, car, car.physics, sc.elapsed, dt)) car.followEscort(dt);
      else drive(car);
      const gap = deltaS(sc.s, car.distanceAlongTrack, circuit.totalLength);
      if (!sc.leaving) minimum = Math.min(minimum, gap);
    }
    assert.deepEqual([...phases], ['deploy', 'train', 'in', 'green']);
    assert.deepEqual(removed, [0]);
    assert.equal(sc.elapsed, 10);
    assert.ok(sc.separated);
    assert.equal(sc.remaining, 0);
    assert.ok(minimum > 5 && minimum < 25, 'distance to leader ' + minimum);
    assert.equal(car.neutralLimit, Infinity);
    assert.ok(car.speedMs > 10);
    sc.step(3.1, circuit, pose, 0, true, [car]);
    assert.equal(sc.snapshot(), undefined);
  });
  test(circuit.id + ' a wreck is disqualified and never towed back into the race', () => {
    const car = rival(circuit);
    car.damage.isTotaled = true;
    car.damage.engineHealth = 0;
    car.physics.speed = 53;
    drive(car);
    assert.ok(car.retired && car.disqualified);
    for (let i = 0; i < 120 * 50; i++) drive(car);
    assert.equal(car.carModel.group.visible, false);
    assert.ok(car.damage.isTotaled && !car.isInPitLane);
    assert.equal(car.currentLap, 1);
    assert.equal(car.pitStopsCount, 0);
    assert.equal(car.speedMs, 0);
    car.setGridPosition(2);
    assert.ok(car.carModel.group.visible && !car.retired && !car.disqualified);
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
test('catching the train above 120 km/h is legal, overtaking the escort is not', () => {
  const sc = new SafetyCar(),
    pose = new TrackPose();
  sc.report(6, -128, 87);
  sc.step(8, square, pose, 0, false, []);
  pose.s = sc.s - 17;
  pose.speed = 55;
  pose.d = 3;
  for (let i = 0; i < 1200; i++) {
    pose.s += pose.speed * dt;
    const fault = sc.step(dt, square, pose, 0, false, []);
    if (sc.gap >= -3) assert.equal(fault, undefined);
    else {
      assert.equal(fault, 'Adelantar al coche de seguridad');
      return;
    }
  }
  assert.fail('driver never reached the safety car');
});
test('a driver can give a place back but keeping it under yellow is penalised', () => {
  const sc = new SafetyCar(),
    pose = new TrackPose(),
    a = rival();
  sc.report(0, -130, 85);
  a.physics.speed = 19;
  const tick = (s: number) => {
    a.distanceAlongTrack = s;
    return sc.step(0.1, square, pose, 0, false, [a]);
  };
  sc.step(8, square, pose, 0, false, [a]);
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

test('a rival crash leaves the driving camera in place and the pit crew still services cars', () => {
  const scene = new Scene(),
    cam = new PerspectiveCamera(),
    pose = new TrackPose();
  const ops = new RaceOperations(scene, 1);
  const race = new CareerRaceManager(scene, { gridSize: 2, totalLaps: 9 });
  race.setCircuit(square);
  const ai = rival();
  race.aiCars = [ai];
  const sc = race.safety;
  sc.report(0, -130, 85);
  sc.step(dt, square, pose, 0, false, [ai]);
  ops.update(race, 0.02);
  const start = ops.vehicle.position.clone();
  const uniforms: string[] = [];
  scene.traverseVisible((object) => {
    if (object.name === 'CrewSuit') uniforms.push(object.name);
  });
  assert.deepEqual(uniforms, []);
  assert.equal(ops.decisionCamera(sc.repairPending, cam), cam);
  assert.ok(ops.vehicle.visible);
  for (let i = 1; i <= 240; i++) {
    sc.step(1 / 30, square, pose, 0, false, [ai]);
    ops.update(race, 1 / 30);
    assert.equal(ops.decisionCamera(sc.repairPending, cam), cam);
    if (i === 210) assert.equal(sc.handover > 0, true);
  }
  assert.ok(Math.abs(sc.remaining - (2 - dt)) < 1e-8);
  ops.update(race, 0.02);
  assert.ok(ops.vehicle.visible);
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
  assert.ok(crew >= 14);
  race.safety = new SafetyCar();
  ops.update(race, 0.02);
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
  sc.report(0, -130, 85);
  sc.step(dt, square, pose, 0, true, [a, b]);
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

test('neutralisation disables DRS without speed penalties and resets', () => {
  const race = new CareerRaceManager(new Scene(), { gridSize: 2, totalLaps: 9 });
  const player = new VehiclePhysics(-18, -128, Math.PI / 2);
  race.setCircuit(square);
  race.aiCars = [rival()];
  race.startRace(player);
  race.onLightsOut();
  race.safety.report(86, -130, 85);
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
  assert.equal(cost, 0);
  const row = race.leaderboard.find((c) => c.isPlayer)!;
  assert.equal(row.penaltySeconds, 0);
  assert.ok(row.currentLapTime <= 6);
  race.startRace(player);
  assert.equal(race.safety.snapshot(), undefined);
  assert.equal(race.aiCars[0].neutralLimit, Infinity);
});

for (const circuit of [square, getCircuit('barcelona_catalunya')]) {
  test(circuit.id + ' the field is moving in order after eight seconds and stays in line at handover', () => {
    const manager = new CareerRaceManager(new Scene(), { gridSize: 20, totalLaps: 9 });
    manager.setCircuit(circuit);
    const player = new VehiclePhysics(-18, -128, Math.PI / 2);
    manager.aiCars = Array.from({ length: 19 }, (_, i) => rival(circuit, i + 1));
    manager.startRace(player);
    manager.onLightsOut();
    const sc = manager.safety,
      clock = new RaceLoopManager(circuit);
    const pose = new TrackPose();
    for (const a of manager.aiCars) a.physics.speed = 45;
    player.speed = 49;
    player.damage.frontWingRightDamage = 0.28;
    const order = [null, ...manager.aiCars].sort((a, b) => {
      const rank = (c: AICarController | null) =>
        deltaS(
          c?.distanceAlongTrack ??
            pose.locate(circuit.waypoints, player.position.x, player.position.z, player.yaw, 49).s,
          circuit === square ? 82 : 0,
          circuit.totalLength
        );
      return rank(b) - rank(a);
    });
    sc.report(-18, -128, 84);
    let faults = 0;
    manager.penalise = () => faults++;
    for (let i = 0; i < 960; i++) {
      if (i > 0) assert.ok(sc.formation.drive(circuit, null, player, sc.elapsed + dt, dt));
      clock.updateLapProgress(
        player.position.x,
        player.position.z,
        {} as ITrackWorld,
        dt,
        player.prevPosition.x,
        true
      );
      manager.update(
        dt,
        player,
        clock.lapCount,
        clock.currentSector,
        clock.currentLapTime,
        null,
        false,
        null as unknown as ParticleSystem
      );
      if (i < 959) assert.ok(sc.handover > 0);
    }
    assert.equal(sc.handover, 0);
    assert.equal(sc.remaining, 2);
    assert.equal(clock.bestLapTime, null);
    assert.equal(player.damage.frontWingRightDamage, 0.28);
    assert.equal(faults, 0);
    assert.ok(Math.abs(manager.totalRaceTime - 8) < 1e-6);
    let prev = sc.s;
    for (const c of order) {
      const ph = c?.physics ?? player;
      const at = pose.locate(circuit.waypoints, ph.position.x, ph.position.z, ph.yaw, ph.speed);
      const gap = deltaS(prev, at.s, circuit.totalLength);
      assert.ok(gap >= 13 && gap < 19, 'gap ' + gap);
      assert.ok(Math.abs(ph.speed - sc.speed) < 0.01);
      assert.ok(Math.abs(at.d) < 0.15);
      assert.equal(c?.bestLapTime ?? null, null);
      prev = at.s;
    }
    assert.ok(manager.leaderboard.every((item, i) => item.id === (order[i]?.team.id ?? 'player')));
  });
}

for (const circuit of [square, getCircuit('barcelona_catalunya')]) {
  for (const choice of ['repair', 'timeout', 'continue', 'rival only']) {
    test(circuit.id + ' collision recovery · ' + choice, () => {
      const manager = new CareerRaceManager(new Scene(), { gridSize: 6, totalLaps: 9 });
      manager.setCircuit(circuit);
      manager.aiCars = Array.from({ length: 5 }, (_, i) => rival(circuit, i + 1));
      const player = new VehiclePhysics();
      manager.startRace(player);
      manager.onLightsOut();
      const sc = manager.safety,
        clock = new RaceLoopManager(circuit),
        wreck = manager.aiCars[2];
      const repair = choice === 'repair' || choice === 'timeout';
      let repairs = 0;
      manager.onPlayerRepaired = (lap) => {
        repairs++;
        clock.lapCount = lap;
      };
      player.damage.isTotaled = repair;
      player.damage.frontWingRightDamage = 0.41;
      player.isPunctured[2] = true;
      player.speed = 51;
      manager.reportImpact(
        player,
        player.position.x,
        player.position.z,
        88,
        wreck.physics,
        choice === 'rival only' ? undefined : player
      );
      assert.ok(wreck.retired && wreck.disqualified && !wreck.carModel.group.visible);
      for (let i = 0; i < 960; i++) {
        if (i > 0) assert.ok(sc.formation.drive(circuit, null, player, sc.elapsed + dt, dt));
        if (i === 90) {
          assert.equal(sc.repairPending, choice !== 'rival only');
          if (choice !== 'timeout') sc.chooseRepair(choice === 'repair');
        }
        clock.updateLapProgress(
          player.position.x,
          player.position.z,
          {} as ITrackWorld,
          dt,
          player.prevPosition.x,
          i > 0
        );
        manager.update(
          dt,
          player,
          clock.lapCount,
          clock.currentSector,
          clock.currentLapTime,
          null,
          false,
          null as unknown as ParticleSystem,
          undefined,
          false,
          5
        );
        assert.equal(manager.playerDone, false);
        assert.ok(!sc.formation.has(wreck));
      }
      assert.equal(sc.handover, 0);
      assert.equal(sc.recoveringPlayer, false);
      assert.equal(sc.repaired, repair);
      assert.equal(repairs, repair ? 1 : 0);
      assert.equal(player.damage.frontWingRightDamage, repair ? 0 : 0.41);
      assert.equal(player.damage.isTotaled, false);
      assert.equal(player.isPunctured[2], !repair);
      assert.equal(player.speed, sc.speed);
      assert.equal(clock.lapCount, 1);
      assert.equal(manager.playerPitStopsCount, 0);
      assert.equal(manager.leaderboard.find((row) => row.isPlayer)?.penaltySeconds, 5);
      assert.ok(manager.leaderboard[5].disqualified && manager.leaderboard[5].retired);
      assert.equal(
        manager.leaderboard.findIndex((row) => row.isPlayer),
        repair ? 4 : 0
      );
      const at = new TrackPose().locate(
        circuit.waypoints,
        player.position.x,
        player.position.z,
        player.yaw,
        player.speed
      );
      const gap = deltaS(repair ? manager.aiCars[4].distanceAlongTrack : sc.s, at.s, circuit.totalLength);
      assert.ok(gap >= 13 && gap < 19, 'gap to car ahead ' + gap);
    });
  }
}

test('overlapping incidents clear once on the race clock without rendering', () => {
  const sc = new SafetyCar(),
    pose = new TrackPose();
  const cleaned: number[] = [];
  sc.debris = {
    manageIncident(site, expired) {
      if (expired) cleaned.push(site.x);
      return !expired;
    },
  };
  sc.report(0, -130, 90);
  sc.report(82, -130, 90);
  for (let i = 0; i < 12000; i++) {
    sc.step(dt, square, pose, 0, true, []);
    if (i === 970) assert.deepEqual(cleaned, [0, 82]);
    if (!sc.active) break;
  }
  assert.ok(sc.green > 0);
  assert.deepEqual(cleaned, [0, 82]);
});

test('a second collision during the train gets a fresh decision without a camera cut', () => {
  const race = new CareerRaceManager(new Scene(), { gridSize: 2, totalLaps: 9 });
  race.setCircuit(square);
  const ops = new RaceOperations(new Scene(), 0);
  const sc = race.safety,
    pose = new TrackPose(),
    cam = new PerspectiveCamera();
  sc.report(0, -130, 85);
  sc.step(9, square, pose, 0, false, []);
  ops.update(race, dt);
  assert.equal(ops.decisionCamera(sc.repairPending, cam), cam);
  sc.report(80, -130, 95, true);
  sc.step(dt, square, pose, 0, false, []);
  ops.update(race, dt);
  assert.ok(sc.repairPending);
  assert.equal(ops.decisionCamera(sc.repairPending, cam), cam);
  assert.equal(sc.sites.length, 1);
  assert.equal(sc.incident?.x, 80);
  ops.dispose();
});

test('the impact solver deploys only on a severe hit, even at high road speed', () => {
  for (const closing of [9, 30]) {
    const race = new CareerRaceManager(new Scene(), { gridSize: 2, totalLaps: 9 });
    const collision = new CollisionSubsystem();
    const ai = rival(),
      player = new VehiclePhysics(0, -130, Math.PI / 2);
    race.setCircuit(square);
    race.aiCars = [ai];
    race.startRace(player);
    race.onLightsOut();
    const sc = race.safety;
    player.reset(0, -130, Math.PI / 2);
    ai.physics.reset(5.25, -130, Math.PI / 2);
    ai.physics.speed = 40;
    player.speed = 40 + closing;
    collision.onRaceIncident = (x, z, v, first, second) => race.reportImpact(player, x, z, v, first, second);
    collision.checkCarToCarCollisions(dt, player, { ferrari: true } as unknown as CarModel, [ai]);
    assert.ok(player.speed < 40 + closing);
    sc.step(dt, square, new TrackPose(), 0, false, [ai]);
    assert.equal(sc.active, closing === 30);
    assert.equal(sc.repairPending, closing === 30);
    assert.equal(ai.disqualified, closing === 30);
  }
});

for (const aspect of [0.48, 2.1])
  for (const [at, lateral] of [
    [1750, 4],
    [850, -71],
    [1010, 27],
  ])
    test('a detached endplate clears without changing camera at ' + at + ' m and aspect ' + aspect, () => {
      const scene = new Scene(),
        cam = new PerspectiveCamera(60, aspect, 0.1, 500);
      const debris = new DebrisRigidBodySystem();
      const race = new CareerRaceManager(scene, { gridSize: 2, totalLaps: 9 });
      const circuit = getCircuit('barcelona_catalunya');
      race.setCircuit(circuit);
      const ops = new RaceOperations(scene, 0),
        pose = new TrackPose();
      const pos = sampleTrack(at),
        x = pos.x - lateral * pos.dz,
        z = pos.z + lateral * pos.dx;
      const piece = new Group();
      piece.userData.halfExtents = new Vector3(0.28, 0.03, 0.19);
      const ph = new VehiclePhysics(x, z, 0);
      const ground = projectTrack(x, z).y;
      debris.spawnDetachedPart(
        'fw_endplate_l',
        piece,
        new Vector3(x, ground + 0.04, z),
        new Quaternion(),
        ph
      );
      scene.add(debris.group);
      const sc = race.safety;
      sc.report(x, z, 92);
      sc.debris = debris;
      const original = piece.position.clone();
      for (let i = 0; i < 241; i++) {
        sc.step(1 / 30, circuit, pose, 0, false, []);
        ops.update(race, 1 / 30);
        assert.equal(ops.decisionCamera(sc.repairPending, cam), cam);
        assert.deepEqual(piece.position, original);
        if (i < 239) assert.equal(piece.parent, debris.group);
      }
      assert.equal(piece.parent, null);
      assert.equal(debris.getActiveCount(), 0);
      ops.dispose();
    });

test('a stretched field regroups across the line with the player in the middle, excluding pit and wreck', () => {
  const circuit = getCircuit('barcelona_catalunya');
  const sc = new SafetyCar(),
    pose = new TrackPose();
  const cars = [1, 2, 3, 4].map((i) => rival(circuit, i));
  const [first, third, inBox, wreck] = cars;
  inBox.isInPitLane = true;
  wreck.damage.isTotaled = true;
  first.distanceAlongTrack = circuit.totalLength - 35;
  first.currentSector = 3;
  third.distanceAlongTrack = 1500;
  third.currentSector = 0;
  pose.s = 3400;
  const player = new VehiclePhysics(0, -130, Math.PI / 2);
  sc.report(0, -130, 94);
  sc.step(dt, circuit, pose, pose.s, false, cars);
  assert.ok(!sc.formation.has(inBox) && !sc.formation.has(wreck));
  const positions = [first, null, third].map((c) => {
    const ph = c?.physics ?? player;
    assert.ok(sc.formation.drive(circuit, c, ph, 8, dt));
    return new TrackPose().locate(circuit.waypoints, ph.position.x, ph.position.z, ph.yaw, ph.speed).s;
  });
  for (let i = 1; i < 3; i++)
    assert.ok(Math.abs(deltaS(positions[i - 1], positions[i], circuit.totalLength) - 17.25) < 0.2);
  assert.ok(!sc.formation.drive(circuit, null, player, 8 + dt, dt));
});

for (const circuit of [square, getCircuit('barcelona_catalunya')]) {
  const line = circuit === square ? 82 : 0;
  test(circuit.id + ' the cutaway cannot decide the finish, even with a car almost a lap behind', () => {
    for (const stretched of [false, true]) {
      const race = new CareerRaceManager(new Scene(), { gridSize: 2, totalLaps: 9 });
      race.setCircuit(circuit);
      const car = rival(circuit),
        player = new VehiclePhysics(0, -130, Math.PI / 2);
      race.aiCars = [car];
      race.startRace(player);
      race.onLightsOut();
      const last = circuit === square ? 4 : 3;
      const clock = new RaceLoopManager(circuit);
      for (const [ph, s] of [
        [car.physics, line - 40],
        [player, line + (stretched ? 90 : -66)],
      ] as const) {
        const p = road(circuit, s);
        ph.reset(p.x, p.z, Math.atan2(p.dx, p.dz));
        ph.speed = 30;
      }
      car.pose.locate(circuit.waypoints, car.physics.position.x, car.physics.position.z, car.physics.yaw, 30);
      car.distanceAlongTrack = car.pose.s;
      car.currentLap = clock.lapCount = 9;
      car.currentSector = last;
      clock.currentSector = stretched ? 0 : last;
      const sc = race.safety;
      sc.report(player.position.x, player.position.z, 85);
      for (let i = 0; i < 960; i++) {
        if (i > 0) assert.ok(sc.formation.drive(circuit, null, player, sc.elapsed + dt, dt));
        const ph = player;
        clock.updateLapProgress(ph.position.x, ph.position.z, {} as ITrackWorld, dt, ph.prevPosition.x, true);
        race.update(
          dt,
          player,
          clock.lapCount,
          clock.currentSector,
          clock.currentLapTime,
          null,
          false,
          null as unknown as ParticleSystem
        );
        assert.equal(clock.lapCount, 9);
        assert.equal(car.currentLap, 9);
        assert.ok(!race.playerDone && !car.isFinished);
        if (i > 1)
          assert.ok(Math.hypot(ph.position.x - ph.prevPosition.x, ph.position.z - ph.prevPosition.z) < 0.3);
      }
      assert.equal(clock.lastLapTime, null);
      assert.equal(clock.currentSector, last);
      assert.equal(car.currentSector, last);
      assert.equal(sc.handover, 0);
      assert.ok(
        clock.updateLapProgress(
          circuit === square ? -9.9 : 0.1,
          -130,
          {} as ITrackWorld,
          dt,
          circuit === square ? -10.1 : -0.1
        ).lapCompleted
      );
      assert.equal(clock.lapCount, 10);
      assert.equal(clock.bestLapTime, null);
    }
  });

  test(circuit.id + ' the course car pulls aside, brakes and disappears exactly at green', () => {
    const scene = new Scene(),
      ops = new RaceOperations(scene, 0);
    const race = new CareerRaceManager(scene, { gridSize: 2, totalLaps: 9 });
    race.setCircuit(circuit);
    const sc = race.safety,
      pose = new TrackPose(),
      cam = new PerspectiveCamera();
    pose.s = line;
    sc.report(0, -130, 85);
    let previous: Vector3 | undefined;
    let braked = false;
    for (let i = 1; i <= 301; i++) {
      sc.step(1 / 30, circuit, pose, 0, false, []);
      ops.update(race, 1 / 30);
      assert.equal(ops.vehicle.visible, i < 300);
      assert.equal(sc.active, i < 300);
      const p = ops.vehicle.position;
      if (previous) assert.ok(p.distanceTo(previous) < 1.4, 'continuous lateral exit');
      previous = p.clone();
      if (sc.braking) braked = true;
    }
    assert.ok(sc.green > 0 && sc.separated && braked);
    ops.dispose();
  });
}

test('penalties survive the green flag and a returned position stays legal', () => {
  for (const giveBack of [false, true]) {
    const sc = new SafetyCar(),
      pose = new TrackPose(),
      car = rival();
    car.physics.speed = pose.speed = 19;
    sc.report(0, -130, 90);
    const faults: string[] = [];
    for (let i = 0; i < 12000; i++) {
      pose.s = (sc.s - 56 + square.totalLength) % square.totalLength;
      const rel = sc.remaining > 1 || (giveBack && sc.remaining < 0.25) ? 8 : -6;
      car.distanceAlongTrack = (pose.s + rel + square.totalLength) % square.totalLength;
      const error = sc.step(dt, square, pose, 0, false, [car]);
      if (error) faults.push(error);
      if (!sc.active) break;
    }
    assert.ok(sc.green > 0);
    assert.deepEqual(faults, giveBack ? [] : ['Adelantamiento bajo SC']);
  }
});

test('clearing debris uses the incident radius and leaves unrelated hazards in play', () => {
  const scene = new Scene(),
    debris = new DebrisRigidBodySystem(),
    ops = new RaceOperations(scene, 0);
  const race = new CareerRaceManager(scene, { gridSize: 2, totalLaps: 9 });
  race.setCircuit(square);
  const sc = race.safety,
    cam = new PerspectiveCamera(),
    pose = new TrackPose();
  const parts = [0, 5, -5, 9, 65].map((x) => {
    const mesh = new Group();
    debris.spawnDetachedPart(
      'fw_main_l',
      mesh,
      new Vector3(x, 0.06, -130),
      new Quaternion(),
      new VehiclePhysics(x, -130, 0)
    );
    return mesh;
  });
  sc.debris = debris;
  sc.report(0, -130, 85);
  for (let i = 0; i < 241; i++) {
    sc.step(1 / 30, square, pose, 0, false, []);
    if (i === 200) assert.equal(sc.snapshot()?.cleanup, true);
  }
  assert.equal(sc.snapshot()?.cleanup, false);
  assert.equal(debris.getActiveCount(), 1);
  assert.equal(parts[4].parent, debris.group);
  ops.dispose();
});

test('the first render still sees the collision pose before the hidden cut to formation', () => {
  const circuit = getCircuit('barcelona_catalunya');
  const sc = new SafetyCar(),
    pose = new TrackPose();
  const player = new VehiclePhysics(0, -130, Math.PI / 2);
  player.speed = 52;
  sc.report(2, -130, 92);
  for (let i = 0; i < 5; i++) {
    sc.step(dt, circuit, pose, 0, false, []);
    sc.formation.drive(circuit, null, player, sc.elapsed, dt);
  }
  assert.equal(player.position.x, 0);
  assert.equal(player.speed, 52);
  sc.formation.drive(circuit, null, player, 8, dt);
  assert.equal(player.speed, sc.speed);
});

test('a disputed pass is settled at the chequered flag and not charged twice', () => {
  const sc = new SafetyCar(),
    pose = new TrackPose(),
    car = rival();
  pose.speed = car.physics.speed = 19;
  sc.report(0, -130, 85);
  sc.step(8, square, pose, 0, false, [car]);
  car.distanceAlongTrack = 8;
  sc.step(dt, square, pose, 0, false, [car]);
  car.distanceAlongTrack = square.totalLength - 6;
  assert.equal(sc.step(dt, square, pose, 0, false, [car]), undefined);
  assert.equal(sc.step(dt, square, pose, 0, false, [car], undefined, 9, true), 'Adelantamiento bajo SC');
  assert.equal(sc.step(dt, square, pose, 0, false, [car], undefined, 9, true), undefined);
});

test('debris pressure evicts the oldest fragments without leaving any attached at reset', () => {
  const debris = new DebrisRigidBodySystem(8);
  const pieces = Array.from({ length: 15 }, (_, x) => {
    const part = new Group();
    debris.spawnDetachedPart(
      'fw_main_l',
      part,
      new Vector3(x, 0.06, -130),
      new Quaternion(),
      new VehiclePhysics(x, -130, 0)
    );
    return part;
  });
  assert.equal(debris.getActiveCount(), 8);
  assert.ok(pieces.slice(0, 7).every((p) => !p.parent));
  debris.clear();
  assert.ok(pieces.every((p) => !p.parent));
});

test('a terminal wall strike opens the repair decision even below the usual closing-speed threshold', () => {
  const race = new CareerRaceManager(new Scene(), { gridSize: 2, totalLaps: 9 }),
    player = new VehiclePhysics();
  race.setCircuit(square);
  race.aiCars = [rival()];
  race.startRace(player);
  race.onLightsOut();
  player.damage.isTotaled = true;
  race.reportImpact(player, 0, -130, 34, player);
  race.update(dt, player, 1, 0, dt, null, false, null as unknown as ParticleSystem);
  assert.ok(race.safety.repairPending && !race.playerDone);
  race.safety.chooseRepair(false);
  assert.ok(!race.safety.resolveRepair(true));
  assert.ok(race.safety.repairPending);
  assert.ok(!race.aiCars[0].retired);
});

test('late rival debris does not extend the ten seconds or survive the restart', () => {
  const sc = new SafetyCar(),
    pose = new TrackPose(),
    cleared: number[] = [];
  sc.debris = {
    manageIncident(site, expired) {
      if (expired) cleared.push(site.x);
      return !expired;
    },
  };
  sc.report(0, -130, 92);
  for (let i = 0; i < 99; i++) sc.step(0.1, square, pose, 0, true, []);
  assert.ok(sc.active && sc.separated);
  sc.report(112, -130, 90);
  sc.step(0.1, square, pose, 0, true, []);
  assert.equal(sc.elapsed, 10);
  assert.equal(sc.phase, 'green');
  assert.equal(sc.sites.length, 0);
  assert.deepEqual(cleared, [0, 112]);
});
