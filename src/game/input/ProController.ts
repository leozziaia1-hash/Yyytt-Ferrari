// Canonical order follows the printed Switch Pro labels. The Gamepad API
// standard layout numbers the face buttons by position (south, east, west, north).
export const labels = ['A', 'B', 'X', 'Y', 'L', 'R', 'ZL', 'ZR', '−', '+', 'L3', 'R3', '↑', '↓', '←', '→'];
export const Key = {
  A: 1,
  B: 2,
  X: 4,
  Y: 8,
  L: 16,
  R: 32,
  ZL: 64,
  ZR: 128,
  Minus: 256,
  Plus: 512,
  L3: 1024,
  R3: 2048,
  Up: 4096,
  Down: 8192,
  Left: 16384,
  Right: 32768,
};
const standard = [1, 0, 3, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const centered = (x = 0, dead = 0.12) =>
  Math.sign(x) * Math.max(0, Math.min(1, (Math.abs(x) - dead) / (1 - dead)));
const travel = (button?: GamepadButton) =>
  button ? Math.min(1, Math.max(0, (button.value - 0.03) / 0.97)) : 0;

export class ProController {
  private mapping = standard;
  private storageKey = '';
  private pending: number[] | null = null;
  private released = false;
  private previous = 0;
  private hatAxis = -1;
  private rightY = 3;
  private ignored = 0;
  private requireNeutral = true;
  private menuDirection = 0;
  private repeatAt = 0;
  private lastTime = 0;
  private resetAt = 0;
  id = '';
  index = -1;
  held = 0;
  pressed = 0;
  direction = 0;
  x = 0;
  y = 0;
  rx = 0;
  ry = 0;
  throttle = 0;
  brake = 0;
  dt = 0;

  constructor(private progress: (step: number | null) => void) {}
  get calibrating() {
    return !!this.pending;
  }
  bind(pad: Gamepad | null) {
    this.id = pad?.id ?? '';
    this.index = pad?.index ?? -1;
    this.storageKey = 'apex.pad.v1.' + this.id + '.' + pad?.mapping;
    this.mapping = standard;
    this.hatAxis = -1;
    this.rightY = 3;
    this.cancel();
    if (!pad) return;
    // Some DirectInput drivers expose the D-pad as a POV hat with an
    // out-of-range neutral value and the right stick on Rx / Ry.
    if (!pad.mapping && pad.axes.length >= 10 && pad.buttons.length < 16) {
      this.hatAxis = 9;
      if (pad.axes[3] === 0 && pad.axes[4] === 0 && Math.abs(pad.axes[2]) === 1) this.rightY = 4;
    }
    try {
      const saved = JSON.parse(localStorage.getItem(this.storageKey) || 'null');
      if (
        Array.isArray(saved) &&
        saved.length === standard.length &&
        new Set(saved).size === saved.length &&
        saved.every(
          (n, i) =>
            Number.isInteger(n) &&
            n >= 0 &&
            (n < pad.buttons.length || (i >= 12 && this.hatAxis !== -1 && n === i))
        )
      )
        this.mapping = saved;
    } catch {}
  }
  calibrate() {
    this.pending = [];
    this.released = false;
    this.progress(0);
  }
  cancel() {
    this.pending = null;
    this.progress(null);
    this.clear();
  }
  defaults() {
    this.mapping = standard;
    try {
      localStorage.removeItem(this.storageKey);
    } catch {}
    this.cancel();
  }
  // Do not carry a held cancel button into wheel lock on resuming.
  leaveMenu() {
    this.ignored |= this.held & (Key.B | Key.R3);
    this.resetAt = 0;
  }
  clear() {
    this.ignored = 0;
    this.previous = this.held = this.pressed = this.direction = this.menuDirection = this.resetAt = 0;
    this.throttle = this.brake = this.x = this.y = this.rx = this.ry = 0;
    this.requireNeutral = true;
  }
  private learn(pad: Gamepad) {
    const button = pad.buttons.findIndex((b) => b.pressed);
    if (button === -1) {
      this.released = true;
      return;
    }
    if (!this.released || !this.pending) return;
    this.released = false;
    if (this.pending.includes(button)) return;
    this.pending.push(button);
    if (this.hatAxis !== -1 && this.pending.length === 12) this.pending.push(12, 13, 14, 15);
    if (this.pending.length < labels.length) {
      this.progress(this.pending.length);
      return;
    }
    this.mapping = this.pending;
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.mapping));
    } catch {}
    this.cancel();
  }
  read(pad: Gamepad, now: number) {
    this.dt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    if (this.pending) {
      this.learn(pad);
      return false;
    }
    let mask = 0;
    for (let i = 0; i < this.mapping.length; i++) if (pad.buttons[this.mapping[i]]?.pressed) mask |= 1 << i;
    if (this.hatAxis !== -1) {
      const hat = pad.axes[this.hatAxis];
      mask &= 0xfff;
      if (Math.abs(hat) > 0.05 && Math.abs(hat) <= 1) {
        const direction = Math.round((hat + 1) * 3.5);
        if (direction < 2 || direction === 7) mask |= Key.Up;
        if (direction >= 3 && direction <= 5) mask |= Key.Down;
        if (direction > 4) mask |= Key.Left;
        if (direction >= 1 && direction <= 3) mask |= Key.Right;
      }
    }
    this.ignored &= mask;
    mask &= ~this.ignored;
    const x = centered(pad.axes[0]),
      y = centered(pad.axes[1]);
    const rx = centered(pad.axes[this.rightY - 1], 0.16),
      ry = centered(pad.axes[this.rightY], 0.16);
    const zr = travel(pad.buttons[this.mapping[7]]),
      zl = travel(pad.buttons[this.mapping[6]]);
    // Require release after hot-plug, focus change or calibration. Never
    // interpret the button used to wake the device as a menu confirmation.
    if (this.requireNeutral) {
      if (!mask && !x && !y && !zr && !zl && !ry) this.requireNeutral = false;
      return false;
    }
    this.x = x;
    this.y = y;
    this.rx = rx;
    this.ry = ry;
    this.held = mask;
    this.pressed = mask & ~this.previous;
    this.previous = mask;
    this.throttle = zr;
    this.brake = zl;
    const dpad = mask & (Key.Up | Key.Down | Key.Left | Key.Right);
    const direction = dpad
      ? dpad & -dpad
      : Math.max(Math.abs(x), Math.abs(y)) < 0.5
        ? 0
        : Math.abs(x) > Math.abs(y)
          ? x < 0
            ? Key.Left
            : Key.Right
          : y < 0
            ? Key.Up
            : Key.Down;
    this.direction = 0;
    if (direction && (direction !== this.menuDirection || now >= this.repeatAt)) {
      this.direction = direction;
      this.repeatAt = now + (direction === this.menuDirection ? 130 : 380);
    }
    this.menuDirection = direction;
    if (!(mask & Key.R3)) this.resetAt = 0;
    return true;
  }
  resetRequested(now: number) {
    if (this.pressed & Key.R3) this.resetAt = now + 1200;
    if (!this.resetAt || now < this.resetAt) return false;
    this.resetAt = 0;
    return true;
  }
}
