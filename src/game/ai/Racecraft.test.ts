import { StintStrategy, coordinateStops, damageUrgency, serviceTime } from './StintStrategy';
import { DetectionLoops, crossingTime, compareRaceResults, RaceResult } from '../race/RaceControl';
import { sampleTrack } from '../circuits/barcelona/BarcelonaLayout';
import { CareerRaceManager } from '../career/CareerRaceManager';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Scene, Vector3 } from 'three';
import { AICarController } from './AICarController';
import { Airflow, Racecraft, TrackPose, deltaS, wakeBehind, skills, styles } from './Racecraft';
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
  winner.isFinished = third.isFinished = true;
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

test('tight lateral margins alone never bring a clear lane to a standstill', () => {
  const car = pose(500, 0, 2);
  const traffic = new Racecraft();
  traffic.begin(5, true);
  for (const d of [-3, 3]) traffic.observe(car, pose(500, d, 2), 1000);
  traffic.plan(dt, car, 0, 0, skills.medium, styles[0], false);
  assert.equal(traffic.target, 0);
  assert.equal(traffic.limit, Infinity);
});

test('a lapped car keeps its lane instead of defending a braking zone', () => {
  const car = pose(600, 1, 55),
    traffic = new Racecraft();
  traffic.begin(5, false);
  traffic.observe(car, pose(584, 1, 62), 1000, 1);
  traffic.plan(dt, car, 0, 1, skills.hard, styles[0], false);
  assert.equal(traffic.state, 'yield');
  assert.equal(traffic.target, 1);
});

test('reverse recovery aborts when another car arrives behind', () => {
  const a = driver();
  a.hasReactedToLights = true;
  a.recoveryPhase = 'reverse';
  a.recoveryTimer = 0.9;
  const before = a.currentLapTime;
  const player = new Vector3(a.gridStartX - 20, 0, a.gridStartZ);
  a.update(dt, player, 130, [a], particles, true, false, Math.PI / 2);
  assert.equal(a.recoveryPhase, 'turn_in');
  assert.equal(a.physics.gear, 1);
  assert.ok(a.currentLapTime > before);
  assert.equal(a.pose.s, a.distanceAlongTrack);
});

for (const id of ['square_apex', 'barcelona_catalunya'] as const) {
  const barcelona = id === 'barcelona_catalunya';
  test(id + ' queues teammates, repairs a puncture and broken suspension, and counts each stop once', () => {
    const cars = [driver(2), driver(3)];
    assert.equal(cars[0].team.pitStallX, cars[1].team.pitStallX);
    for (const [i, a] of cars.entries()) {
      a.setCircuit(getCircuit(id));
      a.setGridPosition(i + 3);
      a.hasReactedToLights = true;
      a.currentSector = barcelona ? 3 : 4;
      a.currentLap = 4;
      a.plannedPitLaps = [];
      const s = sampleTrack(4172 - i * 10);
      a.physics.reset(
        barcelona ? s.x : -83 - i * 10,
        barcelona ? s.z : -130,
        barcelona ? Math.atan2(s.dx, s.dz) : Math.PI / 2
      );
      if (i) a.physics.damage.suspensionLeft = 20;
      else a.physics.isPunctured[0] = true;
      a.physics.speed = 10;
    }
    for (let i = 0; i < 120 * 65; i++) {
      for (const [k, a] of cars.entries()) {
        a.update(dt, far, 0, cars, particles, true);
        if (!a.hasServicedInBox && !a.pitStopsCount) assert.ok(a.speedKmh <= (k ? 50 : 40) + 0.001);
      }
      const [a, b] = cars;
      assert.ok(!a.isStationaryInBox || !b.isStationaryInBox);
      if (a.isInPitLane && b.isInPitLane) assert.ok(a.position.distanceTo(b.position) > 5);
      if (cars.every((a) => a.pitStopsCount === 1)) break;
    }
    for (const a of cars) {
      assert.equal(a.pitStopsCount, 1);
      assert.equal(a.damage.suspensionLeft, 100);
      assert.equal(a.physics.hasAnyPuncture, false);
      assert.equal(a.isInEmergencyPitLap, false);
    }
  });

  test(id + ' waits for a faster car approaching the pit exit', () => {
    const a = driver();
    a.setCircuit(getCircuit(id));
    a.setGridPosition(2);
    a.hasReactedToLights = true;
    a.isInPitLane = a.hasServicedInBox = true;
    a.physics.reset(barcelona ? 520 : 45, barcelona ? -115.5 : -119, Math.PI / 2);
    a.physics.speed = barcelona ? 58 : 16;
    const player = new Vector3(barcelona ? 500 : 10, 0, -127);
    const speed = barcelona ? 90 : 57;
    for (let i = 0; i < 120 * 6 && a.isInPitLane; i++) {
      player.x += speed * dt;
      a.update(dt, player, speed * 3.6, [a], particles, true, false, Math.PI / 2);
      assert.ok(Math.hypot(player.x - a.position.x, player.z - a.position.z) > 5.5);
    }
    assert.equal(a.isInPitLane, false);
    assert.ok(player.x - a.position.x > 10);
  });
}

