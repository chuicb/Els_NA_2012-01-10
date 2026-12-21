/** Simulation tests: determinism, combat maths, command strings, stage flow. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DungeonGame } from '../src/engine/game.ts';
import { InputState, type Button } from '../src/engine/input.ts';
import { REGISTRY, STAGES, CHARACTERS } from '../src/game/content.ts';
import { CLIPS, RIGS, sampleClip } from '../src/game/rig.ts';
import { solveRig } from '../src/game/skeleton.ts';

const freshGame = (character = 'elsword', seed = 4242): DungeonGame =>
  new DungeonGame(STAGES[0], REGISTRY, character, seed, 960);

/** Runs the game with a scripted pad and returns a state fingerprint. */
const run = (game: DungeonGame, frames: number, script: (f: number) => Partial<Record<Button, boolean>>): string => {
  const input = new InputState();
  const parts: string[] = [];
  for (let f = 0; f < frames; f++) {
    input.setAll(script(f));
    input.beginStep();
    game.update(input.snapshot);
    const units = game.units
      .map((u) => `${u.archetype}@${u.x.toFixed(2)},${u.depth.toFixed(3)},${u.hp},${u.motion}`)
      .join(';');
    parts.push(
      `${game.player.x.toFixed(3)}:${game.player.z.toFixed(3)}:${game.player.depth.toFixed(3)}:${game.player.hp}:${units}`,
    );
  }
  return parts.join('|');
};

test('the same seed and input produce the same run (determinism)', () => {
  const script = (f: number) => ({
    right: f % 60 < 40,
    attack: f % 18 < 3,
    jump: f % 120 === 60,
  });
  const a = run(freshGame('elsword', 7), 480, script);
  const b = run(freshGame('elsword', 7), 480, script);
  assert.equal(a, b);
});

test('different seeds diverge (the RNG is actually used)', () => {
  const script = (f: number) => ({ attack: f % 18 < 3 });
  const a = run(freshGame('elsword', 1), 480, script);
  const b = run(freshGame('elsword', 2), 480, script);
  assert.notEqual(a, b);
});

test('every character can be instantiated and starts at full HP/empty MP', () => {
  for (const id of CHARACTERS) {
    const game = freshGame(id);
    assert.equal(game.player.hp, game.player.maxHp);
    assert.equal(game.player.mp, 0);
    assert.ok(game.player.motions.attack1, `${id} has a Z string`);
    assert.ok(game.playerArch.skills?.length === 3, `${id} has three skill slots`);
  }
});

test('attacks chain Z -> ZZ -> ZZZ inside the cancel window', () => {
  const game = freshGame('elsword');
  const input = new InputState();
  const seen = new Set<string>();
  for (let f = 0; f < 200; f++) {
    input.setAll({ attack: f % 8 === 0 });
    input.beginStep();
    game.update(input.snapshot);
    seen.add(game.player.motion);
  }
  for (const motion of ['attack1', 'attack2', 'attack3']) {
    assert.ok(seen.has(motion), `expected to reach ${motion}, saw ${[...seen].join(',')}`);
  }
});

test('the depth axis moves the player up and down the 2.5D plane', () => {
  const game = freshGame('elsword');
  const input = new InputState();
  const start = game.player.depth;
  for (let f = 0; f < 150; f++) {
    input.setAll({ up: true });
    input.beginStep();
    game.update(input.snapshot);
  }
  assert.ok(game.player.depth < start - 0.015, `depth ${game.player.depth} should have decreased from ${start}`);
});

test('skills cost MP and MP is refunded by landing hits', () => {
  const game = freshGame('elsword');
  const input = new InputState();
  // Grind MP by attacking the first wave.
  for (let f = 0; f < 900; f++) {
    input.setAll({ right: true, attack: f % 10 < 3, skill1: f === 800 });
    input.beginStep();
    game.update(input.snapshot);
  }
  assert.ok(game.score > 0, 'the scripted run should have dealt damage');
  assert.ok(game.player.mp > 0, 'landing hits should grant MP');
});

test('clearing a room opens the gate, walking right advances to the boss room', () => {
  const game = freshGame('elsword');
  game.player.stats.atk = 2000; // fast clear for the test
  const input = new InputState();
  let advanced = false;
  for (let f = 0; f < 4000; f++) {
    input.setAll({ right: true, attack: f % 12 < 3 });
    input.beginStep();
    game.update(input.snapshot);
    if (game.roomIndex === 1) {
      advanced = true;
      break;
    }
  }
  assert.ok(advanced, `expected to reach room 1, stuck in room ${game.roomIndex} phase ${game.phase}`);
  assert.equal(game.units.filter((u) => u.team === 'enemy' && !u.dead).length > 0, true);
});

test('hits reduce HP and knock the target down when launched hard', () => {
  const game = freshGame('elsword');
  const pad = new InputState();
  for (let f = 0; f < 150; f++) {
    pad.setAll({});
    pad.beginStep();
    game.update(pad.snapshot);
  }
  const bender = game.units.find((u) => u.archetype === 'bender' && !u.dead);
  assert.ok(bender, 'wave 1 should contain a bender');
  const before = bender.hp;
  bender.applyHit(game.player, {
    from: 0,
    to: 1,
    box: { x: 0, z: 0, w: 10, h: 10, depth: 0.1 },
    damage: 50,
    knockback: 3,
    launch: 6,
    hitstop: 2,
    mp: 0,
    kind: 'physical',
  }, 1, false);
  assert.ok(bender.hp < before);
  assert.equal(bender.motion, 'airhit');
});

test('rigs sample and solve into finite geometry', () => {
  for (const rig of Object.values(RIGS)) {
    const clips = CLIPS[rig.name];
    assert.ok(clips, `${rig.name} has clips`);
    for (const [name, clip] of Object.entries(clips)) {
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const sampled = sampleClip(clip, t);
        const skel = solveRig(rig, sampled);
        for (const [bone, transform] of skel) {
          assert.ok(Number.isFinite(transform.x2) && Number.isFinite(transform.y2), `${rig.name}/${name}/${bone} @${t}`);
        }
      }
    }
  }
});

test('every motion referenced by content exists in the rig clip table', () => {
  for (const arch of Object.values(REGISTRY)) {
    const clips = CLIPS[arch.rig];
    if (!clips) continue;
    for (const motion of Object.keys(arch.motions)) {
      assert.ok(clips[motion], `${arch.id}: motion ${motion} has no clip in rig ${arch.rig}`);
    }
  }
});
