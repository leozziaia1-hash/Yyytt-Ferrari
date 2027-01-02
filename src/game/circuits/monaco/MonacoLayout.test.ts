import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { AVAILABLE_CIRCUITS, getCircuit } from '../CircuitRegistry';
import { isCircuitId, type ITrackWorld } from '../ICircuit';
import { computeMinimapPoint } from '../square/squareCircuitHelpers';
import { RaceLoopManager } from '../../race/RaceLoopManager';
import { TrackPose } from '../../ai/Racecraft';
import { SafetyCar } from '../../race/SafetyCar';
import { isInsideDrsZone } from '../../race/DrsLogic';
import { buildPitBoxFrame, evaluatePitEntryGate } from '../../pit/PitBoxLayoutMath';
import { portalCamera, streetCamera, tunnelShade } from './MonacoCamera';
import type { GameTelemetry } from '../../RacingGameEngine';
import { displayMessages } from './MonacoTiming';
import { monacoWalls } from './MonacoTrackBuilder';
import {
  LAP_LENGTH,
  sampleTrack,
  projectTrack,
  corners,
  roadAttitude,
  courseCarPit,
  exitAt,
  PIT_BRANCH_REMAINING,
} from './MonacoLayout';

const circuit = getCircuit('monaco');
test('Mónaco conserva ambos circuitos y la geometría cierra en la línea de meta', () => {
  assert.ok(isCircuitId('monaco'));
  assert.deepEqual(
    AVAILABLE_CIRCUITS.map((c) => c.id),
    ['square_apex', 'barcelona_catalunya', 'monaco']
  );
  assert.equal(circuit.totalLength, 3337);
  assert.equal(circuit.cornersCount, corners.length);
  assert.deepEqual(sampleTrack(-1), sampleTrack(LAP_LENGTH - 1));
  assert.deepEqual(sampleTrack(LAP_LENGTH), sampleTrack(0));
  let length = 0;
  for (let i = 0; i < LAP_LENGTH; i++) {
    const p = sampleTrack(i),
      q = sampleTrack(i + 1);
    length += Math.hypot(p.x - q.x, p.z - q.z);
    assert.ok(Math.abs(p.y - q.y) < 0.13);
    assert.ok(Math.hypot(q.dx - p.dx, q.dz - p.dz) < 0.15);
    for (const d of [0, p.halfWidth, -p.halfWidth]) {
      const projected = projectTrack(p.x - p.dz * d, p.z + p.dx * d);
      assert.ok(Math.abs(projected.s - i) < 0.01, 'calzada equivocada en ' + i);
      assert.ok(Math.abs(projected.lateral - d) < 0.01);
    }
    const pos = computeMinimapPoint(p.x, p.z, circuit.minimapConfig.bounds);
    assert.ok(pos.x > 10 && pos.x < 90 && pos.y > 10 && pos.y < 90);
  }
  assert.ok(Math.abs(length - LAP_LENGTH) < 0.25);
  const up = sampleTrack(542),
    down = sampleTrack(1375);
  assert.ok(roadAttitude(up.x, up.z, Math.atan2(up.dx, up.dz)).pitch < -0.06);
  assert.ok(roadAttitude(down.x, down.z, Math.atan2(down.dx, down.dz)).pitch > 0.05);
  assert.ok(sampleTrack(934).y > 40);
});

test('parrilla de 20 plazas, detección de sectores y paso por meta por ambas vías', () => {
  const grid = [
    circuit.gridSlots.player,
    ...Array.from({ length: 19 }, (_, i) => circuit.gridSlots.ai(i + 2)),
  ];
  for (const [i, p] of grid.entries()) {
    const a = projectTrack(p.x, p.z);
    assert.ok(Math.abs(a.d) < a.halfWidth - 1.6);
    for (const q of grid.slice(i + 1)) assert.ok(Math.hypot(p.x - q.x, p.z - q.z) > 8);
  }
  const clock = new RaceLoopManager(circuit),
    world = {} as ITrackWorld;
  function move(p: { x: number; z: number }) {
    return clock.updateLapProgress(p.x, p.z, world, 0.1);
  }
  assert.equal(move(sampleTrack(1)).lapCompleted, false);
  assert.equal(move(sampleTrack(2250)).newSector, 0);
  for (let lap = 1; lap <= 2; lap++) {
    for (const s of [1120, 2230, 2990]) move(sampleTrack(s));
    assert.equal(clock.currentSector, 3);
    assert.equal(move({ x: 1, z: -51 }).lapCompleted, false);
    const p = { x: 1, z: lap === 1 ? -130 : -104 };
    assert.equal(move(p).lapCompleted, true);
    assert.equal(move(p).lapCompleted, false);
    assert.equal(clock.lapCount, lap + 1);
  }
  assert.equal(isInsideDrsZone(3280, circuit.drsZones), true);
  assert.equal(isInsideDrsZone(135, circuit.drsZones), true);
  assert.equal(isInsideDrsZone(266, circuit.drsZones), false);
  assert.equal(isInsideDrsZone(1950, circuit.drsZones), false);
});

