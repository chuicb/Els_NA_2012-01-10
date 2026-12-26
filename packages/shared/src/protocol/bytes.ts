// Byte-level readers and writers for the Elsword NA 2012 wire format.
// Integers in the message body are big-endian (sub_ACD5A0 / sub_ACD5C0 / sub_ACD5F0).
// The frame length prefix is little-endian (raw copy in sub_54B780).

export const U64_MAX = 0xffff_ffff_ffff_ffffn;

export class ByteWriter {
  private chunks: number[] = [];

  get length(): number {
    return this.chunks.length;
  }

  u8(v: number): void {
    this.chunks.push(v & 0xff);
  }

  u16BE(v: number): void {
    this.chunks.push((v >>> 8) & 0xff, v & 0xff);
  }

  u16LE(v: number): void {
    this.chunks.push(v & 0xff, (v >>> 8) & 0xff);
  }

  u32BE(v: number): void {
    this.chunks.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  }

  u32LE(v: number): void {
    this.chunks.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  }

  u64BE(v: bigint): void {
    const hi = Number((v >> 32n) & 0xffff_ffffn);
    const lo = Number(v & 0xffff_ffffn);
    this.u32BE(hi);
    this.u32BE(lo);
  }

  bytes(b: Uint8Array): void {
    for (const x of b) this.chunks.push(x);
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.chunks);
  }
}

export class ByteReader {
  private pos = 0;

  constructor(private readonly buf: Uint8Array) {}

  get offset(): number {
    return this.pos;
  }

  get remaining(): number {
    return this.buf.length - this.pos;
  }

  private need(n: number): void {
    if (this.remaining < n) {
      throw new RangeError(`need ${n} bytes at ${this.pos}, have ${this.remaining}`);
    }
  }

  u8(): number {
    this.need(1);
    return this.buf[this.pos++]!;
  }

  u16BE(): number {
    this.need(2);
    const v = (this.buf[this.pos]! << 8) | this.buf[this.pos + 1]!;
    this.pos += 2;
    return v;
  }

  u16LE(): number {
    this.need(2);
    const v = this.buf[this.pos]! | (this.buf[this.pos + 1]! << 8);
    this.pos += 2;
    return v;
  }

  u32BE(): number {
    this.need(4);
    const b = this.buf;
    const p = this.pos;
    this.pos += 4;
    return ((b[p]! << 24) | (b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!) >>> 0;
  }

  u32LE(): number {
    this.need(4);
    const b = this.buf;
    const p = this.pos;
    this.pos += 4;
    return (b[p]! | (b[p + 1]! << 8) | (b[p + 2]! << 16) | (b[p + 3]! << 24)) >>> 0;
  }

  u64BE(): bigint {
    const hi = BigInt(this.u32BE());
    const lo = BigInt(this.u32BE());
    return (hi << 32n) | lo;
  }

  bytes(n: number): Uint8Array {
    this.need(n);
    const out = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
}
