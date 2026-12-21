/**
 * Monster AI.
 *
 * Retail monsters are scripted per archetype (their behaviour lives in the
 * `.lua` motion scripts shipped in the archives). The recreation approximates
 * the two families that the recreation ships with: chargers that close the
 * distance and strike, and ranged units that keep their spacing.
 */
import { clamp, sign } from './math.ts';
import { DEPTH_SPEED, type Unit, type WorldQuery } from './unit.ts';
import type { ArchetypeDef } from './registry.ts';

export interface AiWorld extends WorldQuery {
  spawnProjectile(owner: Unit, archetype: string, ox: number): void;
  playSound(name: string): void;
}

const IDLE_MOTIONS = new Set(['idle', 'walk', 'run']);

export function updateAi(u: Unit, arch: ArchetypeDef, targets: readonly Unit[], world: AiWorld): void {
  if (u.dead || u.hitstop > 0) return;
  const ai = arch.ai;
  if (!ai) return;
  const def = u.def;
  // Hurt / attack motions play out on their own.
  if (!IDLE_MOTIONS.has(u.motion)) return;
  if (u.aiCooldown > 0) u.aiCooldown--;
  u.aiTimer++;

  const alive = targets.filter((t) => !t.dead);
  if (alive.length === 0) {
    if (u.motion !== 'idle') u.setMotion('idle', world);
    return;
  }
  // Closest target, with depth counting for less than horizontal distance.
  let best = alive[0];
  let bestScore = Infinity;
  for (const t of alive) {
    const s = Math.abs(t.x - u.x) + Math.abs(t.depth - u.depth) * 900;
    if (s < bestScore) {
      bestScore = s;
      best = t;
    }
  }

  const dx = best.x - u.x;
  const desired = ai.ranged ? 210 : ai.attackRange * 0.72;
  const tooClose = ai.ranged && Math.abs(dx) < 120;
  const inRange = Math.abs(dx) <= ai.attackRange && Math.abs(best.depth - u.depth) < 0.075;

  u.faceTowards(best.x);

  // Line up on the target's depth plane first, then close in.
  const depthDelta = best.depth - u.depth;
  if (Math.abs(depthDelta) > 0.02) {
    u.depth = clamp(u.depth + sign(depthDelta) * DEPTH_SPEED, 0.02, 1);
  }

  if (inRange && u.aiCooldown === 0 && Math.abs(depthDelta) < 0.06) {
    if (ai.ranged && arch.projectile) {
      u.setMotion('attack', world);
      u.aiCooldown = ai.cooldown;
      // Fire on the wind-up frame via a one-shot timer on the unit.
      u.aiMode = 'firing';
      return;
    }
    u.setMotion('attack', world);
    u.aiCooldown = ai.cooldown;
    return;
  }

  // Firing hand-off for ranged units.
  if (u.aiMode === 'firing') {
    if (arch.projectile && u.frame >= arch.projectile.at[0]) {
      world.spawnProjectile(u, arch.projectile.archetype, 0);
      u.aiMode = 'idle';
    }
  }

  if (Math.abs(dx) > desired) {
    const dir = sign(dx);
    u.vx = dir * u.stats.speed * (0.6 + ai.aggression * 0.4);
    u.facing = dir as 1 | -1;
    if (u.motion !== 'run') u.setMotion('run', world, { keepMomentum: true });
  } else if (tooClose) {
    const dir = -sign(dx);
    u.vx = dir * u.stats.speed * 0.7;
    u.facing = (-dir || 1) as 1 | -1;
    if (u.motion !== 'walk') u.setMotion('walk', world, { keepMomentum: true });
  } else if (u.motion === 'run' || u.motion === 'walk') {
    u.vx = 0;
    u.setMotion('idle', world);
  }

  // Attack motion finished: back to idle so the next decision can run.
  if (u.motion === 'attack' && u.frame >= def.frames - 1) u.setMotion('idle', world);
}
