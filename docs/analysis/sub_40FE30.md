# 反編譯分析：`sub_40FE30`（Lua 腳本解密器）

> 分析對象：`data/x2.exe.c`（IDA Pro / Hex-Rays 輸出，1,387,626 行）中的
> `0x0040FE30 sub_40FE30`，檔案行 15317–15415，共 99 行。
> 標籤規則：**Confirmed** = 程式碼可直接證實；**Inferred** = 依程式碼結構推論；
> **Unknown** = 資訊不足；**Requires Verification** = 需其它函式／呼叫端才能確認。
> 行號皆指 `data/x2.exe.c`；位址指 `//----- (0040FE30)` 標註的虛擬位址。

---

## 0. 分析範圍與方法

| 項目 | 內容 |
| --- | --- |
| 主要函式 | `0x0040FE30` `sub_40FE30`（行 15317–15415） |
| 直接依賴 | `sub_40EF30`（0x40EF30，行 14562–14589）、`sub_409CE0`（0x409CE0，行 9994–10060+）、`sub_4012C0`／`sub_405B50`／`sub_408190`（字串與 vector 內部） |
| 呼叫者 | `sub_467CF0`（0x467CF0，行 83664–83821，於行 83768 呼叫）、`sub_4178D0`（行 20655）、`sub_49CF40`（行 125552） |
| 呼叫者再上一層 | `sub_466870`（0x466870，行 82626–82644）→ `sub_A9CC80`（真正的 Lua 編譯） |
| 未納入本分析 | 其餘 16,6xx 個函式（不在本次「提供的程式碼」範圍內；見 §8） |

**這是什麼（Confirmed）**：一個把「零售客戶端腳本緩衝區」還原成 Lua 5.1 bytecode 的
XOR 還原函式。金鑰硬編碼於函式內，透過 `sub_40EF30` 逐個推入一個 `std::vector<unsigned int>`
（3 個元素），再以每個 dword 為單位、依序循環使用。

---

## 1. Function Overview

### Function Name
`sub_40FE30`（無符號名稱；IDA 未自動命名，字串與結構顯示它與 `sub_467CF0` 的腳本載入流程綁定）。
**Inferred**：原始 C++ 可能是某個 `CX2ScriptManager`/`KGCMassFile` 底下的 static 方法
（因 `__cdecl` 且無 `this`），但無 RTTI／符號可證。

### Function Address
`0x0040FE30`（`//----- (0040FE30)`，行 15317）。函式大小：行 15318–15415，無巢狀 `//-----` 標記，
即直到行 15415 的 `}` 為止。

### Function Prototype（Confirmed，IDA 推導）
```c
void *__cdecl sub_40FE30(_DWORD *a1, size_t a2);
```

### Parameters
| 參數 | 型別 | 意義（依程式碼） | 信心 |
| --- | --- | --- | --- |
| `a1` | `_DWORD *` | 輸入緩衝區位址；若為 `nullptr` 直接回傳 `nullptr`（行 15354、15402–15414） | Confirmed |
| `a2` | `size_t` | 輸入位元組長度；用於決定 dword 數量 `a2>>2` 與餘數 `a2%4`（行 15361、15367–15368） | Confirmed |

### Function Purpose
把 `a1[0..ceil(a2/4))` 逐 dword 與 `{0xC6F8AA02, 0x2647ABDC, 0x9800BBEF}` 依 `i%3` 循環 XOR，
串接成一個 `std::string`，再複製到新配置的 `new char[a2+1]` 並以 `\0` 結尾後回傳。
**Confirmed**（行 15344–15349 金鑰、15359/15378 XOR、15383–15388 配置與複製、15384 `memset`）。

### Return Value
| 情況 | 回傳 | 證據 |
| --- | --- | --- |
| `a1 == nullptr` | `nullptr` | 行 15413 |
| 正常 | `new char[a2+1]`，內容為還原後位元組，最後一 byte 為 `0` | 行 15383–15388、15400 |
| `a2 == 0` 且 `a1 != nullptr` | 仍回傳 `new char[1]`（全 `0`） | 行 15364 `if ((int)a2 >= 4)` 不成立 → 行 15382 append 0 bytes → `Size==0` |

**呼叫端必須以 `operator delete[]` 釋放**（Confirmed：`sub_49CF40` 行 125555、`sub_467CF0` 行 83771
使用 `operator delete[]`；與行 15383 `operator new[]` 對稱。`sub_4178D0` 的釋放路徑見 §6-6）。

