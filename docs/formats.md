# Els NA 2012-01-10 — asset formats (verified)

Scope: what has been verified against the shipped data, what has not, and how to reproduce.
Counts come from `analysis/xof-scan.json`, `analysis/kme-scan.json`, `analysis/strings/`
(generated), and `analysis/game-data/` (generated).

Reproduce (from the repo root, after `bun run kom extract` into `extracted/`):

```
python3 tools/xof/xof_mesh.py --scan extracted --report analysis/xof-scan.json
python3 tools/xof/ksm.py --scan extracted
python3 tools/xof/kme.py --scan extracted analysis/kme-scan.json
python3 tools/ess/ess.py data/general.ess analysis/strings/general.json
python3 tools/lua-extract/decrypt.py                 # -> decrypted/
/tmp/lua/lua tools/lua-extract/extract.lua analysis/lua-data <files in decrypted/>
python3 tools/lua-extract/mine.py                    # -> analysis/game-data/
python3 tools/lua-extract/string_ids.py              # -> string-ids.json, string-refs.json
```

`/tmp/lua/lua` is Lua 5.1 built from the `v5.1` source with the `lundump.c` patch
(string length read as `unsigned int`; header `sizeof(size_t)` byte = 4).

---

## 1. `.x` / `.y` model files — 16,573 files (case-insensitive)

Scan result (`analysis/xof-scan.json`): **16,552 parsed**, 21 failed (known gap, §1e).
Meshes: **75,649** = 69,282 `.x` meshes + 6,114 KSM containers + 253 KME meshes.
Vertex-count mismatches 0, out-of-range face indices 0, KSM/KME problem files 0.

| Header | Files | Status |
|---|---|---|
| `xof 0303bzip0032` | 15,503 | MSZIP container → binary xof. 15,486 parse (21 fail, §1e) |
| `xof 0303txt 0032` | 101 | text xof, `xof.parse_text`. All parse |
| `xof 0303bin 0032` | 4 | binary, uncompressed. All parse |
| `KSM ` | 712 | skinned mesh + animation. **712 / 712** pass checks (§1c) |
| `KME ` | 253 | static mesh with texture list. **253 / 253** pass checks (§1d) |

### 1a. Container (`xof 0303bzip`) is MSZIP, not bzip2
- Bytes 0–15: `xof 0303bzip0032` (`0303` version, format `bzip`/`txt`/`bin`, `0032` = 32-bit floats).
- Bytes 16–19: total uncompressed size (u32 LE).
- Then MSZIP chunks: `u16 uncompressedSize` (0x8000 except last), `u16 compressedSize` (includes the 2-byte `CK`), `CK`, raw deflate.
- Each chunk's deflate stream uses the previous 32 KB of uncompressed output as its dictionary.

### 1b. Binary token stream (verified)
| Token | Meaning | Payload |
|---|---|---|
| 0x0001 | NAME | u32 length + chars |
| 0x0002 | STRING | u32 length + chars |
| 0x0003 | INTEGER | u32 |
| 0x0005 | GUID | 16 bytes |
| 0x0006 | INTEGER_LIST | u32 count + u32[] |
| 0x0007 | FLOAT_LIST | u32 count + f32[] |
| 0x000A / 0x000B | `{` / `}` | — |
| 0x000C–0x0013 | `( ) [ ] < > . ,` | — |
| 0x0014 | `;` | — |
| 0x001F | TEMPLATE | NAME, `{`, GUID, members, `}` |
| 0x0028–0x0034 | primitive types (WORD, DWORD, FLOAT, …, ARRAY=0x34) | — |

Mesh layout in the tree: `ints[nVerts]`, `floats[3·nVerts]`, `ints[nFaces, (count, idx…)*]`, then `MeshNormals`, `MeshTextureCoords`, `MeshMaterialList`, `VertexDuplicationIndices`. 27 meshes are empty (0 verts, e.g. line-map splines).

Tools: `tools/xof/xof.py` (container, token tree, text parser), `tools/xof/xof_mesh.py` (frames, meshes; dispatches KSM and KME).

### 1c. KSM (712 files) — geometry, skinning, and animation decoded
Parser: `tools/xof/ksm.py`. Loader in `data/x2.exe.c`: `sub_4D8830` (bones + section), `sub_4D7D20` (mesh container), `sub_4E33D0` (animation section), `sub_4E2E80` (animation set), `sub_4E2A20` (keyframes).

**Header (32 B, LE):** `+0` magic `KSM `; `+4` version 0x200; `+8` section offset; `+12` 4×f32 bounds; `+28` bone count.

**Bone table** at `+32`, 84 B per bone (D3DXFRAME-style tree):
- `+0` name offset (absolute; name = u32 length + chars)
- `+4` 4×4 f32 transform
- `+68` f32 (0 in samples)
- `+72` mesh-container offset, 0 = none
- `+76` sibling bone index (−1 none); `+80` first-child bone index (−1 none)

