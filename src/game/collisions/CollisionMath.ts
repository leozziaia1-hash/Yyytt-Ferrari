/**
 * CollisionMath.ts - Pure Zero-GC Multi-Zone Rigid-Body Collision & Material Math
 *
 * Implements:
 * - 10-zone Formula 1 chassis collider envelope calibrated to VehiclePhysics (wheelbase 2.75m, track 1.95m)
 * - Physical barrier material properties (Tecpro, Tire Wall, Concrete/Armco, Catch Fence, Wood/Tree, Carbon F1)
 * - Point-of-contact rigid-body impulse & yaw torque solver: tau = r_z * J_x - r_x * J_z
 *   matched strictly to VehiclePhysics' heading convention:
 *     forward = (sin(yaw), cos(yaw)), right = (cos(yaw), -sin(yaw))
 * - Zone-specific structural damage profiles (front wing, nose, wishbones/suspension, sidepods/radiator, rear wing/DRS)
 */

export type BarrierMaterialType =
  | 'concrete_armco'
  | 'tecpro'
  | 'tire_wall'
  | 'catch_fence'
  | 'wood_tree'
  | 'carbon_f1'
  | 'generic';

export type ImpactZoneId =
  | 'NOSE_TIP'
  | 'FW_L'
  | 'FW_R'
  | 'WHEEL_FL'
  | 'WHEEL_FR'
  | 'WHEEL_RL'
  | 'WHEEL_RR'
  | 'SIDEPOD_L'
  | 'SIDEPOD_R'
  | 'RW_L'
  | 'RW_R'
  | 'REAR_DIFFUSER_WING';

export interface CarColliderZone {
  readonly id: ImpactZoneId;
  /** Local forward offset along car heading (+ = nose, - = rear) in meters */
  readonly localFwd: number;
  /** Local right offset (+ = right side, - = left side) in meters */
  readonly localRight: number;
  /** Bounding sphere radius in meters */
  readonly radius: number;
  /** Vertical contact height for sparks/debris in meters */
  readonly height: number;
}

export interface BarrierMaterialProps {
  /** Elastic coefficient of restitution (0 = fully plastic, 1 = elastic) */
  readonly restitution: number;
  /** Tangential Coulomb sliding friction coefficient */
  readonly friction: number;
  /** Multiplier applied to normal velocity energy dissipation (0..1) */
  readonly energyRetention: number;
  /** Multiplier applied to structural car damage */
  readonly damageScale: number;
  /** Multiplier applied to metallic/titanium spark emission count */
  readonly sparkScale: number;
  /** Multiplier applied to carbon debris shard count */
  readonly debrisScale: number;
  /** Camera trauma multiplier */
  readonly traumaScale: number;
  /** Base bandpass center frequency (Hz) for scraping audio */
  readonly scrapeCenterHz: number;
  /** Resonator Q factor for scraping texture */
  readonly scrapeQ: number;
  /** Metallic ring gain contribution (0..1) during continuous scraping */
  readonly scrapeMetallicMix: number;
}

