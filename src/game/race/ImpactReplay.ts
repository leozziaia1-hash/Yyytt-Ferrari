import * as Monaco from '../circuits/monaco/MonacoLayout';
import {streetCamera,tunnelShade} from '../circuits/monaco/MonacoCamera';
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
const STRIDE = 10;
const TICK = 1 / 120;
const APPROACH_RATE = 0.225;
const AFTER = 3;
// Integral of a smooth speed ramp. At the join the approach and the
// fracture have identical playback rates, even with a short history.
function aftermath(seconds: number) {
  const u = clamp((seconds - 0.45) / 2, 0, 1);
  const finish = Math.max(0, seconds - 2.45);
  const v = finish / (AFTER - 2.45);
  // Reach 1x at the last frame so the settling debris continues at
  // precisely the same rate when control passes to the repair prompt.
  return 0.065 * seconds + 0.64 * u ** 3 * (1 - 0.5 * u) + finish * (0.32 + 0.615 * v * v * (1 - 0.5 * v));
}
const SETTLE = aftermath(AFTER);
const deformation = [
  'frontCrumple',
  'rearCrumple',
  'frontWingLeftDamage',
  'frontWingRightDamage',
  'frontWingLeftTetherHealth',
  'frontWingRightTetherHealth',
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
export class ReplayMotion {
  readonly samples: Float64Array;
  constructor(private readonly capacity = SAMPLES) {
    this.samples = new Float64Array(capacity * STRIDE);
  }
  jumped(i: number, ph: VehiclePhysics) {
    const k = i * STRIDE;
    return (this.samples[k] - ph.position.x) ** 2 + (this.samples[k + 2] - ph.position.z) ** 2 > 25;
  }
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  vx = 0;
  vz = 0;
  spin = 0;
  speed = 0;
  wheel = 0;
  rate = 1;
  rpm = 0;
  steer = 0;
  displayedSpeed = 0;
  record(i: number, ph: VehiclePhysics) {
    const k = i * STRIDE,
      a = this.samples;
    a[k] = ph.position.x;
    a[k + 1] = ph.position.y;
    a[k + 2] = ph.position.z;
    a[k + 3] = ph.yaw;
    a[k + 4] = ph.wheelRotations[0];
    a[k + 5] = ph.pitch;
    a[k + 6] = ph.roll;
    a[k + 7] = ph.visualSteerAngle;
    a[k + 8] = ph.speed;
    a[k + 9] = ph.rpm;
  }
  capture(ph: VehiclePhysics) {
    const s = Math.sin(ph.yaw),
      c = Math.cos(ph.yaw);
    this.speed = ph.speed;
    this.vx = s * ph.speed + c * ph.lateralSpeed;
    this.vz = c * ph.speed - s * ph.lateralSpeed;
    this.spin = ph.angularVelocity;
  }
  pose(index: number, t: number, group: T.Group, id: ICircuitDefinition['id'], drag: number) {
    const a = this.samples;
    const sub = clamp(t / TICK, 1 - this.capacity, 0),
      whole = Math.floor(sub);
    const i = ((index + whole + this.capacity) % this.capacity) * STRIDE,
      j = (i + STRIDE) % a.length;
    const u = sub - whole;
    // Only the two cars in the crash settle. Differentiate the same
    // distance curve for the wheels, airborne fragments and particle trails.
    const stop = drag > 1 ? clamp(t / SETTLE, 0, 1) : 0;
    const coast = Math.max(0, t) * (1 - stop * 0.5);
    const step = -Math.expm1(-drag * coast) / drag;
    this.rate = (1 - stop) * Math.exp(-drag * coast);
    this.displayedSpeed = lerp(a[i + 8], a[j + 8], u) * this.rate;
    this.rpm = lerp(a[i + 9], a[j + 9], u);
    this.steer = lerp(a[i + 7], a[j + 7], u);
    this.wheel = lerp(a[i + 4], a[j + 4], u);
    this.x = lerp(a[i], a[j], u) + this.vx * step;
    this.z = lerp(a[i + 2], a[j + 2], u) + this.vz * step;
    const diff = a[j + 3] - a[i + 3];
    this.yaw = a[i + 3] + Math.atan2(Math.sin(diff), Math.cos(diff)) * u + this.spin * step;
    const surface = id !== 'square_apex' ? (id==='monaco'?Monaco.roadAttitude:roadAttitude)(this.x, this.z, this.yaw) : undefined;
    this.y = surface ? surface.y + 0.35 : lerp(a[i + 1], a[j + 1], u);
    group.position.set(this.x, this.y, this.z);
    group.rotation.set(
      (surface?.pitch ?? 0) + lerp(a[i + 5], a[j + 5], u),
      this.yaw,
      (surface?.roll ?? 0) + lerp(a[i + 6], a[j + 6], u),
      'YXZ'
    );
    return step;
  }
}

export class ImpactReplay {
  readonly camera = new T.PerspectiveCamera(46, 1, 0.06, 420);
  private cars = Array.from({ length: 20 }, () => new ReplayMotion());
  private previous = {} as DamageState;
  private damage = {} as DamageState;
  private wheelAngles = [0, 0, 0, 0];
  private wheelSamples = new Float64Array(4 * SAMPLES);
  private compressionSamples = new Float64Array(4 * SAMPLES);
  private wheelSlip = [0, 0, 0, 0];
  private suspension = [0, 0, 0, 0];
  private panelOffset = new T.Vector3();
  private aimOffset = new T.Vector3();
  private lateralHit = 0;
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
  private struckMotion?: ReplayMotion;
  // The retired driver's physics are already stopped. Use the pose and
  // damped velocity at release, without writing back into the race.
  rivalLaunch(ph: VehiclePhysics) {
    const m = this.struckMotion;
    if (!m || this.struck?.physics !== ph) return ph;
    return this.launch(m, this.struck.carModel.group.position);
  }
  playerLaunch(ph: VehiclePhysics, position: T.Vector3) {
    return this.active ? this.launch(this.cars[0], position) : ph;
  }
  get speed() {
    return this.cars[0].displayedSpeed;
  }
  get rpm() {
    return this.cars[0].rpm;
  }
  fractureDirection(point: T.Vector3, out: T.Vector3) {
    const m = this.cars[0];
    // Centrifugal spray from the break, biased away from the contact plane.
    return out
      .set(
        Math.sin(this.normalYaw) + 0.36 * (point.x - m.x),
        0.62,
        Math.cos(this.normalYaw) + 0.36 * (point.z - m.z)
      )
      .normalize();
  }
  private launch(m: ReplayMotion, position: T.Vector3) {
    const s = Math.sin(m.yaw),
      c = Math.cos(m.yaw),
      k = m.rate;
    return {
      position,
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
    if (t < 0) return 0.065 * t - (0.16 * t * t) / this.lead;
    return aftermath(t);
  }
  record(player: VehiclePhysics, cars: AICarController[]) {
    if (this.active) return;
    this.cars[0].record(this.index, player);
    this.wheelSamples.set(player.wheelRotations, this.index * 4);
    this.compressionSamples.set(player.wheelSuspensionCompression, this.index * 4);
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
    this.lead = (this.count * TICK) / APPROACH_RATE;
    this.strength = clamp(kmh / 155, 0.42, 1);
    this.contact.set(x, player.position.y, z);
    if (Math.hypot(nx, nz) < 0.5) {
      nx = player.position.x - x;
      nz = player.position.z - z;
    }
    this.normalYaw = Math.atan2(nx, nz);
    this.lateralHit = Math.sin(this.normalYaw - player.yaw);
    this.side = this.lateralHit < 0 ? -1 : 1;
    this.panelOffset.set(0, 0, 0);
    const index = cars.findIndex((c) => c.physics === other);
    this.struck = cars[index];
    this.struckMotion = index >= 0 ? this.cars[index + 1] : undefined;
    this.struck?.carModel.setImpactTime?.(-1);
    this.wheelSamples.set(player.wheelRotations, this.index * 4);
    this.compressionSamples.set(player.wheelSuspensionCompression, this.index * 4);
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
      m.speed = Math.sin(player.yaw) * m.vx + Math.cos(player.yaw) * m.vz;
      m.samples[this.index * STRIDE + 8] = m.speed;
    }
    // Never rewind through a reset or a hidden Safety Car relocation.
    const a = this.cars[0].samples;
    for (let n = 1; n <= this.count; n++) {
      const i = ((this.index - n + SAMPLES) % SAMPLES) * STRIDE,
        j = (i + STRIDE) % a.length;
      if (Math.hypot(a[i] - a[j], a[i + 2] - a[j + 2]) > 3) {
        this.lead = ((n - 1) * TICK) / APPROACH_RATE;
        break;
      }
    }
    // Capture the incoming wheel speed from the last two clean samples.
    // The difference from the new ground speed bleeds off as the tyre skids.
    const prev = ((this.index + SAMPLES - 1) % SAMPLES) * 4;
    const older = ((this.index + SAMPLES - 2) % SAMPLES) * 4;
    for (let i = 0; i < 4; i++) {
      const incoming = (this.wheelSamples[prev + i] - this.wheelSamples[older + i]) / TICK;
      this.wheelSlip[i] =
        this.lead * APPROACH_RATE >= 2 * TICK
          ? clamp(incoming - this.cars[0].speed / player.rollingRadius, -310, 310)
          : 0;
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
    if (t >= 0.12) return final;
    Object.assign(d, final);
    // Compression travels from the struck corner into the tub. Both
    // geometric and numeric detach gates must agree for the Ferrari.
    const left = t - Math.max(0, -this.lateralHit) * 0.009;
    const right = t - Math.max(0, this.lateralHit) * 0.009;
    for (const key of deformation) {
      const local =
        key.includes('Left') || key.endsWith('L')
          ? left
          : key.includes('Right') || key.endsWith('R')
            ? right
            : t;
      const flex = key.startsWith('suspension')
        ? smootherstep(local, 0.012, 0.108)
        : key.startsWith('frontWing')
          ? smootherstep(local, 0, 0.074)
          : smootherstep(local, 0.004, 0.094);
      d[key] = lerp(from[key], final[key], flex);
    }
    for (const side of ['Left', 'Right'] as const) {
      const local = side === 'Left' ? left : right;
      const wing = `frontWing${side}Damage` as const;
      const cap =
        local < FRACTURE_TIME.endplate
          ? 0.35
          : local < FRACTURE_TIME.flap
            ? 0.55
            : local < FRACTURE_TIME.main
              ? 0.88
              : 1;
      d[wing] = Math.min(d[wing], Math.max(from[wing], cap));
      if (local < FRACTURE_TIME.endplate) d[`endplate${side}Detached`] = from[`endplate${side}Detached`];
      if (local < FRACTURE_TIME.flap) {
        d[`frontWing${side}UpperFlapDetached`] = from[`frontWing${side}UpperFlapDetached`];
        d[`rearWing${side}Detached`] = from[`rearWing${side}Detached`];
      }
      if (local < FRACTURE_TIME.main) d[`frontWing${side}Detached`] = from[`frontWing${side}Detached`];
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
    const monaco = circuit.id === 'monaco';
    const body = model.group,
      motion = this.cars[0];
    const travel = motion.pose(this.index, t, body, circuit.id, 2.1);
    // Sprung mass reacts in three modes. The hubs compensate for the
    // chassis motion, leaving the tyres planted until a suspension breaks.
    const age = Math.max(0, t);
    const impulse = this.strength * Math.exp(-age * 8.5) * (1 - smootherstep(age, 0.46, SETTLE));
    const pitch = -0.037 * impulse * Math.sin(age * 39) * Math.cos(this.normalYaw - player.yaw);
    const roll = 0.053 * impulse * Math.sin(age * 32) * this.lateralHit;
    const heave = -0.021 * impulse * Math.sin(age * 53) * Math.exp(-age * 3);
    body.rotation.x += pitch;
    body.rotation.z += roll;
    body.position.y += heave;
    if (model.contactShadowMesh) anchorShadow(body, model.contactShadowMesh, motion.yaw, player.runoff,true,monaco);
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i],
        group = car.carModel.group;
      if (car !== this.struck && (!group.visible || car.retired)) continue;
      if (car === this.struck) group.visible = true;
      const path = this.cars[i + 1];
      const distance = path.pose(this.index, t, group, circuit.id, car === this.struck ? 1.8 : 0.01);
      if (car === this.struck) {
        const angle = this.normalYaw - car.physics.yaw;
        group.rotation.x += 0.03 * impulse * Math.sin(age * 40) * Math.cos(angle);
        group.rotation.z -= 0.04 * impulse * Math.sin(age * 33) * Math.sin(angle);
        group.position.y += heave * 0.75;
        if (!dt) continue;
        const shadow = car.carModel.contactShadowMesh;
        if (shadow) anchorShadow(group, shadow, path.yaw, car.physics.runoff,true,monaco);
        car.carModel.setImpactTime?.(
          t,
          car.physics.damage,
          path.wheel + (distance * path.speed) / car.physics.rollingRadius
        );
      }
    }
    const sample = clamp(t / TICK, 1 - SAMPLES, 0);
    const offset = Math.floor(sample);
    const k = ((this.index + SAMPLES + offset) % SAMPLES) * 4;
    for (let i = 0; i < 4; i++) {
      const baseline = lerp(
        this.compressionSamples[k + i],
        this.compressionSamples[(k + 4 + i) % this.compressionSamples.length],
        sample - offset
      );
      this.suspension[i] =
        baseline +
        clamp(pitch * (i < 2 ? 1.65 : -1.65) - roll * (i % 2 === 0 ? -0.92 : 0.92) - heave, -0.065, 0.065);
      this.wheelAngles[i] =
        t < 0
          ? lerp(
              this.wheelSamples[k + i],
              this.wheelSamples[(k + 4 + i) % this.wheelSamples.length],
              sample - offset
            )
          : this.wheelSamples[k + i] +
            (travel * motion.speed) / player.rollingRadius -
            (this.wheelSlip[i] * Math.expm1(-age * (i < 2 ? 18 : 13))) / (i < 2 ? 18 : 13);
    }
    if (dt > 0)
      model.update(
        motion.steer,
        this.wheelAngles,
        0,
        Math.abs(motion.displayedSpeed) * 3.6,
        this.damageAt(player.damage, t),
        false,
        motion.rpm,
        this.suspension,
        t < 0 ? undefined : player.isPunctured,
        player.tireWear,
        t - before,
        0,
        0,
        dt
      );
    if (simDt > 0) {
      this.forward.set(Math.sin(motion.yaw), 0, Math.cos(motion.yaw));
      this.velocity.set(motion.vx, 0, motion.vz).multiplyScalar(motion.rate);
      debris.update(simDt, collisions, particles, undefined, particles.elevationAt ?? 0);
      particles.update(simDt, body.position, this.forward, this.velocity);
      if (before < 0.12 || !this.panel?.parent)
        this.panel = debris.focus(this.contact.x, this.contact.z, 'player');
      if (this.panel?.parent) this.aimOffset.subVectors(this.panel.position, body.position).clampLength(0, 4);
      else this.aimOffset.set(0, 0, 0);
      this.panelOffset.lerp(this.aimOffset, -Math.expm1(-10 * dt));
    }
    this.clearance *= Math.exp(-2.8 * dt);
    this.frame(aspect, body.position, t, circuit.id, collisions);
  }
  private frame(
    aspect: number,
    centre: T.Vector3,
    t: number,
    id: ICircuitDefinition['id'],
    collisions: CollisionSubsystem
  ) {
    const cam = this.camera,
      u = clamp((this.elapsed - this.lead) / AFTER, 0, 1);
    // Continuous tracking shot: skim the contact patch, follow the
    // largest released panel briefly, then pull up to the settled wreck.
    const approach = this.lead ? smootherstep(this.elapsed, 0, this.lead) : 1;
    const breakout = smootherstep(t, 0, 0.14);
    const reveal = smootherstep(u, 0.13, 0.98);
    const hit = approach * (1 - breakout);
    const follow = smootherstep(t, 0.018, 0.105) * (1 - smootherstep(u, 0.54, 0.91));
    this.target
      .copy(centre)
      .lerp(this.contact, 0.34 * hit)
      .addScaledVector(this.panelOffset, 0.22 * follow);
    this.target.y += 0.14 - 0.48 * reveal;
    const angle = this.normalYaw + this.side * (1.29 - 0.14 * approach - 0.16 * breakout - 0.58 * reveal);
    const radius = (6.65 - 1.1 * hit + 1.65 * reveal) * clamp(1.19 / aspect, 1, 2.85);
    const recoil = t > 0 ? Math.exp(-t * 18) * this.strength : 0;
    const sway = 0.075 * recoil * Math.sin(t * 90);
    cam.position.set(
      centre.x + Math.sin(angle) * radius + Math.cos(angle) * sway,
      centre.y + 1.38 - 0.52 * hit + 2.52 * reveal + 0.105 * recoil * Math.sin(112 * t),
      centre.z + Math.cos(angle) * radius - Math.sin(angle) * sway
    );
    if (id === 'barcelona_catalunya')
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
      if (margin >= 3) continue;
      const weight = (1 - smootherstep(margin, 0, 3)) * (1 - smootherstep(fraction, 1, 1.4));
      this.clearance = Math.max(this.clearance, weight * Math.min(7, 1.65 / fraction));
    }
    cam.position.y = Math.max(cam.position.y, centre.y + this.clearance);
    if(id==='monaco'){
      const point=Monaco.projectTrack(centre.x,centre.z);
      if(tunnelShade(point.s)>.1)streetCamera(cam,centre);
      cam.position.y=Math.max(cam.position.y,Monaco.projectTrack(cam.position.x,cam.position.z).y+.7);
    }
    cam.aspect = aspect;
    cam.fov = 48 + 3 * hit - 6 * reveal;
    cam.lookAt(this.target);
    cam.rotateZ(0.023 * this.side * (1 - reveal) + 0.018 * recoil * Math.sin(78 * t));
    cam.updateProjectionMatrix();
  }
}
