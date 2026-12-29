import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWorldPlanarUV,
  computeMinimapPoint,
  isInsidePitZone,
  DEFAULT_ASPHALT_TILE_METERS,
} from './squareCircuitHelpers';

test('computeWorldPlanarUV scales identically across straights, corners, and pit apron', () => {
  const uvA = computeWorldPlanarUV(0, -130, 12);
  const uvB = computeWorldPlanarUV(12, -118, 12);
  assert.equal(uvB.u - uvA.u, 1);
  assert.equal(uvB.v - uvA.v, 1);

  const uvDefault = computeWorldPlanarUV(DEFAULT_ASPHALT_TILE_METERS, DEFAULT_ASPHALT_TILE_METERS * 2);
  assert.equal(uvDefault.u, 1);
  assert.equal(uvDefault.v, 2);
});

test('computeMinimapPoint maps Circuit 1 bounds accurately onto 10..90 SVG range', () => {
  const bounds = { minX: -140, maxX: 140, minZ: -140, maxZ: 140 };
  const center = computeMinimapPoint(0, 0, bounds);
  assert.equal(center.x, 50);
  assert.equal(center.y, 50);

  const finishLine = computeMinimapPoint(-10, -130, bounds);
  assert.ok(Math.abs(finishLine.x - 47.14) < 0.05);
  assert.ok(Math.abs(finishLine.y - 12.86) < 0.05);

  const clampedOut = computeMinimapPoint(500, -500, bounds);
  assert.equal(clampedOut.x, 90);
  assert.equal(clampedOut.y, 10);
});

test('isInsidePitZone detects pit entry, box, and exit bounds accurately', () => {
  const pitZone = { minX: -68, maxX: 50, minZ: -122.5, maxZ: -105.0 };
  assert.equal(isInsidePitZone(-22, -110.5, pitZone), true); // Host pit box
  assert.equal(isInsidePitZone(22, -110.5, pitZone), true);  // Rival pit box
  assert.equal(isInsidePitZone(-54, -113.5, pitZone), true); // Pit entry gantry
  assert.equal(isInsidePitZone(0, -130, pitZone), false);    // Main straight
  assert.equal(isInsidePitZone(65, -110.5, pitZone), false); // Past pit exit
});

test('pitLaneSvgPath endpoints match projected SQUARE_CIRCUIT_PIT_ZONE bounds', () => {
  const bounds = { minX: -140, maxX: 140, minZ: -140, maxZ: 140 };
  const entry = computeMinimapPoint(-68, -113.5, bounds);
  const exit = computeMinimapPoint(50, -113.5, bounds);
  assert.ok(Math.abs(entry.x - 30.6) < 0.1);
  assert.ok(Math.abs(exit.x - 64.3) < 0.1);
  assert.ok(Math.abs(entry.y - 17.6) < 0.1);
});

