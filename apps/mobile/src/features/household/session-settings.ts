import * as Str from "effect/String";
import type { Intent, List } from "../core";
import { amountValue } from "../format";

type Settings = List["settings"];
export type Minutes = Record<keyof Settings, string>;

const decimal = (n: number) => Str.replace(".", ",")(String(n));

export function minuteFields(settings: Settings): Minutes {
  return {
    activeIdleMinutes: decimal(settings.activeIdleMinutes),
    doneIdleMinutes: decimal(settings.doneIdleMinutes),
    routeGapMinutes: decimal(settings.routeGapMinutes),
  };
}

export function settingsIntent(fields: Minutes): Extract<Intent, { kind: "settings" }> | undefined {
  const activeIdleMinutes = amountValue(fields.activeIdleMinutes) ?? 0;
  const doneIdleMinutes = amountValue(fields.doneIdleMinutes) ?? 0;
  const routeGapMinutes = amountValue(fields.routeGapMinutes) ?? 0;
  if (Math.min(activeIdleMinutes, doneIdleMinutes, routeGapMinutes) <= 0) return undefined;
  return { kind: "settings", activeIdleMinutes, doneIdleMinutes, routeGapMinutes };
}

/** A sync can replace untouched fields. A completed save only clears its own draft. */
export function sessionDraft(input: {
  readonly settings: Settings;
  readonly edits: Partial<Minutes>;
  readonly committed: Partial<Minutes> | undefined;
}) {
  const saved = input.edits === input.committed;
  const draft = saved ? {} : input.edits;
  return { saved, draft, fields: { ...minuteFields(input.settings), ...draft } };
}
