import * as T from 'three';
import { canvasMap, seeded } from '../barcelona/BarcelonaMaterials';

export type RaceClock = { value: number };

// Displacements are expressed in world metres. The hoist is anchored to the
// mast and the amplitude and phase lag increase towards the free seam.
export function fabric(clock: RaceClock) {
  const mat = new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.89 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.mcTime = clock;
    shader.vertexShader =
      'uniform float mcTime;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
   #include <begin_vertex>
   float gust = sin(mcTime*3.1 - uv.x*7.2 + position.x*.04 + position.z*.07);
   float flutter = sin(mcTime*6.9 - uv.x*10.4 + position.y*.6 + position.x*.16);
   float ripple = gust*.17 + flutter*.056;
   transformed += normal * ripple * uv.x;
   transformed.y += uv.x*(.085*gust+.034*flutter);
  `
      );
  };
  mat.customProgramCacheKey = () => 'monaco-waving-pavilions';
  return mat;
}

// Two rows of 32 portraits, each painted with depth gradients and shirt
// shadows. Individual seats share one cutout atlas and one wind clock.
function crowdMap() {
  const rand = seeded(1966);
  const pick = (list: string[]) => list[Math.floor(rand() * list.length)];
  return canvasMap(2048, 320, (c) => {
    function dot(x: number, y: number, w: number, h: number, color: string) {
      c.fillStyle = color;
      c.beginPath();
      c.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
      c.fill();
    }
    function arm(x: number, y: number, u: number, v: number, t: number, color: string) {
      c.strokeStyle = color;
      c.lineCap = 'round';
      c.lineWidth = t;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(u, v);
      c.stroke();
    }
    for (let i = 0; i < 64; i++) {
      if (rand() < 0.067) continue;
      c.save();
      c.translate((i % 32) * 64 + 32, Math.floor(i / 32) * 160);
      c.beginPath();
      c.rect(-32, 0, 64, 160);
      c.clip();
      c.translate(0, 53 + rand() * 19);
      c.scale(rand() > 0.5 ? 1 : -1, 1);
      const skin = pick(['#c48765', '#e6ac8a', '#874f34', '#da9a79', '#f7ccb0']);
      const shirt = pick([
        '#f5c753',
        '#c61522',
        '#12233b',
        '#eee7df',
        '#ff871a',
        '#20769c',
        '#21202b',
        '#fffaf0',
        '#cb2537',
        '#024345',
        '#b6bac1',
      ]);
      const hair = pick(['#753b25', '#211d1e', '#422b24', '#ddbb7a']);
      const neck = '#48202670';
      const cap = rand() < 0.5;
      // Shoulders and folds with a subtle light along the camera-left edge.
      dot(-2, 56, 22, 25, shirt);
      c.fillStyle = shirt;
      c.fillRect(-21, 51, 42, 58);
      for (let j = 0; j < 4; j++) arm(-13 + 7 * j, 52 + j * 8, -10 + 7 * j, 65 + j * 8, 2 + j, '#0c0c201f');
      arm(-16, 49, -18, 84, 5, '#fff2');
      arm(13, 44, 16, 85, 11, '#111a2633');
      const cheer = rand() < 0.26,
        photo = !cheer && rand() < 0.19;
      for (const side of [-1, 1]) {
        const up = cheer && (side === -1 || rand() < 0.5);
        const ex = side * (up ? 27 : 26),
          ey = up ? 13 : photo ? 47 : 69;
        const hx = side * (up ? 25 : photo ? 10 : 12),
          hy = up ? -20 : photo ? 18 : 65;
        arm(side * 17, 41, ex, ey, 9, skin);
        arm(ex, ey, hx, hy, 8, skin);
        arm(ex + 2, ey, hx + 2, hy, 3, neck);
        arm(side * 16, 40, side * 23, up ? 29 : photo ? 43 : 53, 14, shirt);
        dot(hx, hy, 5, 6, skin);
        if (up) arm(hx - 2, hy - 2, hx - 2, hy - 10, 2.4, skin);
      }
      dot(0, 29, 8.5, 11, skin);
      dot(0, 27, 9, 9, neck);
      dot(0, 14, 12, 15, hair);
      dot(-1, 15, 10.6, 14, skin);
      dot(0, 3, 12.4, 6, hair);
      dot(8.5, 16, 2.4, 4.1, skin);
      arm(6, 10, 7, 23, 5, '#58281c54');
      arm(-5, 21, -1, 22, 1.3, '#702f29');
      if (cap) {
        dot(0, 1, 13, 8, shirt);
        dot(-4, 6, 16, 3, shirt);
        dot(-2, 10, 10, 3, '#19181955');
        dot(-2, 1, 3, 2, '#f3eee6');
      }
      if (rand() < 0.64) {
        arm(-10, 12, 9, 12, 2.4, '#352f36');
        for (const x of [-6, 3]) {
          dot(x, 13, 4.5, 3.8, '#202533');
          dot(x - 1, 12, 1.7, 1, '#879aab');
        }
      } else for (const x of [-6, 3]) arm(x - 1, 13, x + 1, 13, 1.7, '#3b2521');
      arm(-12, 46, -7, 46, 2, '#ede7d6');
      dot(9, 45, 2, 2, '#fff8cd');
      if (photo) {
        c.fillStyle = '#192129';
        c.fillRect(-10, 10, 20, 10);
        dot(1, 15, 4, 4, '#34485d');
      }
      const lighting = c.createLinearGradient(-24, 17, 18, 98);
      lighting.addColorStop(0, '#fff4d31c');
      lighting.addColorStop(0.4, '#301d1700');
      lighting.addColorStop(1, '#050a1cc4');
      c.globalCompositeOperation = 'source-atop';
      c.fillStyle = lighting;
      c.fillRect(-32, -45, 64, 160);
      c.restore();
    }
  });
}
export function spectatorsMaterial(clock: RaceClock) {
  const mat = new T.MeshLambertMaterial({
    map: crowdMap(),
    side: T.DoubleSide,
    alphaTest: 0.42,
    vertexColors: true,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.mcTime = clock;
    shader.vertexShader =
      'uniform float mcTime;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
    #include <begin_vertex>
    float phase=dot(position,vec3(3.21,4.57,1.9));
    float lift=sin(phase+mcTime*2.35);
    transformed.y+=color.r*.044*lift;
    transformed.x+=.018*sin(phase*.4+mcTime*1.7);
   `
      );
  };
  mat.customProgramCacheKey = () => 'monaco-grandstand-crowd';
  return mat;
}

