import { gravelAt, pitApron, projectTrack, runOffWidth, STEP } from './BarcelonaLayout';
import { GravelBed } from './GravelBed';
import type { CarInputs, VehiclePhysics } from '../../physics/VehiclePhysics';

const unit = (v: number) => Math.min(1, Math.max(0, v));
const approach = (a: number, b: number, rate: number, dt: number) => b + (a - b) * Math.exp(-rate * dt);

// The renderer chooses the shoulder material at the midpoint of each half survey step.
export function contactAt(x: number, z: number, halfTread: number) {
  const p = projectTrack(x, z);
  const side = Math.sign(p.lateral);
  const s = (Math.floor(p.s / (STEP / 2)) + 0.5) * (STEP / 2);
  const penetration = Math.abs(p.lateral) - p.halfWidth - runOffWidth(s, side);
  const fraction = pitApron(s, side) ? 0 : unit(0.5 + penetration / (2 * halfTread));
  const gravel = fraction > 0 && gravelAt(s, side);
  return { y: p.y, gravel: gravel ? fraction : 0, grass: gravel ? 0 : fraction,
    depth: gravel ? unit(penetration / 1.5) : 0 };
}

export class WheelContact {
  x = 0; y = 0; z = 0;
  gravel = 0;
  grass = 0;
  grip = 1;
  dirt = 0;
  sink = 0;
  travel = 0;
  spin = 0;
  relief = 0;
  compaction = 0;
  get loose() { return this.gravel + this.grass; }
}

// The car's local +X points to the right, +Z to the nose. All forces below
// are mass-normalised (m/s²), sinkage and suspension displacement in metres.
export class BarcelonaRunoff {
  constructor(public bed = new GravelBed()) {}

  readonly wheels = Array.from({ length: 4 }, () => new WheelContact());
  loose = 0;
  gravel = 0;
  heave = 0;
  pitch = 0;
  roll = 0;
  film = 0;
  private resistance = 0;
  private moment = 0;
  private dig = 0;
  private spinTime = 0;

  reset() {
    for (const w of this.wheels) Object.assign(w, new WheelContact());
    this.loose = this.gravel = this.heave = this.pitch = this.roll = this.film = 0;
    this.resistance = this.moment = this.dig = this.spinTime = 0;
  }

