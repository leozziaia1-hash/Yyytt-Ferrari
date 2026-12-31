import * as T from 'three';
import type { AICarController } from '../ai/AICarController';
import { CrewModelRigFactory, type BuiltMechanicRig } from './CrewModelRigFactory';
import { CrewMotion } from './CrewMotion';
import { findTeam } from '../career/Teams';

const smooth = T.MathUtils.smoothstep;
export function serviceLift(p: number) {
  return 0.185 * smooth(p, 0.015, 0.15) * (1 - smooth(p, 0.83, 0.94));
}
export function wheelTravel(p: number, i: number) {
  const t = p - (i % 3) * 0.016;
  return smooth(t, 0.235, 0.405) * (1 - smooth(t, 0.54, 0.69));
}

// Shared by the actual wheel meshes and both handlers' hand targets. The
// outgoing tyre clears its spindle before the fresh wheel moves into line.
export function wheelExchange(p: number, i: number, old: boolean) {
  const t = p - (i % 3) * 0.016;
  const dir = i < 2 ? -1 : 1;
  const carry = old ? smooth(t, 0.33, 0.51) : 1 - smooth(t, 0.405, 0.58);
  const across = old ? smooth(t, 0.23, 0.35) : 1 - smooth(t, 0.57, 0.69);
  const away = old ? smooth(t, 0.62, 0.9) : 1 - smooth(t, 0.05, 0.33);
  return {
    along: (old ? dir : -dir) * carry * 0.93,
    out: across * 0.78 + away * 0.52,
    drop: away * serviceLift(p) * 0.65,
  };
}

// Marshals keep their independent safety tint. Pit workers share the
// constructor's complete printed suit, including the helmet and visor.
export class TrackWorker {
  rig: BuiltMechanicRig;
  root: T.Group;
  motion: CrewMotion;
  tint = new T.Color();
  material?: T.MeshStandardMaterial;
  constructor(seed: number, gun = false, role: 'marshal' | 'mechanic' = 'marshal') {
    this.rig = CrewModelRigFactory.buildPhotorealisticMechanic('tyre_tech_fl', undefined, gun);
    this.root = this.rig.proceduralBody;
    this.motion = new CrewMotion(this.rig, seed);
    if (role === 'mechanic') return;
    this.root.traverse((m) => {
      if (!(m instanceof T.SkinnedMesh)) return;
      if (!this.material) {
        const src = m.material as T.MeshStandardMaterial;
        const suit = (this.material = src.clone());
        suit.customProgramCacheKey = () => 'race-personnel-v1';
        suit.onBeforeCompile = (shader, renderer) => {
          src.onBeforeCompile(shader, renderer);
          shader.uniforms.uniformColour = { value: this.tint };
          shader.fragmentShader =
            'uniform vec3 uniformColour;\n' +
            shader.fragmentShader.replace(
              '#include <color_fragment>',
              `
            #include <color_fragment>
            if(vSurface.x>.25 && diffuseColor.r>diffuseColor.g*1.35)
              diffuseColor.rgb=uniformColour*(.18+diffuseColor.r*1.25);
          `
            );
        };
      }
      m.material = this.material;
    });
  }
  pose(
    x: number,
    y: number,
    z: number,
    yaw: number,
    dt: number,
    time: number,
    tx: number,
    ty: number,
    tz: number,
    width: number,
    clock = 0
  ) {
    this.motion.begin();
    this.root.position.set(x, y, z);
    this.root.rotation.y = yaw;
    const rig = this.rig;
    CrewModelRigFactory.poseStaticMechanic(rig, rig.role, ty - y < 0.79, !!rig.toolMesh);
    const gun = rig.toolMesh;
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    if (gun) {
      gun.position.set((tx - x) * c - (tz - z) * s, ty - y, (tx - x) * s + (tz - z) * c - 0.31);
      gun.rotation.set(0, 0, 0.033 * Math.sin(time * 77));
      gun.userData.leftGrip.getWorldPosition(rig.leftArmIK.target);
      gun.userData.rightGrip.getWorldPosition(rig.rightArmIK.target);
    } else {
      rig.leftArmIK.target.set(tx + c * width, ty, tz - s * width);
      rig.rightArmIK.target.set(tx - c * width, ty, tz + s * width);
    }
    rig.leftArmIK.tracking = rig.rightArmIK.tracking = true;
    this.motion.update(this.root, dt, time, clock, true);
  }
  dispose() {
    this.rig.skeleton.dispose();
    this.material?.dispose();
    this.rig.toolMesh?.traverse((m) => {
      if (m instanceof T.Mesh) {
        m.geometry.dispose();
        m.material.dispose();
      }
    });
  }
}