---

## 2. Control Flow

完整結構（依行號順序，**所有**分支皆列出）：

```
15318 進入
15339 v2 = 0                       ; key 索引
15340-15343 初始化 v10/v11/v12（空 vector）、v20 = 0
15344-15349 三次 push_back → vector = {0xC6F8AA02, 0x2647ABDC, 0x9800BBEF}
15350-15353 Src 初始化（cap=15、size=0、SSO 首 byte=0）；v20 = 1
15354 if (a1 != nullptr)  ─┬─ false ─→ 行 15402–15414：清 Src、刪 vector、return nullptr   ← early return #1
                          └─ true
15356-15357 v18 = 0; v19 = 0
15358 v4 = (_DWORD *)*a1            ; ← 見 §6-1（可疑 / 死值）
15359 v5 = *a1 ^ key[0]
15360 v6 = (v11 - (int)v10) >> 2    ; = 3（key 個數）
15361 v14 = a2
15362 v13 = v4                      ; 僅 a2 < 4 時保留（實際上不使用，見 §6-1）
15363 v18 = v5
15364 if ((int)a2 >= 4)  ─┬─ false ─→ 跳過迴圈，直接到行 15382（仍會讀 *a1，見 §6-2）
                         └─ true
15366 v13 = a1
15367 v7 = a2 >> 2                  ; dword 數
15368 v14 = a2 - 4*(a2>>2)          ; 尾端餘數 0..3
15369 do {                          ; ← 迴圈（至少執行 1 次）
15371   sub_409CE0(Src, &v18, 4)    ; append 當前已還原 dword
15372   ++v13
15373-15374   if (++v2 >= v6) v2 = 0 ; key 索引循環 0,1,2
15375-15377   v18 = 0; v19 = 0      ; 4 byte 清零（IDA 對 dword 寫入的呈現）
15378   v18 = *v13 ^ key[v2]        ; 下一個 dword（可能讀超過 a2，見 §6-2）
15380 } while (v7 != 0)
15382 sub_409CE0(Src, &v18, v14)    ; append 尾端 0..3 bytes
15383-15384 v8 = operator new[](Size+1); memset(v8, 0, Size+1)
15385-15388 memcpy(v8, Src 或 SSO 緩衝, Size)
15389-15390 if (cap >= 0x10) operator delete(Src[0])
15391-15393 重設 Src（cap=15, size=0, byte=0）
15394 v20 = -1
15395-15399 if (v10) { _Orphan_all(v10); operator delete(v10); }
15400 return v8                     ; ← return #2
15415 結束
```

### 所有 if / else
| 位置 | 條件 | 分支行為 |
| --- | --- | --- |
| 行 15354 | `a1 != nullptr` | 空指標 → 直接釋放並回 `nullptr`；否則進行還原 |
| 行 15364 | `(int)a2 >= 4` | 不足 4 byte 時不進入迴圈（但仍先讀 `*a1`） |
| 行 15373 | `++v2 >= v6` | key 索引回繞（`v6` 由 vector 長度推得，固定 3） |
| 行 15389 | `v17 >= 0x10` | SSO 與 heap 字串的差異釋放（`std::string` 標準行為） |
| 行 15395 | `v10 != nullptr` | 清 vector（此處必然成立，除非 push_back 例外） |
| 行 15354 false 分支內 | 無其它條件（線性清理） | — |

### 所有 switch / case
**無**（Confirmed：函式內無 `switch`）。

### 所有迴圈
只有行 15369–15380 的 `do { } while (v7 != 0)`。**Confirmed** 執行次數 = `a2 >> 2`；
每次處理 4 byte。無巢狀迴圈。

### 所有 early return
1. 行 15413：`a1 == nullptr` → `return nullptr`。
2. 行 15400：正常路徑 → `return v8`。
（`std::_Xlength_error`（行 10008、10013，位於 `sub_409CE0`）會擲出例外，非 return；
`operator new[]` 失敗亦為例外——本函式無 `catch`。）

### Error handling
- **無明確錯誤處理**（Confirmed）：沒有 `try/catch`，沒有回傳錯誤碼——只有成功或 `nullptr`。
- 例外路徑存在於被呼叫者：`sub_409CE0` 對 `Size` 有溢出檢查並呼叫
  `std::_Xlength_error("string too long")`（行 10025–10026、10030–10031）；`operator new[]` 可擲 `bad_alloc`。
