import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plankContact, smokeField } from './TrackEffects';

test('Intermittent skid-block contact at high speed, measured with suspension travel in metres', () => {
  const flat = [0, 0, 0, 0],
    corner = [-0.011, 0.011, -0.014, 0.014];
  let sparks = 0,
    loaded = 0;
  for (let x = 0; x < 500; x++) {
    assert.equal(plankContact(85, corner, x, -130), 0);
    const v = plankContact(316, flat, x, -130);
    assert.ok(v >= 0 && v <= 1);
    if (v > 0.18) sparks++;
    if (plankContact(243, corner, x, -130) > 0.18) loaded++;
  }
  assert.ok(sparks > 45 && sparks < 400);
  assert.ok(loaded > 20 && loaded < 400);
});
test('Smoke uses three independent repeatable fields and an opaque texture channel', () => {
  const a = smokeField(),
    b = smokeField();
  const pixels = a.image.data;
  assert.ok(pixels);
  assert.deepEqual(pixels, b.image.data);
  const channels = [new Set(), new Set(), new Set()];
  for (let i = 0; i < pixels.length; i += 4) {
    for (let j = 0; j < 3; j++) channels[j].add(pixels[i + j]);
    assert.equal(pixels[i + 3], 255);
  }
  assert.ok(channels.every((s) => s.size > 160));
  a.dispose();
  b.dispose();
});
