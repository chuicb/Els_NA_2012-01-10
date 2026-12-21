#!/usr/bin/env node
/**
 * Headless playtest: a steering bot plays the first stage and prints the
 * outcome. Useful as a regression run for balance/AI changes.
 *
 *   node --experimental-strip-types tools/botRun.ts [elsword|aisha|rena] [seed]
 */
import { DungeonGame } from '../src/engine/game.ts';
import { InputState } from '../src/engine/input.ts';
import { REGISTRY, STAGES } from '../src/game/content.ts';
import { steer } from './steer.ts';

const character = process.argv[2] ?? 'elsword';
const seed = Number(process.argv[3] ?? 7);
const stage = STAGES[0];
const game = new DungeonGame(stage, REGISTRY, character, seed, 960);
const input = new InputState();

for (let f = 0; f < 20000; f++) {
  input.setAll(steer(game, f));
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