- 行 15394 的 `v20 = -1` 與行 15353 的 `v20 = 1` 是 Hex-Rays 的 **unwind 狀態 cookie**：
  函式本體內 **沒有任何讀取 `v20` 的分支**（Confirmed）。原本應有解構子/例外展開，
  清單未在輸出中呈現 → 例外發生時是否洩漏 `v10` vector：**Requires Verification**。

### 特殊控制流程
- `do…while` 是「先附加、後算下一個」的管線化寫法：進入迴圈前已在行 15359 算好第 0 個 dword，
  迴圈尾端（行 15378）預先計算下一次要附加的值。**Confirmed**（此結構正是金鑰索引
  在附加之後才遞增的原因，見 §5-1）。
- 尾端 `sub_409CE0(Src, &v18, v14)`（行 15382）重用 `v18`，把最後一個 dword 的前 `a2%4`
  byte 附加進字串。**Confirmed**。

---

## 3. Data Flow

### 區域變數（依行 15320–15338 宣告）
| 變數 | 型別 / 位置 | 用途 | 信心 |
| --- | --- | --- | --- |
| `v2` | `int` (`esi`) | key 索引 0..2 | Confirmed |
| `v10` / `v11` / `v12` | `void*` / `int` / `int`（`[ebp-4Ch]` 起） | `std::vector<unsigned int>` 三指標 `{begin,end,cap}` | Confirmed（由 `sub_40EF30` 與 `sub_4012C0` 的使用推得）|
| `v14` | `size_t`（`[ebp-38h]` BYREF） | 暫存 dword（金鑰來源）／尾端餘數 | Confirmed |
| `Src[4]` | `void *[4]`（`[ebp-34h]`） | `std::string` 的 16-byte SSO 緩衝區 | Confirmed（`sub_409CE0` 佈局：`+0` 緩衝、`+4`=size、`+5`=cap） |
| `Size` | `size_t`（`[ebp-24h]`） | 字串長度（= `a2`） | Confirmed |
| `v17` | `unsigned int`（`[ebp-20h]`） | 字串容量（初始 15） | Confirmed |
| `v18` / `v19` | `int` / `char`（`[ebp-18h]`／`[ebp-14h]`） | 當前 dword 值與其第 4 byte 旗標 | Confirmed |
| `v20` | `int`（`[ebp-4h]`） | unwind 狀態 cookie，本體內未讀取 | Confirmed（未讀取）；用途 Unknown |
| `v4,v5,v6,v7,v8,v9,v13` | 區域 | 純計算 / 指標巡覽 | Confirmed |

### 讀取的全域變數
**無**（Confirmed：函式內沒有任何 `dword_`／`off_`／`byte_` 參照；金鑰是區域 stack 常數）。

### 修改的全域變數
**無**。

### 指標操作
| 行 | 操作 | 說明 |
| --- | --- | --- |
| 15358 | `v4 = (_DWORD *)*a1;` | 把輸入的第一個 dword **當成指標值**存起來（型別錯誤的假象） |
| 15359 | `v5 = *a1 ^ *(_DWORD *)v10;` | 解參考 vector 的第一個元素（金鑰 0） |
| 15366/15372/15378 | `v13 = a1; ++v13; v18 = *v13 ^ key[v2];` | 以 dword 為單位線性巡覽輸入 |
| 15385–15388 | `v9 = (v17 < 0x10) ? Src : (void**)Src[0]; memcpy(v8, v9, Size)` | SSO/heap 雙路徑取值 |
| 15395–15398 | `_Orphan_all(v10); operator delete(v10)` | 釋放 vector 緩衝區 |

### 結構存取
- `std::vector<unsigned int>`：`*(this+0)`=begin、`*(this+1)`=end、`*(this+2)`=cap
  （Confirmed：`sub_40EF30` 行 14569 `v3 = *(this+1)`、14571 `v3 == *(this+2)`）。
- `std::string`（MSVC SSO，16 bytes）：`+0..15` 內嵌緩衝、`+16` size、`+20` capacity
  （Confirmed：`sub_409CE0` 行 10010、10015、10024、10032 使用 `*(this+5)`＝容量、`*(this+4)`＝長度）。

### Buffer 操作
| 行 | 操作 | 大小 |
| --- | --- | --- |
| 15359 | 讀 `*a1`（4 byte） | **無條件**，即使 `a2 < 4` 或 `a2 == 0` |
| 15378 | 讀 `*v13`（4 byte） | 每一次迴圈；最後一次可能超出 `a2` 最多 3 byte |
| 15371 | append 4 byte | dword 完整輸出 |
| 15382 | append `a2%4` byte | 尾端截斷（重用已計算的 `v18`） |
| 15383–15388 | `new[a2+1]` + `memset` + `memcpy(Size)` | 輸出緩衝，含 `\0` |

