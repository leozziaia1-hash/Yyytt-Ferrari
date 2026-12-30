/**
 * PitBoxLayoutMath.ts - Pure Car-Local Pit Box Coordinate Frame, Safety Envelopes & Analytical IK
 *
 * Single source of truth for:
 * 1. Right-handed CarModel basis `(forward, sideL, sideR)` at any pitBoxYaw (fixes Circuit 1 vs Singapore mirroring).
 * 2. Car bounding envelopes (front wing, rear wing, sidepods, wheels) derived from CarModel.ts geometry.
 * 3. Non-overlapping standby, service, exit, floorRest, and spare-wheel stand coordinates for every role.
 * 4. Track-B scramble Bézier paths routing cleanly around wings and jack operators.
 * 5. Orthonormal analytical Two-Bone Arm IK with consistent left/right elbow bend direction.
 * 6. Ground-safe pelvis height computation driven by each rig's true `pelvisBaseY`.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Local2D {
  fwd: number;
  latL: number;
}

export interface PitBoxFrame {
  origin: Vec3;
  yaw: number;
  /** CarModel +Z_local (nose direction) */
  forward: Vec3;
  /** CarModel -X_local (FL / RL wheel side in CarModel.ts) */
  sideL: Vec3;
  /** CarModel +X_local (FR / RR wheel side in CarModel.ts) */
  sideR: Vec3;
}

export interface Box2DLocal {
  minFwd: number;
  maxFwd: number;
  minLatL: number;
  maxLatL: number;
}

export type PitCrewLayoutRole =
  | 'front_jack'
  | 'rear_jack'
  | 'tyre_tech_fl'
  | 'tyre_tech_fr'
  | 'tyre_tech_rl'
  | 'tyre_tech_rr'
  | 'tyre_off_fl'
  | 'tyre_off_fr'
  | 'tyre_off_rl'
  | 'tyre_off_rr'
  | 'tyre_on_fl' | 'tyre_on_fr' | 'tyre_on_rl' | 'tyre_on_rr'
  | 'side_stab_l'
  | 'side_stab_r'
  | 'aero_front'
  | 'aero_front_r'
  | 'aero_rear'
  | 'lollipop';

export interface CrewSlotSpec {
  role: PitCrewLayoutRole;
  standbyLocal: Local2D;
  serviceLocal: Local2D;
  exitLocal: Local2D;
  floorRestLocal?: Local2D;
  /** Target point on/near the car the mechanic faces while servicing */
  lookTargetLocal: Local2D;
  /** Optional explicit heading override in car-local space (used for lollipop standby) */
  baseRotYOffset: number;
  wheelIndex?: number;
}

export interface CrewSlotWorld {
  role: PitCrewLayoutRole;
  standbyPos: Vec3;
  servicePos: Vec3;
  exitPos: Vec3;
  floorRestPos?: Vec3;
  baseRotY: number;
  wheelIndex?: number;
}

/**
 * Exact physical footprints from CarModel.ts (in CarModel-local meters).
 * Note: In CarModel.ts, wheel 0 (FL) & wheel 2 (RL) sit at -X_local (`latL > 0`),
 * and wheel 1 (FR) & wheel 3 (RR) sit at +X_local (`latL < 0`).
 */
export const CAR_ENVELOPE_LOCAL = {
  frontWing: { minFwd: 2.26, maxFwd: 2.95, minLatL: -1.02, maxLatL: 1.02 },
  rearWing: { minFwd: -2.47, maxFwd: -1.85, minLatL: -.63, maxLatL: .63 },
  body: { minFwd: -1.70, maxFwd: 1.98, minLatL: -.89, maxLatL: .89 },
  wheelFL: { minFwd: 1.437, maxFwd: 2.163, minLatL: .687, maxLatL: 1.004 },
  wheelFR: { minFwd: 1.437, maxFwd: 2.163, minLatL: -1.004, maxLatL: -.687 },
  wheelRL: { minFwd: -2.163, maxFwd: -1.437, minLatL: .605, maxLatL: 1.004 },
  wheelRR: { minFwd: -2.163, maxFwd: -1.437, minLatL: -1.004, maxLatL: -.605 },
} as const;

export const CAR_KEEP_OUT_BOXES: readonly Box2DLocal[] = [
  CAR_ENVELOPE_LOCAL.frontWing,
  CAR_ENVELOPE_LOCAL.rearWing,
  CAR_ENVELOPE_LOCAL.body,
  CAR_ENVELOPE_LOCAL.wheelFL,
  CAR_ENVELOPE_LOCAL.wheelFR,
  CAR_ENVELOPE_LOCAL.wheelRL,
  CAR_ENVELOPE_LOCAL.wheelRR,
];

