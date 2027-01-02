import * as T from 'three';
import type { DriverLeaderboardEntry } from '../career/CareerTypes';

export const GRID_SECONDS = 5.6;
export const CEREMONY_SECONDS = 10.2;

// Frame the actual cars, including the compact grid on Circuit 1. Start
// above the final row and descend along the centre to a low shot of pole.
export class GridFlyover {
  readonly camera = new T.PerspectiveCamera(48, 1, 0.12, 3500);
  private centre = new T.Vector3();
  private forward = new T.Vector3();
  private across = new T.Vector3();
  private length = 0;
  private pole = new T.Vector3();
  private target = new T.Vector3();

  constructor(first: T.Vector3Like, yaw: number, others: T.Vector3Like[]) {
    this.pole.copy(first);
    this.forward.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.across.set(-this.forward.z, 0, this.forward.x);
    this.centre.copy(first);
    const delta = new T.Vector3();
    let min = 0,
      max = 0;
    for (const pos of others) {
      delta.subVectors(pos, first);
      this.length = Math.max(this.length, -delta.dot(this.forward));
      const d = delta.dot(this.across);
      min = Math.min(min, d);
      max = Math.max(max, d);
    }
    this.centre.addScaledVector(this.across, (min + max) * 0.5);
  }
  sample(seconds: number, aspect: number) {
    const t = T.MathUtils.clamp(seconds / GRID_SECONDS, 0, 1);
    const scan = T.MathUtils.smootherstep(t, 0, 0.94);
    const finish = T.MathUtils.smootherstep(t, 0.62, 1);
    const cam = this.camera;
    cam.aspect = aspect;
    cam.fov = 52 - 12 * finish;
    cam.updateProjectionMatrix();
    // Keep both rows in shot on narrow displays.
    const extra = Math.max(0, 1 / aspect - 1) * 12;
    const h = T.MathUtils.lerp(Math.max(19, this.length * 1.18) + extra, 3.15 + extra * 0.14, scan);
    const along = T.MathUtils.lerp(-this.length - 11, -9, scan);
    cam.position
      .copy(this.centre)
      .addScaledVector(this.forward, along)
      .addScaledVector(this.across, 1.9 * Math.sin(t * Math.PI));
    cam.position.y += h;
    this.target
      .copy(this.centre)
      .addScaledVector(this.forward, -this.length * 0.59 * (1 - scan))
      .lerp(this.pole, finish);
    cam.lookAt(this.target);
    return cam;
  }
}

// Classification already includes adjusted times, penalties and laps down.
export function podiumOrder(rows: readonly DriverLeaderboardEntry[]) {
  return rows
    .filter((r) => r.isFinished && !r.retired && !r.disqualified)
    .sort((a, b) => a.position - b.position)
    .slice(0, 3);
}
