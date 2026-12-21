#!/usr/bin/env node
/** Bundles the browser build with esbuild: src/game/main.ts -> web/dist/app.js */
import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';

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