**Mesh container** (56 B at `+72`): `nameOff, FVF, flags, numBones, boneOff, numVerts, vertOff, numFaces, idxOff, attrOff, numSkin, skinOff, 0, 0`.
- Bone list: `numBones × 72 B` (64 B matrix, u32 @64, u32 name offset @68).
- Vertices: `numVerts × stride`, stride from FVF as `D3DXGetFVFVertexSize`.
- Indices: `numFaces×3`, u16 unless `flags & 1` (then u32). Attributes: `numFaces × u32`.
- Skin: `numSkin × 76 B` = 64 B matrix, u32 bone index, u32 influence count `n`, u32 influence offset. Influence block: `n × u32` vertex indices, then `n × f32` weights.

**Animation section** (at `+8`): `KAC `, u32 version 0x100, u32 set count (1–33), `count` u32 offsets relative to the section.

**Animation set** (at each offset): `+0` u32 name offset (length-prefixed), `+4` u32 (0), `+8` f64 period (4800.0 in samples), `+16` u32 playback (0), `+20` u32 track count, `+24` track-count × u32 block sizes, then track blocks in order.

**Track block:** `u32 bone`, `u32 keyCount`, then `keyCount × (f32 time, u8 flags)`, then the flag-selected values.

**Flags (`sub_4E2A20`, verified against the decompiled loop):**
- bit 0/1/2 → **scale** x/y/z (f32)
- bit 3/4/5 → **translation** x/y/z (f32)
- bit 6 → **rotation** quaternion x,y,z,w (four f32 bit patterns)
- bit 7 → sparse key: a channel is emitted only if one of its components is present (scale: `flags&7`; translation: `flags&0x38`; rotation: `flags&0x40`). Otherwise the channel is emitted on every key.
- A component that is not present in a key keeps its last value.

**Defaults** (read from `data/x2.exe` at load time, `sub_4E2A20` lines ~181033–181046):
- scale (1,1,1): `.data` 0xC6C9F8, 0xC6C9FC, 0xC6CA00.
- translation (0,0,0): `.bss` 0xC8973C–0xC89744 (zero at runtime; the file has no bytes there).
- rotation (0,0,0,1): `.data` 0xC6CA04, 0xC6CA08, 0xC6CA0C, 0xC6CA10.

**Validation** (`ksm.py --scan`): value counts consumed exactly by every track (all 712 files); bone index < bone count; key times strictly increasing; animation set within file. Result: **712 / 712 pass structural checks**; animation totals 11,723 sets, 25.5 M rotation keys.

Quaternion norms: 1,747 of 25.5 M rotation keys (0.007%, in 21 files) are not unit length, the largest being `(0, 0, 0, 0.5946)` in `Motion_GLITER_ALCHEMYST_GREAT_BOSS_STAGE0.x`. Their channel layout validates exactly, so the source data is not normalized there. Reported as a warning (`'quaternion not unit length'`), not a failure.

### 1d. KME (253 files) — static mesh, decoded
Parser: `tools/xof/kme.py`. Loader: `data/x2.exe.c` lines ~173700–174760 (`sub_4E2910(…, 0x3C)`, then `D3DXCreateMeshFVF`).

**Header (60 B, LE):**
| Offset | Field |
|---|---|
| +0 | magic `KME ` |
| +4 | version (0x200) |
| +8 | FVF (0x152 in all 253 files: XYZ \| NORMAL \| DIFFUSE \| TEX1) |
| +12 | flags (bit 0 = 32-bit indices; 0 in corpus) |
| +16 | material count |
| +20 | material table offset (72-byte records) |
| +24 | vertex count |
| +28 | vertex offset (stride from FVF = 36 for 0x152) |
| +32 | face count |
| +36 | index offset (3 × faces) |
| +40 | attribute offset (faces × u32; 0 = none) |
| +44 | f32 ×3 bounding-sphere centre |
| +56 | f32 bounding-sphere radius |

**Material record** (72 B): `+0` 64 B unused matrix, `+64` u32 unknown, `+68` u32 name offset. The name is a **texture file** (`*.dds`), not a bone. All 707 names end in `.dds`; every face attribute id is below the material count.

Sample `extracted/Elder_Village_Bank_alpa.Y` (the file name is spelled `alpa`): materials 60..204, vertices 267..1995, indices 1995..2163, attributes 2163..2275 = file size exactly. Normals are unit length (min = max = 1.0 across 28,363 vertices).

Validation: **253 / 253** pass (28,363 vertices, 18,748 faces, 707 materials).

### 1e. Known gap: 21 MSZIP files
Affected: e.g. `Mesh_Lire_Event_Upbody11_Sorted.X`. Chunks 0 and 1 decode exactly (`eof` reached, no leftover bytes). Chunk 2 has `BTYPE=2` (dynamic Huffman) and fails under every dictionary tried: no dictionary (`invalid distance too far`), previous 32 KB (`invalid stored block lengths`), and 1 KB–32 KB windows. The chunk layout is self-consistent (sizes add up to the end of the file), so the fault is in the compressed contents. Not resolved; do not retry these dictionary variants.

