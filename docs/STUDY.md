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

## 4. Script payloads (solved)

`.tet`/`.xet` payloads are plain UTF-8 Lua text (they start with
`-- lua header. UTF-8 인코딩 인식을 위해…`). `.lua` payloads look like
high-entropy bytes, but that is a single XOR pass, not a cipher. The loader
chain in `x2.exe.c` gives it away:

| Where | What it shows |
| --- | --- |
| `sub_467CF0` @ 83665 | `KOM read -> sub_40FE30(buffer, size) -> sub_466870(script, src, size, 1)` |
| `sub_40FE30` @ 15318 | builds a 3-dword key on the stack: `0xC6F8AA02`, `642231260` (`0x2647ABDC`), `0x9800BBEF` |
| same, 15359-15378 | `v18 = src[i] ^ key[i % 3]` — one dword at a time, cycling 0,1,2 |

So `plain[i] = cipher[i] ^ key[(i/4) % 3]` (byte-wise, same result). A line-by-line
IDA audit of that routine — control flow, data flow, call sites, suspicious
behaviour and what still requires verification — is in
`docs/analysis/sub_40FE30.md`. The output
starts with `1B 4C 75 61 51` — Lua **5.1** bytecode. Verified on all 3,008
`.lua` payloads: **3,008 / 3,008 parse as valid 5.1 chunks, zero failures.**

What that unlocks (see `docs/RETAIL-DATA.md`):

* 3,008 client scripts, source paths preserved (`…\resource\Major\Elsword_SwordMan.lua`),
  ~2.3k of them unit/stage/UI definitions;
* `INIT_SYSTEM` / `INIT_PHYSIC` / `INIT_COMPONENT` blocks — the real movement,
  gravity and MP numbers;
* per-state combat tables (`ESSI_COMBO_Z1`, `ATTACK_TIME0`, `DAMAGE_DATA`, …);
* `Enum.lua` (236 enum tables), `ComboTree.lua`, `DungeonData.lua`, `NPCTemplet.lua`,
  `Item.lua`, `NewSkillTemplet.lua`;
* 570 `.tet` texture atlases (`m_pTEX:AddRect("NAME", …)`) that pair with the
  `dlg_*` TGAs.

* No Windows host here, so there is no dynamic tracing. Constants that live in
  the shipped scripts (movement, gravity, jump, hit windows) are now **extracted**
  rather than tuned; values that only exist in compiled code (damage curves,
  AI weights) are still approximations and are listed in `docs/PARITY.md`.
* No mesh/rig import: `.x` is skinned DirectX 9 geometry; re-implementing a
  toon skinned-mesh renderer was out of scope, so the recreation draws vector
  skeletons instead.
* `.x`/`.y` mesh + animation import is still out of scope (§4 covers scripts, not geometry).
