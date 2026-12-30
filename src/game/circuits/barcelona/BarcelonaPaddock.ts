import * as THREE from 'three';
import { LAP_LENGTH, sampleTrack } from './BarcelonaLayout';

// One texture sheet for the whole complex. Keep crowd and glass variations
// deterministic so a restart never reshuffles the spectators.
type Tile = [number, number, number, number];
type Point = [number, number, number];
const FRONT = Math.PI,
  END = Math.PI / 2;
const sheet = 2048;
const circuit: Tile = [0, 0, 1024, 192];
const pirelli: Tile = [1024, 0, 512, 128];
const senyera: Tile = [1536, 0, 256, 160];
const bandera: Tile = [1792, 0, 256, 160];
const glazing: Tile = [0, 192, 1024, 256];
const seats: Tile = [1024, 192, 1024, 64];
const fascia: Tile = [1024, 256, 1024, 128];
const tower: Tile = [0, 448, 1024, 320];
const ranking: Tile = [1024, 448, 208, 768];
const startLights: Tile = [1232, 448, 816, 224];
const pv: Tile = [1232, 672, 816, 224];
const serviceWall: Tile = [1232, 1056, 448, 160];
const serviceFloor: Tile = [1680, 1056, 160, 160];
const louvres: Tile = [1840, 1056, 208, 160];
const shutter: Tile = [0, 768, 1024, 448];
const numberTile = (i: number): Tile => [1232 + 68 * (i % 12), 896 + 80 * Math.floor(i / 12), 68, 80];
const fan = (i: number): Tile => [(i % 24) * 85, 1216 + 208 * Math.floor(i / 24), 85, 208];
function randomStream(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function drawFans(c: CanvasRenderingContext2D) {
  const rand = randomStream(1991);
  const shirts = [
    '#da181c',
    '#e42c1b',
    '#da181c',
    '#ff851b',
    '#ff611f',
    '#1a2c46',
    '#173450',
    '#233248',
    '#175289',
    '#f5eee4',
    '#dedbe0',
    '#3d6991',
    '#2c2327',
    '#3a2a3e',
    '#1c464a',
    '#f0c62c',
    '#6eb5e2',
  ];
  const faces = ['#c88665', '#e6af8a', '#f7c09a', '#7f5042', '#b77b64', '#ae6745', '#f2bf9e'];
  const pick = (palette: string[]) => palette[Math.floor(rand() * palette.length)];
  for (let i = 0; i < 96; i++) {
    const [x, y, w, h] = fan(i);
    c.save();
    c.translate(x, y);
    c.beginPath();
    c.rect(2, 2, w - 4, h - 4);
    c.clip();
    const shirt = pick(shirts),
      skin = pick(faces),
      hair = pick(['#372723', '#231c1e', '#150f0b', '#735342', '#d8b576']);
    function oval(x: number, y: number, a: number, b: number, color: string) {
      c.fillStyle = color;
      c.beginPath();
      c.ellipse(x, y, a, b, 0, 0, Math.PI * 2);
      c.fill();
    }
    function line(x: number, y: number, u: number, v: number, t: number, color: string) {
      c.strokeStyle = color;
      c.lineWidth = t;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(u, v);
      c.stroke();
    }
    // Silhouettes with shaded faces, caps, sunglasses, rolled sleeves and lanyards.
    const seated = i < 72,
      headX = 37 + rand() * 11,
      headY = 32 + rand() * 9;
    for (const sign of [-1, 1]) {
      const leg = pick(['#414759', '#303040', '#43495c', '#273746']);
      const footX = 42 + sign * (seated ? 18 : 12);
      line(42 + sign * 11, 117, footX, 145, 20, leg);
      line(footX, 145, footX + sign * 2, 194, 16, seated && i % 4 === 0 ? skin : leg);
      oval(footX + sign * 2, 198, 11, 5, '#262425');
      line(42 + sign * 20, 72, 42 + sign * 30, 91, 16, shirt);
      const raised = seated && rand() < 0.19;
      const ex = 42 + sign * 33,
        ey = raised ? 54 : 101;
      const fx = raised ? ex - sign * 8 : 42 + sign * (rand() * 17),
        fy = raised ? 10 : 117 + rand() * 19;
      line(ex, ey, fx, fy, 10, skin);
      line(42 + sign * 20, 72, ex, ey, 13, shirt);
      oval(fx, fy, 6, 8, skin);
    }
    c.fillStyle = shirt;
    c.beginPath();
    c.roundRect(16, 58, 53, 71, 13);
    c.fill();
    const body = c.createLinearGradient(13, 0, 69, 0);
    body.addColorStop(0, '#0008');
    body.addColorStop(0.52, '#fff1');
    body.addColorStop(1, '#0007');
    c.fillStyle = body;
    c.fillRect(17, 63, 51, 59);
    if (i % 3 === 0) {
      line(33, 62, 43, 99, 2, '#ddd7c8');
      line(52, 62, 43, 99, 2, '#ddd7c8');
      c.fillStyle = '#ded9cb';
      c.fillRect(37, 94, 12, 10);
    }
    if (i % 4 === 1) line(29, 82, 56, 82, 6, '#efe7dc');
    line(headX, 49, 42, 63, 15, skin);
    oval(headX, headY, 18, 22, hair);
    oval(headX - 1, headY + 5, 15, 18, skin);
    oval(headX - 6, headY + 5, 8, 14, '#5b33283d');
    if (rand() < 0.5) {
      line(headX - 14, headY + 1, headX + 13, headY + 1, 3, '#211d26');
      for (const j of [-7, 6]) oval(headX + j, headY + 3, 6, 5, '#201e27');
    }
    if (rand() < 0.63) {
      const hat = pick(shirts);
      oval(headX, headY - 11, 19, 12, hat);
      line(headX - 21, headY - 4, headX + 15, headY - 4, 5, hat);
      oval(headX - 1, headY - 12, 5, 3, '#f9eee8');
    }
    c.restore();
  }
}

function createAtlas() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = sheet;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const c = ctx;
  const rand = randomStream(2024);
  function rect(x: number, y: number, w: number, h: number, color: string | CanvasGradient) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function text(value: string, x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color;
    c.font = '900 ' + h + 'px Arial, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(value, x, y, w);
  }
  function band(tile: Tile, colors: string[]) {
    const [x, y, w, h] = tile;
    const gradient = c.createLinearGradient(0, y, 0, y + h);
    colors.forEach((v, i) => gradient.addColorStop(i / (colors.length - 1), v));
    rect(x, y, w, h, gradient);
  }
  function logo(x: number, y: number, w: number, h: number) {
    const map = Array.from({ length: 220 }, (_, i) => sampleTrack((i * LAP_LENGTH) / 220));
    const xs = map.map((p) => p.x),
      zs = map.map((p) => p.z),
      l = Math.min(...xs),
      b = Math.min(...zs);
    const sx = w / (Math.max(...xs) - l),
      sy = h / (Math.max(...zs) - b);
    c.lineJoin = 'round';
    c.beginPath();
    for (const p of map) c.lineTo(x + (p.x - l) * sx, y + (p.z - b) * sy);
    c.closePath();
    c.lineWidth = h * 0.09;
    c.strokeStyle = '#fff';
    c.stroke();
  }
  band(tower, ['#e53531', '#b4111d']);
  c.save();
  c.translate(0, 448);
  for (let j = 0; j < 4; j++)
    for (let k = 0; k < 4 - j; k++) if ((j + k) % 2 === 0) rect(k * 57 + 10, 9 + j * 57, 57, 57, '#fff');
  logo(182, 86, 315, 159);
  text('Circuit de', 765, 86, 454, 86, 'white');
  text('Barcelona', 765, 167, 454, 87, 'white');
  text('CATALUNYA', 765, 250, 449, 62, '#fff');
  c.restore();
  band(circuit, ['#df272e', '#b20f23']);
  logo(28, 36, 240, 120);
  text('Circuit de Barcelona', 640, 65, 677, 76, 'white');
  text('C A T A L U N Y A', 640, 139, 661, 54, 'white');
  band(pirelli, ['#f9da36', '#ffc422']);
  // Long cap over the P and condensed lettering on the bridge.
  const ink = '#b81020';
  rect(1101, 23, 20, 82, ink);
  rect(1101, 23, 343, 15, ink);
  rect(1427, 29, 17, 26, ink);
  rect(1102, 66, 34, 11, ink);
  rect(1129, 36, 13, 39, ink);
  for (const u of [1151, 1427]) rect(u, 46, 17, 59, ink);
  for (const u of [1300, 1363]) {
    rect(u, 46, 17, 59, ink);
    rect(u, 92, 55, 13, ink);
  }
  rect(1237, 46, 17, 59, ink);
  for (const v of [46, 69, 92]) rect(1241, v, 50, 13, ink);
  rect(1177, 46, 17, 59, ink);
  rect(1177, 46, 51, 13, ink);
  rect(1213, 46, 15, 29, ink);
  rect(1177, 66, 51, 12, ink);
  c.fillStyle = ink;
  c.beginPath();
  c.moveTo(1195, 76);
  c.lineTo(1212, 76);
  c.lineTo(1229, 105);
  c.lineTo(1211, 105);
  c.closePath();
  c.fill();
  for (const [x, y, w, h] of [senyera, bandera]) {
    rect(x, y, w, h, '#ffcb13');
    for (let i = 0; i < (x === 1536 ? 4 : 2); i++)
      rect(
        x,
        y + (x === 1536 ? ((i * 2 + 1) * h) / 9 : (i * 3 * h) / 4),
        w,
        x === 1536 ? h / 9 : h / 4,
        '#c61f26'
      );
    for (let i = 0; i < w; i += 2)
      rect(x + i, y, 2, h, 'rgba(24,7,0,' + (0.085 + 0.08 * Math.sin(i * 0.126)) + ')');
  }
  band(fascia, ['#212633', '#0b0e14']);
  logo(1050, 31 + 256, 173, 68);
  text('BARCELONA - CATALUNYA', 1625, 322, 745, 59, 'white');
  band(glazing, ['#283b49', '#537184', '#8acee6', '#b7d2d7', '#3c5a58', '#203240', '#12202c']);
  for (let i = 0; i < 530; i++) {
    const x = rand() * 1015,
      y = 306 + rand() * 66;
    rect(x, y, 7, 440 - y, '#1c323b15');
  }
  for (let x = 0; x < 1024; x += 128) {
    rect(x, 192, 128, 256, 'rgba(8,28,40,' + rand() * 0.32 + ')');
    rect(x, 192, 6, 256, '#17282d');
    rect(x + 5, 192, 3, 256, '#7e9193');
    rect(x + 10, 202, 99, 6, '#fff9');
    c.fillStyle = '#ffffff0a';
    c.beginPath();
    c.moveTo(x + 76, 193);
    c.lineTo(x + 115, 193);
    c.lineTo(x + 56, 445);
    c.lineTo(x + 17, 445);
    c.fill();
  }
  band(seats, ['#090909', '#b9b9b9', '#181818']);
  for (let i = 0; i < 16; i++) {
    c.fillStyle = '#f6f6f6';
    c.beginPath();
    c.roundRect(1028 + i * 64, 196, 55, 42, 8);
    c.fill();
    rect(1031 + i * 64, 208, 49, 22, '#dcdcdc');
    rect(1029 + i * 64, 242, 53, 7, '#eee');
  }
  rect(...ranking, '#10151d');
  for (let i = 0; i < 10; i++) {
    const y = 451 + i * 76;
    rect(1029, y, 198, 72, '#1c212b');
    text(String(i + 1), 1060, y + 39, 52, 48, '#fff');
    rect(1094, y + 11, 6, 49, ['#e22', '#fc5', '#26c', '#2aa', '#eee'][i % 5]);
    text(['16', '44', '63', '81', '4', '1', '14', '55', '23', '18'][i], 1162, y + 39, 75, 47, '#e6b24e');
  }
  rect(...startLights, '#0e1114');
  for (let i = 0; i < 5; i++) {
    const x = 1244 + i * 159;
    rect(x, 460, 148, 199, '#262a30');
    for (let j = 0; j < 2; j++)
      for (let k = 0; k < 2; k++) {
        const u = x + 40 + 69 * k,
          v = 514 + 93 * j;
        const g = c.createRadialGradient(u - 6, v - 8, 2, u, v, 34);
        g.addColorStop(0, '#7b261c');
        g.addColorStop(0.8, '#2d110f');
        g.addColorStop(1, '#020305');
        c.fillStyle = g;
        c.beginPath();
        c.arc(u, v, 34, 0, Math.PI * 2);
        c.fill();
      }
  }
  band(pv, ['#2d485e', '#172036']);
  for (let i = 0; i <= 24; i++) rect(1232 + i * 34, 672, i % 6 === 0 ? 4 : 1, 224, '#98a9af');
  for (let i = 0; i <= 5; i++) rect(1232, 672 + i * 43, 816, 1, '#98a9af');
  band(shutter, ['#6d0f18', '#be1c2a', '#ca2529', '#922027']);
  for (let i = 0; i < 440; i += 14) {
    rect(0, 768 + i, 1024, 1, '#eca79e80');
    rect(0, 769 + i, 1024, 3, '#40021080');
  }
  rect(0, 1195, 1024, 20, '#25272c');
  rect(501, 1124, 26, 10, '#dadbda');
  for (let i = 0; i < 24; i++) {
    const box = numberTile(i);
    rect(...box, '#242a30');
    text(String(i + 1).padStart(2, '0'), box[0] + 34, box[1] + 42, 59, 46, 'white');
  }
  // Fixed light falloff along the workshop walls, seams and kick plates.
  band(serviceWall, ['#242930', '#656976', '#7f8390', '#656670', '#464b54', '#1e2128']);
  rect(1232, 1082, 448, 5, '#272c34');
  rect(1232, 1176, 448, 5, '#272c34');
  rect(1232, 1171, 448, 2, '#ced4d8');
  for (let i = 0; i < 8; i++) {
    const u = 1235 + i * 56;
    rect(u, 1060, 2, 149, '#292e38');
    rect(u + 2, 1060, 1, 149, '#bcc2c4');
    rect(u + 10, 1079, 31, 2, '#dfeaf2');
    rect(u + 14, 1172, 25, 2, '#272c34');
  }
  const shade = c.createRadialGradient(1760, 1139, 12, 1760, 1139, 99);
  shade.addColorStop(0, '#747881');
  shade.addColorStop(0.74, '#4c5158');
  shade.addColorStop(1, '#20252a');
  rect(...serviceFloor, shade);
  for (let i = 0; i < 160; i += 20) {
    rect(1680, 1056 + i, 160, 0.8, '#24293140');
    rect(1680 + i, 1056, 0.8, 160, '#24293140');
  }
  band(louvres, ['#7f8186', '#515659', '#515759']);
  for (let i = 0; i < 158; i += 8) {
    rect(1840, 1056 + i, 208, 2, '#191a1d');
    rect(1840, 1058 + i, 208, 1, '#cdcfcb');
  }
  drawFans(c);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

const silver = 0x9ca5a8,
  white = 0xe0ded8,
  steel = 0x49515a,
  dark = 0x252a32,
  concrete = 0x95948c,
  red = 0xb81326;
function buildingKit() {
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const surface = new THREE.MeshStandardMaterial({ roughness: 0.71, metalness: 0.18, emissive: 0x151a21 });
  const decals = new THREE.MeshBasicMaterial({
    map: createAtlas(),
    vertexColors: true,
    side: THREE.DoubleSide,
    alphaTest: 0.32,
  });
  const next = randomStream(1992);

  // Every section is frustum culled independently. Metalwork shares one
  // instanced cube, and all of the cutouts share one indexed texture batch.
  function section(group: THREE.Group, name: string) {
    const matrices: number[] = [],
      colors: number[] = [],
      positions: number[] = [],
      uv: number[] = [],
      tints: number[] = [],
      indices: number[] = [];
    const transform = new THREE.Object3D(),
      color = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0),
      dir = new THREE.Vector3();
    function part(tint: number) {
      transform.updateMatrix();
      transform.matrix.toArray(matrices, matrices.length);
      color.setHex(tint).toArray(colors, colors.length);
    }
    function box(
      x: number,
      y: number,
      z: number,
      width: number,
      height: number,
      depth: number,
      tint: number,
      tilt = 0
    ) {
      transform.position.set(x, y, z);
      transform.scale.set(width, height, depth);
      transform.rotation.set(tilt, 0, 0);
      part(tint);
    }
    function girder(a: Point, b: Point, w: number, tint: number, depth = w) {
      const [x, y, z] = a;
      dir.set(b[0] - x, b[1] - y, b[2] - z);
      transform.position.set(x, y, z).addScaledVector(dir, 0.5);
      transform.scale.set(w, dir.length(), depth);
      transform.quaternion.setFromUnitVectors(up, dir.normalize());
      part(tint);
    }
    function panel(
      tile: Tile,
      x: number,
      y: number,
      z: number,
      width: number,
      height: number,
      angle = 0,
      tint = 0xffffff,
      tilt = 0
    ) {
      const [u, v, w, h] = tile;
      const base = positions.length / 3,
        dx = (Math.cos(angle) * width) / 2,
        dz = (Math.sin(angle) * width) / 2;
      const dy = (Math.cos(tilt) * height) / 2,
        d = (Math.sin(tilt) * height) / 2;
      const shade = color.setHex(tint);
      for (const sign of [-1, 1])
        for (const side of [-1, 1]) {
          positions.push(x + side * dx, y + sign * dy, z + side * dz + sign * d);
          uv.push((u + (side > 0 ? w - 2 : 2)) / sheet, 1 - (v + (sign > 0 ? 2 : h - 2)) / sheet);
          tints.push(shade.r, shade.g, shade.b);
        }
      indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    }
    function rail(x: number, y: number, z: number, length: number) {
      box(x, y + 1, z, length, 0.069, 0.069, silver);
      box(x, y + 0.51, z, length, 0.044, 0.044, silver);
      for (let i = 0; i < length; i += 2.1) box(x - length * 0.5 + i, y + 0.5, z, 0.065, 1, 0.065, silver);
    }
    function finish(castShadow = false) {
      const forms = new THREE.InstancedMesh(cube, surface, matrices.length / 16);
      forms.name = name;
      forms.instanceMatrix.array.set(matrices);
      forms.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(colors), 3);
      forms.receiveShadow = true;
      forms.castShadow = castShadow;
      group.add(forms);
      if (!positions.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3));
      geo.setIndex(indices);
      const signs = new THREE.Mesh(geo, decals);
      signs.name = name + ' · detalls';
      group.add(signs);
    }
    return { box, girder, panel, rail, finish };
  }
  return { section, next };
}
type Kit = ReturnType<typeof buildingKit>;

