import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APEXES,
  LAP_LENGTH,
  STEP,
  projectTrack,
  roadAttitude,
  sampleTrack,
  racingOffset,
} from './BarcelonaLayout';
import { BarcelonaCircuitConfig as circuit } from './BarcelonaCircuitConfig';
import { buildPitBoxFrame, evaluatePitEntryGate } from '../../pit/PitBoxLayoutMath';

test('Barcelona has a continuous 4657 m clockwise loop and 14 turns without the former chicane', () => {
  assert.equal(circuit.totalLength, 4657);
  assert.equal(circuit.cornersCount, 14);
  assert.equal(circuit.waypoints.length, 932);
  assert.deepEqual(sampleTrack(-10), sampleTrack(4647));
  assert.deepEqual(sampleTrack(0), sampleTrack(4657));
  let length = 0,
    rotation = 0;
  let prev = sampleTrack(0);
  for (let i = 1; i <= circuit.waypoints.length; i++) {
    const p = sampleTrack(i * STEP);
    length += Math.hypot(p.x - prev.x, p.z - prev.z);
    rotation += Math.atan2(p.dz * prev.dx - p.dx * prev.dz, p.dx * prev.dx + p.dz * prev.dz);
    assert.ok(p.left > p.halfWidth + 3 && p.right > p.halfWidth + 3);
    assert.ok(Math.abs(racingOffset(p.s)) < p.halfWidth);
    prev = p;
  }
  assert.ok(Math.abs(length - LAP_LENGTH) < 0.5);
  assert.ok(Math.abs(rotation - 2 * Math.PI) < 1e-6);
  const directions = APEXES.map((s) => {
    const a = sampleTrack(s - 16),
      b = sampleTrack(s + 16);
    return Math.sign(a.dx * b.dz - a.dz * b.dx);
  });
  assert.deepEqual(directions, [1, -1, 1, 1, -1, -1, -1, 1, 1, -1, -1, 1, 1, 1]);
});

test('World projection keeps the correct side, timing and height across the finish and the bends', () => {
  for (let s = 0; s < LAP_LENGTH; s += 4.5) {
    const p = sampleTrack(s);
    for (const width of [-5, 0, 5]) {
      const q = projectTrack(p.x - p.dz * width, p.z + p.dx * width);
      const err = Math.abs(q.s - s);
      assert.ok(Math.min(err, LAP_LENGTH - err) < 0.57);
      assert.ok(Math.abs(q.lateral - width) < 0.06);
      assert.ok(Math.abs(q.y - p.y) < 0.045);
    }
  }
  assert.ok(projectTrack(-0.5, -130).s > 4656);
  assert.ok(projectTrack(0.5, -130).s < 1);
});

test('Asphalt rises after T7, falls after T12 and stays level under the crew', () => {
  let min = Infinity,
    max = -Infinity;
  for (let s = 0; s < LAP_LENGTH; s++) {
    const p = sampleTrack(s);
    min = Math.min(min, p.y);
    max = Math.max(max, p.y);
    assert.ok(Math.abs(p.slope) < 0.07);
  }
  assert.ok(max - min > 29.5 && max - min < 30);
  for (const x of [-22, 22]) assert.equal(projectTrack(x, -110.5).y, 0);
  for (const s of [2710, 4150]) {
    const p = sampleTrack(s),
      yaw = Math.atan2(p.dx, p.dz);
    const a = roadAttitude(p.x, p.z, yaw);
    const b = roadAttitude(p.x, p.z, yaw + Math.PI);
    assert.ok(Math.abs(a.pitch + b.pitch) < 1e-6);
    assert.ok(Math.abs(a.roll) < 1e-6);
    assert.ok(s === 2710 ? a.pitch < -0.05 : a.pitch > 0.045);
  }
});

test('Timing requires every sector in sequence and accepts a finish through the pit lane', () => {
  for (const z of [-130, -115.5]) {
    let sector = 0;
    for (const s of [0, 800, 1710, 3415, 4115, 4600]) {
      const p = sampleTrack(s);
      const check = circuit.checkSectorProgress(p.x, p.z, sector);
      assert.equal(check.lapCompleted, false);
      sector = check.newSector;
    }
    assert.equal(sector, 3);
    assert.deepEqual(circuit.checkSectorProgress(0.3, z, sector), { newSector: 0, lapCompleted: true });
  }
  assert.equal(circuit.checkSectorProgress(1, -130, 1).lapCompleted, false);
});

test('Pit entry is separate from the racing surface and the starting slots do not overlap', () => {
  const frame = buildPitBoxFrame({ x: -22, y: 0, z: -110.5 }, Math.PI / 2);
  const gate = (z: number, speed = 14) =>
    evaluatePitEntryGate(circuit.id, frame, { x: -107, z }, { x: -105, z }, Math.PI / 2, speed);
  assert.equal(gate(-115.5).shouldTriggerAutopilot, true);
  assert.equal(gate(-115.5, -5).shouldTriggerAutopilot, false);
  assert.equal(gate(-121).shouldTriggerAutopilot, false);
  assert.equal(gate(-130).shouldTriggerAutopilot, false);
  for (const ai of [circuit.gridSlots.ai(1), circuit.gridSlots.ai(2)]) {
    assert.ok(circuit.gridSlots.player.x - ai.x >= 8);
  }
});

test('A dislodged braking board tumbles, rests against the local surface and resets for the next lap', async () => {
  const THREE = await import('three');
  const { BarcelonaBoards } = await import('./BarcelonaBoards');
  const course = new BarcelonaBoards(),
    group = new THREE.Group();
  course.addBrakingBoards(group, new THREE.MeshBasicMaterial());
  assert.equal(course.dynamicProps.length, 26);
  const board = course.dynamicProps[0];
  const before = board.position.clone();
  course.impartImpulseToProp(board, new THREE.Vector3(50, 0, 0), new THREE.Vector3(0.9, 0, -0.1));
  course.updateDynamicProps(1 / 120);
  assert.ok(board.position.y > before.y);
  for (let i = 0; i < 1200; i++) course.updateDynamicProps(1 / 120);
  assert.equal(board.isSleeping, true);
  assert.ok(board.position.distanceTo(before) > 2);
  assert.ok(Math.abs(board.position.y - projectTrack(board.position.x, board.position.z).y - 0.082) < 0.001);
  course.resetDynamicProps();
  assert.ok(board.mesh.position.equals(before));
});
