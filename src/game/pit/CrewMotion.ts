import * as THREE from 'three';
import { body } from './CrewAnatomy';
import { curlFingers, type BuiltMechanicRig } from './CrewModelRigFactory';
import { solveAnalyticalTwoBoneArm } from './PitBoxLayoutMath';
import { gunPhase } from './PitCrewChoreographyMath';
import type { ArmIKJoints, LegJoints } from './PitStopManager';

const { clamp, smoothstep, smootherstep, lerp } = THREE.MathUtils;
const { sin, cos, atan2, PI } = Math;
const down = new THREE.Vector3(0, -1, 0);
const up = new THREE.Vector3(0, 1, 0);
const origin = new THREE.Vector3(),
  pole = new THREE.Vector3(),
  axis = new THREE.Vector3();
const upper = new THREE.Quaternion(),
  lower = new THREE.Quaternion(),
  inv = new THREE.Quaternion();
const toe = new THREE.Quaternion(),
  euler = new THREE.Euler();

function solveChain(start: THREE.Vector3, end: THREE.Vector3, l1: number, l2: number) {
  const { upperDir: a, forearmDir: b } = solveAnalyticalTwoBoneArm(start, end, pole, l1, l2);
  upper.setFromUnitVectors(down, axis.set(a.x, a.y, a.z));
  lower.setFromUnitVectors(down, axis.set(b.x, b.y, b.z));
}

// A planted boot stays in world space until the weight transfers. Only
// the swinging boot follows the predicted landing position.
class FootContact {
  readonly anchor = new THREE.Vector3();
  readonly launch = new THREE.Vector3();
  readonly landing = new THREE.Vector3();
  readonly desired = new THREE.Vector3();
  readonly local = new THREE.Vector3();
  progress = 1;
  stride = 0;
  roll = 0;
  duration = 0.2;
  constructor(readonly sign: number) {}
  step(velocity: THREE.Vector3, speed: number) {
    this.launch.copy(this.anchor);
    this.duration = clamp(0.24 - 0.026 * speed, 0.112, 0.235);
    this.landing
      .copy(this.desired)
      .addScaledVector(velocity, Math.min(0.31 / Math.max(0.1, speed), this.duration * 1.1));
    this.stride = clamp(this.launch.distanceTo(this.landing) * 1.6, 0.24, 1);
    this.progress = 0;
  }
  advance(dt: number, root: THREE.Group, yaw: number) {
    this.progress = Math.min(1, this.progress + dt / this.duration);
    const t = this.progress;
    const wave = sin(PI * t);
    if (t < 1 || this.stride > 0) {
      this.anchor.lerpVectors(this.launch, this.landing, smootherstep(t, 0, 1));
      this.anchor.y += this.stride * 0.115 * wave * wave;
      this.roll = this.stride * wave * (0.51 - 0.86 * t);
      if (t === 1) this.stride = 0;
    }
    this.local.copy(this.anchor).sub(root.position).applyAxisAngle(up, -yaw);
    // Keep an emergency running stride within leg reach when a mechanic
    // has to sprint across the pit lane or the game skips frames.
    const d = Math.hypot(this.local.x - this.sign * body.hipX, this.local.z);
    if (d > 0.41) {
      this.local.x = this.sign * body.hipX + ((this.local.x - this.sign * body.hipX) * 0.41) / d;
      this.local.z *= 0.41 / d;
    }
    // A lateral retreat opens the stance before the trailing foot closes.
    this.local.x = this.sign * Math.max(0.092, this.local.x * this.sign);
  }
  pose(leg: LegJoints, pelvis: THREE.Vector3, drop: number) {
    origin.copy(leg.hip.position).add(pelvis);
    pole.set(this.sign * (0.19 + drop * 1.32), 0, 1);
    solveChain(origin, this.local, leg.l1, leg.l2);
    leg.hip.quaternion.copy(upper);
    leg.knee.quaternion.copy(upper).invert().multiply(lower);
    toe.setFromEuler(euler.set(this.roll, this.sign * (0.12 + drop * 0.29), 0, 'YXZ'));
    leg.ankle.quaternion.copy(lower).invert().multiply(toe);
  }
}

