import { deflateSync, inflateSync } from "node:zlib";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

export class TilingError extends Schema.TaggedError<
  TilingError,
  { readonly brand: unique symbol }
>()("TilingError", { reason: Schema.String }) {}

const fail = (reason: string) => TilingError.make({ reason });
const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function writeU32(target: Uint8Array, offset: number, value: number) {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i] ?? 0);
  return out;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeU32(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) chunk[4 + i] = Option.getOrElse(Str.charCodeAt(i)(type), () => 0);
  chunk.set(data, 8);
  writeU32(chunk, 8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  return chunk;
}

function hasSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 33) return false;
  for (let i = 0; i < 8; i++) if (bytes[i] !== signature[i]) return false;
  return true;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function unfilterByte(
  filter: number,
  raw: number,
  left: number,
  up: number,
  upLeft: number,
): number {
  if (filter === 0) return raw;
  if (filter === 1) return (raw + left) & 0xff;
  if (filter === 2) return (raw + up) & 0xff;
  if (filter === 3) return (raw + ((left + up) >> 1)) & 0xff;
  return (raw + paeth(left, up, upLeft)) & 0xff;
}

function unfilterRow(
  filter: number,
  raw: Uint8Array,
  rawOffset: number,
  out: Uint8Array,
  outOffset: number,
  stride: number,
  bpp: number,
  hasPrev: boolean,
) {
  for (let x = 0; x < stride; x++) {
    const left = x >= bpp ? (out[outOffset + x - bpp] ?? 0) : 0;
    const up = hasPrev ? (out[outOffset - stride + x] ?? 0) : 0;
    const upLeft = hasPrev && x >= bpp ? (out[outOffset - stride + x - bpp] ?? 0) : 0;
    out[outOffset + x] = unfilterByte(filter, raw[rawOffset + x] ?? 0, left, up, upLeft);
  }
}

function toRgba(raw: Uint8Array, width: number, height: number, bpp: number): Uint8Array {
  if (bpp === 4) return raw;
  const rgba = new Uint8Array(width * height * 4);
  const count = width * height;
  for (let i = 0; i < count; i++) {
    rgba[i * 4] = raw[i * 3] ?? 0;
    rgba[i * 4 + 1] = raw[i * 3 + 1] ?? 0;
    rgba[i * 4 + 2] = raw[i * 3 + 2] ?? 0;
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

interface ParsedChunks {
  readonly width: number;
  readonly height: number;
  readonly bpp: number;
  readonly idat: Uint8Array;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const joined = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) {
    joined.set(part, pos);
    pos += part.length;
  }
  return joined;
}

function parseHeader(
  ihdr: Uint8Array,
): Effect.Effect<{ width: number; height: number; bpp: number }, TilingError> {
  if (ihdr.length < 13) return Effect.fail(fail("Invalid IHDR chunk"));
  const width = readU32(ihdr, 0);
  const height = readU32(ihdr, 4);
  const bitDepth = ihdr[8] ?? 0;
  const colorType = ihdr[9] ?? 0;
  const interlace = ihdr[12] ?? 0;
  if (width === 0 || height === 0 || width > 4096 || height > 4096)
    return Effect.fail(fail("Unsupported PNG dimensions"));
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6))
    return Effect.fail(fail("Only 8-bit non-interlaced RGB/RGBA PNGs are supported"));
  return Effect.succeed({ width, height, bpp: colorType === 6 ? 4 : 3 });
}

function readChunks(bytes: Uint8Array): Effect.Effect<ParsedChunks, TilingError> {
  if (!hasSignature(bytes)) return Effect.fail(fail("Not a PNG"));
  const scanned = scanChunks(bytes);
  if (scanned === undefined) return Effect.fail(fail("Truncated PNG chunk"));
  if (scanned.ihdr === undefined || scanned.idatParts.length === 0)
    return Effect.fail(fail("Missing PNG data"));
  return Effect.map(parseHeader(scanned.ihdr), (header) => ({
    ...header,
    idat: concatBytes(scanned.idatParts),
  }));
}