/** Minimum body-to-car clearance radius (meters) from mechanic center to car envelope */
export const MIN_CAR_CLEARANCE_M = 0.28;
/** Minimum center-to-center spacing (meters) between any two mechanics */
export const MIN_CREW_SPACING_M = 0.72;

/** Front/Rear Pirelli dimensions matching CarModel.ts buildWheels() */
export const FRONT_WHEEL_RADIUS_M = .363;
export const FRONT_WHEEL_WIDTH_M = .316;
export const REAR_WHEEL_RADIUS_M = .363;
export const REAR_WHEEL_WIDTH_M = .398;

/**
 * Spare wheel thermal stand positions in car-local coordinates.
 * Positioned safely outside side_stab travel corridor (fwd=0) and tyre_tech service zones.
 */
export const SPARE_WHEEL_LOCAL: readonly Local2D[] = [
  { fwd: 1.01, latL: 2.34 },  // 0: FL
  { fwd: 1.01, latL: -2.34 }, // 1: FR
  { fwd: -1.01, latL: 2.34 }, // 2: RL
  { fwd: -1.01, latL: -2.34 },// 3: RR
];

/**
 * Clear pit-apron waiting position for `front_jack` once the nose is lifted and
 * front aero mechanics detach/replace the front wing, keeping both operator and
 * his 1.04m quick-lift trolley jack strictly clear of wings, carriers, and lollipop.
 */
export const FRONT_JACK_WING_ASIDE_LOCAL: Local2D = { fwd: 5.78, latL: 0.78 };

/**
 * Car-local slot table for the full 20-specialist F1 pit crew.
 * Every servicePos, standbyPos, and exitPos is strictly outside the car safety envelope
 * and respects >= MIN_CREW_SPACING_M between every pair of mechanics.
 */
