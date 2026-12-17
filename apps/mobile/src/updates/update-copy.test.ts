import { afterEach, expect, test } from "bun:test";
import { setLocale } from "../locale";
import {
  actionsEnabled,
  activityMessage,
  bannerContent,
  bannerMessage,
  foregroundDownload,
  optionalAction,
  otaDownloadProgress,
  progressPercent,
  requiredAction,
  requiredTitle,
  updateCopy,
} from "./update-copy";
import { releaseOffer } from "./update-fixture";

afterEach(() => setLocale("cs"));

test("every activity has its message and only idle or failed screens accept a tap", () => {
  expect(activityMessage({ kind: "idle" })).toBeUndefined();
  expect(activityMessage({ kind: "working" })).toBe(updateCopy.updating());
  expect(activityMessage({ kind: "downloading", fraction: 0.426 })).toBe(
    "Stahuji aktualizaci… 43 %",
  );
  expect(activityMessage({ kind: "permission" })).toContain("nastavení");
  expect(activityMessage({ kind: "error" })).toContain("nezdařila");
  for (const kind of ["idle", "working", "permission", "error"] as const) {
    expect(actionsEnabled({ kind })).toBe(kind === "idle" || kind === "error");
    expect(requiredAction({ kind })).toBe(
      kind === "error" ? updateCopy.retry() : updateCopy.install(),
    );
  }
  expect(actionsEnabled({ kind: "downloading", fraction: 0 })).toBe(false);
});

test("titles and banners name the kind of update", () => {
  const floors = {
    _tag: "UpgradeRequired" as const,
    minSupportedVersionCode: 2,
    minSupportedJsApiVersion: 2,
  };
  expect(requiredTitle({ ...floors, reason: "native" })).toContain("novou verzi");
  expect(requiredTitle({ ...floors, reason: "js" })).toContain("aktualizaci");
  expect(bannerMessage({ kind: "native-release", ...releaseOffer(5) })).toBe(
    "Je k dispozici Ňamko 0.5.0.",
  );
  expect(bannerMessage({ kind: "ota-update", updateId: "x" })).toContain("restartu");
  expect(bannerMessage({ kind: "roll-back" })).toContain("opravená");
});

test("Ukrainian update copy follows the active language at call time", () => {
  setLocale("uk");
  expect(updateCopy.install()).toBe("Оновити");
  expect(activityMessage({ kind: "downloading", fraction: 0.5 })).toBe(
    "Завантажуємо оновлення… 50 %",
  );
  expect(bannerMessage({ kind: "native-release", ...releaseOffer(5) })).toBe(
    "Доступне Нямко 0.5.0.",
  );
  setLocale("cs");
  expect(updateCopy.install()).toBe("Aktualizovat");
});

test("an uncached optional APK offers a localized download action", () => {
  expect(optionalAction({ activity: { kind: "idle" }, downloadRequired: true })).toBe("Stáhnout");
  expect(optionalAction({ activity: { kind: "idle" }, downloadRequired: false })).toBe(
    "Aktualizovat",
  );
  expect(optionalAction({ activity: { kind: "error" }, downloadRequired: true })).toBe(
    "Zkusit znovu",
  );
  setLocale("uk");
  expect(optionalAction({ activity: { kind: "idle" }, downloadRequired: true })).toBe(
    "Завантажити",
  );
});

test("download progress stays within the accessible percentage range without rounding to 100 early", () => {
  expect(progressPercent(-0.2)).toBe(0);
  expect(progressPercent(0)).toBe(0);
  expect(progressPercent(0.426)).toBe(43);
  expect(progressPercent(0.995)).toBe(99);
  expect(progressPercent(0.999)).toBe(99);
  expect(progressPercent(1)).toBe(100);
  expect(progressPercent(1.2)).toBe(100);
  expect(progressPercent(Number.NaN)).toBe(0);
  expect(progressPercent(Number.POSITIVE_INFINITY)).toBe(0);
});

const otaProgress = (
  downloadProgress: number | undefined,
  downloadTotalBytes: number | undefined,
) => otaDownloadProgress({ isDownloading: true, downloadProgress, downloadTotalBytes });

