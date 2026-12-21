# Study — what `x2.exe` and its data actually are

Everything below was measured on the retail client that sits in `data/` of this
repository. No guessing: each claim is either a byte-level measurement of the
shipped files or a citation into the Hex-Rays output `data/x2.exe.c`
(1,387,626 lines, 21,022 function definitions).

## 1. The targets

| File | Size | What it is |
| --- | --- | --- |
| `data/x2.exe` | 8,903,168 B | Elsword NA client, MSVC 2010, DirectX 9 (`d3dx9_43`, `xaudio2_7`, `fmodex`) |
| `data/x2.exe.c` | 40,279,105 B | Hex-Rays 9.5 decompilation of the above (`d3dcompiler_43`, `bugtrap`, `KncSecurity` present) |
| `data/data0NN.kom` | 129 archives | "KOG GC TEAM MASSFILE V.0.3." mass archives |
| `data/general.ess`, `*.ttf`, `dlg_*.tga`, `ui/` | — | loose files the client reads outside the archives |
| `data/music/*.ogg` | 131 tracks | BGM (village themes, stage/boss themes) |

The egg is inside the archives: **54,289 files / 1.4 GiB stored / 2.9 GiB
unpacked**.

## 2. The archive format (recovered and verified)

The loader is `sub_4778D0` (`x2.exe.c:95132`). Reading it:

* it opens the file, reads 60 bytes of header;
* it sniffs the format version **out of the version string itself**:
  `v9 = hdr[41] + 10 * hdr[39] - 528` — with `hdr[23] = '0'` (0x30) and
  `hdr[25] = '3'` (0x33) that is `51 + 480 - 528 = 3`, i.e. "V.0.3.";
* version 3 then reads a length and hands the blob to `xmlReadMemory`
  (`x2.exe.c:95250`, `"Komfiles.xml"`), walks the `<Files>` element and reads
  `Name`, `CompressedSize` and `Size` attributes (`x2.exe.c:95268`);
* payload offsets are **not** stored: they accumulate as
  `v25 += compressedSize` (`x2.exe.c:95284`), which is why every archive's
  payload area is exactly `sum(CompressedSize)` bytes;
* the older branch (version ≤ 2) still parses fixed 72-byte records
  (`v25 = tableBytes - 72 * count + 12`), i.e. a `char name[60] + 3 × u32` entry.
  None of the shipped archives use it.

Resulting layout (all little endian), which `src/kom/kom.ts` implements:

| Offset | Size | Field |
| --- | --- | --- |
| `0x00` | 27 | ASCII `KOG GC TEAM MASSFILE V.0.3.` |
| `0x1B` | 25 | NUL padding |
| `0x34` | 4 | entry count (equals the number of `<File>` nodes) |
| `0x38` | 4 | format version (`1`) |
| `0x3C` | 4 | key A — opaque, varies per archive |
| `0x40` | 4 | key B — opaque, varies per archive |
| `0x44` | 4 | byte length of the XML directory |
| `0x48` | n | `<?xml …><Files><File Name Size CompressedSize Checksum FileTime Algorithm/></Files>` |
| `0x48+n` | — | payloads, back to back, in directory order |

`Algorithm="0"` means "raw zlib stream" (`78 9C …`). Payloads decompress to
exactly the declared `Size`.

### Verification performed

```
$ node --experimental-strip-types src/kom/cli.ts verify --deep
OK — 0 bad archive(s); 54289 entries inflated, 2.9 GiB recovered
```

That run parses every directory, checks `entries == header count`, checks
`0x48 + xmlLen + sum(CompressedSize) == file size`, then inflates all 54,289
payloads and asserts each one is byte-exact in length (15 s on this machine).

The `Checksum` attribute is **not** CRC-32 of the payload (a TGA that
decompresses to a valid 512×512×32 image still mismatches), so the toolkit keeps
it verbatim and documents it as packer-private. Sizes, names, order and content
of every payload *are* exact.

## 3. The content inventory

`node src/kom/cli.ts stats`:

| ext | files | stored | unpacked |
| --- | --- | --- | --- |
| `.tga` | 11,523 | 368.5 MiB | 1.2 GiB |
| `.dds` | 17,003 | 120.0 MiB | 315.3 MiB |
| `.x` | 6,192 | 398.8 MiB | 699.6 MiB |
| `.y` | 10,387 | 105.2 MiB | 107.2 MiB |
| `.wav` | 3,155 | 380.8 MiB | 457.1 MiB |
| `.lua` | 3,009 | 31.1 MiB | 83.0 MiB |
| `.xet` | 2,281 | 340 KiB | 812 KiB |
| `.tet` | 570 | 231 KiB | 1.1 MiB |
| `.ogg` | 133 | 56.6 MiB | 57.1 MiB |

