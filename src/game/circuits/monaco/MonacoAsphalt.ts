import { asphalt } from '../barcelona/BarcelonaMaterials';
import { TUNNEL_START, TUNNEL_END, TUNNEL_BAYS } from './MonacoLayout';

// Keep the surveyed road UVs, tyre deposits and normal maps. The light pools
// follow the actual service bays, even when seen from outside the portal.
export function streetAsphalt() {
  const mat = asphalt();
  const base = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    base.call(mat, shader, renderer);
    shader.vertexShader =
      'varying float mcWidth;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nmcWidth=abs(uv.y*7.0);'
      );
    shader.fragmentShader =
      'varying float mcWidth;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
     #include <color_fragment>
     vec2 street=vMapUv*7.;
     float shoulder=mcWidth-abs(street.y);
     float occlusion=.55+.45*smoothstep(-.05,1.08,shoulder);
     diffuseColor.rgb*=occlusion;
     // Utility covers in the gutter, with a cast iron rim and slotted lid.
     vec2 drain=vec2(mod(street.x+sign(street.y)*9.,31.)-15.5,shoulder-.82);
     float lid=length(drain);
     float aa=max(.002,fwidth(lid));
     float visible=(1.-smoothstep(.31-aa,.31+aa,lid))*(1.-smoothstep(.03,.25,aa));
     float grooves=step(.51,fract((drain.x+drain.y)*16.));
     vec3 metal=vec3(.039,.042,.044)*(.8+.24*grooves+.52*smoothstep(.24,.26,lid));
     diffuseColor.rgb=mix(diffuseColor.rgb,metal,visible);
     float cover=smoothstep(${TUNNEL_START - 3}.0,${TUNNEL_START + 7}.0,street.x)
       *(1.-smoothstep(${TUNNEL_END - 8}.0,${TUNNEL_END + 3}.0,street.x));
     if(cover>0.){
       float bay=(street.x-${TUNNEL_START}.0)*${TUNNEL_BAYS}.0/${TUNNEL_END - TUNNEL_START}.0;
       float batten=1.-smoothstep(.15,.55,abs(fract(bay)-.5));
       float wash=1.-smoothstep(.0,3.8,abs(abs(street.y)-3.13));
       float openings=max(max(step(5.,bay)-step(15.,bay),step(24.,bay)-step(57.,bay)),
                          step(66.,bay)-step(74.,bay));
       float sun=openings*smoothstep(.0,.12,abs(fract(bay+.04*street.y)-.5))
                  *(1.-smoothstep(-5.4,1.7,street.y));
       // Warm fluorescent bounce and cool spill from the sea-facing openings.
       vec3 light=vec3(.42,.31,.19)*(.42+wash*(.5+.2*batten))+sun*vec3(.4,.56,.67);
       totalEmissiveRadiance+=diffuseColor.rgb*cover*light;
       diffuseColor.rgb*=1.-.33*cover;
     }
     `
      );
  };
  mat.customProgramCacheKey = () => 'monaco-street-asphalt-v1';
  return mat;
}
