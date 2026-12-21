#!/usr/bin/env node
/**
 * kom — command line toolkit for Elsword "KOG GC TEAM MASSFILE V.0.3." archives.
 *
 *   node src/kom/cli.ts list   data/data001.kom
 *   node src/kom/cli.ts find   --root data benders
 *   node src/kom/cli.ts extract data/data002.kom --out out/extract --match gate
 *   node src/kom/cli.ts stats  --root data
 *   node src/kom/cli.ts verify --root data --deep
 *   node src/kom/cli.ts pack   out/repack.kom --add some/folder
 */
import { readdir, mkdir, writeFile, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { openAsBlob } from 'node:fs';
import { KomArchive, buildKom, parseKomHeader, type KomEntry } from './kom.ts';

const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name: string, fallback = ''): string => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const has = (name: string): boolean => argv.includes(`--${name}`);
const positional = argv.slice(1).filter((a) => !a.startsWith('--') && !argv[argv.indexOf(a) - 1]?.startsWith('--'));

const human = (n: number): string => {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
};

async function archives(root: string): Promise<string[]> {
  const out: string[] = [];
  for (const f of await readdir(root)) if (f.toLowerCase().endsWith('.kom')) out.push(join(root, f));
  return out.sort();
}

async function withArchive<T>(path: string, fn: (a: KomArchive) => Promise<T>): Promise<T> {
  const a = await KomArchive.openFile(path);
  try {
    return await fn(a);
  } finally {
    await a.close();
  }
}

async function cmdList(): Promise<void> {
  const path = positional[0];
  if (!path) throw new Error('usage: kom list <archive.kom>');
  await withArchive(path, async (a) => {
    console.log(`${basename(path)}  v${a.header.version}  entries=${a.count}  ` +
      `keys=${a.header.keyA.toString(16)}/${a.header.keyB.toString(16)}  dir=${a.header.xmlLength}B`);
    console.log('  idx  compressed     size  name');
    a.entries.forEach((e, i) => {
      console.log(`  ${String(i).padStart(3)}  ${String(e.compressedSize).padStart(10)}  ${String(e.size).padStart(8)}  ${e.name}`);
    });
  });
}

async function cmdFind(): Promise<void> {
  const root = flag('root', 'data');
  const needle = (positional[0] ?? '').toLowerCase();
  if (!needle) throw new Error('usage: kom find <substring> [--root data]');
  let hits = 0;
  for (const path of await archives(root)) {
    await withArchive(path, async (a) => {
      for (const e of a.entries) {
        if (e.name.toLowerCase().includes(needle)) {
          hits++;
          console.log(`${basename(path).padEnd(14)} ${human(e.size).padStart(9)}  ${e.name}`);
        }
      }
    });
  }
  console.log(`\n${hits} match(es)`);
}

async function cmdExtract(): Promise<void> {
  const path = positional[0];
  if (!path) throw new Error('usage: kom extract <archive.kom> [--out dir] [--match substr]');
  const outDir = resolve(flag('out', 'out/extract'));
  const match = flag('match').toLowerCase();
  await mkdir(outDir, { recursive: true });
  await withArchive(path, async (a) => {
    let n = 0;
    let bytes = 0;
    for (const e of a.entries) {
      if (match && !e.name.toLowerCase().includes(match)) continue;
      const data = await a.read(e);
      await writeFile(join(outDir, e.name), data);
      n++;
      bytes += data.length;
    }
    console.log(`extracted ${n} file(s), ${human(bytes)} -> ${outDir}`);
  });
}

