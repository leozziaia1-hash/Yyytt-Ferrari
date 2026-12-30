import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pitSignal } from './BarcelonaPitDisplay';

test('Barcelona gantry stays red until the actual release signal', () => {
  const ready = { pitPhase: 'none', isBoxRequested: false };
  assert.equal(pitSignal(ready), '16');
  assert.equal(pitSignal({ ...ready, isBoxRequested: true }), 'BOX');
  assert.equal(pitSignal({ ...ready, pitPhase: 'entry_autopilot' }), 'BOX');
  for (const pitPhase of ['docking', 'jacks_up', 'servicing', 'jacks_down']) {
    assert.equal(pitSignal({ ...ready, pitPhase }), 'STOP');
  }
  assert.equal(pitSignal({ ...ready, isGreenLightExit: true }), 'GO');
  assert.equal(pitSignal({ ...ready, isGreenLightExit: true, isTotaled: true }), 'STOP');
});
