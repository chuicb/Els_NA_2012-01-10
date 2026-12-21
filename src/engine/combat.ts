/**
 * Hit resolution.
 *
 * Every active attack window is turned into a world-space box and tested
 * against every opposing unit's hurt box. A window may only connect with the
 * same target `maxHits` times (default 1), which is what makes the retail
 * client's multi-hit skills tick instead of deleting a target in one frame.
 */
import type { HitBox } from './math.ts';
import { BODY_HEIGHT, HURT_DEPTH_TOLERANCE, type Unit, type WorldQuery } from './unit.ts';
import type { HitWindow } from './motion.ts';
import type { EffectSystem } from './effects.ts';
import { Rng } from './math.ts';

export interface HitEvent {
  attacker: Unit;
  target: Unit;
  hit: HitWindow;
  damage: number;
  crit: boolean;
  x: number;
  z: number;
  depth: number;
  /** Direction the knockback pushes the target. */
  dirX: 1 | -1;
}

export const worldHitBox = (u: Unit, box: HitBox): HitBox => ({
  x: u.x + box.x * u.facing,
  z: u.z + box.z,
  w: box.w,
  h: box.h,
  depth: box.depth,
});

export interface ResolveOptions {
  rng: Rng;
  effects: EffectSystem;
  world: WorldQuery;
  /** Called for every connected hit so the world can track combo/score. */
  onHit?(ev: HitEvent): void;
}

/**
 * Resolves all hits for this frame. Units are visited in id order so the
 * outcome is deterministic regardless of array churn.
 */
export function resolveCombat(units: readonly Unit[], opts: ResolveOptions): HitEvent[] {
  const events: HitEvent[] = [];
  const ordered = [...units].sort((a, b) => a.id - b.id);
  for (const attacker of ordered) {
    if (attacker.dead) continue;
    const windows = attacker.currentHits();
    if (windows.length === 0) continue;
    for (const target of ordered) {
      if (target === attacker || target.dead || target.team === attacker.team) continue;
      if (target.invulnerable()) continue;
      for (const hit of windows) {
        const box = worldHitBox(attacker, hit.box);
        const hb = target.hurtBox();
        // Depth (2.5D plane) tolerance.
        const depthTol = Math.min(box.depth, hb.depth);
        if (Math.abs(target.depth - attacker.depth) > depthTol) continue;
        // Horizontal overlap: box.x is the centre of the attack box.
        const halfW = box.w / 2;
        if (Math.abs(target.x - box.x) > halfW + hb.w / 2) continue;
        // Vertical overlap.
        const boxTop = box.z + box.h / 2;
        const boxBottom = box.z - box.h / 2;
        const tgtTop = target.z + hb.z + hb.h / 2;
        const tgtBottom = target.z + hb.z - hb.h / 2;
        if (boxBottom > tgtTop || boxTop < tgtBottom) continue;

        const key = target.id;
        const already = attacker.hitBy.get(key) ?? 0;
        if (already >= (hit.maxHits ?? 1)) continue;

        const crit = opts.rng.next() * 100 < attacker.stats.crit;
        const dirX: 1 | -1 =
          target.x !== attacker.x
            ? (target.x > attacker.x ? 1 : -1)
            : ((attacker.facing as number) as 1 | -1);
        const damage = target.applyHit(attacker, hit, dirX, crit);
        attacker.hitBy.set(key, already + 1);
        attacker.mp = Math.min(attacker.stats.maxMp, attacker.mp + hit.mp);

        const cx = (box.x + target.x) / 2;
        const cz = target.z + BODY_HEIGHT * 0.45 * target.scale;
        opts.effects.spark(cx, cz, target.depth, hit.kind, crit);
        opts.effects.damage(target.x, cz, target.depth, damage, crit);
        const ev: HitEvent = {
          attacker,
          target,
          hit,
          damage,
          crit,
          x: cx,
          z: cz,
          depth: target.depth,
          dirX,
        };
        events.push(ev);
        opts.onHit?.(ev);
      }
    }
  }
  return events;
}

/** Depth tolerance used by effects that should stay on the target's plane. */
export const EFFECT_DEPTH = HURT_DEPTH_TOLERANCE;
