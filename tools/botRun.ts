#!/usr/bin/env node
/**
 * Headless playtest: a steering bot plays the first stage and prints the
 * outcome. Useful as a regression run for balance/AI changes.
 *
 *   node --experimental-strip-types tools/botRun.ts [elsword|aisha|rena] [seed]
 */
import { DungeonGame } from '../src/engine/game.ts';
import { InputState, type Button } from '../src/engine/input.ts';
import { REGISTRY, STAGES } from '../src/game/content.ts';

const character = process.argv[2] ?? 'elsword';
const seed = Number(process.argv[3] ?? 7);
const stage = STAGES[0];
const game = new DungeonGame(stage, REGISTRY, character, seed, 960);
const input = new InputState();
const skills = game.playerArch.skills ?? [];

for (let f = 0; f < 20000; f++) {
  const p = game.player;
  const keys: Partial<Record<Button, boolean>> = {};
  const target = game.units
    .filter((u) => u.team === 'enemy' && !u.dead)
    .sort((a, b) => Math.abs(a.x - p.x) + Math.abs(a.depth - p.depth) * 600 - (Math.abs(b.x - p.x) + Math.abs(b.depth - p.depth) * 600))[0];

  if (target) {
    const dx = target.x - p.x;
    const dd = target.depth - p.depth;
    if (dx > 62) keys.right = true;
    else if (dx < -62) keys.left = true;
    if (dd > 0.02) keys.down = true;
    else if (dd < -0.02) keys.up = true;
    const close = Math.abs(dx) < 96 && Math.abs(dd) < 0.05;
    if (close) keys.attack = f % 6 < 2;
    if (close && f % 140 === 60) keys.magic = true;
    if (close && p.mp >= skills[0].cost && f % 320 === 120) keys.skill1 = true;
    if (close && p.mp >= skills[1].cost && f % 640 === 300) keys.skill2 = true;
  } else {
    keys.right = true;
  }

  input.setAll(keys);
  input.beginStep();
  game.update(input.snapshot);
  if (game.phase === 'complete' || game.phase === 'failed') break;
}

const h = game.hud;
console.log(
  [
    `character   ${game.playerArch.name}`,
    `result       ${h.phase}`,
    `time         ${h.elapsed.toFixed(1)}s`,
    `room         ${game.roomIndex + 1}/${stage.rooms.length}`,
    `kills        ${h.kills}`,
    `max combo    ${h.maxCombo}`,
    `score        ${h.score}`,
    `hp           ${Math.round(game.player.hp)}/${game.player.maxHp}`,
  ].join('\n'),
);
