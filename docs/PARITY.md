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
| Damage formula | ⚠️ approximated | `base · (1 + atk/900) · 140/(140+def)` |
| Combo counter / score | ⚠️ approximated | retail scoring differs |
| Monster AI | ⚠️ approximated | charge vs. keep-distance behaviours |
| Waves, room gates, boss room, clear/fail results | ✅ | 2 rooms, 4 waves |

## Deliberately out of scope

| Missing | Why |
| --- | --- |
| `.lua` gameplay scripts | payload is behind an unsolved stream obfuscation layer (`docs/STUDY.md` §4); motion/stat data is re-authored instead |
| Skinned `.x` meshes, `.dds`/`.tga` assets in the build | no 3D toon renderer; nothing from the client is committed — the renderer draws vector rigs |
| Audio from the archives | WebAudio synthesis instead |
| PvP (`CX2PVPRoom/PVPGame`), pets, NPCs, shops, quests, skill trees, cash shop | separate page families, not needed to demonstrate the field runtime |
| Network layer (`KSession`, `KSocketObject`, `KncSecurity`, CryptoPP) | no server exists to talk to; protocol reverse-engineering is its own project |
| Raised platforms in rooms | collision + data model exist, rendering was removed: a depth-spanning terrace reads badly at this camera angle |
| Field camera zoom / 3D camera | fixed side-on projection |
| Exact frame-data of every character | 2012 client ships 7+ player classes × dozens of motions; three characters are represented |

## Known rough edges

* The bot in `tools/previewGame.ts` can lose in the boss room — the difficulty
  tuning is closer to the retail game than to a demo.
* Monster silhouettes are readable but simple (blob/bird/skeleton) compared to
  the original's skinned meshes.
* `Checksum` in written archives does not reproduce the retail packer's value.
