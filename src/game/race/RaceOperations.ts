import * as T from 'three';
import type { CareerRaceManager } from '../career/CareerRaceManager';
import type { ICircuitDefinition } from '../circuits/ICircuit';
import { projectTrack, sampleTrack, roadAttitude } from '../circuits/barcelona/BarcelonaLayout';
import { TrackPose } from '../ai/Racecraft';
import { RivalService, TrackWorker } from '../pit/RivalService';
import { buildCourseVehicle } from './CourseVehicle';
import type { SafetyCar } from './SafetyCar';

function road(circuit: ICircuitDefinition, s: number) {
  if (circuit.id === 'barcelona_catalunya') return sampleTrack(s);
  s = ((s % circuit.totalLength) + circuit.totalLength) % circuit.totalLength;
  const pts = circuit.waypoints;
  let a = 0,
    b = pts.length;
  while (a + 1 < b) {
    const mid = (a + b) >>> 1;
    if (pts[mid].accumulatedDistance! <= s) a = mid;
    else b = mid;
  }
  const p = pts[a],
    q = pts[b % pts.length];
  const f = T.MathUtils.clamp((s - p.accumulatedDistance!) / p.segmentLength!, 0, 1);
  const yaw = p.yaw + Math.atan2(Math.sin(q.yaw - p.yaw), Math.cos(q.yaw - p.yaw)) * (f - 0.5);
  return {
    x: T.MathUtils.lerp(p.x, q.x, f),
    z: T.MathUtils.lerp(p.z, q.z, f),
    y: 0,
    dx: Math.sin(yaw),
    dz: Math.cos(yaw),
    halfWidth: 8,
  };
}

