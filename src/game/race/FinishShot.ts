import * as T from 'three';
import type { VehiclePhysics } from '../physics/VehiclePhysics';
import type { AICarController } from '../ai/AICarController';
import type { CarModel } from '../models/CarModel';
import type { ICircuitDefinition } from '../circuits/ICircuit';
import { streetCamera } from '../circuits/monaco/MonacoCamera';
import { anchorShadow } from '../models/ContactShadow';
import { ReplayMotion } from './ImpactReplay';

const frames = 109;
const crossing = 2.92;
export const FINISH_SECONDS = 4.75;

// Fixed-tick history is independent of the screen refresh rate. Rewind
// transforms only. Scoring and race control continue on the live timeline.
export class FinishShot {
  readonly camera = new T.PerspectiveCamera(42, 1, 0.12, 3500);
  private cars: ReplayMotion[];
  private visibility: boolean[];
  private index = 0;
  private count = 0;
  private wheelAngles = [0, 0, 0, 0];
  private wheels = new Float64Array(frames * 4);
  private side = 1;
  private retired = false;
  private lastTime = 0;
  constructor(rivals: number) {
    this.cars = Array.from({ length: 1 + rivals }, () => new ReplayMotion(frames));
    this.visibility = new Array(rivals).fill(false);
  }
  record(player: VehiclePhysics, cars: readonly AICarController[]) {
    if (this.count && this.cars[0].jumped(this.index, player)) this.count = 0;
    this.index = (this.index + 1) % frames;
    this.count = Math.min(frames, this.count + 1);
    this.cars[0].record(this.index, player);
    this.wheels.set(player.wheelRotations, this.index * 4);
    for (let i = 0; i < cars.length; i++) this.cars[i + 1].record(this.index, cars[i].physics);
  }
  begin(player: VehiclePhysics, cars: readonly AICarController[], retired: boolean) {
    if (!this.count) this.record(player, cars);
    this.retired = retired;
    this.side = player.position.z < -130 ? -1 : 1;
    this.cars[0].capture(player);
    for (let i = 0; i < cars.length; i++) {
      this.visibility[i] = cars[i].carModel.group.visible && !cars[i].retired;
      this.cars[i + 1].capture(cars[i].physics);
    }
    this.lastTime = this.sampleTime(0);
  }
  sampleTime(age: number) {
    const span = (this.count - 1) / 120;
    // Same derivative on both sides of the timing line. Coast for less
    // than half a second of driving, even for an unusually late finisher.
    const rate = span / crossing;
    return age < crossing ? (age - crossing) * rate : -0.44 * Math.expm1((-(age - crossing) * rate) / 0.44);
  }
  update(
    age: number,
    dt: number,
    aspect: number,
    model: CarModel,
    player: VehiclePhysics,
    cars: readonly AICarController[],
    id: ICircuitDefinition['id']
  ) {
    const t = this.sampleTime(age);
    const body = model.group,
      motion = this.cars[0];
    const monaco = id === 'monaco';
    if (!this.retired) {
      const travel = motion.pose(this.index, t, body, id, 0.01);
      if (model.contactShadowMesh)
        anchorShadow(body, model.contactShadowMesh, motion.yaw, player.runoff, true, monaco);
      const tick = Math.max(1 - this.count, Math.min(0, t * 120)),
        whole = Math.floor(tick);
      const k = ((this.index + frames + whole) % frames) * 4;
      for (let i = 0; i < 4; i++) {
        this.wheelAngles[i] =
          T.MathUtils.lerp(this.wheels[k + i], this.wheels[(k + 4 + i) % this.wheels.length], tick - whole) +
          (travel * motion.speed) / player.rollingRadius;
      }
      model.update(
        motion.steer,
        this.wheelAngles,
        0,
        Math.abs(motion.displayedSpeed) * 3.6,
        player.damage,
        false,
        motion.rpm,
        player.wheelSuspensionCompression,
        player.isPunctured,
        player.tireWear,
        Math.max(0, t - this.lastTime),
        0,
        0,
        dt
      );
      for (let i = 0; i < cars.length; i++) {
        const ai = cars[i],
          car = ai.carModel,
          path = this.cars[i + 1];
        car.group.visible = this.visibility[i];
        if (!car.group.visible) continue;
        const distance = path.pose(this.index, t, car.group, id, 0.01);
        if (car.contactShadowMesh)
          anchorShadow(car.group, car.contactShadowMesh, path.yaw, ai.physics.runoff, true, monaco);
        car.setImpactTime?.(
          undefined,
          undefined,
          path.wheel + (distance * path.speed) / ai.physics.rollingRadius
        );
      }
    }
    const elapsed = this.retired ? dt : Math.max(0, t - this.lastTime);
    this.lastTime = t;
    const cam = this.camera,
      p = body.position,
      yaw = body.rotation.y;
    const sweep = T.MathUtils.smootherstep(age, -0.65, 5.75);
    const orbit = Math.sin(age * 0.74);
    const across = this.side * (1.15 + 2.35 * sweep + 0.35 * orbit);
    const forward = Math.max(5.1, 5.2 / aspect) + 1.85 * (1 - sweep) + 0.42 * orbit;
    cam.aspect = aspect;
    cam.fov = 39 + sweep * 9;
    cam.updateProjectionMatrix();
    cam.position.set(
      p.x + Math.sin(yaw) * forward + Math.cos(yaw) * across,
      p.y + 0.54 + 2.12 * sweep + 0.17 * orbit,
      p.z + Math.cos(yaw) * forward - Math.sin(yaw) * across
    );
    cam.lookAt(p.x, p.y + 0.21, p.z);
    if (monaco) streetCamera(cam, p);
    return elapsed;
  }
}