### 資料來源與流向
```
KOM 封包 payload（未解密 bytes, 長度 a2）
   └─ sub_467CF0（行 83698）以 sub_478BB0 讀出 → v30(緩衝) / v29(長度)
        └─ a6 == 1 → sub_40FE30(v30, v29)        ← 本函式
             └─ 還原後 new[] 緩衝（Lua 5.1 bytecode）
                  └─ sub_466870（行 83770）→ sub_A9CC80 編譯
                       └─ a6 != 1 → 直接把 v30 交給 sub_466870（不還原）
```
**Confirmed**：行 83698–83728（緩衝來源 `sub_478BB0`）、行 83766–83783（解密＋編譯）、行 83786–83794（不還原分支）。

---

## 4. Function Calls

| 行 | 目標 | 型態 | 目的 | 參數／回傳使用 |
| --- | --- | --- | --- | --- |
| 15345 / 15347 / 15349 | `sub_40EF30(&v10, &v14)` | 直接 | `std::vector<unsigned int>::push_back`；容量不足時內部呼叫 `sub_4012C0(this,1)` 擴充（行 14570–14572） | 傳入 stack 上的 `v14`；回傳新元素指標但**未檢查**（見 §6-4） |
| 15371 / 15382 | `sub_409CE0(Src, &v18, n)` | 直接 | `std::string::append(const void*, size_t)`；內部處理 SSO、自我重疊（`sub_408190`）與長度錯誤（`_Xlength_error`） | 回傳 `this`，未使用 |
| 15383 | `operator new[](Size+1)` | CRT | 配置輸出緩衝 | 回傳為函式結果；失敗擲例外 |
| 15384 | `memset(v8, 0, Size+1)` | CRT | 清零（保證最後一 byte 為 `\0`） | — |
| 15386 | `memcpy(v8, v9, Size)` | CRT | 複製字串內容 | — |
| 15389 | `operator delete(Src[0])` | CRT | 釋放 heap 字串（容量 ≥16 時） | — |
| 15397 | `std::_Container_base0::_Orphan_all` | 直接（inline 展開） | 解除 vector 上的 iterator 追蹤 | — |
| 15398 | `operator delete(v10)` | CRT | 釋放 vector 緩衝 | — |

**間接呼叫／函式指標**：**無**（Confirmed：本函式內沒有任何 `(*(...))(...)` 形式）。
**外部 API**：沒有 Win32 API；只有 CRT 與 STL 內部。
**未檢查回傳值**：`operator new[]` 假設不為 `nullptr`（C++ 預設會擲 `bad_alloc`，故語意上安全）；
`sub_40EF30` 的回傳值被丟棄（語意上安全，因 push_back 的結果本就不需要）。

---

## 5. Important Behaviors

### 5-1 核心運算：dword 級循環 XOR（Confirmed）
- 金鑰：`0xC6F8AA02`、`642231260`（= `0x2647ABDC`）、`0x9800BBEF`（行 15344–15349）。
- 第 0 個 dword：`v18 = *a1 ^ key[0]`（行 15359），**在迴圈外**計算。
- 迴圈中：先附加當前 `v18`（行 15371）→ 索引前進（行 15372）→ key 索引 `++v2` 並回繞（行 15373–15374）
  → `v18 = *v13 ^ key[v2]`（行 15378）。
- 因此第 `i` 個 dword 使用的金鑰是 `key[i mod 3]`；等價於逐 byte：
  `plain[i] = cipher[i] ^ ((key[(i>>2) mod 3] >> ((i&3)*8)) & 0xFF)`。**Confirmed**。
- **XOR 是對合運算**，同一函式可加解密（Inferred：呼叫端只有「解密」語意，見 §0）。

### 5-2 狀態變更
本函式不改變任何 global／物件狀態，只配置並回傳新緩衝（Confirmed）。
`v20` 的 1 → -1 只是函式內部的 unwind cookie（行 15353、15394），不是外部可見狀態。

