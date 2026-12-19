import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { type UnitSource, unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { rounded } from "../../../../../packages/core/src/units";
import { t } from "../../locale";
import type { AutosaveOutcome } from "../autosave";
import { type ClientState, type Intent, project, type Row } from "../core";
import { amountValue, formatNumber } from "../format";
import { draftOf, editIntents, type ItemDraft, itemName } from "./draft";
import { findRow } from "./list-view";
import type { Checked } from "./purchase";

/** Moving rows can merge quantities. Wait until a typed unit or emptied amount is finished. */
export function itemSaveTiming({
  before,
  next,
  unitPicked,
}: {
  readonly before: ItemDraft;
  readonly next: ItemDraft;
  readonly unitPicked?: boolean;
}) {
  if (
    (before.unit !== next.unit && unitPicked !== true) ||
    (before.amount !== next.amount && Str.trim(next.amount) === "")
  )
    return "blur" as const;
}

interface ItemEditPlan {
  readonly intents: readonly Intent[];
  readonly nextBaseline: ItemDraft;
  readonly nextUnit: string;
  readonly validationError?: string;
  readonly unitChanged: boolean;
}

export interface ItemAutosavePorts<E, R> {
  readonly membership: string;
  readonly item: string;
  readonly initialUnit: string;
  readonly initialBaseline: ItemDraft;
  readonly draft: () => ItemDraft;
  readonly snapshot: () => { readonly client: Pick<ClientState, "membership" | "operations"> };
  readonly record: (intent: Intent) => Effect.Effect<void, E, R>;
  readonly onMerged: (draft: ItemDraft) => void;
  readonly onUnitStart?: (unit: string) => void;
  readonly onUnitDone?: (unit: string | undefined) => void;
}

/** Keeps the editor mounted during our own unit transition (between remove and add). */
export function activeEditRow(input: {
  readonly found: Option.Option<Row>;
  readonly pendingUnit: string | undefined;
  readonly last: Row | undefined;
}): Row | undefined {
  if (Option.isSome(input.found)) return input.found.value;
  return input.pendingUnit === undefined ? undefined : input.last;
}

/** Creates a single-attempt autosaver for an existing shopping list row. */
export function makeItemAutosaver<E, R>(ports: ItemAutosavePorts<E, R>) {
  const state: ItemState = {
    unit: ports.initialUnit,
    baseline: ports.initialBaseline,
    share: "whole",
  };
  const run = Effect.fn("item.autosave")(function* (): Effect.fn.Return<AutosaveOutcome, never, R> {
    const prepared = prepareItemSave(ports, state);
    if ("kind" in prepared) return prepared;
    return yield* commitItemSave(ports, state, prepared);
  });
  return Effect.suspend(run);
}

interface ItemState {
  share: "whole" | "merged" | "detached";
  unit: string;
  baseline: ItemDraft;
}

function prepareItemSave<E, R>(
  ports: ItemAutosavePorts<E, R>,
  state: ItemState,
): AutosaveOutcome | ItemEditPlan {
  const client = ports.snapshot().client;
  if (client.membership !== ports.membership) return { kind: "noop" };
  const projected = project(client.operations);
  const row = findRow({ item: ports.item, unit: state.unit })(projected.rows);
  if (Option.isNone(row)) return { kind: "noop" };
  const units = unitOptionsOf(projected.units);
  const draft = ports.draft();
  const baseline = state.baseline;
  const detached = state.share === "detached";
  const plan = planItemEdit({ draft, baseline, row: row.value, detached, units });
  if (!plan.ok) {
    const nameOnly = itemName(draft).ok;
    const valid = nameOnly ? { ...baseline, name: draft.name } : { ...draft, name: baseline.name };
    const partial = planItemEdit({
      draft: valid,
      baseline,
      row: row.value,
      detached: detached && !nameOnly,
      units,
    });
    if (!partial.ok || partial.value.intents.length === 0)
      return { kind: "invalid", error: plan.error };
    return { ...preserveOtherShare(state, row.value, partial.value), validationError: plan.error };
  }
  return plan.value.intents.length === 0
    ? { kind: "noop" }
    : preserveOtherShare(state, row.value, plan.value);
}

/** Until the merged total is shown, edits apply only to the amount the shopper moved. */
function preserveOtherShare(state: ItemState, row: Row, plan: ItemEditPlan): ItemEditPlan {
  if (state.share !== "merged") return plan;
  const other = Math.max(0, rounded((row.amount ?? 0) - (amountValue(state.baseline.amount) ?? 0)));
  const intents = Arr.map(plan.intents, (intent): Intent => {
    if (intent.kind === "remove")
      return { kind: "set", item: row.item, unit: row.unit, amount: other };
    if (intent.kind === "set" && intent.photoOnly !== true)
      return { ...intent, amount: rounded(other + (intent.amount ?? 0)) };
    return intent;
  });
  return { ...plan, intents };
}

function commitItemSave<E, R>(
  ports: ItemAutosavePorts<E, R>,
  state: ItemState,
  plan: ItemEditPlan,
) {
  if (plan.unitChanged) ports.onUnitStart?.(plan.nextUnit);
  const submitted = ports.draft();
  const record = (intent: Intent) =>
    ports.record(intent).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          if (!isQuantityIntent(intent)) return;
          if (intent.unit !== plan.nextUnit) {
            // The old row now contains only the other shopper's quantity, even if add fails.
            state.share = "detached";
            return;
          }
          if (state.share !== "whole" || plan.unitChanged) trackMove(ports, state, plan, submitted);
          else state.baseline = plan.nextBaseline;
        }),
      ),
    );
  return Effect.forEach(plan.intents, record, { discard: true, concurrency: 1 }).pipe(
    Effect.match({
      onSuccess: () => finishItemSave(ports, state, plan),
      onFailure: () => failItemSave(ports, state, plan),
    }),
  );
}