// The main grandstand has two concrete bowls divided by a glazed gallery.
// The shell at the back curls down around the upper tier; its cross section
// below is given in metres as [z,height], looking down the start straight.
const shell = [
  [-145, 23.4],
  [-149, 23.8],
  [-154, 24.1],
  [-159, 24.15],
  [-163.5, 23.9],
  [-167, 23.4],
  [-170, 22.45],
  [-172, 21.1],
  [-173, 19.5],
  [-173, 18],
  [-172.1, 16.3],
  [-170.4, 14.7],
  [-167.5, 13],
  [-163.5, 11.1],
  [-160, 9.3],
  [-157, 8.35],
  [-153, 8.35],
];
function grandstand(group: THREE.Group, { section, next }: Kit) {
  const pitch = 17;
  for (let block = 0; block < 17; block += 4) {
    const { box, girder, panel, rail, finish } = section(group, 'Tribuna Principal');
    for (let i = block; i < Math.min(17, block + 4); i++) {
      const left = -29 + i * pitch,
        x = left + pitch * 0.5;
      for (const z of [-157, -163.5, -169.5]) {
        box(left + 0.45, 4.7, z, 0.88, 11.2, 1.08, concrete);
        box(x, 7.45, z, pitch, 0.78, 0.85, concrete);
      }
      box(x, 3.8, -164.6, pitch, 8.7, 1.1, steel);
      box(x, 7.32, -163.3, pitch, 0.6, 13.2, concrete);
      box(x, 7.17, -159.9, pitch, 2, 1.8, dark);
      panel(glazing, x, 7.15, -158.98, pitch, 2, 0, 0x829293);
      box(x, 8.64, -157.45, pitch, 0.6, 9, 0x8e8e87);
      box(x, 8.29, -156.4, pitch, 0.16, 6.8, steel);
      if (i % 3 === 0 || i === 16) {
        box(x, 5.2, -166.5, 5.6, 13.3, 6.7, 0xb6b8b2);
        for (let l = 0; l < 4; l++) box(x, 2.1 + l * 2.7, -169.93, 5.6, 0.68, 0.18, steel);
      }
      for (let tier = 0; tier < 2; tier++) {
        const run = 0.72,
          rise = tier ? 0.478 : 0.366,
          rows = tier ? 16 : 13;
        const y0 = tier ? 9.05 : 1.04,
          z0 = tier ? -154.25 : -148.8;
        const z1 = z0 - rows * run,
          y1 = y0 + rows * rise;
        girder([x, y0 - 0.4, z0 + 0.25], [x, y1 - 0.4, z1 + 0.25], pitch, concrete, 0.55);
        girder([left + 0.7, y0 - 0.8, z0 + 0.25], [left + 0.7, y1 - 0.8, z1 + 0.25], 0.53, silver, 0.65);
        for (let row = 0; row < rows; row++) {
          const y = y0 + row * rise,
            z = z0 - row * run;
          box(x, y - 0.15, z, pitch, 0.3, run + 0.015, 0x827f77);
          box(left + 0.64, y + rise * 0.25, z, 0.97, rise * 0.52, run * 0.52, 0xcac8bd);
          box(left + 0.64, y + rise * 0.5, z - 0.26, 0.97, rise, run * 0.25, 0xcac8bd);
          for (let side = 0; side < 2; side++) {
            const mid = left + 5.25 + side * 7.75;
            const tint = (i + side + Math.floor(row / 4)) % 3 === 0 ? 0xebe8de : 0xd32936;
            panel(seats, mid, y + 0.315, z - 0.25, 7.73, 0.55, 0, tint);
            for (let col = 0; col < 14; col++) {
              if (next() < (tier ? 0.11 : 0.19)) continue;
              const fx = mid + (col - 6.5) * 0.546;
              const sunlit = row < 4 && !tier;
              const shade = next() > 0.4 ? (sunlit ? 0xc0beba : 0x999faa) : sunlit ? 0x90939e : 0x747c8a;
              panel(
                fan(Math.floor(next() * 72)),
                fx,
                y + 0.695 + next() * 0.1,
                z + 0.018,
                0.604,
                1.47,
                next() < 0.34 ? -0.58 : 0.71,
                shade
              );
            }
          }
        }
        rail(x, y0, z0 + 0.48, pitch);
        girder([left + 0.26, y0 + 0.95, z0 + 0.14], [left + 0.26, y1 + 0.95, z1 + 0.14], 0.053, silver);
        for (let j = 0; j < rows; j += 4)
          box(left + 0.26, y0 + 0.5 + j * rise, z0 + 0.14 - j * run, 0.06, 1, 0.06, silver);
        if (i % 3 === 1) {
          panel((i + tier) % 2 ? senyera : bandera, x + 3, y0 + 0.43, z0 + 0.54, 2.25, 1.25);
        }
      }
      box(x, 10.22, -167.6, pitch, 12.4, 0.4, dark);
      box(x, 17.4, -163.85, pitch, 1.1, 8.9, steel);
      box(x, 19.49, -164.55, pitch, 3.24, 8.3, 0x243b46);
      panel(glazing, x, 19.52, -160.2, pitch, 3.09, 0, 0xb6c4d2, -0.12);
      box(x, 17.92, -160.05, pitch, 0.33, 0.79, silver);
      box(x, 21.08, -160.24, pitch, 0.3, 0.76, silver);
      box(x, 22.42, -164.55, pitch, 2.62, 9.2, 0x605f58);
      for (let j = 0; j < 7; j++) box(x, 21.4 + j * 0.34, -159.89, pitch, 0.085, 0.24, steel);
      for (let j = 0; j < shell.length - 1; j++) {
        const [z, y] = shell[j],
          [z2, y2] = shell[j + 1];
        girder([x, y, z], [x, y2, z2], pitch, j === 0 ? 0xc1c4c6 : 0xb0b6b9, 0.21);
        girder([left, y, z], [left, y2, z2], 0.24, silver, 0.74);
        if (i === 16) girder([left + pitch, y, z], [left + pitch, y2, z2], 0.24, silver, 0.74);
        if (j < 5) {
          for (let r = 1; r < 4; r++)
            girder(
              [left + r * pitch * 0.25, y - 0.15, z],
              [left + r * pitch * 0.25, y2 - 0.15, z2],
              0.105,
              steel,
              0.34
            );
          box(x, y - 0.14, z, pitch, 0.14, 0.12, steel);
        }
      }
      box(x, 23.36, -144.97, pitch, 0.52, 0.45, white);
      girder([left, 15.2, -166.83], [left, 23.49, -164], 0.22, silver);
      girder([left, 15.35, -167.4], [left, 21.75, -170.65], 0.22, silver);
      if (i === 0 || i === 16) {
        const edge = i === 0 ? -29 : 260;
        box(edge, 8.6, -165.38, 0.38, 10.7, 7.9, concrete);
        panel(louvres, edge + (i === 0 ? -0.2 : 0.2), 6.36, -165.38, 4.7, 3.5, i === 0 ? END : -END);
        for (let l = 0; l < 4; l++) box(edge, 4.7 + l * 2.35, -165.38, 0.44, 0.079, 7.9, 0x6a6b69);
        for (const z of [-169.12, -161.7]) box(edge, 6.6, z, 0.6, 13.61, 0.39, 0xa7a8a4);
        panel(tower, edge + (i === 0 ? -0.2 : 0.2), 10.39, -165.38, 6.8, 2.54, i === 0 ? END : -END);
        panel(glazing, edge + (i === 0 ? -0.04 : 0.04), 19.43, -164.52, 8.34, 2.89, i === 0 ? END : -END);
      }
      if (i % 4 === 0) panel(fascia, x, 8.625, -152.92, pitch - 0.1, 0.85);
    }
    finish();
  }
}

