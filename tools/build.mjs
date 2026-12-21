#!/usr/bin/env node
/** Bundles the browser build with esbuild: src/game/main.ts -> web/dist/app.js */
import { build } from 'esbuild';
import { cp, mkdir, stat } from 'node:fs/promises';

await mkdir('web/dist', { recursive: true });
const result = await build({
  entryPoints: ['src/game/main.ts'],
  bundle: true,
  format: 'esm',
  target: 'es2020',
  outfile: 'web/dist/app.js',
  sourcemap: true,
  logLevel: 'info',
});
if (result.errors.length) process.exitCode = 1;
console.log('built web/dist/app.js');

// Ship the extracted retail art next to the bundle when it has been generated.
// (out/assets is produced by tools/extractArt.ts and never committed.)
try {
  await stat('out/assets/manifest.json');
  await cp('out/assets', 'web/assets', { recursive: true });
  console.log('copied out/assets -> web/assets');
} catch {
  console.log('no out/assets — the prototype will fall back to procedural art');
}
