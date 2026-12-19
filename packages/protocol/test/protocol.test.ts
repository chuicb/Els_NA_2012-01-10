import { describe, expect, test } from "bun:test";
import {
  consumePacket,
  decodeHeader,
  encodePacket,
  Opcode,
  PROTOCOL_MAGIC,
  ProtocolError,
} from "../src/index.ts";

describe("packet framing", () => {
  test("the header carries the magic, opcode and length", () => {
    const bytes = encodePacket(Opcode.Login, new TextEncoder().encode("hello"));
    expect(bytes.length).toBe(12 + 5);

    const decoded = decodeHeader(bytes);
    expect(decoded).not.toBeNull();
    expect(decoded!.header.opcode).toBe(Opcode.Login);
    expect(decoded!.header.length).toBe(5);
    expect(decoded!.headerSize).toBe(12);
  });

  test("a wrong magic is rejected", () => {
    const bytes = encodePacket(Opcode.Ping, new Uint8Array(0));
    bytes[0] = 0x00;
    expect(() => decodeHeader(bytes)).toThrow(ProtocolError);
  });

  test("a partial packet is not consumed yet", () => {
    const bytes = encodePacket(Opcode.Chat, new TextEncoder().encode("0123456789"));
    expect(consumePacket(bytes.subarray(0, 8))).toBeNull();
    expect(consumePacket(bytes.subarray(0, 20))).toBeNull();
    const payload = consumePacket(bytes);
    expect(payload).not.toBeNull();
    expect(new TextDecoder().decode(payload!)).toBe("0123456789");
  });

  test("the magic constant matches the documented value", () => {
    expect(PROTOCOL_MAGIC).toBe(0x454c5331);
  });
});
