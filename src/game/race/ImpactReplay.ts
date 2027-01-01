import * as T from 'three';
import { FRACTURE_TIME } from '../damage/DebrisMath';
import type { VehiclePhysics, DamageState } from '../physics/VehiclePhysics';
import type { AICarController } from '../ai/AICarController';
import type { CarModel } from '../models/CarModel';
import type { ICircuitDefinition } from '../circuits/ICircuit';
import { projectTrack, roadAttitude } from '../circuits/barcelona/BarcelonaLayout';
import { anchorShadow } from '../models/ContactShadow';
import type { DebrisRigidBodySystem } from '../damage/DebrisRigidBodySystem';
import type { CollisionSubsystem } from '../collisions/CollisionSubsystem';
import type { ParticleSystem } from '../particles/ParticleSystem';

const { lerp, clamp, smootherstep } = T.MathUtils;
const SAMPLES = 16;
const STRIDE = 5;
const TICK = 1 / 120;
const AFTER = 2.25;
const deformation = [
  'frontCrumple',
  'rearCrumple',
  'frontWingLeftDamage',
  'frontWingRightDamage',
  'wingDamageAmount',
  'suspensionLeft',
  'suspensionRight',
  'suspensionCamberFL',
  'suspensionCamberFR',
  'suspensionCamberRL',
  'suspensionCamberRR',
] as const;

// Only presentation is rewound. Never integrate a second collision, apply a
// penalty twice or move the real car through a timing gate during the replay.
class Motion {
  samples = new Float64Array(SAMPLES * STRIDE);
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  vx = 0;
  vz = 0;
  spin = 0;
  speed = 0;
  wheel = 0;
  record(i: number, ph: VehiclePhysics) {
    const k = i * STRIDE,
      a = this.samples;
    a[k] = ph.position.x;
    a[k + 1] = ph.position.y;
    a[k + 2] = ph.position.z;
    a[k + 3] = ph.yaw;
    a[k + 4] = ph.wheelRotations[0];
  }
  capture(ph: VehiclePhysics) {
    const s = Math.sin(ph.yaw),
      c = Math.cos(ph.yaw);
    this.speed = ph.speed;
    this.vx = s * ph.speed + c * ph.lateralSpeed;
    this.vz = c * ph.speed - s * ph.lateralSpeed;
    this.spin = ph.angularVelocity;
  }
  pose(index: number, t: number, group: T.Group, barcelona: boolean, drag: number) {
    const a = this.samples;
    const sub = clamp(t / TICK, 1 - SAMPLES, 0),
      whole = Math.floor(sub);
    const i = ((index + whole + SAMPLES) % SAMPLES) * STRIDE,
      j = (i + STRIDE) % a.length;
    const u = sub - whole;
    const step = t <= 0 ? 0 : -Math.expm1(-drag * t) / drag;
    this.wheel = lerp(a[i + 4], a[j + 4], u);
    this.x = lerp(a[i], a[j], u) + this.vx * step;
    this.z = lerp(a[i + 2], a[j + 2], u) + this.vz * step;
    const diff = a[j + 3] - a[i + 3];
    this.yaw = a[i + 3] + Math.atan2(Math.sin(diff), Math.cos(diff)) * u + this.spin * step;
    const surface = barcelona ? roadAttitude(this.x, this.z, this.yaw) : undefined;
    this.y = surface ? surface.y + 0.35 : lerp(a[i + 1], a[j + 1], u);
    group.position.set(this.x, this.y, this.z);
    group.rotation.set(surface?.pitch ?? 0, this.yaw, surface?.roll ?? 0, 'YXZ');
    return step;
  }
}

