/** Visual feedback: particles, slash arcs, damage numbers, screen shake. */
import { TAU, clamp } from './math.ts';

export interface Particle {
  x: number;
  z: number;
  depth: number;
  vx: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: 'spark' | 'dust' | 'ring' | 'shard';
}

export interface Slash {
  x: number;
  z: number;
  depth: number;
  facing: 1 | -1;
  kind: 'physical' | 'magic';
  life: number;
  maxLife: number;
  radius: number;
  /** Vertical flip so combos alternate their arc. */
  flip: boolean;
}

export interface DamageNumber {
  x: number;
  z: number;
  depth: number;
  amount: number;
  crit: boolean;
  life: number;
  maxLife: number;
  vx: number;
}

export class EffectSystem {
  particles: Particle[] = [];
  slashes: Slash[] = [];
  numbers: DamageNumber[] = [];
  shake = 0;
  flash = 0;
  /** Big centred call-out ("STAGE CLEAR", "GO →", ...). */
  banner: { text: string; life: number; maxLife: number; color: string } | null = null;

  reset(): void {
    this.particles.length = 0;
    this.slashes.length = 0;
    this.numbers.length = 0;
    this.banner = null;
    this.shake = 0;
    this.flash = 0;
  }

  spark(x: number, z: number, depth: number, kind: 'physical' | 'magic', crit: boolean): void {
    const n = crit ? 16 : 9;
    const color = kind === 'magic' ? (crit ? '#9be7ff' : '#6fd0ff') : crit ? '#fff4c2' : '#ffd66b';
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const s = 1.6 + Math.random() * (crit ? 5 : 3);
      this.particles.push({
        x,
        z,
        depth,
        vx: Math.cos(a) * s,
        vz: Math.sin(a) * s,
        life: 12 + Math.random() * 10,
        maxLife: 22,
        size: 2 + Math.random() * (crit ? 4 : 2),
        color,
        kind: 'spark',
      });
    }
    this.shake = Math.max(this.shake, crit ? 8 : 3.5);
  }

  slash(x: number, z: number, depth: number, facing: 1 | -1, kind: 'physical' | 'magic', radius = 62, flip = false): void {
    this.slashes.push({ x, z, depth, facing, kind, life: 7, maxLife: 7, radius, flip });
  }

  dust(x: number, depth: number): void {
    for (let i = 0; i < 5; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 18,
        z: 0,
        depth,
        vx: (Math.random() - 0.5) * 1.8,
        vz: 0.6 + Math.random() * 1.2,
        life: 16,
        maxLife: 16,
        size: 3 + Math.random() * 3,
        color: 'rgba(226,214,190,0.75)',
        kind: 'dust',
      });
    }
  }

  death(x: number, z: number, depth: number): void {
    for (let i = 0; i < 22; i++) {
      const a = Math.random() * TAU;
      this.particles.push({
        x,
        z,
        depth,
        vx: Math.cos(a) * (1 + Math.random() * 4),
        vz: 1 + Math.random() * 5,
        life: 26,
        maxLife: 26,
        size: 2 + Math.random() * 4,
        color: '#d9c6ff',
        kind: 'shard',
      });
    }
  }

  damage(x: number, z: number, depth: number, amount: number, crit: boolean): void {
    this.numbers.push({
      x: x + (Math.random() - 0.5) * 14,
      z: z + 8,
      depth,
      amount,
      crit,
      life: 46,
      maxLife: 46,
      vx: (Math.random() - 0.5) * 0.8,
    });
  }

  message(text: string, color = '#ffe9a3', frames = 110): void {
    this.banner = { text, life: frames, maxLife: frames, color };
  }

  update(worldFloor: (p: { x: number; depth: number }) => number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx;
      p.z += p.vz;
      p.vx *= 0.94;
      if (p.kind === 'shard') p.vz -= 0.35;
      else p.vz *= 0.92;
      const floor = worldFloor(p);
      if (p.z < floor) {
        p.z = floor;
        p.vz = 0;
      }
      if (--p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.slashes.length - 1; i >= 0; i--) {
      if (--this.slashes[i].life <= 0) this.slashes.splice(i, 1);
    }
    for (let i = this.numbers.length - 1; i >= 0; i--) {
      const n = this.numbers[i];
      n.z += 1.1;
      n.x += n.vx;
      if (--n.life <= 0) this.numbers.splice(i, 1);
    }
    if (this.shake > 0) this.shake = this.shake * 0.86 < 0.2 ? 0 : this.shake * 0.86;
    if (this.flash > 0) this.flash--;
    if (this.banner && --this.banner.life <= 0) this.banner = null;
  }

  get shakeOffset(): { x: number; y: number } {
    const s = clamp(this.shake, 0, 12);
    return { x: (Math.random() - 0.5) * s, y: (Math.random() - 0.5) * s };
  }
}
