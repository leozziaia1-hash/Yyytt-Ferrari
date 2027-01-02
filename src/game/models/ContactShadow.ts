import * as Monaco from '../circuits/monaco/MonacoLayout';
import * as T from 'three';
import type { BarcelonaRunoff } from '../circuits/barcelona/BarcelonaRunoff';
import { projectTrack, kerbs, gravelAt, runOffWidth, pitApron } from '../circuits/barcelona/BarcelonaLayout';
const inverse = new T.Quaternion(),
  heading = new T.Quaternion(),
  yAxis = new T.Vector3(0, 1, 0);

// The contact patch is a small terrain mesh. Remove the entire body transform
// first: cancelling pitch and roll separately rotates the shadow on banked exits.
export function anchorShadow(
  car: T.Group,
  shadow: T.Mesh,
  yaw: number,
  runoff?: BarcelonaRunoff,
  near = true,
  monaco = false
) {
  const pos = car.position;
  const center = monaco ? Monaco.projectTrack(pos.x,pos.z) : runoff ? projectTrack(pos.x, pos.z) : null;
  const floor = center?.y ?? 0;
  inverse.copy(car.quaternion).invert();
  shadow.position.set(0, floor + 0.015 - pos.y, 0).applyQuaternion(inverse);
  shadow.quaternion.copy(inverse).multiply(heading.setFromAxisAngle(yAxis, yaw));
  const attr = shadow.geometry.attributes.position;
  if (!center && !shadow.userData.shaped) return;
  const sin = Math.sin(yaw),
    cos = Math.cos(yaw);
  const contour = near && center && Math.abs(center.lateral) > center.halfWidth - 3.5;
  for (let i = 0; i < attr.count; i++) {
    const x = attr.getX(i),
      z = attr.getZ(i);
    const dx = x * cos + z * sin,
      dz = z * cos - x * sin;
    let h = center ? center.slope * (dx * center.dx + dz * center.dz) : 0;
    if (contour && runoff) {
      const wx = pos.x + dx,
        wz = pos.z + dz,
        p = projectTrack(wx, wz);
      const side = Math.sign(p.lateral),
        d = Math.abs(p.lateral) - p.halfWidth;
      h = T.MathUtils.clamp(p.y - floor, h - 0.09, h + 0.09);
      if (d > 0 && d <= 1.4 && kerbs.some(([k, a, b]) => side === k && p.s >= a && p.s < b)) {
        h += 0.008 + 0.058 * Math.max(0, Math.min(d / 0.95, (1.4 - d) / 0.45));
      }
      if (d > runOffWidth(p.s, side) && gravelAt(p.s, side) && !pitApron(p.s, side)) {
        h += runoff.bed.heightAt(wx, wz) + 0.009;
      }
    }
    attr.setY(i, h);
  }
  attr.needsUpdate = true;
  shadow.userData.shaped = !!center;
}
