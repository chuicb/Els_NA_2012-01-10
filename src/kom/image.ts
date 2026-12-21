/**
 * Minimal image codecs for the assets inside the archives.
 *
 * The retail client stores textures as uncompressed/RLE TGA (UI art, effects)
 * and DDS (DXT1/3/5 mip-chained textures for meshes and stages). Nothing here
 * depends on a native library, so the same code runs in Node tools and could
 * run in the browser.
 */

export interface Image {
  width: number;
  height: number;
  /** RGBA8, row-major, top-left origin. */
  rgba: Uint8Array;
}

const u16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number): number =>
  (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/* ------------------------------------------------------------------ */
/* TGA                                                                 */
/* ------------------------------------------------------------------ */

/**
 * Truevision TGA: types 2 (uncompressed true colour) and 10 (RLE true colour),
 * 24/32 bpp, both origin orientations. That covers every TGA in the archives
 * that was sampled.
 */
export function decodeTga(bytes: Uint8Array): Image {
  const idLength = bytes[0];
  const colorMapType = bytes[1];
  const imageType = bytes[2];
  if (colorMapType !== 0) throw new Error('TGA: colour-mapped images are not supported');
  if (imageType !== 2 && imageType !== 10) throw new Error(`TGA: unsupported image type ${imageType}`);

  const width = u16(bytes, 12);
  const height = u16(bytes, 14);
  const bpp = bytes[16];
  const descriptor = bytes[17];
  if (bpp !== 24 && bpp !== 32) throw new Error(`TGA: unsupported bit depth ${bpp}`);
  const bytesPerPixel = bpp / 8;
  const topDown = (descriptor & 0x20) !== 0;

  const out = new Uint8Array(width * height * 4);
  let src = 18 + idLength + u16(bytes, 0) /* colour map length, always 0 here */;
  const pixels = width * height;
  let written = 0;

  const put = (offset: number, s: number): void => {
    const d = offset * 4;
    out[d] = bytes[s + 2];
    out[d + 1] = bytes[s + 1];
    out[d + 2] = bytes[s];
    out[d + 3] = bytesPerPixel === 4 ? bytes[s + 3] : 255;
  };

  const rowOf = (pixelIndex: number): number => {
    const row = Math.floor(pixelIndex / width);
    return topDown ? row : height - 1 - row;
  };

  if (imageType === 2) {
    for (let p = 0; p < pixels; p++) {
      const row = rowOf(p);
      const col = p % width;
      put(row * width + col, src);
      src += bytesPerPixel;
    }
  } else {
    while (written < pixels) {
      const header = bytes[src++];
      const count = (header & 0x7f) + 1;
      if (header & 0x80) {
        const value = src;
        src += bytesPerPixel;
        for (let i = 0; i < count && written < pixels; i++, written++) {
          const row = rowOf(written);
          put(row * width + (written % width), value);
        }
      } else {
        for (let i = 0; i < count && written < pixels; i++, written++) {
          const row = rowOf(written);
          put(row * width + (written % width), src);
          src += bytesPerPixel;
        }
      }
    }
  }
  return { width, height, rgba: out };
}

/* ------------------------------------------------------------------ */
/* DDS (DXT1 / DXT3 / DXT5 / A8R8G8B8)                                 */
/* ------------------------------------------------------------------ */

const DDS_MAGIC = 0x20534444; // 'DDS '

interface SurfaceInfo {
  width: number;
  height: number;
  fourCC: string;
  rgbBits: number;
  offset: number;
}

const parseDds = (bytes: Uint8Array): SurfaceInfo => {
  if (u32(bytes, 0) !== DDS_MAGIC) throw new Error('DDS: bad magic');
  const height = u32(bytes, 12);
  const width = u32(bytes, 16);
  const pfFlags = u32(bytes, 80);
  const fourCC = String.fromCharCode(bytes[84], bytes[85], bytes[86], bytes[87]);
  const rgbBits = u32(bytes, 88);
  const hasDxt = (pfFlags & 0x4) !== 0;
  return { width, height, fourCC: hasDxt ? fourCC : 'RGB ', rgbBits, offset: 128 };
};

const rgb565 = (v: number): [number, number, number] => [
  ((v >> 11) & 0x1f) * 8 + 4,
  ((v >> 5) & 0x3f) * 4 + 2,
  (v & 0x1f) * 8 + 4,
];

function decodeDxt(bytes: Uint8Array, info: SurfaceInfo, kind: 'DXT1' | 'DXT3' | 'DXT5'): Image {
  const { width, height } = info;
  const out = new Uint8Array(width * height * 4);
  const blockBytes = kind === 'DXT1' ? 8 : 16;
  const blocksX = Math.ceil(width / 4);
  const blocksY = Math.ceil(height / 4);
  let src = info.offset;

  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      const colorOffset = kind === 'DXT1' ? src : src + 8;
      const c0 = u16(bytes, colorOffset);
      const c1 = u16(bytes, colorOffset + 2);
      const colors: [number, number, number, number][] = [];
      const [r0, g0, b0] = rgb565(c0);
      const [r1, g1, b1] = rgb565(c1);
      colors.push([r0, g0, b0, 255], [r1, g1, b1, 255]);
      if (c0 > c1 || kind !== 'DXT1') {
        colors.push([(2 * r0 + r1) / 3, (2 * g0 + g1) / 3, (2 * b0 + b1) / 3, 255]);
        colors.push([(r0 + 2 * r1) / 3, (g0 + 2 * g1) / 3, (b0 + 2 * b1) / 3, 255]);
      } else {
        colors.push([(r0 + r1) / 2, (g0 + g1) / 2, (b0 + b1) / 2, 255]);
        colors.push([0, 0, 0, 0]);
      }

      const indices = u32(bytes, colorOffset + 4);
      // Alpha blocks for DXT3 (explicit 4-bit) and DXT5 (two-endpoint).
      const alpha: number[] = [];
      if (kind === 'DXT3') {
        const a0 = u32(bytes, src);
        const a1 = u32(bytes, src + 4);
        for (let i = 0; i < 8; i++) {
          const byte = i < 4 ? (a0 >> (i * 8)) & 0xff : (a1 >> ((i - 4) * 8)) & 0xff;
          alpha.push((byte & 0x0f) * 17, ((byte >> 4) & 0x0f) * 17);
        }
      } else if (kind === 'DXT5') {
        const a0 = bytes[src];
        const a1 = bytes[src + 1];
        const table = [a0, a1];
        if (a0 > a1) {
          for (let i = 1; i <= 6; i++) table.push(((7 - i) * a0 + i * a1) / 7);
        } else {
          for (let i = 1; i <= 4; i++) table.push(((5 - i) * a0 + i * a1) / 5);
          table.push(0, 255);
        }
        let bits = 0n;
        for (let i = 0; i < 6; i++) bits |= BigInt(bytes[src + 2 + i]) << BigInt(8 * i);
        for (let i = 0; i < 16; i++) alpha.push(table[Number((bits >> BigInt(3 * i)) & 7n)]);
      }

      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          const y = by * 4 + py;
          if (x >= width || y >= height) continue;
          const i = py * 4 + px;
          const idx = (indices >> (2 * i)) & 3;
          const c = colors[idx];
          const d = (y * width + x) * 4;
          out[d] = c[0];
          out[d + 1] = c[1];
          out[d + 2] = c[2];
          out[d + 3] = kind === 'DXT1' ? c[3] : Math.round(alpha[i] ?? 255);
        }
      }
      src += blockBytes;
    }
  }
  return { width, height, rgba: out };
}

