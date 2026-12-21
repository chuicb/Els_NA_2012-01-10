# x2-resurrect

**A clean-room recreation of the Elsword `x2.exe` client core — built by studying
the real 2012 client in this repository.**

Four deliverables:

0. **`src/kom/` — a working toolkit for the shipped data.** The proprietary
   "KOG GC TEAM MASSFILE V.0.3." archive format was recovered from the retail
   loader and then *verified*: all **129 archives and 54,289 files (2.9 GiB)**
   parse and inflate to their declared sizes.
1. **`src/kom/image.ts` — decoders for the art inside those archives.** TGA
   (24/32-bit, both origins, RLE) and DDS (DXT1/3/5) are decoded to RGBA and
   re-encoded as PNG, so the recreation can draw the client's *actual*
   illustrations instead of placeholders.
2. **`src/kom/lua.ts` + `src/kom/luavm.ts` — the client's own scripts.** The
   `.lua` payloads are Lua 5.1 bytecode behind one XOR pass recovered from
   `sub_40FE30`; all **3,008** of them decrypt and parse, and a Lua 5.1 VM
   executes them, so the shipped physics, hit windows and state tables are read
   instead of guessed.
3. **`src/engine/` + `src/game/` — a playable re-implementation of the field
   runtime.** Deterministic 60 Hz simulation with the original's vocabulary:
   2.5D depth plane, motion/state tables, Z-X-C command strings, hit windows and
   hit stop, juggling and knockdowns, MP skills, monster waves, room gates, a
   boss and the stage-result flow — drawn with a canvas skeletal renderer.

![Title](docs/images/title.png)
![Dungeon](docs/images/dungeon.png)

| Character select | Village hub |
| --- | --- |
| ![Character select](docs/images/character-select.png) | ![Village](docs/images/village.png) |

| Room transition | Boss room |
| --- | --- |
| ![Room splash](docs/images/room-splash.png) | ![Boss](docs/images/boss.png) |

The title backdrop, the three character cards, the village hub and the
room-transition screens above are the retail client's own illustrations,
decoded from `data/*.kom` at runtime — see *Real client artwork* below.

## Quick start

```bash
npm install
npm test                                   # 34 tests (KOM, codecs, art, Lua, simulation)
npm run build && npm run serve             # play: http://localhost:5173
npm run art                                # decode the retail illustrations -> out/assets
npm run retail                             # run the client's Lua, dump its data -> out/data
npm run bot -- elsword                     # headless playtest, prints the run result
npm run smoke:browser                      # boot the built bundle in a DOM shim
```

`npm run serve` maps `/assets` to `out/assets`, so after `npm run art` the
browser build draws the real artwork; without it every screen falls back to the
procedural placeholder art and the game still plays.

A headless playtest of the shipped stage:

```
$ npm run bot -- elsword
character   Elsword
result       complete
time         89.7s
room         2/2
kills        18
max combo    55
score        7950
hp           191/560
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

## The client's own scripts

The 3,008 `.lua` payloads looked encrypted; they are Lua 5.1 bytecode XOR'd with
three dwords (`0xC6F8AA02`, `0x2647ABDC`, `0x9800BBEF`) that `sub_40FE30` in
`data/x2.exe.c` builds on the stack. `npm run lua -- stats`:

```
scripts      3008
encrypted    3008
bytecode     3008
plain text      0
```

`src/kom/luavm.ts` executes them, so the recreation reads the client's numbers
instead of tuning by feel:

```
$ npm run retail
scripts 3008 · parsed 3008 · ran 2288 · players 11 · units 983
Elsword_SwordMan.lua   212 states  walk 500 run 740 jump 1500 g 4000 maxfall -2000
Lire_ElvenRanger.lua   188 states  walk 500 run 725 jump 1500 g 4000 maxfall -2000
Arme_VioletMage.lua    173 states  walk 500 run 700 jump 1500 g 4000 maxfall -2000
```

`INIT_PHYSIC` now drives `src/engine/unit.ts` (0.5 px per client unit, divided by
the 60 Hz tick), and a state like `ESSI_COMBO_Z1` exposes the real hit window and
damage data. Details, and what is next (`ComboTree.lua`, `DungeonData.lua`, the
`Dialog/*.lua` UI layouts), are in `docs/RETAIL-DATA.md`.

## Real client artwork

The archives hold 11,523 `.tga` and 17,003 `.dds` textures. `src/kom/image.ts`
decodes them with no third-party dependency, and `tools/extractArt.ts` picks a
small curated set by name, converts it and writes a manifest:

```bash
npm run art
# title   data058.kom:HQ_LoadingDungeon_EL_TREE1.TGA        512x512
# room.0  data058.kom:HQ_LoadingDungeon_EL_TREE1.TGA        512x512
# room.1  data058.kom:HQ_LoadingDungeon_EL_TREE_TWILLIGHT1.TGA
# village data065.kom:DLG_Background_Besma1.tga             512x512
# char.*  data051.kom:DLG_Background_<Elsword|Aisha|Rena>.tga
```

`src/game/art.ts` loads the manifest, and `drawArt()` does the cover-crop,
zoom, focus and shading the layout needs:

* **title** — the `Tree of El` loading illustration as the backdrop, scrimmed
  and pushed to the right so the logo stays readable;
* **character select** — each class's `DLG_Background_*` key art clipped inside
  its card, dimmed when unselected;
* **village** — the `Suburbs of Ruben Village` canyon painted behind the hub,
  with a gradient plate where the ground used to be a flat strip;
* **room transition** — the room's loading illustration covers the field while
  `splashFrame < 110`, with a loading bar, the room name and `stage · room N`,
  then fades into gameplay (the same place the retail client shows it).

Everything degrades gracefully: if `out/assets` is missing, `loadArt` returns an
empty set and every scene draws its procedural fallback. **The decoded PNGs are
retail art, so `out/` is git-ignored and never committed** — only the decoders
and the extraction script are.

## How the engine is put together

```
src/kom/       archive reader/writer + CLI, TGA/DDS/PNG codecs, Lua 5.1 VM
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
* **The client is the source of truth.** Movement, gravity and jump come from
  the shipped `INIT_PHYSIC` blocks, not from tuning: the recreation is 1:1 with
  those numbers at a documented 0.5 px per client unit.
* **Fixed step, seeded RNG, id-ordered hit resolution** ⇒ replays are bit-exact;
  a test asserts two identical runs produce an identical per-frame fingerprint.
* **Depth is gameplay, not decoration**: a hit only lands if the target is within
  the attack box's depth tolerance, so sidestepping dodges.
* **Real pixels where they exist.** Textures are decoded from the archives at
  build time, not bundled, so the repo stays asset-free while the running app
  is pixel-authentic where the client had 2D art.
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

Verified: the archive format and every payload in `data/`, and every `.lua`
payload decrypting to a valid Lua 5.1 chunk. Re-implemented from
the code's structure: the scene stack, field tick ordering, unit/motion system,
combo strings, 2.5D depth, hit-stop/knockdown, dungeon flow. Approximated
because there is no Windows host to trace: physics constants, damage curve,
monster AI, timings. Not attempted: skinned `.x`/`.y` mesh
import, the network/anti-cheat stack, PvP, town services. Movement physics is now
extracted; the damage curve and AI weights still live in compiled code and remain
approximations. `docs/PARITY.md` lists all of it.

## Notes

* The recreation is code only: **no retail binaries, meshes, textures or audio
  are committed**. `data/` is the client copy that came with this repository and
  is read, never modified.
* `node >= 22.6` is required (TypeScript runs directly via
  `--experimental-strip-types`; the browser bundle is built with esbuild).