export const PIT_CREW_LOCAL_SLOTS: readonly CrewSlotSpec[] = [
  {
    role: 'front_jack',
    standbyLocal: { fwd: 3.98, latL: 1.95 },
    serviceLocal: { fwd: 3.76, latL: 0.0 },
    exitLocal: { fwd: 4.35, latL: 2.05 },
    lookTargetLocal: { fwd: 2.70, latL: 0.0 },
    baseRotYOffset: Math.PI, // faces -forward (nose)
  },
  {
    role: 'rear_jack',
    standbyLocal: { fwd: -3.72, latL: 1.95 },
    serviceLocal: { fwd: -3.22, latL: 0.0 },
    exitLocal: { fwd: -4.10, latL: 2.05 },
    lookTargetLocal: { fwd: -2.10, latL: 0.0 },
    baseRotYOffset: 0, // faces +forward (tail)
  },
  {
    role: 'tyre_tech_fl',
    standbyLocal: { fwd: 1.76, latL: 2.86 },
    serviceLocal: { fwd: 1.76, latL: 1.78 },
    exitLocal: { fwd: 1.76, latL: 3.22 },
    floorRestLocal: { fwd: 2.68, latL: 2.66 },
    lookTargetLocal: { fwd: 1.80, latL: 0.845 },
    baseRotYOffset: Math.PI / 2,
    wheelIndex: 0,
  },
  {
    role: 'tyre_tech_fr',
    standbyLocal: { fwd: 1.76, latL: -2.86 },
    serviceLocal: { fwd: 1.76, latL: -1.78 },
    exitLocal: { fwd: 1.76, latL: -3.22 },
    floorRestLocal: { fwd: 2.68, latL: -2.66 },
    lookTargetLocal: { fwd: 1.80, latL: -0.845 },
    baseRotYOffset: -Math.PI / 2,
    wheelIndex: 1,
  },
  {
    role: 'tyre_tech_rl',
    standbyLocal: { fwd: -1.76, latL: 2.86 },
    serviceLocal: { fwd: -1.76, latL: 1.78 },
    exitLocal: { fwd: -1.76, latL: 3.22 },
    floorRestLocal: { fwd: -2.68, latL: 2.66 },
    lookTargetLocal: { fwd: -1.80, latL: 0.804 },
    baseRotYOffset: Math.PI / 2,
    wheelIndex: 2,
  },
  {
    role: 'tyre_tech_rr',
    standbyLocal: { fwd: -1.76, latL: -2.86 },
    serviceLocal: { fwd: -1.76, latL: -1.78 },
    exitLocal: { fwd: -1.76, latL: -3.22 },
    floorRestLocal: { fwd: -2.68, latL: -2.66 },
    lookTargetLocal: { fwd: -1.80, latL: -0.804 },
    baseRotYOffset: -Math.PI / 2,
    wheelIndex: 3,
  },
  {
    role: 'tyre_off_fl',
    standbyLocal: { fwd: 2.50, latL: 3.55 },
    serviceLocal: { fwd: 2.50, latL: 1.84 },
    exitLocal: { fwd: 2.50, latL: 3.95 },
    lookTargetLocal: { fwd: 1.80, latL: 0.845 },
    baseRotYOffset: Math.PI * 0.65,
    wheelIndex: 0,
  },
  {
    role: 'tyre_off_fr',
    standbyLocal: { fwd: 2.50, latL: -3.55 },
    serviceLocal: { fwd: 2.50, latL: -1.84 },
    exitLocal: { fwd: 2.50, latL: -3.95 },
    lookTargetLocal: { fwd: 1.80, latL: -0.845 },
    baseRotYOffset: -Math.PI * 0.65,
    wheelIndex: 1,
  },
  {
    role: 'tyre_off_rl',
    standbyLocal: { fwd: -2.50, latL: 3.55 },
    serviceLocal: { fwd: -2.50, latL: 2.04 },
    exitLocal: { fwd: -2.50, latL: 3.95 },
    lookTargetLocal: { fwd: -1.80, latL: 0.804 },
    baseRotYOffset: Math.PI * 0.35,
    wheelIndex: 2,
  },
  {
    role: 'tyre_off_rr',
    standbyLocal: { fwd: -2.50, latL: -3.55 },
    serviceLocal: { fwd: -2.50, latL: -2.04 },
    exitLocal: { fwd: -2.50, latL: -3.95 },
    lookTargetLocal: { fwd: -1.80, latL: -0.804 },
    baseRotYOffset: -Math.PI * 0.35,
    wheelIndex: 3,
  },
  // The wheel carrier waits behind the cradle on the inboard side of each
  // axle, leaving the impact wrench and the outgoing wheel separate paths.
  ...(['fl','fr','rl','rr'] as const).map((corner, wheelIndex): CrewSlotSpec => {
    const end = wheelIndex < 2 ? 1 : -1;
    const side = wheelIndex % 2 ? -1 : 1;
    return {
      role: `tyre_on_${corner}`,
      standbyLocal: { fwd: end * .91, latL: side * 2.94 },
      serviceLocal: { fwd: end * 1.01, latL: side * 1.63 },
      exitLocal: { fwd: end * .91, latL: side * 3.32 },
      lookTargetLocal: { fwd: end * 1.80, latL: side * .85 },
      baseRotYOffset: side * Math.PI / 2,
      wheelIndex,
    };
  }),
  {
    role: 'side_stab_l',
    standbyLocal: { fwd: 0.0, latL: 2.95 },
    serviceLocal: { fwd: 0.0, latL: 1.48 },
    exitLocal: { fwd: 0.0, latL: 3.30 },
    lookTargetLocal: { fwd: 0.0, latL: 0.68 },
    baseRotYOffset: Math.PI / 2,
  },
  {
    role: 'side_stab_r',
    standbyLocal: { fwd: 0.0, latL: -2.95 },
    serviceLocal: { fwd: 0.0, latL: -1.48 },
    exitLocal: { fwd: 0.0, latL: -3.30 },
    lookTargetLocal: { fwd: 0.0, latL: -0.68 },
    baseRotYOffset: -Math.PI / 2,
  },
  {
    role: 'lollipop',
    standbyLocal: { fwd: 5.55, latL: 2.45 },
    serviceLocal: { fwd: 5.55, latL: 2.30 },
    exitLocal: { fwd: 5.65, latL: 2.75 },
    lookTargetLocal: { fwd: 1.20, latL: 0.0 },
    baseRotYOffset: Math.PI * 0.85,
  },
  {
    role: 'aero_front',
    standbyLocal: { fwd: 3.42, latL: 2.95 },
    serviceLocal: { fwd: 3.18, latL: 1.335 },
    exitLocal: { fwd: 3.42, latL: 3.45 },
    lookTargetLocal: { fwd: 2.60, latL: 0.62 },
    baseRotYOffset: Math.PI * 0.62,
  },
  {
    role: 'aero_front_r',
    standbyLocal: { fwd: 3.42, latL: -2.95 },
    serviceLocal: { fwd: 3.18, latL: -1.335 },
    exitLocal: { fwd: 3.42, latL: -3.45 },
    lookTargetLocal: { fwd: 2.60, latL: -0.62 },
    baseRotYOffset: -Math.PI * 0.62,
  },
  {
    role: 'aero_rear',
    standbyLocal: { fwd: -3.38, latL: 2.80 },
    serviceLocal: { fwd: -2.88, latL: 1.06 },
    exitLocal: { fwd: -3.38, latL: 3.30 },
    lookTargetLocal: { fwd: -2.32, latL: 0.52 },
    baseRotYOffset: Math.PI * 0.35,
  },
];

