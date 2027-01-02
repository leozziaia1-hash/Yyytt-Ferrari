import * as T from 'three';
import { PilotModelBuilder } from '../pilot/PilotModelBuilder';

const joints = [
  'pelvis',
  'torso',
  'head',
  'leftShoulder',
  'leftElbow',
  'leftWrist',
  'rightShoulder',
  'rightElbow',
  'rightWrist',
  'leftHip',
  'leftKnee',
  'leftAnkle',
  'rightHip',
  'rightKnee',
  'rightAnkle',
] as const;
type Rig = Record<(typeof joints)[number], T.Bone>;
const paintTag = 0x102032,
  trimTag = 0x155621;

// Bake the detailed walk rig once. Transform every part (down to individual
// glove fingers) to bind space and give it the nearest articulated joint.
// All three drivers share the vertex buffers, with one draw per driver.
export function bakeDriver() {
  const tag = new T.Texture();
  const source = PilotModelBuilder.buildAnatomicalPilot(undefined, {
    fabric: tag,
    paint: paintTag,
    trim: trimTag,
  });
  source.root.updateMatrixWorld(true);
  const links = joints.map((name) => {
    const node = source[name];
    return { name, parent: joints.findIndex((k) => source[k] === node.parent), matrix: node.matrix.clone() };
  });
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    skin: number[] = [],
    weights: number[] = [],
    surface: number[] = [],
    indices: number[] = [];
  const v = new T.Vector3(),
    nm = new T.Matrix3();
  const materials = new Set<T.Material>(),
    geometries = new Set<T.BufferGeometry>();
  source.root.traverse((m) => {
    if (!(m instanceof T.Mesh)) return;
    const g = m.geometry as T.BufferGeometry,
      mat = m.material as T.MeshStandardMaterial;
    materials.add(mat);
    geometries.add(g);
    if (m === source.leftFootShadow || m === source.rightFootShadow) return;
    let parent = m.parent,
      joint = -1;
    while (parent && joint === -1) {
      joint = joints.findIndex((k) => source[k] === parent);
      parent = parent.parent;
    }
    if (joint === -1) throw new Error('Unbound pilot component');
    const hex = mat.color.getHex();
    const id = mat.map === tag ? 3 : hex === paintTag ? 1 : hex === trimTag ? 2 : 0;
    const offset = positions.length / 3,
      a = g.attributes;
    nm.getNormalMatrix(m.matrixWorld);
    for (let i = 0; i < a.position.count; i++) {
      v.fromBufferAttribute(a.position, i).applyMatrix4(m.matrixWorld);
      positions.push(v.x, v.y, v.z);
      v.fromBufferAttribute(a.normal, i).applyMatrix3(nm).normalize();
      normals.push(v.x, v.y, v.z);
      colors.push(mat.color.r, mat.color.g, mat.color.b);
      surface.push(id, mat.roughness, mat.metalness);
      skin.push(joint, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
    const mirrored = m.matrixWorld.determinant() < 0;
    for (let k = 0; k < (g.index?.count ?? a.position.count); k++) {
      const i = mirrored ? k - (k % 3) + 2 - (k % 3) : k;
      indices.push(offset + (g.index ? g.index.getX(i) : i));
    }
  });
  for (const mat of materials) mat.dispose();
  for (const g of geometries) g.dispose();
  tag.dispose();
  const geo = new T.BufferGeometry();
  for (const [name, data] of Object.entries({
    position: positions,
    normal: normals,
    color: colors,
    finishSurface: surface,
  })) {
    geo.setAttribute(name, new T.Float32BufferAttribute(data, 3));
  }
  geo.setAttribute('skinIndex', new T.Uint16BufferAttribute(skin, 4));
  geo.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4));
  geo.setIndex(indices);
  return { geo, links };
}