  sample(car: VehiclePhysics, dt: number, drive: number, loads?: Float32Array, brake = 0) {
    const sin = Math.sin(car.yaw), cos = Math.cos(car.yaw);
    const speed = Math.hypot(car.speed, car.lateralSpeed);
    const slow = unit(1 - speed / 6);
    const slide = unit(Math.abs(car.lateralSpeed) / 8);
    let loadSum = 0;
    for (let i = 0; i < 4; i++) loadSum += loads?.[i] ?? 0.25;
    this.resistance = this.moment = this.loose = this.gravel = 0;
    let rise = 0;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const axle = i < 2 ? 1.8 : -1.8;
      const arm = (i < 2 ? 0.845 : 0.804) * (i % 2 ? 1 : -1);
      const load = (loads?.[i] ?? 0.25) / loadSum;
      const lastX = w.x, lastZ = w.z, wasGravel = w.gravel;
      w.x = car.position.x + sin * axle + cos * arm;
      w.z = car.position.z + cos * axle - sin * arm;
      const hit = contactAt(w.x, w.z, i < 2 ? 0.15 : 0.19);
      w.y = hit.y;
      w.gravel = hit.gravel;
      w.grass = hit.grass;
      this.loose += w.loose * 0.25;
      this.gravel += w.gravel * 0.25;
      if (w.loose) {
        const pickup = (w.gravel + w.grass * 0.32) * (speed + (i >= 2 ? drive * 7 : 0));
        w.dirt = approach(w.dirt, 1, pickup * 0.105, dt);
      } else {
        w.dirt *= Math.exp(-speed * dt / 27);
        if (w.dirt < 0.002) w.dirt = 0;
      }
      w.grip = 1 - 0.81 * w.gravel - 0.63 * w.grass - 0.15 * w.dirt * (1 - w.loose);
      const lock = unit((brake - .66) / .34) * unit(speed / 5);
      const spin = i >= 2 ? this.dig : 0;
      const bump = Math.sin(w.x * 5.3 + w.z * 3.2) + .52 * Math.sin(w.z * 8.6 - w.x * 6.4);
      const skim = unit((speed - 24) / 39);
      const skip = skim * unit((bump - .25) * .85);
      w.compaction = w.relief = 0;
      if (w.gravel) {
        w.compaction = this.bed.packingAt(w.x, w.z);
        w.relief = this.bed.heightAt(w.x, w.z) * w.gravel;
        w.y += w.relief;
        w.grip += w.gravel * (.065 * w.compaction - .09 * skip);
        if (wasGravel) this.bed.press(w.x, w.z, w.x - lastX, w.z - lastZ, sin, cos,
          i < 2 ? .15 : .19, w.gravel * (.54 + 1.84 * load) * (1 - .28 * skim - .5 * skip),
          lock, spin, dt);
      }
      // A packed rut carries more load. Its depth already contributes to
      // wheel travel, so only sink into the remaining loose layer.
      const sink = w.gravel * ((.018 + .024 * hit.depth + .026 * slow) *
        (1 - .45 * w.compaction) * (1 - .34 * skim) + .066 * spin);
      w.sink = approach(w.sink, sink * (.77 + .92 * load), w.gravel ? 9 : 26, dt);
      w.travel = bump * unit(speed / 10) * (.014 * w.gravel + .007 * w.grass) +
        .023 * skip * w.gravel + w.relief - w.sink;
      rise += w.travel;
      const ridge = unit(w.relief / .045);
      const plough = w.gravel * ((2.65 + 1.35 * hit.depth + .21 * Math.min(speed, 65)
        + 2.2 * slide + 2.8 * this.dig) * (1 - .18 * w.compaction - .26 * skip)
        + 3.3 * ridge + 1.65 * lock) + w.grass * (.78 + .105 * speed);
      this.resistance += load * plough;
      // Only part of the lateral load transfer acts through the contact
      // patch in loose fill. This avoids a self-sustaining spin on a uniform bed.
      this.moment += (0.20 + load * 0.20) * plough * arm;
      w.spin = i >= 2 ? w.loose * unit((drive - 0.17) / 0.83) * (0.46 + 0.54 * slow) : 0;
    }
    const [fl, fr, rl, rr] = this.wheels;
    // A trench needs sustained wheelspin. Short throttle pulses allow a
    // digital controller to achieve the same recovery as a gentle pedal.
    this.spinTime = drive > 0.6 && rl.gravel + rr.gravel > 0.6 && car.gear > 0 ? this.spinTime + dt : 0;
    const bury = this.spinTime < 0.45 ? 0 : (rl.gravel + rr.gravel) * 0.5 * slow * unit((drive - 0.6) / 0.32);
    this.dig = approach(this.dig, bury, bury > 0 ? 1.65 : 3.5, dt);
    this.film = approach(this.film, 1, this.loose * speed * 0.022, dt);
    this.film *= Math.exp(-dt * speed / 1800);
    // When the plank rests on the ridge between the tyres it carries
    // part of the load. Limit chassis drop while the wheels keep digging.
    const bottomed = unit((-rise * .22 - .055) / .04) * this.gravel;
    this.resistance += bottomed * (1.1 + 1.8 * this.dig);
    this.heave = approach(this.heave, Math.max(-.073, rise * .22), 18, dt);
    this.pitch = approach(this.pitch, (rl.travel + rr.travel - fl.travel - fr.travel) / 9, 15, dt);
    this.roll = approach(this.roll, (fr.travel + rr.travel - fl.travel - rl.travel) / 4.6, 14, dt);
    if (!this.loose && Math.abs(this.heave) < 0.00001) this.heave = this.pitch = this.roll = 0;
  }

  // Subtract resistance from momentum, never reverse the direction of travel.
  longitudinal(car: VehiclePhysics, drive: number, brake: number, other: number, dt: number) {
    const rear = (this.wheels[2].loose + this.wheels[3].loose) * 0.5;
    const bed = (this.wheels[2].gravel + this.wheels[3].gravel) * 0.5;
    const push = 5.55 + 0.6 * unit(1 - Math.abs(car.speed) / 5);
    const cap = 3.75 * (1 - bed) + push * bed * (1 - 0.63 * this.dig);
    const thrust = drive + rear * (Math.sign(drive) * Math.min(cap, Math.abs(drive)) - drive);
    const v = car.speed + (thrust + other) * dt;
    const stop = Math.min(Math.abs(brake), 32 * (1 - this.loose) + 5.1 * this.loose - 2.4 * this.gravel);
    return Math.sign(v) * Math.max(0, Math.abs(v) - dt * (this.resistance + stop));
  }

  steer(car: VehiclePhysics, inputs: CarInputs, dt: number, target: number, response: number, damping: number) {
    const speed = Math.abs(car.speed);
    const rear = (this.wheels[2].loose + this.wheels[3].loose) * 0.5;
    const pull = this.moment * Math.sign(car.speed) * unit(speed / 7);
    const softness = this.loose * 0.75 + rear * 0.25;
    const rate = response * (1 - softness) ** 2 + 3.4 * softness;
    const yaw = target + pull * (0.115 + 0.055 * inputs.brake)
      + rear * Math.sign(car.steerAngle * car.speed) * Math.min(0.29, Math.abs(car.steerAngle) * speed * 0.014) * inputs.throttle;
    car.angularVelocity = approach(car.angularVelocity, yaw, rate, dt);
    // Rotate the velocity vector into the new body frame before lateral friction.
    const delta = car.angularVelocity * dt * softness;
    const u = car.speed, v = car.lateralSpeed;
    car.speed = u * Math.cos(delta) + v * Math.sin(delta);
    car.lateralSpeed = (v * Math.cos(delta) - u * Math.sin(delta)) *
      Math.exp(-dt * (damping * (1 - softness) ** 3 + 1.35 * softness));
    car.isDrifting ||= Math.abs(car.lateralSpeed) > 1.15;
  }

  suspension(car: VehiclePhysics, dt: number, locked: boolean) {
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const chassis = this.heave + (i % 2 ? 0.82 : -0.82) * this.roll - (i < 2 ? 1.8 : -1.8) * this.pitch;
      car.wheelSuspensionCompression[i] += w.travel - chassis;
      if (locked) continue;
      car.wheelRotations[i] += (car.gear < 0 ? -1 : 1) * w.spin * 18 * dt / car.rollingRadius;
      car.wheelSlipRatios[i] = Math.max(car.wheelSlipRatios[i], w.spin, w.loose * unit(Math.abs(car.lateralSpeed) / 8));
    }
  }
}
