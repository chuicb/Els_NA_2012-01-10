#!/usr/bin/env node
/**
 * Extracts a curated set of real art from the retail archives and converts it
 * to PNG under `out/assets/` together with a manifest. The web build picks the
 * manifest up at runtime and upgrades the procedural scenes with the original
 * artwork; when `out/assets` is missing everything still runs, procedurally.
 *
 * Nothing extracted here is committed — it is your copy of the game's assets,
 * converted on your machine.
 *
 *   node --experimental-strip-types tools/extractArt.ts
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { KomArchive } from '../src/kom/kom.ts';
import { decodeImage, encodePng, resizeImage } from '../src/kom/image.ts';

interface Pick {
  key: string;
  /** Either a loose file under data/ or [archive, name] inside data/*.kom */
  from: string | [string, string];
  width: number;
}

const PICKS: Pick[] = [
  // Title uses the client's own Ruben ("El Tree") loading illustration.
  { key: 'title', from: ['data058.kom', 'HQ_LoadingDungeon_EL_TREE1.TGA'], width: 1024 },
  // Character-select panels: one real background per playable character.
  { key: 'char.elsword', from: ['data051.kom', 'DLG_Background_Elsword.tga'], width: 512 },
  { key: 'char.aisha', from: ['data051.kom', 'DLG_Background_Aisha.tga'], width: 512 },
  { key: 'char.rena', from: ['data051.kom', 'DLG_Background_Rena.tga'], width: 512 },
  // Village (field) backdrop — Besma, a town that exists in this build.
  { key: 'village', from: ['data065.kom', 'DLG_Background_Besma1.tga'], width: 1024 },
  // Dungeon rooms, in order of the stage definition.
  { key: 'room.0', from: ['data058.kom', 'HQ_LoadingDungeon_EL_TREE1.TGA'], width: 1024 },
  { key: 'room.1', from: ['data058.kom', 'HQ_LoadingDungeon_EL_TREE_TWILLIGHT1.TGA'], width: 1024 },
];

const outDir = 'out/assets';
await mkdir(outDir, { recursive: true });

const archives = new Map<string, KomArchive>();
const manifest: Record<string, { file: string; width: number; height: number }> = {};

for (const pick of PICKS) {
  let bytes: Uint8Array;
  let sourceName: string;
  if (Array.isArray(pick.from)) {
    const [archiveName, entryName] = pick.from;
    let archive = archives.get(archiveName);
    if (!archive) {
      archive = await KomArchive.openFile(join('data', archiveName));
      archives.set(archiveName, archive);
    }
    bytes = await archive.read(entryName);
    sourceName = `${archiveName}:${entryName}`;
  } else {
    bytes = new Uint8Array(await readFile(pick.from));
    sourceName = pick.from;
  }

  const image = decodeImage(sourceName, bytes);
  const scaled = resizeImage(image, pick.width);
  const png = await encodePng(scaled);
  const file = `${pick.key.replace(/\./g, '-')}.png`;
  await writeFile(join(outDir, file), png);
  manifest[pick.key] = { file, width: scaled.width, height: scaled.height };
  console.log(`${pick.key.padEnd(14)} ${sourceName.padEnd(52)} ${image.width}x${image.height} -> ${scaled.width}x${scaled.height}  ${(png.length / 1024).toFixed(0)} KiB`);
}

await writeFile(join(outDir, 'manifest.json'), `${JSON.stringify({ generatedFrom: 'data/*.kom', images: manifest }, null, 2)}\n`);
for (const archive of archives.values()) await archive.close();
console.log(`\nwrote ${Object.keys(manifest).length} image(s) + manifest.json to ${outDir}/`);
