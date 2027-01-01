import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  Group,
  BoxGeometry,
  Vector3,
  Quaternion,
  Mesh,
  InstancedMesh,
  InstancedBufferGeometry,
  PointLight,
  Scene,
  PerspectiveCamera,
  type WebGLRenderer,
} from 'three';
import { CollisionSubsystem } from '../collisions/CollisionSubsystem';
import type { CarModel } from '../models/CarModel';
import { DebrisRigidBodySystem } from '../damage/DebrisRigidBodySystem';
import { VehiclePhysics, type DamageState } from '../physics/VehiclePhysics';
import { CareerRaceManager } from '../career/CareerRaceManager';
import { AICarController } from '../ai/AICarController';
import { getCircuit } from '../circuits/CircuitRegistry';
import { RACE_TEAMS } from '../career/CareerTypes';
import type { ParticleSystem } from '../particles/ParticleSystem';
import { RaceOperations } from './RaceOperations';
import { ImpactReplay } from './ImpactReplay';
import { GridCar, type GridTemplate } from '../models/GridCar';
import { TrackPose } from '../ai/Racecraft';

const tick = 1 / 120;
function setup(id: string, replay = new ImpactReplay()) {
  const circuit = getCircuit(id);
  const scene = new Scene(),
    race = new CareerRaceManager(scene, { gridSize: 2, totalLaps: 9 });
  const rival = new AICarController(RACE_TEAMS[1], 'hard', 'medium', 9, {
    group: new Group(),
    setTireCompoundVisuals() {},
    repairWingVisuals() {},
    setDRS() {},
    update() {},
    dispose() {},
  });
  const player = new VehiclePhysics(-18, -130, Math.PI / 2);
  race.setCircuit(circuit);
  rival.setCircuit(circuit);
  rival.setGridPosition(2);
  race.aiCars = [rival];
  race.startRace(player);
  race.onLightsOut();
  race.onPlayerImpact = (...args) => replay.begin(player, race.aiCars, ...args);
  let particleSeconds = 0;
  const particles = {
    update(dt: number) {
      particleSeconds += dt;
    },
  } as unknown as ParticleSystem;
  const step = () => race.update(tick, player, 1, 0, tick, null, false, particles);
  return {
    scene,
    player,
    rival,
    race,
    replay,
    circuit,
    particles,
    step,
    particleTime: () => particleSeconds,
  };
}

