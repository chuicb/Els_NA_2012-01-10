/**
 * KOM v0.3 archive reader/writer  —  "KOG GC TEAM MASSFILE V.0.3."
 *
 * Format recovered in this project by inspecting the retail client
 * (`data/x2.exe`, loader at x2.exe.c:95132 `sub_4778D0`) and by validating the
 * 129 shipped archives byte-for-byte. See docs/STUDY.md for the evidence trail.
 *
 * Layout (little endian):
 *   0x00  27 bytes   ASCII magic "KOG GC TEAM MASSFILE V.0.3." + 9 NUL padding
 *   0x34  u32        entry count            (= number of <File> nodes)
 *   0x38  u32        format version (1)
 *   0x3C  u32        key A  (opaque, per-archive)
 *   0x40  u32        key B  (opaque, per-archive)
 *   0x44  u32        length of the XML directory in bytes
 *   0x48  xml        "<Files><File Name Size CompressedSize Checksum FileTime Algorithm/></Files>"
 *   0x48+xmlLen      payloads, back to back, in directory order, no padding.
 *
 * Each payload with Algorithm="0" is a raw zlib stream (0x78 0x9C ...).
 * Sizes were verified: for every archive sum(CompressedSize) lands exactly on
 * end-of-file, so there is no per-entry alignment or trailing slack.
 */

export const KOM_MAGIC = 'KOG GC TEAM MASSFILE V.0.3.';
export const KOM_HEADER_SIZE = 0x48;

export interface KomEntry {
  /** File name inside the archive (flat namespace, no directories). */
  name: string;
  /** Uncompressed size, as recorded in the directory. */
  size: number;
  /** Stored size in bytes. */
  compressedSize: number;
  /** Packer-side checksum (not CRC-32; kept verbatim, see docs/STUDY.md). */
  checksum: string;
  fileTime: string;
  /** 0 = zlib stream. */
  algorithm: number;
  /** Absolute byte offset of the payload inside the archive. */
  offset: number;
}

export interface KomHeader {
  entryCount: number;
  version: number;
  keyA: number;
  keyB: number;
  xmlLength: number;
  xml: string;
  payloadOffset: number;
  entries: KomEntry[];
}

const u32 = (b: Uint8Array, o: number): number =>
  (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

const XML_ENTRY =
  /<File\s+Name="([^"]*)"\s+Size="(\d+)"\s+CompressedSize="(\d+)"\s+Checksum="([0-9a-fA-F]*)"\s+FileTime="([0-9a-fA-F]*)"\s+Algorithm="(\d+)"/g;

export function parseKomHeader(bytes: Uint8Array): KomHeader {
  const magic = new TextDecoder('latin1').decode(bytes.subarray(0, 27));
  if (magic !== KOM_MAGIC) {
    throw new Error(`not a KOM v0.3 archive (magic: ${JSON.stringify(magic)})`);
  }
  const entryCount = u32(bytes, 0x34);
  const version = u32(bytes, 0x38);
  const keyA = u32(bytes, 0x3c);
  const keyB = u32(bytes, 0x40);
  const xmlLength = u32(bytes, 0x44);
  if (xmlLength === 0 || xmlLength > bytes.length - KOM_HEADER_SIZE) {
    throw new Error(`bad directory length ${xmlLength}`);
  }
  const xml = new TextDecoder('utf-8').decode(
    bytes.subarray(KOM_HEADER_SIZE, KOM_HEADER_SIZE + xmlLength),
  );
  if (!xml.startsWith('<?xml')) throw new Error('directory is not the expected XML table');

  const entries: KomEntry[] = [];
  let offset = KOM_HEADER_SIZE + xmlLength;
  XML_ENTRY.lastIndex = 0;
  for (let m = XML_ENTRY.exec(xml); m !== null; m = XML_ENTRY.exec(xml)) {
    const computedSize = Number(m[3]);
    entries.push({
      name: m[1],
      size: Number(m[2]),
      compressedSize: computedSize,
      checksum: m[4],
      fileTime: m[5],
      algorithm: Number(m[6]),
      offset,
    });
    offset += computedSize;
  }
  return { entryCount, version, keyA, keyB, xmlLength, xml, payloadOffset: KOM_HEADER_SIZE + xmlLength, entries };
}

export type Inflate = (data: Uint8Array) => Uint8Array;

/** Node's zlib, loaded lazily so the module also runs in a browser bundle. */
export async function nodeInflate(data: Uint8Array): Promise<Uint8Array> {
  const { inflateSync } = await import('node:zlib');
  return new Uint8Array(inflateSync(data));
}

/** What the archive does per payload: Algorithm 0 => zlib, anything else => stored. */
export async function decodePayload(
  raw: Uint8Array,
  entry: Pick<KomEntry, 'algorithm' | 'size'>,
  inflate: Inflate | null = null,
): Promise<Uint8Array> {
  if (entry.algorithm === 0) {
    const out = inflate ? inflate(raw) : await nodeInflate(raw);
    if (entry.size && out.length !== entry.size) {
      throw new Error(`size mismatch after inflate: ${out.length} != ${entry.size}`);
    }
    return out;
  }
  return raw;
}