export const BARRIER_MATERIAL_PROPS: Record<BarrierMaterialType, BarrierMaterialProps> = {
  concrete_armco: {
    restitution: 0.10,
    friction: 0.34,
    energyRetention: 0.62,
    damageScale: 1.08,
    sparkScale: 1.35,
    debrisScale: 1.15,
    traumaScale: 1.05,
    scrapeCenterHz: 1450,
    scrapeQ: 2.2,
    scrapeMetallicMix: 0.72,
  },
  tecpro: {
    restitution: 0.16,
    friction: 0.42,
    energyRetention: 0.44,
    damageScale: 0.68,
    sparkScale: 0.25,
    debrisScale: 0.65,
    traumaScale: 0.78,
    scrapeCenterHz: 520,
    scrapeQ: 1.1,
    scrapeMetallicMix: 0.08,
  },
  tire_wall: {
    restitution: 0.28,
    friction: 0.56,
    energyRetention: 0.52,
    damageScale: 0.62,
    sparkScale: 0.12,
    debrisScale: 0.55,
    traumaScale: 0.72,
    scrapeCenterHz: 390,
    scrapeQ: 0.9,
    scrapeMetallicMix: 0.04,
  },
  catch_fence: {
    restitution: 0.18,
    friction: 0.30,
    energyRetention: 0.58,
    damageScale: 0.92,
    sparkScale: 1.15,
    debrisScale: 0.95,
    traumaScale: 0.90,
    scrapeCenterHz: 2150,
    scrapeQ: 3.4,
    scrapeMetallicMix: 0.88,
  },
  wood_tree: {
    restitution: 0.08,
    friction: 0.48,
    energyRetention: 0.42,
    damageScale: 1.22,
    sparkScale: 0.15,
    debrisScale: 0.90,
    traumaScale: 1.20,
    scrapeCenterHz: 460,
    scrapeQ: 1.2,
    scrapeMetallicMix: 0.06,
  },
  carbon_f1: {
    restitution: 0.34,
    friction: 0.26,
    energyRetention: 0.76,
    damageScale: 1.05,
    sparkScale: 0.95,
    debrisScale: 1.35,
    traumaScale: 0.85,
    scrapeCenterHz: 1180,
    scrapeQ: 1.9,
    scrapeMetallicMix: 0.36,
  },
  generic: {
    restitution: 0.10,
    friction: 0.36,
    energyRetention: 0.58,
    damageScale: 1.0,
    sparkScale: 1.0,
    debrisScale: 1.0,
    traumaScale: 1.0,
    scrapeCenterHz: 1200,
    scrapeQ: 1.8,
    scrapeMetallicMix: 0.55,
  },
};

/**
 * 10-zone F1 chassis envelope in local coordinates (meters).
 * Wheelbase = 2.75m (axles at +/-1.375m), Track width = 1.95m (wheels at +/-0.975m).
 * Note: Radii stay tight to preserve clean clearance through pit lane & narrow chicanes.
 */
export const CAR_COLLIDER_ZONES: readonly CarColliderZone[] = [
  { id: 'NOSE_TIP', localFwd: 2.22, localRight: 0.0, radius: 0.36, height: 0.28 },
  { id: 'FW_L', localFwd: 1.98, localRight: -0.74, radius: 0.34, height: 0.18 },
  { id: 'FW_R', localFwd: 1.98, localRight: 0.74, radius: 0.34, height: 0.18 },
  { id: 'WHEEL_FL', localFwd: 1.32, localRight: -0.78, radius: 0.44, height: 0.36 },
  { id: 'WHEEL_FR', localFwd: 1.32, localRight: 0.78, radius: 0.44, height: 0.36 },
  { id: 'SIDEPOD_L', localFwd: -0.05, localRight: -0.68, radius: 0.52, height: 0.42 },
  { id: 'SIDEPOD_R', localFwd: -0.05, localRight: 0.68, radius: 0.52, height: 0.42 },
  { id: 'WHEEL_RL', localFwd: -1.32, localRight: -0.80, radius: 0.46, height: 0.38 },
  { id: 'WHEEL_RR', localFwd: -1.32, localRight: 0.80, radius: 0.46, height: 0.38 },
  { id: 'REAR_DIFFUSER_WING', localFwd: -1.96, localRight: 0.0, radius: 0.54, height: 0.46 },
];

