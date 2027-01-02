import { asphalt } from '../barcelona/BarcelonaMaterials';
import { LAP_LENGTH } from './MonacoLayout';
import { type MonacoLightField, tunnelLighting } from './MonacoLightField';

// Work in road metres so that repairs, braking deposits and drain covers
// stay aligned to the kerbs regardless of the curvature of the street.
export function streetAsphalt(field: MonacoLightField) {
  const mat = asphalt();
  mat.normalScale.set(0.38, 0.38);
  const base = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    base.call(mat, shader, renderer);
    shader.uniforms.mcHorizon = { value: field.map };
    shader.vertexShader =
      'varying float mcWidth;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nmcWidth=abs(uv.y*7.0);'
      );
    shader.fragmentShader =
      'varying float mcWidth; uniform sampler2D mcHorizon;\n' +
      tunnelLighting +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          /*glsl*/ `
    #include <color_fragment>
    vec2 street=vMapUv*7.;
    float shoulder=mcWidth-abs(street.y);
    vec4 district=texture2D(mcHorizon,vec2(.5,street.x/${LAP_LENGTH}.0));
    float shelter=mcRoof(street.x);
    float occlusion=.51+.49*smoothstep(-.05,1.08,shoulder);
    float depthFade=1.-smoothstep(32.,115.,vViewPosition.z);

    // Utility covers in the gutter, with a cast iron rim and slotted lid.
    vec2 drain=vec2(mod(street.x+sign(street.y)*9.,31.)-15.5,shoulder-.82);
    float lid=length(drain);
    float aa=max(.002,fwidth(lid));
    float hasLid=(1.-smoothstep(.31-aa,.31+aa,lid))*(1.-smoothstep(.03,.25,aa));
    float grooves=step(.51,fract((drain.x+drain.y)*16.));
    vec3 iron=vec3(.039,.042,.044)*(.8+.24*grooves+.52*smoothstep(.24,.26,lid));
    // Repaired cuts across the previous surface and expansion lines between
    // individual tarmac pours. Break the outlines up at aggregate scale.
    float slab=floor((street.x+8.)/19.);
    float seed=bcnHash(vec2(slab,1.7));
    vec2 joint=abs(vec2(mod(street.x+8.,19.)-9.5,street.y+seed*6.-3.));
    vec2 cut=joint-vec2(1.7+seed*3.1,.45+1.6*seed);
    float boundary=max(cut.x,cut.y)+.11*(speckle-.5);
    float blend=max(.015,fwidth(boundary));
    float mcPatch=step(.67,seed)*(1.-shelter)*(1.-smoothstep(-blend,blend,boundary));
    float tar=step(.67,seed)*(1.-shelter)*(1.-smoothstep(.0,.04+blend,abs(boundary)))*depthFade;
    float polish=clamp(rubberBand*1.65+tyre*2.7+.10*streak,0.,1.);
    float scuff=smoothstep(.87,.99,speckle)*smoothstep(2.3,4.7,abs(street.y))*depthFade;
    diffuseColor.rgb *= occlusion*(1.-.19*mcPatch-.34*tar-.39*scuff);
    diffuseColor.rgb = mix(diffuseColor.rgb,iron,hasLid);
    float bay=mcBays(street.x);
    float bayLight=1.-smoothstep(.18,.56,abs(fract(bay)-.5));
    float tubes=1.-smoothstep(.0,3.8,abs(abs(street.y)-3.13));
    float opening=mcWindows(bay)*smoothstep(.0,.16,abs(fract(bay+.047*street.y)-.5))*
                   (1.-smoothstep(-5.4,1.7,street.y));
    // Artificial lighting stays local to the tunnel. Daylight remains visible
    // at the exit and through the windows on the water side.
    vec3 pool=vec3(.37,.28,.16)*(.31+tubes*(.46+.28*bayLight))+opening*vec3(.38,.55,.69);
    totalEmissiveRadiance+=diffuseColor.rgb*shelter*pool;
   `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /*glsl*/ `
    #include <roughnessmap_fragment>
    roughnessFactor=clamp(roughnessFactor-.16*polish-.065*mcPatch-.11*tar+.1*scuff,.49,.98);
    roughnessFactor=mix(roughnessFactor,.41,hasLid);
   `
        )
        .replace(
          '#include <metalnessmap_fragment>',
          /*glsl*/ `
    #include <metalnessmap_fragment>
    metalnessFactor=.69*hasLid;
   `
        )
        .replace(
          '#include <lights_fragment_end>',
          /*glsl*/ `
    #include <lights_fragment_end>
    // The dynamic shadow frustum only covers nearby streets. Extend urban
    // shade towards the vanishing point using the mapped city skyline.
    float distant=smoothstep(26.,69.,vViewPosition.z);
    float beam=(1.-.68*distant*(1.-district.a))*(1.-.87*shelter);
    reflectedLight.directDiffuse*=beam;
    reflectedLight.directSpecular*=beam;
    reflectedLight.indirectDiffuse*=(.55+.45*district.b)*(1.-.53*shelter);
    reflectedLight.indirectSpecular*=occlusion*(.46+.54*district.b)*(1.-.87*shelter);
   `
        );
  };
  mat.customProgramCacheKey = () => 'monaco-street-asphalt-v2';
  return mat;
}
