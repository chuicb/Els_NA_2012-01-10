# Els NA 2012-01-10 — network protocol

Status: send and receive **header layout verified by symmetry of writer and reader**. Frame length endianness, the `+4` map encoding, the encryption cipher, and the message catalog are **not yet verified** (see §6).
Source: `data/x2.exe.c` (Hex-Rays dump). Line numbers refer to that file.

## 1. Entry points

| Function | Line | Role |
|---|---|---|
| `KTRUser::Init / Connect / Run / Tick / SendPacket / SendID / IsConnected` | 1335677 ff, 1334674 ff, 265224 ff | Client user socket wrapper (`m_spSockObj`) |
| `sub_54F920` (body of `KTRUser::SendPacket`) | 265177 | Serialize, frame, send |
| `sub_54D800` | 263621 | Fill the message object: 16-bit id + 64-bit value |
| `sub_ABBF20` | 1328502 | **Header writer** (send) |
| `sub_ABC3D0` | 1328745 | **Header reader** (receive), mirror of `sub_ABBF20` |
| `sub_ACD490` | 1340715 | Body decode: reads flag at +46; if non-zero, decrypts via `sub_AB5450` |
| `KSession::OnRecvCompleted` | ~1330429 | IOCP receive: header read → body decode → dispatch by id |
| `WSARecv` / `WSASend` | 1333612 / 1333251 | Overlapped socket I/O |
| `GetQueuedCompletionStatus` | 1336248 | IOCP loop |

Imports: `WS2_32` with IOCP. Also linked: `KncSecurity` (cipher), `KncFirewall`, `KncCrashRpt`.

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

Note: the body's flag byte is the same byte the reader checks in `sub_ACD490` (flag ≠ 0 → decrypt). `sub_54D800` writes it as 0. Separately, `sub_54F920` calls `sub_ACD340(&v32)` when its `a4` argument is non-zero. How `a4` relates to the flag byte is not yet confirmed.

Sender `sub_54D800` writes the value pair `(a5[0], a5[1])` as one u64 into the +46 body, so a message with one 64-bit value has a body of 8 bytes plus the flag and size.

`KSession::OnRecvCompleted` also dispatches on the id: `*(WORD*)(msg+44) == 0` and `== 1` have special handling (lines ~1330448–1330460).

## 4. Frame (partially verified)

`sub_54F920` builds the buffer as `[u16 length][message bytes]`:
- Message bytes = the serialization of §3 (header followed by body).
- Length is `messageBytes + 2` (`v23 = (v27 − v26) + 2`), appended with `sub_54B780(buf, &v23, 2)`.
- **Endianness of this length is not verified.** `sub_54B780` is a raw 2-byte append, which is little-endian on x86, but this has not been checked against a helper that writes big-endian.
- Sent by `sub_AC3580(socket, data, size)` → `WSASend`.

A message body of exactly 13 bytes takes a special path (`sub_54AF30`). The reason is unknown.

## 5. Encryption (leads only)

- The body is decrypted in `sub_ACD490` when its flag byte is set, via `sub_AB5450(a2, a3, …)`.
- `sub_AD3A60` switches on a state counter at `a1[1248]` with values 624 and 1248. This is the layout of a **Mersenne Twister (MT19937)** state, so the cipher is probably MT-based. Not verified.
- Key material and cipher setup: `sub_ACD340` (not yet read).

## 6. Open items

1. Verify the frame length endianness (§4).
2. Trace the `+4` map encoding (`sub_ABBE00` / `sub_57D460` / `sub_ABC360`).
3. Trace `sub_AB5450` and `sub_ACD340` for the cipher and key.
4. Explain the 13-byte special case (`sub_54AF30`).
5. Build the message catalog: map `KSession` / `KTRUser` handlers from id to fields.
6. Login and handshake: `KTRUser::SendID` and `Connect`.
