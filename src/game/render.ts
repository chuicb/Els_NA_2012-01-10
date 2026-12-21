/**
 * World renderer + HUD.
 *
 * Projection: the field is 2.5D — x is horizontal, `depth` (0 front .. 1 back)
 * moves a unit up the screen and shrinks it, z is height above the floor. This
 * is the same projection the retail client uses for its dungeon fields, and it
 * is what makes jumping and depth-sorting read correctly.
 */
import type { DungeonGame } from '../engine/game.ts';
import { BODY_HEIGHT, type Unit } from '../engine/unit.ts';
import { CLIPS, RIGS, sampleClip } from './rig.ts';
import { DEFAULT_PALETTE, drawProjectile, drawRig } from './skeleton.ts';
import { REGISTRY } from './content.ts';
import { clamp, lerp } from '../engine/math.ts';

type Ctx = CanvasRenderingContext2D;

export interface View {
  width: number;
  height: number;
  cameraX: number;
}

export interface Projected {
  sx: number;
  sy: number;
  scale: number;
  groundY: number;
}

export const project = (view: View, x: number, depth: number, z: number): Projected => {
  const floorFront = view.height * 0.94;
  const floorBack = view.height * 0.72;
  const groundY = lerp(floorFront, floorBack, clamp(depth, 0, 1));
  const scale = 1 - 0.16 * clamp(depth, 0, 1);
  const sx = view.width / 2 + (x - view.cameraX);
  return { sx, sy: groundY - z * scale, scale, groundY };
};

/* ------------------------------------------------------------------ */
/* Backdrop                                                            */
/* ------------------------------------------------------------------ */

const hash = (n: number): number => {
  let h = Math.sin(n * 127.1) * 43758.5453;
  h -= Math.floor(h);
  return h;
};