export class ImpactReplay {
  readonly camera = new T.PerspectiveCamera(46, 1, 0.06, 420);
  private cars = Array.from({ length: 20 }, () => new Motion());
  private previous = {} as DamageState;
  private damage = {} as DamageState;
  private wheelAngles = [0, 0, 0, 0];
  private wheelSamples = new Float64Array(4 * SAMPLES);
  private contact = new T.Vector3();
  private target = new T.Vector3();
  private forward = new T.Vector3();
  private velocity = new T.Vector3();
  private index = 0;
  private count = 0;
  private elapsed = 0;
  private lead = 0;
  private normalYaw = 0;
  private clearance = 0;
  private side = 1;
  private strength = 0;
  private struck?: AICarController;
  private struckMotion?: Motion;
  // The retired driver's physics are already stopped. Use the pose and
  // damped velocity at release, without writing back into the race.
  rivalLaunch(ph: VehiclePhysics) {
    const m = this.struckMotion;
    if (!m || this.struck?.physics !== ph) return ph;
    const s = Math.sin(m.yaw),
      c = Math.cos(m.yaw),
      k = Math.exp(-1.8 * Math.max(0, this.time));
    return {
      position: this.struck.carModel.group.position,
      yaw: m.yaw,
      speed: (s * m.vx + c * m.vz) * k,
      lateralSpeed: (c * m.vx - s * m.vz) * k,
      angularVelocity: m.spin * k,
    };
  }
  private panel?: T.Group;
  active = false;
  get complete() {
    return this.active && this.elapsed >= this.lead + AFTER;
  }
  get time() {
    // Hermite ramp into contact, then a short high-speed exposure with a
    // gradual return towards real time as the fragments spread out.
    const t = this.elapsed - this.lead;
    if (t < 0) return 0.085 * t - (0.14 * t * t) / this.lead;
    return 0.085 * t + 0.045 * t * t;
  }
  record(player: VehiclePhysics, cars: AICarController[]) {
    if (this.active) return;
    this.cars[0].record(this.index, player);
    this.wheelSamples.set(player.wheelRotations, this.index * 4);
    for (let i = 0; i < cars.length; i++) this.cars[i + 1].record(this.index, cars[i].physics);
    this.index = (this.index + 1) % SAMPLES;
    this.count = Math.min(SAMPLES - 1, this.count + 1);
  }
  rememberDamage(player: VehiclePhysics) {
    Object.assign(this.previous, player.damage);
  }
  begin(
    player: VehiclePhysics,
    cars: AICarController[],
    x: number,
    z: number,
    kmh: number,
    other?: VehiclePhysics,
    nx = 0,
    nz = 0
  ) {
    if (this.active || !Number.isFinite(x + z + kmh)) return;
    if (this.previous.overallHealth === undefined) this.rememberDamage(player);
    this.active = true;
    this.clearance = 0;
    this.elapsed = 0;
    this.lead = (this.count * TICK) / 0.225;
    this.strength = clamp(kmh / 155, 0.42, 1);
    this.contact.set(x, player.position.y, z);
    if (Math.hypot(nx, nz) < 0.5) {
      nx = player.position.x - x;
      nz = player.position.z - z;
    }
    this.normalYaw = Math.atan2(nx, nz);
    this.side = Math.sin(player.yaw - this.normalYaw) > 0 ? -1 : 1;
    const index = cars.findIndex((c) => c.physics === other);
    this.struck = cars[index];
    this.struckMotion = index >= 0 ? this.cars[index + 1] : undefined;
    this.struck?.carModel.setImpactTime?.(-1);
    this.wheelSamples.set(player.wheelRotations, this.index * 4);
    for (let i = 0; i <= cars.length; i++) {
      const ph = i === 0 ? player : cars[i - 1].physics;
      this.cars[i].record(this.index, ph);
      this.cars[i].capture(ph);
    }
    if (!other) {
      // Project out any residual inward velocity at a solid barrier.
      const m = this.cars[0],
        dx = Math.sin(this.normalYaw),
        dz = Math.cos(this.normalYaw);
      const approach = Math.min(0, m.vx * dx + m.vz * dz);
      m.vx -= dx * approach;
      m.vz -= dz * approach;
    }
    // Never rewind through a reset or a hidden Safety Car relocation.
    const a = this.cars[0].samples;
    for (let n = 1; n <= this.count; n++) {
      const i = ((this.index - n + SAMPLES) % SAMPLES) * STRIDE,
        j = (i + STRIDE) % a.length;
      if (Math.hypot(a[i] - a[j], a[i + 2] - a[j + 2]) > 3) {
        this.lead = ((n - 1) * TICK) / 0.225;
        break;
      }
    }
  }
  reset() {
    this.struck?.carModel.setImpactTime?.();
    this.struckMotion = undefined;
    if (this.struck?.retired) this.struck.carModel.group.visible = false;
    this.struck = this.panel = undefined;
    this.active = false;
    this.index = this.count = this.elapsed = this.lead = 0;
  }
  private damageAt(final: DamageState, t: number) {
    const from = this.previous,
      d = this.damage;
    if (t <= 0) return from;
    if (t >= 0.09) return final;
    Object.assign(d, final);
    const f = smootherstep(t, 0, 0.09);
    for (const key of deformation) d[key] = lerp(from[key], final[key], f);
    // Keep an already broken wing broken. Release only the parts that the
    // collision solver actually tore off, from the endplates inwards.
    if (t < FRACTURE_TIME.endplate) {
      d.endplateLeftDetached = from.endplateLeftDetached;
      d.endplateRightDetached = from.endplateRightDetached;
    }
    if (t < FRACTURE_TIME.flap) {
      d.frontWingLeftUpperFlapDetached = from.frontWingLeftUpperFlapDetached;
      d.frontWingRightUpperFlapDetached = from.frontWingRightUpperFlapDetached;
      d.rearWingLeftDetached = from.rearWingLeftDetached;
      d.rearWingRightDetached = from.rearWingRightDetached;
    }
    if (t < FRACTURE_TIME.main) {
      d.frontWingLeftDetached = from.frontWingLeftDetached;
      d.frontWingRightDetached = from.frontWingRightDetached;
    }
    return d;
  }
  update(
    dt: number,
    aspect: number,
    circuit: ICircuitDefinition,
    player: VehiclePhysics,
    model: CarModel,
    cars: AICarController[],
    debris: DebrisRigidBodySystem,
    particles: ParticleSystem,
    collisions: CollisionSubsystem
  ) {
    const before = this.time;
    this.elapsed = Math.min(this.lead + AFTER, this.elapsed + dt);
    const t = this.time,
      simDt = Math.max(0, t) - Math.max(0, before);
    const barcelona = circuit.id === 'barcelona_catalunya';
    const body = model.group,
      motion = this.cars[0];
    const travel = motion.pose(this.index, t, body, barcelona, 2.1);
    const kick = t > 0 ? Math.sin(t * 35) * Math.exp(-t * 9) * this.strength : 0;
    body.rotation.x += player.pitch - 0.062 * kick * Math.cos(this.normalYaw - player.yaw);
    body.rotation.z += player.roll + 0.07 * kick * Math.sin(this.normalYaw - player.yaw);
    if (model.contactShadowMesh) anchorShadow(body, model.contactShadowMesh, motion.yaw, player.runoff);
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i],
        group = car.carModel.group;
      if (car !== this.struck && (!group.visible || car.retired)) continue;
      if (car === this.struck) group.visible = true;
      const path = this.cars[i + 1];
      const distance = path.pose(this.index, t, group, barcelona, car === this.struck ? 1.8 : 0.01);
      if (car === this.struck && dt > 0) {
        const shadow = car.carModel.contactShadowMesh;
        if (shadow) anchorShadow(group, shadow, path.yaw, car.physics.runoff);
        car.carModel.setImpactTime?.(
          t,
          car.physics.damage,
          path.wheel + (distance * path.speed) / car.physics.rollingRadius
        );
      }
    }
    const sample = Math.min(0, t / TICK);
    const offset = Math.floor(sample);
    const k = ((this.index + SAMPLES + offset) % SAMPLES) * 4;
    for (let i = 0; i < 4; i++)
      this.wheelAngles[i] =
        t < 0
          ? lerp(
              this.wheelSamples[k + i],
              this.wheelSamples[(k + 4 + i) % this.wheelSamples.length],
              sample - offset
            )
          : player.wheelRotations[i] + (travel * motion.speed) / player.rollingRadius;
    if (dt > 0)
      model.update(
        player.visualSteerAngle,
        this.wheelAngles,
        0,
        Math.abs(motion.speed) * 3.6,
        this.damageAt(player.damage, t),
        false,
        player.rpm,
        player.wheelSuspensionCompression,
        t < 0 ? undefined : player.isPunctured,
        player.tireWear,
        t - before,
        0
      );
    if (simDt > 0) {
      this.forward.set(Math.sin(motion.yaw), 0, Math.cos(motion.yaw));
      this.velocity.set(motion.vx, 0, motion.vz).multiplyScalar(Math.exp(-2.1 * t));
      debris.update(simDt, collisions, particles, undefined, particles.elevationAt ?? 0);
      particles.update(simDt, body.position, this.forward, this.velocity);
      this.panel ??= debris.focus(this.contact.x, this.contact.z, 'player');
    }
    this.clearance *= Math.exp(-4 * dt);
    this.frame(aspect, body.position, t, barcelona, collisions);
  }
  private frame(
    aspect: number,
    centre: T.Vector3,
    t: number,
    barcelona: boolean,
    collisions: CollisionSubsystem
  ) {
    const cam = this.camera,
      u = clamp((this.elapsed - this.lead) / AFTER, 0, 1);
    const reveal = smootherstep(u, 0.08, 0.98);
    const hit = smootherstep(t, -0.12, 0) * (1 - smootherstep(t, 0, 0.17));
    this.target.copy(centre).lerp(this.contact, 0.33 * hit);
    this.target.y += 0.16;
    if (this.panel?.parent) {
      const offset = this.panel.position.distanceTo(centre);
      this.target.lerp(this.panel.position, Math.min(0.24, 1.3 / Math.max(1, offset)) * reveal);
    }
    // Start on the free side of the impact plane. A low tracking lens
    // cranes up over the carbon trail, without crossing the struck barrier.
    const angle = this.normalYaw + this.side * (1.24 - 0.67 * reveal - 0.17 * (1 - hit) * (1 - reveal));
    const radius = (6.55 - 1.05 * hit + 1.6 * reveal) * clamp(1.19 / aspect, 1, 2.7);
    const recoil = t > 0 ? Math.exp(-t * 15) * this.strength : 0;
    cam.position.set(
      centre.x + Math.sin(angle) * radius,
      centre.y + 1.18 + 2.7 * reveal + 0.11 * recoil * Math.sin(102 * t),
      centre.z + Math.cos(angle) * radius
    );
    if (barcelona)
      cam.position.y = Math.max(cam.position.y, projectTrack(cam.position.x, cam.position.z).y + 0.65);
    // Check the actual sightline, including adjacent wall segments on
    // corner exits. Raise the lens instead of clipping it through a barrier.
    const dx = cam.position.x - this.target.x,
      dz = cam.position.z - this.target.z;
    for (const wall of collisions.getObstaclesNear(centre.x, centre.z)) {
      if (!wall.isWallSegment || !wall.p1 || !wall.p2) continue;
      const ex = wall.p2.x - wall.p1.x,
        ez = wall.p2.z - wall.p1.z;
      const cross = dx * ez - dz * ex;
      if (Math.abs(cross) < 0.00001) continue;
      const ax = wall.p1.x - this.target.x,
        az = wall.p1.z - this.target.z;
      const fraction = (ax * ez - az * ex) / cross,
        along = (ax * dz - az * dx) / cross;
      if (fraction <= 0 || fraction >= 1.4) continue;
      // Ease into the rise before the ray crosses an endpoint. Decay the
      // clearance after passing it so small gaps cannot snap the lens down.
      const margin = Math.max(0, -along, along - 1) * Math.hypot(ex, ez);
      if (margin >= 2) continue;
      const weight = (1 - smootherstep(margin, 0, 2)) * (1 - smootherstep(fraction, 1, 1.4));
      this.clearance = Math.max(this.clearance, weight * Math.min(7, 1.65 / fraction));
    }
    cam.position.y = Math.max(cam.position.y, centre.y + this.clearance);
    cam.aspect = aspect;
    cam.fov = 47 + 4 * hit - 6 * reveal;
    cam.lookAt(this.target);
    cam.rotateZ(0.023 * this.side * (1 - reveal) + 0.018 * recoil * Math.sin(78 * t));
    cam.updateProjectionMatrix();
  }
}
