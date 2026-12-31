import * as THREE from 'three';
import { MathPool } from '../utils/MathPool';
import { PitStopManager } from '../pit/PitStopManager';
import { buildPitBoxFrame } from '../pit/PitBoxLayoutMath';
import { computePitBroadcastShot } from './PitCameraDirectorMath';

export type CameraViewMode = 'chase' | 'hood' | 'bumper' | 'orbit';
export type CameraDistanceMode = 'near' | 'medium' | 'far';

export interface CameraDistPreset {
  baseDist: number;
  baseHeight: number;
  lookAhead: number;
  targetY: number;
}

/**
 * CameraSystem - High-performance Camera Choreography & Visual Feedback
 * Manages multiple driver perspectives, dynamic TV broadcast angles,
 * high-speed aerodynamic buffeting, and seamless FOV scaling with ZERO allocations.
 */
export class CameraSystem {
  public camera: THREE.PerspectiveCamera;
  public rearView = false;
  public cameraMode: CameraViewMode = 'chase';
  public cameraDistance: CameraDistanceMode = 'medium';

  public readonly cameraPos = new THREE.Vector3();
  public readonly cameraTarget = new THREE.Vector3();
  public smoothedCamYaw: number = 0;
  public currentTargetFov: number = 58.0;
  public speedBuffetingTime: number = 0;
  private lastPitShot?: string;
  public cameraTrauma: number = 0;

  private static readonly DIST_PRESETS: Record<CameraDistanceMode, CameraDistPreset> = {
    near: { baseDist: 5.55, baseHeight: 1.68, lookAhead: 3.2, targetY: 0.24 },
    medium: { baseDist: 6.62, baseHeight: 2.25, lookAhead: 3.85, targetY: 0.40 },
    far: { baseDist: 8.9, baseHeight: 3.25, lookAhead: 6, targetY: 0.72 },
  };

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  public setCameraMode(mode: CameraViewMode): void {
    this.cameraMode = mode;
  }

  public setCameraDistance(distance: CameraDistanceMode): void {
    this.cameraDistance = distance;
    this.setCameraMode('chase');
  }

  public nextCameraDistance(): CameraDistanceMode {
    const distances: CameraDistanceMode[] = ['near', 'medium', 'far'];
    const idx = distances.indexOf(this.cameraDistance);
    this.cameraDistance = distances[(idx + 1) % distances.length];
    this.setCameraMode('chase');
    return this.cameraDistance;
  }

  public nextCameraMode(): CameraViewMode {
    const modes: CameraViewMode[] = ['chase', 'hood', 'bumper', 'orbit'];
    const idx = modes.indexOf(this.cameraMode);
    const next = modes[(idx + 1) % modes.length];
    this.setCameraMode(next);
    return this.cameraMode;
  }

  public addTrauma(amount: number): void {
    this.cameraTrauma = Math.min(1.0, this.cameraTrauma + amount);
  }

  public resetToPose(x: number, y: number, z: number, yaw: number): void {
    this.smoothedCamYaw = yaw;
    const forwardX = Math.sin(yaw);
    const forwardZ = Math.cos(yaw);
    this.cameraPos.set(x - forwardX * 7.0, y + 2.2, z - forwardZ * 7.0);
    this.cameraTarget.set(x + forwardX * 5.0, y + 0.85, z + forwardZ * 5.0);
    this.camera.position.copy(this.cameraPos);
    this.camera.lookAt(this.cameraTarget);
  }

  public update(
    dt: number,
    carPos: THREE.Vector3,
    yaw: number,
    speed: number,
    isDrifting: boolean,
    pitStop: PitStopManager,
    grade = 0
  ): void {
    const speedKmh = Math.abs(speed) * 3.6;
    const forwardX = Math.sin(yaw);
    const forwardZ = Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);

    const isPitEntryAutopilot = pitStop.phase === 'entry_autopilot';
    const isStationaryPitService =
      pitStop.phase === 'docking' ||
      pitStop.phase === 'jacks_up' ||
      pitStop.phase === 'servicing' ||
      pitStop.phase === 'jacks_down';
    if (!isStationaryPitService) this.lastPitShot = undefined;
    const isReleased =
      pitStop.phase === 'released' ||
      pitStop.phase === 'exit_autopilot' ||
      (pitStop.phase === 'none' && pitStop.greenLightAlertTimer > 0);

