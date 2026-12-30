import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { Intent, List } from "../core";
import { amountValue } from "../format";
import type { LoadStatus } from "../session/availability";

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

const minuteKeys = ["activeIdleMinutes", "doneIdleMinutes", "routeGapMinutes"] as const;

const minutesOf = (text: string) => amountValue(text) ?? 0;

/** The fields that do not hold a positive number of minutes. */
export const invalidMinutes = (fields: Minutes): readonly (keyof Minutes)[] =>
  Arr.filter(minuteKeys, (key) => minutesOf(fields[key]) <= 0);

/** Whether saving would change anything. "60" and "60,0" are the same pause. */
export const minutesChanged = (input: {
  readonly settings: Settings;
  readonly fields: Minutes;
}): boolean =>
  Arr.some(minuteKeys, (key) => amountValue(input.fields[key]) !== input.settings[key]);

export function settingsIntent(fields: Minutes): Extract<Intent, { kind: "settings" }> | undefined {
  if (invalidMinutes(fields).length > 0) return undefined;
  return {
    kind: "settings",
    activeIdleMinutes: minutesOf(fields.activeIdleMinutes),
    doneIdleMinutes: minutesOf(fields.doneIdleMinutes),
    routeGapMinutes: minutesOf(fields.routeGapMinutes),
  };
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

/** The settings form: its errors show once a save was refused, then follow each edit. */
export function settingsForm(input: {
  readonly settings: Settings;
  readonly edits: Partial<Minutes>;
  readonly committed: Partial<Minutes> | undefined;
  readonly refused: boolean;
  readonly status: LoadStatus;
}) {
  const { settings, status } = input;
  const form = sessionDraft(input);
  return {
    ...form,
    invalid: input.refused ? invalidMinutes(form.fields) : [],
    failed: status === "failed",
    ready: status !== "pending" && minutesChanged({ settings, fields: form.fields }),
  };
}
