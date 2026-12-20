import * as Effect from "effect/Effect";
import { useRef, useState } from "react";
import type { FreshNameCheck } from "../../../../../packages/core/src/ingredient-creation";
import { t } from "../../locale";
import { Field } from "../../ui/field";
import { Note } from "../../ui/note";
import { Sheet } from "../../ui/sheet";
import { Text } from "../../ui/text";
import type { AutosaveOutcome } from "../autosave";
import { host } from "../session/app-session";
import { useHousehold } from "../session/hooks";
import { useAutosave } from "../use-autosave";
import { ItemPhotoTile } from "./item-photo-field";
import {
  editItemName,
  freshNameMessage,
  type PantryItemBaseline,
  type PantryItemContext,
  pantryItemIntents,
  type SheetDraft,
} from "./new-ingredient";
export interface PantryItemProps {
  readonly item: string;
  readonly name: string;
  readonly onClose: () => void;
}

interface Form {
  readonly item: string;
  readonly draft: SheetDraft & { readonly error: string };
  readonly change: (name: string) => void;
  readonly check: FreshNameCheck;
  readonly flush: () => void;
  readonly submit: () => void;
}

interface PantrySave {
  readonly context: PantryItemContext;
  readonly draft: SheetDraft;
}

const persistPantry = Effect.fn("pantry.save")(function* (
  latest: { readonly current: PantrySave },
  saved: { current: PantryItemBaseline },
) {
  const { context, draft } = latest.current;
  const edits = pantryItemIntents({ ...context, baseline: saved.current })(draft);
  if (!edits.ok) return { kind: "invalid", error: edits.error } as const;
  if (edits.value.length === 0) return { kind: "noop" } as const;
  yield* Effect.forEach(edits.value, host.record, { discard: true, concurrency: 1 });
  for (const edit of edits.value) {
    if (edit.kind === "set" && edit.name !== undefined) saved.current = { name: edit.name };
  }
  return { kind: "saved" } as const;
});

function usePantryAutosave(input: PantrySave) {
  const latest = useRef(input);
  latest.current = input;
  const saved = useRef(input.context.baseline);
  return useAutosave(() =>
    persistPantry(latest, saved).pipe(
      Effect.orElseSucceed(
        (): AutosaveOutcome => ({
          kind: "failed",
          error: t("Položku se nepodařilo uložit.", "Не вдалося зберегти товар."),
        }),
      ),
    ),
  );
}

function usePantryItem(props: PantryItemProps): Form {
  const { list } = useHousehold();
  const [baseline] = useState<PantryItemBaseline>(() => ({
    name: list.catalog.get(props.item) ?? props.name,
  }));
  const [draft, change] = useState(baseline);
  const context = { item: props.item, baseline, catalog: list.catalog };
  const { schedule, flush, error } = usePantryAutosave({ context, draft });
  return {
    item: props.item,
    draft: { ...draft, error },
    change: (name) => {
      change({ name });
      schedule();
    },
    check: editItemName(context)(draft.name),
    flush,
    submit: flush,
  };
}

/** Warns when the edited name already belongs to another household item. */
function Duplicate({ check }: { readonly check: FreshNameCheck }) {
  if (check.kind !== "existing") return null;
  return <Note title={freshNameMessage(check)} tone="warn" />;
}

interface ShellProps {
  readonly form: Form;
  readonly title: string;
  readonly hint: string;
  readonly onCancel: () => void;
}

function Details(props: ShellProps) {
  const { form } = props;
  const { draft } = form;
  return (
    <>
      <ItemPhotoTile item={form.item}>
        <Field
          label={t("Název", "Назва")}
          maxLength={256}
          onChangeText={form.change}
          onBlur={form.flush}
          onSubmit={form.submit}
          value={draft.name}
        />
      </ItemPhotoTile>
      <Duplicate check={form.check} />
      <Text variant="small">{props.hint}</Text>
      {draft.error !== "" && <Note title={draft.error} tone="warn" />}
    </>
  );
}

function ItemFormSheet(props: ShellProps) {
  return (
    <Sheet onClose={props.onCancel} title={props.title}>
      <Details {...props} />
    </Sheet>
  );
}

/**
 * Edits an existing household item's name across the household
 * without altering any recipe or shopping list quantities.
 */
export function PantryItemSheet(props: PantryItemProps) {
  const form = usePantryItem(props);
  return (
    <ItemFormSheet
      form={form}
      hint={t(
        "Název se změní v nákupech i receptech celé domácnosti.",
        "Назва зміниться в покупках і рецептах усієї домівки.",
      )}
      onCancel={() => {
        form.submit();
        props.onClose();
      }}
      title={t("Upravit položku", "Редагувати товар")}
    />
  );
}
