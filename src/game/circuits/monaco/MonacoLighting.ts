import * as T from 'three';
import { paintKey } from '../../models/TeamPaint';
import { LAP_LENGTH, projectTrack } from './MonacoLayout';
import { tunnelShade } from './MonacoCamera';
import { MonacoLightField, SKY_YAW, SUN, tunnelLighting } from './MonacoLightField';

const right = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), SUN).normalize();
const up = new T.Vector3().crossVectors(SUN, right);
const coated = new Set([
  'paint',
  'nose',
  'podl',
  'podr',
  'enginel',
  'enginer',
  'brand',
  'front',
  'endl',
  'endr',
  'wing',
  'trailing',
  'rearl',
  'rearr',
  'halo2',
  'mirror',
  'brow',
]);

// Track in the two axes of the light's orthographic image. Whole shadow texels
// stay aligned to the city even when the car rotates or climbs the hill.
export function snapShadowFocus(point: T.Vector3, step: number) {
  const x = point.dot(right),
    y = point.dot(up);
  return point
    .addScaledVector(right, Math.round(x / step) * step - x)
    .addScaledVector(up, Math.round(y / step) * step - y);
}

// Environment response for the lacquer. Use world directions for the buildings
// and actual road coordinates for reflections of the two banks of tube lights.
const paintResponse = /*glsl*/ `
  vec3 mcViewDir = normalize(vViewPosition);
  vec3 mcRay = transformDirectionByInverseViewMatrix(reflect(-mcViewDir,normal),viewMatrix);
  vec2 mcDelta = mcPaintPos.xz-mcRoad.xy;
  vec2 mcSide = vec2(-mcRoad.w,mcRoad.z);
  float mcS = mcMetres+dot(mcDelta,mcRoad.zw);
  vec2 mcLookup = vec2(atan(mcRay.z,mcRay.x)*.15915494,mcS/${LAP_LENGTH}.0);
  vec4 mcBlock = texture2D(mcHorizon,mcLookup);
  float mcSpec = .045+.48*pow(1.-clamp(dot(normal,mcViewDir),0.,1.),5.);
  float mcBuilding = smoothstep(-.04,.07,mcRay.y)*(1.-smoothstep(mcBlock.r-.08,mcBlock.r+.08,mcRay.y));
  // Project broad bands of balcony shade at the estimated façade depth.
  float mcDepth = exp2(mcBlock.g*8.);
  float mcLevel = mcPaintPos.y+mcDepth*mcRay.y/max(.15,length(mcRay.xz));
  float mcFacade = (.5+.5*cos(mcLevel*1.93))*(1.-smoothstep(20.,88.,mcDepth));
  vec3 mcLocal = mix(vec3(.135,.174,.21),vec3(.69,.593,.465),mcFacade);
  float mcInterior=mcRoof(mcS);
  reflectedLight.indirectDiffuse *= (.69+.31*mcBlock.b)*(1.-.49*mcInterior);
  reflectedLight.indirectSpecular *= 1.-max(.79*mcBuilding,.91*mcInterior);
  reflectedLight.indirectSpecular += mcSpec*mcLocal*mcBuilding*(1.-mcInterior);
  if(mcInterior>.0){
    // Position of the specular ray on the ceiling, in longitudinal metres.
    vec2 intercept=mcDelta+mcRay.xz*((6.1-mcPaintPos.y)/max(mcRay.y,.11));
    float across=abs(dot(intercept,mcSide));
    float bay=mcBays(mcMetres+dot(intercept,mcRoad.zw));
    float tube=1.-smoothstep(.10,.74,abs(across-3.13));
    tube*=smoothstep(.0,.13,min(fract(bay),1.-fract(bay)))*smoothstep(.13,.5,mcRay.y);
    float window=mcWindows(mcBays(mcS))*smoothstep(.18,.8,-dot(mcRay.xz,mcSide));
    reflectedLight.indirectSpecular+=mcInterior*mcSpec*(vec3(3.2,2.52,1.46)*tube+vec3(.56,.73,.89)*window);
    reflectedLight.indirectDiffuse+=mcInterior*diffuseColor.rgb*vec3(.077,.059,.038);
  }
`;

export class MonacoLighting {
  private readonly road = { value: new T.Vector4() };
  private readonly distance = { value: 0 };
  private readonly undo: Array<() => void> = [];
  private readonly forward = new T.Vector3();
  private exposure = 1;
  private ready = false;
  private lastLightStep = 0;
  private readonly fog = new T.Fog(0xc3d9e3, 94, 1530);

