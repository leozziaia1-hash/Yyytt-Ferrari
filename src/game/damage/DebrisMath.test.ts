import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DETACHABLE_PART_SPECS,
  computeSupportHalfHeightFromQuat,
  evaluateDebrisWheelContact,
  stepRigidDebris,
  stepWingTetherWear,
} from './DebrisMath';

test('stepRigidDebris simulates gravity, bounce with sparks event, sliding friction, and sleep', () => {
  const body = {
    x: 0,
    y: 1.5,
    z: 0,
    vx: 14,
    vy: 2,
    vz: 0,
    angVx: 4,
    angVy: 2,
    angVz: -3,
    radius: 0.3,
    mass: 4.0,
    aeroArea: 0.6,
    isSleeping: false,
    restTimer: 0,
  };
  const ev = { bouncedOnGround: false, bounceSpeed: 0 };

  let sawBounce = false;
  for (let i = 0; i < 600; i++) {
    stepRigidDebris(body, 1 / 60, 0, ev);
    if (ev.bouncedOnGround) sawBounce = true;
    assert.ok(body.y >= body.radius * 0.55 - 1e-6, 'Debris must never sink through track surface');
    if (body.isSleeping) break;
  }

  assert.equal(sawBounce, true, 'Airborne wing piece should bounce on impact with asphalt');
  assert.equal(body.isSleeping, true, 'Settled debris should enter low-cost sleeping state');
  assert.ok(body.x > 3, 'Debris should travel forward with inherited velocity before stopping');
});

test('computeSupportHalfHeightFromQuat matches exact rotated box extreme Y corner for upright and flat wing panels', () => {
  const hx = 0.02;
  const hy = 0.18;
  const hz = 0.24;

  // Identity quaternion: vertical height equals hy
  const upright = computeSupportHalfHeightFromQuat(0, 0, 0, 1, hx, hy, hz);
  assert.ok(Math.abs(upright - hy) < 1e-6);

  // 90 deg rotation around Z aligns local X (thinnest 0.02m) with world Y+
  const s = Math.SQRT1_2;
  const flatZ = computeSupportHalfHeightFromQuat(0, 0, s, s, hx, hy, hz);
  assert.ok(Math.abs(flatZ - hx) < 1e-6, `Flat panel support (${flatZ}) should match thin axis (${hx})`);

  // 45 deg rotation around X: hy * cos(45) + hz * sin(45)
  const sin225 = Math.sin(Math.PI / 8);
  const cos225 = Math.cos(Math.PI / 8);
  const tilted = computeSupportHalfHeightFromQuat(sin225, 0, 0, cos225, hx, hy, hz);
  const expected = Math.SQRT1_2 * (hy + hz);
  assert.ok(Math.abs(tilted - expected) < 1e-5, `Tilted support (${tilted}) should match exact corner height (${expected})`);

  // Oriented settling in stepRigidDebris rests flush at supportHalfHeight
  const body = {
    x: 0,
    y: 0.8,
    z: 0,
    vx: 1.0,
    vy: 0,
    vz: 0,
    angVx: 0,
    angVy: 0,
    angVz: 0,
    radius: 0.25,
    mass: 1.1,
    aeroArea: 0.42,
    isSleeping: false,
    restTimer: 0,
  };
  const ev = { bouncedOnGround: false, bounceSpeed: 0 };
  for (let i = 0; i < 300; i++) {
    stepRigidDebris(body, 1 / 60, 0, ev, flatZ);
    if (body.isSleeping) break;
  }
  assert.equal(body.isSleeping, true);
  assert.ok(Math.abs(body.y - flatZ) < 1e-5, `Resting panel Y (${body.y}) must sit flush at thin support (${flatZ})`);
});

test('stepWingTetherWear degrades dragging front wing tether until it snaps cleanly', () => {
  let health = 1.0;
  let severedAtStep = -1;

  for (let step = 0; step < 600; step++) {
    const res = stepWingTetherWear(health, 0.9, 210, 1 / 60);
    health = res.nextTetherHealth;
    if (res.severed) {
      severedAtStep = step;
      break;
    }
  }

  assert.ok(severedAtStep > 30 && severedAtStep < 600, `Tether should snap realistically (step=${severedAtStep})`);
  assert.equal(health, 0);

  // Low-speed stationary dragging produces no wear
  const parked = stepWingTetherWear(0.6, 0.9, 5, 1.0);
  assert.equal(parked.nextTetherHealth, 0.6);
  assert.equal(parked.severed, false);
});

test('evaluateDebrisWheelContact detects road-level pieces and ignores high airborne wings', () => {
  const hitGround = evaluateDebrisWheelContact(10.2, 0.18, 5.0, 0.34, 10.0, 5.0, 0.38);
  assert.equal(hitGround.hit, true);

  const ignoreAirborne = evaluateDebrisWheelContact(10.2, 1.9, 5.0, 0.34, 10.0, 5.0, 0.38);
  assert.equal(ignoreAirborne.hit, false);

  const missFar = evaluateDebrisWheelContact(15.0, 0.18, 5.0, 0.34, 10.0, 5.0, 0.38);
  assert.equal(missFar.hit, false);

  assert.ok(DETACHABLE_PART_SPECS.fw_main_l.punctureRisk >= DETACHABLE_PART_SPECS.fw_upper_l.punctureRisk);
});
