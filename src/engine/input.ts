/**
 * Input layer.
 *
 * The retail client binds DirectInput scancodes (see `DIK_*` usage in x2.exe)
 * and tests them through a per-frame snapshot; the recreation keeps the same
 * shape: an immutable snapshot of logical buttons per simulation step, so a
 * recorded input stream replays identically.
 */

export const BUTTONS = [
  'left',
  'right',
  'up',
  'down',
  'attack', // Z
  'magic', // X
  'jump', // C
  'skill1', // 1
  'skill2', // 2
  'skill3', // 3
  'start', // Enter
  'pause', // Esc
] as const;

export type Button = (typeof BUTTONS)[number];

export interface ButtonState {
  down: boolean;
  pressed: boolean;
  released: boolean;
  /** Frames the button has been held (0 on the press frame). */
  held: number;
}

export type Snapshot = Record<Button, ButtonState>;

export const emptySnapshot = (): Snapshot =>
  Object.fromEntries(BUTTONS.map((b) => [b, { down: false, pressed: false, released: false, held: 0 }])) as Snapshot;

export class InputState {
  snapshot: Snapshot = emptySnapshot();
  private next: Snapshot = emptySnapshot();

  /** Called once per simulation step, before the game reads `snapshot`. */
  beginStep(): void {
    for (const b of BUTTONS) {
      const cur = this.snapshot[b];
      const nxt = this.next[b];
      const wasDown = cur.down;
      const pressed = nxt.down && !wasDown;
      cur.pressed = pressed && !cur.pressed;
      cur.released = !nxt.down && wasDown;
      cur.down = nxt.down;
      cur.held = nxt.down ? (pressed ? 0 : cur.held + 1) : 0;
    }
  }

  set(button: Button, down: boolean): void {
    this.next[button].down = down;
  }

  reset(): void {
    for (const b of BUTTONS) this.next[b].down = false;
  }

  /**
   * Feed a plain object (handy for tests and replays). Buttons that are not
   * listed are released, so a script describes the state of the pad exactly.
   */
  setAll(map: Partial<Record<Button, boolean>>): void {
    for (const b of BUTTONS) this.next[b].down = Boolean(map[b]);
  }
}

/**
 * Double-tap detector used for the dash (Elsword: →→ / ←←).
 * Returns the facing direction of a fresh dash, or 0.
 */
export class DashDetector {
  private lastTap = 0;
  private lastDir = 0;
  private windowFrames: number;

  constructor(windowFrames = 14) {
    this.windowFrames = windowFrames;
  }

  update(dir: number, pressed: boolean, frame: number): number {
    if (pressed && dir !== 0) {
      if (this.lastDir === dir && frame - this.lastTap <= this.windowFrames) {
        this.lastTap = 0;
        return dir;
      }
      this.lastTap = frame;
      this.lastDir = dir;
    }
    return 0;
  }
}
