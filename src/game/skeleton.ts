/**
 * Forward kinematics + canvas rendering for the 2D rigs.
 *
 * Rendering is deliberately cel-shaded: every bone is drawn twice — once as a
 * slightly inflated dark silhouette, then in its palette colour with a rim
 * highlight — which reads like the hand-drawn look the retail client's
 * shader-driven toon meshes produce.
 */
import type { RigDef, SampledPose, Pose } from './rig.ts';

export const DEFAULT_PALETTE: Record<string, string> = {
  skin: '#f4d6bb',
  hair: '#3a2b2a',
  coat: '#3d4f86',
  pants: '#2b3550',
  boots: '#1d2336',
  metal: '#dbe3ef',
  body: '#7ec850',
  mouth: '#2a1717',
  wing: '#cbb6ff',
  bone: '#e6dcc2',
  skull: '#f7f2de',
  beak: '#ffd166',
  trim: '#f2e6c8',
};

export interface BoneTransform {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  angle: number;
}

export type Skeleton = Map<string, BoneTransform>;

const RAD = Math.PI / 180;

/** Solves the rig in local math space (x forward, y up, origin at the feet). */
export function solveRig(rig: RigDef, sampled: SampledPose): Skeleton {
  const out: Skeleton = new Map();
  const pose: Pose = sampled.pose;
  for (const bone of rig.bones) {
    const parent = bone.parent ? out.get(bone.parent) : undefined;
    const x1 = parent ? parent.x2 : sampled.root.x;
    const y1 = parent ? parent.y2 : rig.root.y + sampled.root.y;
    const angle = (parent ? parent.angle : 0) + bone.base + (pose[bone.name] ?? 0) * (bone.poseScale ?? 1);
    const rad = angle * RAD;
    const x2 = x1 + Math.sin(rad) * bone.len;
    const y2 = y1 + Math.cos(rad) * bone.len;
    out.set(bone.name, { x1, y1, x2, y2, angle });
  }
  return out;
}

type Ctx = CanvasRenderingContext2D;

const shade = (hex: string, amount: number): string => {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amount));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amount));
  const b = Math.max(0, Math.min(255, (n & 255) + amount));
  return `rgb(${r},${g},${b})`;
};

export interface DrawOptions {
  x: number;
  y: number;
  facing: 1 | -1;
  scale: number;
  palette: Record<string, string>;
  /** Damage flash: 0..1 overlay of white. */
  flash?: number;
  alpha?: number;
  /** Optional rim-light colour (magic charge etc). */
  glow?: string;
}

const BACK_BONES = new Set([
  'wingL',
  'wingL2',
  'wingLa',
  'wingR',
  'wingR2',
  'tail1',
  'tail2',
  'tail3',
  'armUpperL',
  'armLowerL',
  'thighL',
  'shinL',
  'footL',
]);