test('la calle de boxes y la retirada del Safety Car no atraviesan guardarraíles', () => {
  const walls = monacoWalls();
  function clearance(x: number, z: number) {
    for (const { p1, p2 } of walls) {
      if (!p1 || !p2 || x < Math.min(p1.x, p2.x) - 4 || x > Math.max(p1.x, p2.x) + 4) continue;
      const dx = p2.x - p1.x,
        dz = p2.z - p1.z;
      const t = Math.max(0, Math.min(1, ((x - p1.x) * dx + (z - p1.z) * dz) / (dx * dx + dz * dz)));
      assert.ok(Math.hypot(x - p1.x - t * dx, z - p1.z - t * dz) > 3.9, 'muro en ' + x + ', ' + z);
    }
  }
  for (let s = 0; s < LAP_LENGTH; s += 4) {
    const p = sampleTrack(s);
    clearance(p.x, p.z);
  }
  for (let x = 42; x <= 124; x++) clearance(x, exitAt(x));
  const frame = buildPitBoxFrame({ x: -22, y: 0, z: -110.5 }, Math.PI / 2);
  const gate = (z: number) =>
    evaluatePitEntryGate(circuit.id, frame, { x: -66, z }, { x: -64, z }, Math.PI / 2, 15);
  assert.ok(gate(-104).shouldTriggerAutopilot);
  assert.equal(gate(-130).shouldTriggerAutopilot, false);
  const sc = new SafetyCar(),
    pose = new TrackPose();
  sc.report(0, -130, 102);
  let left = false,
    turned = false;
  for (let step = 0; step < 18000; step++) {
    sc.step(1 / 60, circuit, pose, 0, true, []);
    if (sc.pitOffset) {
      turned = true;
      assert.ok(sc.remaining < PIT_BRANCH_REMAINING);
      const p = courseCarPit(sc.remaining, sc.pitRun);
      if (step % 6 === 0) clearance(p.x, p.z);
      if (!sc.active) left = true;
      if (sc.pitRun === 40) break;
    }
  }
  assert.ok(turned && left);
  assert.equal(sc.pitRun, 40);
  assert.deepEqual(courseCarPit(0, 40), { x: 40, z: -111.5 });
});

test('la cámara se mantiene bajo los dos portales del túnel y recupera la exposición al salir', () => {
  const camera = new PerspectiveCamera();
  for (const s of [1669, 1670, 1800, 2129, 2131]) {
    const p = sampleTrack(s);
    camera.position.set(p.x, 7, p.z);
    streetCamera(camera, new Vector3(p.x, 0.35, p.z));
    assert.ok(camera.position.y <= 3.81);
    camera.position.set(p.x + 8, 15, p.z - 13);
    portalCamera(camera, new Vector3(p.x, 0.35, p.z), s);
    assert.ok(camera.position.y < 4.3);
    assert.ok(projectTrack(camera.position.x, camera.position.z).distance < 2);
  }
  assert.equal(tunnelShade(1556), 0);
  assert.equal(tunnelShade(1875), 1);
  assert.equal(tunnelShade(2207), 0);
});

test('los paneles físicos reflejan clasificación, aviso de boxes y retirada del Safety Car', () => {
  const t = {
    lapTime: 77.56,
    lapCount: 3,
    nextPitTireCompound: 'medium',
    pitPhase: 'none',
    careerLeaderboard: [
      { position: 1, driverCode: 'NOR', isPlayer: false },
      { position: 4, driverCode: 'LEC', isPlayer: true },
    ],
  } as GameTelemetry;
  const live = displayMessages(t);
  assert.equal(live.finish, 'P04   L3   1:17.5');
  assert.equal(live.pit, 'PIT   LEC');
  t.isBoxRequested = true;
  assert.equal(displayMessages(t).pit, 'BOX   MEDIUM');
  t.safety = { phase: 'in', remaining: 180, warning: '', gap: 20, cleanup: false };
  assert.equal(displayMessages(t).finish, 'SC   IN THIS LAP');
  t.safety.phase = 'green';
  t.pitPhase = 'released';
  assert.equal(displayMessages(t).finish, 'GREEN FLAG');
  assert.equal(displayMessages(t).pit, 'GO   MEDIUM');
});