### 5-3 資料驗證
| 檢查 | 存在？ | 證據 |
| --- | --- | --- |
| `a1 != nullptr` | ✅ | 行 15354 |
| `a2` 上限 | ❌ | 無任何上限比較；`a2` 直接作為配置大小（行 15383） |
| `a2` 下限 / 4-byte 對齊 | ❌（只有 `>= 4` 的迴圈條件，行 15364） | — |
| 輸出內容合法性（魔術數 `1B 4C 75 61`、長度） | ❌ | 未驗證；交給下游 `sub_466870`（行 82626）判斷 |

### 5-4 記憶體配置與釋放
- 配置：`operator new[](Size+1)`（行 15383）；釋放：由呼叫端 `operator delete[]`（行 125555、83771）。
- 內部配置：vector（3 次 push_back，可能 2 次 reallocation）、`std::string`（超過 15 byte 時 heap）。
- 內部資源在正常路徑都會釋放（行 15389–15399）。**例外路徑未見清理**（§2 error handling）。

### 5-5 檔案／網路／系統操作
**無**（Confirmed：無 Win32 API、無檔案 I/O；本函式只處理記憶體緩衝）。

### 5-6 安全性相關
- 此函式是**還原保護層**的關鍵：它讓 `.lua` 內容可讀，等同於把客戶端的腳本資產暴露出來。
- 它不是密碼學（固定金鑰、無 IV、無驗證）；**Inferred**：設計目的只是「防止直接傾印字串」，
  而非真正的加密。金鑰硬編碼於 stack，任何能讀 binary 的人都能取得。

---

## 6. Suspicious or Unusual Behavior

### 6-1 `v4 = (_DWORD *)*a1; v13 = v4;`（行 15358、15362）— 死值／型別假象
`*a1` 是輸入的第一個 dword（資料），卻被轉成型別 `_DWORD *` 存進 `v13`，之後在 `a2 < 4`
路徑完全沒被使用，在 `a2 >= 4` 路徑又被 `v13 = a1`（行 15366）覆蓋。
**Inferred**：Hex-Rays 對 `v13` 的暫存器重用（`esi`）產生的假象，非真實邏輯；
若照字面解讀（把資料當指標）會是嚴重的型別混淆，但沒有實際解參考 → **不構成漏洞**。
**Unknown**：原始組語是否真的把 `*a1` 載入該暫存器（本輸出無法分辨）。

### 6-2 讀取超過 `a2` 的位元組（over-read）
- 行 15359：**無條件**讀 `*a1`（4 byte），即使 `a2 == 0` 或 `a2 == 1`。
- 行 15378：每次讀 4 byte，最後一次可超出尾端最多 3 byte。
- 結論：本函式對長度為 `a2` 的緩衝區，實際讀取 `max(4, ceil(a2/4)*4)` byte。
  **Confirmed**（由控制流可證）。
- 影響：**Inferred** 為良性——KOM payload 由 `sub_478BB0` 配置，通常有配置器捨入空間；
  但若呼叫端傳入剛好貼齊頁尾的緩衝，理論上可觸發讀取違規（**Requires Verification**：
  需 `sub_478BB0` 的配置策略與 `a2` 的來源）。
- 反例：`a2 == 0` 時仍回傳 `new char[1]`，與「空輸入」語意不一致（回傳非 `nullptr`）。

### 6-3 未檢查 `a2` 上限 → 大配置
`a2` 直接成為 `new char[a2+1]`（行 15383）。若 `a2` 來自可竄改的封包 metadata
（`sub_467CF0` 的 `v29`，即 KOM 目錄中的 `size` 欄位），惡意封包可要求極大配置。
**Inferred**（資料來源需 `sub_478BB0`／KOM header 驗證才能定論）→ **Requires Verification**。

### 6-4 每次呼叫都重建金鑰 vector
行 15340–15349 三次 `push_back` 後，行 15398 立刻 `operator delete`。若 `sub_4012C0`
每次擴充 1 個元素，最多 2–3 次 reallocation，屬明顯的效能浪費（此函式在載入 3,000+ 腳本時被呼叫）。
**Confirmed**（行為）；**Inferred**（效能影響量級）。

### 6-5 unwind cookie 存在但無對應清理分支
`v20` 寫入 1（行 15353）與 -1（行 15394），但函式內無任何讀取與分支。
**Confirmed**（無讀取）；**Unknown**：原始碼是否以 `try/catch` 或 `__try/__finally`
包住 `std::string`/`std::vector`（Hex-Rays 未輸出 handler → **Requires Verification**）。

