# x2-resurrect

**A clean-room recreation of the Elsword `x2.exe` client core — built by studying
the real 2012 client in this repository.**

Two deliverables:

1. **`src/kom/` — a working toolkit for the shipped data.** The proprietary
   "KOG GC TEAM MASSFILE V.0.3." archive format was recovered from the retail
   loader and then *verified*: all **129 archives and 54,289 files (2.9 GiB)**
   parse and inflate to their declared sizes.
2. **`src/engine/` + `src/game/` — a playable re-implementation of the field
   runtime.** Deterministic 60 Hz simulation with the original's vocabulary:
   2.5D depth plane, motion/state tables, Z-X-C command strings, hit windows and
   hit stop, juggling and knockdowns, MP skills, monster waves, room gates, a
   boss and the stage-result flow — drawn with a canvas skeletal renderer.

![Title](docs/images/title.png)
![Dungeon](docs/images/dungeon.png)

| Character select | Boss room |
| --- | --- |
| ![Character select](docs/images/character-select.png) | ![Boss](docs/images/boss.png) |

## Quick start

```bash
npm install
npm test                                   # 15 tests (KOM + simulation)
npm run build && npm run serve             # play: http://localhost:5173
npm run bot -- elsword                     # headless playtest, prints the run result
npm run smoke:browser                      # boot the built bundle in a DOM shim
```

A headless playtest of the shipped stage:

```
$ npm run bot -- elsword
character   Elsword
result       complete
time         89.2s
room         2/2
kills        15
max combo    123
score        7693
hp           353/560
```

Controls: **← → ↑ ↓** move (↑↓ = depth), **Z** attack, **X** magic, **C** jump,
**→ →** dash, **1 2 3** skills, **Enter** confirm, **Esc** pause.

## The data toolkit

```bash
npm run kom -- stats                       # inventory: extensions, counts, bytes
npm run kom -- verify --deep               # parse + inflate all 54,289 payloads
npm run kom -- list data/data001.kom       # inspect one archive's directory
npm run kom -- find benders                # search names across all archives
npm run kom -- extract data/data002.kom --out out/extract --match gate
npm run kom -- pack out/repack.kom --add out/extract
```

Output of the two headline commands on this checkout:

```
$ npm run kom -- stats
archives     129
files        54289
stored       1.4 GiB
uncompressed 2.9 GiB  (ratio 48.9%)

$ npm run kom -- verify --deep
OK — 0 bad archive(s); 54289 entries inflated, 2.9 GiB recovered
```

`docs/STUDY.md` has the byte-level format table plus the citations into
`data/x2.exe.c` (e.g. the loader at `sub_4778D0`, which sniffs the format
version straight out of the `V.0.3.` string and then hands the directory to
`xmlReadMemory`).

## How the engine is put together

```
src/kom/       archive reader/writer + CLI          (real data, verified)
src/engine/    DOM-free simulation: units, motions, combat, stage, AI
src/game/      content (characters, monsters, stage), rigs, renderer, scenes
web/           the playable page
tools/         build, dev server, headless capture harnesses
test/          node:test suites
```

Key ideas (details in `docs/RECREATION.md`):

* **Everything is data.** A state is a `MotionDef` — duration, animation clip,
  scripted displacement, invulnerability window, cancel window, `HitWindow`s
  with box/damage/knockback/launch/hit stop/MP. New attacks never touch code.
* **Fixed step, seeded RNG, id-ordered hit resolution** ⇒ replays are bit-exact;
  a test asserts two identical runs produce an identical per-frame fingerprint.
* **Depth is gameplay, not decoration**: a hit only lands if the target is within
  the attack box's depth tolerance, so sidestepping dodges.
* **Headless first.** The scene stack renders through any 2D context, so
  `tools/previewGame.ts` plays the real game with a scripted pad on
  `@napi-rs/canvas` and writes the screenshots above — that is how the visuals
  in `docs/images/` were checked and tuned without a browser.

## Method (study → build → check → refine)

The same four-step loop [Craft Anything](https://github.com/storytold/craft-anything)
describes for recreating software, applied to a game client:

1. **Study** — measure, don't guess: byte-level format recovery from the loader
   in `x2.exe.c`, a class inventory of the engine, and a full-data validation
   pass over all 129 archives (`docs/STUDY.md`).
2. **Build** — a data-driven engine whose vocabulary is the client's own
   (states/motions, hit windows, 2.5D depth, page stack).
3. **Check** — three harnesses, all in `tools/`: `botRun.ts` plays the stage and
   reports the outcome, `smokeBrowser.mjs` boots the real bundle in a DOM shim,
   and `previewGame.ts` renders the live scene stack to PNG so visuals can be
   reviewed frame by frame (that is where `docs/images/` comes from).
4. **Refine** — the diffs from those checks drove the fixes: the depth-axis
   test, the gate/room-advance test, the platform renderer, the damage-flash
   layering, and the difficulty tuning.

## Fidelity, stated plainly

Verified: the archive format and every payload in `data/`. Re-implemented from
the code's structure: the scene stack, field tick ordering, unit/motion system,
combo strings, 2.5D depth, hit-stop/knockdown, dungeon flow. Approximated
because there is no Windows host to trace: physics constants, damage curve,
monster AI, timings. Not attempted: the `.lua` script layer (payload is behind
an unsolved stream obfuscation), skinned `.x` meshes, the network/anti-cheat
stack, PvP, town services. `docs/PARITY.md` lists all of it.

## Notes

* The recreation is code only: **no retail binaries, meshes, textures or audio
  are committed**. `data/` is the client copy that came with this repository and
  is read, never modified.
* `node >= 22.6` is required (TypeScript runs directly via
  `--experimental-strip-types`; the browser bundle is built with esbuild).
