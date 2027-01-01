import * as T from 'three';
import type { CareerRaceManager } from '../career/CareerRaceManager';
import { ImpactReplay } from './ImpactReplay';
import { RecoveryTeam } from './RecoveryTeam';
import type { MarshalLoad, DebrisRigidBodySystem } from '../damage/DebrisRigidBodySystem';
import { projectTrack, roadAttitude } from '../circuits/barcelona/BarcelonaLayout';
import { TrackPose } from '../ai/Racecraft';
import { RivalService, TrackWorker } from '../pit/RivalService';
import { buildCourseVehicle } from './CourseVehicle';
import type { SafetyCar } from './SafetyCar';

import { road, FORMATION_SECONDS, CLEANUP_SHOT_SECONDS } from './Formation';

export class RaceOperations {
  readonly impact = new ImpactReplay();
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
  private hidden: T.Object3D[] = [];
  private lights: T.Light[] = [];
  private intensities: number[] = [];
  private hideBody = (node: T.Object3D) => {
    if (
      node instanceof T.Mesh ||
      node instanceof T.Line ||
      node instanceof T.Sprite ||
      node instanceof T.Points
    )
      this.hidden.push(node);
    if (node instanceof T.Light) {
      this.lights.push(node);
      this.intensities.push(node.intensity);
      node.intensity = 0;
    }
  };
  private failedSite?: SafetyCar['incident'];

