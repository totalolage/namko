import * as Arr from "effect/Array";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { unitLabel } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { confirmSelection, tactile } from "../../ui/haptics";
import { Page } from "../../ui/layout";
import { Choice, Section } from "../../ui/rows";
import { Slider } from "../../ui/slider";
import { Text } from "../../ui/text";
import { kitchenNeeds, type Need } from "../core";
import { useHousehold, useSend } from "../session/hooks";
import { quantityText } from "../units/units";
import {
  kitchenAdditions,
  needGroups,
  needKey,
  needLine,
  needTitle,
  showsStock,
  stockOutcome,
  stockRange,
  toggleKey,
  withStock,
} from "./kitchen";
import { usePicks } from "./picks";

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

/** Only this screen owns the stock answers. Returning to the cookbook discards them. */
export function KitchenScreen() {
  const { list } = useHousehold();
  const { picks, dispatch } = usePicks();
  const needs = kitchenNeeds(picks, list);
  const send = useSend();
  const check = useStockCheck(needs);
  const additions = kitchenAdditions(check);
  const count = additions.length;
  const add = () => {
    send(...additions);
    dispatch("clear");
    router.replace("/list");
  };
  return (
    <Page
      footer={
        <Button
          disabled={count === 0}
          label={t(`Přidat na seznam (${count})`, `Додати до списку (${count})`)}
          onPress={confirmSelection(add)}
        />
      }
      onBack={router.back}
      title={t("Co doma chybí?", "Чого бракує вдома?")}
    >
      <Text>
        {needs.length === 0
          ? t("Ve výběru nejsou žádné suroviny.", "У вибраних рецептах немає інгредієнтів.")
          : t(
              "Označte, co chybí, a nastavte, kolik máte doma.",
              "Позначте, чого бракує, і вкажіть, скільки маєте вдома.",
            )}
      </Text>
      <Checklist {...check} />
    </Page>
  );
}

function useStockCheck(needs: readonly Need[]): ChecklistProps {
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [stock, setStock] = useState<ReadonlyMap<string, number>>(new Map());
  return {
    needs,
    missing,
    stock,
    toggle: (need) => setMissing(toggleKey(needKey(need))),
    setStock: (need, amount) => setStock(withStock({ need, amount })),
  };
}
