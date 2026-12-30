import * as THREE from 'three';
import type { VehiclePhysics } from '../../physics/VehiclePhysics';
import type { ParticleSystem } from '../../particles/ParticleSystem';
import { projectTrack } from './BarcelonaLayout';
import type { GravelBed } from './GravelBed';
import type { BarcelonaRunoff } from './BarcelonaRunoff';

const random = Math.random;
const STONES = 640;

class Trail {
  dust = 0;
  chips = 0;
}

class Chip {
  x = 0; y = 0; z = 0;
  vx = 0; vy = 0; vz = 0;
  floor = 0;
  radius = 0;
  age = 0;
  life = 0;
  bounce = 0;
  color = new THREE.Color();
}

/** One bounded set of draw calls for the whole field, including rivals. */
export class BarcelonaSpray {
  readonly group = new THREE.Group();
  private paths = new WeakMap<BarcelonaRunoff, Trail[]>();
  private readonly pool = Array.from({ length: STONES }, () => new Chip());
  private readonly pose = new THREE.Object3D();
  private readonly stone = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }), STONES
  );
  private readonly shade = new THREE.InstancedMesh(
    new THREE.CircleGeometry(1, 6), new THREE.MeshBasicMaterial({ color: 0x351e0c, transparent: true, opacity: 0.35, depthWrite: false }), STONES
  );
  private readonly settled = new THREE.InstancedMesh(this.stone.geometry, this.stone.material, STONES);
  private next = 0;
  private resting = 0;
  private live = 0;

  constructor(private bed?: GravelBed) {
    this.group.name = 'Montmeló · áridos';
    for (const mesh of [this.stone, this.shade, this.settled]) {
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(mesh);
    }
    this.stone.receiveShadow = true;
    this.settled.receiveShadow = true;
    this.shade.renderOrder = 2;
  }

  emit(car: VehiclePhysics, particles: Pick<ParticleSystem, 'emitRunoffDust'>, dt: number, player = false) {
    const surface = car.runoff;
    if (!surface) return;
    let paths = this.paths.get(surface);
    if (!paths) {
      if (!surface.loose) return;
      this.paths.set(surface, paths = Array.from({ length: 4 }, () => new Trail()));
    }
    const span = Math.min(0.08, dt);
    const sin = Math.sin(car.yaw), cos = Math.cos(car.yaw);
    const vx = sin * car.speed + cos * car.lateralSpeed, vz = cos * car.speed - sin * car.lateralSpeed;
    const speed = Math.hypot(vx, vz);
    for (let i = 0; i < 4; i++) {
      const t = paths[i], w = surface.wheels[i];
      const residual = (1 - w.loose) * w.dirt ** 2;
      const energy = Math.min(1.3, (speed + 17 * w.spin + Math.abs(car.lateralSpeed)) / 36);
      const amount = w.gravel + w.grass * 0.14 + 0.24 * residual;
      if (!amount || energy < 0.006) continue;
      const side = i % 2 ? 1 : -1;
      const budget = span * amount * (player ? 1 : 0.48);
      t.dust += budget * Math.min(1, energy * 1.9) * (i < 2 ? 14 : 21);
      while (t.dust >= 1) {
        t.dust--;
        const back = random() * span;
        const lateral = (side * (0.3 + random() * 1.9) + random() - 0.5) * energy;
        const carry = 0.14 + random() * 0.18;
        particles.emitRunoffDust(w.x - vx * back, w.y, w.z - vz * back,
          vx * carry + cos * lateral, vz * carry - sin * lateral, energy, w.grass > 0, residual);
      }
      t.chips += budget * (w.grass ? 0 : 1) * (i < 2 ? 110 : 192) * energy;
      while (t.chips >= 1) {
        t.chips--;
        const c = this.pool[this.next];
        this.next = (this.next + 1) % STONES;
        const back = random() * span, spread = (random() - 0.5) * 0.32;
        c.x = w.x - back * vx + cos * spread;
        c.z = w.z - back * vz - sin * spread;
        c.floor = w.y;
        c.y = c.floor + 0.046;
        const lateral = (side * 2.3 + (random() - 0.5) * 9) * energy;
        const roll = random() * 0.42;
        const kick = (car.gear < 0 ? -1 : 1) * (1.4 + random() * 6) * w.spin;
        c.vx = vx * roll + cos * lateral - sin * kick;
        c.vz = vz * roll - sin * lateral - cos * kick;
        c.vy = 0.6 + (0.8 + random() ** 2 * 5.2) * energy;
        c.age = c.bounce = 0;
        c.life = 1.15 + random() * 0.95;
        c.radius = (0.006 + 0.022 * random() ** 2) * (1 - 0.42 * residual);
        c.color.setHSL(0.065 + random() * 0.051, 0.09 + random() * 0.26, 0.09 + random() ** 2 * 0.59);
        this.live = STONES;
      }
    }
  }

  step(dt: number) {
    if (!this.live) return;
    const pose = this.pose;
    let n = 0, shadows = 0;
    for (const c of this.pool) {
      if (c.age >= c.life) continue;
      c.age += dt;
      const drag = Math.exp(-dt * (0.29 + 0.008 / c.radius));
      c.vx *= drag; c.vz *= drag;
      c.x += c.vx * dt; c.z += c.vz * dt;
      c.y += (c.vy - 4.905 * dt) * dt;
      c.vy -= 9.81 * dt;
      if (c.y < c.floor + 0.42) c.floor = projectTrack(c.x, c.z).y + (this.bed?.heightAt(c.x, c.z) ?? 0);
      if (c.y < c.floor + c.radius) {
        c.y = c.floor + c.radius;
        c.vy = Math.abs(c.vy) * (0.28 + 0.18 * random());
        c.vx *= 0.56; c.vz *= 0.56;
        if (++c.bounce > 3 || c.vy < .32) {
          const r = c.radius;
          pose.position.set(c.x, c.floor + r * .48, c.z);
          pose.rotation.set(.16, c.age * 17, .18);
          pose.scale.set(r * 1.28, r * .75, r);
          pose.updateMatrix();
          const mesh = this.settled;
          mesh.setMatrixAt(this.resting, pose.matrix);
          mesh.setColorAt(this.resting, c.color);
          mesh.count = Math.min(STONES, mesh.count + 1);
          mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = true;
          this.resting = (this.resting + 1) % STONES;
          c.life = 0;
          continue;
        }
      }
      const r = c.radius * Math.min(1, Math.max(0, c.life - c.age) * 8);
      pose.position.set(c.x, c.y, c.z);
      pose.rotation.set(c.age * 26, c.x + c.age * 17, c.age * 9);
      pose.scale.set(r * 1.28, r * 0.75, r);
      pose.updateMatrix();
      this.stone.setMatrixAt(n, pose.matrix);
      this.stone.setColorAt(n++, c.color);
      const h = c.y - c.floor;
      if (h < 0.35) {
        pose.position.set(c.x + h * 0.89, c.floor + 0.016, c.z + h * 0.82);
        pose.rotation.set(-Math.PI / 2, 0, 0);
        pose.scale.setScalar(r * (1.5 - 4 * h));
        pose.updateMatrix();
        this.shade.setMatrixAt(shadows++, pose.matrix);
      }
    }
    this.stone.count = this.live = n;
    this.shade.count = shadows;
    this.shade.instanceMatrix.needsUpdate = this.stone.instanceMatrix.needsUpdate = true;
    if (this.stone.instanceColor) this.stone.instanceColor.needsUpdate = true;
  }

  clear() {
    this.paths = new WeakMap();
    this.next = this.resting = this.live = 0;
    this.stone.count = this.shade.count = this.settled.count = 0;
    for (const chip of this.pool) chip.life = 0;
  }

  dispose() {
    this.group.removeFromParent();
    this.settled.dispose();
    for (const mesh of [this.shade, this.stone]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
  }
}