test('Barcelona grid clears a stalled pole sitter without contact', () => {
  const [m, player] = grid(20, 9, 'barcelona_catalunya');
  const collisions = new CollisionSubsystem();
  const x = player.position.x,
    z = player.position.z;
  for (let i = 0; i < 120 * 25; i++) {
    m.update(dt, player, 1, 0, i * dt, null, false, particles);
    collisions.checkCarToCarCollisions(dt, player, { ferrari: true } as unknown as CarModel, m.aiCars);
    assert.equal(player.position.x, x);
    assert.equal(player.position.z, z);
  }
  assert.ok(m.aiCars.every((a) => a.position.x > x && a.speedMs > 1));
});

function grid(size: 2 | 20, laps: 9 | 20, id: 'square_apex' | 'barcelona_catalunya' = 'square_apex') {
  const m = new CareerRaceManager(new Scene(), { gridSize: size, totalLaps: laps });
  const player = new VehiclePhysics(0, 0, 0);
  m.setCircuit(getCircuit(id));
  m.aiCars = Array.from({ length: size - 1 }, (_, i) => driver(i + 1));
  m.startRace(player);
  m.aiCars.forEach((car, i) => {
    car.reactionTimer = 0.21 + (i % 5) * 0.009;
  });
  m.update(dt, player, 1, 0, 0, null, false, particles, undefined, true);
  m.onLightsOut();
  return [m, player] as const;
}

test('the season waits for the last finish, applies both penalties and freezes the result', () => {
  const [m, p] = grid(2, 20);
  const rival = m.aiCars[0];
  const season = {
    currentRound: 1,
    totalRounds: 5,
    standings: [],
    teamObjective: { description: '', targetPosition: 1, achieved: false },
  };
  rival.currentLap = 20;
  rival.compoundsUsed.add('hard');
  m.update(dt, p, 20, 4, 0, null, false, particles);
  m.update(dt, p, 21, 0, 0, null, false, particles, undefined, false, 5);
  assert.ok(m.playerDone && !m.isRaceFinished);
  assert.equal(scoreRound(season, m.leaderboard), season);
  assert.equal(m.leaderboard[0].penaltySeconds, 35);
  const time = m.leaderboard[0].totalRaceTime;
  m.registerPlayerPitStop('hard');
  rival.currentLap++;
  m.update(dt, p, 21, 0, 0, null, false, particles);
  assert.ok(m.isRaceFinished);
  assert.equal(m.playerFinishPosition, 2);
  assert.equal(m.raceWinner?.id, rival.team.id);
  assert.equal(m.leaderboard[1].totalRaceTime, time);
  assert.equal(m.leaderboard[1].pitStopsCount, 0);
  assert.equal(scoreRound(season, m.leaderboard).lastRaceResult?.pointsAwarded, 18);
});

test('a lapped driver finishes on the next crossing, even if the winner has a time penalty', () => {
  const [m, p] = grid(2, 20);
  const rival = m.aiCars[0];
  rival.currentLap = 20;
  m.update(dt, p, 18, 3, 0, null, false, particles);
  rival.currentLap++;
  m.update(dt, p, 18, 3, 0, null, false, particles);
  assert.ok(!m.isRaceFinished);
  m.registerPlayerPitStop('hard');
  m.update(dt, p, 19, 0, 0, null, false, particles);
  assert.ok(m.isRaceFinished);
  assert.equal(m.playerFinishPosition, 2);
  assert.equal(m.leaderboard[1].gapToLeaderFormatted, '+2 VTAS');
  assert.equal(m.leaderboard[1].pitStopsCount, 1);
  assert.equal(m.leaderboard[1].penaltySeconds, 0);
});

