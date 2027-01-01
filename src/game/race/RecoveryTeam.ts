import * as T from 'three';
import type {
  DebrisRigidBodySystem,
  MarshalLoad,
  RecoverySite as Site,
} from '../damage/DebrisRigidBodySystem';
import { projectTrack } from '../circuits/barcelona/BarcelonaLayout';
import type { ICircuitDefinition } from '../circuits/ICircuit';
import { TrackWorker } from '../pit/RivalService';
import { TrackPose } from '../ai/Racecraft';
import { RECOVERY_LIMIT } from './SafetyCar';
import { road } from './Formation';

const TRIP = 5.4;
const LAST_DISPATCH = RECOVERY_LIMIT - TRIP - 0.1;
const smooth = T.MathUtils.smootherstep;

// Additional collectors work concurrently, then take another assignment if
// debris landed in several groups. Reuse the same rigs throughout the race.
export class RecoveryTeam {
  private clip = new T.Matrix4();
  private view = new T.Frustum();
  private crews = [15, 16, 17].map((seed, index) => ({
    index,
    worker: new TrackWorker(seed),
    time: 0,
    retry: 0,
    site: undefined as Site | undefined,
    load: undefined as MarshalLoad | undefined,
  }));
  private pose = new TrackPose();
  private hands = new T.Vector3();
  private shadow: T.InstancedMesh<T.CircleGeometry, T.MeshBasicMaterial>;
  private transform = new T.Object3D();
  private staff: TrackWorker[];
  constructor(
    root: T.Group,
    first: TrackWorker[],
    private debris?: DebrisRigidBodySystem
  ) {
    for (const { worker } of this.crews) {
      worker.tint.set(0xff4900);
      worker.root.visible = false;
      root.add(worker.root);
    }
    this.staff = first.concat(this.crews.map((c) => c.worker));
    const geo = new T.CircleGeometry(1, 16).rotateX(-Math.PI / 2);
    const colors = new Float32Array(geo.attributes.position.count * 4);
    colors[3] = 0.74;
    geo.setAttribute('color', new T.BufferAttribute(colors, 4));
    this.shadow = new T.InstancedMesh(
      geo,
      new T.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
      this.staff.length * 3
    );
    this.shadow.frustumCulled = false;
    this.shadow.count = 0;
    root.add(this.shadow);
  }
  get warmupRoots() {
    return this.crews.map((c) => c.worker.root);
  }
  update(
    circuit: ICircuitDefinition,
    sites: Site[],
    dt: number,
    clock: number,
    blocked: (x: number, z: number) => boolean,
    camera: T.PerspectiveCamera
  ) {
    if (!this.debris) return;
    let viewReady = false;
    for (const site of sites) {
      if (site.age < LAST_DISPATCH || site.age >= RECOVERY_LIMIT) continue;
      if (!viewReady) {
        camera.updateMatrixWorld();
        this.view.setFromProjectionMatrix(
          this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        );
        viewReady = true;
      }
      this.debris.clearOffCamera(site, this.view);
    }
    const floor = (x: number, z: number) => (circuit.id === 'barcelona_catalunya' ? projectTrack(x, z).y : 0);
    for (const c of this.crews) {
      const worker = c.worker;
      c.retry = Math.max(0, c.retry - dt);
      if (
        c.load &&
        (c.time >= TRIP || !this.debris.hasLoad(c.load) || !c.site || c.site.age >= RECOVERY_LIMIT)
      ) {
        this.debris.unload(c.load);
        c.load = undefined;
        c.site = undefined;
      }
      if (!c.load) {
        worker.root.visible = false;
        if (c.retry > 0) continue;
        for (const site of sites) {
          if (site.age < 2.35 + c.index * 0.34 || site.age >= LAST_DISPATCH) continue;
          c.load = this.debris.reserve(site.x, site.z, site, blocked);
          if (c.load) {
            c.site = site;
            break;
          }
        }
        c.time = 0;
      }
      if (!c.load) continue;
      const load = c.load;
      if (c.time < 2.15) load.centre.copy(load.parts[0].root.position);
      const { x, z } = load.centre;
      // Yield before lifting, never rewind a piece already in the hands.
      if (c.time < 2.34 && blocked(x, z)) {
        this.debris.unload(load);
        c.load = undefined;
        c.site = undefined;
        c.retry = 0.6;
        worker.root.visible = false;
        c.time = 0;
        continue;
      }
      c.time += dt;
      const t = c.time;
      const p = this.pose.locate(circuit.waypoints, x, z, 0, 0);
      const lane = road(circuit, p.s);
      const side = p.d < 0 ? -1 : 1;
      const run = 1 - smooth(t, 0, 2.1) + smooth(t, 3.55, 5.4);
      // Approach along staggered paths instead of stacking several rigs
      // on the same side of a shattered wing.
      const reach = c.index === 2 ? 0 : (c.index ? 1 : -1) * (0.56 + run * 3.35);
      const d =
        side *
        (Math.min(4.4, Math.max(0, lane.halfWidth - Math.abs(p.d))) * run +
          (c.index === 2 ? 0.56 + run * 1.6 : 0));
      const wx = x + reach * lane.dx - d * lane.dz,
        wz = z + reach * lane.dz + d * lane.dx;
      const y = floor(wx, wz);
      const yaw = Math.atan2(x - wx, z - wz) + Math.PI * smooth(t, 3.08, 3.91);
      const crouch = smooth(t, 1.42, 2.25) * (1 - smooth(t, 2.64, 3.37));
      const h = 0.88 - 0.74 * crouch;
      this.hands.set(wx + 0.53 * Math.sin(yaw), y + h, wz + 0.53 * Math.cos(yaw));
      worker.root.visible = true;
      worker.pose(
        wx,
        y,
        wz,
        yaw,
        dt,
        clock,
        this.hands.x,
        this.hands.y,
        this.hands.z,
        load.large ? 0.34 : 0.18
      );
      this.debris.carry(load, this.hands, smooth(t, 2.34, 2.92), yaw);
    }
  }
  get busy() {
    return this.crews.some((c) => !!c.load);
  }
  groundShadows() {
    let count = 0;
    for (const { root } of this.staff) {
      if (!root.visible) continue;
      const tr = this.transform;
      for (const side of [0, -1, 1]) {
        tr.position
          .set(side * 0.15, 0.013, side * 0.05)
          .applyQuaternion(root.quaternion)
          .add(root.position);
        tr.rotation.y = root.rotation.y;
        tr.scale.set(side ? 0.14 : 0.55, 1, side ? 0.26 : 0.49);
        tr.updateMatrix();
        this.shadow.setMatrixAt(count++, tr.matrix);
      }
    }
    this.shadow.count = count;
    this.shadow.instanceMatrix.needsUpdate = true;
  }
  reset() {
    this.shadow.count = 0;
    for (const c of this.crews) {
      if (c.load) this.debris?.unload(c.load);
      c.load = undefined;
      c.site = undefined;
      c.retry = c.time = 0;
      c.worker.root.visible = false;
    }
  }
  dispose() {
    this.reset();
    this.shadow.dispose();
    for (const { worker } of this.crews) worker.dispose();
  }
}
