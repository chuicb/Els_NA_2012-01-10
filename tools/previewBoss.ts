/** Captures the boss room (and the clear screen) by fast-forwarding with a buffed player. */
import { createCanvas } from '@napi-rs/canvas';
import { mkdirSync, writeFileSync } from 'node:fs';
import { DungeonGame } from '../src/engine/game.ts';
import { InputState } from '../src/engine/input.ts';
import { REGISTRY, STAGES } from '../src/game/content.ts';
import { drawBackdrop, drawEffects, drawGround, drawHud, drawUnits } from '../src/game/render.ts';

mkdirSync('out/shots', { recursive: true });
const W = 960, H = 600;
const canvas = createCanvas(W, H);
const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
const input = new InputState();
const game = new DungeonGame(STAGES[0], REGISTRY, 'elsword', 99, W);
game.player.stats.atk = 900;
game.player.stats.maxHp = 99999;
game.player.hp = 99999;
game.player.stats.def = 400;
(game as unknown as { advanceRoom(): void }).advanceRoom();
const view = { width: W, height: H, cameraX: game.cameraX };

const render = (name: string) => {
  view.cameraX = game.cameraX;
  ctx.clearRect(0, 0, W, H);
  drawBackdrop(ctx, view, game.roomIndex);
  drawGround(ctx, view, game);
  drawUnits(ctx, view, game);
  drawEffects(ctx, view, game);
  drawHud(ctx, view, game, game.playerArch.name);
  writeFileSync(`out/shots/${name}.png`, canvas.toBuffer('image/png'));
  console.log('wrote', name, 'phase', game.phase, 'enemies', game.enemiesLeft, 'boss', game.units.filter(u=>REGISTRY[u.archetype]?.boss).length);
};

let capturedBoss = false;
for (let f = 0; f < 7000; f++) {
  input.setAll({ right: true, attack: f % 20 < 3, magic: f % 90 === 40, skill1: f % 200 === 60 });
  input.beginStep();
  game.update(input.snapshot);
  const boss = game.units.find((u) => REGISTRY[u.archetype]?.boss && !u.dead);
  if (boss && !capturedBoss && boss.hp < boss.maxHp * 0.95 && boss.hitstop === 0) { render('boss-fight'); capturedBoss = true; }
  if (f % 1000 === 0) console.log('f',f,'phase',game.phase,'wave',game.waveIndex,'enemies',game.enemiesLeft,'x',game.player.x.toFixed(0),'units',game.units.length);
  if (game.phase === 'complete') { render('stage-clear'); break; }
  if (game.phase === 'failed') { render('failed'); break; }
}
