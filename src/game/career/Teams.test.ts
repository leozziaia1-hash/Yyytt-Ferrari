import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gridSizes, raceField } from './CareerTypes';
import { teamSettings, TEAMS } from './Teams';
import { panels } from '../models/TeamPaint';

test('2026 roster uses unique numbers, IDs and driver codes', () => {
  const roster = TEAMS.map((t) => t.drivers).flat();
  assert.equal(new Set(TEAMS.map((t) => t.id)).size, 11);
  assert.equal(new Set(roster.map((d) => d[1])).size, 22);
  assert.equal(new Set(roster.map((d) => d[2])).size, 22);
});

test('each selectable driver fits every grid, without duplicate seats or pit box conflicts', () => {
  for (const team of TEAMS)
    for (const seat of [0, 1])
      for (const size of gridSizes) {
        const selected = teamSettings(team, seat);
        const field = raceField(selected, size);
        assert.equal(field.length, size);
        assert.equal(field[0].driverCode, team.drivers[seat][1]);
        assert.equal(field[0].teamId, team.id);
        assert.equal(new Set(field.map((car) => car.id)).size, size);
        assert.equal(new Set(field.map((car) => car.driverNumber)).size, size);
        const count = Math.min(size, TEAMS.length);
        assert.equal(new Set(field.map((car) => car.teamId)).size, count);
        assert.equal(new Set(field.map((car) => car.pitStallX)).size, count);
        const boxes = [...new Set(field.map(car => car.pitStallX))].sort((a,b) => a-b);
        for (let i=1;i<boxes.length;i++) {
          // The two jack operators reach 4.14 m and 3.66 m from their cars.
          assert.ok(boxes[i] - boxes[i-1] >= 8.5);
        }
        for (const car of field) {
          assert.ok(Number.isFinite(car.pitStallX));
          assert.ok(field.filter((c) => c.pitStallX === car.pitStallX).every((c) => c.teamId === car.teamId));
        }
      }
});

test('all painted surfaces in the Ferrari GLB are covered, excluding mechanical textures', () => {
  const glb = readFileSync(new URL('../../../public/models/ferrari-16.glb', import.meta.url));
  const manifest = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
  const mechanical = new Set(['twill', 'grill', 'tread', 'wall', 'wallR', 'display']);
  const keys = new Set<string>();
  for (const material of manifest.materials) {
    const key = material.extras?.mapKey;
    if (key && !mechanical.has(key)) keys.add(key);
  }
  assert.deepEqual(panels, keys);
});