export function decodeDds(bytes: Uint8Array): Image {
  const info = parseDds(bytes);
  switch (info.fourCC) {
    case 'DXT1':
    case 'DXT3':
    case 'DXT5':
      return decodeDxt(bytes, info, info.fourCC);
    case 'RGB ':
    case '':
      break;
    default:
      throw new Error(`DDS: unsupported format ${info.fourCC}`);
  }
  // Uncompressed 32-bit BGRA (A8R8G8B8) is the only non-DXT layout seen.
  const { width, height } = info;
  const out = new Uint8Array(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    const s = info.offset + p * 4;
    out[p * 4] = bytes[s + 2];
    out[p * 4 + 1] = bytes[s + 1];
    out[p * 4 + 2] = bytes[s];
    out[p * 4 + 3] = bytes[s + 3];
  }
  return { width, height, rgba: out };
}

export const decodeImage = (name: string, bytes: Uint8Array): Image => {
  const lower = name.toLowerCase();
  if (lower.endsWith('.tga')) return decodeTga(bytes);
  if (lower.endsWith('.dds')) return decodeDds(bytes);
  throw new Error(`unsupported image type: ${name}`);
};

/* ------------------------------------------------------------------ */
/* PNG writer                                                          */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

const crc = (data: Uint8Array): number => {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const chunk = (type: string, body: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc(out.subarray(4, 8 + body.length)));
  return out;
};

/** Encodes RGBA8 into an 8-bit RGBA PNG using Node's zlib (filter type 0). */
export async function encodePng(image: Image): Promise<Uint8Array> {
  const { deflateSync } = await import('node:zlib');
  const { width, height, rgba } = image;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width);
  iv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parts = [signature, chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(deflateSync(raw, { level: 9 }))), chunk('IEND', new Uint8Array())];
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Area-average downscale, used to keep extracted art small. */
export function resizeImage(image: Image, targetWidth: number): Image {
  if (targetWidth >= image.width) return image;
  const scale = image.width / targetWidth;
  const targetHeight = Math.max(1, Math.round(image.height / scale));
  const out = new Uint8Array(targetWidth * targetHeight * 4);
  for (let y = 0; y < targetHeight; y++) {
    const sy0 = Math.floor(y * scale);
    const sy1 = Math.min(image.height, Math.floor((y + 1) * scale));
    for (let x = 0; x < targetWidth; x++) {
      const sx0 = Math.floor(x * scale);
      const sx1 = Math.min(image.width, Math.floor((x + 1) * scale));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (sy * image.width + sx) * 4;
          r += image.rgba[i];
          g += image.rgba[i + 1];
          b += image.rgba[i + 2];
          a += image.rgba[i + 3];
          n++;
        }
      }
      const d = (y * targetWidth + x) * 4;
      out[d] = r / Math.max(1, n);
      out[d + 1] = g / Math.max(1, n);
      out[d + 2] = b / Math.max(1, n);
      out[d + 3] = a / Math.max(1, n);
    }
  }
  return { width: targetWidth, height: targetHeight, rgba: out };
}
