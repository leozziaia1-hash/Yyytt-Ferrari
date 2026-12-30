import * as THREE from 'three';
import { FerrariDRS } from './FerrariDRS';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { TIRE_COMPOUNDS, type TireCompoundType } from '../physics/TireCompound';

export const FERRARI_NAME = 'Ferrari · 16';
export { DRS_HINGE } from './FerrariDRS';

// Each scene belongs to one player. Its geometry and materials are shared with
// detached parts and pit spares, and released when that game is disposed.
export async function loadFerrari(): Promise<THREE.Group> {
  const { scene } = await new GLTFLoader().loadAsync('/models/ferrari-16.glb');
  return scene;
}

type Surface = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

// Recolour only the yellow ink in the supplied flanks. Keep the specular
// highlights, sidewall lettering, rubber grain and baked ambient occlusion.
export function setFerrariCompound(
  wheel: THREE.Group,
  compound: TireCompoundType,
  blur = { value: 0 }
): void {
  wheel.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const source = obj.material as THREE.MeshStandardMaterial;
    if (!['wall', 'wallR'].includes(source.userData.mapKey)) return;
    const color = TIRE_COMPOUNDS[compound].stripeColorHex;
    if (source.userData.ink) {
      source.userData.ink.setHex(color);
      return;
    }
    const mat = source.clone();
    const ink = new THREE.Color(color);
    mat.userData.ink = ink;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.compoundInk = { value: ink };
      shader.uniforms.tyreBlur = blur;
      shader.fragmentShader =
        'uniform vec3 compoundInk; uniform float tyreBlur;\n' +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          `
          vec4 wall = texture2D(map, vMapUv);
          if (tyreBlur > .002) {
            // Integrate over a short shutter interval about the wheel axle.
            vec2 radial = vMapUv - .5;
            for (int i = 1; i <= 3; i++) {
              float angle = float(i) * tyreBlur * .087;
              vec2 a = radial * cos(angle) + .5;
              vec2 b = vec2(-radial.y, radial.x) * sin(angle);
              wall += texture2D(map, a+b) + texture2D(map, a-b);
            }
            wall /= 7.;
          }
          diffuseColor *= wall;
          float yellow = smoothstep(.042, .30, diffuseColor.g - diffuseColor.b);
          diffuseColor.rgb = mix(diffuseColor.rgb, compoundInk * diffuseColor.r, yellow);
        `
        );
    };
    obj.material = mat;
  });
}

// Displacements are relative to the original mesh, so a pit repair can reset
// the influences without accumulating a single frame of plastic deformation.
function deformation(mesh: Surface, offsets: ((x: number, y: number, z: number) => number[])[]) {
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = offsets.map((offset) => {
    const delta = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      delta.set(offset(pos.getX(i), pos.getY(i), pos.getZ(i)), i * 3);
    }
    return new THREE.BufferAttribute(delta, 3);
  });
  mesh.updateMorphTargets();
}

