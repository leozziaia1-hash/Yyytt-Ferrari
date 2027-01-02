import * as T from 'three';
import { canvasMap, seeded } from '../barcelona/BarcelonaMaterials';

export const lettering = [
  'CASINO DE MONTE-CARLO',
  'HÔTEL DE PARIS',
  'Fairmont  MONTE CARLO',
  'CAFÉ DE PARIS',
  'YACHT CLUB DE MONACO',
  'AUTOMOBILE CLUB DE MONACO',
];

// Four bays by four storeys in each tile. Shadows under the balcony slabs,
// roller blinds and central mullions stay readable even without dynamic shadows.
function atlas() {
  const rand = seeded(457492);
  return canvasMap(2048, 1024, (c) => {
    const rect = (color: string, x: number, y: number, w: number, h: number) => {
      c.fillStyle = color;
      c.fillRect(x, y, w, h);
    };
    for (let style = 0; style < 8; style++) {
      c.save();
      c.translate((style % 4) * 512, Math.floor(style / 4) * 512);
      c.beginPath();
      c.rect(0, 0, 512, 512);
      c.clip();
      rect('#f8f6f1', 0, 0, 512, 512);
      if (style === 7) {
        lettering.forEach((s, i) => {
          const y = i * 80;
          rect(['#e4d7c3', '#2c4446', '#342e27', '#713235', '#0f334a', '#962831'][i], 0, y, 512, 80);
          rect('#dcb880', 0, y + 3, 512, 2);
          rect('#dcb880', 0, y + 75, 512, 2);
          c.fillStyle = i === 0 ? '#302627' : '#fff0c4';
          c.font = 'bold 34px serif';
          c.textAlign = 'center';
          c.fillText(s, 256, y + 52, 484);
        });
      } else if (style === 5) {
        // Retaining masonry
        for (let i = 0; i < 18; i++)
          for (let j = -1; j < 10; j++) {
            const x = j * 64 + (i % 2) * 32,
              y = i * 29;
            rect('hsl(32 11% ' + (68 + rand() * 22) + '%)', x, y, 64, 29);
            rect('#fff5', x, y, 64, 2);
            rect('#3634316f', x, y + 27, 64, 2);
            rect('#3129134b', x, y, 2, 28);
          }
      } else {
        for (let floor = 0; floor < 4; floor++)
          for (let bay = 0; bay < 4; bay++) {
            c.save();
            c.translate(bay * 128, floor * 128);
            const classical = style === 1 || style === 3,
              arch = style === 3,
              glass = style === 4,
              shop = style === 6;
            const w = glass ? 128 : classical ? 59 : style === 2 || shop ? 108 : 88;
            const x = (128 - w) / 2,
              y = glass ? 4 : arch ? 39 : shop ? 32 : 17;
            if (classical) {
              for (let i = 0; i < 8; i++) rect('#725f4c38', 0, 16 * i, 128, 1);
              rect('#b4a693', x - 8, 20, w + 16, 94);
              rect('#f5eede', x - 5, 16, w + 10, 92);
              for (const a of [x - 7, x + w + 2]) {
                rect('#cdbda6', a, 16, 5, 92);
                rect('#fff7e4', a + 1, 19, 1, 86);
              }
            }
            if (arch) {
              c.beginPath();
              c.arc(64, 39, 37, Math.PI, 0);
              c.fillStyle = '#b8a88f';
              c.fill();
              c.beginPath();
              c.arc(64, 39, 34, Math.PI, 0);
              c.fillStyle = '#fff8e4';
              c.fill();
              c.beginPath();
              c.arc(64, 39, 29, Math.PI, 0);
              c.fillStyle = '#354449';
              c.fill();
              for (let j = 0; j < 7; j++) {
                c.beginPath();
                c.moveTo(64, 39);
                c.lineTo(64 + 30 * Math.cos(j * 0.52), 39 - 30 * Math.sin(j * 0.52));
                c.strokeStyle = '#c1b59d';
                c.stroke();
              }
            }
            if (shop) {
              rect('#263340', 7, 4, 114, 29);
              c.fillStyle = '#fbecd7';
              c.font = 'bold 12px serif';
              c.textAlign = 'center';
              c.fillText(['LA TERRASSE', 'BRASSERIE', 'BOULANGERIE', 'RIVIERA'][bay], 64, 23, 106);
            }
            const h = glass || shop ? 124 : 108;
            rect('#222a2e', x, y, w, h - y);
            const grad = c.createLinearGradient(x, y, x * 0.6, h);
            grad.addColorStop(0, glass ? '#9dbbc7' : '#6e8596');
            grad.addColorStop(0.34, rand() > 0.5 ? '#5c7281' : '#3e505e');
            grad.addColorStop(0.9, rand() > 0.88 ? '#897058' : '#222c35');
            c.fillStyle = grad;
            c.fillRect(x + 3, y + 3, w - 6, h - y - 6);
            for (let i = 0; i < 6; i++)
              rect('#14233242', x + 3 + (i * (w - 6)) / 6, h - 22 - rand() * 22, (w - 6) / 6, 21);
            if (!glass && !shop && rand() < 0.7) {
              const curtain = rand() * w * 0.42;
              rect('#d4c8b994', x + 3, y + 4, curtain, h - y - 7);
              rect('#f8ecd960', x + w - curtain - 3, y + 4, curtain, h - y - 8);
              for (let i = 0; i < curtain; i += 4) rect('#38312c44', x + 3 + i, y + 4, 1, h - y - 8);
            }
            if (!glass && rand() < 0.39) {
              const end = y + rand() * (h - y - 5);
              for (let j = y + 2; j < end; j += 4) {
                rect('#cdc9be', x + 1, j, w - 2, 3);
                rect('#7b7c77', x + 1, j + 3, w - 2, 1);
              }
            }
            rect(classical ? '#ded1bc' : '#202d38', 62, y, 4, h - y);
            rect('#fff9', 64, y, 1, h - y);
            if (classical) rect('#e3d7c4', x, y + 23, w, 2);
            if (style === 1)
              for (const a of [x - 28, x + w + 3]) {
                rect('#435d57', a, 17, 25, 90);
                for (let j = 19; j < 106; j += 4) rect('#15251f8c', a + 2, j, 21, 2);
              }
            const shadow = c.createLinearGradient(0, 0, 0, 65);
            shadow.addColorStop(0, '#2c282298');
            shadow.addColorStop(1, '#352f2500');
            c.fillStyle = shadow;
            c.fillRect(0, 0, 128, 65);
            if (!glass && !shop) {
              const full = style === 0 || style === 2,
                off = full ? 0 : 17;
              rect('#786d62', off, 112, 128 - off * 2, 8);
              rect('#fffcf2', off, 111, 128 - off * 2, 5);
              rect(style === 2 ? '#516372ab' : '#121f2b20', off, 81, 128 - off * 2, 30);
              for (let j = off + 2; j < 126 - off; j += style === 2 ? 31 : 6) rect('#273237', j, 81, 1.8, 31);
              rect('#252f32', off, 79, 128 - off * 2, 3);
              rect('#fff7', off, 79, 128 - off * 2, 1);
            }
            c.restore();
          }
      }
      for (let i = 0; i < 6800; i++)
        rect(rand() > 0.5 ? '#ffffff19' : '#30251819', rand() * 512, rand() * 512, 1, 1 + rand() * 2);
      c.restore();
    }
  });
}
export function facadeMaterial() {
  const map = typeof document === 'undefined' ? null : atlas();
  const mat = new T.MeshStandardMaterial({ map, vertexColors: true, side: T.DoubleSide, roughness: 0.89 });
  if (!map) return mat;
  map.anisotropy = 4;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute float tile; varying float facade;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nfacade=tile;');
    shader.fragmentShader =
      'varying float facade;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
    float glazing=0.;
    if (facade>=0.) {
      vec2 cell=vec2(mod(facade,4.),1.-floor(facade/4.));
      vec2 size=vec2(.25,.5);
      vec2 uvCell=(cell+.004+.992*fract(vMapUv))*size;
      vec3 paint=textureGrad(map,uvCell,dFdx(vMapUv)*size,dFdy(vMapUv)*size).rgb;
      glazing=smoothstep(.011,.09,paint.b-paint.r);
      diffuseColor.rgb*=paint;
    }`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.24,glazing);'
        );
  };
  mat.customProgramCacheKey = () => 'monaco-facades-1';
  return mat;
}
