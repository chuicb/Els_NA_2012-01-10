/**
 * Optional artwork layer.
 *
 * If `tools/extractArt.ts` has been run, `out/assets/` holds a curated set of
 * real client illustrations converted from the `.kom` archives (TGA/DDS ->
 * PNG) plus a manifest. The scenes upgrade themselves with that art when it is
 * available and fall back to the procedural look when it is not, so the
 * repository stays asset-free while a local run looks like the original.
 */
export interface ArtImage {
  image: CanvasImageSource;
  width: number;
  height: number;
}

export type ArtSet = Record<string, ArtImage>;
export type ArtLoader = (url: string) => Promise<ArtImage>;

export interface ArtManifest {
  generatedFrom?: string;
  images: Record<string, { file: string; width: number; height: number }>;
}

export const emptyArt = (): ArtSet => ({});

/** Loads `manifest.json` + images; resolves to `{}` when the folder is absent. */
export async function loadArt(base: string, loader: ArtLoader, fetchImpl?: typeof fetch): Promise<ArtSet> {
  const doFetch = fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  if (!doFetch) return emptyArt();
  try {
    const response = await doFetch(`${base}/manifest.json`, { cache: 'no-cache' });
    if (!response.ok) return emptyArt();
    const manifest = (await response.json()) as ArtManifest;
    const entries = Object.entries(manifest.images ?? {});
    const loaded = await Promise.all(
      entries.map(async ([key, info]) => {
        try {
          const art = await loader(`${base}/${info.file}`);
          return [key, art] as const;
        } catch {
          return null;
        }
      }),
    );
    const art: ArtSet = {};
    for (const entry of loaded) if (entry) art[entry[0]] = entry[1];
    return art;
  } catch {
    return emptyArt();
  }
}

export const hasArt = (art: ArtSet | undefined, key: string): boolean => Boolean(art && art[key]);

export interface DrawArtOptions {
  alpha?: number;
  /** Extra darkening applied on top (0..1). */
  shade?: number;
  /** Vertical focus 0 (top) .. 1 (bottom) used when cover-cropping. */
  focusY?: number;
  /** Horizontal focus 0 (left) .. 1 (right) used when cover-cropping. */
  focusX?: number;
  /** Extra zoom (>= 1) before cropping. */
  zoom?: number;
}

/** Draws an image "cover"-fitted into the given box. Returns false if absent. */
export function drawArt(
  ctx: CanvasRenderingContext2D,
  art: ArtSet | undefined,
  key: string,
  x: number,
  y: number,
  width: number,
  height: number,
  opts: DrawArtOptions = {},
): boolean {
  const entry = art?.[key];
  if (!entry) return false;
  const scale = Math.max(width / entry.width, height / entry.height) * (opts.zoom ?? 1);
  const w = entry.width * scale;
  const h = entry.height * scale;
  const dx = x - (w - width) * (opts.focusX ?? 0.5);
  const dy = y - (h - height) * (opts.focusY ?? 0.5);

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.globalAlpha = opts.alpha ?? 1;
  ctx.drawImage(entry.image, dx, dy, w, h);
  ctx.globalAlpha = 1;
  if (opts.shade) {
    ctx.fillStyle = `rgba(8,6,14,${opts.shade})`;
    ctx.fillRect(x, y, width, height);
  }
  ctx.restore();
  return true;
}
