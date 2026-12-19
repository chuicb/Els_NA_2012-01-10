/**
 * Unit speed model — a 1:1 port of the native speed computation.
 *
 * Native references (data/x2.exe.c):
 *   sub_640B10 (0x640B10)  modifier vector product
 *   sub_641550 (0x641550)  "alternate" walk speed (byte-offset flavour)
 *   sub_6415B0 (0x6415B0)  GetWalkSpeed (float-offset flavour)
 *   sub_7C0B50 (0x7C0B50)  speed used by the alternate movement mode
 *   sub_7C1E10 / sub_7C1E70 / sub_7C1ED0 / sub_7C1F30  speed mode selection
 *   sub_90A780 (0x90A780)  refresh of the stored walk speed
 *
 * All of these operate on the same record, which the client keeps at byte
 * offset 692 of CX2GameUnit.  The offsets are reproduced in the comments.
 */
import type { MutableVec3 } from "./math.ts";

/** One entry of the modifier vector: `{ float enable; float value; }`. */
export interface SpeedModifier {
  enable: number;
  value: number;
}

/**
 * The speed record that the client keeps at byte offset 692 of a unit.
 * Field offsets are given relative to that base.
 */
export interface UnitSpeedState {
  /** +0   — the currently applied horizontal speed (float slot 173) */
  currentSpeed: number;
  /** +4   — the vertical velocity (float slot 174) */
  verticalSpeed: number;
  /** +32  — base speed A (used by GetWalkSpeed) */
  baseSpeedA: number;
  /** +36  — base speed B (used by the alternate movement mode) */
  baseSpeedB: number;
  /** +48  — speed multiplier */
  speedMultiplier: number;
  /** +56  — when > 0 the extra multiplier is applied */
  hasExtraMultiplier: number;
  /** +60  — extra multiplier */
  extraMultiplier: number;
  /** +88  — when > 0 the scale is applied */
  hasScale: number;
  /** +92  — scale */
  scale: number;
  /** +132 — the modifier vector */
  modifiers: SpeedModifier[];
}

export function createUnitSpeedState(): UnitSpeedState {
  return {
    currentSpeed: 0,
    verticalSpeed: 0,
    baseSpeedA: 0,
    baseSpeedB: 0,
    speedMultiplier: 1,
    hasExtraMultiplier: 0,
    extraMultiplier: 0,
    hasScale: 0,
    scale: 0,
    modifiers: [],
  };
}

/**
 * `sub_640B10` — product of the enabled modifier entries.
 *
 * The native loop starts from 1.0 and only multiplies entries whose `enable`
 * field is strictly greater than zero.
 */
export function modifierProduct(modifiers: readonly SpeedModifier[]): number {
  let product = 1.0;
  for (const modifier of modifiers) {
    if (modifier.enable > 0.0) product = modifier.value * product;
  }
  return product;
}

/**
 * `sub_6415B0` / `sub_641550` — GetWalkSpeed.
 *
 *   speed = baseSpeedA * speedMultiplier
 *         * (hasExtraMultiplier > 0 ? extraMultiplier : 1)
 *         * modifierProduct
 *         * (hasScale > 0 ? scale : 1)
 */
export function getWalkSpeed(state: UnitSpeedState): number {
  const scale = state.hasScale > 0.0 ? state.scale : 1.0;
  const modifiers = modifierProduct(state.modifiers) * scale;
  let value = state.baseSpeedA * state.speedMultiplier;
  if (state.hasExtraMultiplier > 0.0) value = value * state.extraMultiplier;
  return value * modifiers;
}

/**
 * `sub_7C0B50` — the speed used by the alternate movement mode; identical to
 * `getWalkSpeed` except that it uses base speed B.
 */
export function getAlternateSpeed(state: UnitSpeedState): number {
  const scale = state.hasScale > 0.0 ? state.scale : 1.0;
  const modifiers = modifierProduct(state.modifiers) * scale;
  let value = state.baseSpeedB * state.speedMultiplier;
  if (state.hasExtraMultiplier > 0.0) value = value * state.extraMultiplier;
  return value * modifiers;
}

/** The movement mode the client selects in `sub_7C1E10` and friends. */
export enum SpeedMode {
  /** `sub_7C1E10` — walk speed × 1.3 */
  Run = "run",
  /** `sub_7C1E70` — alternate speed */
  Alternate = "alternate",
  /** `sub_7C1ED0` — walk speed × 1.5 */
  Dash = "dash",
  /** `sub_7C1F30` — plain walk speed */
  Walk = "walk",
}

/** `1.2999999523162842` — the literal the client uses for the run multiplier. */
export const RUN_SPEED_FACTOR = 1.2999999523162842;
/** `1.5` — the literal the client uses for the dash multiplier. */
export const DASH_SPEED_FACTOR = 1.5;

/**
 * Applies a movement mode to the unit's current speed, mirroring
 * `sub_7C1E10` / `sub_7C1E70` / `sub_7C1ED0` / `sub_7C1F30`.
 *
 * @param state  the unit speed record
 * @param mode   the movement mode
 * @returns true when the speed was changed
 */
