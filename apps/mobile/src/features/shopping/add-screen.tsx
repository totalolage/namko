import * as Arr from "effect/Array";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { sameName } from "../../../../../packages/core/src/ingredient-lookup";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Page } from "../../ui/layout";
import { Choice, Section } from "../../ui/rows";
import { ErrorNote } from "../error-note";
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
  const { list } = useHousehold();
  const { draft, setDraft, chosen, choose, shown, current, onPhoto } = useItemDraft(
    list.itemPhotos,
  );
  const { error, pending, saving, onBusy, save: record } = useItemSave();
  const save = () =>
    record(addIntent({ draft, catalog: list.catalog, id: freshId, chosen }), shown);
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
        current={current}
        disabled={saving}
        name={draft.name}
        onBusy={onBusy}
        onPhoto={onPhoto}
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
      <ErrorNote error={error} />
    </Page>
  );
}

function itemPreview(input: {
  readonly photo: { readonly name: string; readonly photo?: Photo };
  readonly name: string;
  readonly chosen: string | undefined;
  readonly photos: ReadonlyMap<string, string>;
}) {
  const { photo, name, chosen, photos } = input;
  return {
    shown: sameName({ before: photo.name, after: name }) ? photo.photo : undefined,
    current: chosen === undefined ? "" : (photos.get(chosen) ?? ""),
  };
}

function useItemDraft(photos: ReadonlyMap<string, string>) {
  const params = useLocalSearchParams<{ name?: string; amount?: string; unit?: string }>();
  const [draft, setDraft] = useState<ItemDraft>(() => draftFromParams(params));
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  // A photo belongs to the name it was chosen for; renaming drops it.
  const [photo, setPhoto] = useState<{ readonly name: string; readonly photo?: Photo }>({
    name: "",
  });
  const { shown, current } = itemPreview({
    photo,
    name: draft.name,
    chosen,
    photos,
  });
  const choose = (item: string | undefined, name: string) => {
    setChosen(item);
    setDraft({ ...draft, name });
  };
  const onPhoto = (next: Photo) => setPhoto({ name: draft.name, photo: next });
  return { draft, setDraft, chosen, choose, shown, current, onPhoto };
}
