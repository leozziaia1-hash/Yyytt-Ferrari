/**
 * Pure soundtrack randomization & non-repeating shuffle queue helpers.
 */

export function pickInitialTrackIndex(
  trackCount: number,
  lastTrackIndex: number | null,
  rng: () => number = Math.random
): number {
  if (trackCount <= 1) return 0;

  const hasValidLast =
    lastTrackIndex !== null &&
    Number.isInteger(lastTrackIndex) &&
    lastTrackIndex >= 0 &&
    lastTrackIndex < trackCount;

  if (!hasValidLast) {
    const idx = Math.floor(rng() * trackCount);
    return Math.max(0, Math.min(trackCount - 1, idx));
  }

  const candidates: number[] = [];
  for (let i = 0; i < trackCount; i++) {
    if (i !== lastTrackIndex) {
      candidates.push(i);
    }
  }
  const pick = Math.floor(rng() * candidates.length);
  return candidates[Math.max(0, Math.min(candidates.length - 1, pick))];
}

export function buildShuffleQueue(
  trackCount: number,
  currentIndex: number,
  excludeCurrent: boolean,
  rng: () => number = Math.random
): number[] {
  if (trackCount <= 0) return [];
  if (trackCount === 1) return excludeCurrent ? [] : [0];

  const indices: number[] = [];
  for (let i = 0; i < trackCount; i++) {
    if (excludeCurrent && i === currentIndex) continue;
    indices.push(i);
  }

  // Fisher-Yates shuffle
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  // Prevent immediate back-to-back repeat when queue begins after a cycle finishes
  if (!excludeCurrent && indices.length > 1 && indices[0] === currentIndex) {
    const swapIdx = indices.length - 1;
    [indices[0], indices[swapIdx]] = [indices[swapIdx], indices[0]];
  }

  return indices;
}
