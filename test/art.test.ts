/**
 * Codec + artwork-layer tests: synthetic TGA/DDS headers decode to the exact
 * RGBA they describe, and the art loader degrades gracefully.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeImage, decodeTga, encodePng, resizeImage, type Image } from '../src/kom/image.ts';
import { drawArt, emptyArt, hasArt, loadArt } from '../src/game/art.ts';

/** Minimal uncompressed 24-bit TGA, top-left origin. */
function makeTga(width: number, height: number, pixels: [number, number, number][]): Uint8Array {
  const body = new Uint8Array(width * height * 3);
  pixels.forEach(([r, g, b], i) => {
    body[i * 3] = b; // TGA stores BGR
    body[i * 3 + 1] = g;
    body[i * 3 + 2] = r;
  });
  const header = new Uint8Array(18);
  header[2] = 2; // uncompressed true-colour
  header[12] = width & 0xff;
  header[13] = width >> 8;
  header[14] = height & 0xff;
  header[15] = height >> 8;
  header[16] = 24;
  header[17] = 0x20; // top-left origin
  const out = new Uint8Array(18 + body.length);
  out.set(header, 0);
  out.set(body, 18);
  return out;
}

/** Minimal uncompressed A8R8G8B8 DDS. */
function makeDds(width: number, height: number, argb: number): Uint8Array {
  const out = new Uint8Array(128 + width * height * 4);
  const view = new DataView(out.buffer);
  out.set([0x44, 0x44, 0x53, 0x20], 0); // "DDS "
  view.setUint32(4, 124, true);
  view.setUint32(12, height, true);
  view.setUint32(16, width, true);
  view.setUint32(76, 32, true); // pixel format size
  view.setUint32(80, 0x41, true); // RGB | ALPHAPIXELS
  view.setUint32(88, 32, true); // bits per pixel
  view.setUint32(92, 0x00ff0000, true); // R
  view.setUint32(96, 0x0000ff00, true); // G
  view.setUint32(100, 0x000000ff, true); // B
  view.setUint32(104, 0xff000000, true); // A
  for (let i = 0; i < width * height; i++) view.setUint32(128 + i * 4, argb, true);
  return out;
}

test('tga decodes 24-bit pixels in the right order (BGR in, RGBA out)', () => {
  const image = decodeTga(
    makeTga(2, 1, [
      [255, 0, 0],
      [0, 128, 255],
    ]),
  );
  assert.equal(image.width, 2);
  assert.equal(image.height, 1);
  assert.deepEqual([...image.rgba.slice(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...image.rgba.slice(4, 8)], [0, 128, 255, 255]);
});

test('dds decodes A8R8G8B8 masks', () => {
  const image = decodeImage('plain.dds', makeDds(1, 1, 0xff3366cc));
  assert.equal(image.width, 1);
  assert.equal(image.height, 1);
  assert.deepEqual([...image.rgba], [0x33, 0x66, 0xcc, 0xff]);
});

test('unknown image extensions are rejected instead of guessed', () => {
  assert.throws(() => decodeImage('atlas.xet', new Uint8Array(16)), /unsupported/);
});

test('resizeImage area-averages down and leaves small images alone', () => {
  const src: Image = {
    width: 2,
    height: 1,
    rgba: new Uint8Array([0, 0, 0, 255, 200, 200, 200, 255]),
  };
  const half = resizeImage(src, 1);
  assert.equal(half.width, 1);
  assert.equal(half.height, 1);
  assert.ok(Math.abs(half.rgba[0] - 100) <= 1, `expected ~100, got ${half.rgba[0]}`);
  assert.equal(resizeImage(src, 4), src); // never upscales
});

test('encodePng writes a valid PNG signature and IHDR', async () => {
  const png = await encodePng({ width: 1, height: 1, rgba: new Uint8Array([1, 2, 3, 255]) });
  assert.deepEqual([...png.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.deepEqual([...png.slice(12, 16)], [0x49, 0x48, 0x44, 0x52]); // IHDR
  const view = new DataView(png.buffer, png.byteOffset);
  assert.equal(view.getUint32(16), 1); // width
  assert.equal(view.getUint32(20), 1); // height
});

test('loadArt degrades to an empty set when /assets is absent', async () => {
  const art = await loadArt(
    '/assets',
    async () => {
      throw new Error('offline');
    },
    async () => ({ ok: false }) as Response,
  );
  assert.equal(hasArt(art, 'title'), false);
  assert.deepEqual(Object.keys(art), []);
});

test('loadArt loads every manifest entry once', async () => {
  const requested: string[] = [];
  const art = await loadArt(
    '/assets',
    async (url) => {
      requested.push(url);
      return { image: {} as CanvasImageSource, width: 512, height: 512 };
    },
    async () =>
      ({
        ok: true,
        json: async () => ({ images: { title: { file: 'title.png', width: 512, height: 512 } } }),
      }) as unknown as Response,
  );
  assert.deepEqual(requested, ['/assets/title.png']);
  assert.equal(hasArt(art, 'title'), true);
});

test('loadArt skips an image that fails to decode', async () => {
  const art = await loadArt(
    '/assets',
    async () => {
      throw new Error('bad png');
    },
    async () =>
      ({
        ok: true,
        json: async () => ({ images: { title: { file: 'title.png', width: 512, height: 512 } } }),
      }) as unknown as Response,
  );
  assert.equal(hasArt(art, 'title'), false);
});

test('drawArt is a no-op for a missing key and clips a present one', () => {
  const calls: string[] = [];
  const ctx = {
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    drawImage: () => calls.push('drawImage'),
    beginPath: () => calls.push('beginPath'),
    rect: () => calls.push('rect'),
    clip: () => calls.push('clip'),
    fillRect: () => calls.push('fillRect'),
    set globalAlpha(_value: number) {
      calls.push('alpha');
    },
    set fillStyle(_value: string) {
      calls.push('fillStyle');
    },
  } as unknown as CanvasRenderingContext2D;

  assert.equal(drawArt(ctx, emptyArt(), 'title', 0, 0, 100, 100), false);
  assert.equal(calls.length, 0);

  const art = { title: { image: {} as CanvasImageSource, width: 512, height: 512 } };
  assert.equal(drawArt(ctx, art, 'title', 0, 0, 100, 100, { zoom: 1.4, shade: 0.3 }), true);
  assert.ok(calls.includes('drawImage'));
  assert.ok(calls.includes('clip'));
  assert.ok(calls.includes('fillRect')); // the shade overlay
  assert.ok(calls.includes('restore'));
});