// The Ferrari is 5.42 m long with 3.60 m between hubs. The outboard rear
// contacts can shear one support independently of a central gearbox impact.
export const FERRARI_ZONES: readonly CarColliderZone[] = [
  { id: 'NOSE_TIP', localFwd: 2.60, localRight: 0, radius: .35, height: .17 },
  { id: 'FW_L', localFwd: 2.45, localRight: -.72, radius: .32, height: .16 },
  { id: 'FW_R', localFwd: 2.45, localRight: .72, radius: .32, height: .16 },
  { id: 'WHEEL_FL', localFwd: 1.80, localRight: -.78, radius: .32, height: .36 },
  { id: 'WHEEL_FR', localFwd: 1.80, localRight: .78, radius: .32, height: .36 },
  { id: 'SIDEPOD_L', localFwd: .17, localRight: -.47, radius: .48, height: .41 },
  { id: 'SIDEPOD_R', localFwd: .17, localRight: .47, radius: .48, height: .41 },
  { id: 'WHEEL_RL', localFwd: -1.80, localRight: -.77, radius: .34, height: .36 },
  { id: 'WHEEL_RR', localFwd: -1.80, localRight: .77, radius: .34, height: .36 },
  { id: 'REAR_DIFFUSER_WING', localFwd: -2.05, localRight: 0, radius: .43, height: .48 },
  { id: 'RW_L', localFwd: -2.20, localRight: -.45, radius: .25, height: .77 },
  { id: 'RW_R', localFwd: -2.20, localRight: .45, radius: .25, height: .77 },
  { id: 'SIDEPOD_L', localFwd: -.70, localRight: -.42, radius: .46, height: .32 },
  { id: 'SIDEPOD_R', localFwd: -.70, localRight: .42, radius: .46, height: .32 },
];

export function isZonePresent(id: ImpactZoneId, damage: {
  frontWingLeftDetached: boolean; frontWingRightDetached: boolean;
  rearWingLeftDetached: boolean; rearWingRightDetached: boolean;
}): boolean {
  switch (id) {
    case 'FW_L': return !damage.frontWingLeftDetached;
    case 'FW_R': return !damage.frontWingRightDetached;
    case 'RW_L': return !damage.rearWingLeftDetached;
    case 'RW_R': return !damage.rearWingRightDetached;
    default: return true;
  }
}

export interface ImpulseResult {
  /** Change in world X velocity (m/s) */
  deltaVx: number;
  /** Change in world Z velocity (m/s) */
  deltaVz: number;
  /** Change in angular velocity around Y axis (rad/s) */
  deltaOmega: number;
  /** Magnitude of normal impulse (N·s) */
  normalImpulse: number;
  /** Closing speed along contact normal (m/s, positive when approaching) */
  closingSpeed: number;
  /** Sliding tangential speed at contact point (m/s) */
  tangentialSpeed: number;
}

export interface ZoneDamageDelta {
  overallDamage: number;
  engineDamage: number;
  frontCrumpleAdd: number;
  rearCrumpleAdd: number;
  frontWingLeftDamageAdd: number;
  frontWingRightDamageAdd: number;
  suspensionLeftDamage: number;
  suspensionRightDamage: number;
  camberFLAdd: number;
  camberFRAdd: number;
  camberRLAdd: number;
  camberRRAdd: number;
  wingDamageAdd: number;
  detachEndplateL: boolean;
  detachEndplateR: boolean;
  detachFwUpperL: boolean;
  detachFwUpperR: boolean;
  detachFwMainL: boolean;
  detachFwMainR: boolean;
  detachRearWingL: boolean;
  detachRearWingR: boolean;
  breakDrs: boolean;
  loosenRearWing: boolean;
  punctureWheelIdx: number; // -1 none, 0 FL, 1 FR, 2 RL, 3 RR
}

export interface StaticObstacleLike {
  type?: string;
  material?: BarrierMaterialType;
}

/**
 * Classifies a static obstacle into a physical barrier material.
 * Honors explicit `obs.material` when supplied by circuit builders.
 */
export function classifyBarrierMaterial(obs: StaticObstacleLike): BarrierMaterialType {
  if (obs.material) return obs.material;
  if (obs.type === 'tecpro') return 'tecpro';
  if (obs.type === 'tree') return 'wood_tree';
  if (obs.type === 'building' || obs.type === 'pillar' || obs.type === 'wall') return 'concrete_armco';
  return 'generic';
}

/**
 * Writes world XZ coordinates of a car-local offset into `out`.
 * Matches VehiclePhysics convention: forward = (sinY, cosY), right = (cosY, -sinY).
 */
