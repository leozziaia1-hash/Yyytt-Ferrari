import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFluidLeakState,
  computePitRepairEstimate,
  computeTetherSegmentTransform,
  evaluateCatastrophicDnf,
  getMobilityMaxSpeedKmh,
  hasBrokenSuspension,
  isWheelTetherTriggered,
  selectCarDamageLod,
} from './VehicleDamageMath.ts';

test('computeTetherSegmentTransform computes exact midpoint, length, and unit axis between anchor and hub', () => {
  const seg = computeTetherSegmentTransform(-0.22, 0.30, 1.35, -0.82, 0.15, 1.35);
  assert.ok(Math.abs(seg.midX - (-0.52)) < 1e-6);
  assert.ok(Math.abs(seg.midY - 0.225) < 1e-6);
  assert.ok(Math.abs(seg.midZ - 1.35) < 1e-6);
  assert.ok(Math.abs(seg.length - Math.hypot(-0.6, -0.15, 0)) < 1e-6);
  assert.ok(Math.abs(Math.hypot(seg.dirX, seg.dirY, seg.dirZ) - 1.0) < 1e-6);
  assert.ok(seg.dirX < 0 && seg.dirY < 0);
});

test('isWheelTetherTriggered activates only on heavy wishbone buckling camber', () => {
  assert.equal(isWheelTetherTriggered(0.05), false);
  assert.equal(isWheelTetherTriggered(0.14), false);
  assert.equal(isWheelTetherTriggered(0.15), true);
  assert.equal(isWheelTetherTriggered(-0.20), true);
});

test('computeFluidLeakState scales coolant steam, overheating, and oil rear-grip penalty', () => {
  const clean = computeFluidLeakState({
    overallHealth: 100,
    engineHealth: 100,
    suspensionLeft: 100,
    suspensionRight: 100,
    frontCrumple: 0,
    rearCrumple: 0,
    suspensionCamberFL: 0,
    suspensionCamberFR: 0,
    suspensionCamberRL: 0,
    suspensionCamberRR: 0,
  });
  assert.equal(clean.coolantLeakIntensity, 0);
  assert.equal(clean.oilLeakIntensity, 0);
  assert.equal(clean.rearOilGripMultiplier, 1);

  const damaged = computeFluidLeakState({
    overallHealth: 42,
    engineHealth: 32,
    suspensionLeft: 55,
    suspensionRight: 95,
    frontCrumple: 0.25,
    rearCrumple: 0.68,
    suspensionCamberFL: 0.04,
    suspensionCamberFR: 0,
    suspensionCamberRL: 0,
    suspensionCamberRR: 0,
  });
  assert.ok(damaged.coolantLeakIntensity > 0.5, 'Damaged radiator/engine should vent coolant steam');
  assert.ok(damaged.oilLeakIntensity > 0.45, 'Rear/engine damage should leak oil');
  assert.ok(damaged.rearOilGripMultiplier < 0.9, 'Oil leak must reduce rear tire grip');
  assert.ok(damaged.extraThermalRiseC > 12, 'Coolant leak must raise engine target temperature');
});

test('evaluateCatastrophicDnf triggers on totaled health or double wishbone failure', () => {
  const singleCorner = evaluateCatastrophicDnf({
    overallHealth: 52,
    engineHealth: 80,
    suspensionLeft: 45,
    suspensionRight: 95,
    frontCrumple: 0.2,
    rearCrumple: 0,
    suspensionCamberFL: 0.19,
    suspensionCamberFR: 0,
    suspensionCamberRL: 0,
    suspensionCamberRR: 0,
  });
  assert.equal(singleCorner.isDnf, false);

  const doubleCorner = evaluateCatastrophicDnf({
    overallHealth: 45,
    engineHealth: 75,
    suspensionLeft: 30,
    suspensionRight: 30,
    frontCrumple: 0.4,
    rearCrumple: 0,
    suspensionCamberFL: 0.18,
    suspensionCamberFR: 0.17,
    suspensionCamberRL: 0,
    suspensionCamberRR: 0,
  });
  assert.equal(doubleCorner.isDnf, true);
  assert.ok(doubleCorner.reason);
});

test('selectCarDamageLod and computePitRepairEstimate reflect AI distance and realistic pit delays', () => {
  assert.equal(selectCarDamageLod(200, false), 'full');
  assert.equal(selectCarDamageLod(28, true), 'full');
  assert.equal(selectCarDamageLod(75, true), 'medium');
  assert.equal(selectCarDamageLod(140, true), 'coarse');

  const noDmg = computePitRepairEstimate({
    overallHealth: 100,
    engineHealth: 100,
    frontCrumple: 0,
    rearCrumple: 0,
    frontWingLeftDamage: 0,
    frontWingRightDamage: 0,
    frontWingLeftDetached: false,
    frontWingRightDetached: false,
    rearWingLeftDetached: false,
    rearWingRightDetached: false,
    drsFlapBroken: false,
    wingDamageAmount: 0,
  });
  assert.equal(noDmg.extraSeconds, 0);

  const wingSwap = computePitRepairEstimate({
    overallHealth: 72,
    engineHealth: 88,
    frontCrumple: 0.3,
    rearCrumple: 0,
    frontWingLeftDamage: 0.9,
    frontWingRightDamage: 0.1,
    frontWingLeftDetached: true,
    frontWingRightDetached: false,
    rearWingLeftDetached: false,
    rearWingRightDetached: false,
    drsFlapBroken: true,
    wingDamageAmount: 0.5,
  });
  assert.equal(wingSwap.hasFrontWingSwap, true);
  assert.equal(wingSwap.hasRearWingRepair, true);
  assert.ok(
    wingSwap.extraSeconds >= 4.2 && wingSwap.extraSeconds <= 5.4,
    `Wing swap + RW repair should add 4.2–5.4s parallel delay (got ${wingSwap.extraSeconds})`
  );

  // Even total catastrophic damage must stay capped at <= 5.4s extra (total stop <= 10s)
  const catastrophic = computePitRepairEstimate({
    overallHealth: 5,
    engineHealth: 5,
    frontCrumple: 1.0,
    rearCrumple: 1.0,
    frontWingLeftDamage: 1.0,
    frontWingRightDamage: 1.0,
    frontWingLeftDetached: true,
    frontWingRightDetached: true,
    rearWingLeftDetached: true,
    rearWingRightDetached: true,
    drsFlapBroken: true,
    wingDamageAmount: 1.0,
  });
  assert.ok(catastrophic.extraSeconds <= 5.4, 'Catastrophic repair delay must not push total stop past 10s');
});