/** The add may have combined two needs. Subsequent edits address the combined row. */
function trackMove<E, R>(
  ports: ItemAutosavePorts<E, R>,
  state: ItemState,
  plan: ItemEditPlan,
  submitted: ItemDraft,
) {
  state.unit = plan.nextUnit;
  const client = ports.snapshot().client;
  if (client.membership !== ports.membership) return;
  const found = findRow({ item: ports.item, unit: state.unit })(project(client.operations).rows);
  const moved = Option.isSome(found) ? draftOf(found.value) : plan.nextBaseline;
  const latest = ports.draft();
  const combined = moved.amount !== plan.nextBaseline.amount;
  const editingShare =
    combined && (latest.amount !== submitted.amount || latest.unit !== submitted.unit);
  state.share = editingShare ? "merged" : "whole";
  const visible = editingShare ? plan.nextBaseline : moved;
  state.baseline = { ...visible, name: state.baseline.name };
  if (combined && !editingShare) ports.onMerged({ ...moved, name: latest.name });
}

function finishItemSave<E, R>(
  ports: ItemAutosavePorts<E, R>,
  state: ItemState,
  plan: ItemEditPlan,
): AutosaveOutcome {
  state.baseline = { ...state.baseline, name: plan.nextBaseline.name };
  if (plan.unitChanged) ports.onUnitDone?.(plan.nextUnit);
  if (plan.validationError !== undefined) return { kind: "invalid", error: plan.validationError };
  return { kind: "saved" };
}

function failItemSave<E, R>(
  ports: ItemAutosavePorts<E, R>,
  state: ItemState,
  plan: ItemEditPlan,
): AutosaveOutcome {
  if (plan.unitChanged) {
    ports.onUnitDone?.(state.unit === plan.nextUnit ? plan.nextUnit : undefined);
  }
  return {
    kind: "failed",
    error: t("Položku se nepodařilo uložit.", "Не вдалося зберегти товар."),
  };
}

type QuantityIntent = Extract<Intent, { kind: "add" | "set" }>;

const isQuantityIntent = (intent: Intent): intent is QuantityIntent =>
  intent.kind === "add" || (intent.kind === "set" && intent.photoOnly !== true);

/**
 * Computes shopping item edit intents and the next baseline. Untouched fields keep their
 * starting baseline so concurrent household edits survive across sequential autosaves.
 */
function planItemEdit(input: {
  readonly detached: boolean;
  readonly draft: ItemDraft;
  readonly baseline: ItemDraft;
  readonly row: Row;
  readonly units: UnitSource;
}): Checked<ItemEditPlan> {
  const checked = editIntents({
    ...input.draft,
    baseline: input.baseline,
    detached: input.detached,
    units: input.units,
  })(input.row);
  if (!checked.ok) return checked;
  if (checked.value.length === 0) {
    return {
      ok: true,
      value: {
        intents: [],
        nextBaseline: input.baseline,
        nextUnit: input.row.unit,
        unitChanged: false,
      },
    };
  }
  const trimmedName = Str.trim(input.draft.name);
  const nextName =
    trimmedName === Str.trim(input.baseline.name) ? input.baseline.name : trimmedName;
  const quantityEdit = Arr.findFirst(checked.value, isQuantityIntent);
  if (Option.isNone(quantityEdit)) {
    return {
      ok: true,
      value: {
        intents: checked.value,
        nextBaseline: { ...input.baseline, name: nextName },
        nextUnit: input.row.unit,
        unitChanged: false,
      },
    };
  }
  const nextUnit = quantityEdit.value.unit;
  const nextAmount =
    quantityEdit.value.amount === null ? "" : formatNumber(quantityEdit.value.amount);
  return {
    ok: true,
    value: {
      intents: checked.value,
      nextBaseline: { name: nextName, amount: nextAmount, unit: nextUnit },
      nextUnit,
      unitChanged: nextUnit !== input.row.unit,
    },
  };
}
