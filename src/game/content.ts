/**
 * Content definitions.
 *
 * Everything the retail client streams out of its `.kom` archives (unit stats,
 * motion tables, stage waves) is data here. Values are tuned to reproduce the
 * feel of the 2012 client: 60 Hz frames, 2.5D depth plane, Z/X/C command
 * strings, MP 0..300 with 100/150/200 skill costs.
 */
import type { MotionTable, HitWindow } from '../engine/motion.ts';
import type { ArchetypeDef, Registry, StageDef } from '../engine/registry.ts';
import { CLIENT_PHYSICS, pxPerFrame } from '../engine/unit.ts';
import { DEFAULT_STATS } from '../engine/registry.ts';

const hit = (o: Partial<HitWindow> & { from: number; to: number; damage: number }): HitWindow => ({
  box: { x: 40, z: 52, w: 76, h: 62, depth: 0.07 },
  knockback: 2,
  launch: 0,
  hitstop: 4,
  mp: 3,
  kind: 'physical',
  ...o,
});

/* ------------------------------------------------------------------ */
/* Player                                                              */
/* ------------------------------------------------------------------ */

export interface PlayerStyle {
  rig: string;
  palette: Record<string, string>;
  magic: 'slash' | 'bolt' | 'arrow';
}

const playerMotions = (style: PlayerStyle, runSpeed: number): MotionTable => {
  const slash = (from: number, to: number, damage: number, o: Partial<HitWindow> = {}) =>
    hit({ from, to, damage, kind: style.magic === 'slash' ? 'physical' : 'physical', ...o });

  const motions: MotionTable = {
    idle: { clip: 'idle', frames: 70, loop: true },
    // Walk/run/dash ratios are the client's own: WALK_SPEED 500 vs RUN_SPEED 740.
    walk: { clip: 'walk', frames: 34, loop: true, steer: runSpeed * (CLIENT_PHYSICS.WALK_SPEED / 740) },
    run: { clip: 'run', frames: 26, loop: true, steer: runSpeed },
    dash: { clip: 'dash', frames: 18, steer: runSpeed * 1.6, cancelFrom: 6, move: { x: 1.2 }, sfx: [{ at: 0, name: 'dash' }] },
    jump: { clip: 'jump', frames: 24, airControl: true, autoExit: false },
    jumpfall: { clip: 'fall', frames: 20, loop: true, airControl: true, autoExit: false },
    land: { clip: 'land', frames: 9 },
    attack1: {
      clip: 'attack1',
      frames: 22,
      cancelFrom: 11,
      hits: [slash(5, 10, 32, { box: { x: 38, z: 54, w: 78, h: 64, depth: 0.07 } })],
    },
    attack2: {
      clip: 'attack2',
      frames: 24,
      cancelFrom: 12,
      hits: [slash(6, 11, 36, { box: { x: 42, z: 58, w: 84, h: 70, depth: 0.07 } })],
    },
    attack3: {
      clip: 'attack3',
      frames: 30,
      cancelFrom: 16,
      hits: [slash(8, 14, 44, { box: { x: 46, z: 62, w: 92, h: 84, depth: 0.07 }, launch: 3.5, knockback: 3 })],
    },
    attack4: {
      clip: 'attack4',
      frames: 38,
      hits: [
        slash(10, 13, 40, { box: { x: 52, z: 60, w: 104, h: 90, depth: 0.08 }, hitstop: 6 }),
        slash(16, 19, 62, {
          box: { x: 56, z: 58, w: 112, h: 96, depth: 0.08 },
          launch: 7,
          knockback: 5,
          hitstop: 9,
          mp: 5,
        }),
      ],
    },
    dashattack: {
      clip: 'dashattack',
      frames: 30,
      move: { x: 2.4 },
      hits: [slash(6, 14, 48, { box: { x: 48, z: 52, w: 96, h: 60, depth: 0.08 }, knockback: 4.5, hitstop: 6 })],
    },
    airattack: {
      clip: 'airattack',
      frames: 28,
      gravity: 0.55,
      hits: [slash(4, 13, 40, { box: { x: 34, z: 20, w: 84, h: 76, depth: 0.08 }, launch: 1.5, knockback: 2 })],
    },
    magic1: {
      clip: 'magic1',
      frames: 32,
      cancelFrom: 22,
      move: { x: 0.4 },
      hits:
        style.magic === 'slash'
          ? [
              hit({
                from: 12,
                to: 17,
                damage: 46,
                kind: 'magic',
                mp: 4,
                box: { x: 54, z: 56, w: 96, h: 76, depth: 0.09 },
                knockback: 3,
              }),
            ]
          : [],
      sfx: [{ at: 10, name: 'magic' }],
    },
    dashmagic: {
      clip: 'dashmagic',
      frames: 34,
      move: { x: 1.6 },
      hits:
        style.magic === 'slash'
          ? [hit({ from: 10, to: 16, damage: 40, kind: 'magic', box: { x: 48, z: 40, w: 104, h: 54, depth: 0.09 } })]
          : [],
    },
    skill1: {
      clip: 'skill1',
      frames: 62,
      move: { x: 1.1 },
      sfx: [{ at: 0, name: 'skill' }],
      hits: [
        hit({ from: 14, to: 20, damage: 52, box: { x: 44, z: 52, w: 108, h: 84, depth: 0.1 }, hitstop: 5 }),
        hit({ from: 26, to: 32, damage: 58, box: { x: 52, z: 52, w: 116, h: 96, depth: 0.1 }, hitstop: 5 }),
        hit({ from: 40, to: 48, damage: 74, box: { x: 60, z: 56, w: 124, h: 104, depth: 0.1 }, launch: 6, knockback: 5, hitstop: 8 }),
      ],
    },
    skill2: {
      clip: 'skill2',
      frames: 74,
      sfx: [{ at: 0, name: 'skill' }],
      invuln: [8, 34],
      hits: [
        hit({ from: 26, to: 40, damage: 150, box: { x: 96, z: 60, w: 196, h: 150, depth: 0.16 }, launch: 8, knockback: 7, hitstop: 12, mp: 8 }),
      ],
    },
    skill3: {
      clip: 'skill3',
      frames: 92,
      sfx: [{ at: 0, name: 'skill' }],
      invuln: [0, 26],
      hits: [
        hit({ from: 30, to: 33, damage: 60, kind: 'magic', box: { x: 120, z: 40, w: 240, h: 120, depth: 0.2 }, hitstop: 4 }),
        hit({ from: 44, to: 47, damage: 60, kind: 'magic', box: { x: 120, z: 40, w: 240, h: 120, depth: 0.2 }, hitstop: 4 }),
        hit({ from: 58, to: 61, damage: 60, kind: 'magic', box: { x: 120, z: 40, w: 240, h: 120, depth: 0.2 }, hitstop: 4 }),
        hit({ from: 72, to: 78, damage: 96, kind: 'magic', box: { x: 120, z: 40, w: 240, h: 120, depth: 0.2 }, launch: 6, knockback: 5, hitstop: 9 }),
      ],
    },
    hit: { clip: 'hit', frames: 15, hurt: true },
    airhit: { clip: 'airhit', frames: 26, loop: true, hurt: true, autoExit: false },
    down: { clip: 'down', frames: 44, hurt: true, autoExit: false, invuln: [10, 44] },
    getup: { clip: 'getup', frames: 26, hurt: true, invuln: [0, 20] },
    dead: { clip: 'dead', frames: 120, loop: true, autoExit: false },
    spawn: { clip: 'spawn', frames: 26, invuln: [0, 24] },
    victory: { clip: 'victory', frames: 60, loop: true, autoExit: false },
  };
  return motions;
};

