import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCloudDetailBytes,
  buildCloudShape3DBytes,
  buildCloudWeatherBytes,
} from './VolumetricCloudTextures.ts';

function channelStats(data: Uint8Array, channel: number): { min: number; max: number; mean: number } {
  let min = 255;
  let max = 0;
  let sum = 0;
  const count = data.length / 4;
  for (let i = channel; i < data.length; i += 4) {
    const v = data[i];
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return { min, max, mean: sum / count };
}

test('buildCloudWeatherBytes generates seamless varied RGBA weather fields', () => {
  const size = 64;
  const bytes = buildCloudWeatherBytes(size);
  assert.equal(bytes.length, size * size * 4);

  const cov = channelStats(bytes, 0);
  const type = channelStats(bytes, 1);
  const dens = channelStats(bytes, 2);
  const cirrus = channelStats(bytes, 3);

  assert.ok(cov.max - cov.min > 80, `Expected varied coverage, got ${JSON.stringify(cov)}`);
  assert.ok(type.max - type.min > 80, `Expected varied cloud type, got ${JSON.stringify(type)}`);
  assert.ok(dens.min >= 100 && dens.max <= 255, `Unexpected density bounds: ${JSON.stringify(dens)}`);
  assert.ok(cirrus.max > 100, `Expected bright cirrus fibers, got ${JSON.stringify(cirrus)}`);

  // Verify tileable edge continuity (left vs right column average diff stays small)
  let edgeDiff = 0;
  for (let y = 0; y < size; y++) {
    const left = bytes[(y * size + 0) * 4];
    const right = bytes[(y * size + (size - 1)) * 4];
    edgeDiff += Math.abs(left - right);
  }
  assert.ok(edgeDiff / size < 25, `Weather map seam too strong: ${edgeDiff / size}`);
});

test('buildCloudDetailBytes generates varied seamless Perlin-Worley & erosion channels', () => {
  const size = 64;
  const bytes = buildCloudDetailBytes(size);
  assert.equal(bytes.length, size * size * 4);

  for (let c = 0; c < 4; c++) {
    const stats = channelStats(bytes, c);
    assert.ok(stats.max - stats.min > 90, `Channel ${c} lacks contrast: ${JSON.stringify(stats)}`);
  }

  // Verify vertical wrap continuity for channel 0 (Perlin-Worley base)
  let edgeDiff = 0;
  for (let x = 0; x < size; x++) {
    const top = bytes[x * 4];
    const bottom = bytes[((size - 1) * size + x) * 4];
    edgeDiff += Math.abs(top - bottom);
  }
  assert.ok(edgeDiff / size < 28, `Detail map seam too strong: ${edgeDiff / size}`);
});

test('buildCloudShape3DBytes generates seamless varied 3D Perlin-Worley volume', () => {
  const size = 16;
  const bytes = buildCloudShape3DBytes(size);
  assert.equal(bytes.length, size * size * size * 4);

  for (let c = 0; c < 4; c++) {
    const stats = channelStats(bytes, c);
    assert.ok(stats.max - stats.min > 80, `3D channel ${c} lacks contrast: ${JSON.stringify(stats)}`);
  }

  // Verify Z-axis wrap continuity between slice 0 and slice size - 1
  let edgeDiff = 0;
  const sliceStride = size * size * 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i0 = (y * size + x) * 4;
      const i1 = (size - 1) * sliceStride + i0;
      edgeDiff += Math.abs(bytes[i0] - bytes[i1]);
    }
  }
  assert.ok(edgeDiff / (size * size) < 42, `3D Z seam too strong: ${edgeDiff / (size * size)}`);
});
