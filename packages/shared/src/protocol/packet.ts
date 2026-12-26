// Packet codec for the Elsword NA 2012-01-10 client protocol.
//
// Layout (see docs/protocol.md, verified from data/x2.exe.c):
//
//   frame   := u16 LE  length (= message bytes + 2)   sub_54F920, sub_54B780
//              message
//   message := u32 BE  headerMapCount (must be 0 here) sub_ABBF20 / sub_ABBE00
//              u64 BE  header[0]                       (+28/+32, default all ones)
//              u64 BE  header[1]                       (+36/+40, default all ones)
//              u16 BE  id                              (+44)
//              body    := u8 flag                      (+46, always present)
//                         u32 BE size                     sub_ACD1F0
//                         `size` bytes (only if size != 0)
//                         flag 0: bytes are the payload
//                         flag 1: u32 LE originalLength, then zlib stream
//                                 (sub_ACD340 compress, sub_ACD490 inflate)
//
// The header map (+4) is only decoded for the empty case. A non-empty map
// throws, because its element encoding (sub_57D460) is not yet verified.

import { deflateSync, inflateSync } from "node:zlib";
import { ByteReader, ByteWriter, U64_MAX } from "./bytes.ts";

export const FLAG_PLAIN = 0;
export const FLAG_COMPRESSED = 1;

export interface Packet {
  /** 16-bit message id (+44). */
  id: number;
  /** Two 64-bit header values (+28/+32 and +36/+40). Default: both U64_MAX (sub_ABBC40). */
  header: readonly [bigint, bigint];
  /** Payload bytes (decompressed when read from the wire). */
  body: Uint8Array;
}

export interface EncodeOptions {
  /** Compress the body with zlib (sets the flag byte to 1). Empty bodies are never compressed. */
  compress?: boolean;
}

export const DEFAULT_HEADER: readonly [bigint, bigint] = [U64_MAX, U64_MAX];

export class ProtocolError extends Error {}

export function encodePacket(packet: Packet, options: EncodeOptions = {}): Uint8Array {
  if (!Number.isInteger(packet.id) || packet.id < 0 || packet.id > 0xffff) {
    throw new ProtocolError(`message id out of range: ${packet.id}`);
  }
  const w = new ByteWriter();
  w.u32BE(0); // header map count (empty)
  w.u64BE(packet.header[0]);
  w.u64BE(packet.header[1]);
  w.u16BE(packet.id);

  // Body field (+46): flag byte, then u32 size, then `size` bytes (docs/protocol.md §3).
  const body = packet.body;
  if (body.length !== 0 && options.compress) {
    const z = deflateSync(body);
    const vec = new ByteWriter();
    vec.u32LE(body.length);
    vec.bytes(z);
    const vecBytes = vec.finish();
    w.u8(FLAG_COMPRESSED);
    w.u32BE(vecBytes.length);
    w.bytes(vecBytes);
  } else {
    w.u8(FLAG_PLAIN);
    w.u32BE(body.length);
    w.bytes(body);
  }

  const message = w.finish();
  const frameLength = message.length + 2;
  if (frameLength > 0xffff) {
    throw new ProtocolError(`frame too large: ${frameLength}`);
  }
  const frame = new ByteWriter();
  frame.u16LE(frameLength);
  frame.bytes(message);
  return frame.finish();
}

export function decodePacket(frame: Uint8Array): Packet {
  const r = new ByteReader(frame);
  const frameLength = r.u16LE();
  if (frameLength !== frame.length) {
    throw new ProtocolError(`frame length ${frameLength} does not match buffer ${frame.length}`);
  }

  const mapCount = r.u32BE();
  if (mapCount !== 0) {
    throw new ProtocolError(`non-empty header map (${mapCount} entries) is not decoded yet`);
  }
  const h0 = r.u64BE();
  const h1 = r.u64BE();
  const id = r.u16BE();

  const flag = r.u8();
  const size = r.u32BE();
  let body: Uint8Array;
  if (size === 0) {
    body = new Uint8Array(0);
  } else {
    const vec = r.bytes(size);
    if (flag === FLAG_PLAIN) {
      body = Uint8Array.from(vec);
    } else if (flag === FLAG_COMPRESSED) {
      if (vec.length < 4) throw new ProtocolError("compressed body shorter than its length prefix");
      const origLen = new ByteReader(vec).u32LE();
      const inflated = inflateSync(vec.subarray(4));
      if (inflated.length !== origLen) {
        throw new ProtocolError(`inflated ${inflated.length} bytes, header says ${origLen}`);
      }
      body = new Uint8Array(inflated);
    } else {
      throw new ProtocolError(`unknown body flag ${flag}`);
    }
  }

  if (r.remaining !== 0) {
    throw new ProtocolError(`${r.remaining} trailing bytes after message`);
  }
  return { id, header: [h0, h1], body };
}