for (const [id, fps, aspect, pair] of [
  ['square_apex', 30, 16 / 9, false],
  ['barcelona_catalunya', 120, 9 / 16, true],
] as const) {
  test(id + ' plays a single staged impact before the repair clock runs', () => {
    const ops = new RaceOperations(new Scene(), 0);
    const { player, rival, race, replay, circuit, particles, step, particleTime } = setup(id, ops.impact);
    const collisions = new CollisionSubsystem(),
      debris = new DebrisRigidBodySystem();
    const group = new Group(),
      stages: number[] = [];
    let last = -1,
      crumple = 0;
    const model = {
      group,
      update(_a: number, _b: number[], _c: number, _d: number, d: DamageState) {
        const stage =
          Number(d.endplateLeftDetached) +
          Number(d.frontWingLeftUpperFlapDetached) +
          Number(d.frontWingLeftDetached);
        if (stage !== last) stages.push(stage);
        last = stage;
        assert.ok(d.frontCrumple >= crumple);
        crumple = d.frontCrumple;
      },
    } as unknown as CarModel;
    player.speed = 55;
    replay.rememberDamage(player);
    for (let i = 0; i < 32; i++) {
      replay.record(player, race.aiCars);
      player.position.x += 55 * tick;
    }
    const { x, z } = player.position;
    race.reportImpact(player, x, z, 12, player);
    assert.equal(replay.active, false);
    Object.assign(player.damage, {
      isTotaled: true,
      frontCrumple: 0.9,
      frontWingLeftDamage: 1,
      endplateLeftDetached: true,
      frontWingLeftUpperFlapDetached: true,
      frontWingLeftDetached: true,
    });
    player.speed = -2.5;
    player.angularVelocity = 1.5;
    if (pair) race.reportImpact(player, x + 2, z, 130, rival.physics, player, 1, 0);
    else {
      race.reportImpact(player, x + 2, z, 130, player, undefined, -1, 0);
      step();
    }
    assert.ok(replay.active && replay.time < 0);
    const atImpact = { ...player.position },
      time = race.totalRaceTime;
    const render = (dt: number) =>
      replay.update(dt, aspect, circuit, player, model, race.aiCars, debris, particles, collisions);
    render(1 / fps);
    const start = replay.camera.position.clone(),
      before = replay.time;
    assert.ok(group.position.x < x - 5);
    render(0);
    assert.equal(replay.time, before);
    assert.equal(particleTime(), 0);
    if (pair) assert.ok(rival.retired && rival.carModel.group.visible);
    let frames = 1;
    while (!replay.complete && frames < fps * 4) {
      render(1 / fps);
      replay.camera.updateMatrixWorld();
      const pos = group.position.clone().project(replay.camera);
      assert.ok(Math.max(Math.abs(pos.x), Math.abs(pos.y), Math.abs(pos.z)) < 1);
      frames++;
    }
    assert.ok(replay.complete && Math.abs(frames / fps - 3.556) < 0.04);
    assert.ok(replay.camera.position.distanceTo(start) > 2);
    assert.deepEqual(stages, [0, 1, 2, 3]);
    assert.equal(crumple, 0.9);
    assert.ok(Math.abs(particleTime() - replay.time) < 1e-6);
    assert.deepEqual(player.position, atImpact);
    assert.equal(race.totalRaceTime, time);
    const main = new PerspectiveCamera(60, aspect);
    const lastView = replay.camera.position.clone();
    ops.finishImpact();
    if (pair) assert.equal(rival.carModel.group.visible, false);
    step();
    assert.ok(!race.playerDone && race.safety.repairPending);
    assert.ok(race.safety.snapshot()!.repairSeconds! > 5.95);
    assert.equal(ops.decisionCamera(race.safety.repairPending, main), replay.camera);
    assert.deepEqual(replay.camera.position, lastView);
    race.safety.chooseRepair(true);
    for (let i = 0; i < 20; i++) step();
    assert.ok(race.safety.repaired && !race.safety.repairPending);
    assert.equal(ops.decisionCamera(race.safety.repairPending, main), main);
    ops.dispose();
  });
}

test('impact warmup preserves the exhaust light and restores scene state after failed rendering', () => {
  const { scene, race, player, step } = setup('square_apex');
  race.reportImpact(player, 0, -130, 110, player);
  step();
  const ops = new RaceOperations(scene, 0),
    body = new Group(),
    mesh = new Mesh(),
    exhaust = new PointLight(0xff0000, 7);
  const nested = new Group();
  body.add(mesh, nested);
  nested.add(exhaust);
  const sparks = new InstancedMesh(mesh.geometry, mesh.material, 8);
  sparks.visible = false;
  sparks.count = 0;
  const smoke = new Mesh(new InstancedBufferGeometry());
  smoke.geometry.instanceCount = 0;
  scene.add(body, sparks, smoke);

  const renderer = {
    getScissor() {},
    getScissorTest() {
      return false;
    },
    setScissor() {},
    setScissorTest() {},
    render() {
      let seen = false;
      scene.traverseVisible((node) => {
        if (node === exhaust) seen = true;
      });
      assert.ok(seen);
      assert.equal(exhaust.intensity, 7);
      assert.equal(mesh.visible, true);
      assert.equal(sparks.visible, true);
      assert.equal(sparks.count, 1);
      assert.equal(smoke.geometry.instanceCount, 1);
      assert.equal(sparks.frustumCulled, false);
      throw Error('interrupted draw');
    },
  } as unknown as WebGLRenderer;
  assert.throws(() => ops.warmup(renderer, scene, [sparks, smoke]), /interrupted draw/);
  assert.equal(exhaust.intensity, 7);
  assert.ok(mesh.visible && body.visible && !sparks.visible && sparks.count === 0);
  ops.dispose();
});