  renderRace(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    race: CareerRaceManager,
    dt: number,
    main: T.PerspectiveCamera,
    player: T.Group,
    inPit: boolean
  ) {
    const sc = race.safety;
    const site = sc.incident;
    if (site && site === this.failedSite) {
      renderer.render(scene, main);
      return;
    }
    this.failedSite = undefined;
    if (!site) {
      renderer.render(scene, this.update(race, dt, main, player.position, inPit));
      return;
    }
    // A broken prop or camera must not abort the animation frame before
    // telemetry, input and race control can hand the car back to the driver.
    try {
      const view = this.update(race, dt, main, player.position, inPit);
      if (this.trackside) this.renderCleanup(renderer, scene, view, race, player);
      else renderer.render(scene, view);
    } catch (error) {
      console.error('Error en la escena de comisarios. Se recupera la cámara de carrera.', error);
      this.reset();
      sc.recoveryPending = false;
      this.failedSite = site;
      renderer.render(scene, main);
    }
  }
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
    // Keep the exhaust light in the light list. Removing its parent changes
    // NUM_POINT_LIGHTS and recompiles the entire circuit on the first cut.
    if (field.has(null) && player.visible) player.traverseVisible(this.hideBody);
    for (const car of race.aiCars) {
      if (field.has(car) && car.carModel.group.visible) this.hidden.push(car.carModel.group);
    }
    for (const root of this.hidden) root.visible = false;
    try {
      renderer.render(scene, view);
    } finally {
      for (const root of this.hidden) root.visible = true;
      for (let i = 0; i < this.lights.length; i++) this.lights[i].intensity = this.intensities[i];
      this.hidden.length = this.lights.length = this.intensities.length = 0;
    }
  }
  private recovery: RecoveryTeam;
  private primary?: MarshalLoad;
  private currentSite?: SafetyCar['incident'];
  private leadPiece?: T.Group;
  private side = 1;
  private post = new T.Vector3();
  private postYaw = 0;
  private stoppedForTraffic = false;
  private lastElapsed = 0;
  private tray = new T.Vector3();
  private angle = new T.Quaternion();
  private broom = new T.Group();
  private bin = new T.Group();
  private wheelTravel = 0;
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
    this.recovery = new RecoveryTeam(this.sceneRoot, this.workers, this.debris);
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
  // Compile and upload the vehicle, crew skins and tools behind the loading
  // screen, with the same lighting and output colour space as a race frame.
  warmup(renderer: T.WebGLRenderer, scene: T.Scene, impactAssets: T.Object3D[] = []) {
    const cam = new T.PerspectiveCamera(60, 1, 0.05, 14);
    cam.position.set(0, 1.5, -6);
    cam.lookAt(0, 0.9, 0);
    const clip = renderer.getScissor(new T.Vector4());
    const test = renderer.getScissorTest();
    // Nested pit, impact and exhaust lights must match the live render pass.
    const assets = [
      this.vehicle,
      ...this.workers.map((worker) => worker.root),
      ...this.recovery.warmupRoots,
      ...impactAssets,
    ];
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
      this.recovery.groundShadows();
      renderer.setScissorTest(true);
      renderer.setScissor(0, 0, 4, 4);
      renderer.render(scene, cam);
    } finally {
      for (const o of roots) o.visible = false;
      for (const o of culled) o.frustumCulled = true;
      for (const o of empty) o.count = 0;
      for (const stream of streams) stream.instanceCount = 0;
      this.recovery.groundShadows();
      renderer.setScissor(clip);
      renderer.setScissorTest(test);
    }
  }
  private releasePrimary() {
    if (this.primary) this.debris?.unload(this.primary);
    this.currentSite = this.leadPiece = this.primary = undefined;
  }
  reset() {
    this.intro = 0;
    this.broadcast = false;
    this.recovery.reset();
    this.releasePrimary();
    this.lastElapsed = 0;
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
    if (this.debris && sc.debris !== this.debris) {
      sc.debris = this.debris;
      for (const site of sc.sites) site.pending = this.debris.manageIncident(site, false);
    }
    if (sc === this.previous && sc.elapsed < this.lastElapsed) {
      // Preserve the collectors already dispatched to older sites.
      this.releasePrimary();
      this.broadcast = false;
      this.lastElapsed = 0;
    }
    if (sc !== this.previous) {
      if (this.previous) this.reset();
      this.previous = sc;
    }
    if (!sc.active || !sc.handover) this.broadcast = false;
    else if (sc.handover > 0 && !this.broadcast && !inPit && sc.formation.has(null)) this.broadcast = true;
    this.intro = this.broadcast ? sc.handover : 0;

    if (!sc.active && (this.currentSite || this.recovery.busy)) {
      this.releasePrimary();
      this.recovery.reset();
    }
    if (!sc.active && !sc.separated) {
      this.vehicle.visible = false;
      for (const w of this.workers) w.root.visible = false;
      this.intro = 0;
      return main;
    }
    this.clock += dt;
    this.vehicle.visible = !this.trackside;
    const barcelona = circuit.id === 'barcelona_catalunya';
    const a = road(circuit, sc.s);
    const apron = T.MathUtils.smootherstep(sc.pitRun, barcelona ? 275 : 24, barcelona ? 315 : 47);
    const offset = sc.pitOffset + (barcelona ? 5 : 8) * apron;
    const x = a.x - a.dz * offset + sc.pitRun;
    const z = a.z + a.dx * offset;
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
    const tilt = barcelona ? roadAttitude(x, z, yaw) : undefined;
    this.vehicle.rotation.set((tilt?.pitch ?? 0) + (sc.braking ? 0.012 : 0), yaw, tilt?.roll ?? 0, 'YXZ');
    this.car.update(this.clock, this.wheelTravel, sc.leaving > 0, sc.braking, steer);
    // Only the pit run continues after green. Never assign new breakages
    // to an old incident while its race clock is stopped.
    if (!sc.active) {
      for (const w of this.workers) w.root.visible = false;
      this.recovery.groundShadows();
      return main;
    }
    const site = sc.incident;
    const elapsed = Math.max(0, sc.elapsed - (this.lastElapsed > sc.elapsed ? 0 : this.lastElapsed));
    this.lastElapsed = sc.elapsed;
    const traffic = (x: number, z: number) =>
      !sc.handover &&
      ((race.playerMoving && (player.x - x) ** 2 + (player.z - z) ** 2 < 26 ** 2) ||
        race.aiCars.some(
          (c) => !c.retired && c.speedMs > 4 && (c.position.x - x) ** 2 + (c.position.z - z) ** 2 < 32 ** 2
        ));
    if (site !== this.currentSite) {
      this.releasePrimary();
      this.currentSite = site;
      this.stoppedForTraffic = false;
      if (site) this.hazard.set(site.x, barcelona ? projectTrack(site.x, site.z).y : 0, site.z);
      this.leadPiece = site && this.debris?.focus(site.x, site.z, undefined, site);
      if (site) {
        // The flag post stays on the verge even when the part skids away.
        const impact = this.pose.locate(circuit.waypoints, site.x, site.z, 0, 0);
        const point = road(circuit, impact.s - 5);
        this.side = impact.d < 0 ? -1 : 1;
        const edge = this.side * (point.halfWidth - 0.25);
        this.post.set(point.x - edge * point.dz, point.y, point.z + edge * point.dx);
        if (barcelona) this.post.y = projectTrack(this.post.x, this.post.z).y;
        this.postYaw = Math.atan2(point.dx, point.dz) + Math.PI + 0.4 * this.side;
      }
    }
    if (site) {
      const t = site.age;
      const smooth = T.MathUtils.smootherstep;
      // Track the actual ballistic path, then dispatch to the landing point.
      if (this.primary && !this.debris?.hasLoad(this.primary)) {
        this.primary = this.leadPiece = undefined;
      }
      if (this.leadPiece && this.leadPiece.parent !== this.debris?.group) this.leadPiece = undefined;
      if (t < 1.6) this.leadPiece ??= this.debris?.focus(site.x, site.z, undefined, site);
      if (!this.stoppedForTraffic && t >= 1.6 && !this.primary && t < 3.25)
        this.primary = this.debris?.reserve(site.x, site.z, site);
      const part = this.primary?.parts[0]?.root ?? this.leadPiece;
      if (t < 3.52) {
        this.hazard.set(part?.position.x ?? site.x, 0, part?.position.z ?? site.z);
        this.hazard.y = barcelona ? projectTrack(this.hazard.x, this.hazard.z).y : 0;
        if (this.primary) this.primary.centre.copy(this.hazard);
      }
      const { x: wx, z: wz } = this.hazard;
      const p = this.pose.locate(circuit.waypoints, wx, wz, 0, 0);
      const lane = road(circuit, p.s);
      const side = this.side;

      const start = side * Math.min(5.5, Math.max(0, lane.halfWidth - 0.4 - Math.abs(p.d)));
      // Once recalled, the team stays off the live track. Do not flicker
      // between the road and verge as each car passes the same point.
      if (!this.stoppedForTraffic && t < 3.64 && traffic(wx, wz)) {
        this.stoppedForTraffic = true;
        if (this.primary) this.debris?.unload(this.primary);
        this.primary = undefined;
      }
      const busy = this.stoppedForTraffic;
      const sweep = Math.sin((t - 2.95) * 7.5);
      const crouch = smooth(t, 2.76, 3.56) * (1 - smooth(t, 4.32, 5.42));
      const large = !!this.primary?.large;
      this.bin.visible = !large;
      for (let i = 0; i < 3; i++) {
        const w = this.workers[i],
          flag = i === 0;
        w.root.visible = flag || (t >= 1.6 && !busy && (i === 1 || !!this.primary));
        if (!w.root.visible) continue;
        const inbound = smooth(t, 1.54 + 0.06 * i, 3.21 + 0.09 * i);
        const outbound = smooth(t, 5.45 + 0.14 * i, 7.89);
        const run = flag ? 1 : 1 - inbound + outbound;
        const lateral = start * run;
        const along = flag ? -5.1 : (i === 1 ? -1 : 1) * T.MathUtils.lerp(i === 1 ? 1.13 : 0.69, 3.45, run);
        const x = flag ? this.post.x : wx + along * lane.dx - lateral * lane.dz;
        const z = flag ? this.post.z : wz + along * lane.dz + lateral * lane.dx;
        const y = barcelona ? projectTrack(x, z).y : 0;
        const heading = flag
          ? this.postYaw
          : Math.atan2(wx - x, wz - z) +
            Math.PI * smooth(t, 5.22, 6.18) +
            (i === 1 ? -0.12 * sweep * crouch : 0);
        const f = flag ? 0.36 : i === 1 ? 0.47 + crouch * (0.2 + 0.15 * sweep) : 0.51 + 0.09 * crouch;
        const h = flag
          ? 1.34 + 0.23 * sweep
          : i === 1
            ? 1.02 - crouch * (0.27 - 0.05 * sweep)
            : 0.87 - crouch * (large ? 0.75 : 0.65);
        const swing = i === 1 ? 0.22 * crouch * Math.cos(t * 3.75) : 0;
        w.pose(
          x,
          y,
          z,
          heading,
          elapsed,
          t,
          x + f * Math.sin(heading) + swing * Math.cos(heading),
          y + h,
          z + f * Math.cos(heading) - swing * Math.sin(heading),
          flag ? 0.28 : i === 1 ? 0.095 : large ? 0.33 : 0.29
        );
        if (i === 1) {
          this.broom.position.set(swing, 0.18 * (1 - crouch), f + 0.29);
          this.broom.rotation.set(-0.35, 0.3 * sweep * crouch, 0);
        } else if (i === 2) {
          this.bin.position.set(0, h - (large ? 0 : 0.19), f);
          this.bin.getWorldPosition(this.tray);
          this.tray.y += large ? 0 : 0.029;
          if (this.primary) this.debris?.carry(this.primary, this.tray, smooth(t, 3.64, 4.57), heading);
        }
      }
      this.tool.rotation.set(0.22 + sweep * 0.42, 0, 0.92 * sweep);
      const pos = this.cloth.geometry.attributes.position;
      for (let j = 0; j < pos.count; j++)
        pos.setZ(j, 0.115 * (pos.getX(j) + 0.385) * Math.sin(11 * pos.getX(j) - t * 11));
      pos.needsUpdate = true;
    } else {
      for (const w of this.workers) w.root.visible = false;
    }
    this.recovery.update(circuit, sc.sites, elapsed, this.clock, traffic, this.intro ? this.shot : main);
    sc.recoveryPending = this.recovery.busy || sc.sites.some((site) => site.pending);
    this.recovery.groundShadows();
    if (!this.intro) return main;
    const time = FORMATION_SECONDS - this.intro;
    this.shot.aspect = main.aspect;
    const wide = Math.max(1, Math.min(2.4, 1 / main.aspect));
    const smooth = T.MathUtils.smoothstep;
    if (this.trackside && site) {
      const q = this.angle.setFromAxisAngle(T.Object3D.DEFAULT_UP, this.pose.tangent);
      // A tracking wide shot follows the impact. Cut on the marshal's
      // entrance, then dolly down to the actual panel and rise with the lift.
      const close = smooth(time, 1.62, 3.72);
      const lift = smooth(time, 4.12, 5.62);
      const exit = smooth(time, 5.5, 6.85);
      this.target.copy(this.hazard);
      if (time < 1.6) {
        const part = this.leadPiece;
        if (part) this.target.y = T.MathUtils.clamp(part.position.y, this.hazard.y + 0.18, this.hazard.y + 3);
        // Keep the establishing shot anchored at the crash while parts are
        // still airborne. The cut to the lifting crew follows the landing.
        const radius = Math.hypot(this.target.x - site.x, this.target.z - site.z);
        if (radius > 5) {
          this.target.x = site.x + ((this.target.x - site.x) * 5) / radius;
          this.target.z = site.z + ((this.target.z - site.z) * 5) / radius;
          this.target.y = (barcelona ? projectTrack(this.target.x, this.target.z).y : 0) + 0.5;
        }
        this.target.y += 0.43;
        this.eye.set(this.side * 7.2 * wide, 3.35, -(6.7 - 2 * time) * wide);
        this.shot.fov = 52 - 5 * smooth(time, 0, 1.6);
      } else {
        if (this.primary && this.workers[2].root.visible)
          this.target.lerp(this.tray, 0.75 * lift + 0.21 * exit);
        else this.target.lerp(this.workers[1].root.position, 0.24 + 0.64 * exit);
        this.target.y += 0.86 - 0.43 * close + 0.23 * exit;
        const orbit = 0.48 - 0.81 * smooth(time, 1.6, 6.85);
        const radius = (6.55 - 3.36 * close + 1.23 * exit) * wide;
        this.eye.set(
          this.side * Math.cos(orbit) * radius,
          2.42 - 1.78 * close + 0.85 * lift,
          Math.sin(orbit) * radius
        );
        this.shot.fov = 48 - 6 * close + 3 * exit;
      }
      this.eye.applyQuaternion(q).add(this.target);
      if (barcelona) this.eye.y = Math.max(this.eye.y, projectTrack(this.eye.x, this.eye.z).y + 0.48);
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
    this.impact.reset();
    this.recovery.dispose();
    this.releasePrimary();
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
