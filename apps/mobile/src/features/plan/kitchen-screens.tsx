import * as Arr from "effect/Array";
import { router } from "expo-router";
import { useState } from "react";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice, Row, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import type { Need } from "../core";
import { ErrorNote } from "../error-note";
import { formatQuantity } from "../format";
import { useHousehold } from "../session/hooks";
import { useSubmit } from "../use-submit";
import {
  amountOf,
  changedNeeds,
  checkAll,
  needDetail,
  needGroups,
  needKey,
  proposedTotal,
  reviewIntent,
  shortages,
  toggleKey,
  withAmount,
} from "./kitchen";

function NeedAmount(props: {
  readonly need: Need;
  readonly amounts: ReadonlyMap<string, string>;
  readonly onChange: (amounts: ReadonlyMap<string, string>) => void;
}) {
  const { need, amounts } = props;
  if (need.amount === null)
    return <Row detail={t("Bez množství", "Без кількості")} title={need.name} />;
  return (
    <Field
      keyboard="decimal"
      label={`${need.name} (${need.unit}) · ${needDetail(need)}`}
      onChangeText={(text) => props.onChange(withAmount({ need, text })(amounts))}
      value={amountOf(amounts)(need)}
    />
  );
}

const toList = () => router.navigate("/");

function Amounts({
  needs,
  onBack,
}: {
  readonly needs: readonly Need[];
  readonly onBack: () => void;
}) {
  const [amounts, setAmounts] = useState<ReadonlyMap<string, string>>(() => shortages(needs));
  const { error, submit } = useSubmit(toList);
  return (
    <Page
      footer={
        <Button
          label={t("Přidat na seznam", "Додати до списку")}
          onPress={() => submit(checkAll(amounts)(needs))}
        />
      }
      onBack={onBack}
      title={t("Kolik chybí?", "Скільки бракує?")}
    >
      <Text>
        {t(
          "Zadejte jen to, co potřebujete dokoupit. Kusy a hmotnost zůstávají zvlášť.",
          "Вкажіть лише те, що треба докупити. Штуки й вага рахуються окремо.",
        )}
      </Text>
      {Arr.map(needs, (need) => (
        <NeedAmount amounts={amounts} key={needKey(need)} need={need} onChange={setAmounts} />
      ))}
      <ErrorNote error={error} />
    </Page>
  );
}

function Checklist(props: {
  readonly needs: readonly Need[];
  readonly missing: ReadonlySet<string>;
  readonly toggle: (need: Need) => void;
}) {
  return Arr.map(needGroups(props.needs), (group) => (
    <Section key={group.item}>
      {Arr.map(group.needs, (need) => (
        <Choice
          detail={needDetail(need)}
          key={needKey(need)}
          onPress={() => props.toggle(need)}
          selected={props.missing.has(needKey(need))}
          title={`${need.name} ${formatQuantity(need)}`}
        />
      ))}
    </Section>
  ));
}

/** P5 kitchen check and P7 amounts to buy. Starts fresh for each trip. */
export function KitchenScreen() {
  const { list } = useHousehold();
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState(false);
  const selected = Arr.filter(list.kitchen, (n) => missing.has(needKey(n)));
  if (editing === true) return <Amounts needs={selected} onBack={() => setEditing(false)} />;
  return (
    <Page
      footer={
        <Button
          disabled={selected.length === 0}
          label={t(`Pokračovat (${selected.length})`, `Продовжити (${selected.length})`)}
          onPress={() => setEditing(true)}
        />
      }
      onBack={router.back}
      title={t("Co doma chybí?", "Чого бракує вдома?")}
    >
      <Text>
        {t(
          "Vyberte jen to, co chybí. Množství upravíte v dalším kroku.",
          "Виберіть лише те, чого бракує. Кількість зміните на наступному кроці.",
        )}
      </Text>
      <Checklist
        missing={missing}
        needs={list.kitchen}
        toggle={(need) => setMissing(toggleKey(needKey(need))(missing))}
      />
    </Page>
  );
}

function Review({ need }: { readonly need: Need }) {
  const [total, setTotal] = useState(() => proposedTotal(need));
  const { error, submit } = useSubmit(() => undefined);
  const confirm = () => submit(reviewIntent(total)(need));
  return (
    <Section>
      <Text variant="strong">{need.name}</Text>
      <Row
        end={formatQuantity({ amount: need.current, unit: need.unit })}
        title={t("Teď na seznamu", "Зараз у списку")}
      />
      <Row
        end={formatQuantity({ amount: need.share, unit: need.unit })}
        title={t("Dříve pro recepty", "Раніше для рецептів")}
      />
      <Row end={formatQuantity(need)} title={t("Nově pro recepty", "Тепер для рецептів")} />
      <Field
        keyboard="decimal"
        label={t(`Nový celkem (${need.unit})`, `Разом тепер (${need.unit})`)}
        onChangeText={setTotal}
        value={total}
      />
      {error !== "" && <Note title={error} tone="warn" />}
      <Button label={t("Potvrdit změnu", "Підтвердити зміну")} onPress={confirm} variant="go" />
    </Section>
  );
}

/** P6: only affected ingredients. The list keeps its amounts until someone confirms. */
export function ReviewScreen() {
  const { list } = useHousehold();
  const changed = changedNeeds(list.kitchen);
  return (
    <Page
      footer={<Button label={t("Později", "Пізніше")} onPress={router.back} variant="plain" />}
      onBack={router.back}
      title={t("Změněné suroviny", "Змінені інгредієнти")}
    >
      {changed.length === 0 && (
        <Note title={t("Vše je potvrzené", "Усе підтверджено")} tone="good" />
      )}
      {Arr.map(changed, (need) => (
        <Review key={needKey(need)} need={need} />
      ))}
    </Page>
  );
}
