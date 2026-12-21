import { createCanvas } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
import { RIGS, CLIPS, sampleClip } from '../src/game/rig.ts';
import { drawRig, drawProjectile } from '../src/game/skeleton.ts';
import { REGISTRY } from '../src/game/content.ts';

const canvas = createCanvas(1100, 720);
const ctx = canvas.getContext('2d');
ctx.fillStyle = '#1a1626';
ctx.fillRect(0, 0, 1100, 720);
ctx.fillStyle = '#2a2340';
ctx.fillRect(0, 560, 1100, 160);

const motions = ['idle', 'run', 'dash', 'jump', 'attack1', 'attack2', 'attack3', 'attack4', 'skill2', 'hit', 'down'];
const chars: { id: string; rig: string }[] = [
  { id: 'elsword', rig: 'swordsman' },
  { id: 'aisha', rig: 'mage' },
  { id: 'rena', rig: 'archer' },
];
motions.forEach((m, i) => {
  const x = 90 + (i % 6) * 175;
  const y = 300 + Math.floor(i / 6) * 300;
  const rig = RIGS[chars[i % 3].rig];
  const clip = CLIPS[chars[i % 3].rig][m] ?? CLIPS[chars[i % 3].rig].idle;
  const sampled = sampleClip(clip, 0.45);
  drawRig(ctx, rig, sampled, { x, y, facing: 1, scale: 1.1, palette: REGISTRY[chars[i % 3].id].palette ?? {} });
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '13px sans-serif';
  ctx.fillText(`${m} (${chars[i % 3].id})`, x - 50, y + 20);
});

// monsters row
const mons: { rig: string; clip: string; label: string }[] = [
  { rig: 'bender', clip: 'idle', label: 'bender idle' },
  { rig: 'bender', clip: 'attack', label: 'bender attack' },
  { rig: 'robin', clip: 'idle', label: 'robin idle' },
  { rig: 'robin', clip: 'attack', label: 'robin attack' },
  { rig: 'dragon', clip: 'idle', label: 'dragon idle' },
  { rig: 'dragon', clip: 'attack', label: 'dragon attack' },
];
mons.forEach((m, i) => {
  const x = 110 + i * 175;
  const y = 660;
  const rig = RIGS[m.rig];
  const clip = CLIPS[m.rig][m.clip] ?? CLIPS[m.rig].idle;
  drawRig(ctx, rig, sampleClip(clip, 0.35), { x, y, facing: -1, scale: 1.05, palette: {} });
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(m.label, x - 46, y + 18);
});

drawProjectile(ctx, 'bolt', 1000, 60, 1, 0.3);
drawProjectile(ctx, 'arrow', 1000, 100, -1, 0.3);

writeFileSync('out/rig-preview.png', canvas.toBuffer('image/png'));
console.log('wrote out/rig-preview.png');