---

## 2. Localized strings — `STR_ID_*` resolved

**Text source: `data/general.ess`.** This is a loose file in `data/`, not inside any KOM archive. An earlier note said the text was absent from the package; that was wrong. Only the KOM manifests were checked, not the loose files beside `x2.exe`.

Loader: `sub_47B5A0` (`x2.exe.c` ~line 97926), called from `sub_47BA00`. The file name `General.ess` is a UTF-16 constant at `x2.exe` 0xB69480; the second name `Script.ess` (0xB69468) is not present in `data/`.

**Format (verified in the loader):**
- UTF-16LE with BOM `FFFE`; the loader skips 2 bytes.
- One entry per line; lines end with CRLF.
- Each code unit of the line is XORed with **0x10** (`*(WORD*)p = *(WORD*)q ^ 0x10`, before the TAB split).
- `<id>\t<text>`, TAB = 0x09. The id is parsed with `wtoi`.
- The loader requires `id == zero-based line index` (`v14 == v20`).
- In `<text>`, the two-character sequence backslash + `n` (`off_B6ADB0`) is replaced by CRLF.

Decoder: `tools/ess/ess.py`. Output: `analysis/strings/general.json` (generated, gitignored).

Result: **15,592 entries**, 0 id/line mismatches, 0 lines without a TAB. 18 entries are empty. 13 entries contain a literal backslash + `r` (e.g. entry 342), which the loader does not convert; they are kept as decoded.

**STR_ID resolution** (`tools/lua-extract/string_ids.py`):
- `StringID_def.lua`: 15,593 `STR_ID_*` globals. 15,592 satisfy `STR_ID_N = N`. `STR_ID_EMPTY = -1` is the sentinel (skipped by name, not by value).
- Mined data uses 2,044 distinct `STR_ID_*` (4,028 uses). All are defined.
- Text resolved for **2,043 / 2,044**. The only unresolved is the `STR_ID_EMPTY` sentinel, which is correct.
- Output: `analysis/game-data/string-refs.json` with `count`, `id`, `text`, `used_by`.

Example resolved text: `STR_ID_0` → `Elsword`; `STR_ID_10000` → Korean dialogue (NA client keeps Korean text).

**Literal text elsewhere:** `m_Name` and `m_Description` in the mined templets are often literal English test strings (e.g. `Elsword's basic hair.`, `Test Test Test`). These are not `STR_ID` references; they are used as they are.

**Open:** `Script.ess` is referenced by the loader but is not shipped in `data/`. Whether any data uses it is unknown.

---

## 3. Lua data

- `.lua` / `.LUA` / `.Lua` / `.txt` are XOR-encrypted (`sub_40FE30`, `x2.exe.c` ~line 15318). Key bytes `[0x02,0xAA,0xF8,0xC6, 0xDC,0xAB,0x47,0x26, 0xEF,0xBB,0x00,0x98]`, cycling. `tools/lua-extract/decrypt.py`.
- `.xet` / `.tet` are plaintext Lua (BOM), texture and UI layout tables.
- File counts in `decrypted/`: 2,997 `.lua`, 9 `.LUA`, 1 `.Lua` (`TreeOfLightTop_LineMap.Lua`, previously missed by the case-sensitive glob), 16 `.txt` (particle and mesh lists, not Lua). Lua total 3,007.
- `tools/lua-extract/extract.lua`: **3,000 / 3,007** files run and produce tables. The 7 failures are UI dialogs whose bytecode uses a stub as a number:
  - `DLG_PVP_Lobby_Channel` (line 61, `string.format` argument 3)
  - `DLG_UI_Emulate` (1060, `string.format`), `DLG_UI_Emulate_ItemMode` (1165, `string.format`)
  - `DLG_UI_Pet_Inventory1x4`, `2x4`, `3x4`, `4x4` (213/217, compare number with table)
  
  Line numbers are bytecode line info. They cannot be mapped to the original source, so these are a known gap. They do not touch templet data.
- `tools/lua-extract/mine.py` → `analysis/game-data/*.json`: 30 registration functions, e.g. `AddItemTemplet` (29,424), `AddNPCTemplet` (1,060), `AddSkillTemplet_LUA` (2,110 rows / 211 IDs), `AddQuestTemplet_LUA` (591). The `source` field is the file name without `.lua.json` (e.g. `Item`, `NPCTemplet`); each value matches a real `analysis/lua-data/*.lua.json`.

---

## 4. Still open

1. Decompiler (Kuna / Ghidra) for function-level analysis. Kuna's download host is blocked; Ghidra needs JDK 25. Use the Hex-Rays dump (`data/x2.exe.c`) meanwhile.
2. The 21 MSZIP files (§1e).
3. `Script.ess` (§2).
4. The 7 UI dialog failures (§3).
5. Network protocol (`KTRUser`, `KSession`, IOCP), `CX2*` hierarchy, `CSI_*` skill/state strings.
