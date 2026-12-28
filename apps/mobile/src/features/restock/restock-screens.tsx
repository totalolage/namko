import * as Arr from "effect/Array";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { t } from "../../locale";
import { FoldedList } from "../../ui/anchored-list";
import { Button } from "../../ui/button";
import { cn } from "../../ui/cn";
import { Field } from "../../ui/field";
import { EmptyState, Page, PageHeader, Pair } from "../../ui/layout";
import { pageMetrics } from "../../ui/navigation";
import { Note } from "../../ui/note";
import { Choice, Row, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { useFold } from "../../ui/use-fold";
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
          variant="plain"
        />
      </Pair>
    </Section>
  );
}

/** History stays reachable even when there are no due suggestions. */
export function RestockScreen() {
  const { list } = useHousehold();
  const due = suggestions(list);
  const fold = useFold();
  const metrics = pageMetrics(useWindowDimensions().width);
  const title = t("Spíž", "Комора");
  return (
    <View className="flex-1 bg-paper">
      <FoldedList
        fold={fold}
        label={title}
        belowId="pantry-history"
        above={
          <View style={{ padding: metrics.padding, gap: metrics.gap }}>
            <PageHeader title={title} />
            {due.length === 0 ? (
              <EmptyState
                symbol="emptyPantry"
                message={t("Zatím žádné návrhy", "Пропозицій поки немає")}
              />
            ) : (
              <Text>{t("Co už doma dochází?", "Що вдома закінчується?")}</Text>
            )}
            {Arr.map(due, (suggestion) => (
              <SuggestionRow key={rowKey(suggestion.row)} suggestion={suggestion} />
            ))}
          </View>
        }
        below={<PastPurchases />}
      />
      <View className={cn("border-t border-line bg-paper", metrics.footer)}>
        <Button label={t("Přidat ručně", "Додати вручну")} onPress={() => router.push("/add")} />
      </View>
    </View>
  );
}

const readd = (past: PastItem) => router.push({ pathname: "/add", params: { ...pastDraft(past) } });

/** R2: every purchase is searchable, including hidden and unlearned items. */
function PastPurchases() {
  const { list } = useHousehold();
  const [query, setQuery] = useState("");
  const items = pastItems(query)(list);
  return (
    <View className="gap-4">
      <Text variant="title">{t("Minulé nákupy", "Минулі покупки")}</Text>
      <Field
        label={t("Najít položku", "Знайти товар")}
        onChangeText={setQuery}
        placeholder={t("Hledat v nákupech", "Шукати в покупках")}
        value={query}
      />
      {list.purchases.length === 0 && (
        <Text>{t("Zatím tu nejsou žádné nákupy.", "Покупок поки немає.")}</Text>
      )}
      {items.length === 0 && list.purchases.length > 0 && (
        <Text>{t("Žádná položka neodpovídá hledání.", "Товарів не знайдено.")}</Text>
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
    </View>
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