function scanChunks(
  bytes: Uint8Array,
):
  | { readonly ihdr: Uint8Array | undefined; readonly idatParts: readonly Uint8Array[] }
  | undefined {
  const idatParts: Uint8Array[] = [];
  let ihdr: Uint8Array | undefined;
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = readU32(bytes, offset);
    const type = ascii(bytes, offset + 4, 4);
    const end = offset + 12 + length;
    if (end > bytes.length) return undefined;
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") ihdr = data;
    if (type === "IDAT") idatParts.push(data);
    offset = end;
    if (type === "IEND") break;
  }
  return { ihdr, idatParts };
}

export const decodePng = Effect.fn("Tiling.decodePng")(function* (bytes: Uint8Array) {
  const { width, height, bpp, idat } = yield* readChunks(bytes);
  const inflated = yield* Effect.try({
    try: () => new Uint8Array(inflateSync(idat)),
    catch: () => fail("Failed to inflate PNG data"),
  });
  const stride = width * bpp;
  if (inflated.length < height * (stride + 1)) return yield* fail("Incomplete PNG scanlines");
  const decoded = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)] ?? 0;
    if (filter > 4) return yield* fail("Invalid PNG scanline filter");
    unfilterRow(filter, inflated, y * (stride + 1) + 1, decoded, y * stride, stride, bpp, y > 0);
  }
  return { width, height, pixels: toRgba(decoded, width, height, bpp) } satisfies RgbaImage;
});

export const encodePng = Effect.fn("Tiling.encodePng")(function* (image: RgbaImage) {
  const { width, height, pixels } = image;
  if (width <= 0 || height <= 0 || pixels.length !== width * height * 4)
    return yield* fail("Invalid RGBA image buffer");
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const compressed = yield* Effect.try({
    try: () => new Uint8Array(deflateSync(raw)),
    catch: () => fail("Failed to deflate PNG data"),
  });
  const ihdr = new Uint8Array(13);
  writeU32(ihdr, 0, width);
  writeU32(ihdr, 4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return concatBytes([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", new Uint8Array(0)),
  ]);
});

export const pngDimensions = Effect.fn("Tiling.pngDimensions")(function* (bytes: Uint8Array) {
  const { width, height } = yield* readChunks(bytes);
  return { width, height } as const;
});

/** Shifts an image by (width/2, height/2) with wrap-around so outer borders meet at the center. */
export const toroidalHalfShift = Effect.fn("Tiling.toroidalHalfShift")(function* (
  pngBytes: Uint8Array,
) {
  const { width, height, pixels } = yield* decodePng(pngBytes);
  const dx = Math.floor(width / 2);
  const dy = Math.floor(height / 2);
  const shifted = new Uint8Array(pixels.length);
  for (let y = 0; y < height; y++) {
    const sy = (y + dy) % height;
    for (let x = 0; x < width; x++) {
      const sx = (x + dx) % width;
      const src = (sy * width + sx) * 4;
      const dst = (y * width + x) * 4;
      shifted[dst] = pixels[src] ?? 0;
      shifted[dst + 1] = pixels[src + 1] ?? 0;
      shifted[dst + 2] = pixels[src + 2] ?? 0;
      shifted[dst + 3] = pixels[src + 3] ?? 255;
    }
  }
  return yield* encodePng({ width, height, pixels: shifted });
});

/**
 * Builds an RGBA PNG mask for OpenAI image editing: alpha=0 across the center vertical and
 * horizontal seam bands (editable), alpha=255 in the four outer quadrants (preserved).
 */
export const centerCrossMask = Effect.fn("Tiling.centerCrossMask")(function* (
  width: number,
  height: number,
  bandRatio = 0.18,
) {
  if (width <= 0 || height <= 0 || bandRatio <= 0 || bandRatio >= 0.9)
    return yield* fail("Invalid mask parameters");
  const halfW = Math.max(1, Math.floor((width * bandRatio) / 2));
  const halfH = Math.max(1, Math.floor((height * bandRatio) / 2));
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const inH = y >= cy - halfH && y < cy + halfH;
    for (let x = 0; x < width; x++) {
      const inV = x >= cx - halfW && x < cx + halfW;
      const offset = (y * width + x) * 4;
      pixels[offset] = 255;
      pixels[offset + 1] = 255;
      pixels[offset + 2] = 255;
      pixels[offset + 3] = inH || inV ? 0 : 255;
    }
  }
  return yield* encodePng({ width, height, pixels });
});
