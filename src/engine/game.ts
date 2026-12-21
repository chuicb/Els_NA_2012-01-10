/**
 * DungeonGame — the field simulation.
 *
 * Recreates the runtime the retail client calls `CX2DungeonGame` (which is one
 * `CX2State` on the `CX2PageManager` stack, with `CX2StateDungeonRoom` for the
 * gate/result transitions). One instance owns a room of a stage: the player
 * unit, monsters, projectiles, effect system, spawner and camera.
 *
 * Update order per 60 Hz frame (mirrors the retail field tick):
 *   1. input + player controller
 *   2. monster AI
 *   3. unit motion/physics step
 *   4. hit resolution
 *   5. projectiles
 *   6. deaths / spawner / phase machine
 *   7. camera + effects
 */
import { EffectSystem } from './effects.ts';
import { resolveCombat, type HitEvent } from './combat.ts';
import { controlPlayer, newControllerState, type PlayerControllerState } from './player.ts';
import { updateAi } from './ai.ts';
import { Rng, clamp, damp } from './math.ts';
import type { Snapshot } from './input.ts';
import {
  BODY_HEIGHT,
  Unit,
  type Team,
  type UnitKind,
  type WorldQuery,
} from './unit.ts';
import type { ArchetypeDef, Registry, RoomDef, StageDef } from './registry.ts';

export type Phase = 'intro' | 'fighting' | 'cleared' | 'gate' | 'complete' | 'failed';

const AIRBORNE_HOLD = new Set(['jump', 'jumpfall', 'airattack', 'airmagic', 'airhit']);

export interface HudState {
  phase: Phase;
  stageName: string;
  roomName: string;
  roomIndex: number;
  waveIndex: number;
  waveCount: number;
  enemiesLeft: number;
  combo: number;
  maxCombo: number;
  score: number;
  kills: number;
  elapsed: number;
}

export class DungeonGame implements WorldQuery {
  readonly stage: StageDef;
  readonly registry: Registry;
  readonly player: Unit;
  readonly playerArch: ArchetypeDef;
  readonly effects = new EffectSystem();
  readonly rng: Rng;

  units: Unit[] = [];
  roomIndex = 0;
  room: RoomDef;
  phase: Phase = 'intro';
  waveIndex = -1;
  frame = 0;
  cameraX = 0;
  combo = 0;
  comboTimer = 0;
  maxCombo = 0;
  score = 0;
  kills = 0;
  damageDealt = 0;
  damageTaken = 0;
  sounds: string[] = [];
  banner = { text: '', life: 0, color: '#ffe9a3' };
  private nextId = 1;
  private spawnTimer = 0;
  private phaseTimer = 0;
  private pendingWave = false;
  private controller: PlayerControllerState = newControllerState();
  private viewWidth = 960;

  constructor(stage: StageDef, registry: Registry, characterId: string, seed = 1337, viewWidth = 960) {
    this.stage = stage;
    this.registry = registry;
    this.rng = new Rng(seed);
    this.viewWidth = viewWidth;
    const arch = registry[characterId];
    if (!arch) throw new Error(`unknown character ${characterId}`);
    this.playerArch = arch;
    this.room = stage.rooms[0];
    this.player = this.makeUnit(arch, this.room.bounds.x1 + 140, this.room.depthRange[0] + 0.02, 1);
    this.units.push(this.player);
    this.player.setMotion('idle', this);
    this.cameraX = this.player.x;
    this.setBanner(stage.name, 140);
  }

  /* ------------------------------------------------------------------ */
  /* WorldQuery                                                          */
  /* ------------------------------------------------------------------ */

  get bounds(): { x1: number; x2: number } {
    return this.room.bounds;
  }

  get depthRange(): [number, number] {
    return this.room.depthRange;
  }

  floorAt(x: number, depth: number, z: number): number {
    let floor = 0;
    for (const p of this.room.platforms ?? []) {
      if (x >= p.x1 && x <= p.x2 && z >= p.z - 2) floor = Math.max(floor, p.z);
    }
    void depth;
    return floor;
  }

  spawnHitSpark(x: number, z: number, depth: number, kind: 'physical' | 'magic', crit: boolean): void {
    this.effects.spark(x, z, depth, kind, crit);
  }

  playSound(name: string): void {
    this.sounds.push(name);
  }

  /* ------------------------------------------------------------------ */
  /* Units                                                               */
  /* ------------------------------------------------------------------ */

  private makeUnit(arch: ArchetypeDef, x: number, depth: number, hpScale = 1): Unit {
    return new Unit({
      id: this.nextId++,
      archetype: arch.id,
      displayName: arch.name,
      kind: arch.kind,
      team: arch.team,
      motions: arch.motions,
      stats: arch.stats,
      x,
      z: this.floorAt(x, depth, 0),
      depth,
      facing: arch.team === 'player' ? 1 : -1,
      scale: arch.scale,
      hpScale,
    });
  }

