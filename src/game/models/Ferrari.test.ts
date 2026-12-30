import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FerrariRig, DRS_HINGE } from './Ferrari';

test('the shipped Ferrari separates wheels, suspension, replaceable aero and independent spares', async () => {
  const file = await readFile(new URL('../../../public/models/ferrari-16.glb', import.meta.url));
  const loader = new GLTFLoader();
  // Node has no image decoder. Parse the real geometry, materials and
  // metadata with the game's loader, skipping only GPU texture uploads.
  loader.register(() => ({
    name: 'TestTextureLoader',
    loadTexture: async () => new THREE.Texture(),
  }));
  const { scene } = await loader.parseAsync(Uint8Array.from(file).buffer, '');
  const original = new THREE.Box3().setFromObject(scene);
  const root = new THREE.Group();
  const car = new FerrariRig(scene, root);
  root.updateMatrixWorld(true);

  // The standalone asset and the animated model must share the same origin.
  assert.ok(Math.abs(original.max.z - 2.95) < .02);
  assert.ok(Math.abs(original.min.z + 2.47) < .03);
  assert.ok(car.part('drs').position.equals(DRS_HINGE));
  for (let i = 0; i < 4; i++) {
    const wheel = car.part('wheel' + i);
    const centre = new THREE.Box3().setFromObject(wheel).getCenter(new THREE.Vector3());
    assert.ok(centre.distanceTo(car.sockets[i].position) < .01);
    wheel.visible = false;
    assert.equal(car.part('hub' + i).parent, car.sockets[i]);
    assert.ok(car.part('hub' + i).visible);
    car.updateSuspension(i, .04, true);
    const spring = car.part('spring' + i).children[0] as THREE.Mesh;
    assert.deepEqual(spring.morphTargetInfluences, [.4, 1]);
  }

  const flap = car.part('drs');
  const fixed = car.part('rear');
  const actuator = fixed.getObjectByName('Actuador DRS')!;
  const plane = (group: THREE.Group) =>
    (group.children as THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]).find(m => m.material.name === 'Plano posterior')!;
  const mainPlane = plane(fixed);
  const blade = plane(flap);
  const pin = flap.getObjectByName('Pasador DRS')!;
  const rod = actuator.getObjectByName('Vástago DRS')!;
  const pinWorld = new THREE.Vector3(), rodTip = new THREE.Vector3();
  const originalPlane = mainPlane.matrixWorld.clone();
  function cycle(fps: number) {
    car.drs.reset();
    const readings: number[] = [];
    for (let frame = 1; frame <= fps / 3; frame++) {
      const open = frame <= fps / 5;
      const previous = flap.rotation.x;
      const angle = car.drs.step(open, 1 / fps, 0);
      assert.ok(open ? angle < previous : angle > previous);
      root.updateMatrixWorld(true);
      assert.ok(flap.position.equals(DRS_HINGE));
      assert.ok(mainPlane.matrixWorld.equals(originalPlane));
      pin.getWorldPosition(pinWorld);
      rod.localToWorld(rodTip.set(0, .046, 0));
      assert.ok(pinWorld.distanceTo(rodTip) < 1e-6);
      if (frame % (fps / 30) === 0) readings.push(angle);
    }
    assert.ok(Math.abs(readings[9]) < 1e-10);
    return readings;
  }
  const reference = cycle(30);
  for (const fps of [60, 120]) {
    const readings = cycle(fps);
    assert.ok(reference.every((angle, i) => Math.abs(angle - readings[i]) < 1e-10));
  }
  // Measure separation at the main plane's trailing edge on the shipped mesh.
  function clearance() {
    root.updateMatrixWorld(true);
    const main = mainPlane.geometry.attributes.position, moving = blade.geometry.attributes.position;
    let gap = Infinity;
    const point = new THREE.Vector3(), edge = new THREE.Vector3();
    for (let j = 0; j < main.count; j++) {
      edge.fromBufferAttribute(main, j);
      if (edge.z > -2.17) continue;
      for (let k = 0; k < moving.count; k++) {
        if (Math.abs(moving.getX(k) - edge.x) > .012) continue;
        point.fromBufferAttribute(moving, k).applyMatrix4(blade.matrixWorld);
        gap = Math.min(gap, point.distanceTo(edge));
      }
    }
    return gap;
  }
  const closed = clearance();
  assert.ok(closed > .005 && closed < .022);
  car.drs.step(true, .2, 0);
  const opened = clearance();
  assert.ok(opened > .06 && opened < .086);
  car.drs.disconnect();
  assert.equal(actuator.visible, false);
  car.drs.reset();
  assert.equal(actuator.visible, true);
  assert.equal(flap.rotation.x, 0);
  const partial = car.drs.step(false, .2, 0, .5);
  assert.ok(partial < 0 && partial > reference[5]);
  assert.ok(car.drs.step(false, .02, 0) > partial);
  car.drs.reset();

  car.nose.morphTargetInfluences![0] = .71;
  car.part('mainL').visible = false;
  car.part('rearEndR').visible = false;
  car.part('drs').rotation.x = .33;
  const removed = car.front.clone();
  const front = car.createSpareWing(true);
  const rear = car.createSpareWing(false);
  assert.ok(!removed.getObjectByName('mainL')!.visible);
  assert.ok(front.getObjectByName('mainL')!.visible);
  assert.ok(rear.getObjectByName('rearEndR')!.visible);
  assert.ok(Math.abs(rear.getObjectByName('drs')!.rotation.x) < 1e-8);
  car.nose.morphTargetInfluences![0] = 0;
  const nose = (assembly: THREE.Group) => assembly.getObjectByName('nose')!.children[0] as THREE.Mesh;
  assert.equal(nose(removed).morphTargetInfluences![0], .71);
  assert.equal(nose(front).morphTargetInfluences![0], 0);
  assert.equal(nose(front).geometry, car.nose.geometry);
});