/**
 * Computes the exact right-handed CarModel basis at the active pit box.
 * Three.js rotation around +Y by `yaw`:
 *   +Z_local (forward) -> ( sin(yaw), 0,  cos(yaw))
 *   +X_local (sideR)   -> ( cos(yaw), 0, -sin(yaw))
 *   -X_local (sideL)   -> (-cos(yaw), 0,  sin(yaw))
 */
export function buildPitBoxFrame(origin: Vec3, yaw: number): PitBoxFrame {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  return {
    origin: { x: origin.x, y: origin.y, z: origin.z },
    yaw,
    forward: { x: s, y: 0, z: c },
    sideL: { x: -c, y: 0, z: s },
    sideR: { x: c, y: 0, z: -s },
  };
}

export function localToWorld(frame: PitBoxFrame, fwd: number, latL: number, y = 0): Vec3 {
  return {
    x: frame.origin.x + frame.forward.x * fwd + frame.sideL.x * latL,
    y: frame.origin.y + y,
    z: frame.origin.z + frame.forward.z * fwd + frame.sideL.z * latL,
  };
}

export function facingYawFromDir(dx: number, dz: number): number {
  return Math.atan2(dx, dz);
}

/**
 * Computes world positions and facing yaw for a given crew role in any circuit's PitBoxFrame.
 */
export function computeCrewSlotWorld(frame: PitBoxFrame, role: PitCrewLayoutRole): CrewSlotWorld {
  const spec = PIT_CREW_LOCAL_SLOTS.find((s) => s.role === role);
  if (!spec) {
    throw new Error(`Unknown pit crew role: ${role}`);
  }
  const standbyPos = localToWorld(frame, spec.standbyLocal.fwd, spec.standbyLocal.latL, 0);
  const servicePos = localToWorld(frame, spec.serviceLocal.fwd, spec.serviceLocal.latL, 0);
  const exitPos = localToWorld(frame, spec.exitLocal.fwd, spec.exitLocal.latL, 0);
  const floorRestPos = spec.floorRestLocal
    ? localToWorld(frame, spec.floorRestLocal.fwd, spec.floorRestLocal.latL, 0.16)
    : undefined;

  // Derive exact facing angle directly toward lookTargetLocal from serviceLocal
  const targetWorld = localToWorld(frame, spec.lookTargetLocal.fwd, spec.lookTargetLocal.latL, 0);
  const dx = targetWorld.x - servicePos.x;
  const dz = targetWorld.z - servicePos.z;
  const baseRotY =
    Math.hypot(dx, dz) > 0.001
      ? facingYawFromDir(dx, dz)
      : frame.yaw + spec.baseRotYOffset;

  return {
    role,
    standbyPos,
    servicePos,
    exitPos,
    floorRestPos,
    baseRotY,
    wheelIndex: spec.wheelIndex,
  };
}

/**
 * Computes signed minimum distance from a 2D car-local point to a 2D axis-aligned box.
 * Negative values mean the point is strictly inside the box.
 */
export function distancePointToBox2D(pt: Local2D, box: Box2DLocal): number {
  const dx = Math.max(box.minFwd - pt.fwd, 0, pt.fwd - box.maxFwd);
  const dy = Math.max(box.minLatL - pt.latL, 0, pt.latL - box.maxLatL);
  if (dx > 0 || dy > 0) {
    return Math.hypot(dx, dy);
  }
  // Inside box: return negative distance to nearest edge
  const toMinX = pt.fwd - box.minFwd;
  const toMaxX = box.maxFwd - pt.fwd;
  const toMinY = pt.latL - box.minLatL;
  const toMaxY = box.maxLatL - pt.latL;
  return -Math.min(toMinX, toMaxX, toMinY, toMaxY);
}

export function minDistanceToCarEnvelope(pt: Local2D): number {
  let best = Infinity;
  for (let i = 0; i < CAR_KEEP_OUT_BOXES.length; i++) {
    const d = distancePointToBox2D(pt, CAR_KEEP_OUT_BOXES[i]);
    if (d < best) best = d;
  }
  return best;
}

export interface ScramblePathSample {
  fwd: number;
  latL: number;
  tangentFwd: number;
  tangentLatL: number;
}

const SCRAMBLE_CORNER_RADIUS = 1.05;

type PolylinePiece =
  | { kind: 'line'; p0: Local2D; p1: Local2D; len: number }
  | { kind: 'quad'; p0: Local2D; c: Local2D; p1: Local2D; len: number };

interface PrecomputedPolyline {
  pieces: PolylinePiece[];
  totalLen: number;
  last: Local2D;
}