export interface KomSource {
  /** Archive size in bytes. */
  readonly byteLength: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export class KomArchive {
  readonly header: KomHeader;
  private readonly source: KomSource;
  private readonly inflate: Inflate | null;
  private readonly index = new Map<string, KomEntry>();
  private closer: (() => Promise<void>) | null = null;

  private constructor(header: KomHeader, source: KomSource, inflate: Inflate | null) {
    this.header = header;
    this.source = source;
    this.inflate = inflate;
    for (const e of header.entries) this.index.set(e.name.toLowerCase(), e);
  }

  static async open(source: KomSource, inflate: Inflate | null = null): Promise<KomArchive> {
    const head = await source.read(0, KOM_HEADER_SIZE);
    const xmlLength = u32(head, 0x44);
    const full = new Uint8Array(KOM_HEADER_SIZE + xmlLength);
    full.set(head, 0);
    full.set(await source.read(KOM_HEADER_SIZE, xmlLength), KOM_HEADER_SIZE);
    return new KomArchive(parseKomHeader(full), source, inflate);
  }

  static async openFile(path: string, inflate: Inflate | null = null): Promise<KomArchive> {
    const fs = await import('node:fs/promises');
    const handle = await fs.open(path, 'r');
    const { size } = await handle.stat();
    const source: KomSource = {
      byteLength: size,
      async read(offset, length) {
        const buf = new Uint8Array(length);
        const { bytesRead } = await handle.read(buf, 0, length, offset);
        return bytesRead === length ? buf : buf.subarray(0, bytesRead);
      },
    };
    const archive = await KomArchive.open(source, inflate);
    archive.closer = async () => {
      await handle.close();
    };
    return archive;
  }

  /** Release the underlying file handle (no-op for in-memory archives). */
  async close(): Promise<void> {
    const c = this.closer;
    this.closer = null;
    if (c) await c();
  }

  get entries(): readonly KomEntry[] {
    return this.header.entries;
  }

  get count(): number {
    return this.header.entries.length;
  }

  find(name: string): KomEntry | undefined {
    return this.index.get(name.toLowerCase());
  }

  names(): string[] {
    return this.header.entries.map((e) => e.name);
  }

  async readRaw(entry: KomEntry): Promise<Uint8Array> {
    return this.source.read(entry.offset, entry.compressedSize);
  }

  async read(entryOrName: KomEntry | string): Promise<Uint8Array> {
    const entry = typeof entryOrName === 'string' ? this.find(entryOrName) : entryOrName;
    if (!entry) throw new Error(`no such entry: ${entryOrName}`);
    return decodePayload(await this.readRaw(entry), entry, this.inflate);
  }

  /** Total stored bytes (should equal byteLength - payloadOffset for a healthy archive). */
  get payloadBytes(): number {
    return this.header.entries.reduce((a, e) => a + e.compressedSize, 0);
  }

  get declaredBytes(): number {
    return this.header.entries.reduce((a, e) => a + e.size, 0);
  }
}

/* ------------------------------------------------------------------ */
/* Writing — used by the round-trip test and by modders repacking data. */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface PackItem {
  name: string;
  data: Uint8Array;
}

/**
 * Builds a v0.3 archive. Compressed with zlib (Algorithm=0) exactly like the
 * retail packer. `keyA`/`keyB` are opaque in the original tooling; the client
 * ignores them when the directory parses, so we emit 0 like the reference.
 */
export async function buildKom(items: PackItem[], keyA = 0, keyB = 0): Promise<Uint8Array> {
  const { deflateSync } = await import('node:zlib');
  const blobs = items.map((it) => new Uint8Array(deflateSync(it.data, { level: 9 })));
  let xml = '<?xml version="1.0"?><Files>';
  items.forEach((it, i) => {
    const sum = crc32(it.data).toString(16).padStart(8, '0');
    xml +=
      `<File Name="${it.name}" Size="${it.data.length}" CompressedSize="${blobs[i].length}"` +
      ` Checksum="${sum}" FileTime="00000000" Algorithm="0" />`;
  });
  xml += '</Files>';
  const xmlBytes = new TextEncoder().encode(xml);
  const payload = blobs.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(KOM_HEADER_SIZE + xmlBytes.length + payload);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode(KOM_MAGIC), 0);
  view.setUint32(0x34, items.length, true);
  view.setUint32(0x38, 1, true);
  view.setUint32(0x3c, keyA, true);
  view.setUint32(0x40, keyB, true);
  view.setUint32(0x44, xmlBytes.length, true);
  out.set(xmlBytes, KOM_HEADER_SIZE);
  let o = KOM_HEADER_SIZE + xmlBytes.length;
  for (const b of blobs) {
    out.set(b, o);
    o += b.length;
  }
  return out;
}

/** In-memory source, handy for tests and for the browser. */
export function memorySource(bytes: Uint8Array): KomSource {
  return {
    byteLength: bytes.length,
    async read(offset, length) {
      return bytes.subarray(offset, offset + length);
    },
  };
}
