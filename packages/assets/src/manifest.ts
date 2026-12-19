/**
 * Asset manifest — the index of everything the client ships.
 *
 * The manifest is produced offline by `tools/kom.py` (54,289 entries across
 * the 129 KOM archives) and is stored in `analysis/kom_inventory.tsv`.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface AssetEntry {
  /** the archive the asset lives in, e.g. "data040" */
  archive: string;
  /** the asset path inside the archive, e.g. "Altera_Below_Tunnel_Stage1_linemap.lua" */
  name: string;
  /** uncompressed size in bytes */
  size: number;
  /** size of the compressed payload inside the archive */
  compressed: number;
  /** the checksum recorded in the KOM manifest */
  checksum: number;
  /** the file timestamp recorded in the KOM manifest */
  fileTime: number;
  /** compression algorithm (0 = zlib) */
  algorithm: number;
}

export interface AssetManifest {
  entries: AssetEntry[];
  /** extension → number of entries */
  byExtension: Map<string, number>;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "(none)";
  return name.slice(dot + 1).toUpperCase();
}

/**
 * Parses `analysis/kom_inventory.tsv`.
 *
 * The file is tab separated with a header line:
 * `archive\tname\tsize\tcompressed\tchecksum\tfiletime\talgorithm`
 */
export function parseManifest(text: string): AssetManifest {
  const entries: AssetEntry[] = [];
  const byExtension = new Map<string, number>();
  const lines = text.split("\n");
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length < 7) continue;
    const [archive, name, size, compressed, checksum, fileTime, algorithm] = parts as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    entries.push({
      archive,
      name: name.replaceAll("\\", "/"),
      size: Number(size),
      compressed: Number(compressed),
      checksum: Number.parseInt(checksum, 10),
      fileTime: Number.parseInt(fileTime, 10),
      algorithm: Number(algorithm),
    });
    const ext = extensionOf(name);
    byExtension.set(ext, (byExtension.get(ext) ?? 0) + 1);
  }
  return { entries, byExtension };
}

export async function loadManifest(root: string): Promise<AssetManifest> {
  const text = await readFile(join(root, "kom_inventory.tsv"), "utf8");
  return parseManifest(text);
}