// A pair of roll-up door modules occupies one bay. The two working bays
// are open over their full width to accommodate the game's crew paths.
function garages(group: THREE.Group, { section, next }: Kit) {
  const pitch = 44 / 3;
  for (let block = 0; block < 22; block += 5) {
    const { box, girder, panel, rail, finish } = section(group, 'Edifici de boxes');
    for (let i = block; i < Math.min(22, block + 5); i++) {
      const left = (i - 2) * pitch,
        x = left + pitch / 2;
      const active = i === 0 || i === 3;
      const team = active ? 0xb8101d : [0x1e4364, 0x29353c, 0x133653, 0xd95119, 0x293039][i % 5];
      box(left, 2.38, -94.5, 0.51, 5.08, 19.1, 0xaaa9a1);
      box(left, 2.53, -104, 0.8, 5.06, 0.5, silver);
      box(left, 0.39, -104.02, 0.86, 0.78, 0.55, steel);
      box(left, 4.27, -104.27, 0.77, 1.08, 0.14, dark);
      panel(numberTile(i), left, 4.27, -104.35, 0.76, 0.98, FRONT);
      box(x, 2.3, -85.15, pitch, 5.4, 0.42, concrete);
      box(x, 2.26, -85.5, pitch - 0.8, 4.5, 0.45, dark);
      box(x, 4.84, -94.48, pitch, 0.46, 19.55, steel);
      box(x, 4.6, -103.7, pitch - 0.8, 0.57, 0.45, red);
      // Recessed service area, ceiling battens and work benches.
      if (active || i % 3 !== 2) {
        box(x, 0.004, -94.4, pitch - 0.53, 0.009, 18.99, 0x777d7c);
        panel(serviceFloor, x, 0.016, -94.41, pitch - 0.54, 18.93, 0, 0xd8d9da, END);
        for (const side of [-1, 1]) {
          const u = x + side * (pitch * 0.5 - 0.3);
          panel(serviceWall, u, 2.29, -94.53, 18.72, 4.57, side * END);
          box(u - side * 0.02, 3.55, -94.5, 0.1, 0.18, 18.07, team);
          box(u - side * 0.08, 2.14, -89.21, 0.17, 1.43, 2.64, dark);
          panel(glazing, u - side * 0.18, 2.17, -89.21, 2.51, 1.26, side * END, 0x72808c);
        }
        for (let j = 0; j < 5; j++) {
          const u = x + (j - 2) * 2.65;
          box(u, 2.02, -86.34, 2.5, 3.98, 1.31, team);
          box(u, 2.1, -87.06, 2.4, 1.94, 0.18, 0x1d2128);
          box(u, 1.14, -87.23, 2.48, 0.1, 0.79, silver);
          box(u, 0.61, -87.05, 2.47, 0.94, 0.18, steel);
          box(u, 3.14, -87.18, 2.28, 0.074, 0.11, white);
          box(u, 4.41, -95.42, 0.155, 0.1, 15.92, 0xe3e9ee);
          for (let k = 0; k < 3; k++) box(u, 0.37 + k * 0.24, -87.18, 1.97, 0.048, 0.095, silver);
        }
        panel(active ? circuit : fascia, x, 2.26, -87.19, 7.76, 1.53, FRONT);
        for (const z of [-89, -93, -97, -101]) box(x, 4.56, z, pitch - 0.65, 0.24, 0.21, steel);
        box(x, 4.35, -103.86, pitch - 0.81, 0.39, 0.33, team);
      } else {
        box(x, 2.24, -103.5, pitch - 0.81, 4.46, 0.26, red);
        for (const side of [-1, 1]) panel(shutter, x + side * 3.47, 2.25, -103.645, 6.91, 4.5, FRONT);
      }
      if (!active) box(x, 2.25, -103.76, 0.29, 4.52, 0.62, silver);
      // Deep cantilever above the working lane, supported by raked steel webs.
      box(x, 5.78, -94.56, pitch, 1.75, 19.28, concrete);
      box(x, 6.85, -96.8, pitch, 0.47, 23.7, white);
      girder([x, 4.97, -104], [x, 6.69, -108.53], pitch, 0x7e8180, 0.2);
      for (let j = 0; j < 6; j++) {
        const u = left + (j * pitch) / 6;
        girder([u, 4.84, -104.14], [u, 6.55, -108.64], 0.097, silver, 0.24);
      }
      box(x, 7.34, -108.51, pitch, 1.51, 0.35, dark);
      if (i % 6 < 3) panel(fascia, x, 7.34, -108.71, pitch - 0.05, 1.46, FRONT);
      else
        for (const sign of [-1, 1])
          panel(pirelli, x + (sign * pitch) / 4, 7.34, -108.71, pitch / 2, 1.46, FRONT);
      box(x, 6.56, -108.46, pitch, 0.086, 0.51, silver);
      box(x, 8.17, -108.51, pitch, 0.14, 0.42, white);
      rail(x, 7.39, -108.52, pitch);
      box(x, 9.12, -94.76, pitch, 4.05, 19.58, 0x233640);
      panel(glazing, x, 9.03, -104.59, pitch, 3.79, FRONT, 0x95afb9);
      panel(glazing, x, 9.03, -84.94, pitch, 3.79);
      for (let j = 0; j < 4; j++) box(left + (j * pitch) / 4, 9.12, -104.71, 0.16, 4.08, 0.19, silver);
      for (let j = 0; j < 18; j++) {
        if (next() < 0.18) continue;
        panel(
          fan(72 + Math.floor(next() * 24)),
          left + 0.52 + j * 0.76,
          8.14 + next() * 0.08,
          -107.84 + next() * 0.54,
          0.76,
          1.94,
          FRONT + 0.41,
          0xb6b8bf
        );
      }
      box(x, 11.31, -96.54, pitch, 0.43, 24.26, white, 0.032);
      box(x, 11.76, -108.6, pitch, 0.25, 0.23, silver);
      for (let j = 0; j < 3; j++) {
        const u = left + (j * pitch) / 3;
        girder([u, 8.08, -108.26], [u, 11.54, -108.26], 0.073, silver);
        girder([u, 10.44, -104.83], [u, 11.52, -108.43], 0.107, silver);
      }
      panel(pv, x, 11.69, -96, pitch - 0.56, 21.93, 0, 0xe1e7ee, END - 0.032);
      if (i % 3 === 0) {
        box(x, 12.13, -89.03, 4.24, 1.3, 2.41, concrete);
        box(x, 12.22, -90.27, 3.93, 0.84, 0.12, steel);
        box(x, 12.84, -89.03, 4.52, 0.15, 2.71, white);
        box(x, 7.63, -83.9, 3.25, 8.12, 2.34, concrete);
      }
    }
    finish();
  }
  const { box, panel, finish } = section(group, 'Passarel·les');
  for (const x of [-2 * pitch, 20 * pitch]) {
    box(x, 2.5, -94.47, 0.48, 5, 19, concrete);
    box(x, 5.86, -94.5, 0.73, 1.79, 19.3, white);
    box(x, 9.16, -94.71, 0.45, 4.29, 19.71, steel);
    panel(glazing, x + (x < 0 ? -0.26 : 0.26), 9.16, -94.71, 19, 3.74, x < 0 ? END : -END);
  }
  finish();
}

