import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { getCircuit } from '../circuits/CircuitRegistry';
import { gridSizes, type DriverLeaderboardEntry } from '../career/CareerTypes';
import { GRID_SECONDS, GridFlyover, podiumOrder } from './GridFlyover';
import { PilotModelBuilder } from '../pilot/PilotModelBuilder';
import { Podium } from './Podium';

for (const id of ['square_apex', 'barcelona_catalunya', 'monaco'] as const) {
  test(id + ' frames the complete grid from back row to pole, even on a portrait screen', () => {
    const circuit = getCircuit(id);
    const pole = circuit.gridSlots.player;
    for (const n of gridSizes) {
      const slots = [
        pole,
        ...Array.from({ length: n - 1 }, (_, i) => {
          const slot = i + 2;
          if (id === 'square_apex')
            return {
              x: -18 - Math.min(2, slot - 1) * 7.5 - Math.max(0, slot - 3) * 3.35,
              z: slot % 2 === 0 ? -132 : -128,
            };
          return circuit.gridSlots.ai(slot);
        }),
      ].map((p) => new T.Vector3(p.x, 0.35, p.z));
      const shot = new GridFlyover(slots[0], pole.yaw, slots.slice(1));
      for (const aspect of [9 / 19, 4 / 3, 19 / 9]) {
        const cam = shot.sample(0, aspect);
        cam.updateMatrixWorld();
        for (const slot of slots) {
          const q = slot.clone().project(cam);
          assert.ok(Math.max(Math.abs(q.x), Math.abs(q.y)) < 1 && q.z < 1, JSON.stringify({ n, aspect, q }));
        }
        const last = shot.sample(GRID_SECONDS, aspect);
        last.updateMatrixWorld();
        const screen = slots[0].clone().project(last);
        assert.ok(Math.hypot(screen.x, screen.y) < 0.001);
      }
    }
  });
}
const row = (position: number, retired = false, dsq = false) =>
  ({
    position,
    isFinished: !retired,
    retired,
    disqualified: dsq,
    teamName: 'Test',
    teamColorCss: '#aa4433',
    driverCode: 'ABC',
    driverNumber: '11',
  }) as DriverLeaderboardEntry;
test('the ceremony takes official places and never invents podium finishers', () => {
  const rows = [row(4, true), row(3), row(1), row(2), row(5)];
  assert.deepEqual(
    podiumOrder(rows).map((r) => r.position),
    [1, 2, 3]
  );
  assert.equal(rows[0].position, 4);
  assert.deepEqual(
    podiumOrder([row(1), row(2, true), row(3, false, true)]).map((r) => r.position),
    [1]
  );
  assert.equal(podiumOrder([row(1, true)]).length, 0);
});
test('podium is safe for a two-car finish, animates, and releases owned resources', (t) => {
  const canvas = {
    fillRect() {},
    fillText() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
  };
  t.mock.method(PilotModelBuilder, 'getSuitNormalMap', () => new T.Texture());
  t.mock.method(PilotModelBuilder, 'getFootShadowTexture', () => new T.Texture());
  const prior = globalThis.document;
  // Normal and contact maps are cached by the driver factory and shared with the walk.

  try {
    Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => canvas }) } });
    const stage = new Podium([row(1), row(2)], null);
    for (const t of [0, 1.8, 3, 7.8]) {
      stage.update(t, t < 2 ? 0.5 : 2);
      stage.scene.updateMatrixWorld(true);
      stage.scene.traverse((o) => assert.ok(o.matrixWorld.elements.every(Number.isFinite)));
      assert.equal(stage.scene.children.filter((c) => c.name === 'AnatomicalRacingPilot').length, 2);
    }
    stage.dispose();
    assert.equal(stage.scene.children.length, 0);
  } finally {
    if (prior) globalThis.document = prior;
    else Reflect.deleteProperty(globalThis, 'document');
  }
});
