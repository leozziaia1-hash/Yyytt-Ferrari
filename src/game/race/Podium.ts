import * as T from 'three';
import type { DriverLeaderboardEntry } from '../career/CareerTypes';
import { TEAMS } from '../career/Teams';
import { PilotModelBuilder, type ProceduralPilotRig } from '../pilot/PilotModelBuilder';
import { canvasMap, seeded } from '../circuits/barcelona/BarcelonaMaterials';
import { podiumOrder } from './GridFlyover';

const smooth = T.MathUtils.smootherstep;

// An isolated stage in the existing renderer. Keep the environment and
// shared fabric maps owned by the race, and free only stage assets on exit.
export class Podium {
  readonly scene = new T.Scene();
  readonly camera = new T.PerspectiveCamera(36, 1, 0.08, 40);
  private cast: ProceduralPilotRig[] = [];
  private cup = new T.Group();
  private paper = new T.InstancedMesh(
    new T.PlaneGeometry(0.035, 0.072),
    new T.MeshBasicMaterial({ side: T.DoubleSide }),
    360
  );
  private tmp = new T.Object3D();
  private maps: T.Texture[] = [];
  private confetti: number[][] = [];
  private target = new T.Vector3();

  constructor(rows: DriverLeaderboardEntry[], environment: T.Texture | null) {
    const podium = podiumOrder(rows);
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.58;
    this.scene.background = new T.Color(0x060b16);
    const key = new T.DirectionalLight(0xffefd7, 3.2);
    key.position.set(3, 5, 4);
    const rim = new T.DirectionalLight(0xa6cfff, 4);
    rim.position.set(-5, 3, -4);
    this.scene.add(key, rim, new T.HemisphereLight(0xe4efff, 0x69748f, 1.3));
    const box = (x: number, y: number, z: number, w: number, h: number, d: number, mat: T.Material) => {
      const m = new T.Mesh(new T.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      this.scene.add(m);
    };
    const blue = new T.MeshStandardMaterial({ color: 0x101925, roughness: 0.36, metalness: 0.34 });
    box(0, -0.08, 0, 18, 0.16, 10, blue);
    const wall = canvasMap(1024, 512, (c) => {
      const g = c.createLinearGradient(0, 0, 0, 512);
      g.addColorStop(0, '#060915');
      g.addColorStop(0.7, '#233751');
      g.addColorStop(1, '#080e16');
      c.fillStyle = g;
      c.fillRect(0, 0, 1024, 512);
      c.fillStyle = '#ffffff0b';
      for (let y = 0; y < 16; y++)
        for (let x = 0; x < 32; x++) if ((x + y) % 2) c.fillRect(x * 32, y * 32, 32, 32);
      for (let i = 0; i < 8; i++) {
        c.fillStyle = i % 2 ? '#ffffff19' : podium[0].teamColorCss;
        c.fillRect(55 + i * 8, 0, 3, 512);
        c.fillRect(969 - i * 8, 0, 3, 512);
      }
    });
    this.maps.push(wall);
    box(0, 2.1, -1.23, 9, 4.6, 0.1, new T.MeshBasicMaterial({ map: wall }));
    const glow = new T.MeshBasicMaterial({ color: 0xffe6ae, toneMapped: false });
    for (const y of [0.12, 0.21, 3.35]) box(0, y, -1.16, 9, 0.019, 0.02, glow);
    for (const [i, row] of podium.entries()) {
      const x = [0, -1.53, 1.53][i],
        h = [0.8, 0.56, 0.42][i];
      const team = TEAMS.find((t) => t.name === row.teamName);
      const paint = team?.colors[0] ?? row.teamColorCss,
        trim = team?.colors[1] ?? '#ffffff';
      const stripe = new T.MeshBasicMaterial({ color: row.teamColorCss, toneMapped: false });
      box(x, h / 2, 0, 1.5, h, 1.4, blue);
      box(x, h - 0.038, 0, 1.51, 0.045, 1.41, stripe);
      box(x, 0.04, 0, 1.51, 0.016, 1.41, glow);
      const label = canvasMap(512, 128, (c) => {
        c.fillStyle = '#0b1019';
        c.fillRect(0, 0, 512, 128);
        c.textAlign = 'center';
        c.font = 'italic 1000 100px sans-serif';
        c.fillStyle = ['#ffd27d', '#dce9ff', '#ebaa85'][i];
        c.fillText('0' + (i + 1), 105, 100);
        c.fillStyle = '#ffffff';
        c.fillText(row.driverCode, 345, 100, 249);
      });
      const fabric = canvasMap(512, 512, (c) => {
        c.fillStyle = paint;
        c.fillRect(0, 0, 512, 512);
        for (const x of [37, 141, 362, 466]) {
          c.fillStyle = trim;
          c.fillRect(x, 0, 7, 512);
          c.fillStyle = '#0007';
          c.fillRect(x + 7, 0, 3, 512);
        }
        c.fillStyle = '#0009';
        c.fillRect(169, 162, 174, 113);
        c.fillStyle = '#fff';
        c.textAlign = 'center';
        c.font = 'italic 900 48px sans-serif';
        c.fillText(team?.short ?? row.driverCode, 256, 209, 152);
        c.fillText(row.driverNumber, 256, 260, 134);
      });
      this.maps.push(label, fabric);
      box(x, h * 0.48, 0.702, 1.27, 0.291, 0.01, new T.MeshBasicMaterial({ map: label, toneMapped: false }));
      const pilot = PilotModelBuilder.buildAnatomicalPilot(undefined, {
        fabric,
        paint: new T.Color(paint).getHex(),
        trim: new T.Color(trim).getHex(),
      });
      pilot.root.position.set(x, h, 0);
      pilot.root.rotation.y = -x * 0.15;
      this.scene.add(pilot.root);
      this.cast.push(pilot);
    }
    const brass = new T.MeshStandardMaterial({ color: 0xffbd49, metalness: 0.89, roughness: 0.19 });
    const profile = [
      [0, -0.13],
      [0.083, -0.13],
      [0.083, -0.09],
      [0.036, -0.07],
      [0.021, 0.08],
      [0.082, 0.13],
      [0.124, 0.225],
      [0.126, 0.28],
      [0.117, 0.28],
      [0.109, 0.226],
      [0.069, 0.15],
      [0, 0.12],
    ];
    this.cup.add(
      new T.Mesh(
        new T.LatheGeometry(
          profile.map(([r, y]) => new T.Vector2(r, y)),
          40
        ),
        brass
      )
    );
    for (const side of [-1, 1]) {
      const ring = new T.Mesh(new T.TorusGeometry(0.065, 0.009, 10, 28), brass);
      ring.position.set(0.126 * side, 0.2, 0);
      ring.scale.x = 0.71;
      this.cup.add(ring);
    }
    this.scene.add(this.cup, this.paper);
    this.paper.frustumCulled = false;
    const random = seeded(37);
    for (let i = 0; i < this.paper.count; i++) {
      this.paper.setColorAt(i, new T.Color([0xffc66b, 0xf4faff, podium[0].teamColorCss][i % 3]));
      this.confetti.push([random() * 7 - 3.5, random() * 2.9 - 1, random() * 4, random() * 6]);
    }
  }

  update(t: number, aspect: number) {
    const lift = smooth(t, 0.72, 2.26);
    for (const [i, rig] of this.cast.entries()) {
      const rhythm = Math.sin(3 * t + i);
      const cheer = i === 0 ? lift : smooth(t, 1.85 + i * 0.25, 3.18 + i * 0.25);
      rig.torso.rotation.set(0.03 * rhythm, 0.09 * Math.sin(t + i), 0.036 * rhythm);
      rig.head.rotation.set(-0.19 * cheer + i * 0.055, 0.28 * Math.sin(t * 1.6 + i), 0);
      rig.leftShoulder.rotation.z = -0.22 - cheer * (i === 0 ? 2.16 : 0.66 + i * 0.28 + 0.24 * rhythm);
      rig.leftElbow.rotation.x = -0.44 - 0.48 * cheer;
      rig.rightShoulder.rotation.z = 0.27 + (i === 0 ? 0.97 + 1.32 * lift : cheer * 1.96) + 0.08 * rhythm;
      rig.rightElbow.rotation.z = i === 0 ? 1.18 - 0.92 * lift : 0.25;
      rig.rightElbow.rotation.x = -0.48 + 0.23 * cheer;
    }
    // The stem stays in the raised hand and the bowl remains upright.
    const hand = this.cast[0].rightWrist;
    hand.localToWorld(this.cup.position.set(0, -0.089, 0.012));
    this.cup.rotation.z = 0.075 * Math.sin(3 * t);
    this.paper.visible = t > 1.82;
    if (this.paper.visible) {
      this.confetti.forEach(([x, z, offset, spin], i) => {
        const age = t - 1.82 - offset,
          f = age % 3.8;
        this.tmp.position.set(
          x + 0.29 * Math.sin(spin + 3 * f) + 0.18 * f,
          age < 0 ? 6 : 4.15 - 0.84 * f - 0.09 * f * f,
          z + 0.1 * Math.sin(f * 5)
        );
        this.tmp.rotation.set(t * spin, spin + t * 4, f * 3);
        this.tmp.updateMatrix();
        this.paper.setMatrixAt(i, this.tmp.matrix);
      });
      this.paper.instanceMatrix.needsUpdate = true;
    }
    const wide = smooth(t, 1.3, 4.35);
    const cam = this.camera;
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    const distance = T.MathUtils.lerp(Math.max(4.85, 3.5 / aspect), Math.max(6.6, 8.35 / aspect), wide);
    cam.position.set(Math.sin(t * 0.49 - 1) * 0.84, 1.44 + wide * 0.48, distance);
    this.target.set(0.2 * (1 - wide), 2.02 - 0.36 * wide, 0);
    cam.lookAt(this.target);
  }
  dispose() {
    const mats = new Set<T.Material>(),
      geo = new Set<T.BufferGeometry>();
    this.scene.traverse((m) => {
      if (m instanceof T.Mesh) {
        geo.add(m.geometry);
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mats.add(mat);
      }
    });
    this.paper.dispose();
    for (const m of mats) m.dispose();
    for (const g of geo) g.dispose();
    for (const map of this.maps) map.dispose();
    this.scene.clear();
  }
}
