import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BARRIER_MATERIAL_PROPS,
  CAR_COLLIDER_ZONES,
  classifyBarrierMaterial,
  computeRigidBodyImpulse,
  computeZoneDamageDelta,
  createEmptyImpulseResult,
  createEmptyZoneDamageDelta,
  localToWorldXZ,
} from './CollisionMath';

test('CAR_COLLIDER_ZONES covers 10 distinct F1 structural zones within realistic chassis dimensions', () => {
  assert.equal(CAR_COLLIDER_ZONES.length, 10);
  const ids = new Set(CAR_COLLIDER_ZONES.map((z) => z.id));
  assert.equal(ids.size, 10);

  const nose = CAR_COLLIDER_ZONES.find((z) => z.id === 'NOSE_TIP')!;
  const rear = CAR_COLLIDER_ZONES.find((z) => z.id === 'REAR_DIFFUSER_WING')!;
  assert.ok(nose.localFwd > 2.0);
  assert.ok(rear.localFwd < -1.8);
});

test('localToWorldXZ matches VehiclePhysics heading convention', () => {
  const out = { x: 0, z: 0 };
  // yaw = 0 -> forward = (0, 1), right = (1, 0)
  localToWorldXZ(10, 20, Math.sin(0), Math.cos(0), 2, 1, out);
  assert.equal(out.x, 11);
  assert.equal(out.z, 22);

  // yaw = PI/2 -> forward = (1, 0), right = (0, -1)
  localToWorldXZ(0, 0, Math.sin(Math.PI / 2), Math.cos(Math.PI / 2), 2, 1, out);
  assert.ok(Math.abs(out.x - 2) < 1e-9);
  assert.ok(Math.abs(out.z - -1) < 1e-9);
});

test('computeRigidBodyImpulse produces physically correct yaw torque signs for all corners', () => {
  const res = createEmptyImpulseResult();

  // Moving forward (+Z) at 20 m/s, yaw = 0. Front-right corner (rX=+0.8, rZ=+2.0) hits wall on right pushing LEFT (-X)
  const hitFR = computeRigidBodyImpulse(4, 20, 0, 0.8, 2.0, -1, 0, 1180, 1850, 'concrete_armco', res);
  assert.equal(hitFR, true);
  assert.ok(res.deltaVx < 0, 'Wall pushing left must decrease vx');
  assert.ok(res.deltaOmega < 0, 'Pushing front-right corner left must rotate nose left (negative yaw)');

  // Front-left corner (rX=-0.8, rZ=+2.0) hits wall on left pushing RIGHT (+X)
  const hitFL = computeRigidBodyImpulse(-4, 20, 0, -0.8, 2.0, 1, 0, 1180, 1850, 'concrete_armco', res);
  assert.equal(hitFL, true);
  assert.ok(res.deltaVx > 0, 'Wall pushing right must increase vx');
  assert.ok(res.deltaOmega > 0, 'Pushing front-left corner right must rotate nose right (positive yaw)');

  // Front-right corner pushed backward (-Z) twists nose clockwise toward +X (positive yaw)
  const hitHeadOnR = computeRigidBodyImpulse(0, 20, 0, 0.8, 2.0, 0, -1, 1180, 1850, 'concrete_armco', res);
  assert.equal(hitHeadOnR, true);
  assert.ok(res.deltaOmega > 0, 'Rearward impulse on front-right corner turns nose right');

  // Separating velocity produces zero impulse
  const noHit = computeRigidBodyImpulse(-5, 0, 0, 0.8, 2.0, -1, 0, 1180, 1850, 'concrete_armco', res);
  assert.equal(noHit, false);
  assert.equal(res.normalImpulse, 0);
});

test('barrier materials differentiate restitution, damage, and spark behavior', () => {
  assert.ok(BARRIER_MATERIAL_PROPS.tecpro.damageScale < BARRIER_MATERIAL_PROPS.concrete_armco.damageScale);
  assert.ok(BARRIER_MATERIAL_PROPS.tecpro.sparkScale < BARRIER_MATERIAL_PROPS.concrete_armco.sparkScale);
  assert.ok(BARRIER_MATERIAL_PROPS.tire_wall.restitution > BARRIER_MATERIAL_PROPS.concrete_armco.restitution);
  assert.ok(BARRIER_MATERIAL_PROPS.carbon_f1.debrisScale > BARRIER_MATERIAL_PROPS.tecpro.debrisScale);

  assert.equal(classifyBarrierMaterial({ type: 'tecpro' }), 'tecpro');
  assert.equal(classifyBarrierMaterial({ type: 'tree' }), 'wood_tree');
  assert.equal(classifyBarrierMaterial({ type: 'wall' }), 'concrete_armco');
  assert.equal(classifyBarrierMaterial({ type: 'wall', material: 'tire_wall' }), 'tire_wall');
});

test('computeZoneDamageDelta isolates structural damage to the struck zone', () => {
  const out = createEmptyZoneDamageDelta();

  computeZoneDamageDelta('WHEEL_FL', 60, 'concrete_armco', out);
  assert.ok(out.suspensionLeftDamage > 0);
  assert.equal(out.suspensionRightDamage, 0);
  assert.ok(out.camberFLAdd > 0);
  assert.equal(out.camberFRAdd, 0);
  assert.equal(out.detachEndplateL, true);
  assert.equal(out.detachEndplateR, false);

  computeZoneDamageDelta('FW_R', 50, 'concrete_armco', out);
  assert.ok(out.frontWingRightDamageAdd > 0);
  assert.equal(out.frontWingLeftDamageAdd, 0);
  assert.equal(out.detachFwMainR, true);
  assert.equal(out.detachFwMainL, false);

  computeZoneDamageDelta('REAR_DIFFUSER_WING', 55, 'concrete_armco', out);
  assert.ok(out.rearCrumpleAdd > 0);
  assert.equal(out.breakDrs, true);
  assert.equal(out.detachRearWingL, true);
  assert.equal(out.detachRearWingR, true);

  computeZoneDamageDelta('SIDEPOD_R', 45, 'carbon_f1', out);
  assert.ok(out.engineDamage > 0);
  assert.ok(out.suspensionRightDamage > 0);
  assert.equal(out.suspensionLeftDamage, 0);

  // Soft Tecpro causes strictly less damage than Armco at the exact same impact speed
  computeZoneDamageDelta('NOSE_TIP', 40, 'tecpro', out);
  const tecproDmg = out.overallDamage;
  computeZoneDamageDelta('NOSE_TIP', 40, 'concrete_armco', out);
  assert.ok(tecproDmg < out.overallDamage);
});
