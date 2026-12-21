#!/usr/bin/env node
/** Decodes a TGA/DDS (from disk or out of an archive) into a PNG. */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { decodeImage, encodePng, resizeImage } from '../src/kom/image.ts';

const [input, output, widthArg] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: convertImage.ts <input.tga|input.dds> <output.png> [maxWidth]');
  process.exit(1);
}
const bytes = new Uint8Array(await readFile(input));
const image = decodeImage(input, bytes);
const out = widthArg ? resizeImage(image, Number(widthArg)) : image;
const png = await encodePng(out);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, png);
console.log(`${input} -> ${output}  ${image.width}x${image.height} => ${out.width}x${out.height}  ${png.length} bytes`);
