import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { MonacoLightField, SKY_YAW, SUN, bayLength, galleryOpen } from './MonacoLightField';
import { MonacoLighting, snapShadowFocus } from './MonacoLighting';
import { LAP_LENGTH, sampleTrack, TUNNEL_START, TUNNEL_END, TUNNEL_BAYS } from './MonacoLayout';
import { galvanizedRail, tunnelFinish } from './MonacoSurfaces';

const field = new MonacoLightField();
test('the HDR sun maps to the direct light and daylight reaches the quays', () => {
  const azimuth = 2 * Math.PI * (1218.5 / 2048 - 0.5),
    altitude = (0.5 - 239.5 / 1024) * Math.PI;
  const direction = new T.Vector3(
    Math.cos(altitude) * Math.cos(azimuth),
    Math.sin(altitude),
    Math.cos(altitude) * Math.sin(azimuth)
  );
  direction.applyAxisAngle(new T.Vector3(0, 1, 0), SKY_YAW);
  assert.ok(direction.distanceTo(SUN) < 1e-6);
  assert.ok(field.read(2337, 2) > 0.65);
  assert.ok(field.read(2337, 3) > 0.85);
  assert.ok(field.read(1850, 2) < 0.3);
  assert.ok(field.read(1850, 3) < 0.1);
  assert.equal(field.read(0, 2), field.read(LAP_LENGTH, 2));
  assert.equal(field.read(0, 3), field.read(LAP_LENGTH, 3));
  assert.equal(TUNNEL_START + TUNNEL_BAYS * bayLength, TUNNEL_END);
  assert.equal(galleryOpen(3), false);
  assert.equal(galleryOpen(24), true);
});

test('directional shadow samples remain anchored to the street at all supported resolutions', () => {
  const x = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), SUN).normalize();
  const y = new T.Vector3().crossVectors(SUN, x);
  for (const step of [64 / 512, 78 / 768, 108 / 2048])
    for (let i = 0; i < 3337; i += 3) {
      const p = sampleTrack(i),
        world = new T.Vector3(p.x, p.y, p.z);
      const focus = snapShadowFocus(world.clone(), step);
      assert.ok(focus.distanceTo(world) < step);
      for (const axis of [x, y]) {
        const sample = focus.dot(axis) / step;
        assert.ok(Math.abs(sample - Math.round(sample)) < 1e-7);
      }
    }
});

test('camera adapts to the gallery without blacking out exterior daylight or leaking paint state', () => {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera();
  const renderer = { toneMappingExposure: 1.15 } as T.WebGLRenderer;
  const sun = new T.DirectionalLight(),
    hemi = new T.HemisphereLight(),
    bounce = new T.DirectionalLight();
  const car = new T.Group(),
    mat = new T.MeshStandardMaterial();
  mat.userData.mapKey = 'nose';
  const prior = mat.onBeforeCompile,
    key = mat.customProgramCacheKey;
  car.add(new T.Mesh(new T.BoxGeometry(), mat));
  const lighting = new MonacoLighting(field, scene, renderer, sun, hemi, bounce, car);
  const power = sun.intensity;
  const tick = (s: number, h = 2) => {
    const p = sampleTrack(s);
    camera.position.set(p.x, p.y + h, p.z);
    car.position.set(p.x, p.y + 0.35, p.z);
    return lighting.update(camera, car.position, 1 / 60);
  };
  assert.ok(tick(2337) > 0.9);
  assert.notEqual(mat.onBeforeCompile, prior);
  const open = renderer.toneMappingExposure;
  assert.equal(tick(1880), 0);
  assert.ok(renderer.toneMappingExposure > open && renderer.toneMappingExposure - open < 0.05);
  for (let i = 0; i < 60; i++) tick(1880);
  assert.ok(renderer.toneMappingExposure > open + 0.22);
  assert.equal(sun.intensity, power);
  assert.equal(scene.backgroundIntensity, 1.34);
  tick(1880, 40);
  assert.equal(scene.backgroundIntensity, 1.02);
  for (let i = 0; i < 60; i++) tick(2337);
  assert.ok(Math.abs(renderer.toneMappingExposure - open) < 0.01);
  lighting.dispose();
  assert.equal(scene.fog, null);
  assert.equal(scene.environmentRotation.y, 0);
  assert.equal(scene.backgroundRotation.y, 0);
  assert.equal(renderer.toneMappingExposure, 1.15);
  assert.equal(mat.onBeforeCompile, prior);
  assert.equal(mat.customProgramCacheKey, key);
  assert.equal(sun.intensity, 1);
});
test('rail and gallery normal maps encode unit normals and distinguish enamel, grout and metal roughness', () => {
  for (const mat of [galvanizedRail(), tunnelFinish(null, true), tunnelFinish(null, false)]) {
    assert.ok(mat.normalMap instanceof T.DataTexture);
    const data = mat.normalMap.image.data;
    assert.ok(data instanceof Uint8Array);
    let low = 255,
      high = 0;
    for (let i = 0; i < data.length; i += 4 * 41) {
      const n = Math.hypot(data[i] - 127.5, data[i + 1] - 127.5, data[i + 2] - 127.5) / 127.5;
      assert.ok(Math.abs(n - 1) < 0.02);
      low = Math.min(low, data[i + 3]);
      high = Math.max(high, data[i + 3]);
    }
    assert.ok(high - low > 44 && low > 30 && high < 250);
    mat.normalMap.dispose();
    mat.dispose();
  }
});