function raceControl(group: THREE.Group, { section }: Kit) {
  const { box, panel, girder, rail, finish } = section(group, 'Torre de control');
  const x = -39,
    z = -95.7;
  box(x, 11.38, z, 16.3, 23.08, 17.92, 0xa5aaa8);
  box(x + 5.33, 10.48, z + 7.61, 8.28, 21.21, 6.48, concrete);
  for (let floor = 0; floor < 5; floor++) {
    const y = 4.18 + floor * 3.73;
    const w = [16.75, 16.75, 18.8, 20.33, 17.41][floor],
      d = w + 1.9;
    box(x, y, z, w, 3.71, d, 0x253139);
    for (const dir of [-1, 1]) {
      const x0 = x + dir * (w / 2 + 0.03),
        z0 = z + dir * (d / 2 + 0.03);
      const tint = floor < 2 ? 0xd4b387 : 0xd3d9d3;
      panel(glazing, x0, y + 0.61, z, d, 2.37, dir === -1 ? END : -END, tint);
      panel(glazing, x, y + 0.61, z0, w, 2.37, dir === -1 ? FRONT : 0, tint);
      if (floor === 2 || floor === 3) {
        for (const sign of [-1, 1]) {
          const brand = floor === 3 ? fascia : pirelli;
          panel(brand, x + (sign * w) / 4, y - 1.11, z0 + dir * 0.38, w / 2, 1.43, dir < 0 ? FRONT : 0);
          panel(brand, x0 + dir * 0.38, y - 1.11, z + (sign * d) / 4, d / 2, 1.43, dir < 0 ? END : -END);
        }
      }
    }
    box(x, y - 1.13, z, w + 0.72, 1.42, d + 0.72, 0xbebdb8);
    box(x, y - 1.91, z, w + 1.25, 0.25, d + 1.25, silver);
    box(x, y + 1.71, z, w + 1.22, 0.21, d + 1.23, white);
    if (floor === 2 || floor === 3) {
      rail(x, y - 0.55, z - d / 2 - 0.49, w);
      for (let i = 0; i < 5; i++) {
        girder([x - 8 + i * 4, y - 4.12, z - 9.16], [x - 8 + i * 4, y - 1.93, z - d / 2 - 0.5], 0.26, silver);
      }
    }
  }
  for (let i = 0; i < 4; i++) {
    const off = -5.85 + i * 3.9;
    box(x + off, 1.17, z - 9.08, 3.26, 2.32, 0.19, steel);
    box(x - 8.28, 1.17, z + off, 0.21, 2.32, 3.29, steel);
    panel(i === 2 ? glazing : louvres, x + off, 1.19, z - 9.2, 3.07, 2.12, FRONT);
    panel(louvres, x - 8.42, 1.19, z + off, 3.09, 2.12, END);
    box(x + off, 19.52, z - 9.97, 0.2, 3.31, 0.2, silver);
    box(x - 9.13, 19.52, z + off, 0.2, 3.31, 0.2, silver);
  }
  box(x, 22.69, z, 17.84, 3.98, 18.96, red);
  for (const dir of [-1, 1]) {
    panel(tower, x, 22.69, z + dir * 9.52, 17.77, 3.92, dir === -1 ? FRONT : 0);
    panel(tower, x + dir * 8.98, 22.69, z, 18.91, 3.92, dir === -1 ? END : -END);
  }
  box(x, 24.72, z, 18.21, 0.17, 19.18, white);
  // Broadcast aerials and the lattice mast over race control.
  for (let i = 0; i < 5; i++) {
    const u = x + 6 - i * 3.23;
    box(u, 26.61, z - 2, 0.092, 4.3 + (i % 3) * 1.22, 0.092, steel);
    box(u, 27.23, z - 2, 0.92, 0.07, 0.07, steel);
    box(u + 0.43, 27.8, z - 2, 0.15, 1.79, 0.15, white);
    box(u, 25.44, z + 3.46, 2.16, 1.37, 1.61, silver);
  }
  for (const dir of [-1, 1]) {
    box(x + dir * 0.64, 28.27, z - 0.42, 0.11, 7.13, 0.11, steel);
    for (let l = 0; l < 5; l++)
      girder(
        [x + dir * 0.64, 24.74 + l * 1.41, z - 0.42],
        [x - dir * 0.64, 26.15 + l * 1.41, z - 0.42],
        0.06,
        steel
      );
  }
  box(x, 32.43, z - 0.42, 0.17, 3.35, 0.17, steel);
  box(x, 34.21, z - 0.42, 0.25, 0.31, 0.25, red);
  finish(true);
}

