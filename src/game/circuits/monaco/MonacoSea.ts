import * as T from 'three';
import { seeded } from '../barcelona/BarcelonaMaterials';
import type { Berth } from './MonacoYachts';

// Static, tiled wave slopes in RG, signed distance to the moorings and
// reflection colour ID in BA. There is no per-frame texture upload.
function seaAtlas(boats: Berth[], paths: number[][][]) {
  const size = 512;
  const pixels = new Uint8Array(size * size * 4),
    rand = seeded(62317);
  const h = new Float32Array(size * size);
  // Wrapped derivative of a height field. Adjacent texels form continuous crests.
  for (let i = 0; i < h.length; i++) h[i] = rand() - 0.5;
  for (let z = 0; z < size; z++)
    for (let x = 0; x < size; x++) {
      const i = z * size + x;
      const w = h[z * size + ((x + 511) % 512)],
        e = h[z * size + ((x + 1) % 512)];
      const a = h[(i - 512) & 262143],
        b = h[(i + 512) & 262143];
      pixels[4 * i] = Math.round(127 + 108 * (e - w));
      pixels[4 * i + 1] = Math.round(127 + 108 * (b - a));
    }
  // Atlas origin (-256,-64). Small offscreen parts of the outer harbour
  // don't need to be represented at metre resolution.
  function stamp(
    x: number,
    z: number,
    r: number,
    distance: (dx: number, dz: number) => number,
    paint: number
  ) {
    const x0 = x + 256,
      z0 = z + 64;
    for (let j = Math.max(0, Math.floor(z0 - r)); j <= Math.min(size - 1, z0 + r); j++) {
      for (let i = Math.max(0, Math.floor(x0 - r)); i <= Math.min(size - 1, x0 + r); i++) {
        const d = distance(i + 0.5 - x0, j + 0.5 - z0),
          k = (j * size + i) * 4;
        const height = Math.min(255, Math.round(190 - d * 20));
        if (height > pixels[k + 2]) {
          pixels[k + 2] = height;
          pixels[k + 3] = paint;
        }
      }
    }
  }
  for (const path of paths)
    for (let i = 1; i < path.length; i++) {
      const [x, z] = path[i - 1],
        [u, v] = path[i],
        l = Math.hypot(u - x, v - z);
      if (l === 0) continue;
      const c = (u - x) / l,
        s = (v - z) / l;
      stamp(
        (x + u) * 0.5,
        (z + v) * 0.5,
        l * 0.5 + 10,
        (dx, dz) => Math.max(Math.abs(dx * c + dz * s) - l * 0.5, Math.abs(dz * c - dx * s) - 0.5),
        46
      );
    }
  for (const { x, z, scale, angle, paint } of boats) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    stamp(
      x,
      z,
      scale * 22 + 10,
      (dx, dz) => {
        const a = dx * c + dz * s,
          b = dz * c - dx * s;
        return Math.max(
          Math.abs(a) - 18.5 * scale,
          Math.abs(b) - 4 * scale + Math.max(a - 11 * scale, 0) * 0.35
        );
      },
      paint === 1 ? 138 : paint === 2 ? 187 : 255
    );
  }
  const tex = new T.DataTexture(pixels, size, size);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// Quads are denser inside Hercule, then widen towards the horizon.
function grid() {
  const count = 96,
    g = new T.PlaneGeometry(2, 2, count, count);
  const p = g.attributes.position;
  function spacing(u: number) {
    const t = Math.abs(u),
      extra = Math.max(t - 0.8, 0) * 5;
    return u * 405 + Math.sign(u) * 2395 * extra * extra;
  }
  for (let i = 0; i < p.count; i++) p.setXYZ(i, spacing(p.getX(i)), 0, 190 - spacing(p.getY(i)));
  p.needsUpdate = true;
  return g;
}

export type SeaMotion = { time: { value: number }; tender: { value: T.Vector4 } };