test('a retirement earns no points or objective even in a two-car field', () => {
  const [m, p] = grid(2, 9);
  p.damage.isTotaled = true;
  m.aiCars[0].currentLap = 10;
  m.update(dt, p, 1, 0, 0, null, false, particles);
  const season = scoreRound(
    {
      currentRound: 1,
      totalRounds: 5,
      standings: [],
      teamObjective: { description: '', targetPosition: 2, achieved: false },
    },
    m.leaderboard
  );
  assert.equal(season.lastRaceResult?.pointsAwarded, 0);
  assert.equal(season.teamObjective.achieved, false);
  assert.equal(season.standings[0].points, 25);
});

test('wake strength follows speed, distance, alignment and the timing seam', () => {
  const me = pose(990, 0, 75);
  const close = wakeBehind(me, pose(2, 0, 75), 1000);
  assert.ok(close > 0.7);
  for (const other of [pose(2, 4, 75), pose(980, 0, 75), pose(42, 0, 75), pose(2, 0, 10)])
    assert.ok(wakeBehind(me, other, 1000) < close * 0.4);
});

test('DRS uses crossing time, handles reversed update order, lap one and the start line', () => {
  const circuit = getCircuit('barcelona_catalunya');
  const loops = new DetectionLoops(circuit.drsZones, circuit.totalLength, 3);
  for (let i = 0; i < 3; i++) loops.sample(i, 4238, 0, 1, true);
  loops.endFrame(0);
  loops.sample(0, 4241, 0.1, 1, true);
  loops.sample(1, 4243, 0.1, 1, true);
  loops.endFrame(0.1);
  loops.sample(2, 4241, 2, 1, true);
  loops.endFrame(2);
  assert.equal(loops.sample(0, 4580, 5, 1, true), false);
  assert.equal(loops.sample(1, 5, 6, 2, true), false);
  assert.equal(loops.sample(2, 5, 6, 2, true), false);
  assert.equal(loops.sample(0, 5, 6, 2, true), true);
  assert.equal(loops.sample(0, 6, 7, 2, false), false);
  assert.equal(loops.sample(0, 7, 8, 2, true), false);
});

test('two cars at the end of the pit lane rejoin in order after the train passes', () => {
  const front = driver(4),
    back = driver(9);
  const cars = [front, back];
  for (const a of cars) {
    a.hasReactedToLights = true;
    a.isInPitLane = a.hasServicedInBox = true;
    a.currentLap = 5;
    a.physics.reset(a === front ? 81 : 69, a === front ? -124 : -121, Math.PI / 2);
    a.physics.speed = a === front ? 0 : 6;
  }
  const pos = new Vector3(65, 0, -130);
  for (let i = 0; i < 120 * 8 && back.isInPitLane; i++) {
    pos.x += dt * 52;
    for (const a of cars) a.update(dt, pos, 52 * 3.6, cars, particles, true, false, Math.PI / 2);
    assert.ok(front.position.distanceTo(back.position) > 5.5);
    if (front.isInPitLane) assert.ok(back.isInPitLane);
  }
  assert.equal(back.isInPitLane, false);
});

test('a late driver times out after the flag and a restart clears all race results', () => {
  const [m, p] = grid(2, 9);
  const a = m.aiCars[0];
  a.currentLap = 10;
  m.update(dt, p, 1, 0, 0, null, false, particles);
  assert.equal(m.isRaceFinished, false);
  m.totalRaceTime += 180;
  m.update(dt, p, 1, 0, 0, null, false, particles);
  assert.equal(m.isRaceFinished, true);
  assert.equal(m.leaderboard[1].retired, true);
  m.startRace(p);
  assert.equal(m.playerDone, false);
  assert.equal(m.isRaceFinished, false);
  assert.equal(m.raceWinner, null);
  assert.equal(a.currentLap, 1);
  assert.equal(a.isFinished, false);
  assert.equal(a.drsGranted, false);
});

