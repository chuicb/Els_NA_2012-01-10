/**
 * The input state machine.
 *
 * The client samples the keyboard once per frame and turns it into the
 * `InputMessage` the server expects.  The button bits follow the order the
 * protocol declares:
 *
 *   bit 0 left, bit 1 right, bit 2 up, bit 3 down, bit 4 attack, bit 5 jump
 */
export const enum Button {
  Left = 1 << 0,
  Right = 1 << 1,
  Up = 1 << 2,
  Down = 1 << 3,
  Attack = 1 << 4,
  Jump = 1 << 5,
}

export interface InputSnapshot {
  buttons: number;
  axisX: number;
  axisY: number;
}

const KEY_MAP: Record<string, Button> = {
  ArrowLeft: Button.Left,
  ArrowRight: Button.Right,
  ArrowUp: Button.Up,
  ArrowDown: Button.Down,
  KeyA: Button.Left,
  KeyD: Button.Right,
  KeyW: Button.Up,
  KeyS: Button.Down,
  KeyJ: Button.Attack,
  KeyK: Button.Jump,
};

export class InputState {
  private readonly held = new Set<Button>();

  /** Attaches the keyboard listeners to the given target. */
  attach(target: EventTarget = window): void {
    target.addEventListener("keydown", ((event: KeyboardEvent) => {
      const button = KEY_MAP[event.code];
      if (button === undefined) return;
      event.preventDefault();
      this.held.add(button);
    }) as EventListener);
    target.addEventListener("keyup", ((event: KeyboardEvent) => {
      const button = KEY_MAP[event.code];
      if (button === undefined) return;
      event.preventDefault();
      this.held.delete(button);
    }) as EventListener);
    target.addEventListener("blur", () => this.held.clear());
  }

  /** The current state of the input. */
  snapshot(): InputSnapshot {
    let buttons = 0;
    for (const button of this.held) buttons |= button;

    let axisX = 0;
    if (this.held.has(Button.Left)) axisX -= 1;
    if (this.held.has(Button.Right)) axisX += 1;

    let axisY = 0;
    if (this.held.has(Button.Up)) axisY += 1;
    if (this.held.has(Button.Down)) axisY -= 1;

    return { buttons, axisX, axisY };
  }
}
