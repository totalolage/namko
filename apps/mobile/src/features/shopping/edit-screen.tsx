import * as Fn from "effect/Function";
import { useIsFocused, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { t } from "../../locale";
import { Sheet } from "../../ui/sheet";
import type { Row } from "../core";
import { param } from "../params";
import { host } from "../session/app-session";
import { useHousehold } from "../session/hooks";
import { useAutosave } from "../use-autosave";
import { draftOf, type ItemDraft } from "./draft";
import { activeEditRow, itemSaveTiming, makeItemAutosaver } from "./item-autosave";
import { ItemSheet } from "./item-sheet";
import { findRow } from "./list-view";
import { closeItemSheet } from "./use-item-save";

interface ItemAutosaveInput {
  readonly row: Row;
  readonly onMerged: (draft: ItemDraft) => void;
  readonly readDraft: () => ItemDraft;
  readonly onUnitStart: (unit: string) => void;
  readonly onUnitDone: (unit: string | undefined) => void;
}

function buildItemAutosaver(
  row: Row,
  membership: string,
  latest: { readonly current: ItemAutosaveInput },
  mounted: () => boolean,
) {
  return makeItemAutosaver({
    membership,
    item: row.item,
    initialUnit: row.unit,
    initialBaseline: draftOf(row),
    draft: () => latest.current.readDraft(),
    onMerged: (draft) => {
      if (mounted()) latest.current.onMerged(draft);
    },
    snapshot: host.snapshot,
    record: host.record,
    onUnitStart: (unit) => {
      if (mounted()) latest.current.onUnitStart(unit);
    },
    onUnitDone: (unit) => {
      if (mounted()) latest.current.onUnitDone(unit);
    },
  });
}

function useItemAutosave(input: ItemAutosaveInput) {
  const { membership } = useHousehold();
  const latest = useRef(input);
  latest.current = input;
  return useAutosave((mounted) => buildItemAutosaver(input.row, membership, latest, mounted));
}

function Editor({
  row,
  current,
  onUnitStart,
  onUnitDone,
}: {
  readonly row: Row;
  readonly current: string;
  readonly onUnitStart: (unit: string) => void;
  readonly onUnitDone: (unit: string | undefined) => void;
}) {
  const [draft, setDraft] = useState(() => draftOf(row));
  const draftRef = useRef(draft);
  const { schedule, flush, error } = useItemAutosave({
    row,
    readDraft: () => draftRef.current,
    onMerged: (next) => {
      draftRef.current = next;
      setDraft(next);
    },
    onUnitStart,
    onUnitDone,
  });
  const edit = (next: ItemDraft, timing?: "blur") => {
    const wait = itemSaveTiming({
      before: draftRef.current,
      next,
      unitPicked: draftRef.current.unit !== next.unit && timing !== "blur",
    });
    draftRef.current = next;
    setDraft(next);
    schedule(wait);
  };
  return (
    <ItemSheet
      mode="edit"
      target={{ kind: "fixed", item: row.item }}
      current={current}
      draft={draft}
      setDraft={edit}
      onName={(name) => edit({ ...draftRef.current, name })}
      photo={undefined}
      onPhoto={Fn.constVoid}
      error={error}
      onClose={() => closeEditor(flush)}
      onFlush={flush}
    />
  );
}

function closeEditor(flush: () => void) {
  flush();
  closeItemSheet();
}

function MissingRow({ shown }: { readonly shown: boolean }) {
  if (!shown) return null;
  return (
    <Sheet
      onClose={closeItemSheet}
      title={t("Položka už není na seznamu", "Товару вже немає у списку")}
    >
      {null}
    </Sheet>
  );
}

function useTrackedRow(item: string, initialUnit: string) {
  const { list } = useHousehold();
  const [unit, setUnit] = useState(initialUnit);
  const [pendingUnit, setPendingUnit] = useState<string | undefined>(undefined);
  const lastRow = useRef<Row | undefined>(undefined);
  const found = findRow({ item, unit })(list.rows);
  const active = activeEditRow({ found, pendingUnit, last: lastRow.current });
  if (active !== undefined) lastRow.current = active;
  const finishUnit = (next: string | undefined) => {
    if (next !== undefined) setUnit(next);
    setPendingUnit(undefined);
  };
  return { active, photos: list.itemPhotos, startUnit: setPendingUnit, finishUnit };
}

function EditRoute({ item, initialUnit }: { readonly item: string; readonly initialUnit: string }) {
  // Leaving the route hides the sheet; the draft stays for the return.
  const shown = useIsFocused();
  const { active, photos, startUnit, finishUnit } = useTrackedRow(item, initialUnit);
  if (active === undefined) return <MissingRow shown={shown} />;
  return (
    <Editor
      current={photos.get(active.item) ?? ""}
      onUnitDone={finishUnit}
      onUnitStart={startUnit}
      row={active}
    />
  );
}

/** L3: rename the household item, change its photo or this trip's amount (autosaved). */
export function EditScreen() {
  const params = useLocalSearchParams<{ item?: string; unit?: string }>();
  const item = param(params.item);
  const initialUnit = param(params.unit);
  return <EditRoute initialUnit={initialUnit} item={item} key={`${item}:${initialUnit}`} />;
}
