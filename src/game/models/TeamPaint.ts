import * as T from 'three';
import { findTeam, type Team } from '../career/Teams';
import type { CustomLiverySettings } from '../career/CareerTypes';

type Ink = CanvasRenderingContext2D;
type Surface = T.MeshStandardMaterial;
const black = '#101115',
  white = '#fafbfd';
export const panels = new Set([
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
  'floor',
  'brow',
  'halo2',
  'mirror',
  'wheel',
]);

export function paintKey(mat: Surface) {
  if (mat.name === 'Rosso corsa' || (mat.name === 'Admisión · rosso' && mat.color.g < 0.1)) return 'paint';
  return mat.userData.mapKey as string | undefined;
}

function disc(c: Ink, x: number, y: number, r: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}
function shape(c: Ink, color: string, path: string) {
  c.fillStyle = color;
  c.fill(new Path2D(path));
}
function text(
  c: Ink,
  str: string,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  italic = false
) {
  c.save();
  c.translate(x, y);
  const { a, b, c: skew, d } = c.getTransform();
  if (a * d - b * skew < 0) c.scale(-1, 1);
  c.font =
    '900 100px ' +
    (str === 'Ferrari' || str === 'TWG' || str === 'Jim Beam' ? 'Georgia,serif' : 'Arial,sans-serif');
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.scale(w / Math.max(1, c.measureText(str).width), h / 74);
  if (italic) c.transform(1, 0, -0.19, 1, 0, 0);
  if (str === 'Red Bull' || str === 'BWT' || /^\d+$/.test(str)) {
    c.strokeStyle = str === 'Red Bull' || str === 'BWT' ? '#fff' : '#0009';
    c.lineJoin = 'round';
    c.lineWidth = str === 'BWT' ? 8 : 4;
    c.strokeText(str, 0, 4);
  }
  c.fillStyle = color;
  c.fillText(str, 0, 4);
  c.restore();
}

// Small vector marks instead of raster logos. Coordinates are local to the
// printed panel, so the marks also work in the lower resolution grid atlas.
export function emblem(c: Ink, id: Team['id'], x: number, y: number, w: number, h: number, ink: string) {
  c.save();
  c.translate(x, y);
  c.scale(w / 200, h / 100);
  if (id === 'audi') {
    c.strokeStyle = ink;
    c.lineWidth = 7;
    for (const a of [-69, -23, 23, 69]) {
      c.beginPath();
      c.arc(a, 0, 28, 0, Math.PI * 2);
      c.stroke();
    }
  } else if (id === 'mercedes') {
    c.strokeStyle = ink;
    c.lineWidth = 5;
    c.beginPath();
    c.arc(0, 0, 46, 0, Math.PI * 2);
    c.stroke();
    for (let i = 0; i < 3; i++) {
      shape(c, ink, 'M-7 3L0 -47L7 3L0 8Z');
      c.rotate((Math.PI * 2) / 3);
    }
  } else if (id === 'mclaren') {
    shape(c, ink, 'M-100 22 Q2 -50 88 -28 Q111 -20 54 35 Q54 -6 -100 22');
  } else if (id === 'redbull' || id === 'racingbulls') {
    disc(c, 44, 0, 48, '#ffd522');
    const bull = new Path2D(
      'M-97 -8 Q-83 -36 -62 -22 L-39 -16 Q-23 -29 1 -21 Q26 -43 43 -17 L60 -7 L78 -13 L68 -2 L91 0 L72 9 L80 23 L70 30 L48 20 L34 16 L41 34 L27 30 L9 10 L-19 6 L-36 15 L-70 17 L-92 32 L-99 28 L-72 6 L-58 -6 Q-77 -25 -97 -8Z'
    );
    c.strokeStyle = white;
    c.lineWidth = 5;
    c.stroke(bull);
    c.fillStyle = '#ed1033';
    c.fill(bull);
    shape(c, '#ad1027', 'M-44 5L-28 -10L0 -6L-25 -2Z M11 -12L36 9L25 7Z');
  } else if (id === 'aston') {
    for (let j = 0; j < 2; j++) {
      c.scale(-1, 1);
      for (let i = 0; i < 6; i++) shape(c, ink, `M0 26L${95 - i * 11} -28L${100 - i * 11} -22L0 35Z`);
    }
    text(c, 'ASTON MARTIN', 0, 1, 105, 14, ink);
  } else if (id === 'alpine') {
    shape(c, ink, 'M-90 42L13 -47L79 42H44L6 -16L-58 42ZM-45 19L87 -11L63 19Z');
  } else if (id === 'cadillac') {
    shape(c, ink, 'M-94 -34H94L72 14L0 43L-72 14Z');
    shape(c, black, 'M-84 -28H84L65 9L0 35L-65 9Z');
    for (let i = 0; i < 4; i++) {
      c.fillStyle = ink;
      c.fillRect(-70 + i * 35, -21, 31, i % 2 ? 7 : 17);
      c.fillRect(-58 + i * 30, 0, 26, 6);
    }
  } else if (id === 'haas') {
    shape(c, black, 'M-100 -48H100L81 48H-100Z');
    shape(c, '#e70a1f', 'M12 -48H100L81 48H-6Z');
    text(c, 'GR', -4, 0, 144, 72, white, true);
  } else if (id === 'williams') {
    shape(c, ink, 'M-99 -41H-57L-26 7L-5 -41H29L0 45H-46ZM35 -41H99L40 45H7Z');
  }
  c.restore();
}