const character = (
  id: string,
  name: string,
  style: PlayerStyle,
  overrides: Partial<ArchetypeDef['stats']>,
  skills: ArchetypeDef['skills'],
  projectile?: ArchetypeDef['projectile'],
): ArchetypeDef => ({
  id,
  name,
  kind: 'player',
  team: 'player',
  rig: style.rig,
  palette: style.palette,
  motions: playerMotions(style, overrides.speed ?? DEFAULT_STATS.speed),
  stats: { ...DEFAULT_STATS, ...overrides },
  skills,
  projectile,
});

/* ------------------------------------------------------------------ */
/* Monsters                                                            */
/* ------------------------------------------------------------------ */

const monsterMotions = (opts: {
  attack: { frames: number; from: number; to: number; damage: number; box: { x: number; z: number; w: number; h: number } };
  heavy?: boolean;
}): MotionTable => ({
  idle: { clip: 'idle', frames: 60, loop: true },
  walk: { clip: 'walk', frames: 30, loop: true, steer: 1.6 },
  run: { clip: 'run', frames: 22, loop: true, steer: 3 },
  attack: {
    clip: 'attack',
    frames: opts.attack.frames,
    hits: [
      {
        from: opts.attack.from,
        to: opts.attack.to,
        damage: opts.attack.damage,
        box: { ...opts.attack.box, depth: 0.08 },
        knockback: opts.heavy ? 4 : 2,
        launch: 0,
        hitstop: opts.heavy ? 6 : 3,
        mp: 0,
        kind: 'physical',
      },
    ],
  },
  hit: { clip: 'hit', frames: 13, hurt: true },
  airhit: { clip: 'airhit', frames: 24, loop: true, hurt: true, autoExit: false },
  down: { clip: 'down', frames: 40, hurt: true, autoExit: false, invuln: [8, 40] },
  getup: { clip: 'getup', frames: 22, hurt: true },
  dead: { clip: 'dead', frames: 90, autoExit: false },
  spawn: { clip: 'spawn', frames: 26, invuln: [0, 24] },
});