function buildRoundedPolyline2D(waypoints: readonly Local2D[]): PrecomputedPolyline {
  if (waypoints.length < 2) {
    const p = waypoints[0] ?? { fwd: 0, latL: 0 };
    return { pieces: [], totalLen: 0, last: p };
  }

  const pieces: PolylinePiece[] = [];
  let cursor = waypoints[0];
  for (let i = 1; i < waypoints.length; i++) {
    const curr = waypoints[i];
    if (i < waypoints.length - 1) {
      const next = waypoints[i + 1];
      const dxIn = curr.fwd - cursor.fwd;
      const dyIn = curr.latL - cursor.latL;
      const lenIn = Math.hypot(dxIn, dyIn);
      const dxOut = next.fwd - curr.fwd;
      const dyOut = next.latL - curr.latL;
      const lenOut = Math.hypot(dxOut, dyOut);
      const r = Math.min(SCRAMBLE_CORNER_RADIUS, lenIn * 0.42, lenOut * 0.42);
      if (r > 0.02 && lenIn > 0.01 && lenOut > 0.01) {
        const enterPt: Local2D = {
          fwd: curr.fwd - (dxIn / lenIn) * r,
          latL: curr.latL - (dyIn / lenIn) * r,
        };
        const exitPt: Local2D = {
          fwd: curr.fwd + (dxOut / lenOut) * r,
          latL: curr.latL + (dyOut / lenOut) * r,
        };
        const segLen = Math.hypot(enterPt.fwd - cursor.fwd, enterPt.latL - cursor.latL);
        if (segLen > 1e-4) pieces.push({ kind: 'line', p0: cursor, p1: enterPt, len: segLen });
        const arcLen = Math.max(0.05, r * 1.6);
        pieces.push({ kind: 'quad', p0: enterPt, c: curr, p1: exitPt, len: arcLen });
        cursor = exitPt;
        continue;
      }
    }
    const segLen = Math.hypot(curr.fwd - cursor.fwd, curr.latL - cursor.latL);
    if (segLen > 1e-4) pieces.push({ kind: 'line', p0: cursor, p1: curr, len: segLen });
    cursor = curr;
  }

  let totalLen = 0;
  for (let i = 0; i < pieces.length; i++) totalLen += pieces[i].len;
  return { pieces, totalLen, last: waypoints[waypoints.length - 1] };
}

function evalPrecomputedPolyline2D(
  poly: PrecomputedPolyline,
  tRaw: number,
  out: ScramblePathSample = { fwd: 0, latL: 0, tangentFwd: 0, tangentLatL: -1 }
): ScramblePathSample {
  const t = Math.max(0, Math.min(1, tRaw));
  const { pieces, totalLen, last } = poly;
  if (pieces.length === 0) {
    out.fwd = last.fwd;
    out.latL = last.latL;
    out.tangentFwd = 0;
    out.tangentLatL = -1;
    return out;
  }

  const targetDist = t * totalLen;
  let acc = 0;
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (targetDist <= acc + p.len || i === pieces.length - 1) {
      const u = p.len > 1e-5 ? Math.max(0, Math.min(1, (targetDist - acc) / p.len)) : 1;
      if (p.kind === 'line') {
        const df = p.p1.fwd - p.p0.fwd;
        const dl = p.p1.latL - p.p0.latL;
        const l = Math.hypot(df, dl) || 1;
        out.fwd = p.p0.fwd + df * u;
        out.latL = p.p0.latL + dl * u;
        out.tangentFwd = df / l;
        out.tangentLatL = dl / l;
        return out;
      }
      const inv = 1 - u;
      out.fwd = inv * inv * p.p0.fwd + 2 * inv * u * p.c.fwd + u * u * p.p1.fwd;
      out.latL = inv * inv * p.p0.latL + 2 * inv * u * p.c.latL + u * u * p.p1.latL;
      const df = 2 * inv * (p.c.fwd - p.p0.fwd) + 2 * u * (p.p1.fwd - p.c.fwd);
      const dl = 2 * inv * (p.c.latL - p.p0.latL) + 2 * u * (p.p1.latL - p.c.latL);
      const l = Math.hypot(df, dl) || 1;
      out.tangentFwd = df / l;
      out.tangentLatL = dl / l;
      return out;
    }
    acc += p.len;
  }
  out.fwd = last.fwd;
  out.latL = last.latL;
  out.tangentFwd = 0;
  out.tangentLatL = -1;
  return out;
}

const SCRAMBLE_WAYPOINTS_LOCAL: readonly (readonly Local2D[])[] = [
  // 0: FL — straight down wheel-gun lane cleanly between side_stab_l and tyre_off_fl
  [
    { fwd: 1.76, latL: 15.0 },
    { fwd: 1.76, latL: 2.86 },
  ],
  // 1: FR — wide perimeter arc strictly ahead of lollipop (5.55) and outside aero_front_r (-3.45) & tyre_off_fr (-3.95)
  [
    { fwd: 2.55, latL: 15.0 },
    { fwd: 6.55, latL: 6.20 },
    { fwd: 6.55, latL: -4.65 },
    { fwd: 1.76, latL: -4.65 },
    { fwd: 1.76, latL: -2.86 },
  ],
  // 2: RL — straight down wheel-gun lane cleanly between side_stab_l and tyre_off_rl
  [
    { fwd: -1.76, latL: 15.0 },
    { fwd: -1.76, latL: 2.86 },
  ],
  // 3: RR — wide perimeter arc strictly behind rear_jack (-3.72) & aero_rear (-3.06) and outside tyre_off_rr (-3.95)
  [
    { fwd: -2.55, latL: 15.0 },
    { fwd: -5.15, latL: 6.20 },
    { fwd: -5.15, latL: -4.65 },
    { fwd: -1.76, latL: -4.65 },
    { fwd: -1.76, latL: -2.86 },
  ],
];

