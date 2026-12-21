/**
 * Units — every actor in the field (`CX2GameUnit` and its specialisations
 * `CX2GUUser`, `CX2GUNPC`, `CX2PET`, ... in the retail binary).
 *
 * A unit owns: a position on the 2.5D field (x = horizontal, y = depth,
 * z = height), a velocity, a facing, an HP/MP pair, and a motion (state) with a
 * frame counter. The unit itself is dumb: controllers (player input, monster
 * AI) decide which motion to start, the world decides where floors are.
 */
import { clamp, type HitBox } from './math.ts';
import {
  activeHits,
  isInvulnerable,
  motionProgress,
  type HitWindow,
  type MotionDef,
  type MotionTable,
} from './motion.ts';

export type Team = 'player' | 'enemy';
export type UnitKind = 'player' | 'monster' | 'boss' | 'projectile';

/**
 * Client space -> recreation pixel space.
 *
 * The shipped unit scripts describe everything in client units per second.
 * `INIT_SYSTEM` gives a player's collision box as 70x150 units
 * (`Elsword_SwordMan.lua`), and the recreation stands a character about 75 px
 * tall, so 1 client unit = 0.5 px. That keeps the shipped *proportions*: a jump
 * apex of 1500²/(2·4000) = 281 units is 1.87 body heights in the client and
 * 147 px over a 75 px body here. Speeds are divided by the 60 Hz tick.
 */
export const CLIENT_SCALE = 0.5;
export const pxPerFrame = (unitsPerSecond: number): number => (unitsPerSecond * CLIENT_SCALE) / 60;
export const pxPerFrameSq = (unitsPerSecondSq: number): number => (unitsPerSecondSq * CLIENT_SCALE) / 3600;

/**
 * `INIT_PHYSIC` as shipped (extracted with `tools/extractRetail.ts`).
 * WALK/JUMP/G_ACCEL/MAX_G_SPEED are identical for every player class; only the
 * run speed differs — Elsword 740, Lire (Rena) 725, Arme 700, Raven 800.
 */
export const CLIENT_PHYSICS = {
  G_ACCEL: 4000,
  MAX_G_SPEED: 2000,
  WALK_SPEED: 500,
  JUMP_SPEED: 1500,
  RUN_SPEED: { elsword: 740, rena: 725, arme: 700, raven: 800 },
} as const;

/** Physics constants, in pixels per 60 Hz frame, derived from the client's own numbers. */
export const GRAVITY = pxPerFrameSq(CLIENT_PHYSICS.G_ACCEL);
export const MAX_FALL = pxPerFrame(CLIENT_PHYSICS.MAX_G_SPEED);
export const DEPTH_SPEED = 0.014;
export const BODY_HALF_WIDTH = 16;
export const BODY_HEIGHT = 92;
export const HURT_DEPTH_TOLERANCE = 0.055;

export interface Stats {
  maxHp: number;
  maxMp: number;
  /** Attack rating — damage scales linearly with it. */
  atk: number;
  /** Damage reduction rating. */
  def: number;
  /** Horizontal move speed (px/frame) while running. */
  speed: number;
  /** Initial jump velocity. */
  jump: number;
  /** Knockback resistance multiplier (0 = feather, 1 = tank). */
  weight: number;
  /** Percent chance of a critical hit. */
  crit: number;
  /** MP gained per landed hit before multipliers. */
  mpPerHit: number;
}

export interface WorldQuery {
  /**
   * Floor height under (x, depth) for a unit currently at height `z`.
   * One-way platforms are included: they only hold a unit that is at/above them.
   */
  floorAt(x: number, depth: number, z: number): number;
  readonly bounds: { x1: number; x2: number };
  readonly depthRange: [number, number];
  spawnHitSpark?(x: number, z: number, depth: number, kind: 'physical' | 'magic', crit: boolean): void;
  playSound?(name: string, x?: number): void;
  /** Number of the simulation frame, used for deterministic effects. */
  readonly frame: number;
}