### 6-6 回傳緩衝的釋放契約不一致的風險
函式回傳 `void*`，沒有所有權標註，但實際必須 `delete[]`（行 15383）。
若某呼叫端誤用 `free()`／`delete`，即為 UB。**Confirmed**（三個呼叫端中可見兩個正確使用 `delete[]`；
第三個 `sub_4178D0` 行 20655 之後的釋放路徑需逐行確認）→ 部分 **Requires Verification**。

### 6-7 與「不尋常控制流程」相關
- `do…while` 先執行再判斷，`v7 = a2>>2` 恆 ≥ 1（因行 15364 已擋掉 < 4），
  所以不存在「零次迴圈」但存在「`a2 < 4` 時整段跳過」的雙路徑（行 15364 / 15366）。
- 尾端 append（行 15382）在 `a2 >= 4` 且 `a2 % 4 == 0` 時 `Size == 0`，
  `sub_409CE0` 會直接 `return this`（行 10027–10028）→ 安全的 no-op。**Confirmed**。

---

## 7. Unresolved Dependencies

| 缺少的資訊 | 為何需要 | 影響的結論 |
| --- | --- | --- |
| `sub_478BB0` 的完整實作（KOM 讀取 + 緩衝配置策略） | 判斷 `a2` 可信度與 over-read 是否會觸發違規 | §6-2、§6-3 |
| `sub_466870` / `sub_A9CC80` 的完整內容（僅見 82626–82644） | 判斷解密結果的驗證方式（bytecode 魔術數、BOM） | §5-3 |
| `sub_4099B0`、`sub_459D20`（日誌）、`dword_C84CB0` | 呼叫端的錯誤處理與日誌語意 | 附錄 A 的錯誤路徑 |
| `sub_4027E0` / `sub_478BB0` 的參數 packing | `__userpurge` + `__m64` 參數是 Hex-Rays 對 `thiscall`/浮點傳遞的誤判 | 附錄 A 的參數語意 |
| 原始 C++ 類別定義（`std::vector`/`std::string` 的實際 MSVC 版本） | 精確的 SSO 與 vector 佈局 | §3 結構存取（目前以偏移推得） |
| 呼叫端 `a6` 旗標的決定依據 | 哪些檔案走解密、哪些走原文 | 附錄 B；本檔案只知「旗標 0 與 1 都被使用」 |
| RTTI / 符號 | 函式的原始名稱與歸屬類別 | §1 |

**已用外部方法補強的部分（非 IDA 靜態分析，但屬同一 binary）**：以本函式的金鑰對
`data/*.kom` 中 3,008 個 `.lua` payload 實作還原，**3,008/3,008** 得到合法 Lua 5.1 chunk
（`1B 4C 75 61 51`）。此結果與 §5-1 的推導一致，可視為對金鑰與循環規則的**實驗性確認**。

---

## 8. Completeness Audit

| 稽核項目 | 結果 |
| --- | --- |
| 是否檢查所有程式碼區段？ | ✅ 行 15317–15415 全部 99 行（含宣告區 15320–15338）逐行檢視 |
| 是否檢查所有條件分支？ | ✅ 6 個條件（行 15354、15364、15373、15389、15395，以及 false 分支的線性清理），見 §2 表 |
| 是否檢查所有迴圈？ | ✅ 唯一 `do…while`（15369–15380），含邊界 `a2<4`、`a2%4==0` 兩種退化情況 |
| 是否檢查所有函式呼叫？ | ✅ 全部 11 個呼叫（行 15345、15347、15349：`sub_40EF30`；15371、15382：`sub_409CE0`；15383 `operator new[]`；15384 `memset`；15386 `memcpy`；15389 `operator delete`；15397 `_Orphan_all`；15398 `operator delete`） |
| 是否檢查所有全域變數存取？ | ✅ 無全域存取（Confirmed：函式內無 `dword_`/`off_`/`byte_`/`qword_` 參照） |
| 是否檢查所有 Return？ | ✅ 2 個（行 15400、15413） |
| 是否有無法解釋的程式碼？ | ⚠️ 1 處：行 15358/15362 的 `v4/v13` 賦值（§6-1，判定為編譯器產物，但無法由本輸出 100% 證實） |
| 是否有缺少的相依資訊？ | ⚠️ 有，列於 §7（共 7 項），已標記 Requires Verification |
| 是否完整分析「提供的程式碼」？ | ❌ **否**：`data/x2.exe.c` 共 1,387,626 行、16,622 個函式；本報告只覆蓋 `sub_40FE30` 及其直接依賴、呼叫鏈（約 300 行）。其餘函式**未被稽核**，不能宣稱整份 binary 已分析完畢。 |
| 是否以函式名稱推斷功能？ | ✅ 沒有：`sub_40FE30` 無語意名稱，所有結論來自程式碼本身（金鑰常數、XOR、`new[]` 等） |

