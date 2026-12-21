# Recreation — how the engine pieces map onto the original

A clean-room re-implementation in TypeScript: the archive toolkit talks to the
real shipped data, and a small deterministic engine reproduces the field
runtime (units, motions, hit windows, 2.5D depth, combo strings, dungeon flow).

```
src/kom/        KOM v0.3 archive reader + writer + CLI      (talks to data/*.kom)
src/engine/     headless, DOM-free simulation core          (testable in Node)
src/game/       content data, rigs, renderer, scenes        (canvas)
web/            playable page
tools/          build, dev server, headless capture harnesses
test/           node:test suites (KOM + simulation)
```

## Mapping

| Retail (from `x2.exe.c`) | Recreation | Notes |
| --- | --- | --- |
| `KGCMassFileBuffer` + `sub_4778D0` loader | `src/kom/kom.ts` | header/XML/offset rules verified against all 129 archives |
| `CX2PageManager` stack | `SceneStack` (`engine/state.ts`) | push/pop/replace/reset, opaque scenes keep the field rendering underneath |
| `CX2StateStartUp` / `Login` / `ServerSelect` / `CreateUnit` | title → character select | collapsed into two pages |
| `CX2StateField` | `createVillageScene` | standing character + dungeon entrance |
| `CX2StateDungeonGame` / `CX2StateDungeonRoom` / `CX2StateDungeonResult` | `createDungeonScene` / gate phase / `createResultScene` | room clear → "GO →" → next room → boss → result |
| `CX2StateOption` | `createPauseScene` | non-opaque overlay |
| `CX2GameUnit` | `Unit` (`engine/unit.ts`) | position (x, depth, z), velocity, HP/MP, motion+frame, hit registry |
| per-motion animation data | `MotionDef` (`engine/motion.ts`) | `frames`, `move`, `hits[]`, `invuln`, `cancelFrom`, `sfx` |
| `CX2GUUser` combo/state handling | `controlPlayer` (`engine/player.ts`) | Z/X/C, double-tap dash, command chains, skills 1–3 |
| `CX2DungeonGame` field tick | `DungeonGame.update` (`engine/game.ts`) | input → AI → step → hits → projectiles → spawner/phase → camera |
| `CX2GUElsword_SwordMan`, `CX2GUAisha*`, `CX2GULire_ElvenRanger`, … | `REGISTRY` in `game/content.ts` | Elsword / Aisha / Rena with distinct stats, palettes, weapon, projectile |
| monster archetypes + `.x` motions | `bender`, `robin`, `boss_bone_dragon` | names taken from the shipped asset list |
| `CKTDGXMeshPlayer` + skinned `.x` meshes | `game/rig.ts` + `game/skeleton.ts` | bone hierarchy + keyframed clips, drawn as cel-shaded vector limbs |
| `CKTDGXRenderer`, `CKTDXStage` | `game/render.ts` | 2.5D projection, parallax backdrop, depth-sorted draws, HUD |
| `lua_tinker` + `CKTDGParticleSystem` payloads | `engine/effects.ts` + audio synth | particles, slash arcs, damage numbers, screen shake, WebAudio cues |

## Simulation model

**Time.** The field runs at a fixed 60 Hz; `MotionDef.frames` are real frames.
The browser loop accumulates wall-clock time and steps the simulation 0–6 times
per animation frame, so behaviour does not depend on display refresh.

**Space.** `x` horizontal, `depth` ∈ [0, 1] across the floor plane, `z` height
above the floor. Projection: `groundY = lerp(0.94h, 0.72h, depth)`,
`scale = 1 − 0.16·depth`. Depth also gates combat: a hit connects only when
`|depthA − depthB| ≤ box.depth`, which is what makes sidestepping work.

**Motions.** Every state is data — duration, animation clip, scripted
displacement, gravity multiplier, invulnerability window, cancel window and one
or more `HitWindow`s (`from`, `to`, box, damage, knockback, launch, hit stop,
MP gain, physical/magic). Multi-hit skills are several windows on one motion;
each window may connect `maxHits` times per target.

**Combat.** `damage = round(base · (1 + atk/900) · 140/(140 + def) · crit)`,
crit = ×1.5 at the unit's crit rate. A connected hit freezes both units for
`hitstop` frames, applies knockback along the hit direction and `launch` along
z, increments the attacker's combo counter and feeds MP. Targets that leave the
ground switch to `airhit`; hard launches lead to `down → getup` with
invulnerability on wake-up, exactly the juggle/knockdown rhythm of the original.

**Command strings.** `attack1 → attack2 → attack3 → attack4` chain while the
input arrives inside each motion's `cancelFrom` window; `dash + Z` becomes
`dashattack`, `Z` in the air becomes `airattack`, `X` is the magic attack
(projectile for Aisha/Rena, magic slash for Elsword), and slots 1–3 spend
100/150/200 MP.

**Stage flow.** `StageDef` → rooms → waves. A room is clear when its waves are
dead; gated rooms then show `GO →` and advancing the player past the right edge
loads the next room (units other than the player are rebuilt, HP/MP persist).
The last room ends with the boss and `STAGE CLEAR`.

**Determinism.** All randomness goes through `Rng` (mulberry32) seeded per run;
units are iterated in id order inside hit resolution. `test/engine.test.ts`
asserts that two runs with the same seed and pad script produce an identical
per-frame fingerprint, and that changing the seed changes the run.

## Running it

```bash
npm install
npm test                                  # 15 tests: KOM + simulation
npm run kom -- stats                      # inventory of data/*.kom
npm run kom -- verify --deep              # inflate all 54,289 payloads
npm run kom -- extract data/data002.kom --out out/extract --match bender
npm run build && npm run serve            # play at http://localhost:5173
npm run shots                             # regenerate docs/images headlessly
```

The browser build is ~60 KB of TypeScript with no runtime dependencies; the
canvas holds a 960×600 playfield.
