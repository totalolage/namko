import { afterEach, describe, expect, test } from "bun:test";
import { setLocale } from "../../locale";
import {
  loadingMetrics,
  loadingMotion,
  photoPlaceholder,
  photoPlaceholderTone,
  photoSurfaceView,
} from "./photo-placeholder";

afterEach(() => setLocale("cs"));

describe("photoPlaceholder", () => {
  test("empty illustrations never offer an action", () => {
    expect(photoPlaceholder({ kind: "empty", compact: true })).toMatchObject({
      label: "Bez obrázku",
      indicator: "empty",
      busy: false,
    });
    setLocale("uk");
    expect(photoPlaceholder({ kind: "empty", compact: false }).label).toBe("Без зображення");
  });
  test("loading uses a distinct low-key indicator and keeps the busy accessible label", () => {
    expect(photoPlaceholderTone.loading).toBe("#a4aaa3");

    expect(photoPlaceholder({ kind: "loading", compact: false })).toEqual({
      kind: "loading",
      indicator: "loading",
      label: "Načítám fotku…",
      busy: true,
      compact: false,
      iconSize: 32,
      caption: undefined,
    });

    expect(photoPlaceholder({ kind: "loading", compact: true })).toEqual({
      kind: "loading",
      indicator: "loading",
      label: "Načítám fotku…",
      busy: true,
      compact: true,
      iconSize: 22,
      caption: undefined,
    });

    setLocale("uk");
    expect(photoPlaceholder({ kind: "loading", compact: false }).label).toBe("Завантажую фото…");
  });

  test("unavailable stays visually distinct from empty and loading with its own tone and non-compact caption", () => {
    expect(photoPlaceholderTone.unavailable).not.toBe(photoPlaceholderTone.loading);
    expect(photoPlaceholderTone.unavailable).toBe("#596358");

    expect(photoPlaceholder({ kind: "unavailable", compact: false })).toEqual({
      kind: "unavailable",
      indicator: "unavailable",
      label: "Fotka není dostupná",
      busy: false,
      compact: false,
      iconSize: 32,
      caption: "Fotka není dostupná",
    });

    expect(photoPlaceholder({ kind: "unavailable", compact: true })).toEqual({
      kind: "unavailable",
      indicator: "unavailable",
      label: "Fotka není dostupná",
      busy: false,
      compact: true,
      iconSize: 22,
      caption: undefined,
    });

    setLocale("uk");
    expect(photoPlaceholder({ kind: "unavailable", compact: false }).caption).toBe(
      "Фото недоступне",
    );
  });
});

describe("loading indicator motion and sizing", () => {
  test("loop keyframes are seamless and reduced-motion opacities stay visibly distinct", () => {
    expect(loadingMotion.duration).toBeGreaterThan(0);
    expect(loadingMotion.dots).toHaveLength(3);
    for (const dot of loadingMotion.dots) {
      expect(dot.inputRange[0]).toBe(0);
      expect(dot.inputRange.at(-1)).toBe(1);
      expect(dot.outputRange).toHaveLength(dot.inputRange.length);
      expect(dot.outputRange.at(-1)).toBe(dot.outputRange[0]);
      expect(dot.stillOpacity).toBeGreaterThan(0);
      expect(dot.stillOpacity).toBeLessThanOrEqual(1);
    }
    expect(loadingMetrics(true)).toEqual({ dot: 5, gap: 4 });
    expect(loadingMetrics(false)).toEqual({ dot: 6, gap: 6 });
  });
});

describe("photoSurfaceView", () => {
  test("distinguishes passive row slots, empty tiles, loading, ready and unavailable states", () => {
    expect(
      photoSurfaceView({
        source: { kind: "ready", uri: "data:image/jpeg;base64,AA==" },
        compact: true,
      }),
    ).toEqual({ kind: "ready", uri: "data:image/jpeg;base64,AA==", compact: true });

    expect(
      photoSurfaceView({
        source: { kind: "empty" },
        compact: true,
        rowSlot: true,
      }),
    ).toEqual({ kind: "slot" });

    expect(
      photoSurfaceView({
        source: { kind: "loading" },
        compact: true,
        rowSlot: true,
      }),
    ).toEqual({
      kind: "placeholder",
      state: photoPlaceholder({ kind: "loading", compact: true }),
    });

    expect(
      photoSurfaceView({
        source: { kind: "unavailable" },
        compact: true,
        rowSlot: true,
      }),
    ).toEqual({
      kind: "placeholder",
      state: photoPlaceholder({ kind: "unavailable", compact: true }),
    });

    expect(
      photoSurfaceView({
        source: { kind: "empty" },
        compact: false,
      }),
    ).toEqual({
      kind: "placeholder",
      state: photoPlaceholder({ kind: "empty", compact: false }),
    });
  });
});
