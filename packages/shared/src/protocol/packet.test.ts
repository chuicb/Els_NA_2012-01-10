import { describe, expect, test } from "bun:test";
import { ByteReader, ByteWriter, U64_MAX } from "./bytes.ts";
import { DEFAULT_HEADER, ProtocolError, decodePacket, encodePacket } from "./packet.ts";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

describe("packet framing", () => {
  test("empty body with default header has a fixed layout", () => {
    const frame = encodePacket({ id: 556, header: DEFAULT_HEADER, body: new Uint8Array(0) });
    // frame length 28 = 26 message bytes + 2, little-endian
    expect(hex(frame)).toBe(
      "1d00" + // frame length LE
        "00000000" + // header map count
        "ffffffffffffffff" + // header[0]
        "ffffffffffffffff" + // header[1]
        "022c" + // id 556 BE
        "00" + // body flag 0
        "00000000", // body size 0
    );
  });

  test("plain round trip", () => {
    const p = { id: 7, header: [0x0102030405060708n, 42n] as const, body: Uint8Array.from([1, 2, 3]) };
    const back = decodePacket(encodePacket(p));
    expect(back.id).toBe(7);
    expect(back.header).toEqual([0x0102030405060708n, 42n]);
    expect(Array.from(back.body)).toEqual([1, 2, 3]);
  });

  test("header u64 is big-endian on the wire", () => {
    const frame = encodePacket({ id: 1, header: [0x0000000200000001n, U64_MAX], body: new Uint8Array(0) });
    const r = new ByteReader(frame);
    r.u16LE();
    r.u32BE();
    expect(hex(r.bytes(8))).toBe("0000000200000001");
  });

  test("compressed round trip sets flag 1 and a little-endian original length", () => {
    const body = new Uint8Array(1000).map((_, i) => i % 7);
    const frame = encodePacket({ id: 9, header: DEFAULT_HEADER, body }, { compress: true });

    // body section starts after frame(2) + map(4) + header(16) + id(2) = offset 24
    const r = new ByteReader(frame);
    r.u16LE();
    r.u32BE();
    r.bytes(16);
    r.u16BE();
    expect(r.u8()).toBe(1);
    const size = r.u32BE();
    const vec = r.bytes(size);
    expect(new ByteReader(vec).u32LE()).toBe(1000);
    expect(vec[4]).toBe(0x78); // zlib header

    expect(Array.from(decodePacket(frame).body)).toEqual(Array.from(body));
  });

  test("empty body is never compressed", () => {
    const frame = encodePacket({ id: 1, header: DEFAULT_HEADER, body: new Uint8Array(0) }, { compress: true });
    expect(frame.length).toBe(29);
  });
});

describe("decode errors", () => {
  test("frame length must match the buffer", () => {
    const frame = encodePacket({ id: 1, header: DEFAULT_HEADER, body: Uint8Array.from([9]) });
    expect(() => decodePacket(frame.subarray(0, frame.length - 1))).toThrow(ProtocolError);
  });

  test("non-empty header map is rejected, not guessed", () => {
    const frame = encodePacket({ id: 1, header: DEFAULT_HEADER, body: new Uint8Array(0) });
    const bad = Uint8Array.from(frame);
    bad[2] = 0; bad[3] = 0; bad[4] = 0; bad[5] = 1; // map count = 1
    expect(() => decodePacket(bad)).toThrow(/header map/);
  });

  test("a wrong original length in a compressed body is detected", () => {
    const body = new Uint8Array(64).fill(5);
    const frame = Uint8Array.from(encodePacket({ id: 1, header: DEFAULT_HEADER, body }, { compress: true }));
    // original-length u32 LE sits right after frame(2)+map(4)+header(16)+id(2)+flag(1)+size(4) = 29
    frame[29] = 63;
    expect(() => decodePacket(frame)).toThrow(/inflated/);
  });

  test("unknown body flag is rejected", () => {
    const frame = Uint8Array.from(encodePacket({ id: 1, header: DEFAULT_HEADER, body: Uint8Array.from([1]) }));
    frame[2 + 4 + 16 + 2] = 7; // flag byte
    expect(() => decodePacket(frame)).toThrow(/unknown body flag/);
  });
});

describe("ByteWriter / ByteReader", () => {
  test("integer round trips", () => {
    const w = new ByteWriter();
    w.u16BE(0xabcd);
    w.u16LE(0xabcd);
    w.u32BE(0x01020304);
    w.u32LE(0x01020304);
    w.u64BE(0x1122334455667788n);
    const r = new ByteReader(w.finish());
    expect(r.u16BE()).toBe(0xabcd);
    expect(r.u16LE()).toBe(0xabcd);
    expect(r.u32BE()).toBe(0x01020304);
    expect(r.u32LE()).toBe(0x01020304);
    expect(r.u64BE()).toBe(0x1122334455667788n);
    expect(r.remaining).toBe(0);
  });
});
