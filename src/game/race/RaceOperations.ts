import * as T from 'three';
import type { CareerRaceManager } from '../career/CareerRaceManager';
import type { DebrisRigidBodySystem } from '../damage/DebrisRigidBodySystem';
import { projectTrack, roadAttitude } from '../circuits/barcelona/BarcelonaLayout';
import { TrackPose } from '../ai/Racecraft';
import { RivalService, TrackWorker } from '../pit/RivalService';
import { buildCourseVehicle } from './CourseVehicle';
import type { SafetyCar } from './SafetyCar';

import { road, FORMATION_SECONDS, CLEANUP_SHOT_SECONDS } from './Formation';

export class RaceOperations {
  private car = buildCourseVehicle();
  vehicle = this.car.root;
  private shot = new T.PerspectiveCamera(43, 1, 0.1, 500);
  private workers = [new TrackWorker(12), new TrackWorker(13), new TrackWorker(14)];
  private services: RivalService[] = [];
  private previous?: SafetyCar;
  private broadcast = false;
  get trackside() {
    return this.intro > FORMATION_SECONDS - CLEANUP_SHOT_SECONDS;
  }
  private hidden: T.Group[] = [];
  // The compressed procession runs off camera. Keep the actual wrecks,
  // debris and emergency crew in the trackside broadcast.
  renderCleanup(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    view: T.PerspectiveCamera,
    race: CareerRaceManager,
    player: T.Group
  ) {
    const field = race.safety.formation;
    if (field.has(null) && player.visible) this.hidden.push(player);
    for (const car of race.aiCars) {
      if (field.has(car) && car.carModel.group.visible) this.hidden.push(car.carModel.group);
    }
    for (const root of this.hidden) root.visible = false;
    try {
      renderer.render(scene, view);
    } finally {
      for (const root of this.hidden) root.visible = true;
      this.hidden.length = 0;
    }
  }
  private fragments = new T.InstancedMesh(
    new T.BoxGeometry(1, 1, 1),
    new T.MeshStandardMaterial({ roughness: 0.48, metalness: 0.18 }),
    24
  );
  private fragmentPose = new T.Object3D();
  private tray = new T.Vector3();
  private angle = new T.Quaternion();
  private broom = new T.Group();
  private bin = new T.Group();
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
  constructor(
    scene: T.Scene,
    boxes: number,
    private debris?: DebrisRigidBodySystem
  ) {
    this.fragments.visible = false;
    this.fragments.frustumCulled = false;
    this.fragments.instanceMatrix.setUsage(T.DynamicDrawUsage);
    for (let i = 0; i < 24; i++)
      this.fragments.setColorAt(i, new T.Color(i % 7 === 0 ? 0xc92816 : i % 4 === 0 ? 0x57595c : 0x171820));
    this.sceneRoot.add(this.fragments);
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
    const broom = this.broom;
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
    const orange = new T.MeshStandardMaterial({ color: 0xe37b14, roughness: 0.54 });
    const panel = (x: number, z: number, width: number, depth: number, base = false) => {
      const part = new T.Mesh(new T.BoxGeometry(width, base ? 0.025 : 0.19, depth), orange);
      part.position.set(x, base ? 0 : 0.095, z);
      this.bin.add(part);
    };
    panel(0, 0, 0.61, 0.48, true);
    for (const sign of [-1, 1]) {
      panel(sign * 0.297, 0, 0.02, 0.48);
      panel(0, sign * 0.23, 0.61, 0.02);
    }
    this.workers[2].root.add(this.bin);
    for (let i = 0; i < boxes; i++) {
      const bay = new RivalService();
      this.services.push(bay);
      this.sceneRoot.add(bay.group);
    }
    scene.add(this.sceneRoot);
  }
  reset() {
    this.intro = 0;
    this.broadcast = false;
    this.fragments.visible = false;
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
    if (!sc.active || !sc.handover) this.broadcast = false;
    else if (sc.handover > 0 && !this.broadcast && !inPit && sc.formation.has(null)) this.broadcast = true;
    this.intro = this.broadcast ? sc.handover : 0;
    this.fragments.visible = false;
    const departing = !sc.active && sc.green > 1.3;
    if (!sc.active && !departing) {
      this.vehicle.visible = false;
      for (const w of this.workers) w.root.visible = false;
      this.intro = 0;
      return main;
    }
    this.clock += dt;
    this.vehicle.visible = !this.trackside;
    const departure = departing ? (3 - sc.green) * sc.speed : 0;
    const distance = sc.s + departure;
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
      sc.travel + (FORMATION_SECONDS - sc.handover) * sc.speed + departure,
      sc.leaving > 0,
      departing ? T.MathUtils.smoothstep(sc.green, 1.3, 2.35) : 1,
      steer
    );
    const site = sc.incident;
    if (site) {
      const p = this.pose.locate(circuit.waypoints, site.x, site.z, 0, 0);
      const lane = road(circuit, p.s);
      const side = p.d < 0 ? -1 : 1;
      const t = site.age;
      const smooth = T.MathUtils.smoothstep;
      const start = side * (lane.halfWidth - 0.4);
      const reach = T.MathUtils.clamp(p.d, -lane.halfWidth + 0.95, lane.halfWidth - 0.95);
      const yaw = Math.atan2(lane.dx, lane.dz);
      const wx = lane.x - reach * lane.dz,
        wz = lane.z + reach * lane.dx;
      this.hazard.set(wx, barcelona ? projectTrack(wx, wz).y : 0, wz);
      const traffic =
        !sc.handover &&
        (player.distanceToSquared(this.hazard) < 26 ** 2 ||
          race.aiCars.some(
            (c) => !c.retired && c.speedMs > 4 && c.position.distanceToSquared(this.hazard) < 32 ** 2
          ));
      const sweep = Math.sin(this.clock * 6.4);
      const crouch = smooth(t, 2.1, 3.15) * (1 - smooth(t, 4.85, 5.75));
      for (let i = 0; i < 3; i++) {
        const w = this.workers[i],
          flag = i === 0;
        w.root.visible = true;
        const inbound = smooth(t, 0.1 * i, 2.25 + 0.17 * i);
        const outbound = smooth(t, 5.75 + 0.12 * i, 7.99);
        const work = flag || traffic ? 0 : inbound * (1 - outbound);
        const lateral = T.MathUtils.lerp(start, reach, work);
        const along = flag ? -5.25 : (i === 1 ? -1 : 1) * T.MathUtils.lerp(4.4, i === 1 ? 1.14 : 0.93, work);
        const x = lane.x + along * lane.dx - lateral * lane.dz;
        const z = lane.z + along * lane.dz + lateral * lane.dx;
        const y = barcelona ? projectTrack(x, z).y : 0;
        const approach = Math.atan2(wx - x, wz - z);
        const face = yaw + (i === 2 ? Math.PI : 0);
        const heading = flag
          ? yaw + Math.PI + side * 0.4
          : face +
            Math.atan2(Math.sin(approach - face), Math.cos(approach - face)) * (1 - smooth(work, 0.5, 1)) +
            (i === 1 ? -0.14 * sweep * crouch : 0) +
            Math.PI * smooth(t, 5.6, 6.45);
        const f = flag ? 0.36 : i === 1 ? 0.49 + crouch * (0.18 + 0.16 * sweep) : 0.49;
        const h = flag
          ? 1.34 + 0.23 * sweep
          : i === 1
            ? 1.02 - crouch * (0.27 - 0.05 * sweep)
            : 0.83 - crouch * 0.59;
        const swing = i === 1 ? 0.25 * crouch * Math.cos(this.clock * 3.2) : 0;
        w.pose(
          x,
          y,
          z,
          heading,
          dt,
          this.clock,
          x + f * Math.sin(heading) + swing * Math.cos(heading),
          y + h,
          z + f * Math.cos(heading) - swing * Math.sin(heading),
          flag ? 0.28 : i === 1 ? 0.095 : 0.29
        );
        if (i === 1) {
          this.broom.position.set(swing, 0.18 * (1 - crouch), f + 0.29);
          this.broom.rotation.set(-0.35, 0.3 * sweep * crouch, 0);
        } else if (i === 2) {
          this.bin.position.set(0, h - 0.19, f);
          this.bin.getWorldPosition(this.tray);
          this.tray.y += 0.075;
        }
      }
      // A sweep brings the carbon chips into a pile. The tray then lifts
      // with the second marshal, carrying both chips and loose car parts.
      if (!traffic) {
        this.fragments.visible = true;
        for (let i = 0; i < 24; i++) {
          const piece = this.fragmentPose;
          const phase = i * 2.39996;
          const spread = 0.24 + (0.8 * ((i * 17) % 24)) / 24;
          const gather = smooth(t, 2.4 + 0.045 * i, 3.7 + 0.033 * i);
          const pickup = smooth(t, 3.85 + 0.023 * i, 4.4 + 0.018 * i);
          const lateral = Math.cos(phase) * spread * (1 - 0.89 * gather);
          const along = Math.sin(phase) * spread * (1 - 0.86 * gather);
          const x = wx + along * lane.dx - lateral * lane.dz;
          const z = wz + along * lane.dz + lateral * lane.dx;
          piece.position.set(x, (barcelona ? projectTrack(x, z).y : 0) + 0.025 + 0.016 * (i % 3) * gather, z);
          piece.position.lerp(this.tray, pickup);
          piece.position.y += 0.17 * Math.sin(Math.PI * pickup) + pickup * (i % 4) * 0.013;
          piece.position.x += pickup * Math.sin(phase) * 0.1;
          piece.position.z += pickup * Math.cos(phase) * 0.1;
          piece.rotation.set(0.1 * Math.sin(phase), phase + gather, 0.06 * (i % 4));
          piece.scale.set(0.065 + (i % 6) * 0.036, 0.016, 0.045 + 0.02 * (i % 3));
          piece.updateMatrix();
          this.fragments.setMatrixAt(i, piece.matrix);
        }
        this.fragments.instanceMatrix.needsUpdate = true;
        if (t > 3.1 && !site.removed) this.debris?.gather(site.x, site.z, this.tray, smooth(t, 3.1, 4.75));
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
    const time = FORMATION_SECONDS - this.intro;
    this.shot.aspect = main.aspect;
    const wide = Math.max(1, Math.min(2.4, 1 / main.aspect));
    const smooth = T.MathUtils.smoothstep;
    if (this.trackside && site) {
      // Trackside dolly from the infield. Follow the workers into the
      // pickup, then rise with the tray as they turn to clear the road.
      const close = smooth(time, 0.35, 3.4);
      const side = this.pose.d < 0 ? -1 : 1;
      const q = this.angle.setFromAxisAngle(T.Object3D.DEFAULT_UP, this.pose.tangent);
      this.target.copy(this.hazard);
      this.target.lerp(this.workers[1].root.position, 0.66 * (1 - close));
      this.target.lerp(this.tray, 0.58 * smooth(time, 4.6, 6.45));
      this.target.y += 1.02 - 0.49 * close;
      this.eye
        .set(
          side * (7.2 - 3.85 * close) * wide,
          3.2 - 2.45 * close + 0.92 * smooth(time, 4.65, 6.55),
          (3.6 - 4.2 * smooth(time, 0, 6.85)) * wide
        )
        .applyQuaternion(q)
        .add(this.target);
      this.shot.fov = 49 - 5 * close;
      this.shot.position.copy(this.eye);
      this.shot.lookAt(this.target);
    } else {
      // Return from a moving chase shot. The final frames already coincide
      // with the selected gameplay camera before steering is handed back.
      const mix = smooth(time, 6.9, 7.93);
      this.target.copy(player);
      this.target.y += 0.5;
      this.shot.position
        .set(2 * wide, 2.85, -7.3 * wide)
        .applyQuaternion(this.angle.setFromAxisAngle(T.Object3D.DEFAULT_UP, race.playerHeading))
        .add(this.target);
      this.shot.lookAt(this.target);
      this.shot.position.lerp(main.position, mix);
      this.shot.quaternion.slerp(main.quaternion, mix);
      this.shot.fov = T.MathUtils.lerp(49, main.fov, mix);
    }
    this.shot.updateProjectionMatrix();
    return this.shot;
  }
  dispose() {
    this.fragments.dispose();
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