function timing(group: THREE.Group, { section }: Kit) {
  const { box, girder, panel, finish } = section(group, 'Semàfors i torre de temps');
  const grid = 126;
  for (const z of [-143, -119.4]) {
    box(grid, 4.03, z, 1.44, 8.06, 0.53, silver);
    box(grid, 1.28, z, 1.58, 2.56, 0.74, concrete);
    girder([grid, 6.11, z], [grid, 8.12, z + (z < -130 ? 2 : -2)], 0.21, silver);
  }
  for (const y of [7.71, 9.17]) {
    for (const side of [-1, 1]) box(grid + side * 0.73, y, -131.2, 0.15, 0.15, 24.21, silver);
  }
  box(grid, 8.44, -131.2, 1.49, 1.39, 24.19, dark);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++)
      panel(pirelli, grid + side * 0.76, 8.44, -139.2 + i * 8, 8, 1.43, side === -1 ? END : -END);
  }
  box(grid, 6.91, -130, 0.8, 1.55, 5.8, 0x101419);
  panel(startLights, grid - 0.411, 6.91, -130, 5.74, 1.49, END);
  for (let i = 0; i < 5; i++) {
    box(grid - 0.54, 7.64, -132.26 + i * 1.13, 0.5, 0.093, 1.02, 0x191f21);
    box(grid - 0.53, 6.92, -132.26 + i * 1.13, 0.42, 0.072, 1.02, 0x161b1f);
  }
  const x = 281,
    z = -118.44;
  box(x, 13.2, z, 1.48, 26.61, 1.48, steel);
  box(x, 15.46, z, 1.84, 16.91, 4.53, dark);
  box(x, 27.23, z, 2.42, 6.7, 7.35, dark);
  box(x, 30.68, z, 2.6, 0.24, 7.64, silver);
  for (const sign of [-1, 1]) {
    const face = sign < 0 ? END : -END;
    panel(ranking, x + sign * 0.94, 15.46, z, 4.43, 16.81, face);
    panel(tower, x + sign * 1.23, 28.11, z, 7.31, 3.8, face);
    panel(fascia, x + sign * 1.23, 25.25, z, 7.31, 1.21, face);
    box(x, 31.12, z + sign * 2.7, 0.1, 1.06, 0.1, steel);
  }
  finish(true);
}

