import type { RacingGameEngine } from '../RacingGameEngine';
import type { TireCompoundType } from '../physics/TireCompound';
import { Key, ProController } from './ProController';

const tyres: TireCompoundType[] = ['soft', 'medium', 'hard'];
const hud = (action: string) => document.querySelector<HTMLButtonElement>('[data-pad-hud="' + action + '"]');

export class PadDriving {
  private car?: RacingGameEngine;
  private gas = 0;
  private brake = 0;
  private steering = 0;
  private lock = false;
  private free = false;
  // Only release channels that were being driven by the controller.
  release() {
    const game = this.car;
    if (!game) return;
    if (this.gas) game.inputs.throttle = 0;
    if (this.brake) game.inputs.brake = 0;
    if (this.steering) game.inputs.steering = 0;
    if (this.lock) game.inputs.handbrake = false;
    game.cameraSystem.rearView = false;
    if (this.free) game.setFreeCameraInput({ forward: 0, right: 0, altitude: 0 });
    this.gas = this.brake = this.steering = 0;
    this.lock = this.free = false;
    this.car = undefined;
  }
  drive(game: RacingGameEngine, pad: ProController, now: number, show: (msg: string) => void) {
    if (this.car !== game) {
      this.release();
      this.car = game;
    }
    const { pressed, held } = pad;
    if (game.showingImpact || game.careerRaceManager.safety.handover > 0) {
      this.release();
      if (pressed & Key.A) game.chooseCrashRecovery(true);
      else if (pressed & Key.B) game.chooseCrashRecovery(false);
      pad.leaveMenu();
      return;
    }
    if (pressed & Key.L3) show(game.toggleAudio() ? 'Sonido desactivado' : 'Sonido activado');
    if (game.isFreeCamera) {
      if (pad.x || pad.y || pad.throttle || pad.brake || this.free) {
        game.setFreeCameraInput({ forward: -pad.y, right: -pad.x, altitude: pad.throttle - pad.brake });
        this.free = !!(pad.x || pad.y || pad.throttle || pad.brake);
      }
      game.freeCamYaw -= pad.rx * pad.dt * 1.9;
      return;
    }
    if (pressed & Key.Up) hud('map')?.click();
    if (pressed & Key.Down) hud('positions')?.click();
    if (pressed & Key.Minus) hud('tyres')?.click();
    if (pressed & Key.X) game.nextCameraMode();
    if (pressed & Key.R) game.nextCameraDistance();
    if (game.pitStop.phase !== 'none') {
      this.release();
      return;
    }
    if (pressed & Key.Y) {
      game.requestPitStop();
      if (game.physics.isInPitStop || game.pitStop.phase !== 'none') {
        this.release();
        return;
      }
    }
    if (pressed & (Key.Left | Key.Right)) {
      if (game.physics.isInPitStop) show('Estrategia bloqueada en boxes');
      else {
        const i = tyres.indexOf(game.pitStop.nextTireCompound);
        const next = (i + (pressed & Key.Left ? 2 : 1)) % 3;
        game.setNextPitTireCompound(tyres[next]);
        show('Próxima parada · ' + ['Blandos', 'Medios', 'Duros'][next]);
      }
    }
    if (pad.resetRequested(now) && !game.isControlsLocked && !game.physics.isInPitStop) {
      game.resetCarToTrack();
      this.release();
      return;
    }
    game.cameraSystem.rearView = !!(held & Key.L);
    // Positive yaw turns towards +X, screen left in the forward (+Z) camera.
    const steer = -pad.x * (0.52 + 0.48 * pad.x * pad.x);
    const lock = !!(held & Key.B);
    const brake = Math.max(pad.brake, pad.ry);
    // Switch Pro triggers are digital. Vector the right stick vertically for
    // precise pedal travel. Soften the initial ZR step without delaying lift-off.
    const gas =
      lock || brake > 0.05
        ? 0
        : Math.max(-pad.ry, pad.throttle === 1 ? Math.min(1, this.gas + pad.dt * 9) : pad.throttle);
    const input = game.inputs;
    if (steer || this.steering) input.steering = steer;
    if (gas || this.gas) input.throttle = gas;
    if (brake || this.brake) input.brake = brake;
    if (lock || this.lock) input.handbrake = lock;
    this.steering = steer;
    this.gas = gas;
    this.brake = brake;
    this.lock = lock;
    if (brake > 0.05 || lock) {
      input.drs = false;
      game.physics.isDrsOpen = false;
    } else if (pressed & Key.A) game.toggleDRS();
  }
}
