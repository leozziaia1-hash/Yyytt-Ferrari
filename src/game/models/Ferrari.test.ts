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