// The Rooftop spans the straight between Campsa and La Caixa. Orient it
// from the local survey so that the truss and piers follow any grade edits.
function rooftop(group: THREE.Group, { section, next }: Kit) {
  const deck = new THREE.Group(),
    p = sampleTrack(3365);
  deck.name = 'Circuit Rooftop';
  deck.position.set(p.x, p.y, p.z);
  deck.rotation.y = Math.atan2(p.dz, -p.dx);
  group.add(deck);
  const { box, panel, girder, rail, finish } = section(deck, 'Circuit Rooftop · passarel·la');
  for (const side of [-1, 1]) {
    const z = side * 30;
    box(0, -5.37, z, 14.23, 27.68, 10.72, concrete);
    for (let i = 0; i < 5; i++) box(0, 1.2 + i * 1.54, z, 14.38, 0.73, 10.82, 0xbeb9b1);
    for (const x of [-6.32, -1.7, 1.7, 6.32]) {
      box(x, 10.97, z + side * 5.81, 0.94, 12.06, 0.91, red);
      box(x, 5.02, z + side * 5.09, 0.77, 10.84, 0.77, silver);
    }
    for (let i = 0; i < 2; i++) {
      panel(glazing, 0, 9.49 + i * 4.11, side * 35.39, 14.12, 3.37, side < 0 ? FRONT : 0);
    }
    rail(0, 8, z + side * 6.49, 16.8);
    box(0, 7.92, z + side * 2.34, 18.3, 0.57, 9.92, red);
    box(0, 11.67, z + side * 2.63, 18.3, 0.77, 9.28, red);
  }
  box(0, 7.46, 0, 15.53, 1.16, 70.54, white);
  box(0, 11.65, 0, 16.48, 0.93, 71.88, red);
  box(0, 15.87, 0, 18.15, 0.85, 74.59, red);
  box(0, 16.51, 0, 17.92, 0.56, 74.31, 0xc6202e);
  box(0, 16.87, 0, 16.3, 0.21, 71.53, white);
  box(0, 11.72, 0, 13.75, 7.49, 70.48, 0x22242a);
  for (const side of [-1, 1]) {
    const angle = side === 1 ? -END : END;
    box(side * 8.46, 15.34, 0, 2.32, 0.19, 73.43, red);
    for (let j = 0; j < 7; j++) {
      const z = -30 + j * 10;
      panel(glazing, side * 6.91, 9.58, z, 9.98, 3.23, angle, 0x93a3af);
      panel(glazing, side * 6.91, 13.69, z, 9.98, 3.07, angle);
      for (let i = 0; i < 9; i++) {
        if (next() < 0.3) continue;
        panel(
          fan(72 + Math.floor(next() * 24)),
          side * 7.09,
          13.11,
          z - 4.54 + 1.05 * i,
          0.8,
          2,
          angle,
          0x506273
        );
      }
    }
    for (let j = 0; j < 14; j++) {
      const z = -35 + j * 5;
      girder([side * 7.29, 8.01, z], [side * 7.29, 11.41, z + 2.5], 0.26, white);
      girder([side * 7.29, 11.41, z + 2.5], [side * 7.29, 8.01, z + 5], 0.26, white);
      box(side * 7.19, 13.73, z, 0.14, 3.44, 0.14, silver);
    }
    box(side * 7.61, 9.44, 0, 0.33, 3.22, 43, white);
    for (let j = 0; j < 3; j++) panel(pirelli, side * 7.89, 9.47, -13.75 + j * 13.75, 13.75, 2.72, angle);
    box(side * 6.7, 6.84, 0, 0.33, 0.31, 51.61, steel);
    box(side * 8.34, 16.54, 0, 0.28, 0.7, 74.42, red);
  }
  for (let j = 0; j < 15; j++) box(0, 6.82, -24.5 + j * 3.5, 13.56, 0.28, 0.17, silver);
  for (const side of [-1, 1])
    panel(tower, 0, 17.03, side * 22.87, 13.77, 5.8, side === 1 ? FRONT : 0, 0xffffff, END);
  box(0, 17.82, -1, 6.83, 1.87, 19.92, concrete);
  box(0, 18.81, -1, 7.21, 0.17, 20.36, white);
  for (let j = 0; j < 3; j++) box(-3.46, 17.76, -7 + j * 6, 0.15, 1.12, 4.98, steel);
  finish(true);
}

export function buildBarcelonaPaddock(group: THREE.Group): void {
  const kit = buildingKit();
  grandstand(group, kit);
  garages(group, kit);
  raceControl(group, kit);
  timing(group, kit);
  rooftop(group, kit);
}
