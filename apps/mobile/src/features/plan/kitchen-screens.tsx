import * as Arr from "effect/Array";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { unitLabel } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { tactile } from "../../ui/haptics";
import { Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice, Row, Section } from "../../ui/rows";
import { Slider } from "../../ui/slider";
import { Text } from "../../ui/text";
import type { Need } from "../core";
import { ErrorNote } from "../error-note";
import { useHousehold } from "../session/hooks";
import { quantityText, toTaste } from "../units/units";
import { useSubmit } from "../use-submit";
import {
  amountOf,
  changedNeeds,
  checkAll,
  needDetail,
  needGroups,
  needKey,
  needLine,
  needTitle,
  proposedTotal,
  reviewIntent,
  showsStock,
  stockedShortages,
  stockOutcome,
  stockRange,
  toBuy,
  toggleKey,
  withAmount,
  withStock,
} from "./kitchen";

function NeedAmount(props: {
  readonly need: Need;
  readonly amounts: ReadonlyMap<string, string>;
  readonly onChange: (amounts: ReadonlyMap<string, string>) => void;
}) {
  const { need, amounts } = props;
  if (need.amount === null)
    return (
      <Row
        detail={need.toTaste === true ? toTaste() : t("Bez množství", "Без кількості")}
        title={need.name}
      />
    );
  return (
    <Field
      keyboard="decimal"
      label={`${need.name} (${need.unit}) · ${needDetail(need)}`}
      onChangeText={(text) => props.onChange(withAmount({ need, text })(amounts))}
      value={amountOf(amounts)(need)}
    />
  );
}

const toList = () => router.navigate("/list");

function Amounts({
  needs,
  stock,
  onBack,
}: {
  readonly needs: readonly Need[];
  readonly stock: ReadonlyMap<string, number>;
  readonly onBack: () => void;
}) {
  const [amounts, setAmounts] = useState<ReadonlyMap<string, string>>(() =>
    stockedShortages(stock)(needs),
  );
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

/** A checked measured need's home stock: what is at home and what is left to buy. */
function Stock(props: {
  readonly need: Need;
  readonly amount: number;
  readonly onChange: (amount: number) => void;
}) {
  const { need, amount } = props;
  const quantity = useQuantity();
  const { max, step } = stockRange(need);
  const have = quantity({ amount, unit: need.unit });
  const outcome = stockOutcome(quantity)(amount)(need);
  return (
    <View className="gap-1 border-t border-outline pt-3">
      <View className="flex-row flex-wrap justify-between gap-2">
        <Text>{t("Máme doma", "Маємо вдома")}</Text>
        <Text variant="strong">{have}</Text>
      </View>
      <Slider
        label={t(`${need.name}: máme doma`, `${need.name}: маємо вдома`)}
        max={max}
        onChange={props.onChange}
        step={step}
        value={amount}
        valueText={have}
      />
      <View className="flex-row justify-between">
        <Text variant="small">{quantity({ amount: 0, unit: need.unit })}</Text>
        <Text variant="small">{quantity({ amount: max, unit: need.unit })}</Text>
      </View>
      <View accessibilityLiveRegion="polite" className="flex-row flex-wrap justify-between gap-2">
        <Text variant="strong">{outcome.label}</Text>
        <Text variant="strong">{outcome.amount}</Text>
      </View>
    </View>
  );
}

/** Quantities with the household's unit labels. */
function useQuantity() {
  const { list } = useHousehold();
  return quantityText((unit, amount) => unitLabel(list.units, unit, amount));
}

interface ChecklistProps {
  readonly needs: readonly Need[];
  readonly missing: ReadonlySet<string>;
  readonly stock: ReadonlyMap<string, number>;
  readonly toggle: (need: Need) => void;
  readonly setStock: (need: Need, amount: number) => void;
}

function Checklist(props: ChecklistProps) {
  return Arr.map(needGroups(props.needs), (group) => (
    <Section key={group.item}>
      {Arr.map(group.needs, (need) => (
        <NeedCheck key={needKey(need)} need={need} {...props} />
      ))}
    </Section>
  ));
}

function NeedCheck(props: ChecklistProps & { readonly need: Need }) {
  const { need } = props;
  const quantity = useQuantity();
  return (
    <View className="gap-2">
      <Choice
        detail={needLine(quantity)(need)}
        onPress={tactile(() => props.toggle(need))}
        selected={props.missing.has(needKey(need))}
        title={needTitle(quantity)(need)}
      />
      {showsStock(props.missing)(need) && (
        <Stock
          amount={props.stock.get(needKey(need)) ?? 0}
          need={need}
          onChange={(next) => props.setStock(need, next)}
        />
      )}
    </View>
  );
}

/** P5 kitchen check and P7 amounts to buy. Starts fresh for each trip. */
export function KitchenScreen() {
  const [editing, setEditing] = useState(false);
  const check = useKitchenCheck();
  if (editing === true)
    return <Amounts needs={check.selected} onBack={() => setEditing(false)} stock={check.stock} />;
  return <Missing {...check} count={check.selected.length} next={() => setEditing(true)} />;
}

/** What is missing and how much is at home, kept only for this check. */
function useKitchenCheck() {
  const { list } = useHousehold();
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [stock, setStock] = useState<ReadonlyMap<string, number>>(new Map());
  return {
    needs: list.kitchen,
    missing,
    stock,
    selected: toBuy({ needs: list.kitchen, missing, stock }),
    toggle: (need: Need) => setMissing(toggleKey(needKey(need))(missing)),
    setStock: (need: Need, amount: number) => setStock(withStock({ need, amount })(stock)),
  };
}

function Missing(props: ChecklistProps & { readonly count: number; readonly next: () => void }) {
  const { count } = props;
  return (
    <Page
      footer={
        <Button
          disabled={count === 0}
          label={t(`Pokračovat (${count})`, `Продовжити (${count})`)}
          onPress={props.next}
        />
      }
      onBack={router.back}
      title={t("Co doma chybí?", "Чого бракує вдома?")}
    >
      <Text>
        {t(
          "Označte, co chybí, a nastavte, kolik máte doma.",
          "Позначте, чого бракує, і вкажіть, скільки маєте вдома.",
        )}
      </Text>
      <Checklist {...props} />
    </Page>
  );
}

function Review({ need }: { readonly need: Need }) {
  const formatQuantity = useQuantity();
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
