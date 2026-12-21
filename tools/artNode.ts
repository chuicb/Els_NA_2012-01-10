/** Loads `out/assets` into an ArtSet for the headless harnesses. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadImage } from '@napi-rs/canvas';
import type { ArtSet } from '../src/game/art.ts';

export async function loadArtNode(dir = 'out/assets'): Promise<ArtSet> {
  const art: ArtSet = {};
  let manifest: { images: Record<string, { file: string }> };
  try {
    manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  } catch {
    return art;
  }
  for (const [key, info] of Object.entries(manifest.images ?? {})) {
    try {
      const image = await loadImage(await readFile(join(dir, info.file)));
      art[key] = { image, width: image.width, height: image.height };
    } catch {
      /* keep going: a missing image just means the procedural fallback */
    }
  }
  return art;
}
