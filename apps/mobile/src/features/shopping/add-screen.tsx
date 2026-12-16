import * as Arr from "effect/Array";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice, Section } from "../../ui/rows";
import { freshId } from "../ids";
import { ItemPhotoField } from "../plan/item-photo-field";
import type { Photo } from "../plan/photo";
import { useHousehold } from "../session/hooks";
import { AmountFields } from "./amount-fields";
import { addIntent, draftFromParams, type ItemDraft, pendingMatches } from "./draft";
import { useItemSave } from "./use-item-save";

function Matches(props: {
  readonly matches: readonly { readonly item: string; readonly name: string }[];
  readonly choose: (item: string, name: string) => void;
}) {
  if (props.matches.length === 0) return null;
  return (
    <Section>
      {Arr.map(props.matches, (match) => (
        <Choice
          key={match.item}
          onPress={() => props.choose(match.item, match.name)}
          title={match.name}
        />
      ))}
    </Section>
  );
}

/** L2: type from anywhere. Choose a household match or create the item. */
export function AddScreen() {
  const params = useLocalSearchParams<{ name?: string; amount?: string; unit?: string }>();
  const { list } = useHousehold();
  const [draft, setDraft] = useState<ItemDraft>(() => draftFromParams(params));
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  // A photo belongs to the name it was chosen for; renaming drops it.
  const [photo, setPhoto] = useState<{ readonly name: string; readonly photo?: Photo }>({
    name: "",
  });
  const shown = photo.name === draft.name ? photo.photo : undefined;
  const { error, pending, saving, onBusy, save: record } = useItemSave();
  const save = () =>
    record(addIntent({ draft, catalog: list.catalog, id: freshId, chosen }), shown);
  const choose = (item: string | undefined, name: string) => {
    setChosen(item);
    setDraft({ ...draft, name });
  };
  return (
    <Page
      footer={
        <Button
          disabled={pending}
          label={t("Přidat na seznam", "Додати до списку")}
          onPress={save}
        />
      }
      onBack={router.back}
      title={t("Přidat položku", "Додати товар")}
    >
      <ItemPhotoField
        current={chosen === undefined ? "" : (list.itemPhotos.get(chosen) ?? "")}
        disabled={saving}
        name={draft.name}
        onBusy={onBusy}
        onPhoto={(next) => setPhoto({ name: draft.name, photo: next })}
        photo={shown}
      >
        <Field
          autoFocus
          label={t("Název", "Назва")}
          onChangeText={(name) => choose(undefined, name)}
          onSubmit={save}
          placeholder={t("Např. jogurt", "Напр., йогурт")}
          value={draft.name}
        />
      </ItemPhotoField>
      <Matches choose={choose} matches={pendingMatches({ chosen, draft })(list.catalog)} />
      <AmountFields draft={draft} onChange={setDraft} unitHint={t("Např. l", "Напр., л")} />
      {error !== "" && <Note title={error} tone="warn" />}
    </Page>
  );
}
