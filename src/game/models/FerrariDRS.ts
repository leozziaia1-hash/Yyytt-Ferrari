import * as THREE from 'three';

// Axis through both endplate bearings. The GLB's local origin was near the
// centre of the curved trailing edge, several cm above the outboard tips.
export const DRS_HINGE = new THREE.Vector3(0, 0.967, -2.441);
const assetOrigin = new THREE.Vector3(0, 1.01, -2.425);
const up = new THREE.Vector3(0, 1, 0);
const anchor = new THREE.Vector3(0, 1.052, -2.127);
const clevis = new THREE.Vector3(0, 0.958, -2.274).sub(DRS_HINGE);
const strokeAngle = -0.287;

export class FerrariDRS {
  private phase = 0;
  private time = 0;
  private readonly linkage = new THREE.Group();
  private readonly rod: THREE.Mesh;
  private readonly direction = new THREE.Vector3();

  constructor(
    fixed: THREE.Group,
    private flap: THREE.Group
  ) {
    // Match the camber of the main plane at the slot. Keep the trailing
    // edge on its bearings. Other cars can share the input GLB buffers.
    for (const mesh of flap.children as THREE.Mesh[]) {
      const geo = (mesh.geometry = mesh.geometry.clone());
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const chord = THREE.MathUtils.smoothstep(p.getZ(i), -0.02, 0.184);
        const span = Math.abs(p.getX(i)) / 0.603;
        const rise = -0.003 + 0.037 * span ** 2.4 + 0.026 * span ** 8;
        p.setY(i, p.getY(i) + chord * rise);
      }
      geo.translate(0, assetOrigin.y - DRS_HINGE.y, assetOrigin.z - DRS_HINGE.z);
      geo.computeVertexNormals();
    }
    flap.position.copy(DRS_HINGE);
    // Replace the static strut and pin. Shorten only the central fairing,
    // leaving the lower aerofoil and beam wings in their original positions.
    for (const mesh of [...fixed.children] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]) {
      if (['Titanio', 'Acero azulado', 'Cerámica'].includes(mesh.material.name)) fixed.remove(mesh);
      if (mesh.material.name !== 'Carbono · sarga') continue;
      const geo = (mesh.geometry = mesh.geometry.clone());
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        if (p.getY(i) > 0.7 && p.getZ(i) < -2.04) p.setZ(i, -2.04 + (p.getZ(i) + 2.04) * 0.63);
      }
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
    }
    const carbon = new THREE.MeshStandardMaterial({ color: 0x202126, metalness: 0.32, roughness: 0.38 });
    const alloy = new THREE.MeshStandardMaterial({ color: 0xc3c6cb, metalness: 0.86, roughness: 0.22 });
    function cylinder(
      parent: THREE.Object3D,
      mat: THREE.Material,
      r: number,
      length: number,
      pos: THREE.Vector3,
      transverse = false,
      base = r
    ) {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, base, length, 12), mat);
      mesh.position.copy(pos);
      if (transverse) mesh.rotation.z = Math.PI / 2;
      parent.add(mesh);
      return mesh;
    }
    for (const side of [-1, 1]) {
      cylinder(fixed, carbon, 0.015, 0.021, new THREE.Vector3(side * 0.605, DRS_HINGE.y, DRS_HINGE.z), true);
      cylinder(fixed, alloy, 0.007, 0.026, new THREE.Vector3(side * 0.605, DRS_HINGE.y, DRS_HINGE.z), true);
      const ear = clevis.clone().add(new THREE.Vector3(side * 0.011, -0.017, 0));
      cylinder(flap, carbon, 0.006, 0.04, ear, false, 0.012);
    }
    cylinder(flap, alloy, 0.008, 0.041, clevis, true).name = 'Pasador DRS';
    cylinder(fixed, carbon, 0.014, 0.164, new THREE.Vector3(0, 0.972, anchor.z), false, 0.023);
    cylinder(fixed, alloy, 0.011, 0.038, anchor, true);
    this.linkage.name = 'Actuador DRS';
    this.linkage.position.copy(anchor);
    fixed.add(this.linkage);
    cylinder(this.linkage, carbon, 0.011, 0.112, new THREE.Vector3(0, 0.056, 0), false, 0.015);
    cylinder(this.linkage, alloy, 0.012, 0.008, new THREE.Vector3(0, 0.112, 0));
    // The ram slides into the barrel with its exposed end pinned to the flap.
    this.rod = cylinder(this.linkage, alloy, 0.005, 0.092, new THREE.Vector3());
    this.rod.name = 'Vástago DRS';
    this.reset();
  }

  private pose(angle: number) {
    this.flap.rotation.set(angle, 0, 0);
    const axis = this.direction.copy(clevis).applyQuaternion(this.flap.quaternion).add(DRS_HINGE).sub(anchor);
    this.rod.position.y = axis.length() - 0.046;
    this.linkage.quaternion.setFromUnitVectors(up, axis.normalize());
    this.linkage.visible = this.flap.visible;
    return angle;
  }

  disconnect() {
    this.linkage.visible = false;
  }

  reset() {
    this.phase = this.time = 0;
    this.pose(0);
  }

  step(open: boolean, dt: number, speedKmh: number, testStroke = 0) {
    this.time += dt;
    const target = open ? 1 : THREE.MathUtils.clamp(testStroke, 0, 1);
    // Integrate actuator travel in seconds. Reversing mid-stroke starts
    // from the existing travel, with no reset or frame-dependent lerp.
    this.phase += THREE.MathUtils.clamp(target - this.phase, -dt / (2 / 15), dt / 0.2);
    const travel = THREE.MathUtils.smoothstep(this.phase, 0, 1);
    const flex = 0.0013 * THREE.MathUtils.smoothstep(speedKmh, 140, 320) * Math.sin(53 * this.time);
    return this.pose(travel * (strokeAngle + flex));
  }
}
