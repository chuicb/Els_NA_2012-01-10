# Els NA 2012 — asset formats (verified)

Scope: what has been verified against the shipped data, and what has not.
Counts come from `analysis/xof-scan.json`, `ksm.py --scan`, and `analysis/game-data/`.

## 1. `.x` / `.y` model files (16,573 files, case-insensitive: `.X`, `.Y`)

| Header | Files | Status |
|---|---|---|
| `xof 0303bzip0032` | 15,503 | MSZIP container → binary xof. **15,486 parse OK** |
| `xof 0303txt 0032` | 101 | text xof. **101 parse OK** (`parse_text`) |
| `xof 0303bin 0032` | 4 | binary, uncompressed (included in the 15,486) |
| `KSM ` (0x204D534B) | 712 | game skinned mesh. **712 / 712 pass self-consistency checks**; animation keyframes not decoded |
| `KME ` (0x20454D4B) | 253 | game mesh-effect. **Not parsed** (header only identified) |

### 1a. Container (`xof 0303bzip`) is MSZIP, not bzip2
- Bytes 0–15: `xof 0303bzip0032` (tag = `0303` version, `bzip` format, `0032` = 32-bit floats).
- Bytes 16–19: total uncompressed size (u32 LE).
- Then MSZIP chunks: `u16 uncompressedSize` (0x8000 except last), `u16 compressedSize` (includes the 2-byte `CK`), `'CK'`, raw deflate data.
- Each chunk's deflate stream uses the previous 32 KB of uncompressed output as its dictionary.
- Verified on 15,486 files: every file's token stream parses to the end and the mesh vertex/index counts are self-consistent. Note: the header total is 16 bytes larger than the decoded output in the sample (`ArmeBasicEff.x`: 1,205,069 vs 1,205,053); the header total is therefore not an exact check.
- 21 files fail with `invalid stored block lengths` on chunk ≥2 under every dictionary candidate tried (none, previous block, previous 16K/8K/1K). Block boundaries are consistent (`CK` at each next offset). Cause unknown; treat as unsupported.

### 1b. Binary token stream (verified against template bodies)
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

Corrected from the first guess: primitive types start at **0x28** (WORD) and `DWORD=0x29`, `FLOAT=0x2A`.

Tool: `tools/xof/xof.py` (container + token tree), `tools/xof/xof_mesh.py` (frames, meshes, animation-set counts).

Mesh layout observed in tree: `ints[nVerts]`, `floats[3·nVerts]`, `ints[nFaces, (count, idx…)*]`, then `MeshNormals`, `MeshTextureCoords`, `MeshMaterialList`, `VertexDuplicationIndices`.

Scan result (15,486 parsed): 69,044 meshes; **0 vertex-count mismatches; 0 out-of-range face indices**; 27 empty meshes (0 verts, e.g. line-map splines).

### 1c. KSM (712 files) — geometry and skinning decoded
Parser: `tools/xof/ksm.py` (`python3 tools/xof/ksm.py --scan extracted`). Loader in `data/x2.exe.c`:
`sub_4D8830` (bones + section), `sub_4D7D20` (mesh container), `sub_4E33D0` (animation section), `sub_4E2E80` (animation set).

Header (32 B, LE): `+0` magic `KSM `; `+4` version 0x200; `+8` section offset; `+12` 4×f32 bounds; `+28` bone count.

Bone table at `+32`, 84 B per bone (D3DXFRAME-style tree):
- `+0` name offset (absolute; name = u32 length + chars, names stored after the table)
- `+4` 4×4 f32 transform
- `+68` f32 (0 in samples)
- `+72` mesh-container offset, 0 = none
- `+76` sibling bone index (−1 none); `+80` first-child bone index (−1 none). Verified: all indices in range; the tree is consistent with the loader's `pFrameSibling` / `pFrameFirstChild` assignment.

Mesh container (56 B at `+72`): `nameOff, FVF, flags, numBones, boneOff, numVerts, vertOff, numFaces, idxOff, attrOff, numSkin, skinOff, 0, 0`.
- Bone list: `numBones × 72 B` (64 B matrix, u32 @64 (unknown), u32 name offset @68).
- Vertices: `numVerts × stride`, stride from FVF as `D3DXGetFVFVertexSize` (`fvf_stride` in `ksm.py`).
- Indices: `numFaces×3`, u16 unless `flags & 1` (then u32). Attributes: `numFaces × u32`.
- Skin: `numSkin × 76 B` = 64 B matrix, u32 bone index, u32 influence count `n`, u32 influence offset. Influence block: `n × u32` vertex indices, then `n × f32` weights.

Scan result (712 files): 6,114 containers, 33,071 bones, 938,731 vertices, 926,542 faces; every file passes: offsets inside the file, index < numVerts, index count = 3×faces, skin vertex and bone indices in range, animation header valid.

Animation section (at `+8`): `KAC `, u32 version 0x100, u32 set count (1–33 seen), then `count` u32 offsets (relative to the section). Set layout (`sub_4E2E80`): 20-B header; a D3DX keyframed set (`D3DXCreateKeyframedAnimationSet`); per-bone key blocks parsed by `sub_4E2A20`, which is **not decoded yet**. Animation keys are therefore not extracted.

### 1d. KME (253 files) — not parsed
Header: `KME `, u32 version 0x200, 60-byte header (`sub_4E2910(…, 0x3C)`). Loader is a separate path near `x2.exe.c` lines ~173700–174750. Not decoded.

## 2. STR_ID references (Lua)
- `StringID_def.lua` defines 15,593 `STR_ID_*` globals. 15,592 map to their own number (`STR_ID_N = N`); `STR_ID_EMPTY = -1`.
- Mined game data references 2,044 distinct IDs (4,028 uses). All resolve (`analysis/game-data/string-refs.json`, script `tools/lua-extract/string_ids.py`).
- **Text is not in the data package.** No string-table file in the 54,289 extracted entries; no `RT_STRING` in `x2.exe` (resource types: 1, 3, 5, 12, 14, 24 only); plaintext and UTF-16 searches of the decrypted Lua find only literal strings (e.g. quest titles in `Quest.lua`, `SubQuest.lua`, skill names in `NewSkillTemplet.lua`). Names/descriptions reached through `STR_ID` cannot be recovered from this package.

## 3. Lua data
- `.lua` / `.LUA` / `.txt` are XOR-encrypted Lua 5.1 bytecode (KOG 12-byte header). Key and cipher: `sub_40FE30` (`x2.exe.c` ~line 15318).
- `tools/lua-extract/extract.lua` (run with patched Lua 5.1 that accepts 4-byte `size_t`): **2,999 / 3,006** files execute and yield tables. The 7 failures are `DLG_UI_*` files where a stub is used as a number.
- `tools/lua-extract/mine.py` → `analysis/game-data/*.json`: 28 registration functions, e.g. `AddItemTemplet` (29,424, IDs unique), `AddNPCTemplet` (1,060, IDs unique), `AddSkillTemplet_LUA` (2,110 rows / 211 IDs), `AddQuestTemplet_LUA` (591).

## 4. Still open
1. KSM animation keyframes (`sub_4E2A20`) and the KME format.
2. The 21 MSZIP-variant files (chunk ≥2 fails under every dictionary tried).
3. Decompiler (Kuna/Ghidra) for full function-level analysis; download is blocked from this sandbox.
4. Localized text source (not present in package).
