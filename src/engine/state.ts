/**
 * Scene stack — the recreation of the client's page/state machine.
 *
 * Evidence: `CX2PageManager` (337 references in x2.exe.c) owns a stack of
 * `CX2State` objects (`CX2StateStartUp`, `CX2StateLogin`, `CX2StateServerSelect`,
 * `CX2StateCreateUnit`, `CX2StateField`, `CX2StateDungeonGame`,
 * `CX2StateDungeonResult`, ...). Each state gets Enter/Update/Render/Leave and
 * may run underneath the next one (menus drawn over the field).
 */

export interface SceneContext {
  /** Seconds since the previous update. */
  dt: number;
  /** Monotonic simulation frame counter. */
  frame: number;
  /** Wall-clock seconds since boot, for UI animation. */
  time: number;
}

export interface Scene {
  readonly name: string;
  /** false => the scene below it keeps updating (menu over a field). */
  readonly opaque?: boolean;
  enter?(ctx: SceneContext): void;
  leave?(ctx: SceneContext): void;
  update?(ctx: SceneContext): void;
  render?(ctx: SceneContext): void;
}

export class SceneStack {
  private scenes: Scene[] = [];

  get top(): Scene | undefined {
    return this.scenes[this.scenes.length - 1];
  }

  get depth(): number {
    return this.scenes.length;
  }

  has(name: string): boolean {
    return this.scenes.some((s) => s.name === name);
  }

  push(scene: Scene, ctx: SceneContext): void {
    this.scenes.push(scene);
    scene.enter?.(ctx);
  }

  pop(ctx: SceneContext): Scene | undefined {
    const scene = this.scenes.pop();
    scene?.leave?.(ctx);
    return scene;
  }

  replace(scene: Scene, ctx: SceneContext): void {
    this.pop(ctx);
    this.push(scene, ctx);
  }

  /** Drops everything and starts a new stack. */
  reset(scene: Scene, ctx: SceneContext): void {
    while (this.scenes.length) this.pop(ctx);
    this.push(scene, ctx);
  }

  update(ctx: SceneContext): void {
    // Update from the deepest visible scene upward so overlays see fresh state.
    let i = this.scenes.length - 1;
    while (i > 0 && !this.scenes[i].opaque) i--;
    for (let k = i; k < this.scenes.length; k++) this.scenes[k].update?.(ctx);
  }

  render(ctx: SceneContext): void {
    let i = this.scenes.length - 1;
    while (i > 0 && !this.scenes[i].opaque) i--;
    for (let k = i; k < this.scenes.length; k++) this.scenes[k].render?.(ctx);
  }
}
