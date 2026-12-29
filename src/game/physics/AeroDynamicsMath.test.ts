import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAeroLosses, evaluateAeroDynamics, AeroDamageInput } from './AeroDynamicsMath';

const pristineDamage: AeroDamageInput = {
  frontCrumple: 0,
  rearCrumple: 0,
  frontWingLeftDamage: 0,
  frontWingRightDamage: 0,
  frontWingLeftUpperFlapDetached: false,
  frontWingRightUpperFlapDetached: false,
  frontWingLeftDetached: false,
  frontWingRightDetached: false,
  endplateLeftDetached: false,
  endplateRightDetached: false,
  rearWingLeftDetached: false,
  rearWingRightDetached: false,
  drsFlapBroken: false,
  wingDamageAmount: 0,
};

test('pristine F1 car preserves 100% aero retention, full braking, and planted lateral damping', () => {
  const res = evaluateAeroDynamics({
    damage: pristineDamage,
    isDrsOpen: false,
    speedKmh: 280,
    steerAngle: 0.22,
    latDemandG: 4.5,
    dynamicPeakG: 5.5,
  });

  assert.equal(res.frontAeroLoss, 0);
  assert.equal(res.rearAeroLoss, 0);
  assert.equal(res.frontAeroRetention, 1);
  assert.equal(res.rearAeroRetention, 1);
  assert.equal(res.frontTurnGripScale, 1);
  assert.equal(res.rearTractionAeroScale, 1);
  assert.equal(res.aeroBrakingScale, 1);
  assert.equal(res.balanceMode, 'balanced');
  assert.equal(res.lateralDamping, 45);
  assert.equal(res.turnClampFactor, 1);
});

test('losing front wing causes speed-dependent high-speed understeer while leaving low-speed mechanical grip intact', () => {
  const noFrontWing: AeroDamageInput = {
    ...pristineDamage,
    frontWingLeftDetached: true,
    frontWingRightDetached: true,
    frontWingLeftDamage: 1,
    frontWingRightDamage: 1,
  };

  const lowSpeed = evaluateAeroDynamics({
    damage: noFrontWing,
    isDrsOpen: false,
    speedKmh: 28,
    steerAngle: 0.4,
    latDemandG: 0.8,
    dynamicPeakG: 2.0,
  });
  assert.ok(lowSpeed.frontTurnGripScale > 0.95, 'Low speed should rely on mechanical tire grip');
  assert.equal(lowSpeed.balanceMode, 'balanced');

  const highSpeed = evaluateAeroDynamics({
    damage: noFrontWing,
    isDrsOpen: false,
    speedKmh: 240,
    steerAngle: 0.22,
    latDemandG: 4.8,
    dynamicPeakG: 3.1,
  });
  assert.equal(highSpeed.balanceMode, 'understeer');
  assert.ok(highSpeed.frontTurnGripScale < 0.55, 'Missing front wing must sharply reduce high-speed front bite');
  assert.ok(highSpeed.turnClampFactor < 0.75, 'High-speed understeer must clamp yaw rotation');
  assert.ok(highSpeed.aeroBrakingScale < 0.75, 'Missing front wing must reduce aero braking boost');
  assert.ok(highSpeed.lateralWashAccel < 0, 'Left/positive turn must wash outward');
});

test('losing rear wing reduces rear traction, braking, and triggers high-speed oversteer in corners', () => {
  const noRearWing: AeroDamageInput = {
    ...pristineDamage,
    rearWingLeftDetached: true,
    rearWingRightDetached: true,
    drsFlapBroken: true,
    wingDamageAmount: 1,
  };

  const highSpeedCorner = evaluateAeroDynamics({
    damage: noRearWing,
    isDrsOpen: false,
    speedKmh: 230,
    steerAngle: 0.2,
    latDemandG: 4.4,
    dynamicPeakG: 3.0,
  });

  assert.equal(highSpeedCorner.balanceMode, 'oversteer');
  assert.ok(highSpeedCorner.rearTractionAeroScale < 0.35, 'Rear traction aero scale must plummet without rear wing');
  assert.ok(highSpeedCorner.lateralDamping < 20, 'Rear instability must relax lateral damping');
  assert.ok(highSpeedCorner.oversteerYawRate > 0.2, 'Rear slip must induce oversteer yaw moment');
  assert.ok(highSpeedCorner.aeroBrakingScale < 0.65, 'Missing rear wing must lengthen braking');
});