const projectileMotions = (damage: number, kind: 'physical' | 'magic', speed: number): MotionTable => ({
  fly: {
    clip: 'fly',
    frames: 90,
    autoExit: false,
    move: { x: speed },
    hits: [
      {
        from: 0,
        to: 89,
        damage,
        box: { x: 0, z: 0, w: 34, h: 34, depth: 0.06 },
        knockback: 2,
        launch: 0,
        hitstop: 3,
        mp: 0,
        kind,
      },
    ],
  },
  idle: { clip: 'fly', frames: 90, autoExit: false, move: { x: speed } },
  hit: { clip: 'fly', frames: 2, autoExit: false },
  dead: { clip: 'fly', frames: 2, autoExit: false },
});

const bender: ArchetypeDef = {
  id: 'bender',
  name: 'Bender',
  kind: 'monster',
  team: 'enemy',
  rig: 'bender',
  motions: monsterMotions({
    attack: { frames: 34, from: 12, to: 18, damage: 18, box: { x: 30, z: 30, w: 62, h: 52 } },
  }),
  stats: { ...DEFAULT_STATS, maxHp: 150, maxMp: 0, atk: 42, def: 8, speed: 2.5, jump: 9, weight: 0.85, crit: 2, mpPerHit: 0 },
  scale: 0.82,
  ai: { aggression: 0.6, attackRange: 78, preferredDepth: 0, cooldown: 70 },
};

const robin: ArchetypeDef = {
  id: 'robin',
  name: 'Robin',
  kind: 'monster',
  team: 'enemy',
  rig: 'robin',
  motions: monsterMotions({
    attack: { frames: 40, from: 20, to: 22, damage: 0, box: { x: 20, z: 40, w: 20, h: 20 } },
  }),
  stats: { ...DEFAULT_STATS, maxHp: 120, maxMp: 0, atk: 34, def: 6, speed: 2.9, jump: 9, weight: 0.9, crit: 3, mpPerHit: 0 },
  scale: 0.86,
  ai: { aggression: 0.5, attackRange: 420, preferredDepth: 0, cooldown: 150, ranged: true },
  projectile: { archetype: 'arrow', at: [20, 22] },
};

const bossDragon: ArchetypeDef = {
  id: 'boss_bone_dragon',
  name: 'Ancient Bone Dragon',
  kind: 'boss',
  team: 'enemy',
  rig: 'dragon',
  boss: true,
  palette: { bone: '#b0a68c', skull: '#e9e0c4', wing: '#6a4a7c', mouth: '#3a1f2a', eye: '#ff5a6a' },
  motions: {
    ...monsterMotions({
      attack: { frames: 52, from: 22, to: 30, damage: 58, box: { x: 92, z: 60, w: 200, h: 110 } },
      heavy: true,
    }),
    magic: {
      clip: 'magic',
      frames: 64,
      hits: [
        {
          from: 34,
          to: 40,
          damage: 46,
          box: { x: 150, z: 40, w: 300, h: 120, depth: 0.3 },
          knockback: 5,
          launch: 6,
          hitstop: 6,
          mp: 0,
          kind: 'magic',
        },
      ],
    },
  },
  stats: { ...DEFAULT_STATS, maxHp: 4200, maxMp: 0, atk: 96, def: 40, speed: 2.1, jump: 8, weight: 2.4, crit: 4, mpPerHit: 0 },
  scale: 1.55,
  ai: { aggression: 0.8, attackRange: 190, preferredDepth: 0, cooldown: 90 },
};

const bolt: ArchetypeDef = {
  id: 'bolt',
  name: 'Magic Bolt',
  kind: 'projectile',
  team: 'player',
  rig: 'bolt',
  motions: projectileMotions(42, 'magic', 11),
  stats: { ...DEFAULT_STATS, maxHp: 1, maxMp: 0, atk: 100, def: 0, speed: 0, jump: 0, weight: 1, crit: 8, mpPerHit: 0 },
  scale: 1,
};

const arrow: ArchetypeDef = {
  id: 'arrow',
  name: 'Arrow',
  kind: 'projectile',
  team: 'enemy',
  rig: 'arrow',
  motions: projectileMotions(16, 'physical', 8.5),
  stats: { ...DEFAULT_STATS, maxHp: 1, maxMp: 0, atk: 34, def: 0, speed: 0, jump: 0, weight: 1, crit: 2, mpPerHit: 0 },
  scale: 1,
};

