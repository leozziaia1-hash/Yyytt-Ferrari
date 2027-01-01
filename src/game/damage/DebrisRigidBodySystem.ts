/**
 * DebrisRigidBodySystem.ts - Persistent 3D Detached Car Part Physics & Track Hazard Engine
 *
 * Manages real cloned sub-assemblies (front wing endplates, cascade flaps, mainplanes, rear endplates)
 * detached during impacts or after tether failure:
 * - Centered precisely around each part's true 3D bounding-box center of mass (zero 2m lever-arm orbiting)
 * - Exact quaternion-projected ground support height + flat-panel topple settling (zero floating or clipping)
 * - Inherits exact linear + rotational car velocity (v + omega x r) + shear kick
 * - Bounces off asphalt and static track barriers via CollisionSubsystem spatial grid
 * - Emits titanium impact sparks & fine carbon micro-splinters on hard landings
 * - Persists on track as FIFO hazards that get kicked aside and can puncture tires at racing speed
 */

import * as THREE from 'three';
import { CollisionSubsystem } from '../collisions/CollisionSubsystem';
import { ParticleSystem } from '../particles/ParticleSystem';
import { EngineSound } from '../audio/EngineSound';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import {
  DETACHABLE_PART_SPECS,
  DetachablePartId,
  RigidDebrisKinematics,
  computeSupportHalfHeightFromQuat,
  evaluateDebrisWheelContact,
  stepRigidDebris,
} from './DebrisMath';

// Shared by identity with race control. A panel stays with the incident
// that created it even if it skids into a different marshal sector.
export type RecoverySite = { x: number; z: number; age: number };

interface ActiveDebrisEntry {
  site?: RecoverySite;
  partId: DetachablePartId;
  root: THREE.Group;
  body: RigidDebrisKinematics;
  halfX: number;
  halfY: number;
  halfZ: number;
  /** Local unit axis index (0=X, 1=Y, 2=Z) corresponding to thinnest thickness so panel settles flat */
  thinAxis: 0 | 1 | 2;
  punctureRisk: number;
  originX: number;
  originZ: number;
  reserved?: MarshalLoad;
  collectedFrom?: THREE.Vector3;
  restRotation?: THREE.Quaternion;
  stowed?: boolean;
  lastKickTime: number;
  lastSlideFxTime: number;
  ownerTag: string;
}

export type MarshalLoad = {
  parts: ActiveDebrisEntry[];
  centre: THREE.Vector3;
  large: boolean;
};

export class DebrisRigidBodySystem {
  public readonly group = new THREE.Group();
  private active: ActiveDebrisEntry[] = [];
  private maxActive = 28;
  private readonly _stepEvent = { bouncedOnGround: false, bounceSpeed: 0 };
  private readonly _scratchPos = new THREE.Vector3();
  private readonly _scratchNorm = new THREE.Vector3(0, 1, 0);
  private readonly _scratchVel = new THREE.Vector3();
  private readonly _scratchBox = new THREE.Box3();
  private readonly _scratchSize = new THREE.Vector3();
  private readonly _scratchAxis = new THREE.Vector3();
  private readonly _scratchWorldUp = new THREE.Vector3(0, 1, 0);
  private readonly _scratchAlignQuat = new THREE.Quaternion();
  private readonly _scratchDeltaEuler = new THREE.Quaternion();
  private readonly _scratchEuler = new THREE.Euler();

  constructor(maxActive: number = 28) {
    this.group.name = 'DebrisRigidBodySystem';
    this.maxActive = Math.max(8, Math.min(40, maxActive));
  }

  public setMaxActive(limit: number): void {
    this.maxActive = Math.max(8, Math.min(40, Math.floor(limit)));
    while (this.active.length > this.maxActive) {
      this.evict();
    }
  }

  private evict() {
    // A second impact must not steal a piece from a marshal's hands.
    const free = this.active.findIndex((e) => !e.reserved);
    const [entry] = this.active.splice(Math.max(0, free), 1);
    this.removeEntry(entry);
  }

