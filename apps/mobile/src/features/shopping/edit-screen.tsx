import * as Option from "effect/Option";
import { useIsFocused, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { t } from "../../locale";
import { Sheet } from "../../ui/sheet";
import type { Row } from "../core";
import { param } from "../params";
import type { Photo } from "../plan/photo";
import { useHousehold } from "../session/hooks";
import { draftOf, editIntents } from "./draft";
import { ItemSheet } from "./item-sheet";
import { findRow } from "./list-view";
import { closeItemSheet } from "./use-item-save";

function Editor({ row, current }: { readonly row: Row; readonly current: string }) {
  const [baseline] = useState(() => draftOf(row));
  const [draft, setDraft] = useState(baseline);
  const [photo, setPhoto] = useState<Photo | undefined>(undefined);
  return (
    <ItemSheet
      mode="edit"
      current={current}
      draft={draft}
      setDraft={setDraft}
      onName={(name) => setDraft({ ...draft, name })}
      photo={photo}
      onPhoto={setPhoto}
      intents={() => editIntents({ ...draft, baseline })(row)}
    />
  );
}

/** L3: rename the household item, change its photo or this trip's amount. */
export function EditScreen() {
  const params = useLocalSearchParams<{ item?: string; unit?: string }>();
  const { list } = useHousehold();
  const row = findRow({ item: param(params.item), unit: param(params.unit) })(list.rows);
  // Leaving the route hides the sheet; the draft stays for the return.
  const shown = useIsFocused();
  if (Option.isNone(row))
    return shown ? (
      <Sheet
        onClose={closeItemSheet}
        title={t("Položka už není na seznamu", "Товару вже немає у списку")}
      >
        {null}
      </Sheet>
    ) : null;
  return (
    <Editor
      current={list.itemPhotos.get(row.value.item) ?? ""}
      key={`${row.value.item}:${row.value.unit}`}
      row={row.value}
    />
  );
}