/* ------------------------------------------------------------------ */
/* Registry                                                            */
/* ------------------------------------------------------------------ */

export const REGISTRY: Registry = {
  elsword: character(
    'elsword',
    'Elsword',
    { rig: 'swordsman', palette: { hair: '#e8443a', coat: '#c9342c', trim: '#f2e6c8', metal: '#cfd6e0' }, magic: 'slash' },
    // INIT_PHYSIC of data036.kom:Elsword_SwordMan.lua (run 740, jump 1500).
    { maxHp: 560, maxMp: 300, atk: 112, def: 24, speed: pxPerFrame(CLIENT_PHYSICS.RUN_SPEED.elsword), jump: pxPerFrame(CLIENT_PHYSICS.JUMP_SPEED), crit: 7 },
    [
      { motion: 'skill1', cost: 100, cooldown: 90, label: 'Rising Slash' },
      { motion: 'skill2', cost: 150, cooldown: 150, label: 'Mega Slash' },
      { motion: 'skill3', cost: 200, cooldown: 210, label: 'Sword Fire' },
    ],
  ),
  aisha: character(
    'aisha',
    'Aisha',
    { rig: 'mage', palette: { hair: '#b98cff', coat: '#5b3fa8', trim: '#ffe9a3', metal: '#d9c6ff' }, magic: 'bolt' },
    // Aisha has no unit script in this build's data, so her run speed uses the
    // nearest shipped mage (Arme_VioletMage, 700); jump/gravity are shared by all classes.
    { maxHp: 470, maxMp: 300, atk: 120, def: 18, speed: pxPerFrame(CLIENT_PHYSICS.RUN_SPEED.arme), jump: pxPerFrame(CLIENT_PHYSICS.JUMP_SPEED), crit: 8 },
    [
      { motion: 'skill1', cost: 100, cooldown: 80, label: 'Magic Missile' },
      { motion: 'skill2', cost: 150, cooldown: 140, label: 'Chain Fireball' },
      { motion: 'skill3', cost: 200, cooldown: 200, label: 'Meteor' },
    ],
    { archetype: 'bolt', at: [10, 14] },
  ),
  rena: character(
    'rena',
    'Rena',
    { rig: 'archer', palette: { hair: '#7ce3a8', coat: '#2f7d5b', trim: '#f2e6c8', metal: '#b8e6c8' }, magic: 'arrow' },
    // INIT_PHYSIC of data036.kom:Lire_ElvenRanger.lua (run 725, jump 1500).
    { maxHp: 500, maxMp: 300, atk: 100, def: 20, speed: pxPerFrame(CLIENT_PHYSICS.RUN_SPEED.rena), jump: pxPerFrame(CLIENT_PHYSICS.JUMP_SPEED), crit: 9 },
    [
      { motion: 'skill1', cost: 100, cooldown: 70, label: 'Arrow Shower' },
      { motion: 'skill2', cost: 150, cooldown: 130, label: 'Rail Stinger' },
      { motion: 'skill3', cost: 200, cooldown: 190, label: 'Storm Blade' },
    ],
    { archetype: 'bolt', at: [10, 14] },
  ),
  bender,
  robin,
  boss_bone_dragon: bossDragon,
  bolt,
  arrow,
};

/* ------------------------------------------------------------------ */
/* Stages                                                              */
/* ------------------------------------------------------------------ */

export const STAGES: StageDef[] = [
  {
    id: 'ruben-1',
    name: 'Ruben — Ruin of El',
    dungeon: 'Ruben',
    rooms: [
      {
        name: 'Forest Entrance',
        bounds: { x1: 0, x2: 1760 },
        depthRange: [0.04, 0.92],
        gate: true,
        waves: [
          { spawns: [{ archetype: 'bender', count: 3, x: 980, spread: 90 }] },
          {
            spawns: [
              { archetype: 'bender', count: 4, x: 1150, spread: 86 },
              { archetype: 'robin', count: 1, x: 760, spread: 80 },
            ],
          },
        ],
      },
      {
        name: 'Heart of the Ruins',
        bounds: { x1: 1760, x2: 3520 },
        depthRange: [0.04, 0.92],
        gate: false,
        waves: [
          {
            spawns: [
              { archetype: 'robin', count: 2, x: 2380, spread: 220 },
              { archetype: 'bender', count: 3, x: 2600, spread: 90 },
            ],
          },
          {
            banner: 'BOSS — ANCIENT BONE DRAGON',
            spawns: [{ archetype: 'boss_bone_dragon', count: 1, x: 3140, hpScale: 1 }],
          },
        ],
      },
    ],
  },
];

export const CHARACTERS = ['elsword', 'aisha', 'rena'] as const;
export type CharacterId = (typeof CHARACTERS)[number];