test('hasBrokenSuspension and getMobilityMaxSpeedKmh cap speed <= 50 km/h on broken wheel or suspension', () => {
  const healthySusp = {
    suspensionLeft: 100,
    suspensionRight: 100,
    suspensionCamberFL: 0,
    suspensionCamberFR: 0,
    suspensionCamberRL: 0,
    suspensionCamberRR: 0,
  };
  assert.equal(hasBrokenSuspension(healthySusp), false);
  assert.equal(getMobilityMaxSpeedKmh(false, healthySusp), null);
  assert.equal(getMobilityMaxSpeedKmh(true, healthySusp), 40);

  const buckledFL = { ...healthySusp, suspensionCamberFL: 0.16 };
  assert.equal(hasBrokenSuspension(buckledFL), true);
  assert.equal(getMobilityMaxSpeedKmh(false, buckledFL), 50);

  const collapsedSide = { ...healthySusp, suspensionRight: 30 };
  assert.equal(hasBrokenSuspension(collapsedSide), true);
  assert.equal(getMobilityMaxSpeedKmh(false, collapsedSide), 50);
});

test('VehiclePhysics strictly prevents exceeding 50 km/h when wheel is broken or suspension snaps', async () => {
  const { VehiclePhysics } = await import('../physics/VehiclePhysics');

  // 1. Accelerate from 0 km/h with snapped FL suspension wishbone -> must never pass 50 km/h
  const brokenSuspCar = new VehiclePhysics(0, 0, 0);
  brokenSuspCar.damage.suspensionCamberFL = 0.17;
  let peakKmhSusp = 0;
  for (let i = 0; i < 900; i++) {
    brokenSuspCar.update(1 / 120, { throttle: 1.0, brake: 0, steering: 0, handbrake: false, drs: true });
    peakKmhSusp = Math.max(peakKmhSusp, Math.abs(brokenSuspCar.speed) * 3.6);
  }
  assert.ok(peakKmhSusp > 45 && peakKmhSusp <= 50.001, `Broken suspension peak=${peakKmhSusp.toFixed(2)} km/h`);
  assert.equal(brokenSuspCar.isDamageLimiterActive, true);
  assert.equal(brokenSuspCar.dynamicMaxSpeedKmh, 50);
  assert.equal(brokenSuspCar.isDrsAvailable, false);
  assert.equal(brokenSuspCar.isDrsOpen, false);

  // 2. Accelerate from 0 km/h with punctured wheel -> strictly <= 50 km/h (capped ~40 km/h)
  const puncturedCar = new VehiclePhysics(0, 0, 0);
  puncturedCar.isPunctured[1] = true;
  let peakKmhPuncture = 0;
  for (let i = 0; i < 900; i++) {
    puncturedCar.update(1 / 120, { throttle: 1.0, brake: 0, steering: 0, handbrake: false, drs: true });
    peakKmhPuncture = Math.max(peakKmhPuncture, Math.abs(puncturedCar.speed) * 3.6);
  }
  assert.ok(peakKmhPuncture > 35 && peakKmhPuncture <= 40.001, `Punctured tire peak=${peakKmhPuncture.toFixed(2)} km/h`);
  assert.equal(puncturedCar.isDamageLimiterActive, true);
  assert.equal(puncturedCar.dynamicMaxSpeedKmh, 40);

  // 3. Break suspension at 240 km/h -> overspeed limp braking brings speed cleanly below 50 km/h
  const highSpeedCrashCar = new VehiclePhysics(0, 0, 0);
  highSpeedCrashCar.speed = 240 / 3.6;
  highSpeedCrashCar.damage.suspensionLeft = 28;
  for (let i = 0; i < 600; i++) {
    highSpeedCrashCar.update(1 / 120, { throttle: 1.0, brake: 0, steering: 0, handbrake: false, drs: false });
  }
  const finalKmh = Math.abs(highSpeedCrashCar.speed) * 3.6;
  assert.ok(finalKmh <= 50.001, `Expected speed to drop <= 50 km/h after suspension failure, got ${finalKmh.toFixed(2)}`);

  // 4. Reverse gear must also never exceed 50 km/h when suspension is broken
  const reverseCar = new VehiclePhysics(0, 0, 0);
  reverseCar.damage.suspensionCamberRR = 0.16;
  reverseCar.gear = -1;
  let peakReverseKmh = 0;
  for (let i = 0; i < 720; i++) {
    reverseCar.update(1 / 120, { throttle: 0, brake: 1.0, steering: 0, handbrake: false, drs: false });
    peakReverseKmh = Math.max(peakReverseKmh, Math.abs(reverseCar.speed) * 3.6);
  }
  assert.ok(peakReverseKmh <= 50.001, `Broken suspension reverse peak=${peakReverseKmh.toFixed(2)} km/h`);
});

