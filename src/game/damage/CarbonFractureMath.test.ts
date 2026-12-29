import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyCarbonGeometryClass,
  classifyCarbonShard,
  computeCarbonFractureLayers,
  computeChassisScuffIntensity,
  computeRearScuffOpacity,
  computeStubFilamentState,
  computeWallScuffTransform,
  shouldEmitObstacleImpact,
} from './CarbonFractureMath.ts';

test('classifyCarbonShard distributes shards across honeycomb, livery, and twill weave', () => {
  assert.equal(classifyCarbonShard(0.05, 0.30, 0.20), 'honeycomb');
  assert.equal(classifyCarbonShard(0.35, 0.30, 0.20), 'livery');
  assert.equal(classifyCarbonShard(0.75, 0.30, 0.20), 'twill');
});

test('classifyCarbonGeometryClass assigns splinters, cambered flakes, and micro-filaments', () => {
  assert.equal(classifyCarbonGeometryClass(0.0), 'splinter');
  assert.equal(classifyCarbonGeometryClass(0.41), 'splinter');
  assert.equal(classifyCarbonGeometryClass(0.50), 'flake');
  assert.equal(classifyCarbonGeometryClass(0.73), 'flake');
  assert.equal(classifyCarbonGeometryClass(0.75), 'filament');
  assert.equal(classifyCarbonGeometryClass(0.99), 'filament');
});

test('computeCarbonFractureLayers scales dust, twill shards, and honeycomb core by energy and material', () => {
  const lightBump = computeCarbonFractureLayers(8, 'tecpro');
  assert.equal(lightBump.dustCount, 0);
  assert.equal(lightBump.shardCount, 0);
  assert.equal(lightBump.honeycombCount, 0);

  const hardWall = computeCarbonFractureLayers(140, 'concrete_armco');
  assert.ok(hardWall.dustCount >= 8, 'Expected substantial resin dust on heavy hit');
  assert.ok(hardWall.shardCount >= 14, 'Expected dense serrated shards on heavy hit');
  assert.ok(hardWall.honeycombCount >= 2, 'Expected exposed Nomex honeycomb core shards');

  const softTecpro = computeCarbonFractureLayers(140, 'tecpro');
  assert.ok(softTecpro.shardCount < hardWall.shardCount, 'Tecpro should absorb energy and shed fewer shards than concrete');

  const carToCar = computeCarbonFractureLayers(120, 'carbon_f1');
  assert.ok(carToCar.liveryRatio > hardWall.liveryRatio, 'Car-to-car impacts should shed higher ratio of painted livery skin');
});

test('computeWallScuffTransform offsets decal outward along barrier normal and stretches with speed', () => {
  const slow = computeWallScuffTransform(10, 0.4, 20, 0, -1, 4, 0, 25, 'concrete_armco');
  const fast = computeWallScuffTransform(10, 0.4, 20, 0, -1, 35, 0, 120, 'concrete_armco');

  assert.ok(slow.z < 20, 'Normal (0, -1) must offset decal outward to prevent z-fighting');
  assert.ok(Math.abs(slow.rotY - Math.PI) < 1e-4, 'Face normal should point toward -Z');
  assert.ok(fast.length > slow.length, 'Faster scraping should stretch streak length');
  assert.ok(fast.opacity > slow.opacity, 'Faster scraping should increase mark opacity');
  assert.equal(fast.usePaintTransfer, true);
});

test('computeChassisScuffIntensity and computeStubFilamentState gate Layer 3 damage cleanly', () => {
  assert.equal(computeChassisScuffIntensity(0.04), 0);
  assert.ok(computeChassisScuffIntensity(0.5) > 0.45);
  assert.equal(computeChassisScuffIntensity(2.0), 0.92);

  const pristine = computeStubFilamentState({
    frontCrumple: 0,
    frontWingLeftDamage: 0,
    frontWingRightDamage: 0,
    sideLeftDamage: 0,
    sideRightDamage: 0,
  });
  assert.equal(pristine.noseTipVisible, false);
  assert.equal(pristine.fwLeftVisible, false);
  assert.equal(pristine.noseScuffOpacity, 0);

  const wrecked = computeStubFilamentState({
    frontCrumple: 0.72,
    frontWingLeftDamage: 0.95,
    frontWingRightDetached: false,
    rearWingLeftBroken: true,
    sideLeftDamage: 0.65,
  });
  assert.equal(wrecked.noseTipVisible, true);
  assert.ok(wrecked.noseTipScale > 0.9);
  assert.equal(wrecked.fwLeftVisible, true);
  assert.equal(wrecked.fwRightVisible, false);
  assert.equal(wrecked.rwLeftVisible, true);
  assert.ok(wrecked.sidepodLeftOpacity > 0.6);
  assert.ok(wrecked.noseScuffOpacity > 0.75);
});

test('computeRearScuffOpacity and shouldEmitObstacleImpact gate rear scuffs and low-speed bumps', () => {
  assert.equal(computeRearScuffOpacity(0, 0), 0);
  assert.ok(computeRearScuffOpacity(0.55, 0) > 0.55);
  assert.ok(computeRearScuffOpacity(0, 0.8) > 0.6);
  assert.equal(shouldEmitObstacleImpact(6.0, 0.08), false);
  assert.equal(shouldEmitObstacleImpact(35.0, 0.01), false);
  assert.equal(shouldEmitObstacleImpact(35.0, 0.06), true);
});