test('a third car arriving in the passing lane changes the decision even outside immediate overlap', () => {
  const front = pose(10, 0, 42);
  const fast = pose(969, 3.3, 67);
  assert.ok(plan([front]).target > 3);
  assert.ok(plan([front, fast]).target < -3);
  assert.ok(plan([fast, front]).target < -3);
  assert.equal(plan([front, fast, pose(969, -3.3, 67)]).state, 'yield');
});

test('overlapping wakes saturate and moving out of the tow leaves wider turbulence', () => {
  const flow = new Airflow(),
    me = pose(100, 0, 77),
    lead = pose(120, 1.8, 73);
  flow.add(me, lead, 1000);
  const tow = flow.drag;
  assert.ok(tow > 0 && flow.turbulence > tow);
  flow.add(me, pose(139, 0, 80), 1000);
  assert.ok(flow.drag > tow && flow.turbulence < 1);
  flow.reset();
  flow.add(me, lead, 1000, true);
  assert.ok(flow.drag < tow);
  lead.lateral = 5;
  assert.ok(wakeBehind(me, lead, 1000) > tow);
  lead.tangent = Math.PI / 2;
  assert.ok(wakeBehind(me, lead, 1000) < 0.001);
});

test('a driver waits for crossing traffic after a spin and resumes once the path is clear', () => {
  const a = driver();
  a.hasReactedToLights = true;
  a.recoveryPhase = 'turn_in';
  a.recoveryTimer = 1;
  const crossing = new Vector3(a.gridStartX + 3, 0, a.gridStartZ - 20);
  a.update(dt, crossing, 108, [a], particles, true, false, 0);
  assert.equal(a.currentInputs.throttle, 0);
  assert.equal(a.recoveryTimer, 1);
  for (let i = 0; i < 60; i++) a.update(dt, far, 0, [a], particles, true);
  assert.ok(a.speedMs > 0);
});

test('a stint adapts to wear without learning from a partial out lap', () => {
  const s = new StintStrategy(true);
  assert.equal(s.select(2, 'medium', false), 'soft');
  assert.equal(s.select(10, 'medium', true), 'hard');
  assert.equal(s.select(10, 'hard', true), 'medium');
  const before = s.mediumWear;
  s.finishLap(18, 'medium', false);
  assert.ok(s.mediumWear > before);
  const after = s.mediumWear;
  s.service();
  s.finishLap(0.2, 'medium', false);
  assert.equal(s.mediumWear, after);
});

test('the team staggers planned stops and prioritizes a puncture, without delaying two emergencies', () => {
  const a = driver(2),
    b = driver(3);
  a.currentLap = b.currentLap = 4;
  a.plannedPitLaps = [4];
  b.plannedPitLaps = [4];
  coordinateStops(a, b, 1.5);
  assert.deepEqual(b.plannedPitLaps, [5]);
  b.plannedPitLaps = [4];
  b.physics.isPunctured[0] = true;
  coordinateStops(a, b, 1.5);
  assert.deepEqual(a.plannedPitLaps, [5]);
  a.plannedPitLaps = [4];
  a.damage.suspensionLeft = 22;
  coordinateStops(a, b, 1.5);
  assert.deepEqual(a.plannedPitLaps, [4]);
  assert.deepEqual(b.plannedPitLaps, [4]);
});

test('minor aero damage, suspension failure and terminal damage require distinct responses', () => {
  const d = driver().damage;
  const base = serviceTime(d, true, 2);
  assert.equal(damageUrgency(d, false), 'normal');
  d.endplateLeftDetached = true;
  assert.equal(damageUrgency(d, false), 'repair');
  const wing = serviceTime(d, true, 2);
  assert.ok(wing > base);
  d.suspensionCamberFR = 0.16;
  assert.equal(damageUrgency(d, false), 'urgent');
  assert.ok(serviceTime(d, true, 2) > wing);
  assert.equal(serviceTime(d, false, 2), 10);
  d.isTotaled = true;
  assert.equal(damageUrgency(d, true), 'retire');
});

