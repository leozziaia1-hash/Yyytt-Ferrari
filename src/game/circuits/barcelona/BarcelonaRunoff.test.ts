import test from 'node:test';
import assert from 'node:assert/strict';
import { VehiclePhysics, type CarInputs } from '../../physics/VehiclePhysics';
import { BarcelonaRunoff, contactAt } from './BarcelonaRunoff';
import { sampleTrack } from './BarcelonaLayout';

const tick = 1 / 120;
function pose(s: number, lateral: number) {
  const p = sampleTrack(s);
  return { x: p.x - p.dz * lateral, z: p.z + p.dx * lateral, yaw: Math.atan2(p.dx, p.dz) };
}
function carAt(s: number, lateral: number, speed = 0) {
  const p = pose(s, lateral);
  const car = new VehiclePhysics(p.x, p.z, p.yaw);
  car.runoff = new BarcelonaRunoff();
  car.speed = speed;
  car.gear = speed > 30 ? 4 : 1;
  return car;
}
function drive(car: VehiclePhysics, seconds: number, controls: Partial<CarInputs>) {
  const inputs = { throttle: 0, brake: 0, steering: 0, handbrake: false, ...controls };
  for (let i = 0; i < Math.round(seconds / tick); i++) car.update(tick, inputs);
}

test('Barcelona distinguishes paved run-off, gravel, grass and the pit lane on both sides of the lap seam', () => {
  function surface(s: number, lateral: number) {
    const { x, z } = pose(s, lateral);
    return contactAt(x, z, 0.15);
  }
  assert.equal(surface(843, -15).gravel, 0);
  assert.equal(surface(843, -22).gravel, 1);
  assert.equal(surface(3510, 12).gravel, 0);
  assert.equal(surface(3510, 24).gravel, 1);
  assert.equal(surface(75, -12).grass, 1);
  for (const s of [4550, 0, 100, 290]) {
    const hit = surface(s, 18);
    assert.equal(hit.gravel + hit.grass, 0);
  }
});

test('clean paved shoulders preserve the original driving model, even at full throttle', () => {
  const a = carAt(90, -8, 41), b = carAt(90, -8, 41);
  b.runoff = undefined;
  for (const car of [a, b]) drive(car, 1, { throttle: 1 });
  assert.deepEqual(a.position, b.position);
  assert.equal(a.speed, b.speed);
  assert.deepEqual(a.wheelEffectiveGrip, b.wheelEffectiveGrip);
});

test('deep gravel resists engine thrust, compresses the suspension and never reverses coasting momentum', () => {
  const car = carAt(1110, -17, 50);
  drive(car, 1, { throttle: 1 });
  assert.ok(car.speed < 44 && car.speed > 30);
  assert.ok(car.runoff!.heave < -0.015);
  assert.ok(car.wheelSuspensionCompression.some(v => Math.abs(v) > 0.001));
  assert.ok(car.wheelEffectiveGrip.every(g => g < 0.3));
  assert.ok(car.wheelRotations[2] > car.wheelRotations[0]);
  const slow = carAt(1110, -17, 4);
  drive(slow, 2, {});
  assert.equal(slow.speed, 0);
});

test('grass loses braking and steering grip before the wheels reach the wall', () => {
  const road = carAt(90, 0, 35), grass = carAt(90, -12, 35);
  for (const car of [road, grass]) drive(car, 0.3, { brake: 1, steering: 0.18 });
  assert.ok(grass.speed > road.speed + 3);
  assert.ok(Math.abs(grass.angularVelocity) < Math.abs(road.angularVelocity));
});

test('split surfaces pull toward the trapped tyres, with opposite yaw for the other side', () => {
  for (const [s, lateral, sign] of [[1110, -10, 1], [2150, 10.2, -1]]) {
    const car = carAt(s, lateral, 32);
    drive(car, 0.09, { throttle: 0.4 });
    assert.ok(sign * car.angularVelocity > 0.08);
    assert.ok(sign * car.lateralSpeed < 0);
    assert.ok(car.runoff!.loose > 0.2 && car.runoff!.loose < 0.8);
  }
});

