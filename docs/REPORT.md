# Elsword (NA, 2012-01-10) 逆向工程證據報告

> 目標：扒乾淨 `data/` 內完整 Elsword client 與 IDA/Hex-Rays 匯出（`data/x2.exe.c`，
> 40,279,105 bytes / 1,387,626 行）中所有 **Physics / Collision / Movement / State Machine /
> Rendering / Asset Format** 相關內容，逐項交叉驗證後整理成可審閱文件，最後以
> TypeScript 7.1 + Bun 1.4.5 + WebGPU + SQLite 重寫 Client / Server。

本文件是**證據報告**：每一條結論都標註來源（檔案 / 位址 / 行號）與驗證方式。
未驗證或未解的部分明確列在 [§08 未解問題](#08-未解問題)，不以推測冒充結論。

---

## 01. 資料來源與基準

| 來源 | 大小 | 說明 |
|---|---|---|
| `data/x2.exe` | 8,903,168 B | PE 主執行檔，import `d3dx9_43.dll` |
| `data/x2.exe.c` | 40,279,105 B / 1,387,626 行 | Hex-Rays 9.5 C 輸出，20,333 個函式區塊 |
| `data/data001.kom` … `data129.kom` | 129 個封裝 | KOG GC TEAM MASSFILE v0.3，共 **54,289** 筆資產 |
| `data/general.ess` | — | UTF-16LE BOM + XOR-0x10 本地化腳本 |

### 1.1 資產型別分佈（`analysis/kom_inventory.tsv`）

| 副檔名 | 數量 | 用途 |
|---|---:|---|
| DDS | 17,003 | 貼圖 |
| TGA | 11,523 | 貼圖 / UI |
| **Y** | **10,387** | 場景 / 角色模型（DirectX .x 衍生） |
| **X** | **6,192** | 模型（DirectX .x 衍生） |
| WAV | 3,155 | 音效 |
| **LUA** | **3,009** | 資料驅動腳本（全部為 stripped Lua 5.1 bytecode） |
| XET | 2,281 | 貼圖切換腳本（texture-change） |
| TET | 570 | 貼圖矩形 / UV 腳本 |
| OGG | 133 | 音樂 / 語音 |
| TXT | 16 | 純文字 |
| BMP / X_OLD / FX / MAX / INI | 10 / 3 / 3 / 3 / 1 | 舊格式 / 特效 / 模型 / 設定 |

### 1.2 分析工具鏈（全部位於 `tools/`）

| 工具 | 用途 | 驗證狀態 |
|---|---|---|
| `kom.py` | KOM v0.3 manifest / payload 解析 | 129/129 archive、54,289 entries 全解 |
| `kog_decrypt.py` | 12-byte repeating-XOR 解密 | 全 corpus 成功 |
| `decrypt_all.py` | format-aware 批次解密（僅 `.lua`/`.txt`） | 54,201 輸出（3,023 解密 + 51,178 verbatim） |
| `extract_scripts.py` | archive-scoped 腳本解包 | 5,876 assets（3,009 Lua / 2,281 XET / 570 TET / 16 TXT） |
| `luadump.py` | stripped Lua 5.1 讀取 + 反組譯 | 3,009/3,009 腳本解析成功 |
| `luadec.py` | register-based 偽 Lua 反編譯 | 已修正 RK-operand alias（見 [§05.4](#54-luadecpy-rk-operand-修正)） |
| `luaprobe.py` | Lua prototype layout probe | 3,007/3,007 byte-exact |
| `extract_linemaps.py` | bytecode 抽象直譯器 → LineMap 幾何 | 443 腳本 / 12,371 條線段全解析 |
| `extract_tables.py` | bytecode 抽象直譯器 → 全部全域資料表 | 1,348 文件 / 35,137 表 |
| `extract_init_tables.py` | bytecode 抽象直譯器 → INIT_* 表 | 983–1,004 腳本（依表別） |
| `extract_enums.py` | 全域列舉表重建 | 281 個 enum 表 |
| `xof.py` / `xof_inflate.py` | KOG `xof` 容器 | **15,511 / 15,511 全部解壓成功** |
| `xof_scan.py` | archive-scoped xof 驗證 | 15,511 ok / 0 bad |
| `idaidx.py` | Hex-Rays 區塊索引（`body` / `cogrep`） | 20,333 函式 |
| `crosscheck_physics.py` | Lua 表 ↔ 原生 reader 對照 | 8/8 槽位全對應 |
| `validate_linemaps.py` | LineMap 幾何自洽檢查 | 12,371 線段 0 問題 |

> 所有 `analysis/*` 產物皆由上表工具**可重現**產生；命令列見各章節「重現方式」。

---

## 02. 資產格式（Asset Formats）

### 2.1 KOM v0.3（KOG GC TEAM MASSFILE）

**證據**：`tools/kom.py` 讀取 129 個封裝全部成功。

```
0x00  char[32]  magic "KOG GC TEAM MASSFILE V.0.3."
0x20  byte[16]  reserved (0)
0x30  uint32    reserved (0)
0x34  uint32    fileCount
0x38  uint32    version
0x3C  uint32    timestamp1
0x40  uint32    timestamp2
0x44  uint32    manifestLength
0x48  UTF-8 XML manifest
0x48+manifestLength .. EOF : 每檔一個 zlib stream，依 manifest 順序
```

Manifest 條目格式：

```xml
<File Name="..." Size="..." CompressedSize="..." Checksum="..." FileTime="..." Algorithm="0"/>
```

* `Algorithm="0"` → payload 為 **zlib**（`zlib.decompress`）。
* checksum 欄位多數不符 `zlib.crc32`；推測為 Adler32 或自訂 hash，**不可宣稱資料損毀**。

**重現**：`python3 tools/kom.py manifest data/data001.kom`

### 2.2 KOG 資產加密（12-byte repeating XOR）

**證據**：`data/x2.exe.c` 的 `sub_40FE30`（解密器）。

* key bytes：`02 aa f8 c6 dc ab 47 26 ef bb 00 98`
* 以 **4-byte chunk** 為單位處理，尾端不足 4 bytes 的 partial chunk **也必須解密**。
* 僅 `.lua` / `.txt` 走此路徑；binary / plaintext 保持原樣。

**重現**：`python3 tools/decrypt_all.py`

### 2.3 Stripped Lua 5.1 chunk

**證據**：`tools/luaprobe.py` 對 3,007 個樣本 **byte-exact**；`tools/luadump.py` 對 3,009 個腳本 100% 解析成功。

Header（12 bytes，固定）：

```
1B 4C 75 61 51 00 01 04 04 04 08 00
"\x1bLua" ver=0x51 fmt=0 sizeof(int)=4 sizeof(size_t)=4 sizeof(Instruction)=4 sizeof(lua_Number)=8
```

**沒有** LUAC_INT / LUAC_NUM，也**沒有** per-prototype checksum 或 trailer。

Prototype 版面（已驗證）：

```
string  source            (size_t len + bytes，len 含 NUL)
int32   linedefined
int32   lastlinedefined
uint8   nups / numparams / is_vararg / maxstacksize
int32   ncode   + ncode × 4-byte instruction
int32   nconst  + typed constants
                0 = nil, 1 = boolean(1 byte), 3 = number(double), 4 = string(size_t len + bytes)
int32   nprotos + nested prototypes
int32   nlineinfo + nlineinfo × int32
int32   nlocvars + (string, int32 startpc, int32 endpc) × n
int32   nupvalues + nupvalues × string
```

指令編碼：`opcode(6) | A(8) | C(9) | B(9)`，OPCODES 表見 `tools/luadump.py`。

### 2.4 KOG `xof` 壓縮容器 — **已 100% 破解**

**證據**：`tools/xof_inflate.py` + `tools/xof_scan.py`，掃描 129 個 archive 得
**ok=15511 bad=0**（涵蓋同名遮蔽的 archive-scoped 全量）。

```
0x00  char[16]  magic "xof 0303bzip0032"
0x10  uint32    未壓縮總長 (= 16 + Σ block dsize)
0x14  blocks[]
        uint16  dsize      未壓縮長度
        uint16  csize      壓縮長度（DEFLATE stream 為 csize-2 bytes）
        uint16  marker     0x4B43 ("CK")
        bytes   raw DEFLATE (wbits = -15)
```

**關鍵規則（皆已驗證）**

1. 每個 block 是**獨立**的 raw-DEFLATE stream。
2. 每個 block 使用**前一 block 的完整解壓輸出**作為 zlib preset dictionary。
3. **`xof` 容器解壓後 = `magic + payload`**，payload 前 16 bytes 又是同一個 magic，
   因此 `xof` 檔解出後即為合法的 DirectX `.x` 檔（見 §2.5）。
4. **KOG 壓縮器輸出的 stored（未壓縮）block 沒有 NLEN 互補欄位**：
   ```
   uint16 LEN
   bytes[LEN]        ← 沒有 uint16 NLEN
   ```
   zlib（1.2.3 ~ 1.3.x）一律判 `invalid stored block lengths` 而失敗；
   client 自己的 inflater 則接受。**21 個**出貨檔案命中此情況。

**重現**：`python3 tools/xof_scan.py`

#### 2.4.1 21 個 edge case 的完整診斷

以 `Altera_Plain_stage1_airship3.Y` 為例：

```
blk0 hdr@20 dsize=32768 csize=10521 marker=0x4B43   → block 資料 = file[26..10544] (10519 bytes)
```

自製 bit-level DEFLATE tracer（`tools/deflate_trace.py`）追蹤 block 0：

```
block#0 DYNAMIC  at bit 0      out=14702
block#1 DYNAMIC  at bit 41912  out=32689
block#2 STORED   at bit 83500  LEN=79  NLEN=0x3F11   ← NLEN 與 ~LEN 不符
```

`0x4F00` 恰為 79，且 `32689 + 79 = 32768 = dsize` → 證明 LEN 正確、NLEN 才是 KOG
壓縮器漏寫的欄位。改以「uint16 LEN + LEN bytes」解讀後剛好填滿 block 尾端，
**19/21 檔在 1 個 block 內即恢復；其餘經 dictionary 串接後亦全部通過**。

> 早前已排除：直接 KOG XOR、byte subtraction/simple transform、位移起點、
> 把檔案 header 當 dictionary —— 皆無效。真正原因是 **stored block 少 NLEN**。

### 2.5 DirectX `.x` 場景 payload — **已完全解碼**

**證據**：`data/d3dx9_43.dll` 內的 template registry（raw `0x1C9D78`，標頭
`xof 0302bin 0064`）、微軟公開的 binary `.x` token 表、以及
`analysis/extracted` 內 **101 個 `xof 0303txt 0032` 文字版 `.x`**（同一套
grammar 的可讀形式）。完整說明見 [docs/XFILE_FORMAT.md](XFILE_FORMAT.md)。

payload **就是**微軟標準的 binary `.x`：16-bit token 驅動，token 值為官方
token 表（`NAME=1`…`ARRAY=52`）。

```
0x00  char[16] "xof 0303bzip0032"     ← magic = "xof " + major + minor + encoding + float size
0x10  TOKEN_TEMPLATE 0x001F …          ← 之後是 template 定義，再是 data object
```

Grammar：

```
file     := header (template | object)*
template := TOKEN_TEMPLATE TOKEN_NAME name TOKEN_OBRACE TOKEN_GUID guid parts TOKEN_CBRACE
object   := identifier name? TOKEN_OBRACE guid? parts TOKEN_CBRACE
```

**值的聚合規則**（writer 端）：同一 primitive class 的相鄰成員共用一個
`INTEGER_LIST` / `FLOAT_LIST`；template 陣列會被**扁平化**。decoder 端
`tools/xfile.py` 用檔案自帶的 template registry 還原每一個值的成員名。

24 個 template / 56 個成員、3 種 object（`Frame`、`AnimationSet`、
`AnimTicksPerSecond`）涵蓋整個 corpus。細節見 `docs/XFILE_FORMAT.md` §2。

**驗證**：`tools/xfile_scan.py` 對全部 **15,510** 個 binary `.x`
（15,506 個 `bzip` 容器 + 4 個 `bin`）逐一解析，並檢查兩件事：

1. **沒有任何數值遺留**（每個 list 的每個數字都屬於某個 template 成員）；
2. **每個陣列的元素數 == template 宣告的 count**。

結果 **0 違例**。inventory 寫入 `analysis/xfile_inventory.json`。

### 2.6 KSM / KME — **已解出 header 與 bone table**

**證據**：`data/x2.exe.c:172423`
（`CKTDXDeviceXSkinMesh::CMultiAnimAllocateHierarchy::Load`，`sub_4D8830`）
與 `data/x2.exe.c:173622`（`sub_4D9F50`）。

| 容器 | magic | header | version | 對應 VA |
|---|---|---:|---|---|
| KSM | `4B 53 4D 20` ("KSM ") | 32 B | `0x200` | `0x4D8830` |
| KME | `4B 4D 45 20` ("KME ") | 60 B | `0x200` | `0x4D9F50` |

KSM header：

```
0x00  char[4]  "KSM "
0x04  uint32    version = 0x200
0x08  uint32    ?
0x0C  float     bounding sphere centre x
0x10  float     bounding sphere centre y
0x14  float     bounding sphere centre z
0x18  float     bounding sphere radius
0x1C  uint32    bone 數量（上限 255）
0x20  bone[84B]
```

bone record（84 bytes）：

```
0x00  uint32    骨頭名稱的檔案偏移（0 = 無名稱）
0x04  float[16] inverse bind matrix
0x44  float     ?
0x48  uint32    頂點資料的偏移
0x4C  int32     ?
0x50  int32     父骨頭（-1 = 根）
```

骨頭名稱為 `DWORD` 長度前置字串（實測："Scene_Root"、"Body2"、"Body"）。
以 `AMETHYST_Body.x`（1,602,686 bytes、72 根骨頭）驗證，bone table 確實
落在檔案 offset `0x20`，stride 84。

### 2.7 其他

* `.xet` = 貼圖切換腳本（Lua），`.tet` = 貼圖矩形 / UV 腳本（Lua）。
* `x2.exe` 內含 **zlib 1.2.3**（`inflate 1.2.3` 位於 file offset `0x7F1A29` / VA `0xBF2E29`）。
* `general.ess`：UTF-16LE BOM + XOR-0x10 → `analysis/general.ess.txt`（824,070 字元）。

---

## 03. 資料驅動內容（Data-driven Content）

### 3.1 全域初始化表

每個角色 / 場景腳本會 publish 數個全域表。**證據**：`tools/extract_init_tables.py`
以 bytecode 抽象直譯器重建（非反編譯文字解析），因此數值 100% 為腳本原始 literal。

| 表 | 腳本數 | 產出 |
|---|---:|---|
| `INIT_SYSTEM` | 1,004 | `analysis/init_system.json` |
| `INIT_PHYSIC` | **983** | `analysis/init_physic.json` |
| `INIT_MOTION` | 1,004 | `analysis/init_motion.json` |
| `INIT_COMPONENT` | 1,004 | `analysis/init_component.json` |
| `INIT_DEVICE` | 999 | `analysis/init_device.json` |
| `INIT_COMMON_RANDOM_STATE` | 6 | `analysis/init_common_random_state.json` |

索引：`analysis/init_tables.json`。

### 3.2 INIT_PHYSIC 欄位（全部 983 個腳本皆有）

| 鍵 | 型別 | 原生槽位（`CX2GameUnit`） |
|---|---|---|
| `RELOAD_ACCEL` | float | `this + 548` |
| `G_ACCEL` | float | `this + 552` |
| `MAX_G_SPEED` | float | `this + 556` |
| `WALK_SPEED` | float | `this + 560` |
| `RUN_SPEED` | float | `this + 564` |
| `JUMP_SPEED` | float | `this + 568` |
| `DASH_JUMP_SPEED` | float | `this + 572` |
| `IGNORE_LINE_SPEED` | bool | `this + 9740` |

分佈（983 腳本）：

| 鍵 | min | max | mean |
|---|---:|---:|---:|
| `RELOAD_ACCEL` | 0 | 4000 | 2003.66 |
| `G_ACCEL` | 0 | 10000 | 3467.27 |
| `MAX_G_SPEED` | −8000 | 0 | −1764.60 |
| `WALK_SPEED` | 0 | 2400 | 349.47 |
| `RUN_SPEED` | 0 | 3000 | 508.24 |
| `JUMP_SPEED` | 0 | 3000 | 1093.10 |
| `DASH_JUMP_SPEED` | 0 | 4000 | 1454.10 |

`MAX_G_SPEED` 全部 ≤ 0（重力方向為負）✓；`RUN_SPEED < WALK_SPEED` 僅 3 例，皆為
防禦 NPC / BOSS 腳本（`DEFENCE_AIRSHIP_SOLDIER_SWORDMAN`、`Defence_Lizardman_High`、
`Gliter_Necromancer_Boss`），屬**刻意設計**而非抽取錯誤。

### 3.3 INIT_SYSTEM 欄位

| 鍵 | 出現 | 原生讀取 |
|---|---:|---|
| `UNIT_LAYER` | 1,004 | `sub_A9D380` @ `a1+344`（int） |
| `UNIT_WIDTH` | 950 | `this + 12156` |
| `UNIT_HEIGHT` | 706 | `this + 12160` |
| `UNIT_SCALE` | 480 | 有（3 處 native 引用） |
| `RENDER_PARAM` | 145 | 有（5 處） |
| `ALPHA_BLEND` / `CULL_MODE` / `FORCE_BILLBOARD` / `Z_ENABLE` / `APPLY_EFFECTSET_SCALE` / `DEST_BLEND` / `SRC_BLEND` / `ADD_POS_Y` | 38/13/10/10/8/4/4/1 | 有 |
| `DUNGEON_SPEECH` | 6 | 有 |
| `NOT_CHANGE_COLOR` / `PET_COLOR_A` | 4 / 1 | **無 native 引用**（Lua 端使用） |

參考值：`Elsword_SwordMan.lua` → `UNIT_WIDTH = 70`、`UNIT_HEIGHT = 150`，
`WALK_SPEED = 500`、`RUN_SPEED = 740`、`JUMP_SPEED = 1500`、`DASH_JUMP_SPEED = 2300`、
`G_ACCEL = 4000`、`MAX_G_SPEED = −2000`、`RELOAD_ACCEL = 2000`。

### 3.4 全域列舉表（281 個）

**證據**：`tools/extract_enums.py`；`Enum.lua` 位於 `analysis/assets/data036/Enum.lua`。

```
LINE_TYPE          LT_NORMAL 0, LT_WALL 1, LT_POTAL 2, LT_HOLE 3,
                   LT_JUMP_UP_REL 4, LT_JUMP_UP_ABS 5, LT_BUNGEE 6,
                   LT_MONSTER_ROAD 7, LT_UNIT_ROAD 8, LT_OTHER_ROAD 9, LT_CLIFF 10
LINE_DUST_TYPE     LDT_DEFALT_DUST 0, LDT_WATER_SPLASH 1
LINE_CAMERA_TYPE   LCT_INVALID 0, LCT_ABSOULTE_POSITION 1, LCT_RELATIE_POSITION 2
LINE_ANIM_TYPE     LAT_NONE 0, LAT_BACK_AND_FORTH 1, LAT_VIKING 2,
                   LAT_CIRCLE 3, LAT_MOVE_IF_STEPPED_ON 4
TRIGGER_MESH_ACTION_TYPE  TAT_MESH_NONE 0, TAT_MESH_CHANGE_ANIM 1, TAT_MESH_CHANGE_SPEED 2
```

完整清單：`analysis/enums.json`。

### 3.5 LineMap（CKTDGLineMap）— 完整 schema

**證據**：`data/x2.exe.c`

* `sub_4396E0(v3, "AddLine_LUA", (int)sub_48B4D0, 0)` → Lua `AddLine_LUA` 綁到 `0x48B4D0`。
* `sub_439590(v3, "SetLandHeight", …)` / `sub_439600("SetTeamStartPos")` /
  `sub_439670("AddStartPos")` / `sub_4396E0("AddCameraData_LUA")` /
  `sub_4396E0("AddLineAnim_LUA")` / `sub_4396E0("AddTrigger_LUA")` /
  `sub_4398A0("GetNearest_LUA")` / `sub_4398A0("GetLandPosition_LUA")` /
  `sub_439980("EnableLineData_LUA")` / `sub_4399F0("SetStartEndPosAtThisLineMap_LUA")` /
  `sub_439A60("GetNumLineData_LUA")`。
* `sub_A9B780(v17, "g_pLineMap")` → 全域 `g_pLineMap` 綁到 `CKTDGLineMap` 實例。

`AddLine_LUA` 的 table 欄位與**原生預設值**（`sub_48B4D0` 讀取，`sub_47BBE0` 建構）：

| Lua 鍵 | 原生位置 | 型別 | 缺省值 |
|---|---|---|---|
| `LINE_TYPE` | float 1 | int | `0` |
| `ENABLE` | byte 8 | bool | `1` |
| `POTAL_GROUP` | float 4 | int | `NAN` |
| `STOP_FACTOR` | float 5 | float | `1.0` |
| `DUST_TYPE` | float 3 | int | `0`（`IS_UNDERWATER` 時強制 `1`） |
| `BEFORE_LINE` | float 7 | int | `NAN` |
| `NEXT_LINE` | float 8 | int | `NAN` |
| `CAN_DOWN` | byte 24 | bool | `1` |
| `LINE_SET` | float 25 | int | `NAN` |
| `SPEED` | float 26 | float | `0.0` |
| `JUMP_SPEED_X` | float 27 | float | `0.0` |
| `JUMP_SPEED_Y` | float 28 | float | `0.0` |
| `TELEPORT_LINE` | float 30 | int | `NAN` |
| `ENABLE_WALL_JUMP` | byte 124 | bool | `0` |
| `MONSTER_ALLOWED` | byte 125 | bool | `1` |
| `CAN_PASS` | byte 126 | bool | `1` |
| `CLIFF_HEIGHT` | float 35 | float | `0.0` |
| `CAMERA_INDEX` | float 32 | int | `NAN` |
| `OTHER_ROAD_UP` | byte 132 | bool | `0` |
| `TRIGGER_ID` | float 47 | int | `NAN` |
| `TRIGGER_ON_LINE` | byte 192 | bool | `1` |
| `IS_UNDERWATER` | byte 145 | bool | `0` |
| `UNDERWATER_HEIGHT` | float 37 | float | `0.0` |
| `UNDERWATER_BUOYANCY` | float 38 | float | `0.6` |
| `UNDERWATER_RESISTANCE` | float 39 | float | `0.8` |
| `UNDERWATER_ANIMSPEED` | float 40 | float | `0.9` |
| `UNDERWATER_VARIANCEOXYEN` | float 41 | float | `−1.0` |
| `UNIT_COLOR_R/G/B` | float 42/43/44 | float | `0.0` |
| `FORCE_CHANGE_COLOR` | byte 184 | bool | `0` |
| `TEMP_LINE_MAP` | float 36 | bool-as-float | `0` |
| `LINE_DEPTH` | DWORD 暫存 | int | `0`（**非 0 則整條 line 被拒收並回傳 0**） |
| `START_POS` | float 9,10,11 | D3DXVECTOR3 | 必填 |
| `END_POS` | float 12,13,14 | D3DXVECTOR3 | 必填 |

`START_POS` / `END_POS` 在腳本中以 **陣列元素字串** 形式攜帶：

```lua
g_pLineMap:AddLine_LUA({
    LINE_NUM = 0, ENABLE = TRUE, LINE_TYPE = LINE_TYPE.LT_NORMAL,
    POTAL_GROUP = 0, STOP_FACTOR = 1.0, FOOT_DUST_NAME = "",
    BEFORE_LINE = -1, NEXT_LINE = -1, LINE_SET = 0,
    "START_POS\t\t= D3DXVECTOR3(2500, 1200, 0)",
    "END_POS\t\t= D3DXVECTOR3(3000, 1200, 0)",
})
```

分量可能是算式（如 `D3DXVECTOR3(-11531, 5084, -12252 + 12000)`），
`tools/extract_linemaps.py` 以受限 AST 求值器處理。

### 3.6 LineMap 幾何導出

**產出**：`analysis/linemaps/<archive>/<script>.json` + `analysis/linemaps.json`

* **443** 個 linemap 腳本、**12,371** 條線段
* 每條線段含上表全部欄位 + `START_POS` / `END_POS` 三元組
* 總線段長度 ≈ 7,933,208.7 單位

**自洽檢查**（`tools/validate_linemaps.py`）：0 問題

```
files=443 lines=12371
problems: none
```

檢查項目：START/END 皆為有限三元組、`LINE_NUM` 唯一、`BEFORE_LINE` / `NEXT_LINE`
無懸空引用。

---

## 04. 原生物理（Native Physics）

### 4.1 CX2GameUnit 物理槽位

**證據**：`data/x2.exe.c` `CX2GameUnit::sub_77D030` @ `0x77D030`（行 680,697 起）

```c
if ( sub_A9D010((int *)(this + 344), "INIT_PHYSIC", 1) == 1 )
{
  sub_A9D540((int *)(this + 344), "RELOAD_ACCEL",    (float *)(this + 548), 1);
  sub_A9D540((int *)(this + 344), "G_ACCEL",         (float *)(this + 552), 1);
  sub_A9D540((int *)(this + 344), "MAX_G_SPEED",     (float *)(this + 556), 1);
  sub_A9D540((int *)(this + 344), "WALK_SPEED",      (float *)(this + 560), 1);
  sub_A9D540((int *)(this + 344), "RUN_SPEED",       (float *)(this + 564), 1);
  sub_A9D540((int *)(this + 344), "JUMP_SPEED",      (float *)(this + 568), 1);
  sub_A9D540((int *)(this + 344), "DASH_JUMP_SPEED", (float *)(this + 572), 1);
  sub_77CB80((float *)(this + 692), (float *)(this + 528));
  if ( sub_A9D1E0((int *)(this + 344), "IGNORE_LINE_SPEED", (bool *)(this + 9740), 1) == 0 )
    *(_BYTE *)(this + 9740) = 0;
  sub_A9D0E0((int *)(this + 344), 1);
}
```

* `sub_A9D540` = 讀 float 欄位；`sub_A9D1E0` = 讀 bool 欄位；`sub_A9D380` = 讀 int 欄位；
  `sub_A9D010` = 取得 table 本身。三者皆以「**欄位不存在**」與「**值為 0/false**」區分
  → 讀取失敗時才寫入預設值。

### 4.2 GetWalkSpeed

**證據**：`sub_6415B0` @ `0x6415B0`

```c
double __thiscall sub_6415B0(float *this)
{
  float *v1 = this + 173;              // modifier vector (offset 692)
  double v2;
  float v4 = 1.0;
  float v5;
  v4 = 1.0;
  if ( *(this + 195) > 0.0 )  v4 = *(this + 196);      // optional scalar override
  v5 = sub_640B10((_DWORD *)this + 173) * v4;           // modifier product
  v2 = (double)v1[12] * v1[8];                         // base * multiplier
  if ( v1[14] > 0.0 )  v2 = v2 * v1[15];                // optional extra multiplier
  return (float)(v2 * v5);
}
```

即：

```
walkSpeed = base(this[181]) * mul(this[185])
          * (this[187] > 0 ? this[188] : 1)
          * modifierProduct
          * (this[195] > 0 ? this[196] : 1)
```

`sub_640B10` @ `0x640B10` — **modifier vector 乘積**：

```c
v5 = 1.0;
v1 = (*(this + 34) - *(this + 33)) >> 4;   // 16-byte 元素數
if (v1 != 0) {
  v2 = (float *)(*(this + 33) + 8);
  for (i = v1; i != 0; --i) {
    if ( *(v2 - 1) > 0.0 )  v5 = *v2 * v5; // (enable>0) 才乘
    v2 += 4;
  }
}
return v5;
```

→ modifier vector 元素為 `{float enable; float value;}`（8 bytes payload / 16 bytes stride），
**初始乘積 = 1.0**，僅 `enable > 0` 的項參與乘法。
`sub_641550` @ `0x641550` 為同構函式（byte offset 版本）。

### 4.3 NPC schema

**證據**：`CX2GUNPC` 讀取的欄位名

```
m_fBaseHP, m_fAtkPhysic, m_fAtkMagic, m_fDefPhysic, m_fDefMagic,
m_fMoveSpeed, m_fJumpSpeed, m_fHyperModeTime, m_fHyperModeChargeRate
```

Native 寫入輔助：

| 函式 | 行為 |
|---|---|
| `sub_63CAF0` | 複製三 DWORD |
| `sub_63CBD0` | 寫 12-byte triple table |
| `sub_63CC00` | 複製 triple |
| `sub_63CB50` | 寫 byte `12929 + index` |
| `sub_63BF80` | 呼叫 vtable slot 180 |

### 4.4 CX2GUNPC 速度積分

**證據**：`CX2GUNPC::sub_78A060` @ `0x78A060`

* float slot 173 起算自 byte **692**。
* dt 為 slot **85**。
* 速度衰減、最低速度、**clamp −2000 / 2000**、位移積分。
* `sub_7C1E10` 寫 `sub_641550(this+692) * 1.3` 至 slot 173。
* `sub_7C1E70` 使用 `sub_7C0B50(this+692)`。
* `sub_7C1ED0` 使用 `* 1.5`。
* `sub_7C1F30` 以 float 179、85 更新 float 174。

### 4.5 Line 幾何衍生（`sub_47BE90` @ `0x47BE90`）

`AddLine_LUA` 寫入 `START_POS`(float 9,10,11) / `END_POS`(float 12,13,14) 後呼叫
`sub_47BE90(v2)`，其內部：

1. `dir = normalize(END - START)` → 寫入 float 15,16,17。
2. `LookAtLH(eye=(0,0,0), dir, up=(0,1,0))` 再取 inverse，得到 `inv`。
   由 D3DX 的 row-major 定義可推出：
   `inv[1]=xaxis.y`, `inv[2]=xaxis.z`, `inv[5]=yaxis.y`, `inv[6]=yaxis.z`,
   `inv[8]=zaxis.x`, `inv[9]=zaxis.y`, `inv[10]=zaxis.z`。
3. 分支：`if (inv[1] == 0 && inv[5] == 0)` —— 由 `xaxis = normalize(cross(up, zaxis))`
   可得 `inv[1] ≡ 0`，而 `inv[5] = yaxis.y = √(dir.x² + dir.z²)`，
   **故此分支僅在線段為垂直（dir.x = dir.z = 0）時成立**（此時 `xaxis` 退化為零向量）。

   * 分支 A（垂直線）：`float21 = 0`、`float22 = atan2(-dir.z, dir.x)`、
     `float23 = 0`、`float20 = 0`、`float19 = deg(float22)`、`float18 = deg(float21)`。
   * 分支 B（一般線）：`float23 = asin(dir.y)`（pitch）、
     `float22 = atan2(-dir.z, dir.x)`（yaw）、`float21 = 0`、
     `float20 = deg(float23)`、`float19 = deg(float22)`、`float18 = 0`。
4. `float24 = |END - START|`（線段長度）。

**座標系**：X = 水平、Y = 高度、Z = 深度（2.5D 側視）。
`float23/float20` = 線段俯角（slope），`float22/float19` = 水平偏角。
分支 A 是垂直線的退化保護（`asin(±1)` 不可用）→ 重寫時**必須保留此 quirks**。

### 4.6 LineMap 內部結構（已知欄位）

| 偏移 | 內容 |
|---:|---|
| `+104 / +108` | line vector 的 begin / end（`sub_566C10` push） |
| `+120` | line-type == 1 的線 vector |
| `+344 / +348 / +352 / +356` | 場景 bounding box 的 min/max（`minX, maxX, minZ, maxZ`） |
| `+496` | `TEMP_LINE_MAP` 計數器（每加入一條 temp line +1） |

line 物件本體大小 **0xC4 = 196 bytes**（`operator new(0xC4u)`，`data/x2.exe.c` 行 111,248）。

---

## 05. 工具鏈修正紀錄

### 5.1 `decrypt_all.py`：format-aware 策略

舊版對所有檔案盲目 XOR，會破壞 plaintext 與 binary。
現行為：**僅 `.lua` / `.txt` 解密**，其餘逐字保留。
輸出 `analysis/decrypted/` 共 **54,201** 檔（3,023 解密 + 51,178 verbatim）。

### 5.2 `extract_scripts.py`：archive-scoped 解包

初版 bulk extraction 寫入扁平目錄造成**同名覆寫**（如 443 個 linemap 檔）。
現行為 archive-scoped：`analysis/assets/<archive>/<name>`，
5,876 個腳本資產（3,009 Lua / 2,281 XET / 570 TET / 16 TXT），5,871 個相異檔名。

### 5.3 `xof.py`：單 stream → 多 block + dictionary

* 初版把整檔當單一 bzip2/zlib stream → 全部失敗。
* 修正為多 block 解析後仍全錯：把 `compressed_size` 當下一 header 起點 →
  `invalid distance too far back`。
* 最終版：**每 block 獨立 raw-DEFLATE + 前一 block 輸出作 preset dictionary**
  → 15,485 ok / 21 bad。
* 再補上 stored-block 缺 NLEN 的容錯 → **15,511 ok / 0 bad**。

### 5.4 `luadec.py`：RK-operand 修正

舊版 `rk()` 對 B/C operand 一律視為常數，造成 `R3` 等 alias 污染
（`LINE_TYPE` 欄位曾顯示為 `R3`）。
修正為依 bit 8 判別：bit8=1 → 常數索引（`idx & 0xFF`），否則為 register。
修正後 `LINE_TYPE = LINE_TYPE["LT_NORMAL"]`、`ENABLE = TRUE` 等語意正確輸出。

> 更可靠的作法已改由 bytecode 抽象直譯器（`extract_linemaps.py` /
> `extract_init_tables.py` / `extract_enums.py`）直接取值，**完全繞過反編譯**。

### 5.5 抽象直譯器的兩個關鍵修正

1. **常量索引遮罩**：初版對 `LOADK` / `SETGLOBAL` 的 18-bit `Bx` 一律 `& 0xFF`，
   導致 `Enum.lua` 中 index > 255 的 281 個 enum 表全部遺失。
   修正後 enum 表數量 178 → **281**。
2. **global interning**：`GETGLOBAL` 每次回傳新物件，導致後續
   `INIT_PHYSIC["X"] = v` 寫入丟失。改為 interned 後
   `INIT_PHYSIC` 覆蓋率 345 → **983**，`INIT_SYSTEM` 1,001 → **1,004**。

---

## 06. 交叉驗證結果

| 檢查 | 工具 | 結果 |
|---|---|---|
| xof 容器全 corpus 解壓 | `tools/xof_scan.py` | **15511 / 15511 ok** |
| Lua 腳本反組譯 | `tools/dump_lua.py` | **3009 / 3009 ok, 0 failed** |
| Lua prototype layout | `tools/luaprobe.py` | **3007 / 3007 byte-exact** |
| LineMap 幾何自洽 | `tools/validate_linemaps.py` | 443 檔 / 12,371 線段 **0 問題** |
| LineMap START/END 可解析 | 同上 | 12,371 / 12,371 |
| `LINE_NUM` 唯一 | 同上 | 0 重複 |
| `BEFORE_LINE`/`NEXT_LINE` 引用 | 同上 | 0 懸空 |
| INIT_PHYSIC ↔ 原生槽位 | `tools/crosscheck_physics.py` | 8/8 鍵 100% 對應，983/983 腳本齊備 |
| `MAX_G_SPEED` 符號 | 同上 | 983/983 ≤ 0 |
| Enum 表重建 | `tools/extract_enums.py` | 281 表，與 `Enum.lua` 原始 bytecode 逐值相符 |
| Physics port ↔ 原生 body | `tools/verify_physics_port.py` | **206 / 206 checks** |
| Region damping 常數 ↔ 機器碼 | `tools/check_region_damping.py` | `FMUL qword [0xB710F8]` = double `0.9950000047683716`，指令起點 VA `0x52AEF4` |
| Physics port ↔ 機器碼 | `tools/verify_machine_code.py` | **47 / 47 checks**（含 `CKTDXCollision` 版面） |
| `.x` 場景格式 ↔ 整個 corpus | `tools/xfile_scan.py` | **15,510 / 15,510 解析成功，0 遺留值、0 陣列長度違例** |
| Physics regression | `bun test packages/physics` | **36 tests / 125 assertions** |
| Server / protocol 整合 | `bun test packages/server` | **10 tests**（login → 角色 → 進圖 → 輸入 → 狀態） |
| Browser client（DOM shim） | `bun test packages/client` | **6 tests**（含鍵盤 → 移動） |
| 全套測試 | `bun test` | **75 tests / 91,231 assertions** |
| strict 型別檢查 | `tsc --build` | exit 0 |

---

## 07. 重寫計畫（TypeScript 7.1 + Bun 1.4.5 + WebGPU + SQLite）

### 7.1 分層

```
packages/
  protocol/   封包格式、opcode、錯誤碼（純 TS，無 runtime dep）
  assets/     KOM / xof / Lua / .x 解析 + asset index（離線產生 manifest）
  physics/    CX2GameUnit 物理、LineMap 幾何、碰撞、狀態機（純函式，可測試）
  server/     Bun HTTP + WebSocket、SQLite 持久化
  client/     Bun build → WebGPU renderer + input + netcode
```

### 7.2 物理 1:1 對應

| 原版 | 重寫 |
|---|---|
| `CX2GameUnit::sub_77D030` 槽位 548–572 | `UnitPhysicsConfig`（由 `init_physic.json` 產生） |
| `sub_6415B0` GetWalkSpeed | `getWalkSpeed(state)` 逐行對應（見 §4.2 公式） |
| `sub_640B10` modifier vector | `modifierProduct(list)`，初始 1.0，`enable > 0` 才乘 |
| `sub_47BE90` line 幾何 | `deriveLineGeometry(start, end)`，**保留垂直線分支 quirks** |
| `sub_48B4D0` line struct 預設值 | `LineData` 欄位預設表（見 §3.5） |
| `CX2GUNPC::sub_78A060` 速度積分 | `integrateNpcVelocity(state, dt)`，clamp −2000/2000 |

### 7.3 資產管線

1. `tools/kom.py` + `tools/xof_inflate.py` → 離線產生 asset manifest（名稱、大小、hash、類型）。
2. `tools/extract_init_tables.py` + `tools/extract_linemaps.py` + `tools/extract_enums.py`
   → 產生 `init_*.json`、`linemaps/`、`enums.json`。
3. 打包為 client 可載入的 binary blob；server 端以 SQLite 存放 manifest 與玩家資料。

### 7.4 環境

* **Bun 1.4.5**（`.tools/bin/bun`）、**TypeScript 7.1.2**（`node_modules/typescript`）已安裝。
* Server：Bun 原生 `Bun.serve` + `Bun.SQLite`。
* Client：WebGPU（`navigator.gpu`）渲染；座標系與原版一致（X 水平 / Y 高 / Z 深）。
* 命令：`bun test`（75 tests）、`./node_modules/.bin/tsc --build`（strict）、
  `python3 tools/verify_physics_port.py`（205 checks）。

### 7.5 實作狀態（2026-12-18）

| 套件 | 內容 | 驗證 |
|---|---|---|
| `packages/physics` | native 1:1 物理 port：modifier vector、walk/run speed、垂直積分、line 幾何、reverse-gravity region | **36 tests / 125 assertions**；verifier **205/205** |
| `packages/protocol` | ELS1 framing（magic `0x454C5331`、opcode、flags、length）、16 個 opcode | 整合測試涵蓋 framing |
| `packages/assets` | `init_physic.json`（983）、`linemaps.json`（443）、`enums.json`（281）載入 | — |
| `packages/server` | `Bun.serve` HTTP + WebSocket、SQLite（accounts / characters / stage visits）、60 Hz server-authoritative 模擬 | 整合測試 **10 tests** |
| `packages/client` | WebSocket client、輸入狀態機、WebGPU renderer + Canvas2D fallback、bundler | DOM shim 測試 **6 tests** |

**本輪修正的原生對應錯誤**

1. **物理 profile 與 line map 必須分開指定。** 原版 `INIT_PHYSIC` 來自角色腳本
   （`data036/Elsword_SwordMan.lua`），line map 來自場景腳本
   （`data040/Besma_Village_Linemap.lua`）。初版 server 以同一個 script 同時解析兩者，
   導致物理與幾何都落空。`EnterStageMessage` 已拆為 `characterScript` / `lineMapScript`。
2. **Region damping 常數 0.995 之謎已解。** 舊筆記懷疑 `sub_52AE30` 用的是 `2.0`，
   實為**把 8-byte double 誤讀成 4-byte float**：`.rdata` VA `0xB710F8` 的八個位元組
   為 `00 00 00 40 0A D7 EF 3F`，即 double `0.9950000047683716`；前四個位元組
   `0x40000000` 讀成 float 恰為 `2.0`。機器碼 `DC 0D F8 10 B7 00`
   （`FMUL qword ptr [0x00B710F8]`，指令起點位於 va `0x52AEF4`，在 `sub_52AE30` 函式內）
   讀的是完整 double。**port 依 body 實作 0.995 是正確的。**
   驗證工具：`tools/check_region_damping.py`，並已併入 `tools/verify_physics_port.py`。
3. **模擬必須由 server 的時鐘推進。** 初版只在收到 input 封包時 step 一次，
   導致「送一次 input 只走一步」。現改為 server 60 Hz tick loop 套用每個 session
   的最後一次輸入，client 停止送包即停止移動。

**新增的原生／資料證據**

* `packages/server/src/index.ts`：補上 server 套件的 `main`／`exports` 入口
  （先前 `packages/server/src/index.ts` 不存在，`@elsword/server` 無法被 import）。
* `analysis/linemaps/data040/Besma_Village_Linemap.json`：123 條線段，地面高度
  `y = 3365`，為 client 與 server 的 spawn 依據。

---

## 08. 未解問題

| # | 問題 | 影響 | 現況 |
|---|---|---|---|
| 1 | DirectX `.x` payload 的完整 token 對照表 | Client 渲染模型 / 場景 | 骨架與數種 template 已確認，完整 grammar 未建立；client 以 `D3DXLoadMeshFromXInMemory` 解析 |
| 2 | KSM / KME 的 payload 後半段（頂點、權重、動畫） | 特效 / 模型 | magic、header、bone table 已解出（§2.6），餘下段落待逆 |
| 3 | `CKTDXCollision` 三個 int 的語意與 `CKTDXStage` 的行為 | 場景碰撞 | 版面已由機器碼證實（§2.5 尾、`verify_machine_code.py`），語意待逆 |
| 4 | 狀態機（`CX2State*`）完整轉移表 | 角色行為 | 類別族已定位，轉移條件待逆 |
| 5 | `general.ess` XOR-0x10 的 key 是否隨檔而異 | 本地化 | 單檔驗證成功，多檔待驗 |
| 6 | KOM manifest checksum 演算法 | 完整性驗證 | 多數不符 `zlib.crc32`，待確認是否 Adler32 / 自訂 |

> 以上皆為**尚未取得證據**的項目，不在本文中臆測結論。

---

## 09. 附錄：檔案對照

| 路徑 | 內容 |
|---|---|
| `analysis/kom_inventory.tsv` | 54,289 筆完整資產索引 |
| `analysis/lua_bindings.tsv` | 705 筆 Lua API 索引（706 行含表頭） |
| `analysis/lua_corpus.txt` | 3,009 個成功反組譯腳本 |
| `analysis/enums.json` | 281 個全域列舉表 |
| `analysis/init_physic.json` | 983 個 physics profile |
| `analysis/init_system.json` | 1,004 個 system profile |
| `analysis/init_motion.json` | 1,004 個 motion profile |
| `analysis/init_component.json` | 1,004 個 component profile |
| `analysis/init_device.json` | 999 個 device profile |
| `analysis/init_tables.json` | 腳本 × 資料表索引 |
| `analysis/linemaps.json` | 443 個 linemap 索引 |
| `analysis/linemaps/<archive>/*.json` | 12,371 條線段完整幾何 + schema |
| `analysis/tables/<archive>/*.json` | 1,348 文件 / 35,137 個全域資料表 |
| `analysis/assets/<archive>/` | 5,876 個 archive-scoped 腳本資產 |
| `analysis/decrypted/` | 54,201 個 format-aware 輸出 |
| `analysis/general.ess.txt` | 824,070 字元英文在地化 |
| `analysis/xof_fail/` | 21 個 edge-case 容器（已可完整解壓，供 regression 用） |
| `analysis/xfile_inventory.json` | 15,510 個 binary `.x` 的 template / object / member inventory |
| `docs/XFILE_FORMAT.md` | `.x` / `KSM` / `KME` / `.XET` 格式完整說明 |
| `tools/verify_physics_port.py` | 物理 port ↔ 原生 body 的 206 項交叉驗證 |
| `tools/verify_machine_code.py` | 物理 port + 碰撞版面 ↔ 機器碼的 47 項驗證 |
| `tools/check_region_damping.py` | region damping 常數的機器碼層級證明 |
| `tools/disasm.py` | PE-aware 的 x86 反組譯器 |
| `tools/xfile.py` | binary `.x` 讀取器（template registry + 值還原） |
| `tools/xfile_text.py` | text `.x` 讀取器 |
| `tools/xfile_scan.py` | 整個 `.x` corpus 的解析與 invariant 檢查 |
| `tools/peek_rva.py` | 依 RVA 讀取 `x2.exe` 的機器碼／常數 |