function podGraphics(c: Ink, team: Team, mirrored: boolean) {
  const [base, dark, accent] = team.colors;
  const [sponsor, , , , , partner] = team.marks;
  let ink: string = white;
  shape(c, black, 'M0 0H1000V400H0Z');
  switch (team.id) {
    case 'mclaren':
      shape(c, base, 'M0 0H1000V97L771 164L456 79L294 242L0 267Z');
      shape(c, '#fd6404', 'M0 0L490 78L328 219L0 277Z');
      shape(c, '#34333a', 'M250 251L790 129L971 162L365 268Z');
      disc(c, 450, 212, 37, '#eb001b');
      disc(c, 493, 212, 37, '#ffb300');
      shape(c, '#ff6500', 'M472 182Q504 212 472 242Q440 212 472 182');
      for (const i of [0, 1, 2, 3, 5, 6, 7, 8, 10, 12, 13, 16, 18, 19, 21, 23, 25, 26]) {
        c.fillStyle = white;
        c.fillRect(550 + (i % 9) * 27, 169 + Math.floor(i / 9) * 27, 25, 25);
      }
      break;
    case 'mercedes':
      for (let i = 0; i < 9; i++) {
        c.save();
        c.translate(70 * i, 0);
        shape(c, 'rgba(211,224,235,' + (0.09 + i * 0.055) + ')', 'M0 184L159 0H206L41 184Z');
        c.restore();
      }
      shape(c, accent, 'M0 262C442 66 604 189 1000 0V71C645 208 462 74 0 277');
      shape(c, '#2b363c', 'M196 268L864 152L751 267Z');
      break;
    case 'audi':
      shape(c, accent, 'M62 258L264 68L590 0V282H84Z');
      shape(c, base, 'M582 0H1000V256L582 282Z');
      ink = black;
      break;
    case 'alpine':
      shape(c, base, 'M87 238L456 0H1000V225L419 307Z');
      shape(c, accent, 'M223 0H356L563 124L418 162Z');
      ink = accent;
      break;
    case 'redbull':
      shape(c, base, 'M0 0H1000V165L187 252Z');
      for (let i = 0; i < 20; i++) {
        c.fillStyle = '#415ce9';
        c.fillRect(120 + i * 22, 165 - i * 3, 2, 41);
      }
      shape(c, '#0b1331', 'M120 275L859 84L960 191L431 295Z');
      break;
    case 'racingbulls':
      shape(c, dark, 'M0 0H1000V298H0Z');
      for (let i = 0; i < 11; i++) {
        c.save();
        c.translate(0, i * 9);
        shape(c, '#326bdf', 'M0 83L450 133L114 107Z');
        c.restore();
      }
      shape(c, base, 'M102 0H1000V161L769 259L356 270L434 165L129 112Z');
      ink = dark;
      break;
    case 'aston':
      shape(c, base, 'M0 0H1000V199L117 269Z');
      shape(c, dark, 'M0 231L1000 89V180L100 284Z');
      shape(c, accent, 'M45 293Q500 264 962 171Q606 272 45 301');
      break;
    case 'williams':
      shape(c, base, 'M0 0H1000V200L204 279Z');
      shape(c, accent, 'M204 118L1000 165L796 288Z');
      shape(c, white, 'M192 125L746 278L80 263Z');
      text(c, 'KOMATSU', 369, 235, 154, 21, dark);
      break;
    case 'haas':
      shape(c, base, 'M0 0H1000V179L674 277L313 274L384 181L75 142Z');
      shape(c, accent, 'M0 106L905 63L268 142Z');
      ink = black;
      break;
    case 'cadillac': {
      const g = c.createLinearGradient(0, 0, 900, 0);
      // Cadillac's split finish changes from carbon to pearl across the spine.
      g.addColorStop(0, mirrored ? black : dark);
      g.addColorStop(0.48, mirrored ? '#c5c6cb' : '#43444b');
      g.addColorStop(1, mirrored ? white : black);
      if (mirrored) ink = black;
      c.fillStyle = g;
      c.fillRect(0, 0, 1000, 268);
      for (let i = 0; i < 18; i++) {
        c.save();
        c.translate(i * 22, 0);
        shape(c, '#ffffff28', 'M0 284L268 10L32 270Z');
        c.restore();
      }
      break;
    }
  }
  if (team.id !== 'mclaren') {
    const compact = team.id === 'audi' || team.id === 'williams';
    text(
      c,
      sponsor,
      compact ? 717 : 590,
      204,
      compact ? 236 : 398,
      team.id === 'williams' ? 42 : 74,
      ink,
      ['haas', 'racingbulls', 'mercedes'].includes(team.id)
    );
  }
  text(c, partner, 554, 316, 185, 18, white);
  text(c, team.marks[3], 339, 314, 117, 15, '#afbac8');
  text(c, team.marks[4], 742, 314, 112, 15, '#afbac8');
}