Read that as the client's four data families: **geometry+animation** (`.x`
DirectX skinned meshes and `.y` effect/particle tracks), **textures** (`.tga`,
`.dds`), **audio** (`.wav`, `.ogg`) and **logic** (`.lua` scripts, `.tet`/`.xet`
effect tables).

Names are flat and self-describing, which is how the recreation picked real
content names — e.g. `Benders_body.tga`, `Ruben_Ruin_Of_Elf_Gate1.dds`,
`Motion_Common_Gate_Boss_Druid_Forest.xet`, `ANCIENT_BONE_DRAGON_AttackA01.X`.

## 4. Script obfuscation (open question)

`.tet`/`.xet` payloads are plain UTF-8 Lua (they start with
`-- lua header. UTF-8 인코딩 인식을 위해…`). `.lua` payloads are **not**: after
inflating they are high-entropy bytes whose first 11 bytes are identical across
otherwise unrelated scripts, and two scripts differ at exactly one byte of that
prefix. That rules out a block cipher (which would diverge at the first block)
and points at a position-keyed stream layer applied after the archive inflate.
`general.ess` in `data/` shows the same treatment on a UTF-16 text file.

The recreation therefore does **not** read gameplay data out of the scripts; it
re-authors the motion tables, stats and waves from scratch (see
`docs/RECREATION.md`) and documents the divergence in `docs/PARITY.md`.
Recovering the stream key is left as future work — nothing else in the pipeline
needs it.

## 5. Engine architecture, as witnessed by the class names

Hex-Rays' `PyClassInformer` annotations give the real class graph. Reference
counts in `x2.exe.c` are a decent proxy for how central a system is:

| class | refs | role |
| --- | --- | --- |
| `CX2PageManager` | 337 | owns the scene stack |
| `CX2State` | 696 | base class of every page |
| `CX2StateMenu`, `CX2StateCommonBG`, `CX2StateOption` | 317 / 384 / 400 | menu chrome shared by pages |
| `CX2StateDungeonGame`, `CX2StateDungeonRoom`, `CX2StateDungeonResult` | 178 / 53 / 134 | dungeon flow |
| `CX2StateField` | 45 | towns/fields |
| `CX2StateCreateUnit`, `CX2StateServerSelect`, `CX2StateLogin` | 39 / 35 / 30 | login → character → world flow |
| `CX2StatePVPRoom`, `CX2StatePVPGame`, `CX2StatePVPResult` | 56 / 51 / 23 | PvP branch (not recreated) |
| `CX2Game`, `CX2DungeonGame`, `CX2PVPGame` | 144 / 39 / 25 | the runtimes those states host |
| `CX2GameUnit`, `CX2GUUser`, `CX2GUNPC`, `CX2PET` | 118 / 1077 / 133 / 58 | actors; `CX2GUUser` is the heavily-specialised player |
| `CX2GUElsword_SwordMan`, `CX2GUAisha*`, `CX2GURaven`, `CX2GUEve`, `CX2GULire_ElvenRanger`, `CX2GUChung`, `CX2GUArme_VioletMage` | 28 / 66 / 34 / 33 / 48 / 46 / 66 | per-character player subclasses |
| `CKTDGXRenderer`, `CKTDGXMeshPlayer`, `CKTDXStage`, `CKTDGParticleSystem`, `CKTDGLensFlare` | 134 / 410 / 28 / 375 / 43 | the KTDG 3D engine that draws it |
| `KSerializer`, `KSession`, `KSocketObject`, `KTRUser`, `KncSecurity`, `CryptoPP` | 621 / 49 / 20 / 34 / 163 / 5882 | network, session and anti-cheat |
| `lua_tinker::val2user<…>` | — | Lua 5.1 binding layer for the script content |
| `KGCMassFileBuffer` | — | the archive buffer behind the KOM reader |

`CX2GUUser` having ~1,000 references while the generic `CX2GameUnit` has 118 is
the clearest structural fact in the binary: the player object is a very fat
class with combo/state/skill handling inline, not a thin data record.

## 6. What the study could *not* do

* No Windows host here, so there is no dynamic tracing: physics constants,
  timings and damage curves in the recreation are **tuned to feel**, not
  extracted from memory. They are honest approximations and are listed in
  `docs/PARITY.md`.
* No mesh/rig import: `.x` is skinned DirectX 9 geometry; re-implementing a
  toon skinned-mesh renderer was out of scope, so the recreation draws vector
  skeletons instead.
* `.lua` stream cipher unsolved (see §4).