class HandContact {
  point = new THREE.Vector3();
  reach = new THREE.Quaternion();
  flex = new THREE.Quaternion();
  wrist = new THREE.Quaternion();
  grip = 0.22;
  trackingTime = 0;
  constructor(
    readonly arm: ArmIKJoints,
    readonly sign: number
  ) {
    this.reach.copy(arm.shoulder.quaternion);
    this.flex.copy(arm.elbow.quaternion);
  }
  sample(root: THREE.Group, yaw: number) {
    this.point.copy(this.arm.target).sub(root.position).applyAxisAngle(up, -yaw);
  }
  pose(rig: BuiltMechanicRig, dt: number, walk: number, impact: number) {
    const { arm, point, sign } = this;
    const { torsoGroup: chest, pelvisGroup: hips } = rig;
    const gun = !!rig.toolMesh;
    const signal = gun && sign === 1 && point.y > 1.38;
    let grip = 0.21;
    if (arm.tracking) {
      origin
        .copy(arm.shoulder.position)
        .applyQuaternion(chest.quaternion)
        .add(chest.position)
        .add(hips.position);
      const high = smoothstep(point.y - origin.y, -0.12, 0.32);
      pole.set(sign * (0.62 + high * 0.46), -0.58, -0.66 + high * 0.8);
      solveChain(origin, point, arm.l1, arm.l2);
      this.trackingTime += dt;
      // Blend into a new reach, then pin to the handle without filter lag.
      const k = smoothstep(this.trackingTime, 0, 0.112);
      this.reach.slerp(inv.copy(chest.quaternion).invert().multiply(upper), k);
      this.flex.slerp(inv.copy(upper).invert().multiply(lower), k);
      const tyre = rig.role.startsWith('tyre_');
      const support = rig.role.startsWith('side_stab');
      grip = signal ? 0.04 : gun ? 0.91 : support ? 0.1 : tyre ? 0.55 : 0.78;
      const twist = signal ? -0.6 : gun ? (sign === 1 ? 1.12 : 0.17) : support ? 1.22 : tyre ? 0.62 : 0.35;
      this.wrist.slerp(
        inv.setFromEuler(euler.set(-0.12 + impact, sign * twist, -0.08 * sign, 'YXZ')),
        1 - Math.exp(-26 * dt)
      );
    } else {
      this.trackingTime = 0;
      const k = 1 - Math.exp(-13 * dt);
      this.reach.slerp(inv.setFromEuler(euler.set(0.13 + sign * walk, 0, sign * 0.138)), k);
      this.flex.slerp(inv.setFromEuler(euler.set(-0.49 - Math.abs(walk) * 0.68, 0, 0)), k);
      this.wrist.slerp(inv.identity(), k);
    }
    arm.shoulder.quaternion.copy(this.reach);
    arm.elbow.quaternion.copy(this.flex);
    arm.hand.quaternion.copy(this.wrist);
    this.grip = lerp(this.grip, grip, 1 - Math.exp(-25 * dt));
    curlFingers(rig, arm.isRight ? 1 : 0, this.grip);
  }
}

// Small, deliberately asynchronous checks down the pit lane. This also
// runs in the neighbouring stalls while the car is elsewhere on track.
export function animateStandby(rig: BuiltMechanicRig, t: number, crouched: boolean) {
  const breath = sin(t * 2.7 + 0.17 * sin(t * 1.3));
  const check = smootherstep(sin(t * 0.83), 0.2, 0.92);
  rig.torsoGroup.rotation.set(
    (crouched ? 0.39 : 0.049) + 0.012 * breath,
    0.043 * sin(0.98 * t),
    0.013 * sin(t * 0.9)
  );
  rig.headGroup.rotation.set(
    (crouched ? -0.06 : 0.055) + 0.048 * sin(1.72 * t),
    check * 0.46 * cos(0.38 * t) + 0.06 * sin(1.82 * t),
    -0.039 * check
  );
  if (!rig.toolMesh) {
    rig.leftArmIK.shoulder.rotation.x = 0.11 + 0.036 * breath;
    if (rig.role !== 'lollipop') rig.rightArmIK.shoulder.rotation.x = 0.105 + 0.042 * sin(t * 1.1);
  }
}

