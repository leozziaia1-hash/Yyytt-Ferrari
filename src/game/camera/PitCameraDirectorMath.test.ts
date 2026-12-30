import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildPitBoxFrame } from '../pit/PitBoxLayoutMath';
import { computePitBroadcastShot } from './PitCameraDirectorMath';

describe('PitCameraDirectorMath — Car-Local Multi-Angle Pit Broadcast Shots', () => {
  const c1Frame = buildPitBoxFrame({ x: -22.0, y: 0, z: -110.5 }, Math.PI / 2);
  const rotatedFrame = buildPitBoxFrame({ x: 0, y: 0, z: 0 }, Math.PI / 4);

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

  it('maintains identical distance to the pit box when the pit box rotates', () => {
    const input = {
      phase: 'servicing',
      elapsedTime: 1.8,
      totalDuration: 3.2,
      carElevatedY: 0.2,
      needsFrontWingSwap: false,
      needsRearWingRepair: false,
    };
    const shotC1 = computePitBroadcastShot(c1Frame, input);
    const rotatedShot = computePitBroadcastShot(rotatedFrame, input);

    const distC1 = Math.hypot(
      shotC1.position.x - c1Frame.origin.x,
      shotC1.position.z - c1Frame.origin.z
    );
    const rotatedDistance = Math.hypot(
      rotatedShot.position.x - rotatedFrame.origin.x,
      rotatedShot.position.z - rotatedFrame.origin.z
    );
    assert.ok(Math.abs(distC1 - rotatedDistance) < 1e-4);
    // Always stays above tarmac and at a clean distance away from the car
    assert.ok(shotC1.position.y >= 1.4);
    assert.ok(distC1 >= 4.0);
  });
});

it('follows the wheel crew on scheduled and surprise stops and cuts to both damaged assemblies', () => {
  const frame = buildPitBoxFrame({x: 0, y: 0, z: 0}, 0);
  const shot = (time: number, prepared: boolean, repair = false) => {
    const duration = prepared ? 2.9 : 5.5;
    const service = repair ? 8 : duration;
    return computePitBroadcastShot(frame, {
      phase: 'servicing', elapsedTime: 1 + time * service, totalDuration: service + 1.6,
      carElevatedY: .2, tyreServiceDuration: duration, isPrepared: prepared,
      needsFrontWingSwap: repair, needsRearWingRepair: repair,
    });
  };
  assert.equal(shot(.36, true).id, 'wheel_detail');
  assert.equal(shot(.36, false).id, 'service_sweep');
  assert.equal(shot(.83, false).id, 'wheel_detail');
  assert.equal(shot(.24, true, true).id, 'wing_swap');
  assert.equal(shot(.53, true, true).id, 'drs_rear');
  assert.equal(shot(.7, true, true).id, 'wing_swap');
});
