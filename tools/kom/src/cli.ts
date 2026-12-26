/**
 * kom — KOG GC TEAM MASSFILE V.0.3 tool
 *
 *   kom list    <archive.kom>
 *   kom manifest<archive.kom>
 *   kom extract <archive.kom> <outdir> [--ext .lua,.fx] [--prefix path]
 *   kom stat    <dir-with-.kom>
 */

import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { inflateEntry, openArchive, safeFileName, type KomArchive } from "./kom.ts";

function usage(): never {
  console.error(
    `usage:
  kom list     <archive.kom>
  kom manifest <archive.kom>
  kom extract  <archive.kom> <outdir> [--ext .lua,.fx] [--verbose]
  kom stat     <dir>`,
  );
  process.exit(2);
}

function parseExtFilter(flag?: string): Set<string> | null {
  if (!flag) return null;
  const s = new Set<string>();
  for (const raw of flag.split(",")) {
    const v = raw.trim().toLowerCase();
    if (v) s.add(v.startsWith(".") ? v : `.${v}`);
  }
  return s;
}

function listArchive(archive: KomArchive): void {
  for (const e of archive.entries) {
    console.log(`${e.name}\t${e.size}\t${e.compressedSize}\t${e.checksum}`);
  }
}

function extractArchive(archivePath: string, outDir: string, ext: Set<string> | null, verbose: boolean): void {
  const { archive, bytes } = openArchive(archivePath);
  let written = 0;
  let bytesWritten = 0;
  for (const e of archive.entries) {
    const lower = e.name.toLowerCase();
    if (ext && ![...ext].some((x) => lower.endsWith(x))) continue;
    const data = inflateEntry(bytes, e);
    const rel = safeFileName(e.name);
    const dest = resolve(outDir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, data);
    written++;
    bytesWritten += data.length;
    if (verbose) console.log(`  ${rel}  ${data.length}`);
  }
  console.log(`extracted ${written} files (${(bytesWritten / 1e6).toFixed(1)} MB) from ${archivePath}`);
}

function statDir(dir: string): void {
  const files = readdirSync(dir).filter((f: string) => f.endsWith(".kom"));
  let totalFiles = 0;
  let totalSize = 0;
  for (const f of files) {
    const p = join(dir, f);
    const { archive } = openArchive(p);
    const sz = archive.entries.reduce((a, e) => a + e.size, 0);
    totalFiles += archive.entries.length;
    totalSize += sz;
    console.log(`${f}\t${archive.entries.length}\t${(sz / 1e6).toFixed(1)} MB`);
  }
  console.log(`TOTAL\t${files.length} archives\t${totalFiles} files\t${(totalSize / 1e6).toFixed(1)} MB`);
}

function main(): void {
  const argv = Bun.argv.slice(2);
  const cmd = argv[0];
  if (!cmd) usage();
  switch (cmd) {
    case "list": {
      const p = argv[1];
      if (!p) usage();
      listArchive(openArchive(p).archive);
      break;
    }
    case "manifest": {
      const p = argv[1];
      if (!p) usage();
      console.log(openArchive(p).archive.manifestXml);
      break;
    }
    case "extract": {
      const [p, out] = argv.slice(1);
      if (!p || !out) usage();
      let ext: string | undefined;
      let verbose = false;
      for (let i = 3; i < argv.length; i++) {
        if (argv[i] === "--ext") ext = argv[++i];
        else if (argv[i] === "--verbose") verbose = true;
      }
      extractArchive(p, out, parseExtFilter(ext), verbose);
      break;
    }
    case "stat": {
      const p = argv[1];
      if (!p) usage();
      statDir(p);
      break;
    }
    default:
      usage();
  }
}

main();