// Use actual displacement to break up the paint along a crushed edge.
// Object-space streaks stay fixed to the carbon as the car and debris move.
// The detached nose inherits frozen morph weights, the spare starts clean.
function addPaintAbrasion(mesh: Surface) {
  mesh.material = mesh.material.clone();
  mesh.material.onBeforeCompile = (shader) => {
    const varyings = 'varying vec4 vImpact;\n';
    shader.vertexShader =
      varyings +
      shader.vertexShader.replace(
        '#include <morphtarget_vertex>',
        `#include <morphtarget_vertex>
       vImpact = vec4(position, length(transformed - position));`
      );
    shader.fragmentShader =
      varyings +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
       float dent = smoothstep(.003, .064, vImpact.w);
       vec3 p = vImpact.xyz;
       float band = p.y * 1.6 + abs(p.x) * .59 + p.z * .04;
       vec2 cell = floor(vec2(band * 165., p.z * 11.));
       float grain = fract(sin(dot(cell, vec2(12.9898,78.233))) * 43758.5453);
       float scratch = smoothstep(.76, 1., grain + dent*.22) * dent;
       vec3 exposed = mix(vec3(.009,.011,.014), vec3(.32,.30,.27), smoothstep(.96,.985,grain));
       diffuseColor.rgb = mix(diffuseColor.rgb, exposed, scratch);`
      );
  };
}

export class FerrariRig {
  readonly wheelBlur = Array.from({ length: 4 }, () => ({ value: 0 }));
  private lastWheelAngle = [0, 0, 0, 0];
  private parts = new Map<string, THREE.Group>();
  private suspension: Surface[][] = [[], [], [], []];
  private panels: { mesh: Surface; side: number }[] = [];
  readonly sockets: THREE.Group[] = [];
  readonly wheelCarriers: THREE.Group[] = [];
  readonly front = new THREE.Group();
  readonly left = new THREE.Group();
  readonly right = new THREE.Group();
  readonly drs: FerrariDRS;
  readonly rear = new THREE.Group();
  private readonly pristineFront: THREE.Group;
  private readonly pristineRear: THREE.Group;
  readonly nose: Surface;
  readonly rainLight: THREE.MeshStandardMaterial;
  readonly brakes = new THREE.MeshStandardMaterial({
    color: 0x484441,
    roughness: 0.64,
    metalness: 0.38,
    side: THREE.DoubleSide,
  });
  readonly exposedHubs: THREE.Group[] = [];
  readonly rotors: THREE.Mesh[] = [];

  part(key: string) {
    const group = this.parts.get(key);
    if (!group) throw new Error('Falta una pieza del Ferrari: ' + key);
    return group;
  }

  constructor(scene: THREE.Group, root: THREE.Group) {
    for (const mesh of [...scene.children] as Surface[]) {
      const key = mesh.userData.part as string;
      if (!this.parts.has(key)) {
        const group = new THREE.Group();
        group.name = key;
        this.parts.set(key, group);
      }
      // Transfer the GLB node transforms to the articulated groups below.
      mesh.position.set(0, 0, 0);
      this.part(key).add(mesh);
      const mat = mesh.material;
      if (mat.map) mat.map.anisotropy = 4;
      mesh.receiveShadow = true;
      if (['podl', 'podr', 'enginel', 'enginer'].includes(mat.userData.mapKey)) {
        const side = mat.userData.mapKey.endsWith('l') ? -1 : 1;
        const engine = mat.userData.mapKey.startsWith('engine');
        deformation(mesh, [
          (x, y, z) => {
            const weight = engine
              ? THREE.MathUtils.smoothstep(-z, 0.45, 1.96)
              : THREE.MathUtils.smoothstep(Math.abs(x), 0.46, 0.86);
            return [
              -side * weight * (0.076 + 0.02 * Math.sin(z * 61 + y * 38)),
              -0.033 * weight,
              engine ? 0.16 * weight : 0,
            ];
          },
        ]);
        addPaintAbrasion(mesh);
        this.panels.push({ mesh, side: engine ? 0 : side });
      }
    }
    this.nose = this.part('nose').children[0] as Surface;
    const crush = (z: number) => THREE.MathUtils.smoothstep(z, 1.99, 2.85);
    deformation(this.nose, [
      (x, y, z) => [x * 0.14 * crush(z), (0.062 + 0.035 * Math.sin(z * 45)) * crush(z), -0.29 * crush(z)],
      ...[-1, 1].map((side) => (x: number, y: number, z: number) => {
        const w = crush(z) * THREE.MathUtils.smoothstep(x * side, -0.03, 0.12);
        return [-side * 0.079 * w, 0.034 * w * Math.cos(54 * z), -0.092 * w];
      }),
    ]);
    addPaintAbrasion(this.nose);
    this.left.add(this.part('mainL'), this.part('upperL'), this.part('frontEndL'));
    this.right.add(this.part('mainR'), this.part('upperR'), this.part('frontEndR'));
    this.front.add(this.part('nose'), this.part('bridge'), this.left, this.right);
    this.drs = new FerrariDRS(this.part('rear'), this.part('drs'));
    this.rear.add(...['rear', 'drs', 'pylonL', 'pylonR', 'rearEndL', 'rearEndR'].map((k) => this.part(k)));
    this.part('steering').position.set(0, 0.541, 0.442);
    root.add(this.part('body'), this.part('steering'), this.part('exhaust'), this.front, this.rear);
    this.rainLight = this.surface('exhaust', 'Diodos').material;
    // Keep an untouched rig even when a pit is built after a crash.
    // The snapshots share textures and buffers, but not morph weights.
    this.pristineFront = this.front.clone();
    this.pristineRear = this.rear.clone();

    for (let i = 0; i < 4; i++) {
      const side = i % 2 ? 1 : -1;
      const front = i < 2;
      const pivot = new THREE.Group();
      pivot.position.set(side * (front ? 0.845 : 0.804), 0.357, front ? 1.8 : -1.8);
      pivot.userData.baseY = pivot.position.y;
      const spring = this.part('spring' + i);
      for (const mesh of spring.children as Surface[]) {
        const reach = (x: number) => THREE.MathUtils.smoothstep(Math.abs(x), 0.19, front ? 0.64 : 0.56);
        deformation(mesh, [
          (x) => [0, reach(x) * 0.1, 0],
          (x, y, z) => {
            const bend = Math.sin(Math.PI * reach(x));
            return [
              -side * 0.09 * bend,
              (y > 0.33 ? 0.087 : -0.085) * bend,
              Math.sign(z - pivot.position.z) * 0.11 * bend,
            ];
          },
        ]);
        this.suspension[i].push(mesh);
      }
      const carrier = new THREE.Group();
      const wheel = this.part('wheel' + i);
      const nut = this.part('nut' + i);
      wheel.add(nut);
      carrier.add(wheel);
      pivot.add(carrier, this.part('hub' + i));
      if (front) pivot.add(this.part('brow' + i));
      this.addBrakeHardware(i, pivot, side);
      this.sockets.push(pivot);
      this.wheelCarriers.push(carrier);
      root.add(spring, pivot);
    }
  }

  private readonly dust = Array.from({ length: 5 }, () => ({ value: 0 }));
  private readonly restorePaint: Array<() => void> = [];

  // Fit a second material layer over the existing wear and deformation shaders.
  // Restoring the previous hook also restores the original program on circuit change.
  setSurfaceDust(enabled: boolean) {
    for (const restore of this.restorePaint) restore();
    this.restorePaint.length = 0;
    for (const weight of this.dust) weight.value = 0;
    if (!enabled) return;
    const coat = (mesh: Surface, channel: number) => {
      const mat = mesh.material;
      const base = mat.onBeforeCompile, key = mat.customProgramCacheKey;
      const cache = mat.customProgramCacheKey() + '-grit-' + (channel === 4 ? 'body' : 'tyre');
      mat.customProgramCacheKey = () => cache;
      mat.onBeforeCompile = (shader, renderer) => {
        base.call(mat, shader, renderer);
        shader.uniforms.uGravel = this.dust[channel];
        const vary = 'varying vec3 vDustCoord;\n';
        shader.vertexShader = vary + shader.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\n vDustCoord = position;');
        shader.fragmentShader = vary + 'uniform float uGravel;\n' + shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           if (uGravel > 0.001) {
             vec3 q = vDustCoord;
             vec3 cell3 = floor(q * vec3(270., 240., 170.));
             float fleck = fract(sin(dot(cell3, vec3(17.31, 78.17, 47.15))) * 18539.81);
             float bands = sin(q.x * 91. + 2. * sin(q.z * 16.) + q.y * 8.) * .5 + .5;
             float coat = ${channel === 4
              ? '(.045 + .23 * (1.-smoothstep(.15,.64,q.y))) * (.63+.37*bands) + .43*step(.957,fleck)'
              : '.14 + .14 * bands + .21 * smoothstep(.7,1.,fleck)'};
             diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.50,.34,.19) * (.65 + fleck*.42), coat*uGravel);
           }`
        );
      };
      mat.needsUpdate = true;
      this.restorePaint.push(() => {
        mat.onBeforeCompile = base;
        mat.customProgramCacheKey = key;
        mat.needsUpdate = true;
      });
    };
    for (let i = 0; i < 4; i++) coat(this.surface('wheel' + i, 'Neumático · banda'), i);
    for (const panel of this.panels) coat(panel.mesh, 4);
    coat(this.nose, 4);
  }

  updateSurfaceDust(wheels: readonly { dirt: number }[], film: number) {
    for (let i = 0; i < 4; i++) this.dust[i].value = wheels[i].dirt;
    this.dust[4].value = film;
  }

  createSpareWing(front: boolean): THREE.Group {
    return (front ? this.pristineFront : this.pristineRear).clone();
  }

  // Only draw the hardware when the wheel is off. The drum in the source
  // model is a carbon fairing. Only the friction ring should glow when hot.
  private addBrakeHardware(i: number, pivot: THREE.Group, side: number) {
    const hub = new THREE.Group();
    hub.name = 'Portamangueta';
    hub.visible = false;
    pivot.add(hub);
    this.exposedHubs.push(hub);
    const steel = this.surface('hub' + i, 'Acero azulado').material;
    const alloy = this.surface('nut' + i, 'Titanio').material;
    const carbon = this.surface('hub' + i, 'Carbono · seco').material;
    const rotor = new THREE.Mesh(new THREE.RingGeometry(0.096, 0.182, 64), this.brakes);
    rotor.rotation.y = (side * Math.PI) / 2;
    rotor.position.x = side * 0.016;
    this.rotors.push(rotor);
    hub.add(rotor);
    const cylinder = (r: number, length: number, x: number, material: THREE.Material) => {
      const obj = new THREE.Mesh(new THREE.CylinderGeometry(r, r, length, 32), material);
      obj.rotation.z = Math.PI / 2;
      obj.position.x = side * x;
      hub.add(obj);
    };
    cylinder(0.096, 0.048, 0.037, steel);
    cylinder(0.071, 0.016, 0.068, alloy);
    cylinder(0.052, 0.017, 0.083, steel);
    const tip = i < 2 ? 0.149 : 0.19;
    cylinder(0.033, tip - 0.09, (0.09 + tip) / 2, alloy);
    cylinder(0.022, 0.003, tip, carbon);
    const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.083, 0.198, 0.076), alloy);
    caliper.position.set(0.03 * side, 0, i < 2 ? -0.15 : 0.15);
    hub.add(caliper);
    // Vented carbon ring, drive pegs and concentric centre-lock threads.
    const holes = new THREE.InstancedMesh(new THREE.CircleGeometry(0.0045, 6), carbon, 64);
    const pins = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.009, 0.009, 0.024, 8), alloy, 8);
    const threads = new THREE.InstancedMesh(new THREE.TorusGeometry(0.033, 0.0016, 4, 24), steel, 8);
    const pose = new THREE.Matrix4();
    for (let j = 0; j < 64; j++) {
      const a = (j * Math.PI) / 32;
      const r = j % 2 ? 0.168 : 0.154;
      holes.setMatrixAt(
        j,
        pose.makeRotationY((side * Math.PI) / 2).setPosition(side * 0.017, r * Math.cos(a), r * Math.sin(a))
      );
      if (j % 8) continue;
      pins.setMatrixAt(
        j / 8,
        pose.makeRotationZ(Math.PI / 2).setPosition(side * 0.07, 0.081 * Math.cos(a), 0.081 * Math.sin(a))
      );
      threads.setMatrixAt(
        j / 8,
        pose.makeRotationY(Math.PI / 2).setPosition(side * (tip - 0.004 - j * 0.00052), 0, 0)
      );
    }
    hub.add(holes, pins, threads);
  }

  surface(key: string, materialName: string): Surface {
    const mesh = (this.part(key).children as Surface[]).find((m) => m.material.name === materialName);
    if (!mesh) throw new Error('Material del Ferrari ausente: ' + materialName);
    return mesh;
  }

  updateWheelBlur(i: number, angle: number, dt: number) {
    // Resolve each wheel independently so a locked wheel becomes sharp.
    const omega = Math.abs(angle - this.lastWheelAngle[i]) / Math.max(dt, 0.001);
    this.lastWheelAngle[i] = angle;
    const target = THREE.MathUtils.smoothstep(omega, 15, 165);
    const blur = this.wheelBlur[i];
    blur.value = THREE.MathUtils.damp(blur.value, target, 25, dt);
  }

  updateSuspension(i: number, travel: number, broken: boolean) {
    for (const mesh of this.suspension[i]) {
      mesh.morphTargetInfluences![0] = travel * 10;
      mesh.morphTargetInfluences![1] = broken ? 1 : 0;
    }
  }

  updateBody(left: number, right: number, rear: number) {
    for (const { mesh, side } of this.panels) {
      mesh.morphTargetInfluences![0] = THREE.MathUtils.clamp(
        side === 0 ? rear : side < 0 ? left : right,
        0,
        1
      );
    }
  }
}

// Capture the untouched assembly before FerrariRig reparents its meshes.
// Share immutable GLB data, isolate paint and morph buffers on every rig.
export function ferrariFactory(original: THREE.Group) {
  return () => {
    const copy = original.clone(true);
    const materials = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
    for (const mesh of copy.children as Surface[]) {
      const source = mesh.material;
      if (!materials.has(source)) {
        const material = source.clone();
        if (source.map) material.map = source.map.clone();
        materials.set(source, material);
      }
      mesh.material = materials.get(source)!;
      mesh.geometry = mesh.geometry.clone();
    }
    return copy;
  };
}
