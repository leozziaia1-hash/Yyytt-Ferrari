import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MIN_CAR_CLEARANCE_M,
  MIN_CREW_SPACING_M,
  PIT_CREW_LOCAL_SLOTS,
  SPARE_WHEEL_LOCAL,
  buildPitBoxFrame,
  computeCrewSlotWorld,
  computePitApproachStep,
  computeSafePelvisY,
  computeScramblePathLocal,
  computeTrackBFreshRestLocal,
  evalCubicBezier2D,
  evalScramblePathLocal,
  evaluatePitEntryGate,
  localToWorld,
  minDistanceToCarEnvelope,
  solveAnalyticalTwoBoneArm,
} from './PitBoxLayoutMath.ts';
import { computeSteppingGaitPose } from './CrewSkinningMath.ts';

function dist2D(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

describe('PitBoxLayoutMath — Unified Car-Local Frame & Anti-Clipping', () => {
  it('matches CarModel right-handed wheel side basis on Circuit 1 and Singapore', () => {
    const c1 = buildPitBoxFrame({ x: -22.0, y: 0, z: -110.5 }, Math.PI / 2);
    const c1FL = computeCrewSlotWorld(c1, 'tyre_tech_fl');
    const c1FR = computeCrewSlotWorld(c1, 'tyre_tech_fr');
    // On Circuit 1 (yaw = PI/2), +Z is -X_local (FL side) and -Z is +X_local (FR side)
    assert.ok(c1FL.servicePos.z > c1.origin.z, 'Circuit 1 FL must stand on +Z side');
    assert.ok(c1FR.servicePos.z < c1.origin.z, 'Circuit 1 FR must stand on -Z side');

    const sg = buildPitBoxFrame({ x: 704.71, y: 0, z: -110.65 }, -2.996);
    const sgFL = computeCrewSlotWorld(sg, 'tyre_tech_fl');
    const sgFR = computeCrewSlotWorld(sg, 'tyre_tech_fr');
    // Wheel 0 (FL) in CarModel is local (-0.845, 0.357, +1.80)
    const sgWheelFLWorld = localToWorld(sg, 1.80, 0.845, 0.357);
    const sgWheelFRWorld = localToWorld(sg, 1.80, -0.845, 0.357);
    assert.ok(
      dist2D(sgFL.servicePos, sgWheelFLWorld) < dist2D(sgFL.servicePos, sgWheelFRWorld),
      'Singapore FL tech must stand beside FL wheel, not mirrored FR wheel'
    );
    assert.ok(
      dist2D(sgFR.servicePos, sgWheelFRWorld) < dist2D(sgFR.servicePos, sgWheelFLWorld),
      'Singapore FR tech must stand beside FR wheel, not mirrored FL wheel'
    );
    // Verify FL tech faces TOWARD the FL wheel (dot product > 0.95)
    const faceDir = { x: Math.sin(sgFL.baseRotY), z: Math.cos(sgFL.baseRotY) };
    const toWheel = {
      x: sgWheelFLWorld.x - sgFL.servicePos.x,
      z: sgWheelFLWorld.z - sgFL.servicePos.z,
    };
    const len = Math.hypot(toWheel.x, toWheel.z);
    const dot = (faceDir.x * toWheel.x + faceDir.z * toWheel.z) / len;
    assert.ok(dot > 0.99, `Singapore FL tech must face wheel center, got dot=${dot}`);
  });

  it('keeps every crew standby, service, exit, and floorRest position outside the car envelope', () => {
    for (const slot of PIT_CREW_LOCAL_SLOTS) {
      for (const [label, pt] of [
        ['standby', slot.standbyLocal],
        ['service', slot.serviceLocal],
        ['exit', slot.exitLocal],
      ] as const) {
        const d = minDistanceToCarEnvelope(pt);
        assert.ok(
          d >= MIN_CAR_CLEARANCE_M,
          `${slot.role}.${label} too close to car envelope: ${d.toFixed(3)}m < ${MIN_CAR_CLEARANCE_M}m`
        );
      }
      if (slot.floorRestLocal) {
        const d = minDistanceToCarEnvelope(slot.floorRestLocal);
        assert.ok(
          d >= 0.45,
          `${slot.role}.floorRest too close to car envelope: ${d.toFixed(3)}m`
        );
      }
    }
    for (let i = 0; i < SPARE_WHEEL_LOCAL.length; i++) {
      const d = minDistanceToCarEnvelope(SPARE_WHEEL_LOCAL[i]);
      assert.ok(d >= 0.45, `spareWheel[${i}] too close to car: ${d.toFixed(3)}m`);
    }
  });

  it('guarantees zero inter-mechanic overlap in standby, service, and exit across both circuits', () => {
    const frames = [
      buildPitBoxFrame({ x: -22.0, y: 0, z: -110.5 }, Math.PI / 2),
      buildPitBoxFrame({ x: 704.71, y: 0, z: -110.65 }, -2.996),
    ];

    for (const frame of frames) {
      const worlds = PIT_CREW_LOCAL_SLOTS.map((s) => computeCrewSlotWorld(frame, s.role));
      for (const state of ['standbyPos', 'servicePos', 'exitPos'] as const) {
        for (let i = 0; i < worlds.length; i++) {
          for (let j = i + 1; j < worlds.length; j++) {
            const d = dist2D(worlds[i][state], worlds[j][state]);
            assert.ok(
              d >= MIN_CREW_SPACING_M,
              `Overlap ${worlds[i].role} vs ${worlds[j].role} at ${state}: ${d.toFixed(3)}m < ${MIN_CREW_SPACING_M}m`
            );
          }
        }
      }
    }
  });

  it('routes all Track-B unprepared scramble paths cleanly around the car envelope', () => {
    for (let wheelIdx = 0; wheelIdx < 4; wheelIdx++) {
      const [p0, p1, p2, p3] = computeScramblePathLocal(wheelIdx);
      for (let s = 0; s <= 40; s++) {
        const pt = evalCubicBezier2D(p0, p1, p2, p3, s / 40);
        const d = minDistanceToCarEnvelope(pt);
        assert.ok(
          d >= 0.35,
          `Scramble path wheel ${wheelIdx} at t=${(s / 40).toFixed(2)} clipped car: d=${d.toFixed(3)}m`
        );

        const polySample = evalScramblePathLocal(wheelIdx, s / 40);
        const dPoly = minDistanceToCarEnvelope(polySample);
        assert.ok(
          dPoly >= 0.65,
          `Scramble polyline wheel ${wheelIdx} at t=${(s / 40).toFixed(2)} too close to car: d=${dPoly.toFixed(3)}m`
        );
      }
    }
  });

  it('computes ground-safe pelvis height without burying unsegmented GLB mechanics', () => {
    // Unsegmented GLB cannot crouch below 0.06m drop
    const unsegmented = computeSafePelvisY(0.95, 0.30, false);
    assert.ok(Math.abs(unsegmented - 0.89) < 1e-6, `Expected ~0.89, got ${unsegmented}`);
    // Segmented rig unlocks deeper crouch while staying safely above ground
    const segmented = computeSafePelvisY(0.95, 0.30, true);
    assert.ok(Math.abs(segmented - 0.65) < 1e-6, `Expected 0.65, got ${segmented}`);
    // Invalid base falls back gracefully to 0.92
    assert.ok(computeSafePelvisY(NaN, 0.0, false) === 0.92);
  });

  it('solves orthonormal two-bone arm IK accurately with consistent left/right bend', () => {
    const l1 = 0.30;
    const l2 = 0.30;
    const shoulderL = { x: 0.22, y: 1.40, z: 0.0 };
    const targetL = { x: 0.12, y: 1.18, z: 0.44 };
    const poleL = { x: 0.85, y: -0.2, z: -0.3 };

    const solL = solveAnalyticalTwoBoneArm(shoulderL, targetL, poleL, l1, l2);
    const handL = {
      x: solL.elbowPos.x + solL.forearmDir.x * l2,
      y: solL.elbowPos.y + solL.forearmDir.y * l2,
      z: solL.elbowPos.z + solL.forearmDir.z * l2,
    };
    assert.ok(
      Math.hypot(handL.x - targetL.x, handL.y - targetL.y, handL.z - targetL.z) < 0.002,
      'Left hand must reach target accurately'
    );
    assert.ok(solL.elbowPos.x > shoulderL.x, 'Left elbow must bend outward toward +X pole');

    // Mirror to right arm
    const shoulderR = { x: -0.22, y: 1.40, z: 0.0 };
    const targetR = { x: -0.12, y: 1.18, z: 0.44 };
    const poleR = { x: -0.85, y: -0.2, z: -0.3 };
    const solR = solveAnalyticalTwoBoneArm(shoulderR, targetR, poleR, l1, l2);
    const handR = {
      x: solR.elbowPos.x + solR.forearmDir.x * l2,
      y: solR.elbowPos.y + solR.forearmDir.y * l2,
      z: solR.elbowPos.z + solR.forearmDir.z * l2,
    };
    assert.ok(
      Math.hypot(handR.x - targetR.x, handR.y - targetR.y, handR.z - targetR.z) < 0.002,
      'Right hand must reach target accurately'
    );
    assert.ok(solR.elbowPos.x < shoulderR.x, 'Right elbow must bend outward toward -X pole');
    assert.ok(Math.abs(solL.elbowBend - solR.elbowBend) < 1e-6, 'Mirrored arms must share identical bend angle');
  });
});

describe('PitBoxLayoutMath — Tire Spacing, Pit Line Gate & Monotonic Stop', () => {
  it('keeps Track A spares and Track B drop-offs strictly separated from floorRest dismounted wheels', () => {
    for (let wi = 0; wi < 4; wi++) {
      const slot = PIT_CREW_LOCAL_SLOTS.find((s) => s.role.startsWith('tyre_tech_') && s.wheelIndex === wi);
      assert.ok(slot?.floorRestLocal, `floorRestLocal missing for wheel ${wi}`);
      const floor = slot!.floorRestLocal!;
      const spare = SPARE_WHEEL_LOCAL[wi];
      const trackB = computeTrackBFreshRestLocal(wi);
      const dA = Math.hypot(spare.fwd - floor.fwd, spare.latL - floor.latL);
      const dB = Math.hypot(trackB.fwd - floor.fwd, trackB.latL - floor.latL);
      assert.ok(dA >= 0.72, `Wheel ${wi} spare vs floorRest overlap: ${dA.toFixed(3)}m`);
      assert.ok(dB >= 0.72, `Wheel ${wi} Track B fresh vs floorRest overlap: ${dB.toFixed(3)}m`);
    }
  });

  it('produces alternating left/right leg stepping swing while walking and settles grounded at endpoints', () => {
    const startL = computeSteppingGaitPose(0.44, 0.44, 0.15, 0, 2, false);
    const midL = computeSteppingGaitPose(0.44, 0.44, 0.15, 0.25, 2, false);
    const midR = computeSteppingGaitPose(0.44, 0.44, 0.15, 0.25, 2, true);
    const endL = computeSteppingGaitPose(0.44, 0.44, 0.15, 1, 2, false);

    assert.equal(startL.pelvisDropOffset, 0);
    assert.equal(endL.pelvisDropOffset, 0);
    assert.notEqual(midL.hipPitch, midR.hipPitch);
    assert.ok(midL.pelvisDropOffset > 0);
  });

  it('triggers pit entry strictly on the visual entry line on Circuit 1, Speedway, and Singapore', () => {
    const c1 = buildPitBoxFrame({ x: -22.0, y: 0, z: -110.5 }, Math.PI / 2);
    // Just 0.2m BEFORE x = -54.0 inside pit funnel: must NOT trigger limiter or animation
    const beforeC1 = evaluatePitEntryGate(
      'square_circuit',
      c1,
      { x: -55.0, z: -114.5 },
      { x: -54.2, z: -114.5 },
      Math.PI / 2,
      50.0
    );
    assert.equal(beforeC1.shouldTriggerAutopilot, false);
    assert.equal(beforeC1.isInPitLaneAfterEntryLine, false);

    // Exactly crossing x = -54.0 even at 180 km/h (50 m/s): MUST trigger immediately
    const onC1 = evaluatePitEntryGate(
      'speedway_gp',
      c1,
      { x: -54.2, z: -114.5 },
      { x: -53.95, z: -114.5 },
      Math.PI / 2,
      50.0
    );
    assert.equal(onC1.shouldTriggerAutopilot, true);
    assert.equal(onC1.isInPitLaneAfterEntryLine, true);

    // Past pit box exiting pit lane: limiter remains on, autopilot does NOT retrigger
    const exitingC1 = evaluatePitEntryGate(
      'square_circuit',
      c1,
      { x: -21.0, z: -110.5 },
      { x: -20.5, z: -110.5 },
      Math.PI / 2,
      16.0
    );
    assert.equal(exitingC1.shouldTriggerAutopilot, false);
    assert.equal(exitingC1.isInPitLaneAfterEntryLine, true);

    // Wrong-way reverse in pit lane must NOT trigger autopilot
    const reverseC1 = evaluatePitEntryGate(
      'square_circuit',
      c1,
      { x: -45.0, z: -114.5 },
      { x: -45.2, z: -114.5 },
      -Math.PI / 2,
      12.0
    );
    assert.equal(reverseC1.shouldTriggerAutopilot, false);

    // Singapore "PIT 60" line at fwdFromBox = -65.0
    const sg = buildPitBoxFrame({ x: 704.71, y: 0, z: -110.65 }, -2.996);
    const sgBefore = evaluatePitEntryGate(
      'singapore_marina',
      sg,
      localToWorld(sg, -67.0, 2.0),
      localToWorld(sg, -65.2, 2.0),
      -2.996,
      45.0
    );
    assert.equal(sgBefore.shouldTriggerAutopilot, false);
    const sgCross = evaluatePitEntryGate(
      'singapore_marina',
      sg,
      localToWorld(sg, -65.2, 2.0),
      localToWorld(sg, -64.9, 2.0),
      -2.996,
      45.0
    );
    assert.equal(sgCross.shouldTriggerAutopilot, true);
  });

  it('converges monotonically to stop at pitBoxPosition from high speed without ever cruising away at 60 km/h', () => {
    const c1 = buildPitBoxFrame({ x: -22.0, y: 0, z: -110.5 }, Math.PI / 2);
    // Simulate coarse 50ms steps entering at 45 m/s with lateral offset
    let pos = { x: -54.0, z: -116.0 };
    let speed = 45.0;
    const dt = 0.05;
    let stopped = false;

    for (let step = 0; step < 200; step++) {
      const app = computePitApproachStep(c1, pos, speed, dt);
      speed = app.targetSpeed;
      if (app.shouldStop) {
        stopped = true;
        break;
      }
      const rawDX = speed * dt;
      const clampedDX = Math.min(rawDX, Math.max(0, c1.origin.x - pos.x));
      pos = {
        x: pos.x + clampedDX,
        z: pos.z + (c1.origin.z - pos.z) * 0.25,
      };
      assert.ok(pos.x <= c1.origin.x + 1e-6, `Overshot pitBox.x: ${pos.x}`);
    }
    assert.equal(stopped, true, 'Pit approach failed to stop cleanly inside box');
  });
});