export function buildSea(
  group: T.Group,
  boats: Berth[],
  paths: number[][][],
  motion: SeaMotion,
  level: number
) {
  const mat = new T.MeshBasicMaterial({ map: seaAtlas(boats, paths) });
  mat.customProgramCacheKey = () => 'hercule-mediterranean-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.seaTime = motion.time;
    shader.uniforms.launchPose = motion.tender;
    const shared = 'varying vec3 seaWorld; varying vec2 swell; uniform float seaTime;\n';
    shader.vertexShader =
      shared +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      vec2 p=position.xz;
      float breeze=smoothstep(340.,890.,p.y);
      vec2 w=vec2(dot(p,vec2(.144,.087))-seaTime*1.27,dot(p,vec2(-.076,.204))-seaTime*1.47);
      vec2 amplitude=vec2(.066,.043)*(1.+2.*breeze);
      transformed.y+=dot(amplitude,sin(w));
      vec2 slope=amplitude*cos(w);
      swell=slope.x*vec2(.144,.087)+slope.y*vec2(-.076,.204);
      seaWorld=(modelMatrix*vec4(transformed,1.)).xyz;
      `
      );
    shader.fragmentShader =
      shared +
      'uniform vec4 launchPose;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        vec2 p=seaWorld.xz;
        vec3 eye=normalize(cameraPosition-seaWorld);
        float time=seaTime;
        // Separate capillary waves, cross swell and longer wind streaks.
        vec2 wind=mat2(.8,-.6,.6,.8)*p;
        vec2 a=texture2D(map,wind*vec2(.004,.013)+time*vec2(-.0031,.0023)).rg-.5;
        vec2 b=texture2D(map,p.yx*vec2(.0018,.0012)+time*vec2(-.0007,.00046)).rg-.5;
        vec2 c=texture2D(map,p*vec2(.029,.011)+time*vec2(-.0061,-.002)).rg-.5;
        float offshore=smoothstep(320.,820.,p.y);
        vec2 slopes=swell+(.195*a+.11*b+.125*c)*(1.+.67*offshore);
        // Stern wake in the launch's local frame. Calm stern wash blends
        // out before the V arms, which widen and break into foam astern.
        vec2 local=p-launchPose.xy;
        float aft=-dot(local,launchPose.zw);
        float transverse=abs(dot(local,vec2(launchPose.w,-launchPose.z)));
        float foam=0.;
        if(aft>-4. && aft<36. && transverse<14.){
          float arc=transverse-.32*(aft+3.)+b.x*.42+a.y*.27;
          float life=smoothstep(-3.,.4,aft)*(1.-smoothstep(8.,36.,aft));
          float crest=sin(arc*6.+a.x);
          float wake=(1.-smoothstep(.05,1.3,abs(arc)))*life;
          foam=(.43+.4*crest)*wake;
          foam+=smoothstep(2.4,4.,aft)*(1.-smoothstep(5.,18.,aft))*(1.-smoothstep(.25,1.25+.04*aft,transverse))*(.65+b.x);
          slopes+=wake*crest*.11*launchPose.wz;
        }
        vec3 n=normalize(vec3(-slopes.x,1.,-slopes.y));
        vec3 reflectRay=reflect(-eye,n);
        float cosine=clamp(dot(n,eye),0.,1.);
        float fresnel=.0204+.9796*pow(1.-cosine,5.);
        float skyHeight=smoothstep(0.,.6,reflectRay.y);
        vec3 sky=mix(vec3(.74,.87,1.),vec3(.17,.43,.78),skyHeight);
        vec3 deep=mix(vec3(.005,.133,.161),vec3(.004,.057,.127),offshore);
        float shadow=0.;
        vec2 uv=(p+vec2(256.,64.))/512.;
        if(min(uv.x,uv.y)>.0 && max(uv.x,uv.y)<1.){
          vec2 shore=texture2D(map,uv).ba;
          float distanceToHull=(190.-shore.x*255.)*.05;
          shadow=1.-smoothstep(-.4,6.,distanceToHull);
          float margin=1.-smoothstep(.08,1.45,abs(distanceToHull-.2+b.x*.58));
          foam+=margin*(.2+.22*sin(distanceToHull*8.+time*2.7+a.x*5.))*(.82+c.y);
          // Project the specular ray to the hull, glazing and upper deck
          // elevations. Footprint tint and wave gradients break up the bands.
          vec2 ray=reflectRay.xz/(512.*max(.19,reflectRay.y));
          vec2 hull=texture2D(map,clamp(uv+ray*1.7,.002,.998)).ba;
          vec2 cabin=texture2D(map,clamp(uv+ray*4.8,.002,.998)).ba;
          vec2 deck=texture2D(map,clamp(uv+ray*7.7,.002,.998)).ba;
          float broad=smoothstep(.70,.89,deck.x)*smoothstep(.27,.65,deck.y);
          float dark=smoothstep(.71,.86,cabin.x)*smoothstep(.27,.65,cabin.y);
          float face=smoothstep(.64,.81,hull.x);
          vec3 enamel=mix(vec3(.047,.094,.116),vec3(.92,.93,.91),smoothstep(.57,.98,hull.y));
          vec3 reflection=mix(sky,vec3(.91,.93,.88),broad);
          reflection=mix(reflection,vec3(.036,.104,.152),dark);
          reflection=mix(reflection,enamel,face);
          float mask=smoothstep(.0,.049,min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y)));
          sky=mix(sky,reflection,.85*mask);shadow*=mask;
          fresnel+=.22*(1.-fresnel)*max(max(broad,dark),face)*mask;
        }
        vec3 sea=mix(deep*(1.+.26*b.y),sky,fresnel*.87+.04);
        sea*=1.-.56*shadow;
        // Direct sunlight follows the track's directional light.
        vec3 sun=normalize(vec3(-68.,104.,-64.));
        float NdotH=max(0.,dot(n,normalize(eye+sun)));
        float alpha2=.006+.015*offshore+.065*fwidth(NdotH);
        float divisor=NdotH*NdotH*(alpha2-1.)+1.;
        float glint=.036*alpha2/(divisor*divisor);
        sea+=vec3(1.,.912,.74)*glint*(1.-shadow);
        sea=mix(sea,vec3(.69,.85,.82),clamp(foam,0.,.85));
        diffuseColor=vec4(sea,1.);
      `
      );
  };
  const sea = new T.Mesh(grid(), mat);
  sea.name = 'Méditerranée · port Hercule';
  sea.position.y = level;
  group.add(sea);
}