export class RivalService {
  group = new T.Group();
  workers = Array.from({ length: 14 }, (_, i) => new TrackWorker(i, i < 4, 'mechanic'));
  private jacks: T.Group[] = [];
  private paint = new T.MeshStandardMaterial({ metalness: 0.4, roughness: 0.37 });
  private metal = new T.MeshStandardMaterial({ color: 0x303641, metalness: 0.7, roughness: 0.22 });
  private shadow: T.InstancedMesh<T.CircleGeometry, T.MeshBasicMaterial>;
  private transform = new T.Object3D();
  constructor() {
    const geo = new T.CircleGeometry(0.65, 12).rotateX(-Math.PI / 2);
    const colors = new Float32Array(geo.attributes.position.count * 4);
    colors[3] = 0.6;
    geo.setAttribute('color', new T.BufferAttribute(colors, 4));
    this.shadow = new T.InstancedMesh(
      geo,
      new T.MeshBasicMaterial({ transparent: true, depthWrite: false, vertexColors: true }),
      this.workers.length
    );
    this.shadow.frustumCulled = false;
    this.shadow.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.group.add(this.shadow);
    for (const w of this.workers) this.group.add(w.root);
    for (const side of [-1, 1]) {
      const head = new T.Group();
      const beam = new T.Mesh(new T.BoxGeometry(0.78, 0.055, 0.15), this.metal);
      const handle = new T.Mesh(new T.CylinderGeometry(0.024, 0.024, 1.08, 10), this.paint);
      const bar = new T.Mesh(new T.BoxGeometry(0.08, 0.053, 0.5), this.paint);
      const pad = new T.Mesh(new T.BoxGeometry(0.22, 0.09, 0.26), this.paint);
      head.add(beam, handle, bar, pad);
      this.group.add(head);
      this.jacks.push(head);
    }
    this.group.visible = false;
  }
  private lastCar?: AICarController;
  private lastTime = -1;
  update(car: AICarController, dt: number, time: number, distant = false) {
    if (distant && this.lastCar === car && this.group.visible && time - this.lastTime < 1 / 15) return;
    if (this.lastCar === car) dt = Math.min(0.09, time - this.lastTime);
    if (this.lastCar !== car) {
      const team = findTeam(car.team.teamId);
      for (const worker of this.workers) CrewModelRigFactory.dress(worker.rig, team);
    }
    this.lastCar = car;
    this.lastTime = time;
    const p = car.pitProgress,
      pos = car.physics.position;
    const lift = serviceLift(p),
      x = car.team.pitStallX,
      z = -110.5,
      y = pos.y - 0.35;
    const approach = 1 - smooth(pos.x - x, -14, 0);
    const release = smooth(pos.x - x, 0, 8);
    const clear = approach + release;
    this.group.visible = true;
    this.paint.color.set(car.team.teamColorCss);
    for (const w of this.workers) {
      // The wrench still drives both IK targets when its subpixel parts are culled.
      if (w.rig.toolMesh) w.rig.toolMesh.visible = !distant;
    }
    for (let i = 0; i < 4; i++) {
      const side = i % 2 ? -1 : 1;
      const axle = x + (i < 2 ? 1.8 : -1.8);
      const out = wheelTravel(p, i);
      const stagger = p - 0.016 * (i % 3);
      const retreat = 1 - smooth(stagger, 0, 0.12) + smooth(stagger, 0.79, 0.97);
      const hubY = y + 0.357 + lift;
      const gun = 1.04 + out * 1.08 + retreat * 0.58 + clear * 0.56;
      const yaw = side > 0 ? Math.PI : 0;
      this.workers[i].pose(
        axle,
        y,
        z + side * (gun + 0.88),
        yaw,
        dt,
        time,
        axle,
        hubY + 0.29 * retreat,
        z + side * gun,
        0.14,
        stagger * 2.7
      );
      for (let j = 0; j < 2; j++) {
        const w = wheelExchange(p, i, j === 0);
        const standBy = j === 0 ? smooth(stagger, 0.69, 0.97) : 1 - smooth(stagger, 0, 0.2);
        const tireZ = z + side * ((i < 2 ? 0.845 : 0.804) + w.out + standBy * 0.33 + clear * 0.37);
        const dir = (i < 2 ? -1 : 1) * (j === 0 ? 1 : -1);
        const cx = axle + w.along;
        this.workers[i + 4 + 4 * j].pose(
          cx + dir * 0.72,
          y,
          tireZ + side * 0.22,
          (-dir * Math.PI) / 2,
          dt,
          time,
          cx + dir * 0.24,
          hubY + 0.08 - w.drop,
          tireZ,
          0.14
        );
      }
    }
    for (let i = 0; i < 2; i++) {
      const sign = i === 0 ? -1 : 1;
      const jack = this.jacks[i],
        sweep = smooth(p, 0.88, 1) * sign * 1.2;
      const clearJack = i === 0 ? 1 - smooth(pos.x - x, -0.9, 0) : 0;
      jack.position.set(x + sign * (i === 0 ? 2.16 : 2.64), y, z + sweep + clearJack * 1.65 + clear * 0.76);
      const [beam, handle, bar, pad] = jack.children;
      beam.position.set(0.35 * sign, 0.048, 0);
      pad.position.set(0, 0.09 + lift, 0);
      handle.rotation.z = -sign * (0.39 + lift * 1.6);
      handle.position.set(sign * 0.68, 0.55, 0);
      bar.position.set(
        handle.position.x + sign * 0.54 * Math.sin(Math.abs(handle.rotation.z)),
        0.55 + 0.54 * Math.cos(handle.rotation.z),
        0
      );
      this.workers[12 + i].pose(
        jack.position.x + sign * 1.5,
        y,
        jack.position.z,
        (-sign * Math.PI) / 2,
        dt,
        time,
        jack.position.x + bar.position.x,
        y + bar.position.y,
        jack.position.z,
        0.18
      );
    }
    for (let i = 0; i < this.workers.length; i++) {
      const actor = this.workers[i].root;
      this.transform.position.copy(actor.position);
      this.transform.position.y += 0.014;
      this.transform.updateMatrix();
      this.shadow.setMatrixAt(i, this.transform.matrix);
    }
    this.shadow.instanceMatrix.needsUpdate = true;
  }
  dispose() {
    this.shadow.geometry.dispose();
    this.shadow.material.dispose();
    this.shadow.dispose();
    for (const w of this.workers) w.dispose();
    for (const j of this.jacks) for (const part of j.children as T.Mesh[]) part.geometry.dispose();
    this.paint.dispose();
    this.metal.dispose();
  }
}
