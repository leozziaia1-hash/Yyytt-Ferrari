import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  TARGET_MECHANIC_HEIGHT,
  computeCrouchTransform,
  computeModelNormalization,
  deriveAnatomicalAnchors,
} from './CrewModelRigMath';
import { solveAnalyticalTwoBoneArm } from './PitBoxLayoutMath';

test('normalizes raw GLB character to 1.80m tall grounded at Y=0 centered on spine', () => {
  const norm = computeModelNormalization({
    minX: -0.24,
    minY: 0.0,
    minZ: -0.11,
    maxX: 0.25,
    maxY: 1.0,
    maxZ: 0.13,
  });

  assert.ok(Math.abs(norm.scale - TARGET_MECHANIC_HEIGHT) < 1e-6);
  assert.ok(Math.abs(norm.offsetY) < 1e-6);
  assert.ok(Math.abs(norm.offsetX - -0.009) < 1e-5);
});

test('derives anatomical arm L1/L2 lengths and neck anchor from normalized tripo_part boxes', () => {
  const anchors = deriveAnatomicalAnchors({
    tripo_part_0: { minX: -0.16, minY: 0.09, minZ: -0.20, maxX: 0.32, maxY: 1.57, maxZ: 0.14 },
    tripo_part_2: { minX: -0.07, minY: 1.46, minZ: -0.16, maxX: 0.21, maxY: 1.80, maxZ: 0.17 },
    tripo_part_8: { minX: 0.25, minY: 1.07, minZ: -0.15, maxX: 0.43, maxY: 1.43, maxZ: 0.02 },
    tripo_part_5: { minX: 0.30, minY: 0.67, minZ: -0.14, maxX: 0.44, maxY: 1.10, maxZ: 0.05 },
    tripo_part_9: { minX: -0.28, minY: 1.07, minZ: -0.16, maxX: -0.10, maxY: 1.41, maxZ: 0.02 },
    tripo_part_3: { minX: -0.36, minY: 0.69, minZ: -0.15, maxX: -0.15, maxY: 1.11, maxZ: 0.04 },
    tripo_part_6: { minX: 0.22, minY: 0.00, minZ: -0.07, maxX: 0.41, maxY: 0.13, maxZ: 0.22 },
    tripo_part_7: { minX: -0.11, minY: 0.00, minZ: -0.16, maxX: 0.07, maxY: 0.13, maxZ: 0.13 },
  });

  assert.ok(anchors.leftArmL1 >= 0.24 && anchors.leftArmL1 <= 0.42);
  assert.ok(anchors.leftArmL2 >= 0.24 && anchors.leftArmL2 <= 0.44);
  assert.ok(anchors.neckY > 1.4 && anchors.neckY < 1.55);
  assert.ok(anchors.leftShoulder[0] > anchors.rightShoulder[0]);
  const upperLen = Math.hypot(...anchors.leftRestUpperDir);
  const foreLen = Math.hypot(...anchors.rightRestForeDir);
  assert.ok(Math.abs(upperLen - 1) < 1e-5);
  assert.ok(Math.abs(foreLen - 1) < 1e-5);
  assert.ok(anchors.leftRestUpperDir[1] < -0.8);
});

test('crouch transform keeps feet grounded while lowering upper body anchor cleanly', () => {
  const stand = computeCrouchTransform(0, 0.92);
  const crouch = computeCrouchTransform(0.9, 0.92);

  assert.equal(stand.pelvisOffsetY, 0);
  assert.ok(crouch.pelvisOffsetY < -0.15 && crouch.pelvisOffsetY >= -0.32);
  assert.ok(crouch.kneePitch > 0.5 && crouch.hipPitch < -0.3);
});

test('orthonormal rest-axis Two-Bone IK lands hand on target for diagonal GLB rest bones', () => {
  const l1 = 0.31;
  const l2 = 0.33;
  const restUpperDir = new THREE.Vector3(0.21, -0.96, 0.18).normalize();
  const restForeDir = new THREE.Vector3(0.10, -0.97, 0.22).normalize();

  const torso = new THREE.Group();
  torso.position.set(1.2, 0.72, -0.5);
  torso.rotation.set(0.22, -0.45, 0);
  const shoulder = new THREE.Group();
  shoulder.position.set(0.22, 0.42, 0.02);
  const elbow = new THREE.Group();
  elbow.position.copy(restUpperDir).multiplyScalar(l1);
  const hand = new THREE.Group();
  hand.position.copy(restForeDir).multiplyScalar(l2);
  elbow.add(hand);
  shoulder.add(elbow);
  torso.add(shoulder);
  torso.updateMatrixWorld(true);

  const yRest = restUpperDir.clone().negate();
  const refX = new THREE.Vector3(1, 0, 0);
  const xRest = refX.clone().addScaledVector(yRest, -refX.dot(yRest)).normalize();
  const zRest = new THREE.Vector3().crossVectors(xRest, yRest).normalize();
  const restBasisInv = new THREE.Quaternion()
    .setFromRotationMatrix(new THREE.Matrix4().makeBasis(xRest, yRest, zRest))
    .invert();

  const shoulderWorld = new THREE.Vector3();
  shoulder.getWorldPosition(shoulderWorld);
  const target = shoulderWorld.clone().add(new THREE.Vector3(-0.22, -0.14, 0.36));
  const torsoQuat = new THREE.Quaternion();
  torso.getWorldQuaternion(torsoQuat);
  const pole = new THREE.Vector3(0.85, -0.15, -0.35).applyQuaternion(torsoQuat);

  const sol = solveAnalyticalTwoBoneArm(shoulderWorld, target, pole, l1, l2);
  const xT = new THREE.Vector3(sol.planeNormal.x, sol.planeNormal.y, sol.planeNormal.z);
  const yT = new THREE.Vector3(-sol.upperDir.x, -sol.upperDir.y, -sol.upperDir.z);
  const zT = new THREE.Vector3().crossVectors(xT, yT).normalize();
  const qShoulderWorld = new THREE.Quaternion()
    .setFromRotationMatrix(new THREE.Matrix4().makeBasis(xT, yT, zT))
    .multiply(restBasisInv);

  shoulder.quaternion.copy(torsoQuat).invert().multiply(qShoulderWorld);
  const localFore = new THREE.Vector3(sol.forearmDir.x, sol.forearmDir.y, sol.forearmDir.z)
    .applyQuaternion(qShoulderWorld.clone().invert())
    .normalize();
  elbow.quaternion.setFromUnitVectors(restForeDir, localFore);

  torso.updateMatrixWorld(true);
  const actualHand = new THREE.Vector3();
  hand.getWorldPosition(actualHand);
  const err = actualHand.distanceTo(target);
  assert.ok(err < 0.002, `Expected GLB rest-axis hand error < 2mm, got ${(err * 1000).toFixed(2)}mm`);
});

