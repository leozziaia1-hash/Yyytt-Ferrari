import * as THREE from 'three';

// Each panel unwraps around the body with its seam at the back. Dimensions
// are in pixels in the shared atlas, y=0 at the top of each garment.
export const panels = {
  chest: [12, 12, 1216, 740],
  sleeve: [1248, 12, 768, 740],
  leg: [1248, 780, 768, 1220],
  helmet: [12, 780, 1216, 724],
  visor: [12, 1532, 1216, 460],
} as const;
export type Panel = keyof typeof panels;

export function makeCrewMaterial(blue: boolean): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, vertexColors: true });
  mat.userData.sharedCrewAsset = true;
  if (typeof document !== 'undefined') mat.map = paintSuit(blue);
  // One draw for the whole character. The last two attributes describe
  // finish per vertex, so rubber, cloth, the visor and metal share a mesh.
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute vec2 surface; varying vec2 vSurface;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vSurface=surface;');
    shader.fragmentShader =
      'varying vec2 vSurface;\n' +
      shader.fragmentShader
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\n roughnessFactor=vSurface.x;'
        )
        .replace(
          '#include <metalnessmap_fragment>',
          '#include <metalnessmap_fragment>\n metalnessFactor=vSurface.y;'
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
        #include <emissivemap_fragment>
        if (vSurface.x < .095) {
          // A moving strip light and oblique sky reflection on the coated shield.
          vec3 r = reflect(-normalize(vViewPosition), normal);
          float edge = pow(1.0 - abs(dot(normal,normalize(vViewPosition))), 3.);
          float highlight = pow(max(0.,dot(r,normalize(vec3(-.43,.45,.77)))),68.);
          totalEmissiveRadiance += diffuseColor.rgb*.76 + vec3(.34,.54,.73)*edge
             + vec3(.85,.96,1.)*highlight;
        }
      `
        );
  };
  return mat;
}

function paintSuit(blue: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2048;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, 2048, 2048);
  const primary = blue ? '#1547ba' : '#de1024',
    shadow = blue ? '#0c2874' : '#8c0716';
  const ink = '#11151c',
    gold = blue ? '#55edff' : '#fed034',
    white = '#f9f8ef';
  let seed = 217;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function rect(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function path(d: string, color: string, width = 0) {
    const p = new Path2D(d);
    if (width) {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke(p);
    } else {
      c.fillStyle = color;
      c.fill(p);
    }
  }
  function seam(d: string) {
    path(d, '#0006', 5);
    c.setLineDash([3, 3]);
    path(d, '#fff8', 1.45);
    c.setLineDash([]);
  }
  function text(
    s: string,
    x: number,
    y: number,
    size: number,
    color = white,
    width = 480,
    font = 'Arial, sans-serif'
  ) {
    c.fillStyle = color;
    c.font = 'italic 900 ' + size + 'px ' + font;
    c.textAlign = 'center';
    c.fillText(s, x, y, width);
  }
  function flag(x: number, y: number, w: number, h: number) {
    ['#149c65', white, '#e72e31'].forEach((col, i) => rect(x + (i * w) / 3, y, w / 3, h, col));
  }
  function shield(x: number, y: number, k: number) {
    c.save();
    c.translate(x, y);
    c.scale(k, k);
    const shape = 'M-38 -44 L38 -44 L34 14 Q32 33 0 49 Q-32 33 -34 14 Z';
    path(shape, '#15141c', 8);
    path(shape, '#ffcb13');
    flag(-36, -43, 72, 8);
    path(
      'M-16 -23 L-5 -27 L-3 -33 L0 -27 Q8 -25 6 -13 L13 -1 Q21 3 19 -8 Q28 6 15 10 L9 17 L14 25 L5 25 L1 17 L-5 25 L-13 25 L-5 15 L-5 1 L-17 2 L-22 -8 L-18 -10 L-14 -3 L-6 -6 L-8 -17 L-19 -16 Z',
      ink
    );
    text('S F', 0, 38, 12, ink);
    c.restore();
  }
  function patch(x: number, y: number, w: number, label: string, light = false) {
    rect(x - w / 2 - 2, y - 2, w + 4, 32, '#0005');
    rect(x - w / 2, y, w, 28, light ? white : ink);
    text(label, x, y + 21, 19, light ? ink : white, w - 9);
  }
  function begin(id: Panel) {
    const [x, y, w, h] = panels[id];
    c.save();
    c.translate(x, y);
    rect(-4, -4, w + 8, h + 8, primary);
    c.beginPath();
    c.rect(0, 0, w, h);
    c.clip();
  }
  function end(id: Panel, cloth = true) {
    const [, , w, h] = panels[id];
    if (cloth) {
      // Alternating twill ribs and lint, deterministic between sessions.
      c.globalAlpha = 0.105;
      for (let y = 0; y < h; y += 4) rect(0, y, w, 1, '#000');
      for (let x = -h; x < w; x += 5) path('M' + x + ' 0l' + h + ' ' + h, white, 1.3);
      c.globalAlpha = 0.14;
      for (let i = 0; i < 19500; i++)
        rect(rand() * w, rand() * h, rand() * 4 + 1, 1.4, rand() < 0.52 ? 'black' : white);
      c.globalAlpha = 1;
    }
    c.restore();
  }

  begin('chest');
  for (const mirror of [false, true]) {
    c.save();
    if (mirror) {
      c.translate(1216, 0);
      c.scale(-1, 1);
    }
    path('M140 0 L421 0 L449 104 Q378 254 415 435 L480 560 L486 745 L124 746 L174 508 Q276 223 140 0', ink);
    path('M135 0 L464 0 L441 81 L286 171 L143 107 Z', shadow);
    path('M0 67 L196 115 L320 142 L494 45 L527 49 L337 172 L0 89', white);
    path('M0 95 L337 178 L516 61 L368 181 L316 195 L0 106', gold);
    path('M439 127 Q362 317 473 521 L443 512 Q351 288 439 127', white);
    path('M372 249 Q361 429 471 547 L426 532 Q347 421 372 249', primary);
    seam('M463 112 Q397 288 466 442 L506 512 L522 735');
    seam('M234 174 Q262 341 202 505 L190 739');
    seam('M9 112 L311 203 L503 80');
    c.restore();
  }
  rect(599, 33, 18, 693, shadow);
  seam('M596 32V732');
  seam('M619 32V732');
  for (let i = 50; i < 700; i += 5) rect(606, i, 5, 3, '#21232c');
  flag(558, 56, 100, 10);
  shield(701, 167, 1.08);
  patch(516, 122, 128, 'PIRELLI', true);
  patch(516, 163, 126, 'V-Power');
  text('Ferrari', 609, 300, 72, white, 319, 'Georgia, serif');
  text('S C U D E R I A', 609, 335, 19, white, 240);
  text('RACING TEAM', 608, 407, 27, white, 246);
  flag(556, 421, 104, 7);
  for (const x of [0, 1216]) {
    text('Ferrari', x, 251, 87, white, 385, 'Georgia, serif');
    text('S C U D E R I A', x, 294, 24, white, 354);
    flag(x - 93, 321, 186, 8);
    text('PIT   CREW', x, 414, 39, white, 350);
    shield(x, 55, 0.82);
  }
  seam('M0 495 H1216');
  rect(0, 512, 1216, 12, shadow);
  end('chest');

  begin('sleeve');
  for (const x of [192, 576]) {
    path('M' + (x - 85) + ' 0l18 182 67 60 64 -60 22 -182Z', shadow);
    shield(x, 107, 1.05);
    patch(x, 183, 148, 'V-Power');
    rect(x - 90, 242, 180, 7, gold);
    seam('M' + (x - 110) + ' 0l9 233 76 63');
    seam('M' + (x + 110) + ' 0l-9 233 -76 63');
    patch(x, 470, 166, 'RACING', true);
  }
  path(
    'M0 225 L93 319 L199 378 L384 330 L575 378 L671 319 L768 225 V447 L576 421 L384 383 L192 421 L0 446Z',
    ink
  );
  rect(0, 565, 768, 140, ink);
  rect(0, 560, 768, 10, gold);
  rect(0, 587, 768, 5, white);
  [192, 576].forEach((x) => text('Ferrari', x, 649, 46, white, 226, 'Georgia, serif'));
  for (const y of [65, 267, 541, 673]) seam('M0 ' + y + 'h768');
  end('sleeve');

  begin('leg');
  for (const x of [192, 576]) {
    path('M' + (x - 100) + ' 0h200l-40 420 55 320 -60 480h-122l-54 -480 56 -320Z', ink);
    rect(x - 55, 0, 11, 1220, white);
    rect(x - 34, 0, 7, 1220, gold);
    seam('M' + (x + 84) + ' 0l-42 423 57 319 -56 478');
    c.save();
    c.translate(x + 9, 307);
    c.rotate(-Math.PI / 2);
    text('Ferrari', 0, 18, 63, white, 292, 'Georgia, serif');
    c.restore();
    shield(x + 8, 861, 0.96);
  }
  path('M264 475 Q387 523 504 475 L536 704 Q378 806 240 704Z', shadow);
  for (const y of [110, 136, 722, 735, 1000, 1110]) seam('M0 ' + y + 'h768');
  for (const y of [934, 952, 970]) rect(0, y, 768, 6, ink);
  end('leg');

  begin('helmet');
  for (const flip of [false, true]) {
    c.save();
    if (flip) {
      c.translate(1216, 0);
      c.scale(-1, 1);
    }
    path('M0 38 L201 143 L350 218 L620 250 L620 306 L357 298 L159 234 L0 105', white);
    path('M0 79 L210 209 L445 275 L620 256 V334 L370 323 L123 261 L0 148', ink);
    path('M0 185 L283 337 L414 346 L258 361 L0 248', gold);
    path('M0 447 L219 476 L402 510 L620 481 L620 724 H0', ink);
    path('M0 502 L347 580 L531 553 L615 544 L615 594 L326 604 L0 539', primary);
    path('M0 495 L294 555 L516 533 L336 580 L0 520', white);
    path('M0 552 L311 624 L488 579 L326 647 L0 574', gold);
    c.restore();
  }
  for (const x of [0, 1216]) {
    text('16', x, 408, 107, white, 145);
    flag(x - 58, 433, 116, 11);
  }
  for (const x of [211, 1005]) shield(x, 393, 1.05);
  text('Ferrari', 608, 218, 49, white, 270, 'Georgia, serif');
  flag(553, 230, 110, 7);
  end('helmet', false);

  begin('visor');
  const g = c.createLinearGradient(0, 0, 0, 460);
  for (const [at, color] of [
    [0, '#090d18'],
    [0.11, '#172337'],
    [0.33, '#66889d'],
    [0.44, '#e2af6c'],
    [0.49, '#b76732'],
    [0.51, '#25151b'],
    [0.75, '#101524'],
    [1, '#364654'],
  ] as const)
    g.addColorStop(at, color);
  c.fillStyle = g;
  c.fillRect(0, 0, 1216, 460);
  for (let x = 0; x < 1216; x += 8) rect(x, 235 - rand() * 39, 8, 50 + rand() * 55, '#0c0c1570');
  for (let i = 0; i < 16; i++) {
    const x = rand() * 1216;
    path('M' + x + ' 70 l32 0 -93 114 -17 0Z', '#f1faff35');
  }
  rect(0, 0, 1216, 54, '#11151c');
  text('S C U D E R I A   F E R R A R I', 608, 39, 37, white, 668);
  end('visor', false);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
