import * as THREE from 'three';
import type { DynamicProp } from '../../world/TrackBuilder';
import { APEXES, projectTrack, sampleTrack } from './BarcelonaLayout';
import { at } from './BarcelonaGeometry';

type Board = DynamicProp &
  Required<Pick<DynamicProp, 'prevPosition' | 'prevRotation' | 'initialPosition' | 'initialRotation'>>;

// Foam distance markers sit on the apron. The impact subsystem calls these same
// hooks on every circuit. Heights must follow the road even after the first bounce.
export class BarcelonaBoards {
  readonly dynamicProps: Board[] = [];
  addBrakingBoards(group: THREE.Group, mat: THREE.Material) {
    const geometries = Array.from({ length: 4 }, (_, i) => {
      const g = new THREE.BoxGeometry(1.62, 1.08, 0.12);
      const uv = g.getAttribute('uv');
      for (let j = 0; j < uv.count; j++) {
        const u = uv.getX(j),
          v = uv.getY(j);
        uv.setXY(j, i / 4 + 0.003 + (j < 16 ? 0 : u * 0.244), 0.002 + v * 0.121);
      }
      const color = new THREE.Color(0xf6f6f1),
        rgb = [];
      for (let j = 0; j < uv.count; j++) rgb.push(color.r, color.g, color.b);
      g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
      return g;
    });
    const add = (s: number, side: number, id: number) => {
      const p = sampleTrack(s),
        offset = side * (p.halfWidth + 2.35);
      const mesh = new THREE.Mesh(geometries[id], mat);
      mesh.name = ['150 m', '100 m', '50 m', 'DRS'][id];
      const position = at(p, offset, 0.54);
      const rotation = new THREE.Vector3(0, Math.atan2(-p.dx, -p.dz), 0);
      mesh.position.copy(position);
      mesh.rotation.setFromVector3(rotation, 'YXZ');
      mesh.castShadow = true;
      group.add(mesh);
      this.dynamicProps.push({
        mesh,
        type: 'sign',
        id: this.dynamicProps.length,
        position,
        rotation,
        velocity: new THREE.Vector3(),
        angularVelocity: new THREE.Vector3(),
        initialPosition: position.clone(),
        initialRotation: rotation.clone(),
        prevPosition: position.clone(),
        prevRotation: rotation.clone(),
        isSleeping: true,
        mass: 2.5,
        height: 1.08,
        radius: 0.73,
        baseY: p.y,
      });
    };
    for (const [index, side] of [
      [0, -1],
      [3, -1],
      [4, 1],
      [6, 1],
      [8, -1],
      [9, 1],
      [11, -1],
      [12, -1],
    ]) {
      for (let i = 0; i < 3; i++) add(APEXES[index] - 150 + 50 * i, side, i);
    }
    for (const s of [2954, 4512]) add(s, -1, 3);
  }
  impartImpulseToProp(prop: DynamicProp, velocity: THREE.Vector3, normal: THREE.Vector3) {
    const v = Math.min(75, velocity.length());
    prop.isSleeping = false;
    prop.velocity
      .copy(velocity)
      .multiplyScalar(0.24)
      .addScaledVector(normal, v * 0.08);
    prop.velocity.y = 1.2 + v * 0.079;
    prop.angularVelocity.set(3.2 + v * 0.14, normal.z * 6, normal.x * 3);
  }
  updateDynamicProps(dt: number) {
    for (const p of this.dynamicProps) {
      if (p.isSleeping) continue;
      p.prevPosition.copy(p.position);
      p.prevRotation.copy(p.rotation);
      p.velocity.y -= 9.81 * dt;
      p.position.addScaledVector(p.velocity, dt);
      p.rotation.addScaledVector(p.angularVelocity, dt);
      p.velocity.multiplyScalar(Math.exp(-0.4 * dt));
      p.baseY = projectTrack(p.position.x, p.position.z).y;
      const height = p.baseY + 0.06 + 0.48 * Math.abs(Math.cos(p.rotation.x));
      if (p.position.y <= height) {
        p.position.y = height;
        if (p.velocity.y < 0) p.velocity.y *= -0.26;
        p.velocity.multiplyScalar(0.72);
        p.angularVelocity.multiplyScalar(0.71);
        if (p.velocity.lengthSq() < 0.6) {
          p.position.y = p.baseY + 0.082;
          p.rotation.set(Math.PI / 2, p.rotation.y, 0);
          p.velocity.setScalar(0);
          p.angularVelocity.setScalar(0);
          p.isSleeping = true;
          p.mesh.position.copy(p.position);
          p.mesh.rotation.setFromVector3(p.rotation, 'YXZ');
        }
      }
    }
  }
  syncDynamicPropsVisuals(alpha: number) {
    for (const p of this.dynamicProps) {
      if (p.isSleeping) continue;
      p.mesh.position.lerpVectors(p.prevPosition, p.position, alpha);
      const prev = p.prevRotation,
        r = p.rotation;
      p.mesh.rotation.set(
        THREE.MathUtils.lerp(prev.x, r.x, alpha),
        THREE.MathUtils.lerp(prev.y, r.y, alpha),
        THREE.MathUtils.lerp(prev.z, r.z, alpha),
        'YXZ'
      );
    }
  }
  resetDynamicProps() {
    for (const p of this.dynamicProps) {
      p.isSleeping = true;
      p.lastHitTime = undefined;
      p.velocity.setScalar(0);
      p.angularVelocity.setScalar(0);
      p.position.copy(p.initialPosition);
      p.rotation.copy(p.initialRotation);
      p.prevPosition.copy(p.position);
      p.prevRotation.copy(p.rotation);
      p.mesh.position.copy(p.position);
      p.mesh.rotation.setFromVector3(p.rotation, 'YXZ');
    }
  }
}