// Original UV islands. Only the paint shapes are reflected on the opposite
// flank. Counter-reflect lettering to keep sponsors and numbers readable.
export function printPanel(c: Ink, key: string, settings: CustomLiverySettings, source?: CanvasImageSource) {
  const team = findTeam(settings.teamId);
  const [base, contrast, accent] = team.colors;
  const [pod, engine, rear, front, end, partner] = team.marks;
  const id = team.id,
    number = settings.driverNumber;
  const light = ['haas', 'racingbulls', 'audi', 'mercedes', 'mclaren'].includes(id);
  const ink = light ? black : white;
  const band =
    id === 'alpine' || id === 'audi'
      ? accent
      : id === 'mercedes' || id === 'redbull'
        ? black
        : id === 'racingbulls'
          ? contrast
          : base;
  const bandInk = ['alpine', 'mclaren', 'haas', 'audi'].includes(id) ? black : white;
  const fill = (color: string) => {
    c.fillStyle = color;
    c.fillRect(0, 0, 1000, 400);
  };
  if (id === 'ferrari' && source) {
    c.drawImage(source, 0, 0, 1000, 400);
    if (number !== '16') {
      c.fillStyle = base;
      if (key.startsWith('engine')) {
        c.fillRect(410, 110, 180, 105);
        text(c, number, 500, 164, 128, 70, white, true);
      }
      if (key === 'nose') {
        c.fillRect(530, 153, 95, 95);
        c.translate(575, 200);
        c.rotate(Math.PI / 2);
        text(c, number, 0, 0, 82, 66, white, true);
      }
    }
    return;
  }
  fill(base);
  if (key === 'wheel') {
    c.translate(500, 200);
    c.scale(2.5, 1);
    c.translate(-500, -200);
    fill(black);
    disc(c, 500, 200, 198, id === 'racingbulls' ? white : band);
    disc(c, 500, 200, 175, id === 'mclaren' ? '#4888ec' : '#262830');
    disc(c, 500, 200, 137, accent);
    disc(c, 500, 200, 127, black);
    return;
  }
  const mirrored = ['podr', 'enginer', 'endr', 'rearr'].includes(key);
  if (mirrored) {
    c.translate(1000, 0);
    c.scale(-1, 1);
  }
  if (key.startsWith('pod')) {
    podGraphics(c, team, mirrored);
    return;
  }
  if (key.startsWith('engine')) {
    if (['mercedes', 'cadillac', 'audi'].includes(id)) fill(black);
    if (id === 'cadillac' && mirrored) fill(contrast);
    if (id === 'williams') shape(c, contrast, 'M495 0H1000V93L738 115Z');
    if (id === 'redbull') {
      for (let i = 0; i < 18; i++) {
        c.save();
        c.translate(i * 22, 0);
        shape(c, '#386ce753', 'M-55 261L105 0L114 0L-49 261Z');
        c.restore();
      }
    }
    if (id === 'alpine') shape(c, accent, 'M0 0H244L633 289L207 249Z');
    if (id === 'mclaren') shape(c, black, 'M0 0H799L908 234L410 314Z');
    if (id === 'racingbulls') shape(c, contrast, 'M0 0H202L452 324H0Z');
    if (id === 'haas') shape(c, accent, 'M200 225L574 0H1000V60L552 37L315 275Z');
    if (id === 'audi') shape(c, base, 'M780 0H1000V400H780Z');
    if (id === 'mercedes')
      for (let i = 0; i < 32; i++)
        emblem(c, id, 82 + (i % 8) * 47, 77 + Math.floor(i / 8) * 35, 37, 19, '#9babb742');
    shape(c, black, 'M0 277Q638 153 1000 302V400H0Z');
    shape(c, accent, 'M0 267Q638 143 1000 292V300Q638 157 0 275Z');
    const logoInk = id === 'haas' || id === 'racingbulls' || (id === 'cadillac' && mirrored) ? black : white;
    const bull = id === 'redbull' || id === 'racingbulls';
    if (bull) emblem(c, id, 628, 118, 335, 143, white);
    else if (['audi', 'haas', 'cadillac', 'alpine', 'aston', 'williams', 'mercedes'].includes(id))
      emblem(c, id, 604, 116, 173, 88, id === 'audi' ? accent : logoInk);
    else {
      const g = c.createLinearGradient(380, 90, 480, 165);
      g.addColorStop(0, '#4685ff');
      g.addColorStop(0.46, '#f95841');
      g.addColorStop(0.7, '#ffca28');
      g.addColorStop(1, '#44cf8e');
      c.fillStyle = g;
      c.fill(new Path2D('M436 71Q440 112 491 125Q443 130 436 177Q426 135 383 125Q428 111 436 71'));
    }
    if (id !== 'audi' && id !== 'haas' && id !== 'cadillac') {
      text(
        c,
        engine,
        id === 'mclaren' ? 625 : 600,
        id === 'mclaren' ? 129 : 196,
        241,
        id === 'mclaren' ? 54 : 35,
        bull ? '#ff2232' : logoInk
      );
    }
    text(c, number, 270, 115, 111, 71, id === 'mercedes' || id === 'racingbulls' ? accent : logoInk, true);
    text(c, partner, 848, 179, 128, 17, id === 'audi' ? black : logoInk);
    return;
  }
  if (key === 'nose') {
    fill(black);
    shape(c, base, 'M0 74L1000 117V283L0 327Z');
    shape(c, contrast, 'M0 74L1000 115L994 153L0 92Z M0 328L1000 285L994 248L0 310Z');
    shape(c, accent, 'M0 92L1000 146L999 153L0 98Z M0 310L1000 255L999 249L0 304Z');
    if (id === 'redbull' || id === 'racingbulls')
      shape(c, id === 'redbull' ? accent : '#ff6025', 'M0 73L133 88L211 201L133 314L0 327Z');
    if (id === 'cadillac') shape(c, contrast, 'M0 75L1000 116V200H0Z');
    if (id === 'alpine') shape(c, accent, 'M0 75L1000 116L770 177L0 99Z M0 325L1000 285L770 222L0 302Z');
    if (id === 'williams') shape(c, white, 'M0 86L225 104L55 187L224 295L0 315Z');
    if (id === 'haas') shape(c, accent, 'M0 80L158 95L303 186L111 124Z M0 322L152 304L303 213L111 277Z');
    if (id === 'mercedes') shape(c, black, 'M0 116L1000 139L1000 167L0 149Z M0 280L1000 260L1000 231L0 248Z');
    const sideInk = ['mercedes', 'haas', 'audi', 'mclaren', 'racingbulls'].includes(id) ? white : ink;
    c.save();
    c.translate(354, 123);
    c.rotate(Math.PI);
    text(c, front, 0, 0, 227, 24, id === 'cadillac' ? black : sideInk);
    c.restore();
    text(c, front, 354, 279, 227, 24, sideInk);
    if (id === 'cadillac') shape(c, black, 'M75 132H960V250H75Z');
    c.translate(0, 200);
    c.rotate(Math.PI / 2);
    emblem(c, id, 0, -89, 125, 64, ink);
    // Homologation plate and two fine inspection marks on the spine.
    c.fillStyle = ink;
    c.fillRect(-28, -180, 56, 17);
    text(c, 'FIA', 0, -171, 37, 11, ink === black ? white : black, true);
    for (const a of [-1, 1]) {
      disc(c, a * 49, -468, 7, ink);
      disc(c, a * 49, -468, 4, base);
      c.fillStyle = ink;
      c.fillRect(a * 42 - 1, -795, 2, 38);
    }
    text(c, pod, 0, -268, 123, 36, ink);
    text(c, partner, 0, -385, 122, 22, ink);
    text(c, number, 0, -564, 91, 74, ink, true);
    text(c, end, 0, -719, 98, 27, ink);
    emblem(c, id, 0, -895, 103, 54, ink);
    return;
  }
  if (key === 'wing' || key === 'trailing') {
    fill(band);
    c.fillStyle = black;
    c.fillRect(0, 0, 1000, 195);
    if (id === 'alpine' || id === 'racingbulls' || id === 'haas') {
      c.fillStyle = id === 'alpine' ? accent : white;
      c.fillRect(0, 0, 1000, 195);
    }
    const rearInk =
      id === 'alpine' ? '#004f9d' : id === 'racingbulls' ? contrast : id === 'haas' ? black : white;
    if (id === 'audi') emblem(c, id, 500, 97, 528, 144, white);
    else text(c, rear, 500, 99, 779, 115, rearInk, id === 'mclaren' || id === 'haas' || id === 'racingbulls');
    if (id === 'audi') text(c, 'Revolut', 500, 297, 490, 87, black);
    else text(c, pod, 500, 289, 573, 72, bandInk, true);
    c.fillStyle = accent;
    c.fillRect(0, 379, 1000, 9);
    return;
  }
  if (key === 'front') {
    fill(black);
    shape(c, band, 'M0 53Q496 172 1000 53V285Q485 211 0 285Z');
    shape(c, accent, 'M0 262Q455 201 1000 262V275Q500 212 0 275Z');
    for (const x of [234, 766]) {
      text(c, front, x, 178, 257, 68, bandInk);
      text(c, partner, x, 330, 282, 41, white, true);
    }
    return;
  }
  if (key.startsWith('rear') || key.startsWith('end')) {
    const aft = key.startsWith('rear');
    fill(black);
    shape(c, band, aft ? 'M0 0H1000V128L0 197Z' : 'M0 0H1000V312L0 243Z');
    text(c, end, 500, aft ? 85 : 150, 736, aft ? 55 : 82, bandInk, true);
    if (aft) {
      text(c, partner, 500, 218, 602, 31, white);
      for (let i = 0; i < 9; i++) {
        c.save();
        c.translate(88 * i, 0);
        shape(c, '#ffffff11', 'M0 397L232 277L266 277L85 397Z');
        c.restore();
      }
      emblem(c, id, 510, 328, 385, 75, white);
    } else text(c, front, 500, 346, 512, 43, white);
    return;
  }
  if (key === 'brand') {
    fill(['mercedes', 'cadillac', 'audi', 'mclaren'].includes(id) ? black : base);
    text(c, partner, 500, 202, 866, 184, ['haas', 'racingbulls'].includes(id) ? black : white);
    return;
  }
  if (key === 'brow' || key === 'floor') {
    fill(black);
    text(c, key === 'floor' ? end : partner, 500, 200, 761, 135, white);
    return;
  }
  if (key === 'halo2' || key === 'mirror') {
    fill(band);
    text(c, key === 'mirror' ? front : partner, 500, 200, 815, 195, bandInk);
  }
}

