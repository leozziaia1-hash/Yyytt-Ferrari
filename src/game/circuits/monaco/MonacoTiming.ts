import * as T from 'three';
import type { GameTelemetry } from '../../RacingGameEngine';
import { Ribbon, Structure } from '../barcelona/BarcelonaGeometry';
import { pitSignal } from '../barcelona/BarcelonaPitDisplay';

function lapTime(seconds: number) {
  const tenths = Math.floor(seconds * 10);
  const m = Math.floor(tenths / 600),
    s = Math.floor(tenths / 10) % 60;
  return m + ':' + String(s).padStart(2, '0') + '.' + (tenths % 10);
}
export function displayMessages(t: GameTelemetry) {
  const driver = t.careerLeaderboard?.find((entry) => entry.isPlayer);
  const position = driver ? 'P' + String(driver.position).padStart(2, '0') : 'MONACO';
  const signal = pitSignal(t);
  const session = t.safety?.phase;
  const finish =
    session === 'in'
      ? 'SC   IN THIS LAP'
      : session === 'train' || session === 'deploy'
        ? 'SAFETY CAR'
        : session === 'green'
          ? 'GREEN FLAG'
          : position + '   L' + t.lapCount + '   ' + lapTime(t.lapTime);
  const pit =
    signal === '16'
      ? 'PIT   ' + (driver?.driverCode ?? 'MONACO')
      : signal + '   ' + t.nextPitTireCompound.toUpperCase();
  return { finish, pit, signal, session };
}

// One small dynamic atlas for the line and the player's bay. No per-frame
// texture refresh, and no canvas upload while the boulevard is out of sight.
export function buildTiming(group: T.Group) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const c = canvas.getContext('2d')!;
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.generateMipmaps = false;
  map.minFilter = T.LinearFilter;
  const panels = new Ribbon(
    new T.MeshBasicMaterial({ map, toneMapped: false, side: T.DoubleSide }),
    'Chronométrage · ligne et stands'
  );
  const frame = new Structure();
  for (const [x, z, width, base, h, row] of [
    [-0.58, -130, 7.23, 4.59, 0.88, 0],
    [-22.4, -115.64, 4.4, 2.7, 0.58, 1],
  ]) {
    const pos = (u: number, v: number) =>
      new T.Vector3(x - u * width * row, base + v * h, z + u * width * (1 - row));
    const centre = pos(0, 0.5);
    centre.x += 0.1 * (1 - row);
    centre.z -= 0.1 * row;
    frame.box(centre, 0.153, h + 0.09, width + 0.13, row * Math.PI * 0.5, 0x211f20);
    panels.quad(
      pos(-0.5, 0),
      pos(-0.5, 1),
      pos(0.5, 0),
      pos(0.5, 1),
      0xffffff,
      0.002,
      0.998,
      0.505 - row * 0.5,
      0.995 - row * 0.5
    );
  }
  frame.flush(group, 'Chronométrage · châssis');
  panels.flush(group);
  let previous = '';
  const line = (i: number, txt: string, col: string) => {
    c.fillStyle = '#0a0c10';
    c.fillRect(0, i * 64, 512, 64);
    c.font = '900 48px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = col;
    c.fillText(txt, 256, 64 * i + 34, 481);
    c.fillStyle = '#0003';
    for (let j = 1; j < 64; j += 3) c.fillRect(0, i * 64 + j, 512, 1);
  };
  line(0, 'GRAND PRIX DE MONACO', '#ffffff');
  line(1, 'PIT   MONACO', '#ffffff');
  return (t: GameTelemetry) => {
    if (t.carX < -240 || t.carX > 175 || t.carZ > 0) return;
    const { finish, pit, signal, session } = displayMessages(t);
    const id = finish + '|' + pit;
    if (id === previous) return;
    previous = id;
    line(0, finish, session === 'green' ? '#38f886' : session ? '#ffd038' : '#fff3df');
    line(
      1,
      pit,
      signal === 'GO' ? '#38f886' : signal === 'STOP' ? '#ff3c31' : signal === 'BOX' ? '#ffce21' : '#f3fcff'
    );
    map.needsUpdate = true;
  };
}
