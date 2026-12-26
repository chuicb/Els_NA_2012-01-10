# Els NA 2012-01-10 — network protocol

Status: header layout (§3), primitives (§2), frame (§4), and body compression (§5) are verified from the decompiled code. The `+4` map encoding, the message catalog, and which messages are compressed are **not yet verified** (see §6).
Source: `data/x2.exe.c` (Hex-Rays dump). Line numbers refer to that file.

## 1. Entry points

| Function | Line | Role |
|---|---|---|
| `KTRUser::Init / Connect / Run / Tick / SendPacket / SendID / IsConnected` | 1335677 ff, 1334674 ff, 265224 ff | Client user socket wrapper (`m_spSockObj`) |
| `sub_54F920` (body of `KTRUser::SendPacket`) | 265177 | Serialize, frame, send |
| `sub_54D800` | 263621 | Fill the message object: 16-bit id + 64-bit value |
| `sub_ABBF20` | 1328502 | **Header writer** (send) |
| `sub_ABC3D0` | 1328745 | **Header reader** (receive), mirror of `sub_ABBF20` |
| `sub_ACD490` | 1340715 | Body decode: reads flag at +46; if non-zero, inflates (zlib) via `sub_AB5450` |
| `KSession::OnRecvCompleted` | ~1330429 | IOCP receive: header read → body decode → dispatch by id |
| `WSARecv` / `WSASend` | 1333612 / 1333251 | Overlapped socket I/O |
| `GetQueuedCompletionStatus` | 1336248 | IOCP loop |

Imports: `WS2_32` with IOCP. Also linked: `KncSecurity` (name only; the body compression is zlib, §5), `KncFirewall`, `KncCrashRpt`.

## 2. Primitive encodings (verified, mode 0)

Every serializer is created with mode 0 (`sub_ACC5D0(…, 0)`, 618 call sites, the only value used). In mode 0 the type tags are not written: `sub_ACC630(…, tag)` returns true without reading or writing, so the `26`, `24`, `20`, `15`, `11`, `7`, `6`, `4` checks are no-ops.

| Primitive | Writer | Encoding |
|---|---|---|
| u32 count / length | `sub_ACCA20` | **big-endian** u32 (`sub_ACD5C0` byte-swap) |
| u16 | `sub_ACC8A0` | **big-endian** u16 (`sub_ACD5A0`) |
| u64 | `sub_ACCAE0(a, b)` | **big-endian** 8 bytes from `sub_ACD5F0`. The value is `(b << 32) \| a` (see §3, verified only through the byte-order analysis) |
| bool / flag byte | `sub_ACCCD0` | 1 byte, `value != 0` |
| raw bytes | `sub_ACCF00` / `sub_ACD250` | copied as-is |

## 3. Message layout (verified by writer and reader symmetry)

Writer `sub_ABBF20` and reader `sub_ABC3D0` both process the message object in this order:

| Offset in message object | Wire field | Writer | Reader |
|---|---|---|---|
| +4 | map: u32 count, then entries (u64 keys and values, `sub_57D460` loop) | `sub_ABBE00` | `sub_ABC360` |
| +28 / +32 | u64 (low = +28, high = +32) | `sub_ACCAE0` | `sub_ACCB50` |
| +36 / +40 | u64 (low = +36, high = +40) | `sub_ACCAE0` | `sub_ACCB50` |
| +44 | u16 **message id** | `sub_ACC8A0` | `sub_ACC900` |
| +46 | body: flag byte, then u32 size, then `size` bytes (only if size ≠ 0) | `sub_ABBCC0` → `sub_ACD1F0` | `sub_ABBD00` → `sub_ACD290` |

Note: the body's flag byte is the same byte the reader checks in `sub_ACD490` (flag ≠ 0 → inflate). `sub_54D800` writes it as 0. `sub_54F920` calls `sub_ACD340` (compress, §5) when its `a4` argument is non-zero, and that sets the flag to 1.

Sender `sub_54D800` writes the value pair `(a5[0], a5[1])` as one u64 into the +46 body, so a message with one 64-bit value has a body of 8 bytes plus the flag and size.

`KSession::OnRecvCompleted` also dispatches on the id: `*(WORD*)(msg+44) == 0` and `== 1` have special handling (lines ~1330448–1330460).

## 4. Frame (verified)

`sub_54F920` builds the buffer as `[u16 length][message bytes]`:
- Message bytes = the serialization of §3 (header followed by body).
- Length = `messageBytes + 2` (`v23 = (v27 − v26) + 2`), appended with `sub_54B780(buf, &v23, 2)`.
- `sub_54B780` is `std::string::append(ptr, count)`, so it copies the low 2 bytes of the `int` as they are in memory. **The length is little-endian** (x86). This differs from every integer field in §2, which is big-endian.
- Sent by `sub_AC3580(socket, data, size)` → `WSASend`.

The branch on a body of exactly 13 bytes (`sub_54AF30`) only manages the string buffer (reserve/clear). It has no wire-format effect that I could identify. Not fully verified.

## 5. Body compression (verified; replaces the earlier encryption lead)

The "1.2.3" string and the size 56 are **zlib**, not a cipher. `sub_AB8830(…, "1.2.3", 56)` calls `sub_AB85F0(…, 8, 15, 8, 0, …)`, which is `deflateInit2(strm, method=8, windowBits=15, memLevel=8, strategy=0)`. `sub_AB5730` is the matching `inflateInit`, and `sub_AB5870` runs the inflate loop with flush `Z_FINISH` (4), checking `Z_STREAM_END` (1) and `Z_BUF_ERROR` (−5).

Body compression is controlled by the body flag byte at +46:
- **Sender** (`sub_54F920`, when its `a4` argument ≠ 0): `sub_ACD340` compresses the body with `sub_AB5500` (deflate). It clears the vector, writes a **u32 little-endian original length**, appends the zlib stream, and sets the flag to 1.
- **Receiver** (`sub_ACD490`): if the flag is 0, the body is used as is. Otherwise it reads the first 4 bytes as the original length (raw host read, so little-endian), allocates that size, and inflates the rest with `sub_AB5450`.

So a compressed body is: `flag=1`, `u32 LE origLen`, zlib data (`0x78 …` header with windowBits 15).

Not verified: which message types set `a4 ≠ 0`. Without that, it is not known which messages are compressed.

### 5a. Other crypto in the binary (not on this path)
- **Crypto++** is linked (DES CBC, SHA, HMAC, `AutoSeededRandomPool`, ~300 references). The packet send and receive path above does not use it. Its use is not yet traced; it may be login or anti-tamper.
- **MT19937** is implemented at `x2.exe.c` ~1345559–1345654, inside a Crypto++-style random generator (`sub_AD3630`, state 624). Its use is not traced.

## 6. Open items

1. Trace the `+4` map encoding (`sub_ABBE00` / `sub_57D460` / `sub_ABC360`).
3. Find which messages set the compression flag (`a4` in `sub_54F920`).
4. Trace the Crypto++ use (login or anti-tamper).
5. Build the message catalog: map `KSession` / `KTRUser` handlers from id to fields.
6. Login and handshake: `KTRUser::SendID` and `Connect`.

## 7. Implementation status

- `packages/shared/src/protocol/` implements §2–§5 (encoder and decoder, with tests in `packet.test.ts`, run with `bun test packages/shared`).
- The decoder rejects a non-empty header map (§3, `+4`) and an unknown flag, because neither is verified yet.
- Assumption to verify: the u32 size in the body covers the whole `[u32 LE origLen][zlib]` vector, not just the zlib stream. This is what `sub_ACD1F0` implies, but it has not been checked against a captured packet.