export function poolWater(clock: RaceClock) {
  const map = canvasMap(1024, 512, (c) => {
    c.fillStyle = '#329fae';
    c.fillRect(0, 0, 1024, 512);
    const rand = seeded(1972);
    for (let i = 0; i < 1024; i += 7)
      for (let j = 0; j < 512; j += 7) {
        c.fillStyle = 'rgba(137,243,235,' + (0.1 + 0.19 * rand()) + ')';
        c.fillRect(i, j, 6.6, 6.7);
      }
    c.fillStyle = '#0c5876';
    for (let i = 0; i < 8; i++) {
      c.fillRect(24, 30 + 64 * i, 976, 4);
      for (const x of [24, 996]) c.fillRect(x, 20 + 64 * i, 4, 24);
    }
  });
  const mat = new T.MeshStandardMaterial({ map, roughness: 0.16, metalness: 0.08, envMapIntensity: 1.55 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.mcTime = clock;
    shader.fragmentShader =
      'uniform float mcTime;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
    vec2 p = vMapUv*vec2(50.,21.);
    vec2 wave = vec2(sin(p.x*3.7+p.y*2.+mcTime),cos(p.y*6.-p.x*2.-mcTime*.65));
    wave += vec2(sin(dot(p,vec2(9.4,5.))+mcTime*1.7),cos(p.x*7.3+p.y*5.8+mcTime*.8))*.4;
    vec2 dist = min(vMapUv,1.-vMapUv)*vec2(50.,21.);
    float edgeLight = .62+.38*smoothstep(.0,1.6,min(dist.x,dist.y));
    vec3 tiles=texture2D(map,vMapUv+wave*vec2(.0016,.003)).rgb;
    float caustic = 1.-smoothstep(.0,.28,abs(wave.x+wave.y));
    diffuseColor.rgb*=tiles*edgeLight*(1.+.38*caustic);
   `
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
    #include <normal_fragment_maps>
    normal=normalize(normal+mat3(viewMatrix)*vec3(wave.x,0.,wave.y)*.045);
   `
        );
  };
  mat.customProgramCacheKey = () => 'monaco-swimming-pool';
  return mat;
}