export class CrewMotion {
  private leftFoot = new FootContact(1);
  private rightFoot = new FootContact(-1);
  private left: HandContact;
  private right: HandContact;
  private last = new THREE.Vector3();
  private velocity = new THREE.Vector3();
  private centre = new THREE.Vector3();
  private wasMoving = false;
  private next = 1;
  private drop = 0;
  private bend = 0;
  private twist = 0;
  private nod = 0;
  private gaze = 0;
  private shift = 0;
  private fore = 0;
  private rawY: number = body.pelvis;
  private rawTorso = new THREE.Quaternion();
  private rawHead = new THREE.Quaternion();
  constructor(
    private rig: BuiltMechanicRig,
    private seed: number
  ) {
    this.left = new HandContact(rig.leftArmIK, 1);
    this.right = new HandContact(rig.rightArmIK, -1);
    this.next = seed % 2 === 0 ? 1 : -1;
  }

  // Restore the authored keys before sampling the next frame, keeping the
  // additive breathing, recoil and weight transfer out of the input pose.
  begin() {
    const r = this.rig;
    r.leftArmIK.tracking = r.rightArmIK.tracking = false;
    if (this.wasMoving) {
      r.pelvisGroup.position.set(0, this.rawY, 0);
      r.torsoGroup.quaternion.copy(this.rawTorso);
      r.headGroup.quaternion.copy(this.rawHead);
    }
  }

  // Standby guns and jack handles are part of the rig. Read the actual
  // markers so a scan down the lane never unseats a hand from its grip.
  hold(root: THREE.Group, left: THREE.Object3D, right: THREE.Object3D, dt: number) {
    for (const hand of [this.left, this.right]) {
      const marker = hand.sign > 0 ? left : right;
      marker.getWorldPosition(hand.arm.target);
      hand.arm.tracking = true;
      hand.sample(root, root.rotation.y);
      hand.trackingTime = 0.12;
      hand.pose(this.rig, dt, 0, 0);
    }
  }

  idle(time: number) {
    this.wasMoving = false;
    animateStandby(this.rig, time + this.seed * 2.39, false);
  }