export function localToWorldXZ(
  carX: number,
  carZ: number,
  sinY: number,
  cosY: number,
  localFwd: number,
  localRight: number,
  out: { x: number; z: number }
): void {
  out.x = carX + sinY * localFwd + cosY * localRight;
  out.z = carZ + cosY * localFwd - sinY * localRight;
}

/**
 * Computes rigid-body point-of-contact impulse & angular torque for a car hitting a static wall
 * (infinite mass) or another dynamic car (finite mass).
 *
 * Sign convention verified for VehiclePhysics:
 *   forward = (sin(yaw), cos(yaw)), right = (cos(yaw), -sin(yaw))
 *   v_contact = v + omega x r = (vx + omega * rz, vz - omega * rx)
 *   tau = rz * Jx - rx * Jz
 */
export function computeRigidBodyImpulse(
  vx: number,
  vz: number,
  omega: number,
  rX: number,
  rZ: number,
  normalX: number,
  normalZ: number,
  mass: number,
  inertiaY: number,
  material: BarrierMaterialType,
  out: ImpulseResult,
  otherVx: number = 0,
  otherVz: number = 0,
  otherOmega: number = 0,
  otherRX: number = 0,
  otherRZ: number = 0,
  otherInvMass: number = 0,
  otherInvInertiaY: number = 0
): boolean {
  const props = BARRIER_MATERIAL_PROPS[material];

  // Point velocities in XZ plane: v_p = v + omega × r
  const vpx = vx + omega * rZ;
  const vpz = vz - omega * rX;
  const vqx = otherVx + otherOmega * otherRZ;
  const vqz = otherVz - otherOmega * otherRX;

  const relVx = vpx - vqx;
  const relVz = vpz - vqz;

  const normalVel = relVx * normalX + relVz * normalZ;
  if (normalVel >= 0) {
    out.deltaVx = 0;
    out.deltaVz = 0;
    out.deltaOmega = 0;
    out.normalImpulse = 0;
    out.closingSpeed = 0;
    out.tangentialSpeed = 0;
    return false;
  }

  const closingSpeed = -normalVel;
  const invMass = 1.0 / mass;
  const invInertia = 1.0 / inertiaY;

  // r × n around Y axis
  const rCrossN = rZ * normalX - rX * normalZ;
  const otherRCrossN = otherRZ * normalX - otherRX * normalZ;

  const effInvMassN =
    invMass +
    otherInvMass +
    rCrossN * rCrossN * invInertia +
    otherRCrossN * otherRCrossN * otherInvInertiaY;

  // Normal restitution softens slightly at very low speeds to stop jittering
  const e = closingSpeed < 1.5 ? props.restitution * 0.3 : props.restitution;
  const jN = ((1.0 + e) * closingSpeed) / (effInvMassN || 1.0);

  // Tangential sliding direction (unit tangent perpendicular to normal)
  const tangX = -normalZ;
  const tangZ = normalX;
  const tangVel = relVx * tangX + relVz * tangZ;

  const rCrossT = rZ * tangX - rX * tangZ;
  const otherRCrossT = otherRZ * tangX - otherRX * tangZ;
  const effInvMassT =
    invMass +
    otherInvMass +
    rCrossT * rCrossT * invInertia +
    otherRCrossT * otherRCrossT * otherInvInertiaY;

  const rawJT = -tangVel / (effInvMassT || 1.0);
  const maxFrictionImpulse = jN * props.friction;
  const jT = Math.max(-maxFrictionImpulse, Math.min(maxFrictionImpulse, rawJT));

  const impX = jN * normalX + jT * tangX;
  const impZ = jN * normalZ + jT * tangZ;

  // Torque around Y: tau = r_z * J_x - r_x * J_z
  const torque = rZ * impX - rX * impZ;

  out.deltaVx = impX * invMass;
  out.deltaVz = impZ * invMass;
  out.deltaOmega = torque * invInertia;
  out.normalImpulse = jN;
  out.closingSpeed = closingSpeed;
  out.tangentialSpeed = Math.abs(tangVel);
  return true;
}

/**
 * Computes structural damage increments strictly tailored to the impacted zone and barrier material.
 */