    // 1. Single Unified Dynamic FOV Target
    let targetFov = 58.0;
    if (isPitEntryAutopilot) {
      targetFov = 66.0;
    } else if (isStationaryPitService) {
      targetFov = 62.0;
    } else if (isReleased) {
      targetFov = 58.0;
    } else {
      const baseFov = this.cameraMode === 'hood' ? 62 : this.cameraMode === 'bumper' ? 68 : 58;
      const speedRatio = Math.min(1.0, speedKmh / 350);
      targetFov = baseFov + Math.pow(speedRatio, 1.25) * 14.0;
    }
    this.currentTargetFov = targetFov;

    // Synchronize smoothedCamYaw during pit service and non-chase modes to avoid angular snap on handover
    if (isStationaryPitService || isPitEntryAutopilot || this.cameraMode !== 'chase') {
      let preYawDiff = yaw - this.smoothedCamYaw;
      while (preYawDiff > Math.PI) preYawDiff -= Math.PI * 2;
      while (preYawDiff < -Math.PI) preYawDiff += Math.PI * 2;
      this.smoothedCamYaw += preYawDiff * Math.min(1.0, 10.0 * dt);
    }

    // 2. DYNAMIC PIT ENTRY CHASE & TRACKING CAM
    if (isPitEntryAutopilot) {
      pitStop.broadcastCamName = 'CÁMARA PIT LANE · SEGUIMIENTO 60 KM/H';

      const chaseDist = 5.8;
      const idealCamX = carPos.x - forwardX * chaseDist;
      const idealCamY = carPos.y + 2.25;
      const idealCamZ = carPos.z - forwardZ * chaseDist;

      const idealTargetX = carPos.x + forwardX * 4.2;
      const idealTargetY = carPos.y + 0.95;
      const idealTargetZ = carPos.z + forwardZ * 4.2;

      const camPosLerp = 1.0 - Math.exp(-9.0 * dt);
      const camTargetLerp = 1.0 - Math.exp(-10.0 * dt);

      this.cameraPos.x += (idealCamX - this.cameraPos.x) * camPosLerp;
      this.cameraPos.y += (idealCamY - this.cameraPos.y) * camPosLerp;
      this.cameraPos.z += (idealCamZ - this.cameraPos.z) * camPosLerp;

      this.cameraTarget.x += (idealTargetX - this.cameraTarget.x) * camTargetLerp;
      this.cameraTarget.y += (idealTargetY - this.cameraTarget.y) * camTargetLerp;
      this.cameraTarget.z += (idealTargetZ - this.cameraTarget.z) * camTargetLerp;

      const entryFovDelta = (this.currentTargetFov - this.camera.fov) * Math.min(1.0, 6.5 * dt);
      if (Math.abs(entryFovDelta) > 0.002) {
        this.camera.fov += entryFovDelta;
        this.camera.updateProjectionMatrix();
      }
      this.camera.position.copy(this.cameraPos);
      this.camera.lookAt(this.cameraTarget);
      return;
    }
    // 3. TV TRACKSIDE BROADCAST CAM: CAR-LOCAL MULTI-ANGLE DIRECTOR
    else if (isStationaryPitService) {
      const incomingTrauma = pitStop.consumePendingCameraTrauma();
      if (incomingTrauma > 0) {
        this.addTrauma(incomingTrauma);
      }

      const frame = buildPitBoxFrame(pitStop.pitBoxPosition, pitStop.pitBoxYaw);
      const shot = computePitBroadcastShot(frame, {
        phase: pitStop.phase,
        elapsedTime: pitStop.elapsedTime,
        totalDuration: pitStop.totalDuration,
        carElevatedY: pitStop.carElevatedY,
        needsFrontWingSwap: pitStop.pitNeedsFrontWingSwap,
        needsRearWingRepair: pitStop.pitNeedsRearWingRepair,
        tyreServiceDuration: pitStop.tyreServiceDuration,
        isPrepared: pitStop.isPreparedPitStop,
      });

      pitStop.broadcastCamName = shot.label;
      const portraitScale = THREE.MathUtils.clamp(1.13 / this.camera.aspect, 1, 2.1);
      this.currentTargetFov = 2 * THREE.MathUtils.radToDeg(
        Math.atan(Math.tan(THREE.MathUtils.degToRad(shot.fov * .5)) * portraitScale)
      );

      // Cut between cameras so the lens never travels through the cockpit
      // or crew. Smooth dolly and tracking movement within a single shot.
      const cut = shot.id !== this.lastPitShot;
      this.lastPitShot = shot.id;
      const camPosLerp = cut ? 1 : 1.0 - Math.exp(-5.8 * dt);
      const camTargetLerp = cut ? 1 : 1.0 - Math.exp(-7.2 * dt);

      this.cameraPos.x += (shot.position.x - this.cameraPos.x) * camPosLerp;
      this.cameraPos.y += (shot.position.y - this.cameraPos.y) * camPosLerp;
      this.cameraPos.z += (shot.position.z - this.cameraPos.z) * camPosLerp;

      this.cameraTarget.x += (shot.target.x - this.cameraTarget.x) * camTargetLerp;
      this.cameraTarget.y += (shot.target.y - this.cameraTarget.y) * camTargetLerp;
      this.cameraTarget.z += (shot.target.z - this.cameraTarget.z) * camTargetLerp;

      const fovDelta = (this.currentTargetFov - this.camera.fov) * (cut ? 1 : Math.min(1.0, 6.5 * dt));
      if (Math.abs(fovDelta) > 0.002) {
        this.camera.fov += fovDelta;
        this.camera.updateProjectionMatrix();
      }

      this.camera.position.copy(this.cameraPos);
      this.camera.lookAt(this.cameraTarget);

      // Visceral micro-shake for jack lift, wheel-gun torque bursts, wing lock & tarmac slam
      if (this.cameraTrauma > 0.005) {
        const shake = this.cameraTrauma * this.cameraTrauma;
        this.camera.rotation.z += (Math.random() - 0.5) * shake * 0.018;
        this.camera.rotation.x += (Math.random() - 0.5) * shake * 0.024;
        this.camera.position.y += (Math.random() - 0.5) * shake * 0.045;
        this.cameraTrauma *= Math.exp(-dt * 12.0);
      }
      return;
    }
    // 3.5. DYNAMIC LAUNCH CAM & SEAMLESS HANDOVER (RELEASED PHASE)
    else if (isReleased) {
      pitStop.broadcastCamName = 'SALIDA DE BOXES · LANZAMIENTO';
      const distConfig = CameraSystem.DIST_PRESETS[this.cameraDistance];
      const aspect = this.camera.aspect;
      const isPortrait = aspect < 1.0;
      const portraitDistFactor = isPortrait ? Math.max(1.30, 1.0 + (1.0 - aspect) * 0.65) : 1.0;
      const portraitHeightFactor = isPortrait ? 1.28 : 1.0;

      const effectiveDist = distConfig.baseDist * portraitDistFactor;
      const effectiveHeight = distConfig.baseHeight * portraitHeightFactor;
      const effectiveTargetY = distConfig.targetY * (isPortrait ? 1.15 : 1.0);

      // Smooth trailing yaw orientation aligned with smoothedCamYaw
      let yawDiff = yaw - this.smoothedCamYaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      this.smoothedCamYaw += yawDiff * Math.min(1.0, 14.0 * dt);

      const camForwardX = Math.sin(this.smoothedCamYaw);
      const camForwardZ = Math.cos(this.smoothedCamYaw);

      const currentRelX = this.cameraPos.x - carPos.x;
      const currentRelY = this.cameraPos.y - carPos.y;
      const currentRelZ = this.cameraPos.z - carPos.z;

      const targetRelX = -camForwardX * effectiveDist;
      const targetRelY = effectiveHeight;
      const targetRelZ = -camForwardZ * effectiveDist;

      const currentRelTgtX = this.cameraTarget.x - carPos.x;
      const currentRelTgtY = this.cameraTarget.y - carPos.y;
      const currentRelTgtZ = this.cameraTarget.z - carPos.z;

      const targetRelTgtX = camForwardX * distConfig.lookAhead;
      const targetRelTgtY = effectiveTargetY;
      const targetRelTgtZ = camForwardZ * distConfig.lookAhead;

      const blendRate = 1.0 - Math.exp(-12.0 * dt);
      const newRelX = THREE.MathUtils.lerp(currentRelX, targetRelX, blendRate);
      const newRelY = THREE.MathUtils.lerp(currentRelY, targetRelY, blendRate);
      const newRelZ = THREE.MathUtils.lerp(currentRelZ, targetRelZ, blendRate);

      const newRelTgtX = THREE.MathUtils.lerp(currentRelTgtX, targetRelTgtX, blendRate);
      const newRelTgtY = THREE.MathUtils.lerp(currentRelTgtY, targetRelTgtY, blendRate);
      const newRelTgtZ = THREE.MathUtils.lerp(currentRelTgtZ, targetRelTgtZ, blendRate);

      this.cameraPos.set(carPos.x + newRelX, carPos.y + newRelY, carPos.z + newRelZ);
      this.cameraTarget.set(carPos.x + newRelTgtX, carPos.y + newRelTgtY, carPos.z + newRelTgtZ);

      const relFovDelta = (this.currentTargetFov - this.camera.fov) * Math.min(1.0, 6.5 * dt);
      if (Math.abs(relFovDelta) > 0.002) {
        this.camera.fov += relFovDelta;
        this.camera.updateProjectionMatrix();
      }
      this.camera.position.copy(this.cameraPos);
      this.camera.lookAt(this.cameraTarget);
      if (this.cameraTrauma > 0.005) {
        const shake = this.cameraTrauma * this.cameraTrauma;
        this.camera.rotation.z += (Math.random() - 0.5) * shake * 0.015;
        this.camera.rotation.x += (Math.random() - 0.5) * shake * 0.018;
        this.cameraTrauma *= Math.exp(-dt * 12.0);
      }
      return;
    } else {
      pitStop.broadcastCamName = null;
    }