  update(root: THREE.Group, dt: number, time: number, wheelClock: number, prepared: boolean) {
    const r = this.rig,
      hips = r.pelvisGroup,
      chest = r.torsoGroup,
      neck = r.headGroup;
    const yaw = root.rotation.y,
      t = time + this.seed * 2.39;
    const reset = !this.wasMoving || root.position.distanceToSquared(this.last) > 1.5;
    this.wasMoving = true;
    this.rawY = hips.position.y;
    this.rawTorso.copy(chest.quaternion);
    this.rawHead.copy(neck.quaternion);
    const bodyBlend = reset ? 1 : 1 - Math.exp(-18 * dt);
    const soft = reset ? 1 : 1 - Math.exp(-12 * dt);
    axis
      .copy(root.position)
      .sub(this.last)
      .multiplyScalar(reset ? 0 : 1 / Math.max(dt, 0.001))
      .clampLength(0, 6);
    this.velocity.lerp(axis, reset ? 1 : 1 - Math.exp(-26 * dt));
    this.last.copy(root.position);
    const speed = this.velocity.length(),
      run = smoothstep(speed, 0.18, 4.7);
    this.left.sample(root, yaw);
    this.right.sample(root, yaw);
    const working = r.leftArmIK.tracking && r.rightArmIK.tracking;
    const gun = !!r.toolMesh;
    const signalled = gun && working && this.left.point.y > 1.4;
    const hammer = gun && working && gunPhase(wheelClock, prepared) !== 'idle';
    const impact = hammer ? 0.016 * sin(68 * time + this.seed) : 0;
    if (working && !gun && this.left.point.x < this.right.point.x - 0.03) {
      axis.copy(this.left.point);
      this.left.point.copy(this.right.point);
      this.right.point.copy(axis);
    }
    const target = this.centre.lerpVectors(this.left.point, this.right.point, 0.5);
    const reaching = working && !signalled;
    const reach = reaching ? smoothstep(target.z, 0.05, 0.54) : 0;
    const low = reaching ? smoothstep(1.17 - target.y, 0, 0.74) : 0;
    const angle = reaching ? atan2(target.x, Math.max(0.22, target.z)) : 0;
    const lift = low * (0.76 + 0.24 * reach);
    const lean = Math.max(
      chest.rotation.x,
      0.048 + 0.21 * run,
      0.72 * lift + 0.37 * reach + 0.195 * smoothstep(target.z * reach, 0.65, 0.99)
    );
    this.bend = lerp(this.bend, clamp(lean, -0.2, 1.22), bodyBlend);
    this.twist = lerp(this.twist, clamp(0.74 * angle + 0.34 * chest.rotation.y, -0.77, 0.77), bodyBlend);
    this.shift = lerp(this.shift, clamp(target.x * reach * 0.33, -0.125, 0.125), bodyBlend);
    this.fore = lerp(
      this.fore,
      reach * clamp((target.z - 0.59) * 0.75, -0.075, 0.202) - 0.071 * lift,
      bodyBlend
    );
    const l = this.leftFoot,
      rt = this.rightFoot;
    for (const f of [l, rt]) {
      f.desired
        .set(f.sign * (0.147 + lift * 0.092), body.ankle, f.sign * (0.065 + 0.071 * lift))
        .applyAxisAngle(up, yaw)
        .add(root.position);
      if (reset) {
        f.anchor.copy(f.desired);
        f.progress = 1;
        f.stride = f.roll = 0;
      }
    }
    const free = this.next === 1 ? l : rt,
      planted = this.next === 1 ? rt : l;
    const threshold = speed > 0.28 ? 0.036 : 0.105;
    if (free.progress === 1 && planted.progress === 1) {
      if (free.anchor.distanceTo(free.desired) > threshold || speed > 0.6) {
        free.step(this.velocity, speed);
        this.next *= -1;
      } else if (planted.anchor.distanceTo(planted.desired) > threshold) planted.step(this.velocity, speed);
    }
    l.advance(dt, root, yaw);
    rt.advance(dt, root, yaw);
    const transfer = sin(PI * rt.progress) - sin(PI * l.progress);
    const walk = transfer * run;
    const shift = this.shift + transfer * 0.033 + 0.007 * sin(0.94 * t);
    const stretch = smoothstep(target.z * reach, 0.76, 1);
    const targetDrop = Math.max(0.014, body.pelvis - this.rawY, lift * 0.44 + 0.071 * stretch, 0.085 * run);
    this.drop = lerp(this.drop, clamp(targetDrop, 0.014, 0.45), bodyBlend);
    let drop = this.drop + run * 0.022 * (1 - transfer * transfer);
    // Lower the hips just enough for the planted leg to reach the floor.
    for (const f of [l, rt]) {
      const d2 = (f.local.x - shift - f.sign * body.hipX) ** 2 + (f.local.z - this.fore) ** 2;
      drop = Math.max(drop, body.hip - f.local.y - Math.sqrt(Math.max(0, 0.869 ** 2 - d2)));
    }
    const breath = 0.009 * sin(t * 2.63);
    hips.position.set(shift, body.pelvis - drop, this.fore);
    chest.rotation.set(
      this.bend + breath + impact,
      this.twist - 0.13 * walk,
      -0.7 * shift - 0.036 * walk + impact * 0.61,
      'YXZ'
    );
    l.pose(r.leftLeg, hips.position, drop);
    rt.pose(r.rightLeg, hips.position, drop);
    origin.copy(neck.position).applyQuaternion(chest.quaternion).add(chest.position).add(hips.position);
    const look = reaching
      ? atan2(origin.y - target.y, Math.max(0.21, target.z - origin.z)) - 0.1
      : neck.rotation.x + 0.065;
    this.nod = lerp(this.nod, clamp(look - this.bend, -0.79, 0.65), soft);
    this.gaze = lerp(this.gaze, clamp((reaching ? angle : neck.rotation.y) - this.twist, -0.83, 0.83), soft);
    neck.rotation.set(
      this.nod - breath + 0.015 * sin(t * 3.4),
      this.gaze + 0.026 * sin(1.34 * t),
      shift * 0.51,
      'YXZ'
    );
    this.left.pose(r, dt, walk * 0.64, impact);
    this.right.pose(r, dt, walk * 0.64, -impact);
  }
}