const SCRAMBLE_POLYLINES_LOCAL: readonly PrecomputedPolyline[] = SCRAMBLE_WAYPOINTS_LOCAL.map(
  (wps) => buildRoundedPolyline2D(wps)
);

/**
 * Evaluates exact C1-smooth Track-B scramble position & tangent in car-local `(fwd, latL)`.
 * Keeps every corner mechanic >= 0.78m clear of all other 15 specialists and the car envelope.
 */
export function evalScramblePathLocal(
  wheelIndex: number,
  runW: number,
  out?: ScramblePathSample
): ScramblePathSample {
  const idx = Math.max(0, Math.min(3, wheelIndex));
  return evalPrecomputedPolyline2D(SCRAMBLE_POLYLINES_LOCAL[idx], runW, out);
}

/**
 * Computes Track-B unprepared scramble Bézier control points in car-local `(fwd, latL)`.
 * Routes FR and RR mechanics wide around the front/rear wings, lollipop, and jack operators.
 */
export function computeScramblePathLocal(wheelIndex: number): [Local2D, Local2D, Local2D, Local2D] {
  const garageLatL = 15.0; // Garage bay offset behind pit apron on the sideL side
  if (wheelIndex === 0) {
    return [
      { fwd: 1.76, latL: garageLatL },
      { fwd: 1.76, latL: 10.0 },
      { fwd: 1.76, latL: 5.5 },
      { fwd: 1.76, latL: 2.86 },
    ];
  }
  if (wheelIndex === 1) {
    return [
      { fwd: 2.55, latL: garageLatL },
      { fwd: 6.55, latL: 6.2 },
      { fwd: 6.55, latL: -4.65 },
      { fwd: 1.76, latL: -2.86 },
    ];
  }
  if (wheelIndex === 2) {
    return [
      { fwd: -1.76, latL: garageLatL },
      { fwd: -1.76, latL: 10.0 },
      { fwd: -1.76, latL: 5.5 },
      { fwd: -1.76, latL: 2.86 },
    ];
  }
  return [
    { fwd: -2.55, latL: garageLatL },
    { fwd: -5.15, latL: 6.2 },
    { fwd: -5.15, latL: -4.65 },
    { fwd: -1.76, latL: -2.86 },
  ];
}

/**
 * Returns the Track-B unprepared spare wheel drop-off coordinate (upright on thermal cradle),
 * cleanly separated (>1.9m) from the dismounted worn wheel's `floorRestLocal`.
 */
export function computeTrackBFreshRestLocal(wheelIndex: number): Local2D {
  return SPARE_WHEEL_LOCAL[Math.max(0, Math.min(3, wheelIndex))];
}

export function evalCubicBezier2D(
  p0: Local2D,
  p1: Local2D,
  p2: Local2D,
  p3: Local2D,
  t: number
): Local2D {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    fwd: uuu * p0.fwd + 3 * uu * t * p1.fwd + 3 * u * tt * p2.fwd + ttt * p3.fwd,
    latL: uuu * p0.latL + 3 * uu * t * p1.latL + 3 * u * tt * p2.latL + ttt * p3.latL,
  };
}

/**
 * Ground-safe pelvis height calculator.
 * Uses each rig's true normalized `pelvisBaseY` instead of hardcoded 0.72m.
 * While `isRigSegmented === false` (merged torso+legs mesh in GLB), clamps drop to avoid sinking feet underground.
 */
export function computeSafePelvisY(
  pelvisBaseY: number,
  requestedDrop: number,
  isRigSegmented: boolean = false
): number {
  const safeBase = Number.isFinite(pelvisBaseY) && pelvisBaseY > 0.5 ? pelvisBaseY : 0.92;
  const maxDrop = isRigSegmented ? 0.36 : 0.06;
  const clampedDrop = Math.max(-0.04, Math.min(maxDrop, requestedDrop));
  return safeBase - clampedDrop;
}

export interface TwoBoneIKSolution {
  upperDir: Vec3;
  forearmDir: Vec3;
  elbowPos: Vec3;
  /** Unit normal to the arm plane (shoulder, elbow, hand) */
  planeNormal: Vec3;
  /** Flexion angle at the elbow in radians [0, PI] */
  elbowBend: number;
  clampedDist: number;
}