// Exercise the actual grid mesh visibility and callbacks without a graphics context.
test('a retired rival releases each newly broken panel once at contact, with momentum', () => {
  const { player, rival, race, replay, circuit, particles } = setup('square_apex');
  const geo = new BoxGeometry(0.1, 0.2, 0.3);
  const parts = new Map(
    [
      'shell',
      'flap',
      'lamp',
      'wheel0',
      'wheel1',
      'wheel2',
      'wheel3',
      'hub0',
      'hub1',
      'hub2',
      'hub3',
      'fw_endplate_l',
      'fw_endplate_r',
      'fw_upper_l',
      'fw_main_l',
      'rw_endplate_r',
    ].map((id) => [id, { geometry: geo, origin: new Vector3() }])
  );
  const grid = new GridCar(
    {
      parts,
      atlas: () => null,
      distant: geo,
      middle: geo,
      source: { contactShadowMesh: new Mesh() },
    } as unknown as GridTemplate,
    rival.team
  );
  rival.carModel = grid;
  const model = { group: new Group(), update() {} } as unknown as CarModel;
  const collisions = new CollisionSubsystem(),
    debris = new DebrisRigidBodySystem();
  rival.physics.damage.endplateRightDetached = true;
  rival.syncVisuals(tick);
  const before = new Set<Mesh>();
  grid.group.traverseVisible((node) => {
    if (node instanceof Mesh) before.add(node);
  });
  const released = new Map<string, number>();
  grid.onPartDetached = (id, clone, position) => {
    assert.ok(!released.has(id));
    released.set(id, replay.time);
    assert.ok(clone.children.length === 1 && position.distanceTo(grid.group.position) < 0.001);
    const launch = replay.rivalLaunch(rival.physics);
    assert.ok(launch.speed > 15 && launch.angularVelocity > 0);
  };
  replay.rememberDamage(player);
  for (let i = 0; i < 16; i++) {
    replay.record(player, race.aiCars);
    rival.physics.wheelRotations[0] += 0.4;
  }
  rival.physics.speed = 22;
  rival.physics.angularVelocity = 0.8;
  Object.assign(rival.physics.damage, { frontWingLeftDamage: 1, rearWingRightDetached: true });
  race.reportImpact(player, player.position.x + 2, player.position.z, 122, player, rival.physics, -1, 0);
  assert.ok(rival.disqualified && rival.physics.speed === 0);
  assert.equal(released.size, 0);
  const frame = (dt: number) =>
    replay.update(dt, 16 / 9, circuit, player, model, race.aiCars, debris, particles, collisions);
  frame(1 / 30);
  const approach = new Set<Mesh>();
  grid.group.traverseVisible((node) => {
    if (node instanceof Mesh) approach.add(node);
  });
  assert.deepEqual(approach, before);
  while (!replay.complete) {
    frame(1 / 30);
    frame(0);
  }
  assert.equal(released.size, 4);
  for (const [id, t] of [
    ['fw_endplate_l', 0.018],
    ['fw_upper_l', 0.039],
    ['rw_endplate_r', 0.039],
    ['fw_main_l', 0.066],
  ] as const) {
    const time = released.get(id)!;
    assert.ok(time >= t && time < t + 0.007, id + ' released at ' + time);
  }
  replay.reset();
  assert.equal(replay.rivalLaunch(rival.physics), rival.physics);
  assert.equal(grid.group.visible, false);
  grid.dispose();
  geo.dispose();
});

