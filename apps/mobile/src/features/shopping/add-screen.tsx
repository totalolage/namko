import * as Arr from "effect/Array";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { sameName } from "../../../../../packages/core/src/ingredient-lookup";
import { unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import type { MenuOption } from "../../ui/select";
import { freshId } from "../ids";
import type { Photo } from "../plan/photo";
import { existingItem } from "../plan/photo-target";
import { useHousehold } from "../session/hooks";
import { addIntent, draftFromParams, type ItemDraft, pendingMatches } from "./draft";
import { ItemSheet } from "./item-sheet";

/** Household items matching the typed name, offered as a dropdown under the name field. */
function matchOptions(
  matches: readonly { readonly item: string; readonly name: string }[],
  choose: (item: string, name: string) => void,
): readonly MenuOption[] {
  return Arr.map(matches, (match) => ({
    key: match.item,
    title: match.name,
    onPress: () => choose(match.item, match.name),
  }));
}

/** L2: type from anywhere. Choose a household match or create the item. */
export function AddScreen() {
  const { list } = useHousehold();
  const { draft, setDraft, chosen, choose, shown, current, onPhoto, clearPhoto } = useItemDraft(
    list.catalog,
    list.itemPhotos,
  );
  return (
    <ItemSheet
      mode="add"
      target={{ kind: "draft", item: chosen, name: draft.name }}
      current={current}
      draft={draft}
      setDraft={(next) => setDraft(next)}
      onName={(name) => choose(undefined, name)}
      photo={shown}
      onPhoto={onPhoto}
      onPhotoSaved={clearPhoto}
      intents={() =>
        addIntent({
          draft,
          catalog: list.catalog,
          id: freshId,
          chosen,
          units: unitOptionsOf(list.units),
        })
      }
      nameSuggestions={() => matchOptions(pendingMatches({ chosen, draft })(list.catalog), choose)}
    />
  );
}

function itemPreview(input: {
  readonly photo: { readonly name: string; readonly photo?: Photo };
  readonly name: string;
  readonly existing: string | undefined;
  readonly photos: ReadonlyMap<string, string>;
}) {
  const { photo, name, existing, photos } = input;
  return {
    shown: sameName({ before: photo.name, after: name }) ? photo.photo : undefined,
    current: existing === undefined ? "" : (photos.get(existing) ?? ""),
  };
}

function useItemDraft(catalog: ReadonlyMap<string, string>, photos: ReadonlyMap<string, string>) {
  const params = useLocalSearchParams<{ name?: string; amount?: string; unit?: string }>();
  const [draft, setDraft] = useState<ItemDraft>(() => draftFromParams(params));
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  // Show the staged photo only while its original name matches.
  const [photo, setPhoto] = useState<{ readonly name: string; readonly photo?: Photo }>({
    name: "",
  });
  const existing = existingItem({ item: chosen, name: draft.name, catalog });
  const { shown, current } = itemPreview({
    photo,
    name: draft.name,
    existing,
    photos,
  });
  const choose = (item: string | undefined, name: string) => {
    setChosen(item);
    setDraft({ ...draft, name });
  };
  const onPhoto = (next: Photo) => setPhoto({ name: draft.name, photo: next });
  const clearPhoto = () => setPhoto({ name: "" });
  return { draft, setDraft, chosen, choose, shown, current, onPhoto, clearPhoto };
}
