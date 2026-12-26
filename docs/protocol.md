# Els NA 2012-01-10 — network protocol (partial)

Status: **send-side framing verified; receive path, security layer, and message catalog not yet decoded.**
Source: `data/x2.exe.c` (Hex-Rays dump). Line numbers refer to that file.

## 1. Classes and entry points

| Class / function | Line | Role |
|---|---|---|
| `KTRUser::Init`, `Connect`, `Run`, `Tick`, `SendPacket`, `SendID`, `IsConnected` | 1335677 ff, 1334674 ff, 265224 ff | Client-side user socket wrapper, holds `m_spSockObj` |
| `KTRUser::SendPacket` body = `sub_54F920` | 265177 | Serialize, frame, send |
| `KSession::OnRecvCompleted`, `KSession::Run` | ~1330429, ~1330380 | Server-side IOCP receive path (`Socket\Session.cpp`) |
| `KSkSession::OnRecvCompleted`, `KSkTRUser::OnRecvCompleted` | 1331083, 1335440 | Receive path for the second session type |
| `WSARecv` / `WSASend` call sites | 1333612, 1333251, 1333872 | Overlapped I/O |
| `recv` / `send` (plain) | 204392, 204418, 1296780 | Blocking helpers (proxy/relay code) |
| `GetQueuedCompletionStatus` | 1336248 | IOCP loop |
| `KncSecurity::KByteStream`, `KSecBuff`, `GetPayload` | 265177 ff, 1331083 | Security/byte-stream layer |

Imports from `x2.exe`: `WS2_32` (winsock with IOCP). Anti-cheat libraries `KncFirewall`, `KncCrashRpt` are also loaded.

## 2. Send-side framing (verified)

`sub_54F920` builds one packet:

1. Serialize the message body with `KSerializer` / `sub_54D800(buf, 0, nullptr, msgArg, payloadArg)`.
   The 16-bit message argument (`__int16 a2`) is written by the serializer. Exact field order not yet confirmed.
2. Let `P` be the serialized body length. Write a **u16 little-endian length = P + 2** (`sub_54B780(Src, &v23, 2)` with `v23 = P + 2`).
3. Append the `P` body bytes (`sub_54BB20`).
4. Hand the buffer to the socket (`sub_AC3580(socket, data, size)`), which calls `WSASend`.

So a frame on the wire is:

```
+0  u16 LE  length  = 2 + P      (counts itself)
+2  P bytes       serialized body (starts with the message id — to confirm)
```

If the body length is exactly 13 bytes the code skips one normalization step (`sub_54AF30`); the reason is not yet known.

A debug log line `<name> - TR SEND` is printed when `v31` (a 16-bit message id, passed to `sub_ABBC90` to get its name) is non-zero. This shows the message id is a 16-bit value kept alongside the packet; the id's position in the body is still open (§4).

Whether the body is encrypted depends on a flag checked by `sub_ACC630(…, 26)` / `sub_ACC660(…, 26)` before serialization. Not yet traced.

## 3. Receive side (not yet decoded)

`KSession::OnRecvCompleted` runs on IOCP completion, reads the payload with `kSecBuff.GetPayload(payload)`, and dispatches by message. The length header, reassembly across partial reads, and the decryption step have not been traced. Do not assume the send-side framing applies unchanged to receive until this is verified.

## 4. Open items

1. Confirm the message-ID width and position inside the body (`sub_54D800`).
2. Trace the security/encryption layer (`KncSecurity::KByteStream`, `sub_ACC630`, `sub_ACC660`, `sub_AD39E0`, `sub_ABC3D0`).
3. Trace the receive loop (`KSession::OnRecvCompleted`) for header parsing and reassembly.
4. Build the message catalog: map IDs to `KSerializer` field sequences.
5. Identify login and handshake messages (`SendID`, `Connect`).
