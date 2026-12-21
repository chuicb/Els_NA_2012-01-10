# Running the client's own scripts

The recreation no longer guesses at movement: the shipped `.lua` payloads are
Lua 5.1 bytecode behind one XOR pass, and they are now decrypted, disassembled
and **executed** here. This page records how, what comes out, and what is next.

## 1. Decryption

`data/x2.exe.c` contains the loader (`docs/STUDY.md` §4 has the citations):
`sub_40FE30` XORs the buffer with three dwords cycling per dword —
`0xC6F8AA02`, `0x2647ABDC`, `0x9800BBEF`. The plaintext is Lua 5.1 bytecode.

```bash
npm run lua -- stats        # 3008 scripts, 3008 encrypted, 3008 bytecode
npm run lua -- dump data036.kom:Elsword_SwordMan.lua
npm run lua -- find INIT_AI # which scripts define what
npm run lua -- extract      # decrypt every script into out/lua/ (+ .dis listings)
```

`src/kom/lua.ts` holds the keystream, the 5.1 chunk parser (header, prototypes,
constants, line info, upvalues) and a disassembler that prints Lua-like
pseudo-source (`R2 = K"Motion_Elsword_Common.x"`).

## 2. Execution

`src/kom/luavm.ts` is a Lua 5.1 VM: the full instruction set, closures with
upvalues, numeric/generic `for`, varargs, and a small host table. Two deliberate
choices make it useful for extraction rather than sandboxing:

* **unknown globals become symbols** — `X2_LAYER.XL_UNIT_0` shows up as
  `<X2_LAYER.XL_UNIT_0>` instead of an error, so a script runs even with an
  incomplete engine;
* **calls into unbound engine APIs are recorded** — `onCall` receives
  `g_pWorld:CreateObjectMesh()` plus its arguments, which is how stage scripts
  can be mined for object/mesh/sound placement.

Result: **2,993 / 3,008 scripts execute** (the 15 that fail do arithmetic on an
unbound symbol). Parsing never fails.

## 3. What the scripts say

`npm run retail` writes `out/data/retail.json` (git-ignored — it is retail data)
and prints a summary. Current numbers:

```
scripts 3008 · parsed 3008 · ran 2288 · players 11 · units 983
```

Player-class physics, straight out of `INIT_PHYSIC`:

| Class script | Run | Walk | Jump | G | Max fall | States |
| --- | --- | --- | --- | --- | --- | --- |
| `Elsword_SwordMan.lua` | 740 | 500 | 1500 | 4000 | −2000 | 212 |
| `Lire_ElvenRanger.lua` (Rena) | 725 | 500 | 1500 | 4000 | −2000 | 188 |
| `Arme_VioletMage.lua` | 700 | 500 | 1500 | 4000 | −2000 | 173 |
| `NPC_Raven.lua` | 800 | 500 | 1500 | 4000 | −2000 | 50 |

`INIT_SYSTEM` for a player is a 70×150 collision box; `INIT_COMPONENT` carries
`MP_CHANGE_RATE` 6, `MP_CHARGE_RATE` 100, `SHADOW_SIZE` 200.

A state is the client's own combat unit — this is `ESSI_COMBO_Z1` verbatim:

```lua
ANIM_NAME     = "ComboZ1"
SLASH_TRACE   = { 0.07, 100 }
ATTACK_TIME0  = { 0.1, 0.2 }          -- hit window, seconds
SOUND_PLAY0   = { 0.1, "Slash.wav" }
DAMAGE_DATA   = { DAMAGE_TYPE = DT_PHYSIC, HIT_TYPE = HT_SWORD_SLASH,
                  REACT_TYPE = RT_SMALL_DAMAGE, DAMAGE = { PHYSIC = 1 },
                  CAMERA_CRASH_GAP = 5, CAMERA_CRASH_TIME = 0.2,
                  FORCE_DOWN = 7, TECH_POINT = 20 }
COMBO_GUIDE   = { "Z", "Z" }
```

## 4. What the recreation now uses

`src/engine/unit.ts` derives its physics from those numbers instead of tuning by
feel. Client space maps to pixels at **0.5 px per unit** (a player's 150-unit
box is drawn ~75 px tall), so at 60 Hz:

| Retail | Client | Recreation |
| --- | --- | --- |
| Run (Elsword) | 740 u/s | 6.17 px/frame (370 px/s) |
| Run (Rena) | 725 u/s | 6.04 px/frame |
| Walk | 500 u/s | 4.17 px/frame |
| Jump | 1500 u/s | 12.5 px/frame |
| Gravity | 4000 u/s² | 0.556 px/frame² |
| Max fall | 2000 u/s | 16.67 px/frame |

The jump apex works out to 147 px (1.96 body heights) against the client's
281 units (1.87 body heights) — the ratios match, which is why the scale is 0.5
and not something chosen for feel. `walk`/`run`/`dash` steering all derive from
the same run speed, so the three classes move at their shipped relative speeds.

Aisha is the one exception: **this build ships no Aisha unit script** (only
`Npc_Aisha_0*.lua` variants and Aisha dialog art). Her run speed uses
`Arme_VioletMage`'s 700 as the nearest shipped mage, and the code says so.

Verified after the change: `npm test` 34/34, and all three classes clear the
stage headlessly (`npm run bot -- elsword|aisha|rena`).

## 5. Next

1. **2:1 combat mapping** — feed `ATTACK_TIME0`/`DAMAGE_DATA`/`REACT_TYPE` from
   the state tables into `MotionDef`, so hit windows and damage multipliers are
   the client's, not hand-authored.
2. **`ComboTree.lua`** — the Z/X input tree (`ZZZ→Z4`, dash cancels) instead of
   the current `attack1..4` chain.
3. **`DungeonData.lua` + `World/*.lua`** — real room counts, spawn tables, gates
   and the 76-mesh village build log (via `onCall`).
4. **UI layout** — the `Dialog/*.lua` scripts hold real control positions
   (`SetNormalPoint(LEFT_TOP, {900, 602})`), and the `.tet` atlases supply the
   9-slice rects, so the HUD can be rebuilt at retail coordinates.
5. **`Enum.lua` / `NPCTemplet.lua` / `Item.lua`** — damage-type, monster and
   item databases for a data-driven registry.

Nothing here needs a Windows host any more: the data is all in the repository.
