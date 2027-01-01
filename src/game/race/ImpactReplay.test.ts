import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  Group,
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

const tick = 1 / 120;
function setup(id: string) {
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
  const replay = new ImpactReplay();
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
    const { player, rival, race, replay, circuit, particles, step, particleTime } = setup(id);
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
    assert.ok(replay.complete && Math.abs(frames / fps - 2.806) < 0.04);
    assert.ok(replay.camera.position.distanceTo(start) > 2);
    assert.deepEqual(stages, [0, 1, 2, 3]);
    assert.equal(crumple, 0.9);
    assert.ok(Math.abs(particleTime() - replay.time) < 1e-6);
    assert.deepEqual(player.position, atImpact);
    assert.equal(race.totalRaceTime, time);
    replay.reset();
    if (pair) assert.equal(rival.carModel.group.visible, false);
    step();
    assert.ok(!race.playerDone && race.safety.repairPending);
    assert.ok(race.safety.snapshot()!.repairSeconds! > 5.95);
  });
}

test('marshal cut and warmup preserve the exhaust light and restore scene state after failed rendering', () => {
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
  let warming = true;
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
      assert.equal(exhaust.intensity, warming ? 7 : 0);
      assert.equal(mesh.visible, warming);
      assert.equal(sparks.visible, warming);
      assert.equal(sparks.count, warming ? 1 : 0);
      assert.equal(smoke.geometry.instanceCount, warming ? 1 : 0);
      assert.equal(sparks.frustumCulled, !warming);
      throw Error('interrupted draw');
    },
  } as unknown as WebGLRenderer;
  assert.throws(() => ops.warmup(renderer, scene, [sparks, smoke]), /interrupted draw/);
  warming = false;
  assert.throws(
    () => ops.renderCleanup(renderer, scene, new PerspectiveCamera(), race, body),
    /interrupted draw/
  );
  assert.equal(exhaust.intensity, 7);
  assert.ok(mesh.visible && body.visible && !sparks.visible && sparks.count === 0);
  ops.dispose();
});
