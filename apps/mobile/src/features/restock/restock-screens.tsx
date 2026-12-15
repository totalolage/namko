import * as Arr from "effect/Array";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { t } from "../../locale";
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
            : t(
                `Na seznamu ${formatQuantity({ amount: listed.due, unit: listed.unit })}`,
                `У списку ${formatQuantity({ amount: listed.due, unit: listed.unit })}`,
              )
        }
        end={formatQuantity(row)}
        title={row.name}
      />
      <Pair>
        <Button
          label={
            listed === undefined ? t("Přidat", "Додати") : t("Přidat k seznamu", "Додати до списку")
          }
          onPress={() => send(restockIntent(row))}
          size="fit"
          variant="go"
        />
        <Button
          label={t("Tentokrát ne", "Цього разу ні")}
          onPress={() => send(skipIntent(false)(row))}
          size="fit"
          variant="plain"
        />
        <Button
          label={t("Nenabízet", "Не пропонувати")}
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
            <Button
              label={t("Minulé nákupy", "Минулі покупки")}
              onPress={() => router.push("/history")}
              variant="plain"
            />
          )}
          <Button label={t("Přidat ručně", "Додати вручну")} onPress={() => router.push("/add")} />
        </>
      }
      title={t("Doplnit zásoby", "Поповнити запаси")}
    >
      {due.length === 0 ? (
        <>
          <Hero symbol="stock" />
          <Text>
            {t(
              "Až něco koupíte opakovaně, odhadneme podle množství a času, kdy to bude znovu potřeba.",
              "Коли щось купите кілька разів, ми оцінимо за кількістю й часом, коли воно знадобиться знову.",
            )}
          </Text>
          <Button
            label={t("Prohledat nákupy", "Переглянути покупки")}
            onPress={() => router.push("/history")}
            variant="plain"
          />
        </>
      ) : (
        <Text>{t("Co už doma dochází?", "Що вдома закінчується?")}</Text>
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
    <Page onBack={router.back} title={t("Minulé nákupy", "Минулі покупки")}>
      <Field
        label={t("Najít položku", "Знайти товар")}
        onChangeText={setQuery}
        placeholder={t("Hledat v nákupech", "Шукати в покупках")}
        value={query}
      />
      {list.purchases.length === 0 && (
        <Text>{t("Zatím tu nejsou žádné nákupy.", "Покупок поки немає.")}</Text>
      )}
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
        <Button
          label={t("Sloučit položky", "Об’єднати товари")}
          onPress={() => router.push("/merge")}
          variant="plain"
        />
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
          <Button disabled={!view.ready} label={t("Sloučit", "Об’єднати")} onPress={merge} />
          <Button label={t("Zrušit", "Скасувати")} onPress={router.back} variant="plain" />
        </>
      }
      onBack={router.back}
      title={t("Sloučit položky?", "Об’єднати товари?")}
    >
      <Text>{view.prompt}</Text>
      {view.kept !== undefined && (
        <Note
          body={t(
            "Spojí se historie, balení a reference v receptech. Kilogramy a kusy zůstanou oddělené.",
            "Об’єднаються історія, упаковки та посилання в рецептах. Кілограми й штуки залишаться окремо.",
          )}
          title={t(`Zůstane „${view.kept}“`, `Залишиться «${view.kept}»`)}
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