  spawnProjectile(owner: Unit, archetype: string, ox: number): void {
    const arch = this.registry[archetype];
    if (!arch) return;
    const p = new Unit({
      id: this.nextId++,
      archetype: arch.id,
      displayName: arch.name,
      kind: 'projectile' as UnitKind,
      team: owner.team,
      motions: arch.motions,
      stats: { ...arch.stats, atk: owner.stats.atk },
      x: owner.x + (ox + 26) * owner.facing,
      z: owner.z + BODY_HEIGHT * 0.55 * owner.scale,
      depth: owner.depth,
      facing: owner.facing,
      scale: arch.scale,
    });
    p.owner = owner.id;
    p.life = 90;
    p.setMotion('fly', this);
    this.units.push(p);
    this.playSound('shot');
  }

  private onMotionEnd(u: Unit): void {
    const airborne = u.airborne;
    switch (u.motion) {
      case 'jump':
      case 'airattack':
      case 'airmagic':
        u.setMotion(airborne ? 'jumpfall' : 'land', this);
        break;
      case 'jumpfall':
        u.setMotion('land', this);
        break;
      case 'hit':
        u.setMotion(u.airborne ? 'airhit' : 'idle', this);
        break;
      case 'airhit':
        u.setMotion(u.airborne ? 'airhit' : 'down', this);
        break;
      case 'down':
        u.setMotion('getup', this);
        break;
      case 'getup':
      case 'land':
        u.setMotion('idle', this);
        break;
      case 'dash':
        u.setMotion('idle', this);
        break;
      case 'dead':
        u.setMotion('dead', this);
        break;
      default:
        u.setMotion(u.airborne ? 'jumpfall' : 'idle', this);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Spawning                                                            */
  /* ------------------------------------------------------------------ */

  private spawnWave(index: number): void {
    const wave = this.room.waves[index];
    if (!wave) return;
    this.waveIndex = index;
    for (const s of wave.spawns) {
      const arch = this.registry[s.archetype];
      if (!arch) continue;
      for (let i = 0; i < s.count; i++) {
        const spread = s.spread ?? 70;
        const base = s.x;
        const x = clamp(base + (i - (s.count - 1) / 2) * spread, this.room.bounds.x1 + 40, this.room.bounds.x2 - 40);
        const depth = clamp(
          (s.depth ?? this.rng.range(this.room.depthRange[0], this.room.depthRange[1])) +
            this.rng.range(-0.04, 0.04),
          this.room.depthRange[0],
          this.room.depthRange[1],
        );
        const unit = this.makeUnit(arch, x, depth, s.hpScale ?? 1);
        unit.facing = unit.x > this.player.x ? -1 : 1;
        unit.setMotion('spawn', this);
        unit.hitstop = 10;
        this.units.push(unit);
        this.effects.dust(x, depth);
      }
    }
    if (wave.banner) this.setBanner(wave.banner, 90);
  }

  private setBanner(text: string, frames: number, color = '#ffe9a3'): void {
    this.banner = { text, life: frames, color };
  }

  /* ------------------------------------------------------------------ */
  /* Frame                                                               */
  /* ------------------------------------------------------------------ */

  get enemiesLeft(): number {
    return this.units.filter((u) => u.team === 'enemy' && !u.dead && u.kind !== 'projectile').length;
  }

  get waveCount(): number {
    return this.room.waves.length;
  }

  get hud(): HudState {
    return {
      phase: this.phase,
      stageName: this.stage.name,
      roomName: this.room.name,
      roomIndex: this.roomIndex,
      waveIndex: this.waveIndex,
      waveCount: this.room.waves.length,
      enemiesLeft: this.enemiesLeft,
      combo: this.combo,
      maxCombo: this.maxCombo,
      score: this.score,
      kills: this.kills,
      elapsed: this.frame / 60,
    };
  }

  update(input: Snapshot): void {
    this.frame++;
    if (this.banner.life > 0) this.banner.life--;

    // 1. player intent
    if (this.phase !== 'failed' && this.phase !== 'complete') {
      controlPlayer(this.player, this.playerArch, this.registry, this.controller, input, this);
    }

    // 2. monster AI
    for (const u of this.units) {
      if (u.team !== 'enemy' || u.kind === 'projectile') continue;
      updateAi(u, this.registry[u.archetype], [this.player], this);
    }

    // 3. step
    for (const u of [...this.units]) {
      const ended = u.step(this);
      if (u.kind === 'projectile') {
        u.life--;
        if (u.life <= 0 || u.x <= this.room.bounds.x1 + 6 || u.x >= this.room.bounds.x2 - 6) {
          u.dead = true;
        }
      }
      if (ended && !u.dead) this.onMotionEnd(u);
    }

    // 4. hits
    resolveCombat(this.units, {
      rng: this.rng,
      effects: this.effects,
      world: this,
      onHit: (ev) => this.handleHit(ev),
    });

    // 5. cleanup
    this.units = this.units.filter((u) => !(u.kind === 'projectile' && u.dead));
    for (const u of this.units) {
      if (u.dead) {
        u.deadFrames++;
        if (u.deadFrames === 1) this.effects.death(u.x, u.z + BODY_HEIGHT * 0.4 * u.scale, u.depth);
      }
    }

    // 6. phase machine
    this.stepPhase();

    // 7. camera + effects
    const targetX = this.player.x + this.player.facing * 46;
    this.cameraX = damp(this.cameraX, targetX, 7, 1 / 60);
    this.cameraX = clamp(this.cameraX, this.room.bounds.x1 + this.viewWidth / 2, this.room.bounds.x2 - this.viewWidth / 2);
    if (this.room.bounds.x2 - this.room.bounds.x1 < this.viewWidth) {
      this.cameraX = (this.room.bounds.x1 + this.room.bounds.x2) / 2;
    }
    this.effects.update((p) => this.floorAt(p.x, p.depth, 0));

    if (this.comboTimer > 0 && --this.comboTimer === 0) this.combo = 0;
    if (this.player.dead && this.phase !== 'failed') {
      this.phase = 'failed';
      this.setBanner('MISSION FAILED', 200, '#ff8b8b');
      this.phaseTimer = 0;
    }
  }

  private handleHit(ev: HitEvent): void {
    const { attacker, target } = ev;
    if (attacker.kind === 'projectile') {
      attacker.dead = true;
      attacker.life = 0;
    }
    if (attacker.team === 'player') {
      this.combo++;
      this.comboTimer = 100;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      this.score += ev.damage;
      this.damageDealt += ev.damage;
      if (target.dead) {
        this.kills++;
        this.score += 50 + Math.round(target.stats.maxHp / 10);
        this.playSound('kill');
      }
      this.playSound(ev.crit ? 'crit' : 'hit');
    } else if (target === this.player) {
      this.combo = 0;
      this.damageTaken += ev.damage;
      this.playSound('hurt');
      this.effects.flash = 3;
    }
  }

  private stepPhase(): void {
    switch (this.phase) {
      case 'intro':
        if (++this.phaseTimer > 120) {
          this.phase = 'fighting';
          this.phaseTimer = 0;
          this.spawnWave(0);
          this.waveIndex = 0;
        }
        break;
      case 'fighting': {
        if (this.pendingWave) {
          if (++this.spawnTimer > 45) {
            this.pendingWave = false;
            this.spawnWave(this.waveIndex + 1);
          }
          break;
        }
        if (this.enemiesLeft === 0) {
          const wave = this.room.waves[this.waveIndex];
          const boss = bossOf(this.room, this.waveIndex);
          if (boss || this.waveIndex >= this.room.waves.length - 1) {
            if (boss && this.units.some((u) => u.team === 'enemy' && !u.dead)) break;
            this.phase = 'cleared';
            this.phaseTimer = 0;
            this.setBanner(this.room.gate ? 'ROOM CLEAR' : 'STAGE CLEAR', 150, '#a8ffcf');
            this.player.setMotion('victory', this);
          } else {
            this.pendingWave = true;
            this.spawnTimer = 0;
            this.setBanner(`WAVE ${this.waveIndex + 2}`, 70, '#ffe9a3');
          }
          void wave;
        }
        break;
      }
      case 'cleared':
        if (++this.phaseTimer > 120) {
          if (this.room.gate) {
            this.phase = 'gate';
            this.phaseTimer = 0;
            this.setBanner('GO →', 200, '#a8d8ff');
          } else {
            this.phase = 'complete';
            this.phaseTimer = 0;
          }
        }
        break;
      case 'gate':
        if (this.player.x >= this.room.bounds.x2 - 70) {
          this.advanceRoom();
        }
        break;
      default:
        this.phaseTimer++;
        break;
    }
  }

  private advanceRoom(): void {
    if (this.roomIndex >= this.stage.rooms.length - 1) {
      this.phase = 'complete';
      return;
    }
    this.roomIndex++;
    this.room = this.stage.rooms[this.roomIndex];
    this.units = [this.player];
    this.player.x = this.room.bounds.x1 + 60;
    this.player.z = this.floorAt(this.player.x, this.player.depth, 0);
    this.player.setMotion('idle', this);
    this.cameraX = this.player.x;
    this.waveIndex = -1;
    this.phase = 'fighting';
    this.pendingWave = false;
    this.player.setMotion('idle', this);
    this.setBanner(this.room.name, 120);
    this.spawnWave(0);
    this.waveIndex = 0;
  }
}

const bossOf = (room: RoomDef, waveIndex: number): boolean => {
  const wave = room.waves[waveIndex];
  return Boolean(wave && wave.spawns.some((s) => s.archetype.includes('boss')));
};

/** Frames->mm:ss for the result screen. */
export const formatTime = (frames: number): string => {
  const s = Math.floor(frames / 60);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export type { Team };
