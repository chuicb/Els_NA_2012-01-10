/**
 * KOG GC TEAM MASSFILE V.0.3 reader.
 *
 * Layout (little endian):
 *   0x00  char[27]  "KOG GC TEAM MASSFILE V.0.3." + NUL padding to 0x34
 *   0x34  uint32    fileCount
 *   0x38  uint32    archiveVersion (1)
 *   0x3C  uint32    seedA
 *   0x40  uint32    seedB
 *   0x44  uint32    manifestSize
 *   0x48  byte[manifestSize]  UTF-8 XML manifest
 *   ...   concatenated file payloads, each zlib-deflated (Algorithm 0)
 *
 * Manifest entry:
 *   <File Name="..." Size="..." CompressedSize="..." Checksum="..."
 *         FileTime="..." Algorithm="0" />
 */

import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

export const KOM_MAGIC = "KOG GC TEAM MASSFILE V.0.3.";
export const KOM_HEADER_SIZE = 0x48;

export interface KomEntry {
  name: string;
  /** uncompressed size in bytes */
  size: number;
  /** compressed size in bytes (payload length on disk) */
  compressedSize: number;
  checksum: string;
  fileTime: string;
  algorithm: number;
  /** byte offset of the payload inside the archive */
  offset: number;
}

export interface KomArchive {
  path: string;
  fileCount: number;
  version: number;
  seedA: number;
  seedB: number;
  manifestXml: string;
  entries: KomEntry[];
}

function readU32(buf: Uint8Array, off: number): number {
  return buf[off]! | (buf[off + 1]! << 8) | (buf[off + 2]! << 16) | (buf[off + 3]! << 24);
}

const ENTRY_RE =
  /<File\s+Name="([^"]*)"\s+Size="(\d+)"\s+CompressedSize="(\d+)"\s+Checksum="([0-9a-fA-F]+)"\s+FileTime="([0-9a-fA-F]+)"\s+Algorithm="(\d+)"\s*\/>/g;

export function parseManifest(xml: string): Omit<KomEntry, "offset">[] {
  const out: Omit<KomEntry, "offset">[] = [];
  for (const m of xml.matchAll(ENTRY_RE)) {
    out.push({
      name: m[1]!,
      size: Number(m[2]),
      compressedSize: Number(m[3]),
      checksum: m[4]!.toLowerCase(),
      fileTime: m[5]!.toLowerCase(),
      algorithm: Number(m[6]),
    });
  }
  return out;
}

/** Parse only the header + manifest. Does not read payloads. */
export function readArchiveHeader(bytes: Uint8Array, path = "<memory>"): KomArchive {
  if (bytes.length < KOM_HEADER_SIZE) throw new Error("too small for KOM header");
  const magic = new TextDecoder("latin1").decode(bytes.subarray(0, KOM_MAGIC.length));
  if (magic !== KOM_MAGIC) throw new Error(`bad KOM magic: ${magic}`);
  const fileCount = readU32(bytes, 0x34);
  const version = readU32(bytes, 0x38);
  const seedA = readU32(bytes, 0x3c);
  const seedB = readU32(bytes, 0x40);
  const manifestSize = readU32(bytes, 0x44);
  if (KOM_HEADER_SIZE + manifestSize > bytes.length) throw new Error("manifest out of range");
  const manifestXml = new TextDecoder("utf-8").decode(
    bytes.subarray(KOM_HEADER_SIZE, KOM_HEADER_SIZE + manifestSize),
  );
  const entries = parseManifest(manifestXml);
  let offset = KOM_HEADER_SIZE + manifestSize;
  for (const e of entries) {
    e.offset = offset;
    offset += e.compressedSize;
  }
  return { path, fileCount, version, seedA, seedB, manifestXml, entries };
}

export function openArchive(path: string): { archive: KomArchive; bytes: Uint8Array } {
  const buf = readFileSync(path);
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  return { archive: readArchiveHeader(bytes, path), bytes };
}

/** Inflate one entry. Algorithm 0 = raw zlib stream. */
export function inflateEntry(bytes: Uint8Array, entry: KomEntry): Uint8Array {
  const payload = bytes.subarray(entry.offset, entry.offset + entry.compressedSize);
  switch (entry.algorithm) {
    case 0:
      return new Uint8Array(inflateSync(Buffer.from(payload)));
    default:
      throw new Error(`unsupported algorithm ${entry.algorithm} for ${entry.name}`);
  }
}

export function safeFileName(name: string): string {
  // Manifest names use '/' separators and are relative already.
  return name.replace(/\\/g, "/").replace(/^\/+/, "");
}
