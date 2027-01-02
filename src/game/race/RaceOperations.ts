import * as T from 'three';
import type { CareerRaceManager } from '../career/CareerRaceManager';
import { ImpactBlend } from './ImpactBlend';
import { ImpactReplay } from './ImpactReplay';
import { projectTrack, roadAttitude } from '../circuits/barcelona/BarcelonaLayout';
import * as Monaco from '../circuits/monaco/MonacoLayout';
import { RivalService } from '../pit/RivalService';
import { buildCourseVehicle } from './CourseVehicle';
import { road } from './Formation';

export class RaceOperations {
  readonly blend = new ImpactBlend();
  readonly impact = new ImpactReplay();
  private car = buildCourseVehicle();
  vehicle = this.car.root;
  private services: RivalService[] = [];
  private wheelTravel = 0;
  private clock = 0;
  private sceneRoot = new T.Group();
  private lastShot = false;
  get holdingImpact() { return this.lastShot; }

  // Keep the wreck framed while the repair prompt is up. A failed or
  // skipped replay must fall back to the driving camera.
  finishImpact() {
    this.lastShot = this.impact.complete;
    this.impact.reset();
  }

  decisionCamera(pending: boolean, main: T.PerspectiveCamera) {
    if (!pending) this.lastShot = false;
    if (!this.lastShot) return main;
    const camera = this.impact.camera;
    if (camera.aspect !== main.aspect) {
      camera.aspect = main.aspect;
      camera.updateProjectionMatrix();
    }
    return camera;
  }

