/**
 * Wire protocol for the Elsword re-implementation.
 *
 * Framing (little endian):
 *
 *   uint32  magic      0x454C5331 ("ELS1")
 *   uint16  opcode
 *   uint16  flags      (bit 0 = compressed with deflate-raw)
 *   uint32  length     payload length in bytes
 *   bytes   payload
 *
 * The original client speaks its own TCP protocol; this is a clean-room
 * re-design that keeps the same responsibilities (login, character list,
 * stage entry, movement, chat) so the server side stays readable.
 */
export const PROTOCOL_MAGIC = 0x454c5331;

export const enum Opcode {
  Hello = 0x0001,
  HelloAck = 0x0002,
  Login = 0x0003,
  LoginResult = 0x0004,
  CharacterList = 0x0005,
  SelectCharacter = 0x0006,
  EnterStage = 0x0007,
  StageEntered = 0x0008,
  Input = 0x0009,
  StateSync = 0x000a,
  Chat = 0x000b,
  ChatBroadcast = 0x000c,
  LeaveStage = 0x000d,
  Error = 0x000e,
  Ping = 0x000f,
  Pong = 0x0010,
  CreateCharacter = 0x0011,
  CharacterCreated = 0x0012,
}

export const enum PacketFlags {
  None = 0,
  Compressed = 1 << 0,
}

export interface PacketHeader {
  opcode: Opcode;
  flags: number;
  length: number;
}

export class ProtocolError extends Error {}

const HEADER_SIZE = 12;

/** Serialises a packet into its wire representation. */
export function encodePacket(
  opcode: Opcode,
  payload: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(HEADER_SIZE + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, PROTOCOL_MAGIC, true);
  view.setUint16(4, opcode, true);
  view.setUint16(6, PacketFlags.None, true);
  view.setUint32(8, payload.length, true);
  out.set(payload, HEADER_SIZE);
  return out;
}

/** Parses a header out of a buffer; returns null when more data is needed. */
export function decodeHeader(
  buffer: Uint8Array,
): { header: PacketHeader; headerSize: number } | null {
  if (buffer.length < HEADER_SIZE) return null;
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== PROTOCOL_MAGIC) {
    throw new ProtocolError(`bad magic 0x${magic.toString(16)}`);
  }
  return {
    header: {
      opcode: view.getUint16(4, true) as Opcode,
      flags: view.getUint16(6, true),
      length: view.getUint32(8, true),
    },
    headerSize: HEADER_SIZE,
  };
}

/** Removes the payload of the first packet in the buffer. */
export function consumePacket(buffer: Uint8Array): Uint8Array | null {
  const decoded = decodeHeader(buffer);
  if (!decoded) return null;
  const { header, headerSize } = decoded;
  if (buffer.length < headerSize + header.length) return null;
  return buffer.subarray(headerSize, headerSize + header.length);
}
