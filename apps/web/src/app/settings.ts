import * as Str from "effect/String";
import { type Projection, parseAmount } from "../present";
import type { AppModel } from "./model";

const capPattern = /^\d+(?:\.\d{1,2})?$/u;

export const parseCap = (value: string): number | undefined => {
  const clean = Str.replace(",", ".")(Str.trim(value));
  if (!capPattern.test(clean)) return undefined;
  const parsed = Math.round(Number(clean) * 1_000_000);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
};

export const capText = (microusd: number) => (microusd / 1_000_000).toFixed(2);

export const changedCap = (model: AppModel) => {
  const cap = parseCap(model.aiCapInput);
  const saved = model.aiSettings?.settings.monthlyCapMicrousd;
  if (saved === undefined || model.aiCapInput === capText(saved)) return;
  return cap === saved ? undefined : cap;
};

type Settings = Projection["settings"];

export const minutes = (value: string) => {
  const parsed = parseAmount(value);
  return parsed !== null && parsed !== "invalid" && parsed > 0 ? parsed : null;
};

export const editedTimes = (settings: Settings) => (draft: AppModel["thresholds"]) => {
  const time = (field: keyof Settings) => minutes(draft[field] ?? String(settings[field]));
  const activeIdleMinutes = time("activeIdleMinutes");
  const doneIdleMinutes = time("doneIdleMinutes");
  const routeGapMinutes = time("routeGapMinutes");
  if (activeIdleMinutes === null || doneIdleMinutes === null || routeGapMinutes === null)
    return null;
  if (
    activeIdleMinutes === settings.activeIdleMinutes &&
    doneIdleMinutes === settings.doneIdleMinutes &&
    routeGapMinutes === settings.routeGapMinutes
  )
    return;
  return { activeIdleMinutes, doneIdleMinutes, routeGapMinutes };
};