export function drawBackdrop(ctx: Ctx, view: View, roomIndex: number): void {
  const { width: w, height: h } = view;
  const camp = view.cameraX;

  const sky = ctx.createLinearGradient(0, 0, 0, h);
  if (roomIndex === 0) {
    sky.addColorStop(0, '#20314a');
    sky.addColorStop(0.45, '#4a6b74');
    sky.addColorStop(0.7, '#8fa87d');
  } else {
    sky.addColorStop(0, '#241c33');
    sky.addColorStop(0.45, '#452f4f');
    sky.addColorStop(0.7, '#6c4f5c');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // moon
  ctx.beginPath();
  ctx.arc(w * 0.78 - camp * 0.015, h * 0.16, h * 0.075, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,244,214,0.85)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(w * 0.78 - camp * 0.015, h * 0.16, h * 0.11, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,240,200,0.12)';
  ctx.fill();

  // far hills
  const hill = (offset: number, base: number, amp: number, color: string, speed: number) => {
    ctx.beginPath();
    ctx.moveTo(-100, h);
    for (let x = -100; x <= w + 100; x += 20) {
      const t = (x + camp * speed) * 0.004 + offset;
      const y = base + Math.sin(t) * amp + Math.sin(t * 2.3) * amp * 0.4;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w + 100, h);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  hill(0, h * 0.5, 30, 'rgba(38,54,66,0.75)', 0.2);
  hill(9, h * 0.58, 24, 'rgba(30,44,52,0.85)', 0.42);

  // tree line (silhouettes), two parallax layers
  const trees = (speed: number, baseY: number, size: number, color: string, seed: number) => {
    const spacing = 150 * size;
    const start = Math.floor((camp * speed - w) / spacing);
    for (let i = start; i < start + Math.ceil((w * 3) / spacing); i++) {
      const px = i * spacing - camp * speed + hash(i + seed) * spacing * 0.5;
      const hgt = size * (110 + hash(i * 3.7 + seed) * 90);
      const trunkW = 7 * size;
      ctx.fillStyle = color;
      ctx.fillRect(px - trunkW / 2, baseY - hgt * 0.45, trunkW, hgt * 0.5);
      ctx.beginPath();
      ctx.moveTo(px, baseY - hgt);
      ctx.lineTo(px + size * 46, baseY - hgt * 0.32);
      ctx.lineTo(px - size * 46, baseY - hgt * 0.32);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(px, baseY - hgt * 1.15);
      ctx.lineTo(px + size * 34, baseY - hgt * 0.55);
      ctx.lineTo(px - size * 34, baseY - hgt * 0.55);
      ctx.closePath();
      ctx.fill();
    }
  };
  trees(0.55, h * 0.66, 0.85, 'rgba(16,26,30,0.9)', 11);
  trees(0.85, h * 0.72, 1.15, 'rgba(10,18,20,0.95)', 47);

  // fog
  const fog = ctx.createLinearGradient(0, h * 0.55, 0, h * 0.9);
  fog.addColorStop(0, 'rgba(180,200,190,0)');
  fog.addColorStop(0.5, 'rgba(170,196,180,0.18)');
  fog.addColorStop(1, 'rgba(120,140,130,0)');
  ctx.fillStyle = fog;
  ctx.fillRect(0, h * 0.55, w, h * 0.4);
}

export function drawGround(ctx: Ctx, view: View, game: DungeonGame): void {
  const { width: w, height: h } = view;
  const back = project(view, 0, 1, 0).groundY;
  const front = project(view, 0, 0, 0).groundY;

  const g = ctx.createLinearGradient(0, back, 0, front + 60);
  g.addColorStop(0, '#2c3f34');
  g.addColorStop(0.5, '#3a5240');
  g.addColorStop(1, '#243129');
  ctx.fillStyle = g;
  ctx.fillRect(0, back, w, h - back);
  ctx.fillStyle = '#1b241d';
  ctx.fillRect(0, front + 6, w, h - front);

  // depth rows of ground detail
  for (let d = 0.1; d < 1; d += 0.18) {
    const y = project(view, 0, d, 0).groundY;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.strokeStyle = `rgba(150,190,150,${0.05 + d * 0.05})`;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // scattered grass / stones in world space
  const spacing = 90;
  const start = Math.floor((view.cameraX - w) / spacing);
  for (let i = start; i < start + Math.ceil((w * 3) / spacing); i++) {
    const wx = i * spacing + hash(i * 1.7) * spacing * 0.6;
    const d = 0.08 + hash(i * 2.9) * 0.85;
    const p = project(view, wx, d, 0);
    const size = 3 + hash(i * 5.1) * 5;
    ctx.beginPath();
    ctx.ellipse(p.sx, p.groundY, size * p.scale * 1.6, size * p.scale * 0.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${30 + hash(i) * 30},${60 + hash(i * 3) * 40},${40 + hash(i * 7) * 30},0.55)`;
    ctx.fill();
  }

  // NOTE: raised platforms exist in the data model (`RoomDef.platforms`) and in
  // the collision code, but the prototype ships flat rooms: a depth-spanning
  // terrace reads badly at this camera angle. See docs/PARITY.md.
}

/* ------------------------------------------------------------------ */
/* Units                                                               */
/* ------------------------------------------------------------------ */

const drawShadow = (ctx: Ctx, p: Projected, width: number, alpha = 0.35): void => {
  ctx.beginPath();
  ctx.ellipse(p.sx, p.groundY, (width / 2) * p.scale, 7 * p.scale, 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(0,0,0,${alpha})`;
  ctx.fill();
};

export function drawUnit(ctx: Ctx, view: View, u: Unit): void {
  const arch = REGISTRY[u.archetype];
  const p = project(view, u.x, u.depth, u.z);
  const rigKey = arch?.rig ?? 'swordsman';

  if (u.kind === 'projectile') {
    drawProjectile(ctx, u.archetype, p.sx, p.sy, u.facing, 0.4);
    return;
  }

  drawShadow(ctx, p, BODY_HEIGHT * u.scale * 0.9, clamp(0.4 - u.z / 400, 0.1, 0.4));

  const rig = RIGS[rigKey];
  const clips = CLIPS[rigKey];
  if (!rig || !clips) return;
  const clip = clips[u.motion] ?? clips.idle;
  const sampled = sampleClip(clip, u.progress);
  const alpha = u.dead ? clamp(1 - (u.deadFrames - 30) / 60, 0, 1) : 1;
  if (alpha <= 0) return;
  const palette = { ...DEFAULT_PALETTE, ...(arch?.palette ?? {}) };
  drawRig(ctx, rig, sampled, {
    x: p.sx,
    y: p.sy,
    facing: u.facing,
    scale: p.scale * u.scale * 1.05,
    palette,
    flash: u.flash > 0 ? 1 : 0,
    alpha,
  });

  // boss aura
  if (arch?.boss) {
    ctx.beginPath();
    ctx.ellipse(p.sx, p.groundY - 40 * p.scale, 90 * p.scale, 20 * p.scale, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(186,120,255,0.25)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

export function drawUnits(ctx: Ctx, view: View, game: DungeonGame): void {
  const sorted = [...game.units].sort((a, b) => b.depth - a.depth || a.id - b.id);
  for (const u of sorted) drawUnit(ctx, view, u);
}

/* ------------------------------------------------------------------ */
/* Effects                                                             */
/* ------------------------------------------------------------------ */

export function drawEffects(ctx: Ctx, view: View, game: DungeonGame): void {
  const fx = game.effects;

  for (const s of fx.slashes) {
    const p = project(view, s.x, s.depth, s.z);
    const t = s.life / s.maxLife;
    const r = s.radius * p.scale * (1.25 - t * 0.35);
    const start = (s.flip ? 0.15 : -0.85) * Math.PI;
    const end = start + 0.7 * Math.PI;
    const grad = ctx.createLinearGradient(p.sx - r, p.sy - r, p.sx + r, p.sy + r);
    const magic = s.kind === 'magic';
    grad.addColorStop(0, magic ? 'rgba(150,225,255,0.05)' : 'rgba(255,255,255,0.05)');
    grad.addColorStop(0.6, magic ? 'rgba(150,225,255,0.85)' : 'rgba(255,248,220,0.9)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.save();
    ctx.translate(p.sx, p.sy - 40 * p.scale);
    ctx.scale(s.facing, 1);
    ctx.beginPath();
    ctx.arc(0, 0, r, start, end);
    ctx.strokeStyle = grad;
    ctx.lineWidth = (magic ? 12 : 9) * p.scale * t;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.92, start + 0.1, end - 0.1);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 3 * p.scale * t;
    ctx.stroke();
    ctx.restore();
  }

  for (const p0 of fx.particles) {
    const p = project(view, p0.x, p0.depth, p0.z);
    const t = p0.life / p0.maxLife;
    ctx.globalAlpha = clamp(t * 1.4, 0, 1);
    ctx.beginPath();
    if (p0.kind === 'dust') {
      ctx.ellipse(p.sx, p.sy, p0.size * 2 * p.scale, p0.size * p.scale, 0, 0, Math.PI * 2);
    } else {
      ctx.arc(p.sx, p.sy, Math.max(0.6, p0.size * t * p.scale), 0, Math.PI * 2);
    }
    ctx.fillStyle = p0.color;
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  for (const n of fx.numbers) {
    const p = project(view, n.x, n.depth, n.z);
    const t = n.life / n.maxLife;
    ctx.globalAlpha = clamp(t * 1.6, 0, 1);
    ctx.font = `800 ${Math.round((n.crit ? 30 : 22) * p.scale)}px "Trebuchet MS", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(20,14,26,0.85)';
    ctx.strokeText(String(n.amount), p.sx, p.sy);
    ctx.fillStyle = n.crit ? '#ffe680' : '#ffffff';
    ctx.fillText(String(n.amount), p.sx, p.sy);
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left';
}

/* ------------------------------------------------------------------ */
/* HUD                                                                 */
/* ------------------------------------------------------------------ */

/** rounded rect helper (works on every canvas implementation) */
export function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

const bar = (
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  value: number,
  from: string,
  to: string,
  label?: string,
): void => {
  ctx.fillStyle = 'rgba(10,8,16,0.72)';
  ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillRect(x, y, w, h);
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, to);
  grad.addColorStop(1, from);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w * clamp(value, 0, 1), h);
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  if (label) {
    ctx.font = '700 11px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(label, x + 6, y + h - 3);
  }
};

export function drawHud(ctx: Ctx, view: View, game: DungeonGame, characterName: string): void {
  const { width: w, height: h } = view;
  const hud = game.hud;
  const p = game.player;

  // player plate
  ctx.fillStyle = 'rgba(12,10,20,0.55)';
  rr(ctx, 16, 14, 330, 86, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.stroke();

  // portrait
  ctx.save();
  ctx.beginPath();
  ctx.arc(58, 56, 30, 0, Math.PI * 2);
  ctx.clip();
  const grad = ctx.createLinearGradient(28, 26, 88, 86);
  grad.addColorStop(0, '#3a4f8a');
  grad.addColorStop(1, '#161a2c');
  ctx.fillStyle = grad;
  ctx.fillRect(28, 26, 60, 60);
  const rig = RIGS[REGISTRY[game.playerArch.id].rig];
  const clip = CLIPS[rig.name]?.idle;
  if (clip) {
    drawRig(ctx, rig, sampleClip(clip, (game.frame % 70) / 70), {
      x: 58,
      y: 92,
      facing: 1,
      scale: 0.62,
      palette: { ...DEFAULT_PALETTE, ...(game.playerArch.palette ?? {}) },
    });
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(58, 56, 30, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,230,160,0.7)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = '700 15px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillStyle = '#f4ecd8';
  ctx.fillText(characterName, 96, 34);

  const hpFrac = p.hp / p.maxHp;
  bar(ctx, 96, 44, 234, 14, hpFrac, hpFrac < 0.3 ? '#8c1f1f' : '#1f6b36', hpFrac < 0.3 ? '#ff6b6b' : '#63e08a');
  ctx.font = '700 11px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillText(`${Math.round(p.hp)} / ${p.maxHp}`, 100, 55);

  const mpFrac = p.mp / p.stats.maxMp;
  bar(ctx, 96, 64, 234, 12, mpFrac, '#1d3f8c', '#6fb4ff');
  // mp segment ticks each 100
  for (let i = 1; i < 3; i++) {
    const x = 96 + (234 * (i * 100)) / p.stats.maxMp;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(x, 64, 1.5, 12);
  }

  // skills
  const skills = game.playerArch.skills ?? [];
  skills.forEach((s, i) => {
    const x = 96 + i * 78;
    const y = 82;
    ctx.fillStyle = p.mp >= s.cost ? 'rgba(40,60,110,0.9)' : 'rgba(30,30,40,0.9)';
    rr(ctx, x, y, 70, 18, 5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.stroke();
    ctx.font = '700 10px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillStyle = p.mp >= s.cost ? '#e8f0ff' : 'rgba(200,200,210,0.5)';
    ctx.fillText(`${i + 1}  ${s.cost} MP`, x + 6, y + 13);
  });

  // stage info (top right)
  ctx.textAlign = 'right';
  ctx.font = '800 17px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(20,14,26,0.7)';
  const title = `${hud.stageName}`;
  const tw = ctx.measureText(title).width;
  ctx.fillRect(w - tw - 30, 16, tw + 18, 26);
  ctx.fillStyle = '#f6eddc';
  ctx.fillText(title, w - 20, 35);
  ctx.font = '600 12px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(235,225,205,0.8)';
  ctx.fillText(`${hud.roomName}  ·  wave ${Math.max(1, hud.waveIndex + 1)}/${hud.waveCount}  ·  ${hud.enemiesLeft} left`, w - 20, 54);
  ctx.textAlign = 'left';

  // boss bar
  const boss = game.units.find((u) => REGISTRY[u.archetype]?.boss && !u.dead);
  if (boss) {
    const bw = 520;
    const bx = (w - bw) / 2;
    ctx.textAlign = 'center';
    ctx.font = '700 13px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillStyle = '#ffd9d9';
    ctx.fillText(boss.displayName.toUpperCase(), w / 2, h - 74);
    ctx.textAlign = 'left';
    bar(ctx, bx, h - 66, bw, 12, boss.hp / boss.maxHp, '#5b1220', '#ff5d7a');
  }

  // combo
  if (hud.combo > 1) {
    const t = Math.min(1, game.comboTimer / 40);
    ctx.save();
    ctx.globalAlpha = 0.55 + t * 0.45;
    ctx.font = '900 44px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillStyle = '#ffe9a3';
    ctx.strokeStyle = 'rgba(30,20,40,0.9)';
    ctx.lineWidth = 5;
    ctx.strokeText(`${hud.combo}`, 40, h - 60);
    ctx.fillText(`${hud.combo}`, 40, h - 60);
    ctx.font = '800 16px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillStyle = '#fff3d0';
    ctx.fillText('COMBO', 42, h - 38);
    ctx.restore();
  }

  // banner
  if (game.banner.life > 0) {
    const a = clamp(game.banner.life / 30, 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = 'center';
    ctx.font = '900 34px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillStyle = game.banner.color;
    ctx.strokeStyle = 'rgba(20,14,26,0.85)';
    ctx.lineWidth = 6;
    ctx.strokeText(game.banner.text, w / 2, h * 0.3);
    ctx.fillText(game.banner.text, w / 2, h * 0.3);
    ctx.restore();
    ctx.textAlign = 'left';
  }

  // gate arrow
  if (hud.phase === 'gate') {
    const pulse = 0.5 + Math.sin(game.frame * 0.12) * 0.5;
    ctx.save();
    ctx.globalAlpha = 0.4 + pulse * 0.6;
    ctx.font = '900 40px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillStyle = '#a8d8ff';
    ctx.textAlign = 'center';
    ctx.fillText('→', w - 70, h * 0.5);
    ctx.restore();
    ctx.textAlign = 'left';
  }

  // controls hint
  ctx.font = '600 11px "Trebuchet MS", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(235,225,205,0.55)';
  ctx.fillText('← → move   ↑ ↓ depth   Z attack   X magic   C jump   →→ dash   1-3 skills   Esc pause', 20, h - 14);

  // damage flash
  if (game.effects.flash > 0) {
    ctx.fillStyle = `rgba(255,60,60,${0.06 * game.effects.flash})`;
    ctx.fillRect(0, 0, w, h);
  }

  // vignette
  const vig = ctx.createRadialGradient(w / 2, h / 2, h * 0.4, w / 2, h / 2, h * 0.95);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(6,4,12,0.55)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
}
