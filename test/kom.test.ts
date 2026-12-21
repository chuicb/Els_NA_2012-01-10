/**
 * KOM toolkit tests, run against the retail archives that ship in `data/`.
 *   node --experimental-strip-types --test test/*.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  KomArchive,
  buildKom,
  crc32,
  memorySource,
  parseKomHeader,
} from '../src/kom/kom.ts';

const DATA = 'data';
const hasData = async (): Promise<boolean> => {
  try {
    await stat(join(DATA, 'data001.kom'));
    return true;
  } catch {
    return false;
  }
};

test('crc32 matches the reference implementation', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array()), 0);
});

test('directory of data001.kom parses exactly as the header claims', async (t) => {
  if (!(await hasData())) return t.skip('retail data not present');
  const archive = await KomArchive.openFile(join(DATA, 'data001.kom'));
  try {
    const h = archive.header;
    assert.equal(h.version, 1);
    assert.equal(h.entries.length, h.entryCount);
    assert.equal(h.entryCount, 7);
    assert.equal(h.xml.startsWith('<?xml'), true);
    assert.equal(h.entries[0].name, 'DLG_Guide_Skill_Popup.lua');

    // payloads are packed back to back with no padding
    let expected = h.payloadOffset;
    for (const e of h.entries) {
      assert.equal(e.offset, expected);
      expected += e.compressedSize;
    }
    const info = await stat(join(DATA, 'data001.kom'));
    assert.equal(expected, info.size);
  } finally {
    await archive.close();
  }
});

test('payloads inflate to their declared size and content', async (t) => {
  if (!(await hasData())) return t.skip('retail data not present');
  const archive = await KomArchive.openFile(join(DATA, 'data001.kom'));
  try {
    const tet = await archive.read('DLG_UI_Arbor_Day_Event01.TET');
    const text = new TextDecoder('utf-8').decode(tet);
    assert.ok(text.startsWith('-- lua header'), text.slice(0, 40));

    const tga = await archive.read('DLG_UI_Arbor_Day_Event01.tga');
    assert.equal(tga.length, 1048620);
    assert.equal(tga[2], 2); // uncompressed true colour
    const view = new DataView(tga.buffer, tga.byteOffset, tga.byteLength);
    assert.equal(view.getUint16(12, true), 512); // width
    assert.equal(view.getUint16(14, true), 512); // height
    assert.equal(tga[16], 32); // bits per pixel
  } finally {
    await archive.close();
  }
});

test('every shipped archive has a consistent directory', async (t) => {
  if (!(await hasData())) return t.skip('retail data not present');
  const files = (await readdir(DATA)).filter((f) => f.toLowerCase().endsWith('.kom')).sort();
  assert.ok(files.length > 100, `expected the full data set, found ${files.length}`);
  let entries = 0;
  for (const f of files) {
    const path = join(DATA, f);
    const archive = await KomArchive.openFile(path);
    try {
      const h = archive.header;
      const info = await stat(path);
      assert.equal(h.entries.length, h.entryCount, `${f}: directory count`);
      assert.equal(h.payloadOffset + archive.payloadBytes, info.size, `${f}: payload does not end at EOF`);
      entries += h.entryCount;
    } finally {
      await archive.close();
    }
  }
  assert.ok(entries > 50000, `expected >50k entries, got ${entries}`);
});

test('writer round-trips through the reader', async () => {
  const files = [
    { name: 'hello.txt', data: new TextEncoder().encode('hello kom') },
    { name: 'empty.bin', data: new Uint8Array() },
    { name: 'pattern.bin', data: new Uint8Array(5000).map((_, i) => (i * 37) & 0xff) },
  ];
  const bytes = await buildKom(files);
  const header = parseKomHeader(bytes);
  assert.equal(header.entryCount, 3);
  const archive = await KomArchive.open(memorySource(bytes));
  for (const f of files) {
    const out = await archive.read(f.name);
    assert.deepEqual(Array.from(out), Array.from(f.data));
  }
});
