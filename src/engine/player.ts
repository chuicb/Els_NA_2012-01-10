/**
 * Player controller — the recreation of `CX2GUUser` input handling plus the
 * command-combo system.
 *
 * Retail Elsword binds Z (physical), X (magic), C (jump), double-taps on ←/→
 * for the dash and 1..4 for skill slots. The combo strings are chains of
 * motions that can be cancelled into each other inside a window, which is
 * exactly what `CHAIN` below encodes (ZZZ, ZZX, dash-Z, air-Z, ...).
 */
import type { Snapshot } from './input.ts';
import { DashDetector } from './input.ts';
import { approach, clamp } from './math.ts';
import { DEPTH_SPEED, type Unit } from './unit.ts';
import type { ArchetypeDef, Registry } from './registry.ts';

export const HURT_MOTIONS = new Set(['hit', 'airhit', 'down', 'getup', 'dead', 'spawn']);

export interface PlayerControllerState {
  dash: DashDetector;
  /** Chain depth inside the current attack string. */
  chain: number;
  /** Frames since the last attack input, used to break strings. */
  chainTimer: number;
  skillCooldown: number[];
  /** Magic attack projectile already fired for the current motion? */
  firedProjectile: boolean;
}

export const newControllerState = (): PlayerControllerState => ({
  dash: new DashDetector(14),
  chain: 0,
  chainTimer: 0,
  skillCooldown: [0, 0, 0],
  firedProjectile: false,
});

export interface PlayerWorld {
  frame: number;
  spawnProjectile(owner: Unit, archetype: string, ox: number): void;
  playSound(name: string): void;
}

/**
 * Steps the player's intent for one simulation frame.
 * Called *before* `unit.step()` so scripted motion movement sees fresh intent.
 */
export function controlPlayer(
  p: Unit,
  arch: ArchetypeDef,
  registry: Registry,
  st: PlayerControllerState,
  input: Snapshot,
  world: PlayerWorld,
): void {
  if (p.dead) return;
  for (let i = 0; i < st.skillCooldown.length; i++) {
    if (st.skillCooldown[i] > 0) st.skillCooldown[i]--;
  }
  if (st.chainTimer > 0 && --st.chainTimer === 0) st.chain = 0;

  const def = p.def;
  const dir = (input.right.down ? 1 : 0) - (input.left.down ? 1 : 0);
  const depthDir = (input.down.down ? 1 : 0) - (input.up.down ? 1 : 0);
  p.intentX = dir;

  // Frozen by a connected hit: nothing to do.
  if (p.hitstop > 0) return;

  // Natural MP trickle (the retail client regenerates mana slowly over time).
  p.mp = Math.min(p.stats.maxMp, p.mp + 0.05);

  const hurt = HURT_MOTIONS.has(p.motion);
  if (hurt) {
    if (p.motion === 'down' && p.frame >= def.frames - 1) p.setMotion('getup', world as never);
    return;
  }

  const dashDir = st.dash.update(dir, input.left.pressed || input.right.pressed, world.frame);

  /* ---------------- airborne ---------------- */
  if (p.airborne) {
    if (p.motion !== 'airattack' && input.attack.pressed) {
      p.setMotion('airattack', world as never);
      world.playSound('slash');
      return;
    }
    if (p.motion === 'jump' || p.motion === 'airattack' || p.motion === 'airmagic') {
      // Air control.
      if (dir !== 0) p.vx = approach(p.vx, dir * p.stats.speed * 0.85, 0.55);
      if (depthDir !== 0) p.depth = clamp(p.depth + depthDir * DEPTH_SPEED * 0.8, 0.02, 1);
    }
    return;
  }

  /* ---------------- grounded ---------------- */
  const canAct = !def.hits || p.frame >= (def.cancelFrom ?? def.frames);

  // Skills.
  const skills = arch.skills ?? [];
  for (let i = 0; i < Math.min(3, skills.length); i++) {
    const key = ([input.skill1, input.skill2, input.skill3] as const)[i];
    if (key.pressed && st.skillCooldown[i] === 0 && p.mp >= skills[i].cost) {
      p.mp -= skills[i].cost;
      st.skillCooldown[i] = skills[i].cooldown;
      st.chain = 0;
      p.setMotion(skills[i].motion, world as never);
      world.playSound('skill');
      return;
    }
  }

  // Dash (double tap) — also cancels the tail of a ground attack.
  if (dashDir !== 0 && canAct) {
    p.facing = dashDir as 1 | -1;
    p.setMotion('dash', world as never);
    world.playSound('dash');
    st.chain = 0;
    return;
  }

  // Jump.
  if (input.jump.pressed && canAct) {
    p.setMotion('jump', world as never);
    p.vz = p.stats.jump;
    p.grounded = false;
    world.playSound('jump');
    st.chain = 0;
    return;
  }

  // Attacks. An attack started from a dash becomes the dash attack, an attack
  // chained within the cancel window advances the string.
  const attacking = Boolean(def.hits);
  if (input.attack.pressed) {
    if (!attacking || canAct) {
      const next = attacking && canAct ? st.chain + 1 : 1;
      const name = next === 1 && p.motion === 'dash' ? 'dashattack' : `attack${Math.min(next, 4)}`;
      if (p.motions[name]) {
        st.chain = Math.min(next, 4);
        st.chainTimer = 34;
        p.setMotion(name, world as never);
        world.playSound('slash');
        return;
      }
    }
  }
  if (input.magic.pressed && (!attacking || canAct)) {
    const name = p.motion === 'dash' ? 'dashmagic' : 'magic1';
    if (p.motions[name]) {
      p.setMotion(name, world as never);
      st.firedProjectile = false;
      st.chain = 0;
      world.playSound('magic');
      return;
    }
  }

  // Fire the magic projectile at the right frame of the motion.
  const proj = arch.projectile;
  if (proj && p.motion.startsWith('magic') && !st.firedProjectile && p.frame >= proj.at[0]) {
    st.firedProjectile = true;
    world.spawnProjectile(p, proj.archetype, 0);
  }

  // Free movement (only outside locked motions).
  const locked = attacking || p.motion === 'dash' || p.motion === 'land';
  if (!locked) {
    const speed = p.stats.speed;
    if (dir !== 0) {
      p.facing = dir as 1 | -1;
      p.vx = dir * speed;
      if (p.motion !== 'run') p.setMotion('run', world as never, { keepMomentum: true });
    } else if (depthDir !== 0) {
      p.vx = 0;
      if (p.motion !== 'walk') p.setMotion('walk', world as never, { keepMomentum: true });
    } else if (p.motion === 'run' || p.motion === 'walk' || p.motion === 'dash') {
      p.setMotion('idle', world as never);
    }
    if (depthDir !== 0) {
      const moveScale = p.motion === 'run' ? 0.75 : 1;
      p.depth = clamp(p.depth + depthDir * DEPTH_SPEED * moveScale, 0.02, 1);
    }
  } else if (def.steer && dir !== 0) {
    p.vx = def.steer * dir;
  }

  if (p.motion === 'dash' && p.frame >= def.frames - 1) {
    p.setMotion(dir !== 0 ? 'run' : 'idle', world as never);
  }
}
