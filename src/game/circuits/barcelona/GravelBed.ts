// A shared, sparse height field in world space. Only tyres allocate tiles.
// One 2.56 m square stores signed relief in metres and the packed fraction.
const SCALE = 12.5;
const SIDE = 32;
const MAX_TILES = 1536;
const key = (i: number, j: number) => (i >> 5) * 65536 + (j >> 5);
const index = (i: number, j: number) => (i & 31) + SIDE * (j & 31);
const saturate = (x: number) => Math.min(1, Math.max(0, x));

class Tile {
  height = new Float32Array(SIDE * SIDE);
  packed = new Uint8Array(SIDE * SIDE);
  revision = 0;
}

export class GravelBed {
  private tiles = new Map<number, Tile>();
  revision = 0;

  clear() {
    this.tiles.clear();
    this.revision++;
  }

  // Include one extra sample for interpolation at tile boundaries.
  lastChange(minX: number, minZ: number, maxX: number, maxZ: number) {
    let latest = 0;
    for (let i = (Math.floor(minX * SCALE) - 1) >> 5; i <= (Math.ceil(maxX * SCALE) + 1) >> 5; i++)
      for (let j = (Math.floor(minZ * SCALE) - 1) >> 5; j <= (Math.ceil(maxZ * SCALE) + 1) >> 5; j++)
        latest = Math.max(latest, this.tiles.get(i * 65536 + j)?.revision ?? 0);
    return latest;
  }

  private read(i: number, j: number, layer: 'height' | 'packed') {
    return this.tiles.get(key(i, j))?.[layer][index(i, j)] ?? 0;
  }

  private sample(x: number, z: number, layer: 'height' | 'packed') {
    const i = Math.floor(x * SCALE),
      j = Math.floor(z * SCALE);
    const u = x * SCALE - i,
      v = z * SCALE - j;
    return (
      (1 - v) * ((1 - u) * this.read(i, j, layer) + u * this.read(i + 1, j, layer)) +
      v * ((1 - u) * this.read(i, j + 1, layer) + u * this.read(i + 1, j + 1, layer))
    );
  }

  heightAt(x: number, z: number) {
    return this.sample(x, z, 'height');
  }
  packingAt(x: number, z: number) {
    return this.sample(x, z, 'packed') / 255;
  }

  // Sweep a contact patch along its actual path, including lateral slides.
  // Break the trail on a teleport, reset, or first contact.
  press(
    x: number,
    z: number,
    dx: number,
    dz: number,
    sin: number,
    cos: number,
    halfWidth: number,
    weight: number,
    lock: number,
    spin: number,
    dt: number
  ) {
    const distance = Math.hypot(dx, dz);
    if (distance > 3 || weight <= 0) return;
    const steps = Math.max(1, Math.ceil(distance / 0.09));
    const amount = (weight * (distance + dt * spin * 1.65)) / steps;
    if (amount < 0.00001) return;
    const swept = distance > 0.001;
    const forwardX = swept ? dx / distance : sin,
      forwardZ = swept ? dz / distance : cos;
    const skid = Math.abs(forwardX * cos - forwardZ * sin);
    const width = halfWidth + 0.025 * skid;
    this.revision++;
    for (let step = 0; step < steps; step++) {
      const px = x - (dx * (step + 0.5)) / steps,
        pz = z - (dz * (step + 0.5)) / steps;
      for (let j = Math.ceil((pz - 0.45) * SCALE); j <= (pz + 0.45) * SCALE; j++) {
        for (let i = Math.ceil((px - 0.45) * SCALE); i <= (px + 0.45) * SCALE; i++) {
          const u = i / SCALE - px,
            v = j / SCALE - pz;
          const across = Math.abs(u * forwardZ - v * forwardX);
          const along = u * forwardX + v * forwardZ;
          const tread = saturate((width + 0.034 - across) / 0.084);
          const contact = saturate(1 - (along / 0.18) ** 2);
          const cut = contact * tread;
          const lip = contact * saturate(1 - ((across - width - 0.075) / 0.111) ** 2);
          const mound =
            tread *
            (lock * saturate(1 - ((along - 0.24) / 0.14) ** 2) +
              spin * saturate(1 - ((along + 0.25) / 0.13) ** 2));
          if (!cut && !lip && !mound) continue;
          const id = key(i, j),
            n = index(i, j);
          let tile = this.tiles.get(id);
          if (!tile) {
            if (this.tiles.size >= MAX_TILES) this.tiles.delete(this.tiles.keys().next().value!);
            this.tiles.set(id, (tile = new Tile()));
          } else if (tile.revision !== this.revision) {
            this.tiles.delete(id);
            this.tiles.set(id, tile);
          }
          tile.revision = this.revision;
          const h = tile.height[n],
            packing = tile.packed[n] / 255;
          const rake = 0.86 + 0.14 * Math.sin(i * 23.73 + j * 91.2);
          const excavation =
            cut *
            (0.145 + 0.083 * lock + 0.08 * spin + 0.035 * skid) *
            (1 - 0.66 * packing) *
            saturate(1 + h / 0.115);
          const deposit = (0.094 * lip + 0.165 * mound) * rake * saturate(1 - h / 0.075);
          tile.height[n] = Math.max(-0.115, Math.min(0.075, h + amount * (deposit - excavation)));
          tile.packed[n] = Math.round(
            255 * saturate(packing + amount * (cut * 3.2 * (1 - packing) - (lip + mound) * 1.5 * packing))
          );
        }
      }
    }
  }
}