  constructor(scene: T.Scene, boxes: number) {
    this.vehicle.visible = false;
    this.sceneRoot.add(this.vehicle, this.blend.quad);
    for (let i = 0; i < boxes; i++) {
      const bay = new RivalService();
      this.services.push(bay);
      this.sceneRoot.add(bay.group);
    }
    scene.add(this.sceneRoot);
  }
  // Compile and upload the vehicle and impact effects behind the loading
  // screen, with the same lighting and output colour space as a race frame.
  warmup(renderer: T.WebGLRenderer, scene: T.Scene, impactAssets: T.Object3D[] = []) {
    const cam = new T.PerspectiveCamera(60, 1, 0.05, 14);
    cam.position.set(0, 1.5, -6);
    cam.lookAt(0, 0.9, 0);
    const clip = renderer.getScissor(new T.Vector4());
    const test = renderer.getScissorTest();
    // Nested pit, impact and exhaust lights must match the live render pass.
    this.blend.prepare(renderer);
    const assets = [this.vehicle, this.blend.quad, ...impactAssets];
    const roots = assets.filter((o) => !o.visible);
    const culled: T.Object3D[] = [];
    const empty: T.InstancedMesh[] = [];
    const streams: T.InstancedBufferGeometry[] = [];
    try {
      for (const root of assets)
        root.traverse((node) => {
          if (node.frustumCulled) {
            culled.push(node);
            node.frustumCulled = false;
          }
          if (
            node instanceof T.Mesh &&
            node.geometry instanceof T.InstancedBufferGeometry &&
            node.geometry.instanceCount === 0
          ) {
            streams.push(node.geometry);
            node.geometry.instanceCount = 1;
          }
          if (node instanceof T.InstancedMesh && node.count === 0) {
            empty.push(node);
            node.count = 1;
          }
        });
      for (const o of roots) o.visible = true;
      renderer.setScissorTest(true);
      renderer.setScissor(0, 0, 4, 4);
      renderer.render(scene, cam);
    } finally {
      for (const o of roots) o.visible = false;
      for (const o of culled) o.frustumCulled = true;
      for (const o of empty) o.count = 0;
      for (const stream of streams) stream.instanceCount = 0;
      renderer.setScissor(clip);
      renderer.setScissorTest(test);
    }
  }
  service(race: CareerRaceManager, dt: number, camera: T.Vector3) {
    let n = 0,
      occupied = false;
    for (const car of race.aiCars) {
      if (!car.isInPitLane || car.retired) continue;
      const offset = car.physics.position.x - car.team.pitStallX;
      if (offset < -14 || offset > 8) continue;
      // Do not duplicate the crew when a second car queues for the same bay.
      if (
        !car.isStationaryInBox &&
        race.aiCars.some(
          (other) =>
            other !== car &&
            other.team.pitStallX === car.team.pitStallX &&
            other.isInPitLane &&
            !other.retired &&
            other.physics.position.x > car.physics.position.x &&
            other.physics.position.x <= other.team.pitStallX + 8
        )
      )
        continue;
      if (car.team.pitStallX === 22) occupied = true;
      const dist = (camera.x - car.team.pitStallX) ** 2 + (camera.z + 110.5) ** 2 + camera.y ** 2;
      if (dist < 100 ** 2) {
        // Reuse a crew per occupied bay. Grow only on overlapping stops.
        if (n === this.services.length) this.services.push(new RivalService());
        const bay = this.services[n++];
        if (!bay.group.parent) this.sceneRoot.add(bay.group);
        bay.update(car, dt, race.totalRaceTime, dist > 42 ** 2);
      }
    }
    for (; n < this.services.length; n++) {
      const group = this.services[n].group;
      group.visible = false;
      if (group.parent) group.removeFromParent();
    }
    return occupied;
  }
  update(race: CareerRaceManager, dt: number) {
    const sc = race.safety;
    const circuit = race.activeCircuit;
    this.vehicle.visible = sc.active || sc.separated;
    if (!this.vehicle.visible) return;
    this.clock += dt;
    const barcelona = circuit.id === 'barcelona_catalunya';
    const a = road(circuit, sc.s);
    const apron = T.MathUtils.smootherstep(sc.pitRun, barcelona ? 275 : 24, barcelona ? 315 : 47);
    const offset = sc.pitOffset + (barcelona ? 5 : 8) * apron;
    const monaco = circuit.id === 'monaco';
    const branch = monaco && sc.pitOffset > 0 ? Monaco.courseCarPit(sc.remaining, sc.pitRun) : null;
    const x = branch?.x ?? a.x - a.dz * offset + sc.pitRun;
    const z = branch?.z ?? a.z + a.dx * offset;
    const y = barcelona && offset ? projectTrack(x, z).y : a.y;
    const path = this.vehicle.position;
    const step = Math.hypot(x - path.x, z - path.z);
    const tangent = Math.atan2(a.dx, a.dz);
    const yaw =
      step > 0.0001 && step < 3
        ? Math.atan2(x - path.x, z - path.z)
        : step <= 0.0001
          ? this.vehicle.rotation.y
          : tangent;
    const delta = yaw - this.vehicle.rotation.y;
    const steer =
      step > 0.0001 && step < 3
        ? T.MathUtils.clamp((Math.atan2(Math.sin(delta), Math.cos(delta)) * 2.7) / step, -0.52, 0.52)
        : 0;
    if (step < 3) this.wheelTravel += step;
    path.set(x, y + 0.008, z);
    const tilt = monaco ? Monaco.roadAttitude(x, z, yaw) : barcelona ? roadAttitude(x, z, yaw) : undefined;
    this.vehicle.rotation.set((tilt?.pitch ?? 0) + (sc.braking ? 0.012 : 0), yaw, tilt?.roll ?? 0, 'YXZ');
    this.car.update(this.clock, this.wheelTravel, sc.leaving > 0, sc.braking, steer);
  }
  dispose() {
    this.blend.dispose();
    this.impact.reset();
    this.sceneRoot.removeFromParent();
    for (const b of this.services) {
      b.group.removeFromParent();
      b.dispose();
    }
    this.sceneRoot.traverse((m) => {
      if (m instanceof T.Mesh && !(m instanceof T.SkinnedMesh)) {
        m.geometry.dispose();
        m.material.map?.dispose();
        m.material.dispose();
      }
    });
  }
}
