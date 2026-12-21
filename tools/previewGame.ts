/**
 * Headless capture harness: drives the real scene stack with a scripted
 * gamepad and writes PNGs, so the renderer can be checked without a browser.
 *
 *   node --experimental-strip-types tools/previewGame.ts [outDir]
 */
import { createCanvas } from '@napi-rs/canvas';
import { mkdirSync, writeFileSync } from 'node:fs';
import { DungeonGame } from '../src/engine/game.ts';
import { InputState, type Button } from '../src/engine/input.ts';
import { SceneStack, type SceneContext } from '../src/engine/state.ts';
import { REGISTRY, STAGES } from '../src/game/content.ts';
import { createTitleScene, type App } from '../src/game/scenes.ts';
import { loadArtNode } from './artNode.ts';

const W = 960;
const H = 600;
const outDir = process.argv[2] ?? 'out/shots';
mkdirSync(outDir, { recursive: true });

const canvas = createCanvas(W, H);
const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;

const input = new InputState();
const scenes = new SceneStack();

const app: App = {
  ctx,
  view: { width: W, height: H, cameraX: 0 },
  input,
  scenes,
  sfx: { play() {}, enabled: false, volume: 0 } as unknown as App['sfx'],
  selected: 0,
  characterId: 'elsword',
  game: null,
  result: null,
  art: await loadArtNode(),
  startRun(id: string) {
    app.game = new DungeonGame(STAGES[0], REGISTRY, id, 20240110, W);
    app.result = null;
  },
  toCharSelect() {
    app.game = null;
    app.result = null;
  },
};

const context: SceneContext = { dt: 1 / 60, frame: 0, time: 0 };
scenes.push(createTitleScene(app), context);

/** Scripted input: which buttons are held on a given frame. */
const scripted = (f: number): Partial<Record<Button, boolean>> => {
  const keys: Partial<Record<Button, boolean>> = {};
  if (f >= 24 && f < 28) keys.start = true; // title -> select
  if (f >= 40 && f < 43) keys.right = true; // pick aisha
  if (f >= 60 && f < 64) keys.start = true; // confirm -> village
  if (f >= 80 && f < 84) keys.start = true; // village -> dungeon
  if (f >= 100) {
    const t = f - 100;
    keys.right = t % 70 < 54;
    if (t % 24 < 3) keys.attack = true;
    if (t % 96 === 40) keys.magic = true;
    if (t % 150 === 90) keys.jump = true;
    if (t % 260 === 130) keys.skill1 = true;
    if (t % 400 === 220) keys.skill2 = true;
    if (t % 33 < 3) keys.up = true;
  }
  return keys;
};

const shots = new Set([18, 50, 74, 130, 300, 620, 1500]);
const total = 6000;
let bossShot = false;
const captured: string[] = [];

for (let f = 0; f < total; f++) {
  input.setAll(scripted(f));
  input.beginStep();
  context.time += 1 / 60;
  context.dt = 1 / 60;
  scenes.update(context);
  context.frame++;
  const bossAlive = app.game?.units.some((u) => REGISTRY[u.archetype]?.boss && !u.dead);
  if (bossAlive && !bossShot && f % 7 === 0) {
    bossShot = true;
    shots.add(f);
    console.log('boss appears at frame', f);
  }
  if (shots.has(f)) {
    ctx.clearRect(0, 0, W, H);
    scenes.render(context);
    const name = `${outDir}/frame-${String(f).padStart(4, '0')}.png`;
    writeFileSync(name, canvas.toBuffer('image/png'));
    captured.push(name);
  }
  if (app.result) {
    // capture the result screen once, then stop
    ctx.clearRect(0, 0, W, H);
    scenes.render(context);
    const name = `${outDir}/result.png`;
    writeFileSync(name, canvas.toBuffer('image/png'));
    captured.push(name);
    break;
  }
}

console.log(captured.join('\n'));
if (app.game) {
  const g = app.game;
  console.log(
    `phase=${g.phase} room=${g.roomIndex} x=${g.player.x.toFixed(0)} hp=${g.player.hp}/${g.player.maxHp} ` +
      `kills=${g.kills} combo=${g.maxCombo} score=${g.score} units=${g.units.length}`,
  );
}