function scattered(debris: DebrisRigidBodySystem, x: number, count: number) {
  const ph = new VehiclePhysics(x, -130, Math.PI / 2);
  return Array.from({ length: count }, (_, i) => {
    const piece = new Group();
    piece.userData.halfExtents = new Vector3(0.48, 0.04, 0.22);
    debris.spawnDetachedPart(
      'fw_main_l',
      piece,
      new Vector3(x + (i - (count - 1) / 2) * 2.1, 0.04, -130),
      new Quaternion(),
      ph
    );
    return piece;
  });
}
test('dispersed panels clear automatically at handover without lifting them or removing unrelated parts', () => {
  const { race, circuit } = setup('square_apex');
  const debris = new DebrisRigidBodySystem(),
    sc = race.safety,
    pose = new TrackPose();
  sc.debris = debris;
  const pieces = scattered(debris, 0, 8),
    [other] = scattered(debris, 60, 1);
  sc.report(0, -130, 110);
  for (let i = 0; i < 960; i++) {
    sc.step(tick, circuit, pose, 0, false, []);
    if (i < 959) assert.ok(pieces.every((p) => p.parent && p.position.y < 0.1));
  }
  assert.ok(pieces.every((p) => !p.parent));
  assert.equal(debris.getActiveCount(), 1);
  assert.equal(other.parent, debris.group);
  assert.equal(sc.snapshot()?.cleanup, false);
});
test('a second incident clears on its own clock even without rendering', () => {
  const { race, circuit } = setup('square_apex');
  const sc = race.safety,
    pose = new TrackPose(),
    debris = new DebrisRigidBodySystem();
  sc.debris = debris;
  const advance = (seconds: number) => {
    for (let i = 0; i < seconds * 120; i++) sc.step(tick, circuit, pose, 0, false, []);
  };
  const [first] = scattered(debris, 0, 1);
  sc.report(0, -130, 105);
  advance(3);
  const [second] = scattered(debris, 0, 1);
  sc.report(0, -130, 95);
  advance(5);
  assert.equal(first.parent, null);
  assert.equal(second.parent, debris.group);
  assert.equal(sc.snapshot()?.cleanup, true);
  advance(3);
  assert.equal(debris.getActiveCount(), 0);
  assert.equal(sc.snapshot()?.cleanup, false);
});

test('protected panels cannot puncture tyres while the incident is active', () => {
  const debris = new DebrisRigidBodySystem();
  const site = { x: 0, z: -130, age: 0 };
  const [panel] = scattered(debris, 0, 1);
  assert.ok(debris.manageIncident(site, false));
  const vehicle = new VehiclePhysics();
  vehicle.speed = 70;
  const entry = debris['active'][0];
  entry.lastKickTime = -10;
  debris.checkVehicleTireHazards(vehicle, Array(4).fill(new Vector3(-0.1, 0.35, -130)));
  assert.equal(entry.lastKickTime, -10);
  assert.ok(!vehicle.isPunctured.some(Boolean));
  assert.equal(debris.manageIncident(site, true), false);
  assert.equal(panel.parent, null);
});

