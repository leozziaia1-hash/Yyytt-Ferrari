import { MathUtils, type PerspectiveCamera, Vector3 } from 'three';
import { projectTrack, sampleTrack, TUNNEL_START, TUNNEL_END } from './MonacoLayout';

const target = new Vector3();

// Keep the eye on the car side of the fence. Slide along the normal instead
// of reducing the camera distance on the steep section below Mirabeau.
export function streetCamera(camera: PerspectiveCamera, car: Vector3) {
  const eye = camera.position;
  const p = projectTrack(eye.x, eye.z);
  const margin = p.halfWidth - 0.56;
  const shade =
    MathUtils.smootherstep(p.s, TUNNEL_START - 32, TUNNEL_START - 2) *
    (1 - MathUtils.smootherstep(p.s, TUNNEL_END + 2, TUNNEL_END + 32));
  const tooWide = Math.abs(p.d) > margin && p.distance < 19 && Math.abs(projectTrack(car.x, car.z).d) < 8;
  const roof = MathUtils.lerp(9, 3.8, shade);
  if (!tooWide && (!shade || eye.y <= roof)) return;
  camera
    .getWorldDirection(target)
    .multiplyScalar(eye.distanceTo(car) + 3.5)
    .add(eye);
  if (tooWide) {
    const shift = p.d - MathUtils.clamp(p.d, -margin, margin);
    eye.x += shift * p.dz;
    eye.z -= shift * p.dx;
  }
  if (shade) eye.y = Math.min(eye.y, roof);
  camera.lookAt(target);
}

// The elevated orbit rig otherwise flies through the hotel above the tunnel.
// Keep the original rig moving in the background, and blend into a low
// tracking shot far enough ahead of the lintel for both eyes and target.
export function portalCamera(camera: PerspectiveCamera, car: Vector3, s: number) {
  const weight =
    MathUtils.smootherstep(s, TUNNEL_START - 100, TUNNEL_START - 28) *
    (1 - MathUtils.smootherstep(s, TUNNEL_END + 60, TUNNEL_END + 135));
  if (!weight) return;
  const p = sampleTrack(s - 11),
    q = sampleTrack(s + 3);
  const eye = camera.position;
  camera.getWorldDirection(target).multiplyScalar(eye.distanceTo(car)).add(eye);
  eye.x = MathUtils.lerp(eye.x, p.x - 1.6 * p.dz, weight);
  eye.y = MathUtils.lerp(eye.y, p.y + 4.22, weight);
  eye.z = MathUtils.lerp(eye.z, p.z + 1.6 * p.dx, weight);
  target.x = MathUtils.lerp(target.x, q.x + (car.x - q.x) * 0.66, weight);
  target.y = MathUtils.lerp(target.y, car.y + 0.51, weight);
  target.z = MathUtils.lerp(target.z, q.z + (car.z - q.z) * 0.66, weight);
  camera.lookAt(target);
}
export function tunnelShade(s: number) {
  return (
    MathUtils.smootherstep(s, TUNNEL_START - 16, TUNNEL_START + 14) *
    (1 - MathUtils.smootherstep(s, TUNNEL_END - 25, TUNNEL_END + 3))
  );
}
