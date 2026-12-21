/**
 * Browser entry point: canvas, keyboard, fixed 60 Hz loop.
 *
 * The simulation always steps at 60 Hz (the retail client's field tick) while
 * rendering runs at the display refresh rate, so behaviour is frame-rate
 * independent and matches the timings authored in the motion tables.
 */
import { DungeonGame } from '../engine/game.ts';
import { InputState, type Button } from '../engine/input.ts';
import { SceneStack, type SceneContext } from '../engine/state.ts';
import { REGISTRY, STAGES } from './content.ts';
import { Sfx } from './audio.ts';
import { createTitleScene, type App } from './scenes.ts';
import { loadArt } from './art.ts';

const WIDTH = 960;
const HEIGHT = 600;

const canvas = document.getElementById('screen') as HTMLCanvasElement | null;
if (!canvas) throw new Error('missing #screen canvas');
const ctx = canvas.getContext('2d', { alpha: false });
if (!ctx) throw new Error('no 2d context');

canvas.width = WIDTH;
canvas.height = HEIGHT;

const input = new InputState();
const scenes = new SceneStack();
const sfx = new Sfx();

const app: App = {
  ctx,
  view: { width: WIDTH, height: HEIGHT, cameraX: 0 },
  input,
  scenes,
  sfx,
  selected: 0,
  characterId: 'elsword',
  game: null,
  result: null,
  art: {},
  startRun(id: string) {
    app.game = new DungeonGame(STAGES[0], REGISTRY, id, (Math.random() * 1e9) | 0, WIDTH);
    app.result = null;
  },
  toCharSelect() {
    app.game = null;
    app.result = null;
  },
};

// Real client illustrations, if tools/extractArt.ts has produced them.
void loadArt('/assets', async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`art ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob());
  return { image: bitmap, width: bitmap.width, height: bitmap.height };
}).then((art) => {
  app.art = art;
});

const KEYMAP: Record<string, Button> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  KeyA: 'left',
  KeyD: 'right',
  KeyW: 'up',
  KeyS: 'down',
  KeyZ: 'attack',
  KeyX: 'magic',
  KeyC: 'jump',
  Space: 'jump',
  Digit1: 'skill1',
  Digit2: 'skill2',
  Digit3: 'skill3',
  Enter: 'start',
  Escape: 'pause',
};

window.addEventListener('keydown', (e) => {
  const button = KEYMAP[e.code];
  if (button) {
    e.preventDefault();
    input.set(button, true);
    if (!sfx.enabled) return;
    sfx.init();
  }
});
window.addEventListener('keyup', (e) => {
  const button = KEYMAP[e.code];
  if (button) {
    e.preventDefault();
    input.set(button, false);
  }
});
window.addEventListener('blur', () => input.reset());

const context: SceneContext = { dt: 1 / 60, frame: 0, time: 0 };
scenes.push(createTitleScene(app), context);

const STEP = 1 / 60;
let accumulator = 0;
let last = performance.now();

const frame = (now: number): void => {
  const elapsed = Math.min(0.25, (now - last) / 1000);
  last = now;
  accumulator += elapsed;

  let steps = 0;
  while (accumulator >= STEP && steps < 6) {
    input.beginStep();
    context.dt = STEP;
    context.time += STEP;
    scenes.update(context);
    context.frame++;
    accumulator -= STEP;
    steps++;
  }

  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  scenes.render(context);
  requestAnimationFrame(frame);
};

requestAnimationFrame(frame);

// Expose for debugging in the console.
(globalThis as unknown as { x2?: unknown }).x2 = { app, input, scenes };