// Retain the actual materials used by the articulated rig. Detached sections
// and pit spares share those references, including the abrasion shader.
export class TeamPaint {
  private solids = new Set<Surface>();
  private maps = new Map<
    string,
    { original: T.Texture; materials: Set<Surface>; artwork?: T.CanvasTexture }
  >();
  private last = '';
  constructor(root: T.Object3D) {
    root.traverse((obj) => {
      if (!(obj instanceof T.Mesh) || !obj.material) return;
      const mat = obj.material as Surface;
      const key = paintKey(mat);
      if (key === 'paint') this.solids.add(mat);
      if (!mat.map || !key || !panels.has(key)) return;
      if (!this.maps.has(key)) this.maps.set(key, { original: mat.map, materials: new Set() });
      this.maps.get(key)!.materials.add(mat);
    });
  }
  apply(settings: CustomLiverySettings) {
    const stamp = settings.teamId + '-' + settings.driverNumber;
    if (stamp === this.last) return;
    const sameTeam = this.last.split('-')[0] === settings.teamId;
    this.last = stamp;
    for (const mat of this.solids) mat.color.set(settings.primaryColor);
    for (const [key, entry] of this.maps) {
      const numbered = key === 'nose' || key.startsWith('engine');
      if (sameTeam && !numbered) continue;
      let map = entry.original;
      if (settings.teamId !== 'ferrari' || (numbered && settings.driverNumber !== '16')) {
        if (!entry.artwork) {
          const canvas = document.createElement('canvas');
          const image = map.image as HTMLImageElement;
          const scale = Math.min(1, (numbered || key.startsWith('pod') ? 1536 : 1024) / image.width);
          canvas.width = Math.round(image.width * scale);
          canvas.height = Math.round(image.height * scale);
          const tex = (entry.artwork = new T.CanvasTexture(canvas));
          tex.flipY = map.flipY;
          tex.colorSpace = map.colorSpace;
          tex.wrapS = map.wrapS;
          tex.wrapT = map.wrapT;
          tex.anisotropy = 4;
        }
        const canvas = entry.artwork.image as HTMLCanvasElement;
        const ctx = canvas.getContext('2d')!;
        ctx.save();
        ctx.scale(canvas.width / 1000, canvas.height / 400);
        printPanel(ctx, key, settings, map.image as CanvasImageSource);
        ctx.restore();
        map = entry.artwork;
        map.needsUpdate = true;
      }
      for (const mat of entry.materials) mat.map = map;
    }
  }
  dispose() {
    for (const entry of this.maps.values()) {
      for (const mat of entry.materials) mat.map = entry.original;
      entry.artwork?.dispose();
    }
    this.maps.clear();
    this.solids.clear();
  }
}