  constructor(
    private readonly field: MonacoLightField,
    private readonly scene: T.Scene,
    private readonly renderer: T.WebGLRenderer,
    private readonly sun: T.DirectionalLight,
    hemi: T.HemisphereLight,
    bounce: T.DirectionalLight,
    car: T.Group
  ) {
    const shadow = sun.shadow;
    const previous = {
      fog: scene.fog,
      exposure: renderer.toneMappingExposure,
      radius: shadow.radius,
      normal: shadow.normalBias,
      bias: shadow.bias,
      color: sun.color.clone(),
      sun: sun.intensity,
      sky: hemi.color.clone(),
      ground: hemi.groundColor.clone(),
      hemi: hemi.intensity,
      env: scene.environmentIntensity,
      bg: scene.backgroundIntensity,
      bounce: bounce.intensity,
      skyRot: scene.backgroundRotation.clone(),
      envRot: scene.environmentRotation.clone(),
      shadowCamera: shadow.camera.clone(),
    };
    this.undo.push(() => {
      shadow.camera.copy(previous.shadowCamera);
      shadow.radius = previous.radius;
      shadow.normalBias = previous.normal;
      shadow.bias = previous.bias;
      scene.fog = previous.fog;
      renderer.toneMappingExposure = previous.exposure;
      scene.backgroundRotation.copy(previous.skyRot);
      scene.environmentRotation.copy(previous.envRot);
      scene.environmentIntensity = previous.env;
      scene.backgroundIntensity = previous.bg;
      sun.color.copy(previous.color);
      sun.intensity = previous.sun;
      hemi.color.copy(previous.sky);
      hemi.groundColor.copy(previous.ground);
      hemi.intensity = previous.hemi;
      bounce.intensity = previous.bounce;
    });
    scene.fog = this.fog;
    sun.color.setHex(0xfff0d7);
    sun.intensity = 3.0;
    hemi.color.setHex(0xc4e2ff);
    hemi.groundColor.setHex(0xb68f72);
    hemi.intensity = 0.42;
    bounce.intensity = 0.17;
    scene.backgroundRotation.set(0, SKY_YAW, 0);
    scene.environmentRotation.copy(scene.backgroundRotation);
    scene.environmentIntensity = 0.62;
    this.applyPaint(car);
  }

  private applyPaint(group: T.Group) {
    const visited = new Set<T.Material>();
    group.traverse((mesh) => {
      if (!(mesh instanceof T.Mesh) || !(mesh.material instanceof T.MeshStandardMaterial)) return;
      const mat = mesh.material;
      if (visited.has(mat) || !coated.has(paintKey(mat) ?? '')) return;
      visited.add(mat);
      const original = mat.onBeforeCompile,
        key = mat.customProgramCacheKey,
        cache = mat.customProgramCacheKey();
      mat.customProgramCacheKey = () => cache + '-monaco-lacquer-1';
      mat.onBeforeCompile = (shader, renderer) => {
        original.call(mat, shader, renderer);
        shader.uniforms.mcMetres = this.distance;
        shader.uniforms.mcRoad = this.road;
        shader.uniforms.mcHorizon = { value: this.field.map };
        const vary = 'varying vec3 mcPaintPos;\n';
        shader.vertexShader =
          vary +
          shader.vertexShader.replace(
            '#include <project_vertex>',
            '#include <project_vertex>\nmcPaintPos=(modelMatrix*vec4(transformed,1.)).xyz;'
          );
        shader.fragmentShader =
          vary +
          'uniform float mcMetres; uniform vec4 mcRoad; uniform sampler2D mcHorizon;\n' +
          tunnelLighting +
          shader.fragmentShader
            .replace(
              '#include <roughnessmap_fragment>',
              '#include <roughnessmap_fragment>\n roughnessFactor=max(.18,roughnessFactor*.74);'
            )
            .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + paintResponse);
      };
      mat.needsUpdate = true;
      this.undo.push(() => {
        mat.onBeforeCompile = original;
        mat.customProgramCacheKey = key;
        mat.needsUpdate = true;
      });
    });
  }

  update(camera: T.Camera, car: T.Vector3Like, dt: number, free = false) {
    const p = projectTrack(car.x, car.z);
    this.road.value.set(p.x, p.z, p.dx, p.dz);
    this.distance.value = p.s;
    const eye = camera.position,
      q = projectTrack(eye.x, eye.z);
    const portal =
      tunnelShade(q.s) *
      (1 - T.MathUtils.smoothstep(eye.y - q.y, 5.75, 7.2)) *
      (1 - T.MathUtils.smoothstep(q.distance, 6.6, 8.5));
    const sky = this.field.read(q.s, 2),
      direct = this.field.read(q.s, 3);
    // Adaptation is slower entering shade than coming back into daylight.
    const target = 0.925 + (1 - sky) * 0.1 + (1 - direct) * 0.055 + portal * 0.28;
    const adapt = 1 - Math.exp(-dt * (target > this.exposure ? 3.9 : 8.4));
    this.exposure = this.ready ? T.MathUtils.lerp(this.exposure, target, adapt) : target;
    this.ready = true;
    this.renderer.toneMappingExposure = this.exposure;
    this.scene.backgroundIntensity = 1.02 + 0.32 * portal;
    this.scene.environmentIntensity = 0.62;
    const shadow = this.sun.shadow,
      pixels = shadow.mapSize.x;
    const half = free ? 92 : pixels >= 2048 ? 54 : pixels >= 768 ? 39 : 32;
    const step = (2 * half) / pixels;
    if (step !== this.lastLightStep) {
      this.lastLightStep = step;
      const c = shadow.camera;
      c.left = c.bottom = -half;
      c.right = c.top = half;
      c.near = 2;
      c.far = 290;
      c.updateProjectionMatrix();
      shadow.radius = Math.min(1.95, 0.095 / step);
      shadow.bias = -0.000095;
      shadow.normalBias = Math.min(0.042, step * 0.29);
    }
    camera.getWorldDirection(this.forward);
    const center = this.sun.target.position;
    center.copy(free ? eye : car);
    if (free) center.addScaledVector(this.forward, Math.min(180, Math.max(4, eye.y - q.y)));
    else center.addScaledVector(this.forward, half * 0.29);
    snapShadowFocus(center, step);
    this.sun.position.copy(center).addScaledVector(SUN, 172);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
    return (1 - portal) * direct;
  }
  dispose() {
    for (const restore of this.undo) restore();
    this.undo.length = 0;
  }
}