export function drawRig(ctx: Ctx, rig: RigDef, sampled: SampledPose, opts: DrawOptions): void {
  const skel = solveRig(rig, sampled);
  const pal = { ...DEFAULT_PALETTE, ...opts.palette };
  const flash = opts.flash ?? 0;
  const toScreen = (px: number, py: number): [number, number] => [
    opts.x + px * opts.facing * opts.scale,
    opts.y - py * opts.scale,
  ];

  ctx.save();
  if (opts.alpha !== undefined) ctx.globalAlpha = opts.alpha;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const colorOf = (key: string): string => pal[key] ?? '#999';

  const order = [...rig.bones].sort((a, b) => Number(BACK_BONES.has(a.name)) - Number(BACK_BONES.has(b.name)));

  for (const pass of [0, 1]) {
    for (const bone of order) {
      const t = skel.get(bone.name);
      if (!t || bone.len <= 0) continue;
      const [sx, sy] = toScreen(t.x1, t.y1);
      const [ex, ey] = toScreen(t.x2, t.y2);
      const w = bone.width * opts.scale;
      const color = pass === 0 ? '#191320' : colorOf(bone.color);

      if (bone.shape === 'head') {
        drawHeadBone(ctx, sx, sy, ex, ey, w, color, pass, opts, bone.name === 'head');
        continue;
      }
      if (bone.shape === 'blob') {
        ctx.beginPath();
        ctx.ellipse((sx + ex) / 2, (sy + ey) / 2, w * 0.62 + (pass === 0 ? 3 : 0), bone.len * opts.scale * 0.72 + (pass === 0 ? 3 : 0), 0, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        continue;
      }
      if (bone.shape === 'wing') {
        const nx = -(ey - sy);
        const ny = ex - sx;
        const len = Math.hypot(nx, ny) || 1;
        const ux = (nx / len) * w * 0.9;
        const uy = (ny / len) * w * 0.9;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(sx + ux * 2.2, sy + uy * 2.2, ex, ey);
        ctx.quadraticCurveTo(sx - ux * 0.4, sy - uy * 0.4, sx, sy);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
        continue;
      }
      if (bone.shape === 'weapon' && pass === 1) {
        drawWeapon(ctx, rig.weaponStyle, sx, sy, ex, ey, w, pal);
        continue;
      }
      if (bone.shape === 'weapon' && pass === 0) {
        // thin dark outline for the weapon
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.strokeStyle = color;
        ctx.lineWidth = w + 4 * opts.scale;
        ctx.stroke();
        continue;
      }

      // Regular limb / body: tapered capsule.
      const dx = ex - sx;
      const dy = ey - sy;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const w1 = (w / 2) * (pass === 0 ? 1 + 6 / Math.max(6, w) : 1);
      const w2 = w1 * (bone.taper ?? 0.72);
      ctx.beginPath();
      ctx.moveTo(sx + nx * w1, sy + ny * w1);
      ctx.lineTo(ex + nx * w2, ey + ny * w2);
      ctx.lineTo(ex - nx * w2, ey - ny * w2);
      ctx.lineTo(sx - nx * w1, sy - ny * w1);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();

      if (pass === 1 && bone.color !== 'metal') {
        // rim light along the front edge
        ctx.beginPath();
        ctx.moveTo(sx + nx * w1 * 0.55, sy + ny * w1 * 0.55);
        ctx.lineTo(ex + nx * w2 * 0.55, ey + ny * w2 * 0.55);
        ctx.strokeStyle = `rgba(255,255,255,${opts.glow ? 0.34 : 0.16})`;
        ctx.lineWidth = Math.max(1, w * 0.18);
        ctx.stroke();
      }
    }
  }

  // damage flash: a translucent white layer over the silhouette instead of
  // replacing the colours, so the palette still reads while being hit.
  if (flash > 0) {
    ctx.globalAlpha = (opts.alpha ?? 1) * 0.38 * flash;
    for (const bone of order) {
      const t = skel.get(bone.name);
      if (!t || bone.len <= 0) continue;
      const [sx, sy] = toScreen(t.x1, t.y1);
      const [ex, ey] = toScreen(t.x2, t.y2);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, bone.width * opts.scale);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ex, ey, Math.max(2, (bone.width * opts.scale) / 2), 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
    ctx.globalAlpha = opts.alpha ?? 1;
  }

  ctx.restore();
}

function drawHeadBone(
  ctx: Ctx,
  sx: number,
  sy: number,
  ex: number,
  ey: number,
  w: number,
  color: string,
  pass: number,
  opts: DrawOptions,
  isHead: boolean,
): void {
  const r = w * (isHead ? 0.95 : 1.05) + (pass === 0 ? 3 : 0);
  ctx.beginPath();
  ctx.arc(ex, ey, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (pass === 1 && isHead) {
    // eye + brow give the silhouette a face at gameplay distance
    const fx = ex + opts.facing * r * 0.34;
    const fy = ey - r * 0.12;
    const eye = opts.palette.eye ?? '#1a1420';
    if (eye !== '#1a1420') {
      ctx.save();
      ctx.shadowColor = eye;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.ellipse(fx, fy, Math.max(2, r * 0.2), Math.max(2.4, r * 0.24), 0, 0, Math.PI * 2);
      ctx.fillStyle = eye;
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.ellipse(fx, fy, Math.max(1.6, r * 0.13), Math.max(2.2, r * 0.2), 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(26,20,32,0.92)';
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(fx - opts.facing * r * 0.55, fy, Math.max(1.3, r * 0.1), Math.max(1.8, r * 0.15), 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(26,20,32,0.7)';
    ctx.fill();
    // chin/jaw shadow
    ctx.beginPath();
    ctx.arc(ex, ey + r * 0.25, r * 0.8, 0.25 * Math.PI, 0.75 * Math.PI);
    ctx.strokeStyle = 'rgba(0,0,0,0.16)';
    ctx.lineWidth = Math.max(1, r * 0.12);
    ctx.stroke();
  }
  void sx;
  void sy;
}

function drawWeapon(ctx: Ctx, style: string, sx: number, sy: number, ex: number, ey: number, w: number, pal: Record<string, string>): void {
  const dx = ex - sx;
  const dy = ey - sy;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const metal = pal.metal ?? '#dbe3ef';

  if (style === 'staff') {
    const grad = ctx.createLinearGradient(sx, sy, ex, ey);
    grad.addColorStop(0, shade(metal, -60));
    grad.addColorStop(1, metal);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(2, w * 0.55);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ex, ey, Math.max(3, w * 1.1), 0, Math.PI * 2);
    ctx.fillStyle = opts_glow(metal);
    ctx.shadowColor = opts_glow(metal);
    ctx.shadowBlur = 14;
    ctx.fill();
    ctx.shadowBlur = 0;
    return;
  }

  if (style === 'bow') {
    const cx = sx + (dx / len) * len * 0.5 + nx * 10;
    const cy = sy + (dy / len) * len * 0.5 + ny * 10;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.strokeStyle = shade(pal.wing ?? '#c9a227', -40);
    ctx.lineWidth = Math.max(2.5, w * 0.7);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 1;
    ctx.stroke();
    return;
  }

  // sword
  const grad = ctx.createLinearGradient(sx, sy, ex, ey);
  grad.addColorStop(0, '#9fb0c7');
  grad.addColorStop(0.6, metal);
  grad.addColorStop(1, '#ffffff');
  const bw = Math.max(2.2, w * 0.62);
  ctx.beginPath();
  ctx.moveTo(sx + nx * bw, sy + ny * bw);
  ctx.lineTo(ex + nx * bw * 0.35, ey + ny * bw * 0.35);
  ctx.lineTo(ex, ey);
  ctx.lineTo(ex - nx * bw * 0.35, ey - ny * bw * 0.35);
  ctx.lineTo(sx - nx * bw, sy - ny * bw);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
  // guard + grip
  ctx.beginPath();
  ctx.moveTo(sx + nx * bw * 1.7 - (dx / len) * 6, sy + ny * bw * 1.7 - (dy / len) * 6);
  ctx.lineTo(sx + nx * bw * 1.7 + (dx / len) * 6, sy + ny * bw * 1.7 + (dy / len) * 6);
  ctx.strokeStyle = shade(pal.trim ?? '#e0c070', -30);
  ctx.lineWidth = 4;
  ctx.stroke();
}

const opts_glow = (base: string): string => base;

/** Draws a projectile (bolt / arrow) without a rig. */
export function drawProjectile(ctx: Ctx, id: string, x: number, y: number, facing: 1 | -1, t: number): void {
  ctx.save();
  ctx.translate(x, y);
  if (id === 'arrow') {
    ctx.rotate(facing > 0 ? 0 : Math.PI);
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(-10, 0);
    ctx.strokeStyle = '#f6e7c8';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(6, -5);
    ctx.lineTo(6, 5);
    ctx.closePath();
    ctx.fillStyle = '#d8dee9';
    ctx.fill();
  } else {
    const pulse = 1 + Math.sin(t * 12) * 0.12;
    const grad = ctx.createRadialGradient(0, 0, 1, 0, 0, 20 * pulse);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.4, '#a9e6ff');
    grad.addColorStop(1, 'rgba(90,170,255,0)');
    ctx.beginPath();
    ctx.arc(0, 0, 20 * pulse, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-facing * 12, 0, 14, 5, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(150,225,255,0.5)';
    ctx.fill();
  }
  ctx.restore();
}
