#!/usr/bin/env node
/**
 * Boots the built browser bundle inside a minimal DOM shim and plays a few
 * hundred frames, to catch runtime errors the type checker cannot see.
 */
import { createCanvas } from '@napi-rs/canvas';
import { writeFileSync, mkdirSync } from 'node:fs';

const canvas = createCanvas(960, 600);
const ctx = canvas.getContext('2d');
const listeners = { keydown: [], keyup: [], blur: [] };
const queue = [];

globalThis.document = {
  getElementById: (id) => (id === 'screen' ? canvas : null),
};
globalThis.window = {
  addEventListener: (type, fn) => listeners[type]?.push(fn),
  devicePixelRatio: 1,
};
globalThis.requestAnimationFrame = (fn) => queue.push(fn);
let clock = 0;
globalThis.performance = { now: () => clock };

const fire = (type, code) => {
  for (const fn of listeners[type] ?? []) fn({ code, preventDefault() {} });
};

await import('../web/dist/app.js');

let now = 0;
const steps = 400;
for (let i = 0; i < steps && queue.length; i++) {
  const fn = queue.shift();
  now += 1000 / 60;
  clock = now;
  fn(now);
}
// press enter / move / attack for a few hundred more frames
fire('keydown', 'Enter');
fire('keyup', 'Enter');
for (let i = 0; i < 1400 && queue.length; i++) {
  const fn = queue.shift();
  now += 1000 / 60;
  clock = now;
  fn(now);
  if (i === 20) fire('keydown', 'ArrowRight');
  if (i === 60) fire('keyup', 'ArrowRight');
  if (i === 70) fire('keydown', 'Enter');
  if (i === 72) fire('keyup', 'Enter');
  if (i === 90) fire('keydown', 'Enter');
  if (i === 92) fire('keyup', 'Enter');
  if (i === 150) { fire('keydown', 'Enter'); }
  if (i === 152) { fire('keyup', 'Enter'); }
  if (i === 120) fire('keydown', 'KeyZ');
  if (i % 40 === 0) { fire('keydown', 'KeyZ'); fire('keyup', 'KeyZ'); }
}

mkdirSync('out', { recursive: true });
writeFileSync('out/browser-smoke.png', canvas.toBuffer('image/png'));
const x2 = globalThis.x2;
const scene = x2?.scenes?.top?.name ?? 'unknown';
console.log('browser bundle ran without exceptions; top scene =', scene);
console.log('wrote out/browser-smoke.png');
if (scene !== 'dungeon') {
  console.error('expected the scripted input to reach the dungeon, got', scene);
  process.exitCode = 1;
}