const down = new T.Vector3(0, -1, 0);
const { smootherstep: ease, lerp } = T.MathUtils;
export class PodiumDriver {
  readonly grip = new T.Vector3();
  readonly root = new T.Group();
  readonly rig = {} as Rig;
  readonly body: T.SkinnedMesh;
  private paint = new T.Color();
  private trim = new T.Color();
  private dir = new T.Vector3();
  private bend = new T.Vector3();
  private elbow = new T.Vector3();
  private end = new T.Vector3();
  private rotation = new T.Quaternion();
  constructor(template: ReturnType<typeof bakeDriver>, atlas: T.Texture, badge: T.Vector2) {
    this.root.name = 'AnatomicalRacingPilot';
    const bones = template.links.map(({ name, matrix }) => {
      const node = (this.rig[name] = new T.Bone());
      node.name = name;
      node.applyMatrix4(matrix);
      return node;
    });
    template.links.forEach(({ parent }, i) => (bones[parent] ?? this.root).add(bones[i]));
    const material = new T.MeshStandardMaterial({ vertexColors: true });
    material.customProgramCacheKey = () => 'podium-fabric-v3';
    material.onBeforeCompile = (shader) => {
      shader.uniforms.badgeMap = { value: atlas };
      shader.uniforms.badgeOrigin = { value: badge };
      shader.uniforms.suitPaint = { value: this.paint };
      shader.uniforms.suitTrim = { value: this.trim };
      const vary = 'varying vec3 vFinish, vTailor;\n';
      shader.vertexShader =
        vary +
        'attribute vec3 finishSurface;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n vFinish=finishSurface; vTailor=position;'
        );
      shader.fragmentShader =
        vary +
        'uniform sampler2D badgeMap; uniform vec2 badgeOrigin; uniform vec3 suitPaint,suitTrim;\n' +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            `
         #include <color_fragment>
         float typeId=vFinish.x;
         if(typeId>.5) diffuseColor.rgb=abs(typeId-2.)<.25?suitTrim:suitPaint;
         if(typeId>2.5){
           float seam=abs(abs(vTailor.x)-.146);
           float piping=1.-smoothstep(.005,.009,seam);
           float fabric=.96+.04*cos(vTailor.y*460.)*(1.-smoothstep(.001,.012,fwidth(vTailor.y)));
           diffuseColor.rgb=mix(suitPaint*fabric,suitTrim,piping);
           vec2 logo=(vTailor.xy-vec2(0.,1.211))/vec2(.238,.088)+.5;
           vec3 ink=texture2D(badgeMap,badgeOrigin+clamp(logo,.02,.98)*vec2(.25,.125)).rgb;
           if(vTailor.z>.08 && max(abs(logo.x-.5),abs(logo.y-.5))<.5) diffuseColor.rgb=ink;
         }
       `
          )
          .replace(
            '#include <roughnessmap_fragment>',
            '#include <roughnessmap_fragment>\nroughnessFactor=max(.095,vFinish.y);'
          )
          .replace(
            '#include <metalnessmap_fragment>',
            '#include <metalnessmap_fragment>\nmetalnessFactor=vFinish.z;'
          );
    };
    this.body = new T.SkinnedMesh(template.geo, material);
    this.body.frustumCulled = false;
    this.root.add(this.body);
    this.root.updateMatrixWorld(true);
    this.body.bind(new T.Skeleton(bones));
  }
  dress(paint: string, trim: string) {
    this.paint.set(paint);
    this.trim.set(trim);
  }
  // Two-link analytic IK. The pole vector projects out from the ribs so the
  // elbows stay clear as the wrists pass from chest height to overhead.
  private arm(side: number, x: number, y: number, z: number, raise = 1) {
    const b = this.rig;
    const a = side < 0 ? b.leftShoulder : b.rightShoulder;
    const e = side < 0 ? b.leftElbow : b.rightElbow;
    const w = side < 0 ? b.leftWrist : b.rightWrist;
    const d = this.dir.set(side * x, y, z).sub(a.position);
    const length = T.MathUtils.clamp(d.length(), 0.031, 0.509);
    d.normalize();
    const pole = this.bend.set(side, -0.85, -0.35);
    pole.addScaledVector(d, -pole.dot(d)).normalize();
    const l = (0.27 * 0.27 - 0.24 * 0.24 + length * length) / (2 * length);
    const elbow = this.elbow
      .copy(d)
      .multiplyScalar(l)
      .addScaledVector(pole, Math.sqrt(Math.max(0, 0.27 * 0.27 - l * l)));
    const fore = this.end.copy(d).multiplyScalar(length).sub(elbow).normalize();
    a.quaternion.setFromUnitVectors(down, elbow.normalize());
    e.quaternion.setFromUnitVectors(down, fore).premultiply(this.rotation.copy(a.quaternion).invert());
    // Palm axis upwards, toward the stem or the other glove.
    w.rotation.set(-raise * Math.PI, side * (0.8 - 0.56 * raise), 0, 'YXZ');
    w.quaternion.premultiply(this.rotation.copy(a.quaternion).multiply(e.quaternion).invert());
  }
  animate(t: number, i: number) {
    const b = this.rig;
    const breath = Math.sin(3.2 * t + i * 1.76);
    const lift =
      ease(t, 1.52, 2.94) -
      0.32 * ease(t, 4.05, 4.66) +
      0.32 * ease(t, 4.66, 5.25) -
      0.73 * ease(t, 7.36, 8.85);
    const nod = Math.sin(ease(t, 0.3, 1.46) * Math.PI);
    const turn = Math.sin(1.11 * t + i * 0.72);
    b.torso.rotation.set(0.019 * breath + 0.082 * nod, 0.125 * turn, 0.023 * Math.sin(2.34 * t + i));
    b.torso.position.y = 0.96 + 0.005 * breath - 0.028 * nod;
    b.pelvis.rotation.y = 0.035 * turn;
    b.head.rotation.set(
      0.18 * nod - 0.23 * lift + 0.025 * breath,
      i === 0 ? 0.34 * turn : (i === 1 ? 0.36 : -0.36) + 0.18 * turn,
      0.038 * breath
    );
    if (i === 0) {
      const y = 0.078 + 0.717 * lift - 0.04 * nod;
      const z = 0.335 - 0.079 * lift + 0.085 * Math.sin(Math.PI * lift);
      this.grip.set(0, y + 0.18, z);
      this.arm(-1, 0.175, y, z);
      this.arm(1, 0.175, y, z);
    } else {
      const clock = t - 0.34 * i;
      const greeting = ease(clock, 2.7, 3.54) - ease(clock, 4.68, 5.57);
      const clap = ease(clock, 0.45, 1.19) * (1 - greeting);
      const opening = 0.5 + 0.5 * Math.cos(clock * 13 + Math.sin(2 * clock));
      const x = lerp(0.316, 0.032 + 0.145 * opening, clap);
      for (let side = -1; side <= 1; side += 2) {
        const wave = side === (i === 1 ? -1 : 1) ? greeting : 0;
        this.arm(
          side,
          x + 0.1 * wave * Math.sin(8 * t),
          -0.08 + 0.37 * clap + 0.84 * wave + 0.022 * breath,
          0.13 + 0.24 * clap + 0.034 * opening,
          0.78 * clap + wave
        );
      }
    }
  }
}