export function applySpeedMode(state: UnitSpeedState, mode: SpeedMode): boolean {
  switch (mode) {
    case SpeedMode.Run:
      state.currentSpeed = getWalkSpeed(state) * RUN_SPEED_FACTOR;
      return true;
    case SpeedMode.Alternate:
      state.verticalSpeed = 0.0;
      state.currentSpeed = getAlternateSpeed(state);
      return true;
    case SpeedMode.Dash:
      state.currentSpeed = getWalkSpeed(state) * DASH_SPEED_FACTOR;
      return true;
    case SpeedMode.Walk:
      state.currentSpeed = getWalkSpeed(state);
      return true;
  }
}

/**
 * `sub_90A780` — the client refreshes the stored walk speed only while the
 * unit's animation rate sits inside a narrow window.
 */
export function refreshWalkSpeed(
  state: UnitSpeedState,
  animationRate: number,
): void {
  if (animationRate < 0.13 || animationRate > 0.44999998807907104) {
    state.currentSpeed = 0.0;
    return;
  }
  if (animationRate > 0.13 && animationRate < 0.14) {
    state.currentSpeed = getWalkSpeed(state);
  }
}

/** The unit motion state that the native integrator writes to. */
export interface UnitMotionState {
  /** float slot 173 — horizontal speed */
  speed: number;
  /** float slot 174 — vertical velocity */
  verticalSpeed: number;
  /** float slot 176 — secondary vertical velocity */
  secondaryVerticalSpeed: number;
  /** float slot 177 — vertical drag */
  verticalDrag: number;
  /** float slot 178 — horizontal friction */
  friction: number;
  /** float slot 179 — gravity (G_ACCEL) */
  gravity: number;
  /** float slot 180 — terminal velocity */
  maxFallSpeed: number;
  /** float slot 85 — delta time */
  dt: number;
  /** the unit's world position */
  position: MutableVec3;
}

export function createUnitMotionState(
  position: MutableVec3 = [0, 0, 0],
): UnitMotionState {
  return {
    speed: 0,
    verticalSpeed: 0,
    secondaryVerticalSpeed: 0,
    verticalDrag: 0,
    friction: 0,
    gravity: 0,
    maxFallSpeed: 0,
    dt: 0,
    position,
  };
}

/** The native clamp on the vertical velocity. */
export const VERTICAL_SPEED_CLAMP = 2000;

/**
 * `sub_78A060` — the airborne branch of the vertical integration.
 *
 *   v = verticalSpeed
 *   if v <= 200:
 *       scale = |v| < 200 ? 1 : (v / -200) * landingScale
 *       v = v + scale
 *   else:
 *       v = v - gravity * dt
 *       if (maxFallSpeed < v):
 *           v = clamp(v, -2000, 2000)
 */
export function integrateVerticalAirborne(
  motion: UnitMotionState,
  landingScale: number,
): void {
  const v = motion.verticalSpeed;
  if (v <= 200.0) {
    if (v >= -200.0) {
      motion.verticalSpeed = landingScale + v;
    } else {
      motion.verticalSpeed = (v / -200.0) * landingScale + v;
    }
  } else {
    const next = v - motion.gravity * motion.dt;
    motion.verticalSpeed = next;
    if (motion.maxFallSpeed < next) {
      if (motion.verticalSpeed < -VERTICAL_SPEED_CLAMP) {
        motion.verticalSpeed = -VERTICAL_SPEED_CLAMP;
      }
      if (motion.verticalSpeed > VERTICAL_SPEED_CLAMP) {
        motion.verticalSpeed = VERTICAL_SPEED_CLAMP;
      }
    }
  }
}

/**
 * `sub_78A060` — the grounded branch of the vertical integration.
 *
 *   v = verticalSpeed - gravity * dt * scale
 *   floor = scale * maxFallSpeed
 *   if (v <= floor) v = floor
 *   v = v - verticalDrag * dt
 *   if (v <= floor) v = floor
 */
export function integrateVerticalGrounded(
  motion: UnitMotionState,
  scale: number,
): void {
  let v = motion.verticalSpeed - motion.gravity * motion.dt * scale;
  const floor = scale * motion.maxFallSpeed;
  motion.verticalSpeed = v;
  if (v <= floor) motion.verticalSpeed = floor;
  v = motion.verticalSpeed - motion.verticalDrag * motion.dt;
  motion.verticalSpeed = v;
  if (v <= floor) motion.verticalSpeed = floor;
}

/**
 * `sub_78A060` — horizontal friction.  The speed is pulled towards zero and
 * snapped to zero when it would cross it.
 */
export function integrateHorizontalFriction(motion: UnitMotionState): void {
  const speed = motion.speed;
  if (speed < 0.0) {
    const next = motion.friction * motion.dt + speed;
    motion.speed = next;
    if (next > 0.0) motion.speed = 0.0;
  } else {
    const next = speed - motion.friction * motion.dt;
    motion.speed = next;
    if (next <= 0.0) motion.speed = 0.0;
  }
}
