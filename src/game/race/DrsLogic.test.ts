import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePlayerDrsState, toggleManualDrsInput } from './DrsLogic';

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