    // 4. PLAYER CONTROLLED CAMERAS
    if (this.cameraMode === 'chase') {
      const distConfig = CameraSystem.DIST_PRESETS[this.cameraDistance];

      // Mobile Portrait aspect ratio compensation
      const aspect = this.camera.aspect;
      const isPortrait = aspect < 1.0;
      const portraitDistFactor = isPortrait ? Math.max(1.30, 1.0 + (1.0 - aspect) * 0.65) : 1.0;
      const portraitHeightFactor = isPortrait ? 1.28 : 1.0;

      const effectiveDist = distConfig.baseDist * portraitDistFactor;
      const effectiveHeight = distConfig.baseHeight * portraitHeightFactor;
      const effectiveTargetY = distConfig.targetY * (isPortrait ? 1.15 : 1.0);

      // Smooth trailing yaw orientation
      let yawDiff = yaw - this.smoothedCamYaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      const yawLerp = 1.0 - Math.exp((isDrifting ? -10.0 : -14.0) * dt);
      this.smoothedCamYaw += yawDiff * yawLerp;

      const camForwardX = Math.sin(this.smoothedCamYaw);
      const camForwardZ = Math.cos(this.smoothedCamYaw);

      this.camera.position.set(
        carPos.x - camForwardX * effectiveDist,
        carPos.y + effectiveHeight - grade * effectiveDist,
        carPos.z - camForwardZ * effectiveDist
      );

      this.camera.lookAt(
        carPos.x + camForwardX * distConfig.lookAhead,
        carPos.y + effectiveTargetY + grade * distConfig.lookAhead,
        carPos.z + camForwardZ * distConfig.lookAhead
      );

      this.cameraPos.copy(this.camera.position);
      this.cameraTarget.set(
        carPos.x + camForwardX * distConfig.lookAhead,
        carPos.y + effectiveTargetY + grade * distConfig.lookAhead,
        carPos.z + camForwardZ * distConfig.lookAhead
      );

    } else if (this.cameraMode === 'hood') {
      this.camera.position.set(
        carPos.x + forwardX * 1.35,
        carPos.y + 0.68 + grade * 1.35,
        carPos.z + forwardZ * 1.35
      );
      this.camera.lookAt(
        carPos.x + forwardX * 40.0,
        carPos.y + 0.50 + grade * 40,
        carPos.z + forwardZ * 40.0
      );

    } else if (this.cameraMode === 'bumper') {
      this.camera.position.set(
        carPos.x + forwardX * 3.02,
        carPos.y + 0.40 + grade * 3.02,
        carPos.z + forwardZ * 3.02
      );
      this.camera.lookAt(
        carPos.x + forwardX * 45.0,
        carPos.y + 0.38 + grade * 45,
        carPos.z + forwardZ * 45.0
      );

    } else if (this.cameraMode === 'orbit') {
      const heliX = carPos.x - forwardX * 13.0 + rightX * 8.0;
      const heliZ = carPos.z - forwardZ * 13.0 + rightZ * 8.0;
      const heliY = carPos.y + 14.0;

      const lerpFactor = Math.min(1.0, 3.5 * dt);
      this.cameraPos.x += (heliX - this.cameraPos.x) * lerpFactor;
      this.cameraPos.y += (heliY - this.cameraPos.y) * lerpFactor;
      this.cameraPos.z += (heliZ - this.cameraPos.z) * lerpFactor;

      this.camera.position.copy(this.cameraPos);
      this.camera.lookAt(carPos.x + forwardX * 3.5, carPos.y + 0.6, carPos.z + forwardZ * 3.5);
    }

