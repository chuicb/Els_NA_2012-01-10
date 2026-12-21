# Parity — what matches, what is approximated, what is missing

The honest scoreboard for this recreation. "Verified" means checked against the
shipped bytes or against a test; "approximated" means re-implemented from the
shape of the code without the original constants.

## Verified against the retail data

| Area | Status |
| --- | --- |
| KOM v0.3 header, XML directory fields, entry order | ✅ verified on 129/129 archives |
| Payload offsets (implicit, sequential, no padding) | ✅ `payloadOffset + Σ CompressedSize == file size` for every archive |
| zlib payloads | ✅ all 54,289 entries inflate to their declared size (2.9 GiB) |
| Content naming | ✅ real names used for monsters/effects (`Benders`, `Ancient Bone Dragon`, `Ruben — Ruin of El`) |
| Archive writing | ✅ round-trips through the reader (own CRC-32 in `Checksum`) |
| `.lua` payloads (XOR key from `sub_40FE30`) | ✅ 3,008/3,008 decrypt to Lua 5.1 bytecode and parse |
| Lua execution (5.1 VM in `src/kom/luavm.ts`) | ✅ 2,993/3,008 scripts run; 15 need engine APIs |
| `INIT_PHYSIC` (run/walk/jump/gravity) | ✅ extracted, drives `src/engine/unit.ts` |
| TGA decoder (type 2/10, 24/32-bit, both origins) | ✅ every picked texture decodes to correct RGBA |
| DDS decoder (DXT1/3/5, A8R8G8B8) | ✅ verified on `Dungeon_Gate_ADBoard_01.dds`, `Skymap.dds` |

## Re-implemented (mechanics), approximated constants

| Area | Status | Note |
| --- | --- | --- |
| Scene stack with opaque overlays | ✅ faithful shape | `CX2PageManager`/`CX2State` semantics |
| Field tick order (input → AI → physics → hits → spawn → camera) | ✅ | matches the retail structure, not frame-audited |
| 2.5D depth axis + depth-gated hits | ✅ | |
| Motion tables (duration, windows, cancels, invulnerability) | ✅ system | timings hand-tuned |
| Z string, X magic, C jump, double-tap dash, air attack, dash attack | ✅ | |
| Skills with MP costs / cooldowns (100/150/200) | ✅ | exact costs are tunable data |
| Hit stop, knockback, launch, juggle, knockdown, wake-up invulnerability | ✅ | |
| Damage formula | ⚠️ approximated | `base · (1 + atk/900) · 140/(140+def)`; the client's per-state `DAMAGE_DATA` is extracted but not yet wired |
| Movement speed / jump / gravity | ✅ extracted | `INIT_PHYSIC` at a documented 0.5 px/unit |
| Hit windows and timings | ⚠️ hand-authored | the client's `ATTACK_TIME0` tables are extracted (`out/data/retail.json`) and are the next integration |
| Combo counter / score | ⚠️ approximated | retail scoring differs |
| Monster AI | ⚠️ approximated | charge vs. keep-distance behaviours |
| Waves, room gates, boss room, clear/fail results | ✅ | 2 rooms, 4 waves |
| Retail 2D art (title, class cards, village, room transitions) | ✅ decoded from `data/*.kom` | extracted at runtime, never committed |

## Deliberately out of scope

| Missing | Why |
| --- | --- |
| `ComboTree.lua` input trees, `DungeonData.lua` rooms, `Item.lua`/`Quest.lua` | decoded and runnable, but not yet mapped onto the recreation's content |
| Skinned `.x` meshes | no 3D toon renderer — characters, monsters and bosses are vector rigs; the field itself stays procedural, because the client's rooms were 3D and no 2D stage backdrop exists to borrow |
| Retail art inside the repository | the codecs are committed, the decoded PNGs are not: `npm run art` writes them to the ignored `out/assets` |
| Audio from the archives | WebAudio synthesis instead |
| PvP (`CX2PVPRoom/PVPGame`), pets, NPCs, shops, quests, skill trees, cash shop | separate page families, not needed to demonstrate the field runtime |
| Network layer (`KSession`, `KSocketObject`, `KncSecurity`, CryptoPP) | no server exists to talk to; protocol reverse-engineering is its own project |
| Raised platforms in rooms | collision + data model exist, rendering was removed: a depth-spanning terrace reads badly at this camera angle |
| Field camera zoom / 3D camera | fixed side-on projection |
| Aisha's unit script | absent from this build's data (only NPC variants); her run speed borrows Arme's 700 |
| Exact frame-data of every character | 2012 client ships 7+ player classes × dozens of motions; three characters are represented |

## Known rough edges

* The bot in `tools/previewGame.ts` can lose in the boss room — the difficulty
  tuning is closer to the retail game than to a demo.
* Monster silhouettes are readable but simple (blob/bird/skeleton) compared to
  the original's skinned meshes.
* Only seven curated illustrations are wired up; the archives hold 28,526
  textures, and the UI frames/buttons (`dlg_*`) are decoded but not yet laid out
  as 9-slice panels.
* Comic-panel loading art is used as a full-screen room splash, but the same
  images are too busy to sit behind live gameplay — the field keeps the
  procedural forest instead.
* `Checksum` in written archives does not reproduce the retail packer's value.
