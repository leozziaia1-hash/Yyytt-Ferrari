import test from 'node:test';
import assert from 'node:assert/strict';
import { pickInitialTrackIndex, buildShuffleQueue } from './soundtrackShuffle';

test('pickInitialTrackIndex avoids repeating lastTrackIndex and visits all tracks', () => {
  const trackCount = 7;
  const seen = new Set<number>();

  for (let last = 0; last < trackCount; last++) {
    for (let step = 0; step < 20; step++) {
      const rng = () => step / 20;
      const picked = pickInitialTrackIndex(trackCount, last, rng);
      assert.notEqual(picked, last);
      assert.ok(picked >= 0 && picked < trackCount);
      seen.add(picked);
    }
  }

  assert.equal(seen.size, trackCount);
});

test('pickInitialTrackIndex handles null or out-of-range lastTrackIndex cleanly', () => {
  assert.equal(pickInitialTrackIndex(7, null, () => 0.0), 0);
  assert.equal(pickInitialTrackIndex(7, null, () => 0.999), 6);
  assert.equal(pickInitialTrackIndex(7, -1, () => 0.5), 3);
  assert.equal(pickInitialTrackIndex(7, 99, () => 0.5), 3);
  assert.equal(pickInitialTrackIndex(1, 0, () => 0.9), 0);
});

test('buildShuffleQueue excludes current track on initial cycle and contains all remaining tracks once', () => {
  const queue = buildShuffleQueue(7, 2, true, () => 0.42);
  assert.equal(queue.length, 6);
  assert.ok(!queue.includes(2));
  assert.deepEqual([...queue].sort((a, b) => a - b), [0, 1, 3, 4, 5, 6]);
});

test('buildShuffleQueue prevents immediate back-to-back repeat when reshuffling full playlist', () => {
  for (let current = 0; current < 7; current++) {
    const queue = buildShuffleQueue(7, current, false, () => 0.99);
    assert.equal(queue.length, 7);
    assert.notEqual(queue[0], current);
    assert.deepEqual([...queue].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6]);
  }
});
