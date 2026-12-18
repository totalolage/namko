import * as Arr from "effect/Array";
import { router } from "expo-router";
import { useState } from "react";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { confirmTrip } from "../../ui/haptics";
import { Hero, Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Row as Line, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { cookingQueue } from "../cooking/cooking";
import type { List } from "../core";
import { formatPurchase } from "../format";
import { formatMultiplier } from "../plan/plan";
import { useHousehold, useSend } from "../session/hooks";
import { type FinishView, finishIntent, finishView, joinIntent } from "./finish";
import { rowAmount, rowKey } from "./list-view";

function Carry({ view }: { readonly view: FinishView }) {
  return (
    <Section>
      {Arr.map(view.carry, (row) => (
        <Line
          end={rowAmount(row)}
          key={rowKey(row)}
          onPress={() =>
            router.push({ pathname: "/item", params: { item: row.item, unit: row.unit } })
          }
          title={row.name}
        />
      ))}
    </Section>
  );
}

function Bought({ view, list }: { readonly view: FinishView; readonly list: List }) {
  return (
    <>
      <Text variant="title">{t("Koupeno", "Куплено")}</Text>
      <Section>
        {Arr.map(view.bought, (buy) => (
          <Line
            end={formatPurchase(buy)}
            key={buy.purchase}
            title={list.catalog.get(buy.item) ?? buy.item}
          />
        ))}
      </Section>
    </>
  );
}

function Review({
  view,
  list,
  solo,
}: {
  readonly view: FinishView;
  readonly list: List;
  readonly solo: boolean;
}) {
  const send = useSend();
  return (
    <Page
      footer={
        <Button
          label={
            solo
              ? t("Dokončit nákup", "Завершити покупку")
              : t("Dokončit za sebe", "Завершити за себе")
          }
          onPress={confirmTrip(() => send(finishIntent(false)))}
        />
      }
      onBack={router.back}
      title={t("Dokončit nákup?", "Завершити покупку?")}
    >
      {solo && (
        <Note
          body={t(
            "Ostatní jen upravovali seznam. Na jejich potvrzení nemusíte čekat.",
            "Інші лише редагували список. Чекати на їхнє підтвердження не потрібно.",
          )}
          title={t("Nakupujete sami", "Ви купуєте самі")}
          tone="good"
        />
      )}
      <Text>
        {view.carry.length > 0
          ? t(
              "Nekoupené položky přeneseme na příští seznam. Co už nepotřebujete, odeberte.",
              "Некуплені товари перенесемо до наступного списку. Те, що вже не потрібно, приберіть.",
            )
          : t("Vše je v košíku.", "Усе в кошику.")}
      </Text>
      <Carry view={view} />
      <Bought list={list} view={view} />
      {!solo && (
        <Note
          body={t("Svou část můžete dokončit už teď.", "Свою частину можна завершити вже зараз.")}
          title={t("Ostatní ještě nakupují", "Інші ще купують")}
        />
      )}
    </Page>
  );
}

function Waiting({ view }: { readonly view: FinishView }) {
  const send = useSend();
  const [confirm, setConfirm] = useState(false);
  if (confirm === true)
    return (
      <Page
        footer={
          <>
            <Button
              label={t("Ukončit za všechny", "Завершити за всіх")}
              onPress={confirmTrip(() => send(finishIntent(true)))}
            />
            <Button label={t("Zpět", "Назад")} onPress={() => setConfirm(false)} variant="plain" />
          </>
        }
        title={t("Ukončit za všechny?", "Завершити за всіх?")}
      >
        <Note
          body={t(
            "Nákup uzavřete i pro ně. Jejich pozdější změny se po připojení porovnají.",
            "Покупку буде закрито й для них. Їхні пізніші зміни звіримо після підключення.",
          )}
          title={t("Ostatní stále nakupují", "Інші досі купують")}
          tone="warn"
        />
        <Text variant="title">
          {view.carry.length > 0
            ? t("Přeneseme na další nákup", "Перенесемо на наступну покупку")
            : t("Vše je v košíku", "Усе в кошику")}
        </Text>
        <Carry view={view} />
      </Page>
    );
  return (
    <Page
      footer={
        <>
          <Button
            label={t("Zpět na seznam", "Назад до списку")}
            onPress={() => router.navigate("/list")}
          />
          <Button
            label={t("Ukončit za všechny", "Завершити за всіх")}
            onPress={() => setConfirm(true)}
            variant="plain"
          />
        </>
      }
      title={t("Máte hotovo", "У вас усе готово")}
    >
      <Hero symbol="check" />
      <Text>
        {t(
          `Nákup se uzavře, až skončí i ostatní (${view.others}).`,
          `Покупка закриється, коли завершать і інші (${view.others}).`,
        )}
      </Text>
    </Page>
  );
}

/** F4: the trip closed. Remaining needs moved to the next list and batches to cooking. */
function Closed({ list }: { readonly list: List }) {
  const queue = cookingQueue(list);
  return (
    <Page
      footer={
        <>
          <Button
            label={t("Začít vařit", "Почати готувати")}
            onPress={() => router.navigate("/cooking")}
          />
          <Button
            label={t("Další nákup", "Наступна покупка")}
            onPress={() => router.navigate("/list")}
            variant="plain"
          />
        </>
      }
      title={t("Nakoupeno", "Покупку завершено")}
    >
      {list.rows.length === 0 ? (
        <Note
          body={t(
            "Na další nákup nezbývá nic přenést.",
            "На наступну покупку нічого не залишилося.",
          )}
          title={t("Vše je nakoupené", "Усе куплено")}
          tone="good"
        />
      ) : (
        <Note
          body={t(
            "Zbývající položky najdete na dalším seznamu.",
            "Решту товарів знайдете в наступному списку.",
          )}
          title={t("Příští seznam je připravený", "Наступний список готовий")}
          tone="good"
        />
      )}
      <Text variant="title">{t("Co budeme vařit", "Що будемо готувати")}</Text>
      <Section>
        {Arr.map(queue, (entry) => (
          <Line
            detail={formatMultiplier(entry.batch.multiplier)}
            key={entry.batch.batch}
            onPress={() =>
              router.push({ pathname: "/batch", params: { batch: entry.batch.batch } })
            }
            title={entry.batch.name}
          />
        ))}
      </Section>
    </Page>
  );
}

function NotShopping() {
  const send = useSend();
  return (
    <Page
      footer={
        <Button
          label={t("Přidat se k nákupu", "Приєднатися до покупки")}
          onPress={() => send(joinIntent)}
        />
      }
      onBack={router.back}
      title={t("Nejste na nákupu", "Ви не берете участі в покупці")}
    >
      <Text>
        {t(
          "Úpravy seznamu z domova z vás nákupčího nedělají. Přidejte se nebo označte první položku.",
          "Редагування списку вдома не робить вас покупцем. Приєднайтеся або відмітьте перший товар.",
        )}
      </Text>
    </Page>
  );
}

/** F1 shared review, F2 waiting, F3 finish for everyone, F5 solo finish and F4 closed. */
export function FinishScreen() {
  const { list, membership } = useHousehold();
  const [trip] = useState(list.trip);
  const view = finishView(membership)(list);
  if (list.trip > trip) return <Closed list={list} />;
  switch (view.mode) {
    case "unavailable":
      return <NotShopping />;
    case "waiting":
      return <Waiting view={view} />;
    case "solo":
    case "shared":
      return <Review list={list} solo={view.mode === "solo"} view={view} />;
  }
}