export interface UnitInit {
  id: number;
  archetype: string;
  displayName: string;
  kind: UnitKind;
  team: Team;
  motions: MotionTable;
  stats: Stats;
  x: number;
  z: number;
  depth: number;
  facing?: 1 | -1;
  scale?: number;
  /** Multipliers for spawned variants (boss phase, elite, ...). */
  hpScale?: number;
  atkScale?: number;
}

export class Unit {
  readonly id: number;
  readonly archetype: string;
  readonly displayName: string;
  readonly kind: UnitKind;
  readonly team: Team;
  readonly motions: MotionTable;
  readonly stats: Stats;
  readonly scale: number;

  x: number;
  z: number;
  depth: number;
  vx = 0;
  vz = 0;
  facing: 1 | -1;

  hp: number;
  mp = 0;
  motion: string;
  frame = 0;
  /** Frames of freeze from a connected hit. */
  hitstop = 0;
  /** Unit is on the ground this frame. */
  grounded = true;
  /** Damage flash timer, renderer only. */
  flash = 0;
  /** Frames until the unit can act again (stunned / knocked down). */
  comboIndex = 0;
  comboTimer = 0;
  hitBy: Map<number, number> = new Map();
  /** Set when the unit's HP reaches zero. */
  dead = false;
  /** Frames since death, for the fade-out. */
  deadFrames = 0;
  /** Player-specific slot, monsters use it for their AI mode. */
  aiMode = 'idle';
  aiTimer = 0;
  aiCooldown = 0;
  /** Face changes made by the controller this frame (dash direction etc). */
  intentX = 0;
  /** Chain bookkeeping for attack sequences. */
  chain = 0;
  /** Projectile bookkeeping. */
  life = 0;
  owner = 0;

  constructor(init: UnitInit) {
    this.id = init.id;
    this.archetype = init.archetype;
    this.displayName = init.displayName;
    this.kind = init.kind;
    this.team = init.team;
    this.motions = init.motions;
    this.stats = { ...init.stats };
    this.stats.maxHp = Math.round(this.stats.maxHp * (init.hpScale ?? 1));
    this.stats.atk = this.stats.atk * (init.atkScale ?? 1);
    this.hp = this.stats.maxHp;
    this.x = init.x;
    this.z = init.z;
    this.depth = init.depth;
    this.facing = init.facing ?? 1;
    this.scale = init.scale ?? 1;
    this.motion = this.motions.idle ? 'idle' : Object.keys(this.motions)[0];
  }

  get def(): MotionDef {
    return this.motions[this.motion] ?? this.motions.idle;
  }

  get progress(): number {
    return motionProgress(this.def, this.frame);
  }

  get airborne(): boolean {
    return this.z > 0.01;
  }

  get maxHp(): number {
    return this.stats.maxHp;
  }

  get alive(): boolean {
    return !this.dead;
  }

  /** Hurt box in world space (x, z, depth). */
  hurtBox(): HitBox {
    const w = BODY_HALF_WIDTH * 2 * this.scale;
    const h = BODY_HEIGHT * this.scale;
    const crouch = this.motion === 'down' || this.motion === 'dead' ? 0.4 : 1;
    return { x: 0, z: h * crouch * 0.5, w, h: h * crouch, depth: HURT_DEPTH_TOLERANCE };
  }

  setMotion(name: string, world?: WorldQuery, opts: { keepMomentum?: boolean } = {}): void {
    if (!this.motions[name]) return;
    const def = this.motions[name];
    if (!opts.keepMomentum && !def.keepMomentum) this.vx = 0;
    this.motion = name;
    this.frame = 0;
    this.hitBy.clear();
    if (def.sfx?.length) world?.playSound?.(def.sfx[0].name, this.x);
  }

