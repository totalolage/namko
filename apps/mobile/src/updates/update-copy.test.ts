import { afterEach, expect, test } from "bun:test";
import { setLocale } from "../locale";
import {
  actionsEnabled,
  activityMessage,
  bannerContent,
  bannerMessage,
  optionalAction,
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

test("download progress stays within the accessible percentage range", () => {
  expect(progressPercent(-0.2)).toBe(0);
  expect(progressPercent(0.426)).toBe(43);
  expect(progressPercent(1.2)).toBe(100);
  expect(progressPercent(Number.NaN)).toBe(0);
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
    expect(bannerContent({ snapshot: pending, fraction: undefined })).toEqual({
      background: backgroundProgress,
      message,
      showActions: true,
    });
    expect(bannerContent({ snapshot: ready, fraction: undefined })).toEqual({
      background: undefined,
      message,
      showActions: true,
    });
  }
  expect(bannerContent({ snapshot: pending, fraction: 0.2 })?.background).toBeUndefined();
  expect(bannerContent({ snapshot: pending, fraction: 0.2 })?.showActions).toBe(false);
  expect(
    bannerContent({ snapshot: { ...ready, prompt: undefined }, fraction: undefined }),
  ).toBeNull();
});
