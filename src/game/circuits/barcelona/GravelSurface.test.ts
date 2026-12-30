import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GravelSurface } from './GravelSurface';
import { sampleTrack } from './BarcelonaLayout';
import { at } from './BarcelonaGeometry';

test('3D gravel replaces the flat triangles locally and restores the same relief after culling', () => {
  const group = new THREE.Group();
  const surface = new GravelSurface(group);
  const a = sampleTrack(1110),
    b = sampleTrack(1112.5);
  surface.strip(a, b, -12, -15, -12, -15);
  surface.flush();
  const base = group.getObjectByName('Grava') as THREE.Mesh;
  const center = at(a, -13.5).lerp(at(b, -13.5), 0.5);
  const original = Array.from(base.geometry.index!.array);
  const x = center.x,
    z = center.z;
  surface.bed.press(x + 0.4, z, 0.8, 0, 1, 0, 0.17, 1, 0, 0, 1 / 120);
  surface.update(center);
  const detail = group.children.at(-1) as THREE.Mesh;
  assert.ok(detail.visible && detail !== base);
  assert.ok(base.geometry.index!.array.every((v) => v === 0));
  const pos = detail.geometry.attributes.position;
  const h = pos.getY((pos.count - 1) / 2);
  assert.ok(h < center.y - 0.015);
  assert.ok(Math.abs(h - center.y - surface.bed.heightAt(x, z)) < 0.0001);
  surface.update(center.clone().addScalar(150));
  assert.equal(detail.visible, false);
  assert.deepEqual(Array.from(base.geometry.index!.array), original);
  surface.update(center);
  assert.ok(detail.visible);
  assert.equal(h, pos.getY((pos.count - 1) / 2));
  surface.bed.clear();
  surface.update(center);
  assert.equal(detail.visible, false);
  assert.deepEqual(Array.from(base.geometry.index!.array), original);
});