test('asymmetric front wing detachment produces directional steering bias while DRS open sheds rear downforce', () => {
  const leftWingGone: AeroDamageInput = {
    ...pristineDamage,
    frontWingLeftDetached: true,
  };
  const asymRes = evaluateAeroDynamics({
    damage: leftWingGone,
    isDrsOpen: false,
    speedKmh: 210,
    steerAngle: 0,
    latDemandG: 0,
    dynamicPeakG: 4.0,
  });
  assert.ok(asymRes.asymFrontSteerBias > 0.02, 'One missing wing side should pull steering at high speed');

  const drsLoss = computeAeroLosses(pristineDamage, true);
  assert.equal(drsLoss.rearStructuralAeroLoss, 0);
  assert.ok(drsLoss.rearAeroLoss >= 0.20, 'Open DRS must shed rear downforce');
});

test('VehiclePhysics exhibits high-speed understeer without front wing, oversteer without rear wing, and longer braking distance', async () => {
  const { VehiclePhysics } = await import('./VehiclePhysics');

  const stepHighSpeedTurn = (configureDamage: (p: InstanceType<typeof VehiclePhysics>) => void) => {
    const physics = new VehiclePhysics(0, 0, 0);
    physics.speed = 62.0; // ~223 km/h
    configureDamage(physics);
    for (let i = 0; i < 45; i++) {
      physics.update(1 / 120, { throttle: 0.7, brake: 0, steering: 0.75, handbrake: false, drs: false });
    }
    return {
      yaw: physics.yaw,
      lateralSpeed: physics.lateralSpeed,
      slipAngleFront: physics.slipAngleFront,
      slipAngleRear: physics.slipAngleRear,
      isDrifting: physics.isDrifting,
    };
  };

  const healthyTurn = stepHighSpeedTurn(() => {});
  const noFrontTurn = stepHighSpeedTurn((p) => {
    p.damage.frontWingLeftDetached = true;
    p.damage.frontWingRightDetached = true;
    p.damage.frontWingLeftDamage = 1;
    p.damage.frontWingRightDamage = 1;
  });
  const noRearTurn = stepHighSpeedTurn((p) => {
    p.damage.rearWingLeftDetached = true;
    p.damage.rearWingRightDetached = true;
    p.damage.drsFlapBroken = true;
    p.damage.wingDamageAmount = 1;
  });

  assert.ok(
    noFrontTurn.yaw < healthyTurn.yaw * 0.65,
    `Missing front wing must cause strong high-speed understeer (healthy yaw=${healthyTurn.yaw.toFixed(3)}, noFront yaw=${noFrontTurn.yaw.toFixed(3)})`
  );
  assert.ok(noFrontTurn.slipAngleFront > 0.05, 'Front slip angle must rise during front-wing understeer');

  assert.ok(
    Math.abs(noRearTurn.lateralSpeed) > 0.35 && noRearTurn.slipAngleRear > 0.005,
    `Missing rear wing must cause rear lateral slide (lateralSpeed=${noRearTurn.lateralSpeed.toFixed(3)})`
  );
  assert.equal(noRearTurn.isDrifting, true);

  // Braking distance test from 260 km/h
  const runBrakingTest = (brokenAero: boolean) => {
    const physics = new VehiclePhysics(0, 0, 0);
    physics.speed = 72.2; // 260 km/h
    if (brokenAero) {
      physics.damage.frontWingLeftDetached = true;
      physics.damage.frontWingRightDetached = true;
      physics.damage.rearWingLeftDetached = true;
      physics.damage.rearWingRightDetached = true;
      physics.damage.wingDamageAmount = 1;
    }
    for (let i = 0; i < 120; i++) {
      physics.update(1 / 120, { throttle: 0, brake: 1.0, steering: 0, handbrake: false, drs: false });
    }
    return physics.position.z;
  };

  const healthyBrakeDist = runBrakingTest(false);
  const brokenBrakeDist = runBrakingTest(true);
  assert.ok(
    brokenBrakeDist > healthyBrakeDist + 2.0,
    `Lost wing downforce must lengthen braking distance (healthy=${healthyBrakeDist.toFixed(2)}m, broken=${brokenBrakeDist.toFixed(2)}m)`
  );
});

