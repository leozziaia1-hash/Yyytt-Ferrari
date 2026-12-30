import * as THREE from 'three';
import type { GameTelemetry } from '../../RacingGameEngine';
import { LAP_LENGTH, sampleTrack } from './BarcelonaLayout';

type Status = Pick<
  GameTelemetry,
  'pitPhase' | 'isGreenLightExit' | 'isBoxRequested' | 'isPreparedPitStop' | 'isTotaled'
>;
export function pitSignal(data: Status) {
  if (data.isTotaled) return 'STOP';
  if (data.isGreenLightExit || data.pitPhase === 'released' || data.pitPhase === 'exit_autopilot')
    return 'GO';
  if (data.pitPhase === 'entry_autopilot') return 'BOX';
  if (data.pitPhase !== 'none') return 'STOP';
  return data.isBoxRequested || data.isPreparedPitStop ? 'BOX' : '16';
}

/** The gantry and three monitors share a small dynamic texture. The 2K
 * workshop atlas never needs to be re-uploaded when telemetry changes. */
export function buildPitDisplay(group: THREE.Group) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const c = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  const positions: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  function panel(
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    angle: number,
    u: number,
    v: number,
    w: number,
    h: number
  ) {
    const base = positions.length / 3;
    for (const j of [-1, 1])
      for (const i of [-1, 1]) {
        positions.push(
          x + Math.cos(angle) * i * width * 0.5,
          y + j * height * 0.5,
          z - Math.sin(angle) * i * width * 0.5
        );
        uv.push((u + (i > 0 ? w - 1 : 1)) / 512, 1 - (v + (j > 0 ? 1 : h - 1)) / 256);
      }
    indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  }
  panel(-22, 2.103, -87.409, 2.42, 1.412, Math.PI, 0, 0, 256, 144);
  for (const d of [-1, 1]) {
    panel(-22 + d * 6.49, 1.97, -102.28, 2.27, 1.24, (-d * Math.PI) / 2, 256, 0, 256, 144);
  }
  panel(-22, 4.59, -111.471, 2.47, 0.551, Math.PI, 0, 144, 512, 112);
  panel(-19.52, 4.59, -110.46, 1.96, 0.551, Math.PI / 2, 0, 144, 512, 112);
  panel(-19.776, 4.59, -110.46, 1.96, 0.551, -Math.PI / 2, 0, 144, 512, 112);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
  mesh.name = 'Box 16 · telemetria';
  group.add(mesh);

  const path = new Path2D();
  const mapX = (x: number) => 19 + (x + 365) * 0.149;
  const mapY = (z: number) => 33 + (z + 651) * 0.091;
  for (let i = 0; i < 500; i++) {
    const p = sampleTrack((LAP_LENGTH * i) / 500);
    path.lineTo(mapX(p.x), mapY(p.z));
  }
  path.closePath();

  const white = '#eef7f9',
    gray = '#9eaeb9',
    black = '#0c1015',
    red = '#f41022';
  function rect(x: number, y: number, w: number, h: number, col: string) {
    c.fillStyle = col;
    c.fillRect(x, y, w, h);
  }
  function text(value: string, x: number, y: number, sz: number, w: number, col = white) {
    c.font = '900 ' + sz + 'px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = col;
    c.fillText(value, x, y, w);
  }
  function draw(d?: GameTelemetry) {
    rect(0, 0, 512, 256, black);
    rect(0, 0, 512, 22, '#1c2734');
    rect(0, 0, 9, 22, red);
    text('BARCELONA   /   GPS', 100, 12, 14, 177);
    text('L' + (d?.lapCount ?? 1), 228, 12, 13, 40, '#6cf1d4');
    c.lineWidth = 3;
    c.strokeStyle = '#e6edf2';
    c.stroke(path);
    if (d) {
      const x = mapX(d.carX),
        y = mapY(d.carZ);
      c.beginPath();
      c.arc(x, y, 5.4, 0, 2 * Math.PI);
      c.fillStyle = red;
      c.fill();
      c.strokeStyle = white;
      c.lineWidth = 1.3;
      c.stroke();
    }
    text('WEAR   /   ' + (d?.tireCompound ?? 'SOFT').toUpperCase(), 383, 12, 14, 231);
    for (let j = 0; j < 4; j++) {
      const x = 265 + (j % 2) * 124,
        y = 41 + Math.floor(j / 2) * 41;
      const worn = d?.tireWear[j] ?? 0;
      const puncture = d?.isPunctured[j];
      const color = puncture || worn > 85 ? '#ff3e42' : worn > 50 ? '#ffbd30' : '#65efad';
      text(['FL', 'FR', 'RL', 'RR'][j], x + 13, y, 16, 30, gray);
      text(puncture ? 'PIT' : Math.round(worn) + '%', x + 74, y, 18, 59, color);
      rect(x, y + 13, 108, 5, '#424e55');
      rect(x, y + 13, 108 * (1 - Math.min(1, worn / 100)), 5, color);
    }
    text((d?.engineTemp ?? 0) + ' °C     ' + (d?.rpm ?? 0) + ' RPM', 384, 123, 15, 234);
    const state = d ? pitSignal(d) : '16';
    const col = state === 'GO' ? '#04eb7e' : state === 'BOX' ? '#ffc027' : red;
    rect(4, 148, 174, 104, col);
    if (state === 'GO' || state === 'BOX') text(state, 91, 205, 76, 151, black);
    else text(state, 91, 205, 76, 151);
    if (d && state === 'STOP' && !d.isTotaled) {
      const seconds = Math.max(0, d.pitTotalTime - d.pitTimeRemaining);
      text(seconds.toFixed(2) + ' s', 342, 195, 54, 257);
      rect(202, 235, 279, 7, '#3b434e');
      rect(202, 235, 279 * Math.min(1, seconds / Math.max(0.1, d.pitTotalTime)), 7, red);
    } else {
      text('SCUDERIA  FERRARI', 343, 181, 29, 292);
      text(
        (d?.speedKmh ?? 0) + ' KM/H    ' + (d?.tireCompound ?? 'SOFT').toUpperCase(),
        343,
        225,
        24,
        276,
        gray
      );
    }
    texture.needsUpdate = true;
  }
  draw();
  let previous = '',
    last = -1000;
  return (data: GameTelemetry) => {
    const signal = pitSignal(data);
    const now = performance.now();
    if (
      signal === previous &&
      now - last < (Math.abs(data.carX + 22) < 72 && Math.abs(data.carZ + 110) < 55 ? 100 : 1000)
    )
      return;
    draw(data);
    last = now;
    previous = signal;
  };
}