async function cmdStats(): Promise<void> {
  const root = flag('root', 'data');
  const ext = new Map<string, { count: number; raw: number; size: number }>();
  let files = 0;
  let raw = 0;
  let declared = 0;
  const list = await archives(root);
  for (const path of list) {
    await withArchive(path, async (a) => {
    files += a.count;
    raw += a.payloadBytes;
    declared += a.declaredBytes;
    for (const e of a.entries) {
      const k = (extname(e.name).slice(1) || '(none)').toLowerCase();
      const rec = ext.get(k) ?? { count: 0, raw: 0, size: 0 };
      rec.count++;
      rec.raw += e.compressedSize;
      rec.size += e.size;
      ext.set(k, rec);
    }
    });
  }
  console.log(`archives     ${list.length}`);
  console.log(`files        ${files}`);
  console.log(`stored       ${human(raw)}`);
  console.log(`uncompressed ${human(declared)}  (ratio ${(raw / Math.max(1, declared) * 100).toFixed(1)}%)`);
  console.log('\next      files      stored   unpacked');
  for (const [k, v] of [...ext.entries()].sort((a, b) => b[1].size - a[1].size)) {
    console.log(`${k.padEnd(8)} ${String(v.count).padStart(6)} ${human(v.raw).padStart(11)} ${human(v.size).padStart(11)}`);
  }
}

async function cmdVerify(): Promise<void> {
  const root = flag('root', 'data');
  const deep = has('deep');
  let bad = 0;
  let checked = 0;
  let inflated = 0;
  let bytesOut = 0;
  for (const path of await archives(root)) {
    const info = await stat(path);
    const a = await KomArchive.openFile(path);
    try {
    const h = a.header;
    const problems: string[] = [];
    if (h.entries.length !== h.entryCount) problems.push(`directory says ${h.entryCount} entries, parsed ${h.entries.length}`);
    if (h.payloadOffset + a.payloadBytes !== info.size) {
      problems.push(`payload ${a.payloadBytes}B at ${h.payloadOffset} does not end at EOF ${info.size}`);
    }
    if (problems.length === 0 && deep) {
      for (const e of h.entries) {
        try {
          const data = await a.read(e);
          if (e.size !== data.length) problems.push(`${e.name}: ${data.length} != ${e.size}`);
          inflated++;
          bytesOut += data.length;
        } catch (err) {
          problems.push(`${e.name}: ${(err as Error).message}`);
        }
        checked++;
      }
    }
    if (problems.length) {
      bad++;
      console.log(`FAIL ${basename(path)}`);
      for (const p of problems.slice(0, 5)) console.log(`     - ${p}`);
    }
    } finally {
      await a.close();
    }
  }
  console.log(
    `${bad === 0 ? 'OK' : 'FAILURES'} — ${bad} bad archive(s); ` +
      `${deep ? `${checked} entries inflated, ${human(bytesOut)} recovered` : 'header check only (use --deep to inflate all payloads)'}`,
  );
  if (bad) process.exitCode = 1;
}

async function cmdPack(): Promise<void> {
  const out = positional[0];
  if (!out) throw new Error('usage: kom pack <out.kom> --add <folder>');
  const dir = flag('add');
  if (!dir) throw new Error('need --add <folder>');
  const items = [];
  for (const f of (await readdir(dir, { recursive: true })) as string[]) {
    const p = join(dir, f);
    const st = await stat(p);
    if (!st.isFile()) continue;
    const blob = await openAsBlob(p);
    items.push({ name: basename(f), data: new Uint8Array(await blob.arrayBuffer()) });
  }
  const bytes = await buildKom(items);
  await mkdir(resolve(out, '..'), { recursive: true });
  await writeFile(out, bytes);
  // Re-parse what we just wrote to prove the writer round-trips.
  const check = parseKomHeader(bytes);
  console.log(`wrote ${out}: ${check.entries.length} entries, ${human(bytes.length)}`);
}

async function main(): Promise<void> {
  switch (cmd) {
    case 'list':
      return cmdList();
    case 'find':
      return cmdFind();
    case 'extract':
      return cmdExtract();
    case 'stats':
      return cmdStats();
    case 'verify':
      return cmdVerify();
    case 'pack':
      return cmdPack();
    default:
      console.log(`kom — Elsword KOM v0.3 toolkit

  kom list    <archive.kom>                     inspect the directory
  kom find    <substring> [--root data]         search file names across archives
  kom extract <archive.kom> [--out dir] [--match s]
  kom stats   [--root data]                     inventory of the shipped data set
  kom verify  [--root data] [--deep]            structural (and payload) validation
  kom pack    <out.kom> --add <folder>          write a v0.3 archive`);
  }
}

main().catch((err) => {
  console.error(`error: ${(err as Error).message}`);
  process.exitCode = 1;
});

export type { KomEntry };
