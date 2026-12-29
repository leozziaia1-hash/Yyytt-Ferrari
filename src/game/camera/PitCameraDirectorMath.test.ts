import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildPitBoxFrame } from '../pit/PitBoxLayoutMath';
import { computePitBroadcastShot } from './PitCameraDirectorMath';

describe('PitCameraDirectorMath — Car-Local Multi-Angle Pit Broadcast Shots', () => {
  const c1Frame = buildPitBoxFrame({ x: -22.0, y: 0, z: -110.5 }, Math.PI / 2);
  const sgFrame = buildPitBoxFrame({ x: 704.71, y: 0, z: -110.65 }, -2.996);

  it('frames docking, front wing swap, rear DRS calibration, sweep, and drop slam cleanly', () => {
    const dock = computePitBroadcastShot(c1Frame, {
      phase: 'docking',
      elapsedTime: 0.3,
      totalDuration: 3.4,
      carElevatedY: 0,
      needsFrontWingSwap: true,
      needsRearWingRepair: true,
    });
    assert.equal(dock.id, 'dock_front');

    const wing = computePitBroadcastShot(c1Frame, {
      phase: 'servicing',
      elapsedTime: 1.7,
      totalDuration: 3.4,
      carElevatedY: 0.2,
      needsFrontWingSwap: true,
      needsRearWingRepair: true,
    });
    assert.equal(wing.id, 'wing_swap');

    const drs = computePitBroadcastShot(c1Frame, {
      phase: 'servicing',
      elapsedTime: 2.4,
      totalDuration: 3.4,
      carElevatedY: 0.2,
      needsFrontWingSwap: false,
      needsRearWingRepair: true,
    });
    assert.equal(drs.id, 'drs_rear');

    const drop = computePitBroadcastShot(c1Frame, {
      phase: 'jacks_down',
      elapsedTime: 3.1,
      totalDuration: 3.4,
      carElevatedY: 0.08,
      needsFrontWingSwap: false,
      needsRearWingRepair: false,
    });
    assert.equal(drop.id, 'drop_slam');
  });

  it('maintains identical distance to the pit box on both Circuit 1 and Singapore Marina Bay', () => {
    const input = {
      phase: 'servicing',
      elapsedTime: 1.8,
      totalDuration: 3.2,
      carElevatedY: 0.2,
      needsFrontWingSwap: false,
      needsRearWingRepair: false,
    };
    const shotC1 = computePitBroadcastShot(c1Frame, input);
    const shotSG = computePitBroadcastShot(sgFrame, input);

    const distC1 = Math.hypot(
      shotC1.position.x - c1Frame.origin.x,
      shotC1.position.z - c1Frame.origin.z
    );
    const distSG = Math.hypot(
      shotSG.position.x - sgFrame.origin.x,
      shotSG.position.z - sgFrame.origin.z
    );
    assert.ok(Math.abs(distC1 - distSG) < 1e-4);
    // Always stays above tarmac and at a clean distance away from the car
    assert.ok(shotC1.position.y >= 1.4);
    assert.ok(distC1 >= 4.0);
  });
});
