import * as Arr from "effect/Array";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Hero, Page, Pair } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice, Row, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { formatPurchase, formatQuantity } from "../format";
import { param } from "../params";
import { useHousehold, useSend } from "../session/hooks";
import { rowKey } from "../shopping/list-view";
import {
  mergeIntent,
  mergeView,
  type PastItem,
  pastDraft,
  pastItems,
  restockIntent,
  type Suggestion,
  skipIntent,
  suggestions,
} from "./restock";

function SuggestionRow({ suggestion }: { readonly suggestion: Suggestion }) {
  const send = useSend();
  const { row, listed } = suggestion;
  return (
    <Section>
      <Row
        detail={
          listed === undefined
            ? ""
            : `Na seznamu ${formatQuantity({ amount: listed.due, unit: listed.unit })}`
        }
        end={formatQuantity(row)}
        title={row.name}
      />
      <Pair>
        <Button
          label={listed === undefined ? "Přidat" : "Přidat k seznamu"}
          onPress={() => send(restockIntent(row))}
          size="fit"
          variant="go"
        />
        <Button
          label="Tentokrát ne"
          onPress={() => send(skipIntent(false)(row))}
          size="fit"
          variant="plain"
        />
        <Button
          label="Nenabízet"
          onPress={() => send(skipIntent(true)(row))}
          size="fit"
          variant="mild"
        />
      </Pair>
    </Section>
  );
}

/** R0 no history yet and R1 likely due items. Nothing is added automatically. */
export function RestockScreen() {
  const { list } = useHousehold();
  const due = suggestions(list);
  return (
    <Page
      footer={
        <>
          {due.length > 0 && (
            <Button label="Minulé nákupy" onPress={() => router.push("/history")} variant="plain" />
          )}
          <Button label="Přidat ručně" onPress={() => router.push("/add")} />
        </>
      }
      title="Doplnit zásoby"
    >
      {due.length === 0 ? (
        <>
          <Hero symbol="stock" />
          <Text>
            Až něco koupíte opakovaně, odhadneme podle množství a času, kdy to bude znovu potřeba.
          </Text>
          <Button
            label="Prohledat nákupy"
            onPress={() => router.push("/history")}
            variant="plain"
          />
        </>
      ) : (
        <Text>Co už doma dochází?</Text>
      )}
      {Arr.map(due, (suggestion) => (
        <SuggestionRow key={rowKey(suggestion.row)} suggestion={suggestion} />
      ))}
    </Page>
  );
}

const readd = (past: PastItem) => router.push({ pathname: "/add", params: { ...pastDraft(past) } });

/** R2: every purchase is searchable, including hidden and unlearned items. */
export function HistoryScreen() {
  const { list } = useHousehold();
  const [query, setQuery] = useState("");
  const items = pastItems(query)(list);
  return (
    <Page onBack={router.back} title="Minulé nákupy">
      <Field
        label="Najít položku"
        onChangeText={setQuery}
        placeholder="Hledat v nákupech"
        value={query}
      />
      {list.purchases.length === 0 && <Text>Zatím tu nejsou žádné nákupy.</Text>}
      <Section>
        {Arr.map(items, (past) => (
          <Row
            detail={formatPurchase(past.last)}
            end="+"
            key={past.item}
            onPress={() => readd(past)}
            title={past.name}
          />
        ))}
      </Section>
      {list.catalog.size > 1 && (
        <Button label="Sloučit položky" onPress={() => router.push("/merge")} variant="plain" />
      )}
    </Page>
  );
}

function MergeChoices(props: {
  readonly candidates: readonly (readonly [string, string])[];
  readonly survivor: string;
  readonly pick: (item: string) => void;
}) {
  return (
    <Section>
      {Arr.map(props.candidates, ([item, label]) => (
        <Choice
          key={item}
          onPress={() => props.pick(item)}
          selected={item === props.survivor}
          title={label}
        />
      ))}
    </Section>
  );
}

/** R3: merge a duplicate into the surviving item. Units stay separate. */
export function MergeScreen() {
  const params = useLocalSearchParams<{ item?: string }>();
  const { list } = useHousehold();
  const send = useSend();
  const [duplicate, setDuplicate] = useState(param(params.item));
  const [survivor, setSurvivor] = useState("");
  const view = mergeView({ duplicate, survivor })(list.catalog);
  const merge = () => {
    send(mergeIntent(survivor)(duplicate));
    router.back();
  };
  return (
    <Page
      footer={
        <>
          <Button disabled={!view.ready} label="Sloučit" onPress={merge} />
          <Button label="Zrušit" onPress={router.back} variant="plain" />
        </>
      }
      onBack={router.back}
      title="Sloučit položky?"
    >
      <Text>{view.prompt}</Text>
      {view.kept !== undefined && (
        <Note
          body="Spojí se historie, balení a reference v receptech. Kilogramy a kusy zůstanou oddělené."
          title={`Zůstane „${view.kept}“`}
          tone="warn"
        />
      )}
      <MergeChoices
        candidates={view.candidates}
        pick={duplicate === "" ? setDuplicate : setSurvivor}
        survivor={survivor}
      />
    </Page>
  );
}