  // Called on the race clock so a skipped camera frame or a failed draw
  // cannot leave an invisible tyre hazard. Only claim fresh breakages.
  manageIncident(site: RecoverySite, expired: boolean) {
    let pending = false;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const e = this.active[i];
      if (!e.site && site.age <= 1.5 && Math.hypot(e.originX - site.x, e.originZ - site.z) <= 12)
        e.site = site;
      if (e.site !== site) continue;
      if (expired) {
        this.removeEntry(e);
        this.active.splice(i, 1);
      } else pending = true;
    }
    return pending;
  }

  // After the last safe departure time, clear stranded pieces outside
  // the shot. Leave every load still in a worker's hands alone.
  clearOffCamera(site: RecoverySite, view: THREE.Frustum) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const e = this.active[i];
      if (e.site !== site || e.reserved) continue;
      this.bounds.center.copy(e.root.position);
      this.bounds.radius = Math.hypot(e.halfX, e.halfY, e.halfZ) + 1;
      if (view.intersectsSphere(this.bounds)) continue;
      this.removeEntry(e);
      this.active.splice(i, 1);
    }
  }
  private readonly bounds = new THREE.Sphere();

  // Follow the most substantial detached panel through flight. Associate by
  // break point as well as landing point, so a long slide isn't lost.
  public focus(
    x: number,
    z: number,
    owner?: string,
    site?: RecoverySite,
    blocked?: (x: number, z: number) => boolean
  ) {
    let choice: ActiveDebrisEntry | undefined;
    let best = -Infinity;
    for (const e of this.active) {
      if (e.reserved || e.collectedFrom || (owner && e.ownerTag !== owner)) continue;
      const d = Math.min(Math.hypot(e.originX - x, e.originZ - z), Math.hypot(e.body.x - x, e.body.z - z));
      if (site ? e.site !== site : d > 12) continue;
      if (blocked?.(e.body.x, e.body.z)) continue;
      const score = e.body.mass + e.body.radius - 0.06 * d;
      if (score > best) {
        choice = e;
        best = score;
      }
    }
    return choice?.root;
  }

  public reserve(
    x: number,
    z: number,
    site?: RecoverySite,
    blocked?: (x: number, z: number) => boolean
  ): MarshalLoad | undefined {
    const lead = this.focus(x, z, undefined, site, blocked);
    if (!lead) return;
    const first = this.active.find((e) => e.root === lead)!;
    const parts = [first];

    const large = Math.max(first.halfX, first.halfY, first.halfZ) > 0.35;
    for (const e of this.active) {
      if (large || parts.length >= 4) break;
      if (
        e === first ||
        e.site !== first.site ||
        blocked?.(e.body.x, e.body.z) ||
        e.reserved ||
        e.collectedFrom ||
        e.root.position.distanceToSquared(lead.position) > 1.15 ** 2 ||
        Math.max(e.halfX, e.halfY, e.halfZ) > 0.35
      )
        continue;

      parts.push(e);
    }
    const load = { parts, centre: lead.position.clone(), large };
    for (const e of parts) e.reserved = load;
    return load;
  }

  public carry(load: MarshalLoad, grip: THREE.Vector3, progress: number, yaw: number) {
    if (progress <= 0) return;
    let height = 0;
    for (const e of load.parts) {
      if (e.root.parent !== this.group || e.reserved !== load) continue;
      if (!e.collectedFrom) {
        // A bouncing panel can escape the bundle between dispatch and pickup.
        // Leave it available for another marshal instead of pulling it through air.
        if (e.root.position.distanceToSquared(grip) > 1.85 ** 2) {
          e.reserved = undefined;
          continue;
        }
        e.collectedFrom = e.root.position.clone();
        e.restRotation = e.root.quaternion.clone();
      }
      const thickness = Math.min(e.halfX, e.halfY, e.halfZ);
      this._scratchPos.copy(grip);
      this._scratchPos.y += height + thickness;
      height += 2 * thickness + 0.008;
      e.root.position.lerpVectors(e.collectedFrom, this._scratchPos, progress);
      e.root.position.y += (load.large ? 0.11 : 0.055) * Math.sin(Math.PI * progress);
      this._scratchAxis.set(0, 0, 0).setComponent(e.thinAxis, 1);
      this._scratchAlignQuat.setFromUnitVectors(this._scratchAxis, this._scratchWorldUp);
      this._scratchEuler.set(0, yaw + (e.halfZ > e.halfX ? Math.PI / 2 : 0), 0);
      this._scratchAlignQuat.premultiply(this._scratchDeltaEuler.setFromEuler(this._scratchEuler));
      e.root.quaternion.slerpQuaternions(e.restRotation!, this._scratchAlignQuat, progress);
      e.stowed = progress >= 1;
    }
  }

  public hasLoad(load: MarshalLoad) {
    return load.parts.some((e) => e.reserved === load && e.root.parent === this.group);
  }

  public unload(load: MarshalLoad) {
    for (const e of load.parts) {
      const i = this.active.indexOf(e);
      if (i < 0 || e.reserved !== load) continue;
      e.reserved = undefined;
      if (!e.stowed) {
        if (e.collectedFrom) e.root.position.copy(e.collectedFrom);
        if (e.restRotation) e.root.quaternion.copy(e.restRotation);
        e.collectedFrom = e.restRotation = undefined;
        continue;
      }
      this.removeEntry(e);
      this.active.splice(i, 1);
    }
  }

  // Never delete an uncollected part based only on its spawn coordinates.
  public sweep(x: number, z: number, radius = 12) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const e = this.active[i];
      if (e.reserved || !e.stowed || Math.hypot(e.originX - x, e.originZ - z) > radius) continue;
      this.removeEntry(e);
      this.active.splice(i, 1);
    }
  }

  public getActiveCount(): number {
    return this.active.length;
  }

  /**
   * Spawns a real detached car sub-assembly centered at its geometric CoM with exact ground support bounds.
   */
  public spawnDetachedPart(
    partId: DetachablePartId,
    meshClone: THREE.Group,
    worldPos: THREE.Vector3,
    worldQuat: THREE.Quaternion,
    carPhysics: Pick<VehiclePhysics, 'position' | 'yaw' | 'speed' | 'lateralSpeed' | 'angularVelocity'>,
    ownerTag: string = 'player',
    origin = carPhysics.position
  ): void {
    const spec = DETACHABLE_PART_SPECS[partId];

    while (this.active.length >= this.maxActive) {
      this.evict();
    }

    meshClone.position.copy(worldPos);
    meshClone.quaternion.copy(worldQuat);
    meshClone.visible = true;
    meshClone.updateMatrixWorld(true);

    // Derive local half-extents (preferred from CarModel precomputed metadata, fallback via local AABB)
    let halfX = spec.radius * 0.85;
    let halfY = spec.radius * 0.35;
    let halfZ = spec.radius * 0.85;
    const precomputedHalf = meshClone.userData?.halfExtents as THREE.Vector3 | undefined;
    if (precomputedHalf) {
      halfX = Math.max(0.015, precomputedHalf.x);
      halfY = Math.max(0.015, precomputedHalf.y);
      halfZ = Math.max(0.015, precomputedHalf.z);
    } else {
      const savedQuat = meshClone.quaternion.clone();
      meshClone.quaternion.identity();
      meshClone.position.set(0, 0, 0);
      meshClone.updateMatrixWorld(true);
      this._scratchBox.setFromObject(meshClone);
      if (!this._scratchBox.isEmpty()) {
        this._scratchBox.getSize(this._scratchSize);
        halfX = Math.max(0.015, this._scratchSize.x * 0.5);
        halfY = Math.max(0.015, this._scratchSize.y * 0.5);
        halfZ = Math.max(0.015, this._scratchSize.z * 0.5);
      }
      meshClone.position.copy(worldPos);
      meshClone.quaternion.copy(savedQuat);
      meshClone.updateMatrixWorld(true);
    }

    let thinAxis: 0 | 1 | 2 = 1;
    if (halfX <= halfY && halfX <= halfZ) thinAxis = 0;
    else if (halfZ <= halfX && halfZ <= halfY) thinAxis = 2;

    const initialSupport = computeSupportHalfHeightFromQuat(
      worldQuat.x,
      worldQuat.y,
      worldQuat.z,
      worldQuat.w,
      halfX,
      halfY,
      halfZ
    );

    const sinY = Math.sin(carPhysics.yaw);
    const cosY = Math.cos(carPhysics.yaw);
    const rightX = cosY;
    const rightZ = -sinY;

    const rX = worldPos.x - origin.x;
    const rZ = worldPos.z - origin.z;

    const baseVx = sinY * carPhysics.speed + cosY * carPhysics.lateralSpeed + carPhysics.angularVelocity * rZ;
    const baseVz = cosY * carPhysics.speed - sinY * carPhysics.lateralSpeed - carPhysics.angularVelocity * rX;

    const sideSign = spec.shearOutwardSpeed >= 0 ? 1 : -1;
    const outwardJitter = spec.shearOutwardSpeed * (0.75 + Math.random() * 0.55);

    this.group.add(meshClone);

    const entry: ActiveDebrisEntry = {
      partId,
      root: meshClone,
      halfX,
      halfY,
      halfZ,
      thinAxis,
      ownerTag,
      originX: worldPos.x,
      originZ: worldPos.z,
      punctureRisk: spec.punctureRisk,
      lastKickTime: performance.now() * 0.001,
      lastSlideFxTime: 0,
      body: {
        x: worldPos.x,
        y: Math.max(initialSupport + 0.01, worldPos.y),
        z: worldPos.z,
        vx: baseVx * 0.85 + rightX * outwardJitter + (Math.random() - 0.5) * 1.4,
        vy: spec.shearUpSpeed * (0.75 + Math.random() * 0.4) + Math.min(2.6, Math.abs(carPhysics.speed) * 0.045),
        vz: baseVz * 0.85 + rightZ * outwardJitter + (Math.random() - 0.5) * 1.4,
        angVx: (Math.random() - 0.5) * 9.5,
        angVy: sideSign * (3.2 + Math.random() * 5.8),
        angVz: (Math.random() - 0.5) * 10.5,
        radius: spec.radius,
        mass: spec.mass,
        aeroArea: spec.aeroArea,
        halfX,
        halfY,
        halfZ,
        isSleeping: false,
        restTimer: 0,
      },
    };

    this.active.push(entry);
  }

  /**
   * Advances physics, barrier rebounds, flat ground settling, sparks/audio on bounce, and sleeping state.
   */
  public update(
    dt: number,
    collisionSubsystem: CollisionSubsystem,
    particles?: ParticleSystem,
    audio?: EngineSound,
    floor: number | ((x: number, z: number) => number) = 0.0
  ): void {
    const count = this.active.length;
    if (count === 0) return;

    const nowMs = performance.now();

    for (let i = 0; i < count; i++) {
      const entry = this.active[i];
      const b = entry.body;
      if (entry.collectedFrom) continue;
      if (b.isSleeping) continue;
      const groundY = typeof floor === 'function' ? floor(b.x, b.z) : floor;

      // Apply angular spin cleanly in quaternion space (zero gimbal-lock drift)
      this._scratchEuler.set(b.angVx * dt, b.angVy * dt, b.angVz * dt, 'XYZ');
      this._scratchDeltaEuler.setFromEuler(this._scratchEuler);
      entry.root.quaternion.premultiply(this._scratchDeltaEuler).normalize();

      const supportY = computeSupportHalfHeightFromQuat(
        entry.root.quaternion.x,
        entry.root.quaternion.y,
        entry.root.quaternion.z,
        entry.root.quaternion.w,
        entry.halfX,
        entry.halfY,
        entry.halfZ
      );

      stepRigidDebris(b, dt, groundY, this._stepEvent, supportY);

      // Gentle gravity flat-panel settling when touching or sliding on asphalt so panels never balance upright
      const groundContactY = groundY + supportY;
      if (b.y <= groundContactY + 0.045) {
        if (entry.thinAxis === 0) this._scratchAxis.set(1, 0, 0);
        else if (entry.thinAxis === 1) this._scratchAxis.set(0, 1, 0);
        else this._scratchAxis.set(0, 0, 1);

        this._scratchAxis.applyQuaternion(entry.root.quaternion);
        if (this._scratchAxis.y < 0) this._scratchAxis.negate();

        if (this._scratchAxis.y < 0.996) {
          this._scratchAlignQuat.setFromUnitVectors(this._scratchAxis, this._scratchWorldUp);
          this._scratchAlignQuat.multiply(entry.root.quaternion);
          const settleLerp = Math.min(0.35, dt * 8.5);
          entry.root.quaternion.slerp(this._scratchAlignQuat, settleLerp).normalize();

          // Re-clamp Y cleanly to exact settled bottom support so panel stays flush with tarmac
          const newSupportY = groundY + computeSupportHalfHeightFromQuat(
            entry.root.quaternion.x,
            entry.root.quaternion.y,
            entry.root.quaternion.z,
            entry.root.quaternion.w,
            entry.halfX,
            entry.halfY,
            entry.halfZ
          );
          if (b.y < newSupportY) b.y = newSupportY;
          else if (b.y > newSupportY && b.vy === 0) b.y = newSupportY;
        }
      }

      // Static barrier bounce using the existing O(1) spatial grid
      const obsList = collisionSubsystem.getObstaclesNear(b.x, b.z);
      for (let o = 0; o < obsList.length; o++) {
        const obs = obsList[o];
        if (!obs.isWallSegment || !obs.p1 || !obs.p2) continue;
        if (
          b.x < (obs.minX ?? -9999) - 1.5 ||
          b.x > (obs.maxX ?? 9999) + 1.5 ||
          b.z < (obs.minZ ?? -9999) - 1.5 ||
          b.z > (obs.maxZ ?? 9999) + 1.5
        ) {
          continue;
        }
        const x1 = obs.p1.x;
        const z1 = obs.p1.z;
        const dx = obs.dx ?? obs.p2.x - x1;
        const dz = obs.dz ?? obs.p2.z - z1;
        const lenSq = obs.lengthSq ?? (dx * dx + dz * dz);
        const t = Math.max(0, Math.min(1, ((b.x - x1) * dx + (b.z - z1) * dz) / (lenSq || 1)));
        const cx = x1 + t * dx;
        const cz = z1 + t * dz;
        const ndx = b.x - cx;
        const ndz = b.z - cz;
        const distSq = ndx * ndx + ndz * ndz;
        const minD = b.radius + 0.5;
        if (distSq < minD * minD) {
          const dist = Math.sqrt(distSq) || 0.001;
          const nx = ndx / dist;
          const nz = ndz / dist;
          b.x += nx * (minD - dist);
          b.z += nz * (minD - dist);
          const vn = b.vx * nx + b.vz * nz;
          if (vn < 0) {
            b.vx -= 1.38 * vn * nx;
            b.vz -= 1.38 * vn * nz;
            b.vx *= 0.78;
            b.vz *= 0.78;
            b.angVy += vn * 0.45;
          }
        }
      }

      entry.root.position.set(b.x, b.y, b.z);

      if (this._stepEvent.bouncedOnGround && this._stepEvent.bounceSpeed > 2.4) {
        this._scratchPos.set(b.x, groundY + 0.03, b.z);
        this._scratchVel.set(b.vx, b.vy, b.vz);
        if (particles) {
          particles.emitSparks(this._scratchPos, this._scratchNorm, Math.min(7, Math.floor(this._stepEvent.bounceSpeed * 1.1)));
          particles.emitCarbonDebrisBurst(this._scratchPos, this._scratchNorm, this._scratchVel, 2);
        }
        if (audio && this._stepEvent.bounceSpeed > 4.2) {
          audio.triggerCrash(Math.min(10, this._stepEvent.bounceSpeed * 0.7), 'carbon_f1');
        }
      } else if (particles && b.y <= groundY + supportY + 0.03) {
        const hSpeed = Math.hypot(b.vx, b.vz);
        if (hSpeed > 4.8 && nowMs - entry.lastSlideFxTime > 95) {
          entry.lastSlideFxTime = nowMs;
          this._scratchPos.set(b.x, groundY + 0.025, b.z);
          this._scratchVel.set(b.vx, 0.2, b.vz);
          particles.emitSparks(this._scratchPos, this._scratchNorm, 2);
          particles.emitResinDustPuff(this._scratchPos, this._scratchNorm, 1, 0.35, 0.28);
        }
      }
    }
  }

  /**
   * Checks player wheels against on-track carbon debris pieces.
   * Kicks debris aside physically and risks puncturing a tire at racing speeds (> 90 km/h).
   */
  public checkVehicleTireHazards(
    physics: VehiclePhysics,
    wheelWorldPositions: readonly THREE.Vector3[],
    particles?: ParticleSystem,
    audio?: EngineSound
  ): void {
    const count = this.active.length;
    if (count === 0) return;

    const speedMs = Math.abs(physics.speed);
    const speedKmh = speedMs * 3.6;
    if (speedKmh < 18) return;

    const now = performance.now() * 0.001;
    const sinY = Math.sin(physics.yaw);
    const cosY = Math.cos(physics.yaw);
    const carVx = sinY * physics.speed + cosY * physics.lateralSpeed;
    const carVz = cosY * physics.speed - sinY * physics.lateralSpeed;

    for (let i = 0; i < count; i++) {
      const entry = this.active[i];
      if (entry.site || entry.collectedFrom || now - entry.lastKickTime < 0.75) continue;

      const b = entry.body;
      for (let w = 0; w < wheelWorldPositions.length; w++) {
        const wp = wheelWorldPositions[w];
        const hit = evaluateDebrisWheelContact(b.x, b.y, b.z, b.radius, wp.x, wp.z, 0.38);
        if (!hit.hit) continue;

        entry.lastKickTime = now;
        b.isSleeping = false;
        b.restTimer = 0;

        const nx = hit.dx / hit.dist;
        const nz = hit.dz / hit.dist;
        b.vx = carVx * 0.55 + nx * (4.5 + speedMs * 0.14) + (Math.random() - 0.5) * 3.0;
        b.vz = carVz * 0.55 + nz * (4.5 + speedMs * 0.14) + (Math.random() - 0.5) * 3.0;
        b.vy = 2.2 + Math.min(4.2, speedMs * 0.07);
        b.angVx = (Math.random() - 0.5) * 14.0;
        b.angVy = (Math.random() - 0.5) * 10.0;
        b.angVz = (Math.random() - 0.5) * 14.0;

        this._scratchPos.set(b.x, 0.05, b.z);
        this._scratchVel.set(b.vx, b.vy, b.vz);
        if (particles) {
          particles.emitCarbonDebrisBurst(this._scratchPos, this._scratchNorm, this._scratchVel, 4);
        }
        if (audio) {
          audio.triggerCrash(Math.min(11, 3.0 + speedMs * 0.12), 'carbon_f1');
        }

        if (speedKmh > 90 && !physics.isPunctured[w]) {
          const chance = entry.punctureRisk * Math.min(0.45, (speedKmh - 85) / 420);
          if (Math.random() < chance) {
            physics.isPunctured[w] = true;
            if (physics.onTireBlowout) physics.onTireBlowout(w);
          }
        }
        break;
      }
    }
  }

  private removeEntry(entry: ActiveDebrisEntry): void {
    this.group.remove(entry.root);
    entry.root.clear();
  }

  public clear(): void {
    for (let i = 0; i < this.active.length; i++) {
      this.removeEntry(this.active[i]);
    }
    this.active.length = 0;
  }

  public dispose(): void {
    this.clear();
  }
}