    // Override only the rendered camera. The forward rig continues tracking
    // while looking back, so releasing L restores the previous view immediately.
    if (this.rearView && pitStop.phase === 'none') {
      this.camera.position.set(carPos.x - forwardX * 3, carPos.y + 1.05 - grade * 3, carPos.z - forwardZ * 3);
      this.camera.lookAt(carPos.x - forwardX * 40, carPos.y + 0.62 - grade * 40, carPos.z - forwardZ * 40);
    }

    // 5. HIGH-SPEED AERODYNAMIC BUFFETING & COCKPIT MICRO-VIBRATION (> 200 KM/H)
    let buffetingIntensity = 0;
    if (speedKmh > 200.0) {
      const normalizedRatio = Math.min(1.0, Math.max(0.0, (speedKmh - 200.0) / 125.0));
      let baseIntensity = Math.pow(normalizedRatio, 1.35);

      if (speedKmh > 270.0) {
        const highSpeedTaper = Math.min(1.0, (speedKmh - 270.0) / 60.0);
        const attenuation = 1.0 - highSpeedTaper * 0.32;
        baseIntensity *= attenuation;
      }

      buffetingIntensity = baseIntensity;
    }

    // Dynamic FOV Compression & Speed Tunnel Feeling
    const dynFov = this.currentTargetFov + buffetingIntensity * 5.0;
    const fovDelta = (dynFov - this.camera.fov) * Math.min(1.0, 8.0 * dt);
    if (Math.abs(fovDelta) > 0.002) {
      this.camera.fov += fovDelta;
      this.camera.updateProjectionMatrix();
    }

