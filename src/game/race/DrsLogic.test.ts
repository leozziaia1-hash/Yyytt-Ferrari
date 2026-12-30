import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleTrack } from '../circuits/barcelona/BarcelonaLayout';
import { evaluatePlayerDrsState, isInsideDrsZone, toggleManualDrsInput } from './DrsLogic';

const baseInput = {
  drsZones: [],
  brake: 0,
  inputDrs: false,
  hasAnyPuncture: false,
  drsFlapBroken: false,
  rearWingLeftDetached: false,
  rearWingRightDetached: false,
  isTotaled: false,
  isInPitStop: false,
  isManagedPitSequence: false,
  isControlsLocked: false,
};

test('evaluatePlayerDrsState keeps DRS available when circuit has no DRS zones and car is healthy', () => {
  const res = evaluatePlayerDrsState({ ...baseInput, inputDrs: true });
  assert.equal(res.isDrsAvailable, true);
  assert.equal(res.isDrsOpen, true);
  assert.equal(res.shouldClearInputDrs, false);
});

test('evaluatePlayerDrsState closes DRS when braking while keeping DRS available', () => {
  const res = evaluatePlayerDrsState({ ...baseInput, inputDrs: true, brake: 0.4 });
  assert.equal(res.isDrsAvailable, true);
  assert.equal(res.isDrsOpen, false);
  assert.equal(res.shouldClearInputDrs, true);
});

test('evaluatePlayerDrsState disables DRS on wing damage, puncture, pit stop, or locked controls', () => {
  const blockingCases = [
    { hasAnyPuncture: true },
    { hasBrokenSuspension: true },
    { drsFlapBroken: true },
    { rearWingLeftDetached: true },
    { rearWingRightDetached: true },
    { isTotaled: true },
    { isInPitStop: true },
    { isManagedPitSequence: true },
    { isControlsLocked: true },
  ];

  for (const override of blockingCases) {
    const res = evaluatePlayerDrsState({ ...baseInput, inputDrs: true, ...override });
    assert.equal(res.isDrsAvailable, false, `Expected isDrsAvailable=false for ${JSON.stringify(override)}`);
    assert.equal(res.isDrsOpen, false);
    assert.equal(res.shouldClearInputDrs, true);
  }
});

test('toggleManualDrsInput toggles open/closed when available and not braking', () => {
  const openRes = toggleManualDrsInput(false, true, 0);
  assert.deepEqual(openRes, { nextInputDrs: true, isDrsOpen: true });

  const closeRes = toggleManualDrsInput(true, true, 0);
  assert.deepEqual(closeRes, { nextInputDrs: false, isDrsOpen: false });
});

test('toggleManualDrsInput refuses activation when unavailable or braking', () => {
  assert.deepEqual(toggleManualDrsInput(false, false, 0), { nextInputDrs: false, isDrsOpen: false });
  assert.deepEqual(toggleManualDrsInput(false, true, 0.5), { nextInputDrs: false, isDrsOpen: false });
});

const zones = [
  { id: '1', name: 'Recta trasera', detectionDistance: 2900, startDistance: 3000, endDistance: 3350 },
  { id: '2', name: 'Recta de meta', detectionDistance: 4200, startDistance: 4420, endDistance: 700 },
];

function barcelonaDrs(s: number, lateral = 0, brake = 0) {
  const p = sampleTrack(s);
  return evaluatePlayerDrsState({
    ...baseInput, circuitId: 'barcelona_catalunya', drsZones: zones, inputDrs: true, brake,
    carX: p.x - p.dz * lateral, carZ: p.z + p.dx * lateral,
  });
}

test('Barcelona DRS opens only inside the designated zones and remains open across the line', () => {
  for (const s of [3100, 4450, 4656, 0, 250, 699]) {
    assert.equal(barcelonaDrs(s).isDrsOpen, true, 'distance ' + s);
  }
  for (const s of [701, 900, 2999, 3351, 4419]) {
    const result = barcelonaDrs(s);
    assert.equal(result.isDrsAvailable, false);
    assert.equal(result.isDrsOpen, false);
    assert.equal(result.shouldClearInputDrs, true);
  }
  assert.equal(isInsideDrsZone(3000, zones), true);
  assert.equal(isInsideDrsZone(3350, zones), false);
  assert.equal(isInsideDrsZone(4420, zones), true);
  assert.equal(isInsideDrsZone(700, zones), false);
});

test('Barcelona DRS closes in the pit lane, off track and on braking', () => {
  assert.equal(barcelonaDrs(25, 14.5).isDrsOpen, false);
  assert.equal(barcelonaDrs(25, -9.1).isDrsOpen, false);
  assert.equal(barcelonaDrs(25, 9).isDrsOpen, true);
  assert.equal(barcelonaDrs(25, 0, 0.5).isDrsOpen, false);
  const input = { ...baseInput, inputDrs: true, drsZones: zones };
  assert.equal(evaluatePlayerDrsState({ ...input, circuitId: 'barcelona_catalunya' }).isDrsAvailable, false);
  assert.equal(evaluatePlayerDrsState({ ...input, circuitId: 'square_apex' }).isDrsOpen, true);
});
