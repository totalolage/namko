import * as Arr from "effect/Array";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import type { MenuOption } from "../../ui/select";
import { freshId } from "../ids";
import { useHousehold } from "../session/hooks";
import { addIntent, draftFromParams, type ItemDraft, matchedItem, pendingMatches } from "./draft";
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
  const { draft, setDraft, chosen, choose } = useItemDraft();
  return (
    <ItemSheet
      mode="add"
      item={matchedItem({ catalog: list.catalog, chosen, name: draft.name })}
      draft={draft}
      setDraft={(next) => setDraft(next)}
      onName={(name) => choose(undefined, name)}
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

function useItemDraft() {
  const params = useLocalSearchParams<{ name?: string; amount?: string; unit?: string }>();
  const [draft, setDraft] = useState<ItemDraft>(() => draftFromParams(params));
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const choose = (item: string | undefined, name: string) => {
    setChosen(item);
    setDraft({ ...draft, name });
  };
  return { draft, setDraft, chosen, choose };
}