    // Refined Harmonic Pitch/Roll & High-Frequency Shake
    if (buffetingIntensity > 0.001) {
      this.speedBuffetingTime += dt * 38.0;
      const bt = this.speedBuffetingTime;

      const pitchBuffet = (Math.sin(bt * 1.0) * 0.65 + Math.sin(bt * 2.37) * 0.35) * buffetingIntensity * 0.012;
      const rollBuffet = (Math.cos(bt * 1.41) * 0.70 + Math.sin(bt * 3.14) * 0.30) * buffetingIntensity * 0.009;
      const verticalBuffet = Math.sin(bt * 1.83) * buffetingIntensity * 0.038;
      const lateralBuffet = Math.cos(bt * 2.15) * buffetingIntensity * 0.022;

      this.camera.rotation.x += pitchBuffet;
      this.camera.rotation.z += rollBuffet;
      this.camera.position.y += verticalBuffet;
      this.camera.position.x += lateralBuffet;
    }

    // Visceral Impact Camera Trauma
    if (this.cameraTrauma > 0.005) {
      const shake = this.cameraTrauma * this.cameraTrauma;
      this.camera.rotation.z += (Math.random() - 0.5) * shake * 0.025;
      this.camera.rotation.x += (Math.random() - 0.5) * shake * 0.035;
      this.camera.rotation.y += (Math.random() - 0.5) * shake * 0.035;
      this.cameraTrauma *= Math.exp(-dt * 14.0);
    }
  }
}
