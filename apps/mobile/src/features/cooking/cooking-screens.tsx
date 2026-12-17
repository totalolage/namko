import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { EmptyState, Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Row, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { formatQuantity } from "../format";
import { param } from "../params";
import { formatMultiplier } from "../plan/plan";
import { useHousehold, useSend } from "../session/hooks";
import { useTabNavigation } from "../session/tab-navigation";
import {
  batchIngredients,
  type CookingBatch,
  cookIntent,
  cookingQueue,
  dismissIntent,
  findBatch,
} from "./cooking";

const missingText = (names: string) => t(`Chybí ${names}`, `Бракує: ${names}`);

const status = (entry: CookingBatch) =>
  entry.missing.length === 0
    ? formatMultiplier(entry.batch.multiplier)
    : `${formatMultiplier(entry.batch.multiplier)} · ${missingText(
        Arr.join(
          Arr.map(entry.missing, (m) => m.name),
          ", ",
        ),
      )}`;

/** C0 nothing to cook and C1 the queue. Repeated dishes stay separate batches. */
export function CookingScreen() {
  const navigate = useTabNavigation();
  const { list } = useHousehold();
  const queue = cookingQueue(list);
  if (queue.length === 0 && list.plan.length === 0)
    return (
      <Page
        footer={
          <Button
            label={t("Vybrat z kuchařky", "Вибрати з рецептів")}
            onPress={() => navigate("/plan")}
          />
        }
        title={t("Plán jídel", "План страв")}
      >
        <EmptyState
          symbol="emptyCalendar"
          message={t("Zatím žádná jídla v plánu", "Страв поки не заплановано")}
        />
      </Page>
    );
  return (
    <Page
      footer={
        <Button
          label={t("+ Naplánovat další jídla", "+ Запланувати ще страви")}
          onPress={() => navigate("/plan")}
          variant="plain"
        />
      }
      title={t("Plán jídel", "План страв")}
    >
      {list.plan.length > 0 && (
        <Section>
          <Text variant="title">{t("Na příští nákup", "На наступну покупку")}</Text>
          {Arr.map(list.plan, (batch) => (
            <Row key={batch.batch} title={batch.name} end={formatMultiplier(batch.multiplier)} />
          ))}
          <Button
            label={t("Zkontrolovat kuchyni", "Перевірити кухню")}
            onPress={() => router.push("/kitchen")}
          />
        </Section>
      )}
      {queue.length > 0 && (
        <Section>
          <Text variant="title">{t("Co vaříme", "Що готуємо")}</Text>
          <Text>
            {t("Každou várku můžete dokončit zvlášť.", "Кожну порцію можна завершити окремо.")}
          </Text>
          {Arr.map(queue, (entry) => (
            <Row
              detail={status(entry)}
              key={entry.batch.batch}
              onPress={() =>
                router.push({ pathname: "/batch", params: { batch: entry.batch.batch } })
              }
              title={entry.batch.name}
            />
          ))}
        </Section>
      )}
    </Page>
  );
}

function Batch({ entry }: { readonly entry: CookingBatch }) {
  const { list } = useHousehold();
  const send = useSend();
  return (
    <Page
      footer={
        <Button
          label={t("Označit jako uvařené", "Позначити як приготоване")}
          onPress={() => {
            send(cookIntent(entry.batch));
            router.back();
          }}
        />
      }
      onBack={router.back}
      title={`${entry.batch.name} · ${formatMultiplier(entry.batch.multiplier)}`}
    >
      {Arr.map(entry.missing, (missing) => (
        <Note
          body={t("Po nákupu upozornění zmizí.", "Після покупки сповіщення зникне.")}
          key={missing.item}
          title={missingText(missing.name)}
          tone="warn"
        >
          <Button
            label={t(`${missing.name} už mám`, `${missing.name} уже є`)}
            onPress={() => send(dismissIntent(entry.batch)(missing.item))}
            size="fit"
            variant="link"
          />
        </Note>
      ))}
      <Section>
        {Arr.map(batchIngredients(entry.batch)(list), (i) => (
          <Row end={formatQuantity(i)} key={`${i.item}:${i.unit}`} title={i.name} />
        ))}
      </Section>
    </Page>
  );
}

/** C2: a batch's scaled ingredients and missing flags. */
export function BatchScreen() {
  const params = useLocalSearchParams<{ batch?: string }>();
  const { list } = useHousehold();
  const entry = findBatch(param(params.batch))(list);
  if (Option.isNone(entry))
    return <Page onBack={router.back} title={t("Várka je uvařená", "Порцію приготовано")} />;
  return <Batch entry={entry.value} />;
}