test('bogging is recoverable by easing off, dirt clears by distance and reset clears all contacts', () => {
  const car = carAt(1110, -17);
  drive(car, 2, { throttle: 1 });
  assert.ok(car.speed < 0.1);
  assert.ok(car.runoff!.wheels[2].sink > 0.08);
  drive(car, 4, { throttle: 0.36 });
  assert.ok(car.speed > 1);
  const p = pose(60, 0);
  car.position.x = p.x;
  car.position.z = p.z;
  car.yaw = p.yaw;
  car.speed = 31;
  drive(car, tick, {});
  const residue = car.runoff!.wheels[2].dirt;
  assert.ok(residue > 0.5 && car.runoff!.loose === 0);
  drive(car, 2, { throttle: 0.4 });
  assert.ok(car.runoff!.wheels[2].dirt < residue * 0.2);
  assert.ok(car.runoff!.film > 0);
  car.reset();
  assert.equal(car.runoff!.film, 0);
  assert.equal(car.runoff!.heave, 0);
  assert.ok(car.runoff!.wheels.every(w => !w.dirt && !w.spin && !w.sink));
});

test('keyboard or touch can escape by pulsing the throttle or reversing', () => {
  const pulse = carAt(1110, -17);
  const x = pulse.position.x, z = pulse.position.z;
  for (let i = 0; i < 10; i++) {
    drive(pulse, 0.4, { throttle: 1 });
    drive(pulse, 0.15, {});
  }
  assert.ok(Math.hypot(pulse.position.x - x, pulse.position.z - z) > 2);
  const reverse = carAt(1110, -17);
  drive(reverse, 2, { throttle: 1 });
  drive(reverse, 3, { brake: 1 });
  assert.ok(reverse.speed < -1 && reverse.speed > -6);
});

test('gravel spray leaves tracks only in the trap and the airborne stones settle after exit', async () => {
  const { BarcelonaSpray } = await import('./BarcelonaSpray');
  const car = carAt(1110, -17, 26);
  const spray = new BarcelonaSpray(car.runoff!.bed);
  let plumes = 0;
  const particles = { emitRunoffDust() { plumes++; } };
  const emit = () => {
    spray.emit(car, particles, 1 / 60, true);
    spray.step(1 / 60);
  };
  const [stone, , settled] = spray.group.children as import('three').InstancedMesh[];
  for (let i = 0; i < 30; i++) {
    drive(car, 1 / 60, { throttle: 0.6 });
    emit();
  }
  assert.ok(plumes > 0 && stone.count > 0 && car.runoff!.bed.revision > 0);
  const marks = car.runoff!.bed.revision;
  const { x, z, yaw } = pose(10, 0);
  car.reset(x, z, yaw);
  for (let i = 0; i < 150; i++) emit();
  assert.equal(stone.count, 0);
  assert.ok(settled.count > 0);
  assert.equal(car.runoff!.bed.revision, marks);
  spray.clear();
  assert.equal(settled.count, 0);
  spray.dispose();
});

test('the tyre sweep crosses tile seams, banks gravel and clears only with a new session', () => {
  const bed = new BarcelonaRunoff().bed;
  for (let k = -2; k < 4; k++) bed.press(0, k * .5, 0, .5, 0, 1, .17, 1, 0, 0, tick);
  for (let i = -10; i <= 10; i++) {
    assert.ok(bed.heightAt(0, i / 10) < -.018);
    assert.ok(bed.heightAt(.24, i / 10) > .009);
    assert.ok(bed.heightAt(-.24, i / 10) > .009);
    assert.equal(bed.heightAt(.5, i / 10), 0);
  }
  assert.ok(bed.packingAt(0, 0) > .4);
  bed.press(0, 20, 0, 18, 0, 1, .17, 1, 0, 0, tick);
  assert.equal(bed.heightAt(0, 12), 0);
  bed.clear();
  assert.equal(bed.heightAt(0, 0), 0);
  assert.equal(bed.packingAt(0, 0), 0);
});

test('locked tyres push a bow wave and spinning rears excavate gravel behind the contact patch', () => {
  const bed = new BarcelonaRunoff().bed;
  bed.press(0, 0, 0, .25, 0, 1, .15, 1, 1, 0, tick);
  assert.ok(bed.heightAt(0, .16) > .009);
  for (let i = 0; i < 300; i++) bed.press(1, 0, 0, 0, 0, 1, .19, 1, 0, 1, tick);
  assert.ok(bed.heightAt(1, 0) < -.08 && bed.heightAt(1, 0) >= -.1151);
  assert.ok(bed.heightAt(1, -.24) > .035);
  assert.equal(bed.heightAt(1, .24), 0);
});

test('a second car feels the first car’s ruts after a reset', () => {
  const first = carAt(1110, -17, 26), second = carAt(1110, -17, 26);
  second.runoff!.bed = first.runoff!.bed;
  drive(first, .4, {});
  first.reset();
  drive(second, .04, {});
  for (const w of second.runoff!.wheels) {
    assert.ok(w.compaction > .2);
    assert.ok(w.relief < -.01);
    assert.ok(w.grip > .19);
  }
});
