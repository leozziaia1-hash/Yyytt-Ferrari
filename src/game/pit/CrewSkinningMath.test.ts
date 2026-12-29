import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BONE_LEFT_ANKLE,
  BONE_LEFT_HIP,
  BONE_LEFT_KNEE,
  BONE_PELVIS,
  BONE_RIGHT_ANKLE,
  BONE_RIGHT_HIP,
  BONE_RIGHT_KNEE,
  BONE_TORSO,
  buildDefaultLowerBodyLayout,
  computeGroundedLegIK,
  computeRunningGaitPose,
  computeVertexSkinInfluence,
} from './CrewSkinningMath.ts';

function weightSum(w: readonly number[]): number {
  return w.reduce((acc, v) => acc + v, 0);
}

describe('CrewSkinningMath — Smooth Skinning & Foot-Pinned Lower Body Kinematics', () => {
  const layout = buildDefaultLowerBodyLayout(0.95);

  it('produces normalized weights summing to 1.0 across every GLB lower-body/torso part', () => {
    const parts = ['tripo_part_0', 'tripo_part_1', 'tripo_part_10', 'tripo_part_6', 'tripo_part_7'];
    for (const part of parts) {
      for (const y of [0.05, 0.12, 0.25, 0.50, 0.65, 0.90, 1.02, 1.35]) {
        for (const x of [-0.08, 0.0, 0.08, 0.16, 0.24]) {
          const inf = computeVertexSkinInfluence(part, x, y, layout);
          const sum = weightSum(inf.weights);
          assert.ok(
            Math.abs(sum - 1.0) < 1e-5,
            `${part} (${x},${y}) weights must sum to 1.0, got ${sum}`
          );
          for (const w of inf.weights) {
            assert.ok(w >= 0 && w <= 1.0001, `Weight out of bounds: ${w}`);
          }
        }
      }
    }
  });

  it('binds boots rigidly, bends legs cleanly, and isolates torso & left hip in tripo_part_0', () => {
    const bootL = computeVertexSkinInfluence('tripo_part_6', 0.28, 0.05, layout);
    assert.equal(bootL.indices[0], BONE_LEFT_ANKLE);
    assert.equal(bootL.weights[0], 1);

    const bootR = computeVertexSkinInfluence('tripo_part_7', -0.02, 0.05, layout);
    assert.equal(bootR.indices[0], BONE_RIGHT_ANKLE);
    assert.equal(bootR.weights[0], 1);

    const shinL = computeVertexSkinInfluence('tripo_part_1', 0.24, 0.30, layout);
    assert.equal(shinL.indices[0], BONE_LEFT_KNEE);
    assert.ok(shinL.weights[0] > 0.95, 'Mid left shin must follow left knee');

    const thighL = computeVertexSkinInfluence('tripo_part_1', 0.20, 0.72, layout);
    assert.equal(thighL.indices[0], BONE_LEFT_HIP);
    assert.ok(thighL.weights[0] > 0.95, 'Mid left thigh must follow left hip');

    const rightShin = computeVertexSkinInfluence('tripo_part_0', -0.02, 0.30, layout);
    assert.equal(rightShin.indices[0], BONE_RIGHT_KNEE);
    assert.ok(rightShin.weights[0] > 0.95, 'Mid right shin must follow right knee');

    const rightThigh = computeVertexSkinInfluence('tripo_part_0', -0.02, 0.72, layout);
    assert.equal(rightThigh.indices[0], BONE_RIGHT_HIP);
    assert.ok(rightThigh.weights[0] > 0.95, 'Mid right thigh must follow right hip');

    // Left hip vertex inside tripo_part_0 must NOT be pulled by right leg bone
    const leftHipInTorso = computeVertexSkinInfluence('tripo_part_0', 0.20, 0.88, layout);
    const rightHipIdx = leftHipInTorso.indices.indexOf(BONE_RIGHT_HIP);
    assert.ok(rightHipIdx === -1 || leftHipInTorso.weights[rightHipIdx] < 0.02);

    const upperChest = computeVertexSkinInfluence('tripo_part_0', 0.05, 1.35, layout);
    assert.equal(upperChest.indices[0], BONE_TORSO);
    assert.ok(upperChest.weights[0] > 0.99, 'Upper chest must follow torso bone');

    // Verify smooth hip flap blend between left hip and pelvis
    const flapMid = computeVertexSkinInfluence('tripo_part_10', 0.14, layout.hipY + 0.02, layout);
    assert.ok(flapMid.indices.includes(BONE_LEFT_HIP) && flapMid.indices.includes(BONE_PELVIS));
  });

  it('keeps boots strictly flat on the asphalt across full crouch depth', () => {
    const l1 = 0.41;
    const l2 = 0.39;
    for (const drop of [0.0, 0.08, 0.18, 0.26, 0.32]) {
      const ik = computeGroundedLegIK(l1, l2, drop);
      const soleAngle = ik.hipPitch + ik.kneePitch + ik.anklePitch;
      assert.ok(
        Math.abs(soleAngle) < 1e-6,
        `Boot sole must remain horizontal at drop=${drop}, got ${soleAngle}`
      );
      const ankleDrop = l1 * Math.cos(ik.hipPitch) + l2 * Math.cos(ik.hipPitch + ik.kneePitch);
      assert.ok(
        Math.abs(ankleDrop - ik.effectiveHipY) < 0.002,
        `Ankle height mismatch at drop=${drop}: ${ankleDrop} vs ${ik.effectiveHipY}`
      );
      assert.ok(ik.kneePitch >= 0, 'Knee must never hyperextend backwards');
    }
  });

  it('generates opposite-phase running stride kinematics for left and right legs', () => {
    const left = computeRunningGaitPose(Math.PI / 2, false, 1.0);
    const right = computeRunningGaitPose(Math.PI / 2, true, 1.0);
    assert.ok(left.hipPitch < right.hipPitch, 'Left leg swings forward when right extends back');
    assert.ok(left.kneePitch >= 0 && right.kneePitch >= 0, 'Running knees must bend anatomically');
    assert.ok(left.torsoPitch > 0.15, 'Sprinting torso must lean forward');
  });
});
