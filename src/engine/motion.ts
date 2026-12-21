/**
 * Motions: the data description of every unit state.
 *
 * In the retail client each `CX2GameUnit` runs a state machine whose states are
 * authored in the unit's motion table (`.x` mesh + `.lua`/`.xet` data). A state
 * has a duration, an animation, scripted displacement, and one or more attack
 * windows with a hit box. The recreation keeps that vocabulary:
 *
 *   state = motion  ->  { frames, clip, move, hits[], cancels[] }
 */
import type { HitBox } from './math.ts';

export type HitKind = 'physical' | 'magic';

export interface HitWindow {
  /** Inclusive frame range (60 fps frames). */
  from: number;
  to: number;
  box: HitBox;
  damage: number;
  knockback: number;
  launch: number;
  /** Frames both units freeze on connect (X2 "hit stop"). */
  hitstop: number;
  mp: number;
  kind: HitKind;
  /** How many times this window may connect with the same target. */
  maxHits?: number;
}

export interface SoundCue {
  at: number;
  name: string;
}

export interface MotionDef {
  /** Animation clip the renderer plays. */
  clip: string;
  /** Total length in frames. */
  frames: number;
  loop?: boolean;
  /** Motion ends and returns to idle/walk automatically (default true). */
  autoExit?: boolean;
  /** Unit may steer horizontally during the motion. */
  steer?: number;
  /** Scripted displacement per frame (x = forward, z = up). */
  move?: { x?: number; z?: number };
  /** Applied instead of the default gravity while airborne. */
  gravity?: number;
  /** Frames where the unit cannot be hit. */
  invuln?: [number, number];
  hits?: HitWindow[];
  /** Frames during which the next ground state may cancel this motion. */
  cancelFrom?: number;
  /** Air control allowed (jumping motions). */
  airControl?: boolean;
  sfx?: SoundCue[];
  /** Momentum is kept from the previous motion. */
  keepMomentum?: boolean;
  /** This motion is a "hurt" state: input is ignored until it ends. */
  hurt?: boolean;
}

export type MotionTable = Record<string, MotionDef>;

export const motionProgress = (def: MotionDef, frame: number): number =>
  def.frames <= 1 ? 1 : Math.min(1, frame / (def.frames - 1));

export const inWindow = (def: MotionDef, frame: number): HitWindow | undefined =>
  def.hits?.find((h) => frame >= h.from && frame <= h.to);

export const activeHits = (def: MotionDef, frame: number): HitWindow[] =>
  def.hits?.filter((h) => frame >= h.from && frame <= h.to) ?? [];

export const isInvulnerable = (def: MotionDef, frame: number): boolean =>
  def.invuln ? frame >= def.invuln[0] && frame <= def.invuln[1] : false;