test('side impact propagates across the car, retains wheel inertia and settles at normal debris speed', () => {
  const { player, replay, race, circuit, particles } = setup('square_apex');
  const group = new Group(),
    collisions = new CollisionSubsystem(),
    debris = new DebrisRigidBodySystem();
  let split = false,
    loaded = false,
    angleAtHit = 0,
    angleAfter = 0,
    speedBefore = 0;
  const model = {
    group,
    update(
      _steer: number,
      wheels: number[],
      _b: number,
      speed: number,
      d: DamageState,
      _f: boolean,
      _r: number,
      compression: number[]
    ) {
      if (replay.time < -0.02) speedBefore = speed;
      if (replay.time <= 0) angleAtHit = wheels[0];
      if (replay.time > 0.035 && replay.time < 0.06) angleAfter = wheels[0];
      if (replay.time < 0.018) assert.ok(!d.endplateLeftDetached && d.frontWingLeftDamage <= 0.35);
      if (replay.time < 0.048)
        assert.ok(!d.frontWingRightUpperFlapDetached && d.frontWingRightDamage <= 0.55);
      if (d.endplateLeftDetached && !d.endplateRightDetached) split = true;
      if (replay.time > 0 && Math.abs(compression[0] - compression[1]) > 0.03) loaded = true;
    },
  } as unknown as CarModel;
  player.speed = 52;
  replay.rememberDamage(player);
  for (let i = 0; i < 16; i++) {
    replay.record(player, race.aiCars);
    player.position.x += 52 * tick;
    player.wheelRotations[0] += (52 * tick) / player.rollingRadius;
  }
  const saved = player.wheelRotations.slice();
  Object.assign(player.damage, {
    endplateLeftDetached: true,
    endplateRightDetached: true,
    frontWingLeftDamage: 1,
    frontWingRightDamage: 1,
    frontWingLeftUpperFlapDetached: true,
    frontWingRightUpperFlapDetached: true,
  });
  player.speed = 0;
  player.lateralSpeed = 6;
  replay.begin(player, race.aiCars, player.position.x, player.position.z + 1, 155, undefined, 0, -1);
  const step = (dt: number) =>
    replay.update(dt, 16 / 9, circuit, player, model, race.aiCars, debris, particles, collisions);
  const lead = (15 * tick) / 0.225;
  step(0.2);
  step(lead - 0.2);
  const start = replay.time;
  step(0.001);
  assert.ok(Math.abs((replay.time - start) * 1000 - 0.065) < 0.001);
  const v = replay.playerLaunch(player, group.position);
  assert.ok(v.lateralSpeed > 5 && v.lateralSpeed < 6);
  for (let i = 0; i < 359; i++) step(tick);
  assert.ok(split && loaded);
  assert.ok(angleAfter > angleAtHit + 1);
  assert.ok(Math.abs(speedBefore - 52 * 3.6) < 1e-5);
  const before = replay.time;
  step(tick - 0.001);
  assert.ok(Math.abs((replay.time - before) / (tick - 0.001) - 1) < 0.001);
  const last = replay.camera.position.clone();
  step(0.01);
  assert.ok(replay.complete);
  assert.ok(replay.camera.position.distanceTo(last) < 0.0001);
  assert.ok(Math.abs(replay.playerLaunch(player, group.position).lateralSpeed) < 1e-6);
  assert.deepEqual(player.wheelRotations, saved);
  assert.deepEqual(player.wheelSuspensionCompression, [0, 0, 0, 0]);
  replay.reset();
  assert.equal(replay.playerLaunch(player, group.position), player);
});

test('camera dissolve pauses, reuses its GPU texture and disposes it on resize and shutdown', () => {
  const scene = new Scene(),
    main = new PerspectiveCamera(),
    ops = new RaceOperations(scene, 0),
    blend = ops.blend;
  let width = 640,
    frames = 0,
    copies = 0,
    allocated = 0,
    disposed = 0;
  const renderer = {
    getDrawingBufferSize(v: { set: (x: number, y: number) => unknown }) {
      return v.set(width, 360);
    },
    initTexture(t: { addEventListener: (s: string, cb: () => void) => void }) {
      allocated++;
      t.addEventListener('dispose', () => disposed++);
    },
    render() {
      frames++;
    },
    copyFramebufferToTexture() {
      copies++;
    },
  } as unknown as WebGLRenderer;
  assert.equal(blend.cut(renderer, 0.16), false);
  blend.prepare(renderer);
  blend.prepare(renderer);
  assert.equal(allocated, 1);
  assert.ok(blend.cut(renderer, 0.16, { scene, camera: main }));
  blend.advance(0.08);
  const progress = blend.quad.material.uniforms.progress;
  assert.equal(progress.value, 0.5);
  blend.advance(0);
  assert.equal(progress.value, 0.5);
  assert.ok(blend.quad.visible);
  blend.advance(0.08);
  assert.ok(!blend.quad.visible);
  assert.ok(blend.cut(renderer, 0.19));
  assert.equal(copies, 2);
  assert.equal(frames, 1);
  blend.advance(0.2);
  width = 960;
  assert.equal(blend.cut(renderer, 0.29), false);
  blend.prepare(renderer);
  assert.equal(allocated, 2);
  assert.equal(disposed, 1);
  ops.dispose();
  assert.equal(disposed, 2);
  assert.equal(blend.quad.parent, null);
  assert.equal(blend.quad.material.uniforms.previous.value, null);
});