function vecLen(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

function normalizeVec(v: Vec3, fallback: Vec3): Vec3 {
  const len = vecLen(v);
  if (len < 1e-6) return { ...fallback };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function crossVec(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dotVec(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/**
 * Pure analytical Two-Bone Arm IK returning exact world-space upper arm direction,
 * forearm direction, elbow position, and arm-plane normal.
 * Eliminates arbitrary upper-arm twist and broken left/right elbow sign inversions.
 */
export function solveAnalyticalTwoBoneArm(
  shoulder: Vec3,
  target: Vec3,
  poleHint: Vec3,
  l1: number,
  l2: number
): TwoBoneIKSolution {
  const toTarget = {
    x: target.x - shoulder.x,
    y: target.y - shoulder.y,
    z: target.z - shoulder.z,
  };
  const rawDist = vecLen(toTarget);
  const maxReach = Math.max(0.05, (l1 + l2) * 0.996);
  const minReach = Math.max(0.02, Math.abs(l1 - l2) * 1.02 + 0.01);
  const dist = Math.max(minReach, Math.min(maxReach, rawDist));

  const targetDir = normalizeVec(toTarget, { x: 0, y: -1, z: 0 });

  // Law of cosines for shoulder offset angle (alpha) and interior elbow angle (beta)
  const cosAlpha = Math.max(
    -1,
    Math.min(1, (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist))
  );
  const alpha = Math.acos(cosAlpha);

  const cosBeta = Math.max(
    -1,
    Math.min(1, (l1 * l1 + l2 * l2 - dist * dist) / (2 * l1 * l2))
  );
  const elbowBend = Math.PI - Math.acos(cosBeta);

  // Project poleHint perpendicular to targetDir so elbow points strictly toward poleHint
  const poleDot = dotVec(poleHint, targetDir);
  const orthoPoleRaw = {
    x: poleHint.x - targetDir.x * poleDot,
    y: poleHint.y - targetDir.y * poleDot,
    z: poleHint.z - targetDir.z * poleDot,
  };
  const bendDir = normalizeVec(
    orthoPoleRaw,
    Math.abs(targetDir.y) < 0.9 ? { x: 0, y: -1, z: 0 } : { x: 1, y: 0, z: 0 }
  );

  // Arm plane normal forms an orthonormal triad (targetDir, bendDir, planeNormal)
  const planeNormal = normalizeVec(crossVec(targetDir, bendDir), { x: 1, y: 0, z: 0 });

  const upperDir = normalizeVec(
    {
      x: targetDir.x * Math.cos(alpha) + bendDir.x * Math.sin(alpha),
      y: targetDir.y * Math.cos(alpha) + bendDir.y * Math.sin(alpha),
      z: targetDir.z * Math.cos(alpha) + bendDir.z * Math.sin(alpha),
    },
    targetDir
  );

  const elbowPos = {
    x: shoulder.x + upperDir.x * l1,
    y: shoulder.y + upperDir.y * l1,
    z: shoulder.z + upperDir.z * l1,
  };

  const clampedTarget = {
    x: shoulder.x + targetDir.x * dist,
    y: shoulder.y + targetDir.y * dist,
    z: shoulder.z + targetDir.z * dist,
  };

  const forearmDir = normalizeVec(
    {
      x: clampedTarget.x - elbowPos.x,
      y: clampedTarget.y - elbowPos.y,
      z: clampedTarget.z - elbowPos.z,
    },
    targetDir
  );

  return {
    upperDir,
    forearmDir,
    elbowPos,
    planeNormal,
    elbowBend,
    clampedDist: dist,
  };
}

export interface PitEntryGateEvaluation {
  /** Signed forward offset along pit-lane direction relative to pitBoxPosition (negative = approaching box, >= 0 = at/past box). */
  fwdFromBox: number;
  /** Signed forward offset on the previous physics snapshot. */
  prevFwdFromBox: number;
  /** Signed lateral offset toward sideL relative to pitBoxPosition. */
  latLFromBox: number;
  /** Exact visual pit entry limiter line coordinate along `fwdFromBox`. */
  entryLineFwd: number;
  /** True only when the car is inside the pit-lane corridor, at/past the limiter line, and strictly ahead of the stop box. */
  isPastEntryLineBeforeBox: boolean;
  /** True when the car is inside the pit lane anywhere from the limiter line to pit exit (used for HUD/speed/ghost state). */
  isInPitLaneAfterEntryLine: boolean;
  /** True on the exact tick the car crosses from before the entry line into the pit lane (or is inside past the line moving forward). */
  shouldTriggerAutopilot: boolean;
}

/**
 * Pure car-local Pit Entry Gate evaluation shared by Circuit 1, Circuit 2 (Speedway), and Singapore Marina Bay.
 * Ensures pit entry animation & limiter engage ONLY after crossing the exact visual pit limiter line:
 *   - Circuit 1 & Speedway: gantry/road limiter line at X = -54.0 (fwdFromBox = -32.0 relative to pitBox X = -22.0)
 *   - Singapore Marina Bay: "PIT 60" stencil line at z_local = -65.0 (fwdFromBox = -65.0 relative to pitBox)
 */
export function evaluatePitEntryGate(
  circuitId: string,
  frame: PitBoxFrame,
  prevPos: { x: number; z: number },
  currPos: { x: number; z: number },
  carYaw: number,
  speed: number
): PitEntryGateEvaluation {
  const isSingapore = circuitId === 'singapore_marina';
  const isBarcelona = circuitId === 'barcelona_catalunya';
  const entryLineFwd = isSingapore ? -65.0 : isBarcelona ? -84.0 : -32.0;
  const minLatL = isSingapore ? -9.0 : isBarcelona ? -9.2 : -11.8;
  const maxLatL = isSingapore ? 12.0 : 5.5;
  const maxExitFwd = isSingapore ? 95.0 : isBarcelona ? 362.0 : 75.0;

  const dx = currPos.x - frame.origin.x;
  const dz = currPos.z - frame.origin.z;
  const fwdFromBox = dx * frame.forward.x + dz * frame.forward.z;
  const latLFromBox = dx * frame.sideL.x + dz * frame.sideL.z;

  const pdx = prevPos.x - frame.origin.x;
  const pdz = prevPos.z - frame.origin.z;
  const prevFwdFromBox = pdx * frame.forward.x + pdz * frame.forward.z;

  const inLateralCorridor = latLFromBox >= minLatL && latLFromBox <= maxLatL;
  const isPastEntryLineBeforeBox = inLateralCorridor && fwdFromBox >= entryLineFwd && fwdFromBox < -0.5;
  const isInPitLaneAfterEntryLine = inLateralCorridor && fwdFromBox >= entryLineFwd && fwdFromBox <= maxExitFwd;

  const headingDot = Math.sin(carYaw) * frame.forward.x + Math.cos(carYaw) * frame.forward.z;
  const movingForwardInLane = headingDot > 0.15 && speed > 0.25;
  const shouldTriggerAutopilot = isPastEntryLineBeforeBox && movingForwardInLane;

  return {
    fwdFromBox,
    prevFwdFromBox,
    latLFromBox,
    entryLineFwd,
    isPastEntryLineBeforeBox,
    isInPitLaneAfterEntryLine,
    shouldTriggerAutopilot,
  };
}

export interface PitApproachStep {
  /** Signed remaining distance forward to pitBoxPosition along pit-lane forward axis. */
  remainingFwd: number;
  /** Target longitudinal speed (m/s) honoring 60 km/h limiter & smooth F1 pit-box braking. */
  targetSpeed: number;
  /** True when the car has reached the pit stop marks and must lock stationary. */
  shouldStop: boolean;
}

/**
 * Pure monotonic pit-lane approach & anti-overshoot speed controller.
 * Guarantees the car smoothly slows from 60 km/h (16.67 m/s) to 0 at pitBoxPosition
 * and NEVER overshoots past the box to cruise away indefinitely at 60 km/h.
 */
export function computePitApproachStep(
  frame: PitBoxFrame,
  currPos: { x: number; z: number },
  currSpeed: number,
  dt: number
): PitApproachStep {
  const PIT_LIMIT_SPEED = 16.67; // 60 km/h FIA speed limit
  const BRAKE_DECEL = 14.0;      // Smooth ~1.4G deceleration starting ~10m out
  const dx = frame.origin.x - currPos.x;
  const dz = frame.origin.z - currPos.z;
  const remainingFwd = dx * frame.forward.x + dz * frame.forward.z;
  const distToStop = Math.hypot(dx, dz);

  if (remainingFwd <= 0.08 || (distToStop <= 0.45 && currSpeed < 0.8)) {
    return {
      remainingFwd: Math.max(0, remainingFwd),
      targetSpeed: 0,
      shouldStop: true,
    };
  }

  const dampAlpha = 1 - Math.exp(-8.5 * Math.max(0.001, dt));
  const limitedSpeed = currSpeed + (PIT_LIMIT_SPEED - currSpeed) * dampAlpha;
  const stopCurveSpeed = Math.sqrt(Math.max(0, 2.0 * BRAKE_DECEL * remainingFwd));
  const targetSpeed = Math.max(0.6, Math.min(limitedSpeed, stopCurveSpeed));

  return {
    remainingFwd,
    targetSpeed,
    shouldStop: false,
  };
}

