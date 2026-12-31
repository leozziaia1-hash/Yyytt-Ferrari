import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { buildCourseVehicle } from './CourseVehicle';

const car = buildCourseVehicle();
const part = (name: string) => {
  const obj = car.root.getObjectByName(name);
  assert.ok(obj, name);
  return obj;
};

test('Safety Car geometry is finite and all four tyres meet the road', () => {
  car.root.traverse((node) => {
    if (!(node instanceof T.Mesh)) return;
    for (const attr of Object.values(node.geometry.attributes) as T.BufferAttribute[]) {
      assert.ok(attr.array.every(Number.isFinite), node.name);
    }
  });
  const shell = new T.Box3().setFromObject(part('Iridium silver'));
  assert.ok(shell.min.z < -2.3 && shell.max.z > 2.2);
  assert.ok(shell.max.y > 1.2 && shell.max.y < 1.35);
  for (const axle of ['Front', 'Rear'])
    for (const side of ['left', 'right']) {
      const wheel = new T.Box3().setFromObject(part(axle + ' ' + side), true);
      assert.ok(Math.abs(wheel.min.y) < 0.0025);
    }
});

test('Safety Car wheels roll by distance and only the front wheels steer', () => {
  car.update(0.5, 1.3, false, false, 0.11);
  for (const axle of ['Front', 'Rear'])
    for (const side of ['left', 'right']) {
      const wheel = part(axle + ' ' + side);
      assert.equal(wheel.rotation.y, axle === 'Front' ? 0.11 : 0);
      const rim = wheel.getObjectByName('AMG forged rim')!;
      assert.ok(Math.abs(rim.rotation.x * wheel.position.y - 1.3) < 1e-6);
      const caliper = rim.parent!.getObjectByName('Satin hardware')!;
      assert.equal(caliper.parent, rim.parent);
      assert.equal(Math.abs(caliper.rotation.x), 0);
    }
});

test('Safety Car warning banks alternate, then go dark on withdrawal independently of braking', () => {
  const color = (name: string) =>
    (part(name) as T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>).material.color.getHex();
  const banks = () => [color('Amber left'), color('Amber right')];
  car.update(0.01, 0, false, false, 0);
  const [lit, dim] = banks();
  assert.notEqual(lit, dim);
  const idle = color('Brake array');
  car.update(0.51 / 1.65, 0, false, true, 0);
  assert.deepEqual(banks(), [dim, lit]);
  const braking = color('Brake array');
  assert.notEqual(idle, braking);
  car.update(0, 0, true, true, 0);
  const [off, right] = banks();
  assert.equal(off, right);
  assert.ok(off < dim && dim < lit);
  assert.equal(color('Brake array'), braking);
  car.update(0.51 / 1.65, 0, true, false, 0);
  assert.deepEqual(banks(), [off, off]);
  assert.equal(color('Brake array'), idle);
});

test('Safety Car distant wheels reduce geometry with hysteresis at the transition', () => {
  const cam = new T.PerspectiveCamera();
  car.root.updateMatrixWorld(true);
  function measure(distance: number) {
    cam.position.set(distance, 0.35, 0);
    cam.updateMatrixWorld();
    car.root.traverse((n) => {
      if (n instanceof T.LOD) n.update(cam);
    });
    let count = 0,
      triangles = 0;
    car.root.traverseVisible((n) => {
      if (n instanceof T.Mesh) {
        count++;
        triangles += n.geometry.index.count / 3;
      }
    });
    return { count, triangles };
  }
  const near = measure(5);
  const far = measure(60);
  assert.ok(near.count <= 32);
  assert.ok(far.count <= near.count - 8);
  assert.ok(far.triangles < near.triangles - 18000);
  assert.deepEqual(measure(23), far);
  assert.deepEqual(measure(18), near);
});