export function computeZoneDamageDelta(
  zoneId: ImpactZoneId,
  impactKmh: number,
  material: BarrierMaterialType,
  out: ZoneDamageDelta
): void {
  // Zero reusable output struct (Zero-GC)
  out.overallDamage = 0;
  out.engineDamage = 0;
  out.frontCrumpleAdd = 0;
  out.rearCrumpleAdd = 0;
  out.frontWingLeftDamageAdd = 0;
  out.frontWingRightDamageAdd = 0;
  out.suspensionLeftDamage = 0;
  out.suspensionRightDamage = 0;
  out.camberFLAdd = 0;
  out.camberFRAdd = 0;
  out.camberRLAdd = 0;
  out.camberRRAdd = 0;
  out.wingDamageAdd = 0;
  out.detachEndplateL = false;
  out.detachEndplateR = false;
  out.detachFwUpperL = false;
  out.detachFwUpperR = false;
  out.detachFwMainL = false;
  out.detachFwMainR = false;
  out.detachRearWingL = false;
  out.detachRearWingR = false;
  out.breakDrs = false;
  out.loosenRearWing = false;
  out.punctureWheelIdx = -1;

  if (impactKmh <= 10.0) return;

  const props = BARRIER_MATERIAL_PROPS[material];
  const scaledKmh = impactKmh * props.damageScale;
  const baseDamage = Math.min(50, Math.max(0, (scaledKmh - 8.0) * 0.60));
  const sev = Math.min(1.0, scaledKmh / 135.0);

  out.overallDamage = baseDamage;

  switch (zoneId) {
    case 'NOSE_TIP':
      out.frontCrumpleAdd = sev * 0.72;
      out.engineDamage = baseDamage * 0.45;
      out.frontWingLeftDamageAdd = sev * 0.65 + 0.08;
      out.frontWingRightDamageAdd = sev * 0.65 + 0.08;
      if (scaledKmh > 22) {
        out.detachEndplateL = true;
        out.detachEndplateR = true;
      }
      if (scaledKmh > 34) {
        out.detachFwUpperL = true;
        out.detachFwUpperR = true;
      }
      if (scaledKmh > 52) {
        out.detachFwMainL = true;
        out.detachFwMainR = true;
      }
      if (baseDamage > 22) {
        out.loosenRearWing = true;
        out.wingDamageAdd = 0.25;
      }
      break;

    case 'FW_L':
      out.frontCrumpleAdd = sev * 0.28;
      out.frontWingLeftDamageAdd = sev * 0.92 + 0.16;
      if (scaledKmh > 18) out.detachEndplateL = true;
      if (scaledKmh > 30) out.detachFwUpperL = true;
      if (scaledKmh > 46) out.detachFwMainL = true;
      out.suspensionLeftDamage = baseDamage * 0.35;
      out.camberFLAdd = sev * 0.08;
      break;

    case 'FW_R':
      out.frontCrumpleAdd = sev * 0.28;
      out.frontWingRightDamageAdd = sev * 0.92 + 0.16;
      if (scaledKmh > 18) out.detachEndplateR = true;
      if (scaledKmh > 30) out.detachFwUpperR = true;
      if (scaledKmh > 46) out.detachFwMainR = true;
      out.suspensionRightDamage = baseDamage * 0.35;
      out.camberFRAdd = sev * 0.08;
      break;

    case 'WHEEL_FL':
      out.suspensionLeftDamage = baseDamage * 0.95;
      out.camberFLAdd = sev * 0.22;
      out.frontWingLeftDamageAdd = sev * 0.42;
      if (scaledKmh > 26) out.detachEndplateL = true;
      if (scaledKmh > 54) out.detachFwMainL = true;
      if (scaledKmh > 86) out.punctureWheelIdx = 0;
      break;

    case 'WHEEL_FR':
      out.suspensionRightDamage = baseDamage * 0.95;
      out.camberFRAdd = sev * 0.22;
      out.frontWingRightDamageAdd = sev * 0.42;
      if (scaledKmh > 26) out.detachEndplateR = true;
      if (scaledKmh > 54) out.detachFwMainR = true;
      if (scaledKmh > 86) out.punctureWheelIdx = 1;
      break;

    case 'SIDEPOD_L':
      out.engineDamage = baseDamage * 0.85; // Radiator impact
      out.suspensionLeftDamage = baseDamage * 0.50;
      out.camberFLAdd = sev * 0.09;
      out.camberRLAdd = sev * 0.09;
      if (scaledKmh > 38) out.loosenRearWing = true;
      if (scaledKmh > 48) out.wingDamageAdd = 0.22;
      break;

    case 'SIDEPOD_R':
      out.engineDamage = baseDamage * 0.85; // Radiator impact
      out.suspensionRightDamage = baseDamage * 0.50;
      out.camberFRAdd = sev * 0.09;
      out.camberRRAdd = sev * 0.09;
      if (scaledKmh > 38) out.loosenRearWing = true;
      if (scaledKmh > 48) out.wingDamageAdd = 0.22;
      break;

    case 'WHEEL_RL':
      out.suspensionLeftDamage = baseDamage * 0.85;
      out.camberRLAdd = sev * 0.20;
      out.wingDamageAdd = sev * 0.35;
      if (scaledKmh > 34) out.loosenRearWing = true;
      if (scaledKmh > 44) out.detachRearWingL = true;
      if (scaledKmh > 88) out.punctureWheelIdx = 2;
      break;

    case 'WHEEL_RR':
      out.suspensionRightDamage = baseDamage * 0.85;
      out.camberRRAdd = sev * 0.20;
      out.wingDamageAdd = sev * 0.35;
      if (scaledKmh > 34) out.loosenRearWing = true;
      if (scaledKmh > 44) out.detachRearWingR = true;
      if (scaledKmh > 88) out.punctureWheelIdx = 3;
      break;

    case 'RW_L':
    case 'RW_R':
      out.loosenRearWing = true;
      out.wingDamageAdd = .10 + sev * .72;
      out.breakDrs = scaledKmh > 42;
      out.detachRearWingL = zoneId === 'RW_L' && scaledKmh > 27;
      out.detachRearWingR = zoneId === 'RW_R' && scaledKmh > 27;
      out.rearCrumpleAdd = sev * .21;
      break;

    case 'REAR_DIFFUSER_WING':
      out.rearCrumpleAdd = sev * 0.80;
      out.engineDamage = baseDamage * 0.35; // Gearbox / rear crash structure
      out.loosenRearWing = true;
      out.wingDamageAdd = sev * 0.90 + 0.25;
      out.camberRLAdd = sev * 0.14;
      out.camberRRAdd = sev * 0.14;
      if (scaledKmh > 28) out.breakDrs = true;
      if (scaledKmh > 38) {
        out.detachRearWingL = true;
        out.detachRearWingR = true;
      }
      break;
  }
}

export function createEmptyImpulseResult(): ImpulseResult {
  return {
    deltaVx: 0,
    deltaVz: 0,
    deltaOmega: 0,
    normalImpulse: 0,
    closingSpeed: 0,
    tangentialSpeed: 0,
  };
}

export function createEmptyZoneDamageDelta(): ZoneDamageDelta {
  return {
    overallDamage: 0,
    engineDamage: 0,
    frontCrumpleAdd: 0,
    rearCrumpleAdd: 0,
    frontWingLeftDamageAdd: 0,
    frontWingRightDamageAdd: 0,
    suspensionLeftDamage: 0,
    suspensionRightDamage: 0,
    camberFLAdd: 0,
    camberFRAdd: 0,
    camberRLAdd: 0,
    camberRRAdd: 0,
    wingDamageAdd: 0,
    detachEndplateL: false,
    detachEndplateR: false,
    detachFwUpperL: false,
    detachFwUpperR: false,
    detachFwMainL: false,
    detachFwMainR: false,
    detachRearWingL: false,
    detachRearWingR: false,
    breakDrs: false,
    loosenRearWing: false,
    punctureWheelIdx: -1,
  };
}