  /** Current damage windows, if this frame is an active attack frame. */
  currentHits(): HitWindow[] {
    return activeHits(this.def, this.frame);
  }

  invulnerable(): boolean {
    return isInvulnerable(this.def, this.frame);
  }

  faceTowards(x: number): void {
    if (Math.abs(x - this.x) > 2) this.facing = x > this.x ? 1 : -1;
  }

  /**
   * Applies scripted motion movement + gravity, resolves the floor, and steps
   * the motion frame. Returns true when the motion finished this step.
   */
  step(world: WorldQuery): boolean {
    if (this.hitstop > 0) {
      this.hitstop--;
      return false;
    }
    const def = this.def;

    if (def.move) {
      if (def.move.x) this.x += def.move.x * this.facing;
      if (def.move.z) this.vz += def.move.z;
    }
    if (def.steer && this.intentX) {
      this.vx = def.steer * this.intentX;
    }

    this.x += this.vx;
    this.z += this.vz;
    this.vx *= this.airborne ? 0.99 : 0.8;

    const g = (def.gravity ?? 1) * GRAVITY;
    const floor = world.floorAt(this.x, this.depth, this.z);
    if (this.z > floor) {
      this.vz = Math.max(-MAX_FALL, this.vz - g);
      this.grounded = false;
    } else {
      if (!this.grounded && this.vz < -1 && this.airborne) {
        // landing
        this.onLand?.(world);
      }
      this.z = floor;
      this.vz = 0;
      this.grounded = true;
    }

    this.x = clamp(this.x, world.bounds.x1 + 8, world.bounds.x2 - 8);
    this.depth = clamp(this.depth, world.depthRange[0], world.depthRange[1]);

    if (this.flash > 0) this.flash--;
    if (this.comboTimer > 0) {
      this.comboTimer--;
      if (this.comboTimer === 0) this.comboIndex = 0;
    }

    this.frame++;
    const finished = this.frame >= def.frames;
    if (finished && (def.autoExit ?? true)) {
      this.onMotionEnd?.(world);
      return true;
    }
    return false;
  }

  /** Hooks installed by controllers (player / AI). */
  onLand?: (world: WorldQuery) => void;
  onMotionEnd?: (world: WorldQuery) => void;

  /** Applies a landed hit. Returns the damage dealt. */
  applyHit(attacker: Unit, hit: HitWindow, dirX: number, crit: boolean): number {
    const atk = attacker.stats.atk;
    const def = this.stats.def;
    // Damage curve: linear in attack rating, soft-capped by defence.
    let dmg = hit.damage * (1 + atk / 900) * (140 / (140 + def));
    if (crit) dmg *= 1.5;
    dmg = Math.max(1, Math.round(dmg));
    this.hp = Math.max(0, this.hp - dmg);
    this.flash = 6;
    this.hitstop = hit.hitstop;
    attacker.hitstop = Math.max(attacker.hitstop, hit.hitstop);

    const resist = 1 / Math.max(0.35, this.stats.weight);
    this.z += Math.max(0, hit.launch) * resist;
    this.vz = Math.max(this.vz, hit.launch * resist);
    this.vx = dirX * hit.knockback * resist;
    this.facing = (dirX > 0 ? -1 : 1) as 1 | -1;

    if (this.hp <= 0) {
      this.dead = true;
      this.setMotion('dead');
      this.vx = dirX * Math.max(hit.knockback, 3);
      this.vz = Math.max(this.vz, 5);
    } else if (this.z > 0.5 || hit.launch > 2) {
      this.setMotion('airhit');
    } else {
      this.setMotion('hit');
    }

    this.comboIndex++;
    this.comboTimer = 90;
    return dmg;
  }
}

/** Centre of a unit in world space, for effects and camera targets. */
export const unitCenter = (u: Unit): { x: number; z: number } => ({
  x: u.x,
  z: u.z + BODY_HEIGHT * 0.5 * u.scale,
});
