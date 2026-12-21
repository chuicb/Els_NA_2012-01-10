/**
 * Shared steering policy for the headless harnesses: walk to the nearest enemy,
 * line up on its depth, then attack / cast. Kept in one place so `botRun` (a
 * balance regression) and `previewBoss` (screenshot capture) play the same way.
 */
import type { DungeonGame } from '../src/engine/game.ts';
import type { Button } from '../src/engine/input.ts';

export function steer(game: DungeonGame, f: number): Partial<Record<Button, boolean>> {
  const p = game.player;
  const skills = game.playerArch.skills ?? [];
  const keys: Partial<Record<Button, boolean>> = {};

  const nearest = game.units
    .filter((u) => u.team === 'enemy' && !u.dead)
    .sort(
      (a, b) =>
        Math.abs(a.x - p.x) +
        Math.abs(a.depth - p.depth) * 600 -
        (Math.abs(b.x - p.x) + Math.abs(b.depth - p.depth) * 600),
    )[0];

  if (!nearest) {
    keys.right = true;
    return keys;
  }

  const dx = nearest.x - p.x;
  const dd = nearest.depth - p.depth;
  if (dx > 62) keys.right = true;
  else if (dx < -62) keys.left = true;
  if (dd > 0.02) keys.down = true;
  else if (dd < -0.02) keys.up = true;

  const close = Math.abs(dx) < 96 && Math.abs(dd) < 0.05;
  if (close) keys.attack = f % 6 < 2;
  if (close && f % 140 === 60) keys.magic = true;
  if (close && skills[0] && p.mp >= skills[0].cost && f % 320 === 120) keys.skill1 = true;
  if (close && skills[1] && p.mp >= skills[1].cost && f % 640 === 300) keys.skill2 = true;
  return keys;
}