---

# 附錄 A：呼叫者 `sub_467CF0`（腳本載入器）

> 位址 `0x00467CF0`，行 83664–83821。

## A.1 Overview
```c
char __userpurge sub_467CF0@<al>(int a1@<ecx>, __m64 a2@<mm0>, __m64 a3@<mm1>,
                                 int *a4, unsigned __int16 *Src, char a6);
```
| 項目 | 內容 | 信心 |
| --- | --- | --- |
| 位址 | 0x467CF0（行 83664） | Confirmed |
| 參數 `a1` | 腳本管理器物件（`this`；`+320` 為 CRITICAL_SECTION，行 83694） | Confirmed |
| `a4` | 輸出目標（`lua_State*` 或腳本物件容器），傳給 `sub_466870`（行 83770） | Confirmed |
| `Src` | 檔案名（wide string），經 `sub_4027E0` 轉存（行 83742） | Confirmed |
| `a6` | 模式旗標：`1` = 先解密再編譯；`0` = 直接編譯 | Confirmed（行 83766 vs 83786） |
| 回傳 | `1` 成功、`0` 失敗（找不到檔案或編譯失敗） | Confirmed（行 83818 `return 1`、83749/83811 `return 0`） |
| `a2`/`a3`（`__m64`） | Hex-Rays 對 `thiscall`/XMM 傳遞的誤判；實際用途 Unknown | Unknown |

## A.2 Control Flow
```
83694-83696 EnterCriticalSection(a1+320)
83698-83728 sub_478BB0(...) 讀檔 → v6（ref-counted 緩衝指標）
83730 sub_4099B0(&v26, v6)             ; 存入智慧指標
83733-83749 if (v30 == nullptr) → 日誌 sub_459D20(dword_C84CB0, 72, 檔名) → return 0   ← early return
83752-83767 if (a6 == 1): v11 = sub_40FE30(v30, v29)  ; 解密（行 83768）
83769                        v23 = sub_466870(v21, v11, v29, 1)  ; 編譯
83771                        operator delete[](v11)
83773-83783                  if (v23 == 0) → 日誌 73 → LABEL_23 → return 0（行 83792）
83786-83793 else:            if (sub_466870(v21, v30, v29, 1) == 0) → 日誌 73 → return 0
83804-83817 釋放 ref-counted 物件（InterlockedExchangeAdd 遞減；歸零時呼叫 vtable +4/+8）
83818 LeaveCriticalSection; return 1
```
- **錯誤處理**：只有「找不到檔案」與「編譯失敗」兩種，皆以整數碼（72/73）寫入 `dword_C84CB0`
  記錄器並回 `0`；無例外處理（`__try` 未出現，但 `v35` cookie 存在 → 原始碼可能有 SEH）。
- **臨界區**：整段讀檔＋解密＋編譯都在 `a1+320` 的 CRITICAL_SECTION 內（行 83695、83817），
  代表腳本載入是**序列化**的。**Confirmed**。

## A.3 Data Flow
- 讀 `*(dword_C802A8 + 109)`（全域管理器單例，再 `+244` 為 KOM 物件）兩次：行 83698（讀檔）、
  附錄 B 的 `sub_468070` 亦同。
- 寫入：`v26`/`v27`（ref-count 指標）、`v30`（緩衝）、`v29`（大小）、`a4` 指向的腳本物件。
- **緩衝尺寸 `v29` 直接來自 `sub_478BB0`**（KOM 目錄的 `size`），未再做上限驗證即交給
  `sub_40FE30` → 對應 §6-3。

## A.4 Function Calls
| 目標 | 目的 |
| --- | --- |
| `sub_4027E0` | 由 wide string 建構 `std::wstring`（行 83742） |
| `sub_478BB0` | KOM 讀取（檔名 → 緩衝），回傳 ref-counted 物件指標 |
| `sub_4099B0` | 将原始指標存入 ref-count 智慧指標（行 83730） |
| `sub_40FE30` | XOR 還原（僅 `a6 == 1`） |
| `sub_466870` | 交給 Lua 編譯（行 83769／83787，見附錄 B） |
| `sub_459D20` | 錯誤日誌（碼 72/73 + 檔名） |
| `sub_563CA0` / `operator delete[]` / `LeaveCriticalSection` | 清理 |
| 間接呼叫：`(*(...)(*v14 + 4))` / `+8` | ref-count 物件的虛擬釋放（行 83807–83814） |

