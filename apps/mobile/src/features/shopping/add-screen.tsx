import * as Arr from "effect/Array";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice, Section } from "../../ui/rows";
import { freshId } from "../ids";
import { useHousehold } from "../session/hooks";
import { useSubmit } from "../use-submit";
import { AmountFields } from "./amount-fields";
import { addIntent, draftFromParams, type ItemDraft, pendingMatches } from "./draft";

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
  const { error, submit } = useSubmit();
  const save = () => submit(addIntent({ draft, catalog: list.catalog, id: freshId, chosen }));
  const choose = (item: string | undefined, name: string) => {
    setChosen(item);
    setDraft({ ...draft, name });
  };
  return (
    <Page
      footer={<Button label="Přidat na seznam" onPress={save} />}
      onBack={router.back}
      title="Přidat položku"
    >
      <Field
        autoFocus
        label="Název"
        onChangeText={(name) => choose(undefined, name)}
        onSubmit={save}
        placeholder="Např. jogurt"
        value={draft.name}
      />
      <Matches choose={choose} matches={pendingMatches({ chosen, draft })(list.catalog)} />
      <AmountFields draft={draft} onChange={setDraft} unitHint="Např. l" />
      {error !== "" && <Note title={error} tone="warn" />}
    </Page>
  );
}
