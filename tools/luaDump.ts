#!/usr/bin/env node
/**
 * Lua payload tool: decrypts, parses, disassembles and searches the client's
 * own scripts (Lua 5.1 bytecode XOR'd with the key from `sub_40FE30`).
 *
 *   node --experimental-strip-types tools/luaDump.ts dump data001.kom:DLG_ChatBox.lua
 *   node --experimental-strip-types tools/luaDump.ts strings <ref>
 *   node --experimental-strip-types tools/luaDump.ts find HUD
 *   node --experimental-strip-types tools/luaDump.ts extract [outDir]
 *   node --experimental-strip-types tools/luaDump.ts stats
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { KomArchive } from '../src/kom/kom.ts';
import { decodeLua, disassemble, isLuaBytecode, luaNumbers, luaStrings, parseLuaChunk } from '../src/kom/lua.ts';

const DATA = 'data';

const archives = (): string[] =>
  readdirSync(DATA)
    .filter((name) => name.endsWith('.kom'))
    .sort();

async function withArchive<T>(name: string, fn: (kom: KomArchive) => Promise<T>): Promise<T> {
  const kom = await KomArchive.openFile(join(DATA, name));
  try {
    return await fn(kom);
  } finally {
    await kom.close();
  }
}

/** Every `.lua` in the data set, lazily yielded archive by archive. */
async function* luaEntries(): AsyncGenerator<{ archive: string; name: string; bytes: Uint8Array }> {
  for (const archive of archives()) {
    await withArchive(archive, async (kom) => {
      for (const entry of kom.entries) {
        if (!entry.name.toLowerCase().endsWith('.lua')) continue;
        if (entry.size > 2_000_000) continue;
        yieldPending.push({ archive, name: entry.name, bytes: await kom.read(entry) });
      }
    });
    for (const item of yieldPending.splice(0)) yield item;
  }
}
const yieldPending: { archive: string; name: string; bytes: Uint8Array }[] = [];

function parseRef(ref: string): { archive: string; name: string } {
  const [archive, ...rest] = ref.split(':');
  const name = rest.join(':');
  return { archive: archive.endsWith('.kom') ? archive : `${archive}.kom`, name };
}

const [, , command = 'stats', ...args] = process.argv;

if (command === 'dump' || command === 'strings' || command === 'numbers') {
  const ref = parseRef(args[0] ?? '');
  await withArchive(ref.archive, async (kom) => {
    const bytes = await kom.read(ref.name);
    const decoded = decodeLua(bytes);
    if (decoded.text) {
      console.log(`text Lua (${bytes.length} bytes)\n`);
      console.log(new TextDecoder('utf-8').decode(decoded.bytes));
      return;
    }
    const chunk = parseLuaChunk(decoded.bytes);
    const main = chunk.main;
    console.log(`# ${ref.archive}:${ref.name}`);
    console.log(
      `  encrypted ${decoded.encrypted} · Lua ${chunk.version.toString(16)} · ${decoded.bytes.length} bytes · ` +
        `${main.code.length} instructions · ${main.constants.length} constants · ${main.protos.length} nested protos`,
    );
    console.log(`  source ${main.source}`);
    if (command === 'dump') {
      console.log('');
      console.log(disassemble(main).join('\n'));
    } else if (command === 'strings') {
      for (const value of luaStrings(main)) console.log(value);
    } else {
      for (const value of luaNumbers(main)) console.log(value);
    }
  });
} else if (command === 'find') {
  const needle = (args[0] ?? '').toLowerCase();
  if (!needle) throw new Error('usage: find <substring>');
  let hits = 0;
  for await (const item of luaEntries()) {
    const decoded = decodeLua(item.bytes);
    if (decoded.text) continue;
    let strings: string[];
    try {
      strings = luaStrings(parseLuaChunk(decoded.bytes).main);
    } catch {
      continue;
    }
    const matched = strings.filter((value) => value.toLowerCase().includes(needle));
    if (matched.length === 0) continue;
    hits++;
    console.log(`${item.archive}:${item.name}  (${matched.length} strings)`);
    for (const value of matched.slice(0, 6)) console.log(`    ${JSON.stringify(value)}`);
  }
  console.log(`\n${hits} script(s) matched ${JSON.stringify(needle)}`);
} else if (command === 'extract') {
  const outDir = args[0] ?? 'out/lua';
  mkdirSync(outDir, { recursive: true });
  let count = 0;
  let encrypted = 0;
  for await (const item of luaEntries()) {
    const decoded = decodeLua(item.bytes);
    if (decoded.encrypted) encrypted++;
    if (isLuaBytecode(decoded.bytes)) {
      const chunk = parseLuaChunk(decoded.bytes);
      const text = [`-- ${item.archive}:${item.name}`, `-- source ${chunk.main.source}`, '', ...disassemble(chunk.main)].join('\n');
      writeFileSync(join(outDir, `${item.name.replace(/[\\/]/g, '_')}.dis`), text);
    }
    writeFileSync(join(outDir, item.name.replace(/[\\/]/g, '_')), decoded.bytes);
    count++;
  }
  console.log(`extracted ${count} script(s) (${encrypted} were XOR-encrypted) -> ${outDir}`);
} else if (command === 'stats') {
  let total = 0;
  let encrypted = 0;
  let bytecode = 0;
  let plain = 0;
  let bytesIn = 0;
  for await (const item of luaEntries()) {
    total++;
    bytesIn += item.bytes.length;
    const decoded = decodeLua(item.bytes);
    if (decoded.encrypted) encrypted++;
    if (decoded.text) plain++;
    else bytecode++;
  }
  console.log(`scripts      ${total}`);
  console.log(`encrypted    ${encrypted}`);
  console.log(`bytecode     ${bytecode}`);
  console.log(`plain text   ${plain}`);
  console.log(`bytes        ${(bytesIn / 1024 / 1024).toFixed(1)} MiB`);
} else {
  console.log('usage: luaDump.ts <dump|strings|numbers|find|extract|stats> [arg]');
}