## A.5–A.6 Behaviors / Suspicious
- **模式旗標是外部決定的**：40 個呼叫點中（全文 41 次出現，含定義行），`a6` 有 `0` 也有 `1`（例如行 419680、427910、472293
  傳 `0`；行 126216 等傳 `1`）。**Confirmed**：同一載入器同時服務「需解密」與「原文」腳本，
  與 `.tet`（純文字+BOM）和 `.lua`（XOR bytecode）並存的事實一致。
- **整個載入被鎖住**：含 Lua 編譯（可能觸發 GC／配置），**Inferred** 為潛在的卡頓來源。
- `Src` 未做空指標檢查即 `wcslen`（行 83742）→ 若呼叫端傳 `nullptr` 會直接崩潰
  （**Confirmed** 無檢查；呼叫端是否可能為 null → **Requires Verification**）。
- 解密失敗與編譯失敗共用日誌碼 73，無法從日誌區分原因（**Confirmed**）。

## A.7–A.8
未解析：`sub_478BB0`、`sub_4099B0`、`sub_459D20`、`dword_C84CB0`、`dword_C802A8` 的型別；
`a2`/`a3` 的真實參數意義。完整性：本函式 158 行全部檢視，分支 6 個（找不到檔、`a6==1`、
`a6!=1`、兩處編譯失敗、成功），return 3 個（0/0/1）。

---

# 附錄 B：`sub_466870`（編譯前的閘門）

> 位址 `0x00466870`，行 82626–82644，僅 19 行，但解釋了 §5-3 的「驗證交給下游」。

```c
char __thiscall sub_466870(int *this, _BYTE *a2, int a3, int a4)
{
  if ( a2 == nullptr ) return 0;                     // 82628
  if ( sub_A9F0B0(*this) == 1 ) {                    // 82630  「文字模式?」
    if ( a3 <= 0 ) return 0;                         // 82632
    if ( *a2 != 27 ) {                               // 82634  0x1B = Lua bytecode 簽章
      if ( a3 >= 3 && *a2 == 0xEF && a2[1] == 0xBB && a2[2] == 0xBF )
        return sub_A9CC80((_DWORD *)*this, (int)(a2 + 3), a3 - 3);  // 82636  去 BOM 後編譯
      return 0;                                      // 82637  其它一律拒絕
    }
  }
  return sub_A9CC80((_DWORD *)*this, (int)a2, a3);   // 82641
}
```
**Confirmed 的推論**：
1. `*a2 == 27`（`0x1B`）正是 Lua 5.1 bytecode 的首 byte，與 `sub_40FE30` 的輸出相符。
2. UTF-8 BOM（`EF BB BF`）會被剝除後再編譯 → `.tet`/`.xet` 純文字 Lua 走這條。
3. 在「文字模式」下，既非 bytecode 也非 BOM 的輸入**直接回 0**，不解釋、不報錯。
4. `a4` 在此函式內**未被使用**（Confirmed：參數只在簽章出現）→ 死參數，
   對應 §7「參數語意 Unknown」。

---

## 總結（依信心分級）

| 類別 | 內容 |
| --- | --- |
| **Confirmed** | 函式位址/簽章；3 個硬編碼金鑰；dword 級 `i%3` 循環 XOR；`do…while` 結構與 `a2>>2`/`a2%4` 分割；尾端加法；`new[a2+1]` + NUL；兩條 return；無全域存取；無間接呼叫；`a1==nullptr` 檢查；`a6` 旗標的雙路徑；BOM/`0x1B` 閘門 |
| **Inferred** | 原始碼為 `std::vector<unsigned int>` + `std::string`（依 offset 佈局）；`v4/v13` 為編譯器產物；XOR 對合故兼作加密；`v20` 為 unwind cookie；設計目的僅是防傾印 |
| **Unknown** | `sub_478BB0` 的配置策略；例外路徑是否洩漏；`a2`/`a3`（`__m64`）的真實語意；原始函式名／類別歸屬 |
| **Requires Verification** | over-read 是否可觸發實際違規；`a2` 是否可能來自未驗證的封包欄位；`sub_4178D0` 是否以 `delete[]` 釋放；`Src` 是否可能為 null |
