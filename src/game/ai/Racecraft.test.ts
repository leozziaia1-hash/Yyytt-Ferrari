import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { AICarController } from './AICarController';
import { Racecraft, TrackPose, deltaS, skills, styles } from './Racecraft';
import { getCircuit } from '../circuits/CircuitRegistry';
import { RACE_TEAMS, levels, scoreRound, type RaceDifficulty } from '../career/CareerTypes';
import { rivalGain } from '../audio/RivalVoice';
import { CollisionSubsystem } from '../collisions/CollisionSubsystem';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import type { CarModel } from '../models/CarModel';
import type { ParticleSystem } from '../particles/ParticleSystem';

const dt = 1 / 120;
const far = new Vector3(-500, 0, -500);
const particles = null as unknown as ParticleSystem;
function driver(index = 1, level: RaceDifficulty = 'medium') {
  const ai = new AICarController(RACE_TEAMS[index], level, 'medium', 9, {
    group: new Group(),
    setTireCompoundVisuals() {},
    repairWingVisuals() {},
    setDRS() {},
    update() {},
    dispose() {},
  });
  ai.setCircuit(getCircuit('square_apex'));
  ai.setGridPosition(index + 1);
  ai.reactionTimer = skills[level].reaction;
  return ai;
}

const pose = (s: number, d: number, speed: number) => Object.assign(new TrackPose(), { s, d, speed });
function plan(others: TrackPose[], corner = false, traffic = new Racecraft()) {
  const me = pose(990, 0, 50);
  traffic.begin(5, corner);
  for (const other of others) traffic.observe(me, other, 1000);
  traffic.plan(1 / 60, me, 0, 1, skills.medium, styles[0], false);
  return traffic;
}

test('the lap seam preserves relative order, including a pass across the timing line', () => {
  assert.equal(deltaS(10, 990, 1000), 20);
  assert.equal(deltaS(990, 10, 1000), -20);
  const ahead = pose(10, 0, 42);
  const traffic = plan([ahead]);
  assert.equal(traffic.state, 'pass');
  assert.ok(traffic.target > 3);
  assert.equal(plan([ahead], true).state, 'yield');
  const blocked = plan([ahead, pose(992, -3, 50), pose(991, 3, 50)]);
  assert.equal(blocked.target, 0);
  assert.ok(blocked.limit < 50);
});

test('defensive move ends at overlap and gives space on either side', () => {
  const traffic = plan([pose(975, 0, 59)]);
  assert.equal(traffic.state, 'defend');
  for (const side of [-1, 1]) {
    plan([pose(991, side * 2.5, 50)], true, traffic);
    assert.equal(traffic.state, 'alongside');
    assert.ok(traffic.target * side < 0);
    assert.equal(traffic.emergency, false);
  }
  assert.equal(plan([pose(975, 0, 59)], false, traffic).state, 'follow');
});

test('an imminent impact overrides a pass and triggers emergency braking', () => {
  const traffic = plan([pose(0, 0, 10)]);
  assert.equal(traffic.state, 'yield');
  assert.equal(traffic.limit, 0);
  assert.ok(traffic.emergency);
});

test('all levels release the start brake, complete two laps and improve in pace', () => {
  let previous = Infinity;
  for (const { id } of levels) {
    const ai = driver(1, id),
      cars = [ai];
    ai.update(dt, far, 0, cars, particles, false, true);
    ai.onLightsOut();
    for (let i = 0; i < 120 * 55 && ai.currentLap < 3; i++) {
      ai.update(dt, far, 0, cars, particles, true, false);
      assert.ok(Math.abs(ai.pose.d) < 6);
      if (ai.hasReactedToLights) {
        assert.equal(ai.currentInputs.handbrake, false);
        assert.equal(ai.currentInputs.brake * ai.currentInputs.throttle, 0);
      }
    }
    assert.equal(ai.currentLap, 3, id);
    assert.ok(ai.lastLapTime! < previous);
    previous = ai.lastLapTime!;
  }
});

test('a slower car can be passed without contact and overlap works on both sides', () => {
  for (const [gap, side, speed] of [
    [20, 0, 35],
    [1.35, 2.5, 50],
    [1.35, -2.5, 50],
  ]) {
    const ai = driver(),
      collisions = new CollisionSubsystem();
    ai.setCircuit(getCircuit('barcelona_catalunya'));
    ai.setGridPosition(2);
    ai.hasReactedToLights = true;
    ai.currentLap = 2;
    ai.physics.reset(300, -130, Math.PI / 2);
    ai.lateralOffset = ai.targetLateralOffset = 0;
    ai.physics.speed = 50;
    ai.physics.gear = 5;
    const player = new VehiclePhysics(300 + gap, -130 + side, Math.PI / 2);
    player.speed = speed;
    const pos = new Vector3(),
      cars = [ai];
    for (let i = 0; i < 360; i++) {
      player.position.x += speed * dt;
      pos.copy(player.position);
      ai.update(dt, pos, speed * 3.6, cars, particles, true, false, player.yaw);
      collisions.checkCarToCarCollisions(dt, player, { ferrari: true } as unknown as CarModel, cars);
      assert.equal(player.position.x, pos.x);
      assert.equal(player.position.z, pos.z);
    }
    if (!side) assert.ok(ai.physics.position.x > pos.x);
  }
});

test('twenty distinct cars fit on both grids', () => {
  assert.equal(new Set(RACE_TEAMS.map((team) => team.id)).size, 20);
  for (const id of ['square_apex', 'barcelona_catalunya'] as const) {
    const circuit = getCircuit(id);
    const positions = [circuit.gridSlots.player];
    for (let i = 1; i < 20; i++) {
      const ai = driver(i);
      ai.setCircuit(circuit);
      ai.setGridPosition(i + 1);
      const { x, z } = ai.physics.position;
      for (const row of positions) assert.ok(Math.abs(row.x - x) > 5.5 || Math.abs(row.z - z) > 2.5);
      positions.push({ x, z, yaw: ai.yaw });
    }
  }
});

test('season points follow each driver across repeated finishes and different grids', () => {
  const player = {
    ...driver().getLeaderboardData(2, '', ''),
    id: 'player',
    isPlayer: true,
    isFinished: true,
  };
  const winner = driver().getLeaderboardData(1, '', '');
  const third = driver(2).getLeaderboardData(3, '', '');
  const first = scoreRound(
    {
      currentRound: 1,
      totalRounds: 5,
      standings: [],
      teamObjective: { description: '', targetPosition: 2, achieved: false },
    },
    [winner, player, third]
  );
  const next = scoreRound(first, [winner, player]);
  assert.deepEqual(
    next.standings.map((d) => [d.id, d.points]),
    [
      [winner.id, 50],
      ['player', 36],
      [third.id, 15],
    ]
  );
  assert.equal(next.currentRound, 3);
  assert.equal(first.standings[0].points, 25);
});

test('rival engine gain falls smoothly with distance and reaches silence', () => {
  assert.ok(rivalGain(0) < 0.18);
  assert.ok(rivalGain(5) > rivalGain(20) && rivalGain(20) > rivalGain(60));
  assert.equal(rivalGain(90), 0);
  assert.equal(rivalGain(145), 0);
});
