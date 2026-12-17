import { afterEach, describe, expect, test } from "bun:test";
import { setLocale } from "../../locale";
import type { Photo } from "./photo";
import { photoProgress } from "./photo-labels";
import {
  loadingMetrics,
  loadingMotion,
  photoPlaceholder,
  photoPlaceholderTone,
  photoSurfaceView,
  storedPhotoId,
} from "./photo-placeholder";

const draft: Photo = { bytes: new Uint8Array([255, 216, 255]), type: "image/jpeg" };
const partial: Photo = { bytes: new Uint8Array([1, 2, 3]), type: "image/jpeg" };

afterEach(() => setLocale("cs"));

describe("photoPlaceholder", () => {
  test("empty and hold states use the subtle camera mark without visible text while keeping accessible labels", () => {
    expect(photoPlaceholder({ kind: "empty", compact: false })).toEqual({
      kind: "empty",
      indicator: "camera",
      label: "Přidat fotku",
      busy: false,
      compact: false,
      iconSize: 32,
      caption: undefined,
    });

    expect(photoPlaceholder({ kind: "hold", compact: false })).toEqual({
      kind: "hold",
      indicator: "camera",
      label: "Podržením přidáte fotku",
      busy: false,
      compact: false,
      iconSize: 32,
      caption: undefined,
    });

    expect(photoPlaceholder({ kind: "hold", compact: true })).toEqual({
      kind: "hold",
      indicator: "camera",
      label: "Podržením přidáte fotku",
      busy: false,
      compact: true,
      iconSize: 22,
      caption: undefined,
    });

    setLocale("uk");
    expect(photoPlaceholder({ kind: "empty", compact: false }).label).toBe("Додати фото");
    expect(photoPlaceholder({ kind: "hold", compact: false }).label).toBe(
      "Утримуйте, щоб додати фото",
    );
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
  test("preserves active progress and partial previews ahead of stored photo states", () => {
    expect(
      photoSurfaceView({
        source: { kind: "loading" },
        progress: photoProgress({ kind: "generating" }),
        compact: false,
      }),
    ).toEqual({
      kind: "progress",
      label: "Vytvářím obrázek…",
      generating: true,
      compact: false,
    });

    expect(
      photoSurfaceView({
        source: { kind: "empty" },
        photo: draft,
        progress: photoProgress({ kind: "generating", preview: partial }),
        compact: true,
      }),
    ).toEqual({ kind: "draft", photo: partial });

    expect(
      photoSurfaceView({
        source: { kind: "empty" },
        photo: draft,
      }),
    ).toEqual({ kind: "draft", photo: draft });
  });

  test("suppresses stored fetches when a local draft photo is present", () => {
    expect(storedPhotoId({ id: "p1", photo: undefined })).toBe("p1");
    expect(storedPhotoId({ id: "p1", photo: draft })).toBe("");
  });

  test("distinguishes passive row slots, interactive empty tiles, loading, ready and unavailable states", () => {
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
        hold: true,
        compact: false,
      }),
    ).toEqual({
      kind: "placeholder",
      state: photoPlaceholder({ kind: "hold", compact: false }),
    });
  });
});