// The cutaway uses its own camera. The game freezes both lap clocks and
// physics until the player's view returns, never steering for the player.
export class RaceOperations {
  private car = buildCourseVehicle();
  vehicle = this.car.root;
  private shot = new T.PerspectiveCamera(43, 1, 0.1, 500);
  private workers = [new TrackWorker(12), new TrackWorker(13), new TrackWorker(14)];
  private services: RivalService[] = [];
  private previous?: SafetyCar;
  private activeBefore = false;
  private clock = 0;
  intro = 0;
  private sceneRoot = new T.Group();
  private tool = new T.Group();
  private cloth = new T.Mesh(
    new T.PlaneGeometry(0.77, 0.48, 10, 3),
    new T.MeshStandardMaterial({ color: 0xffd21a, side: T.DoubleSide })
  );
  private hazard = new T.Vector3();
  private pose = new TrackPose();
  private eye = new T.Vector3();
  private target = new T.Vector3();
  constructor(scene: T.Scene, boxes: number) {
    this.vehicle.visible = false;
    this.sceneRoot.add(this.vehicle);
    for (const w of this.workers) {
      w.tint.set(0xff4900);
      w.root.visible = false;
      this.sceneRoot.add(w.root);
    }
    const pole = new T.Mesh(
      new T.CylinderGeometry(0.013, 0.013, 1.12, 8),
      new T.MeshStandardMaterial({ color: 0xededed })
    );
    pole.position.y = 0.4;
    this.cloth.position.set(0.387, 0.71, 0);
    this.tool.add(pole, this.cloth);
    this.workers[0].rig.rightArmIK.hand.add(this.tool);
    const broom = new T.Group();
    const shaft = new T.Mesh(new T.CylinderGeometry(0.014, 0.014, 1.42, 8), pole.material);
    shaft.position.y = 0.71;
    const brush = new T.Mesh(
      new T.BoxGeometry(0.52, 0.095, 0.113),
      new T.MeshStandardMaterial({ color: 0x31343d })
    );
    brush.position.y = 0.048;
    broom.add(shaft, brush);
    this.workers[1].root.add(broom);
    broom.name = 'Escoba';
    const crate = new T.Mesh(
      new T.BoxGeometry(0.47, 0.27, 0.39),
      new T.MeshStandardMaterial({ color: 0xe37b14, roughness: 0.5 })
    );
    crate.name = 'Recogida';
    this.workers[2].root.add(crate);
    for (let i = 0; i < boxes; i++) {
      const bay = new RivalService();
      this.services.push(bay);
      this.sceneRoot.add(bay.group);
    }
    scene.add(this.sceneRoot);
  }
  reset() {
    this.intro = 0;
    this.activeBefore = false;
    this.vehicle.visible = false;
    for (const w of this.workers) w.root.visible = false;
    for (const b of this.services) b.group.visible = false;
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
  update(race: CareerRaceManager, dt: number, main: T.PerspectiveCamera, player: T.Vector3, inPit: boolean) {
    const sc = race.safety;
    const circuit = race.activeCircuit;
    if (sc !== this.previous) {
      if (this.previous) this.reset();
      this.previous = sc;
    }
    if (sc.active && !this.activeBefore && !inPit && !race.playerDone) this.intro = 3.2;
    this.activeBefore = sc.active;
    const departing = !sc.active && sc.green > 1.3;
    if (!sc.active && !departing) {
      this.vehicle.visible = false;
      for (const w of this.workers) w.root.visible = false;
      this.intro = 0;
      return main;
    }
    this.intro = Math.max(0, this.intro - dt);
    this.clock += dt;
    this.vehicle.visible = true;
    const departure = departing ? (3 - sc.green) * sc.speed : 0;
    const distance = sc.s - this.intro * sc.speed + departure;
    const a = road(circuit, distance);
    const offset = T.MathUtils.smoothstep(sc.leaving, 0, 1) * (a.halfWidth - 1.6);
    this.vehicle.position.set(a.x - a.dz * offset, a.y + 0.008, a.z + a.dx * offset);
    const yaw = Math.atan2(a.dx, a.dz);
    const barcelona = circuit.id === 'barcelona_catalunya';
    const tilt = barcelona ? roadAttitude(this.vehicle.position.x, this.vehicle.position.z, yaw) : undefined;
    this.vehicle.rotation.set(tilt?.pitch ?? 0, yaw, tilt?.roll ?? 0, 'YXZ');
    const ahead = road(circuit, distance + 4);
    const steer = Math.atan2(a.dz * ahead.dx - a.dx * ahead.dz, a.dx * ahead.dx + a.dz * ahead.dz) * 0.72;
    this.car.update(
      this.clock,
      sc.travel - this.intro * sc.speed + departure,
      sc.leaving > 0,
      departing ? T.MathUtils.smoothstep(sc.green, 1.3, 2.35) : 1,
      steer
    );
    const site = sc.incident;
    if (site) {
      const p = this.pose.locate(circuit.waypoints, site.x, site.z, 0, 0);
      const lane = road(circuit, p.s);
      const side = p.d < 0 ? -1 : 1;
      // Start the intervention in the broadcast shot, easing into the
      // live cleanup without jumping back to the shoulder at handover.
      const t =
        site.age + Math.max(0, 4.2 * (1 - T.MathUtils.smoothstep(this.intro, 1.55, 3.2)) - site.age * 0.53);
      const guard = Math.min(lane.halfWidth - 0.9, Math.max(3, Math.abs(p.d)));
      const start = side * (lane.halfWidth - 0.65);
      const end = side * guard;
      this.hazard.set(site.x, player.y, site.z);
      const traffic =
        player.distanceToSquared(this.hazard) < 26 ** 2 ||
        race.aiCars.some(
          (c) => !c.retired && c.speedMs > 4 && c.position.distanceToSquared(this.hazard) < 32 ** 2
        );
      const reach = traffic ? end : T.MathUtils.clamp(p.d, -lane.halfWidth + 1, lane.halfWidth - 1);
      const sweep = Math.sin(this.clock * 4);
      for (let i = 0; i < 3; i++) {
        const w = this.workers[i],
          flag = i === 0;
        w.root.visible = true;
        const work = flag ? 0 : T.MathUtils.smoothstep(t, 0.5, 4) * (1 - T.MathUtils.smoothstep(t, 9, 13));
        const lateral = T.MathUtils.lerp(start, reach, work);
        const along = flag ? -6 : i === 1 ? -1.35 : 1.55;
        const x = lane.x + along * lane.dx - lateral * lane.dz,
          z = lane.z + along * lane.dz + lateral * lane.dx;
        const y = barcelona ? projectTrack(x, z).y : 0;
        const heading = Math.atan2(lane.dx, lane.dz) + (flag ? Math.PI + side * 0.4 : i === 2 ? Math.PI : 0);
        const f = flag ? 0.36 : i === 1 ? 0.59 + sweep * 0.14 : 0.53;
        const crouch = T.MathUtils.smoothstep(t, 4, 6) * (1 - T.MathUtils.smoothstep(t, 8, 9));
        const h = flag ? 1.34 + 0.23 * sweep : i === 1 ? 0.87 + 0.05 * sweep : 0.82 - crouch * 0.48;
        w.pose(
          x,
          y,
          z,
          heading,
          dt,
          this.clock,
          x + f * Math.sin(heading),
          y + h,
          z + f * Math.cos(heading),
          flag ? 0.28 : 0.12
        );
        if (flag) this.hazard.set(lane.x - reach * lane.dz, y, lane.z + reach * lane.dx);
        else if (i === 1) {
          const broom = w.root.getObjectByName('Escoba')!;
          broom.position.set(0, 0, f + 0.29);
          broom.rotation.x = -0.32;
        } else w.root.getObjectByName('Recogida')!.position.set(0, h - 0.13, f);
      }
      this.tool.rotation.set(0.22 + sweep * 0.42, 0, 0.92 * sweep);
      const pos = this.cloth.geometry.attributes.position;
      for (let j = 0; j < pos.count; j++)
        pos.setZ(j, 0.115 * (pos.getX(j) + 0.385) * Math.sin(11 * pos.getX(j) - this.clock * 11));
      pos.needsUpdate = true;
    } else {
      for (const w of this.workers) w.root.visible = false;
      // The flag post remains staffed after the sweeping crew withdraws.
      if (sc.active && sc.leaving === 0 && sc.sites.length) {
        const flag = this.workers[0].root;
        flag.visible = true;
        this.tool.rotation.z = 0.92 * Math.sin(this.clock * 4);
      }
    }
    if (!this.intro) return main;
    this.shot.aspect = main.aspect;
    const wide = main.aspect < 1 ? 1.6 : 1;
    if (this.intro > 1.55 && site) {
      this.target.copy(this.hazard);
      this.target.y += 0.84;
      this.eye
        .set(-5 * wide, 1.25 + 0.46 * this.intro, 5.6 * wide)
        .applyQuaternion(this.workers[1].root.quaternion)
        .add(this.target);
    } else {
      this.target.copy(this.vehicle.position);
      this.target.y += 0.72;
      this.eye
        .set((-4.6 + this.intro) * wide, 0.56 + 0.52 * this.intro, (6.4 + this.intro) * wide)
        .applyQuaternion(this.vehicle.quaternion)
        .add(this.target);
    }
    this.shot.position.copy(this.eye);
    this.shot.lookAt(this.target);
    this.shot.updateProjectionMatrix();
    return this.shot;
  }
  dispose() {
    this.sceneRoot.removeFromParent();
    for (const b of this.services) {
      b.group.removeFromParent();
      b.dispose();
    }
    for (const w of this.workers) w.dispose();
    this.sceneRoot.traverse((m) => {
      if (m instanceof T.Mesh && !(m instanceof T.SkinnedMesh)) {
        m.geometry.dispose();
        m.material.map?.dispose();
        m.material.dispose();
      }
    });
  }
}