test('photo finish uses substep crossings instead of array order', () => {
  const [m, p] = grid(2, 9);
  const a = m.aiCars[0];
  a.currentLap = 9;
  a.currentSector = 4;
  a.hasReactedToLights = true;
  a.physics.reset(-10.08, -132, Math.PI / 2);
  a.physics.speed = 50;
  a.physics.gear = 5;
  p.prevPosition.x = -10.3;
  p.position.x = -9.96;
  p.position.z = -128;
  m.update(dt, p, 10, 0, 0, null, false, particles);
  assert.equal(m.raceWinner?.id, a.team.id);
  assert.ok(m.leaderboard[0].totalRaceTime < m.leaderboard[1].totalRaceTime);
  assert.equal(crossingTime(1, 0.01, 0, -200, 20), 1);
});

test('a backmarker crossing just before the leader in the same step still has to take the flag', () => {
  const [m, p] = grid(2, 9);
  const a = m.aiCars[0];
  a.currentLap = 9;
  a.currentSector = 4;
  a.hasReactedToLights = true;
  a.physics.reset(-10.32, -132, Math.PI / 2);
  a.physics.speed = 50;
  a.physics.gear = 5;
  p.prevPosition.x = -10.02;
  p.position.x = -9.6;
  m.update(dt, p, 8, 0, 0, null, false, particles);
  assert.equal(a.isFinished, true);
  assert.equal(m.playerDone, false);
  m.update(dt, p, 9, 0, 0, null, false, particles);
  assert.ok(m.isRaceFinished);
  assert.equal(m.leaderboard[1].currentLap, 8);
});

test('retirements retain distance order and a completed championship cannot be scored twice', () => {
  const a = new RaceResult(),
    b = new RaceResult();
  a.record(3, 10, false, true, 0, 2300);
  b.record(5, 20, false, true, 0, 4400);
  assert.ok(compareRaceResults({ result: a, score: 0 }, { result: b, score: 0 }) > 0);
  const row = { ...driver().getLeaderboardData(1, '', ''), id: 'player', isPlayer: true, isFinished: true };
  const season = scoreRound(
    {
      currentRound: 5,
      totalRounds: 5,
      standings: [],
      teamObjective: { description: '', targetPosition: 2, achieved: false },
    },
    [row]
  );
  assert.equal(season.completed, true);
  assert.equal(season.standings[0].points, 25);
  assert.equal(scoreRound(season, [row]), season);
});

test('repeated result telemetry does not advance the championship or award points again', () => {
  const [m, p] = grid(2, 9);
  m.aiCars[0].currentLap = 10;
  m.update(dt, p, 10, 0, 0, null, false, particles);
  const once = scoreRound(
    {
      currentRound: 1,
      totalRounds: 5,
      standings: [],
      teamObjective: { description: '', targetPosition: 2, achieved: false },
    },
    m.leaderboard
  );
  assert.equal(once.currentRound, 2);
  assert.equal(scoreRound(once, m.leaderboard), once);
  assert.equal(scoreRound(once, JSON.parse(JSON.stringify(m.leaderboard))), once);
  m.startRace(p);
  m.onLightsOut();
  m.aiCars[0].currentLap = 10;
  m.update(dt, p, 10, 0, 0, null, false, particles);
  const twice = scoreRound(once, m.leaderboard);
  assert.equal(twice.currentRound, 3);
  assert.equal(twice.standings[0].points, 50);
});

test('a short opening between accelerating cars is not enough runway from a slow pit exit', () => {
  const a = driver(9);
  a.hasReactedToLights = true;
  a.isInPitLane = a.hasServicedInBox = true;
  a.physics.reset(68, -120, Math.PI / 2);
  a.physics.speed = 9;
  const passing = new Vector3(-17, 0, -124.7);
  for (let i = 0; i < 120 * 6 && a.isInPitLane; i++) {
    const speed = Math.min(65, 56 + i * dt * 8);
    passing.x += speed * dt;
    a.update(dt, passing, speed * 3.6, [a], particles, true, false, Math.PI / 2);
    if (Math.abs(passing.x - a.position.x) < 6) assert.ok(a.position.z - passing.z > 3);
  }
  assert.equal(a.isInPitLane, false);
  assert.ok(a.position.x < 93);
});
