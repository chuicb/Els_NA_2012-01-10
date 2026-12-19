/**
 * Unit physics configuration — the direct counterpart of the client's
 * `INIT_PHYSIC` table.
 *
 * Native reference: `CX2GameUnit::sub_77D030` @ 0x77D030 reads
 * `INIT_PHYSIC` from the Lua state and writes the values into fixed float
 * slots of the unit:
 *
 *   RELOAD_ACCEL     -> this + 548
 *   G_ACCEL          -> this + 552
 *   MAX_G_SPEED      -> this + 556
 *   WALK_SPEED       -> this + 560
 *   RUN_SPEED        -> this + 564
 *   JUMP_SPEED       -> this + 568
 *   DASH_JUMP_SPEED  -> this + 572
 *   IGNORE_LINE_SPEED (bool) -> this + 9740
 */
export interface UnitPhysicsConfig {
  /** RELOAD_ACCEL — acceleration applied when re-loading / dashing */
  reloadAccel: number;
  /** G_ACCEL — gravity magnitude */
  gAccel: number;
  /** MAX_G_SPEED — the most negative vertical velocity gravity may reach */
  maxGSpeed: number;
  /** WALK_SPEED */
  walkSpeed: number;
  /** RUN_SPEED */
  runSpeed: number;
  /** JUMP_SPEED */
  jumpSpeed: number;
  /** DASH_JUMP_SPEED */
  dashJumpSpeed: number;
  /** IGNORE_LINE_SPEED — whether line speed is ignored for this unit */
  ignoreLineSpeed: boolean;
}

/** The values the native reader leaves in place when a field is missing. */
export const DEFAULT_UNIT_PHYSICS: Readonly<UnitPhysicsConfig> = Object.freeze({
  reloadAccel: 0,
  gAccel: 0,
  maxGSpeed: 0,
  walkSpeed: 0,
  runSpeed: 0,
  jumpSpeed: 0,
  dashJumpSpeed: 0,
  ignoreLineSpeed: false,
});

/**
 * The raw `INIT_PHYSIC` table as it appears in the shipped Lua scripts.
 * Every key is optional — the client only overwrites the slots whose key is
 * present, so a missing key keeps the unit's current value.
 */
export interface RawInitPhysic {
  RELOAD_ACCEL?: number;
  G_ACCEL?: number;
  MAX_G_SPEED?: number;
  WALK_SPEED?: number;
  RUN_SPEED?: number;
  JUMP_SPEED?: number;
  DASH_JUMP_SPEED?: number;
  IGNORE_LINE_SPEED?: boolean;
}

/**
 * Applies an `INIT_PHYSIC` table on top of an existing configuration, exactly
 * like `sub_77D030` does: only the present keys overwrite their slot.
 */
export function applyInitPhysic(
  base: Readonly<UnitPhysicsConfig>,
  raw: RawInitPhysic | undefined,
): UnitPhysicsConfig {
  if (!raw) return { ...base };
  return {
    reloadAccel: raw.RELOAD_ACCEL ?? base.reloadAccel,
    gAccel: raw.G_ACCEL ?? base.gAccel,
    maxGSpeed: raw.MAX_G_SPEED ?? base.maxGSpeed,
    walkSpeed: raw.WALK_SPEED ?? base.walkSpeed,
    runSpeed: raw.RUN_SPEED ?? base.runSpeed,
    jumpSpeed: raw.JUMP_SPEED ?? base.jumpSpeed,
    dashJumpSpeed: raw.DASH_JUMP_SPEED ?? base.dashJumpSpeed,
    ignoreLineSpeed: raw.IGNORE_LINE_SPEED ?? base.ignoreLineSpeed,
  };
}

/** The `INIT_SYSTEM` keys the native loader reads. */
export interface RawInitSystem {
  UNIT_WIDTH?: number;
  UNIT_HEIGHT?: number;
  UNIT_LAYER?: number;
  UNIT_SCALE?: number;
}

export interface UnitSystemConfig {
  unitWidth: number;
  unitHeight: number;
  unitLayer: number;
  unitScale: number;
}

/** The native defaults for `INIT_SYSTEM` (sub_A9D540 / sub_A9D380). */
export const DEFAULT_UNIT_SYSTEM: Readonly<UnitSystemConfig> = Object.freeze({
  unitWidth: 0,
  unitHeight: 0,
  unitLayer: 0,
  unitScale: 0,
});

export function applyInitSystem(
  base: Readonly<UnitSystemConfig>,
  raw: RawInitSystem | undefined,
): UnitSystemConfig {
  if (!raw) return { ...base };
  return {
    unitWidth: raw.UNIT_WIDTH ?? base.unitWidth,
    unitHeight: raw.UNIT_HEIGHT ?? base.unitHeight,
    unitLayer: raw.UNIT_LAYER ?? base.unitLayer,
    unitScale: raw.UNIT_SCALE ?? base.unitScale,
  };
}

/**
 * The gravity integration the client performs for a jumping unit.
 *
 * The vertical velocity is advanced by the gravity term and clamped at the
 * configured terminal velocity, which is `-MAX_G_SPEED`.
 */
export function applyGravity(
  verticalVelocity: number,
  gravity: number,
  dt: number,
  maxGSpeed: number,
): number {
  const next = verticalVelocity - gravity * dt;
  const terminal = -Math.abs(maxGSpeed);
  if (terminal !== 0 && next < terminal) return terminal;
  return next;
}
