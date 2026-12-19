import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import {
  centerCrossMask,
  decodePng,
  encodePng,
  pngDimensions,
  toroidalHalfShift,
} from "../src/enrichment/tiling";

const makeTestImage = (width: number, height: number) => {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      pixels[i] = (x * 17) & 0xff;
      pixels[i + 1] = (y * 29) & 0xff;
      pixels[i + 2] = ((x + y) * 13) & 0xff;
      pixels[i + 3] = 255;
    }
  }
  return { width, height, pixels };
};

test("toroidalHalfShift wraps pixels by half width/height and is self-inverse on even dimensions", async () => {
  const original = makeTestImage(16, 12);
  const encoded = await Effect.runPromise(encodePng(original));
  expect(await Effect.runPromise(pngDimensions(encoded))).toEqual({ width: 16, height: 12 });

  const shifted = await Effect.runPromise(toroidalHalfShift(encoded));
  const decoded = await Effect.runPromise(decodePng(shifted));
  expect(decoded.width).toBe(16);
  expect(decoded.height).toBe(12);

  // Original pixel at (8, 6) moves to (0, 0); original (0, 0) moves to (8, 6).
  const srcCenter = (6 * 16 + 8) * 4;
  expect([...decoded.pixels.slice(0, 4)]).toEqual([
    ...original.pixels.slice(srcCenter, srcCenter + 4),
  ]);
  const dstCenter = (6 * 16 + 8) * 4;
  expect([...decoded.pixels.slice(dstCenter, dstCenter + 4)]).toEqual([
    ...original.pixels.slice(0, 4),
  ]);

  // Shifting twice restores the exact original pixels.
  const roundTrip = await Effect.runPromise(
    toroidalHalfShift(shifted).pipe(Effect.flatMap(decodePng)),
  );
  expect(roundTrip.pixels).toEqual(original.pixels);
});

test("centerCrossMask makes center cross transparent (alpha=0) and outer corners opaque (alpha=255)", async () => {
  const maskBytes = await Effect.runPromise(centerCrossMask(20, 20, 0.2));
  const mask = await Effect.runPromise(decodePng(maskBytes));
  expect(mask.width).toBe(20);
  expect(mask.height).toBe(20);

  const alphaAt = (x: number, y: number) => mask.pixels[(y * 20 + x) * 4 + 3];
  // Outer corners preserved
  expect(alphaAt(0, 0)).toBe(255);
  expect(alphaAt(19, 0)).toBe(255);
  expect(alphaAt(0, 19)).toBe(255);
  expect(alphaAt(19, 19)).toBe(255);
  // Center cross editable
  expect(alphaAt(10, 10)).toBe(0);
  expect(alphaAt(10, 0)).toBe(0);
  expect(alphaAt(0, 10)).toBe(0);
});

test("decodePng handles Bun.Image PNG output and rejects corrupt inputs cleanly", async () => {
  const sample = await Effect.runPromise(encodePng(makeTestImage(8, 8)));
  const reencoded = await new Bun.Image(sample).png().bytes();
  const decoded = await Effect.runPromise(decodePng(reencoded));
  expect(decoded.width).toBe(8);
  expect(decoded.height).toBe(8);

  const bad = await decodePng(new Uint8Array([1, 2, 3, 4])).pipe(Effect.flip, Effect.runPromise);
  expect(bad._tag).toBe("TilingError");
});
