import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import { previewGap, previewLength, previewWindow, webCues } from "./haptic-cues";

const pulses = (pattern: readonly number[]) => Arr.filter(pattern, (_, index) => index % 2 === 0);

describe("haptic cues", () => {
  test("browser cues are short pulses, never a sustained buzz", () => {
    expect(webCues.tick).toBeLessThanOrEqual(8);
    for (const pulse of pulses(webCues.confirm)) expect(pulse).toBeLessThanOrEqual(10);
    for (let duration = 0; duration <= 1000; duration += 5) {
      const pattern = webCues.rumble(duration);
      for (const pulse of pulses(pattern)) expect(pulse).toBeLessThanOrEqual(3);
      expect(Arr.every(pattern, (part) => part >= 0)).toBe(true);
    }
  });

  test("a preview plays only in the moment before the hold completes", () => {
    for (let remaining = 0; remaining <= 1000; remaining += 5) {
      const { start, duration } = previewWindow(remaining);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(duration).toBeGreaterThanOrEqual(0);
      expect(duration).toBeLessThanOrEqual(previewLength - previewGap);
    }
  });

  test("a full preview ends a short gap before the hold completes", () => {
    for (let remaining = previewLength; remaining <= 1000; remaining += 5) {
      const { start, duration } = previewWindow(remaining);
      expect(start + duration).toBe(remaining - previewGap);
    }
  });
});