test("OTA progress shows localized transferred and total megabytes", () => {
  expect(otaDownloadProgress({ isDownloading: false })).toBeUndefined();
  expect(otaProgress(0, 4_200_000)?.message).toBe("Stahuji aktualizaci… 0 % · 0,0 / 4,2 MB");
  expect(otaProgress(0.426, 4_200_000)).toEqual({
    message: "Stahuji aktualizaci… 43 % · 1,8 / 4,2 MB",
    fraction: 0.426,
    accessibilityLabel: "Stahuji aktualizaci…",
  });
  expect(otaProgress(0.996, 4_200_000)?.message).toContain("99 %");
  setLocale("uk");
  expect(otaProgress(0.5, 4_200_000)?.message).toBe("Завантажуємо оновлення… 50 % · 2,1 / 4,2 МБ");
});

test("OTA hides the percentage and bar without a usable total and fraction", () => {
  const unknown = {
    message: "Stahuji aktualizaci…",
    fraction: undefined,
    accessibilityLabel: "Stahuji aktualizaci…",
  };
  for (const total of [undefined, 0, -500, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(otaProgress(0.5, total)).toEqual(unknown);
  }
  for (const fraction of [undefined, Number.NaN]) {
    expect(otaProgress(fraction, 4_200_000)).toEqual(unknown);
  }
});

test("OTA switches to preparation after the final byte", () => {
  expect(otaProgress(1, 4_200_000)).toEqual({
    message: "Připravuji aktualizaci…",
    fraction: 1,
    accessibilityLabel: "Připravuji aktualizaci…",
  });
  expect(otaProgress(1, 0)?.fraction).toBeUndefined();
  setLocale("uk");
  expect(otaProgress(1, 4_200_000)?.message).toBe("Готуємо оновлення…");
});

test("foreground download keeps APK progress separate and takes precedence over OTA", () => {
  const ota = otaProgress(0.5, 4_200_000);
  expect(foregroundDownload({ activity: { kind: "downloading", fraction: 0.426 }, ota })).toEqual({
    message: "Stahuji aktualizaci… 43 %",
    fraction: 0.426,
    accessibilityLabel: "Stahuji aktualizaci…",
  });
  expect(foregroundDownload({ activity: { kind: "downloading", fraction: 0.996 }, ota })).toEqual({
    message: "Stahuji aktualizaci… 99 %",
    fraction: 0.996,
    accessibilityLabel: "Stahuji aktualizaci…",
  });
  expect(foregroundDownload({ activity: { kind: "idle" }, ota })).toEqual(ota);
  expect(foregroundDownload({ activity: { kind: "working" }, ota: undefined })).toBeUndefined();
});

test("background progress reserves the ready prompt even when an OTA is pending", () => {
  const offer = releaseOffer(5);
  const activity = { kind: "idle" } as const;
  const backgroundProgress = { fraction: 0.5, offer };
  const pending = { activity, backgroundProgress, prompt: { kind: "roll-back" } as const };
  const ready = {
    activity,
    backgroundProgress: undefined,
    prompt: { kind: "native-release" as const, ...offer },
  };
  for (const locale of ["cs", "uk"] as const) {
    setLocale(locale);
    const message = bannerMessage(ready.prompt);
    expect(bannerContent({ snapshot: pending, download: undefined })).toEqual({
      background: backgroundProgress,
      message,
      showActions: true,
    });
    expect(bannerContent({ snapshot: ready, download: undefined })).toEqual({
      background: undefined,
      message,
      showActions: true,
    });
  }
  const activeOta = otaProgress(0.2, 4_000_000);
  const indeterminateOta = otaProgress(0.2, 0);
  for (const download of [activeOta, indeterminateOta]) {
    expect(bannerContent({ snapshot: pending, download })?.background).toBeUndefined();
    expect(bannerContent({ snapshot: pending, download })?.showActions).toBe(false);
    expect(bannerContent({ snapshot: { ...ready, prompt: undefined }, download })).not.toBeNull();
  }
  expect(
    bannerContent({ snapshot: { ...ready, prompt: undefined }, download: undefined }),
  ).toBeNull();
});
