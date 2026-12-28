import * as Arr from "effect/Array";
import { type ReactElement, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { t } from "../../locale";
import { Icon } from "../../ui/art";
import { Button } from "../../ui/button";
import { Pair } from "../../ui/layout";
import type { Recipe } from "../core";
import { PhotoCounter } from "./photo-counter";
import { usePick } from "./picks";
import { formatMultiplier, multipliers } from "./plan";

const leaf = "#14573b";
type Selection = ReturnType<typeof usePick>;

function Stepper({
  name,
  multiplier,
  change,
  toggle,
  expanded,
}: Selection & {
  readonly name: string;
  readonly toggle: () => void;
  readonly expanded: boolean;
}) {
  const amount = formatMultiplier(multiplier);
  const less = multiplier <= 1 ? t("Odebrat", "Прибрати") : t("Snížit", "Зменшити");
  return (
    <View className="flex-row items-center justify-between rounded-control bg-leaf">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${less} ${name}`}
        className="min-h-11 min-w-11 items-center justify-center"
        onPress={() => change("less")}
      >
        <Text className="text-xl font-bold text-white">−</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        accessibilityLabel={t(`Množství ${name}, ${amount}`, `Кількість ${name}, ${amount}`)}
        className="min-h-11 min-w-11 items-center justify-center bg-white/10"
        onPress={toggle}
      >
        <Text className="text-base font-bold text-white">{amount}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t(`Zvýšit ${name}`, `Збільшити ${name}`)}
        disabled={multiplier >= 3}
        accessibilityState={{ disabled: multiplier >= 3 }}
        className="min-h-11 min-w-11 items-center justify-center disabled:opacity-50"
        onPress={() => change("more")}
      >
        <Text className="text-xl font-bold text-white">+</Text>
      </Pressable>
    </View>
  );
}

function Presets({ multiplier, change, close }: Selection & { readonly close: () => void }) {
  return (
    <Pair>
      {Arr.map([...multipliers, 0], (m) => (
        <Button
          key={String(m)}
          size="fit"
          variant={m === multiplier ? "go" : "plain"}
          label={m === 0 ? t("Odebrat", "Прибрати") : formatMultiplier(m)}
          onPress={() => {
            close();
            change(m);
          }}
        />
      ))}
    </Pair>
  );
}

export function PickControls({
  recipe,
  children,
}: {
  readonly recipe: Recipe;
  readonly children?: ReactElement;
}) {
  const selection = usePick(recipe.recipe);
  const [expanded, setExpanded] = useState(false);
  const selected = selection.multiplier > 0;
  const add = () => {
    setExpanded(false);
    selection.change("more");
  };
  const label = t(`Vybrat ${recipe.name}`, `Вибрати ${recipe.name}`);
  const stepper = (
    <Stepper
      {...selection}
      name={recipe.name}
      expanded={expanded}
      toggle={() => setExpanded(expanded === false)}
    />
  );
  const presets = selected && expanded === true && (
    <Presets {...selection} close={() => setExpanded(false)} />
  );
  if (children === undefined)
    return selected ? (
      <View className="gap-2">
        {stepper}
        {presets}
      </View>
    ) : (
      <Button
        label={t("Vybrat recept", "Вибрати рецепт")}
        accessibilityLabel={label}
        onPress={add}
        size="fit"
        variant="primary"
      />
    );
  return (
    <View className="grow gap-2">
      <View>
        <PhotoCounter value={selected}>{children}</PhotoCounter>
        <View className="absolute bottom-2 right-2">
          {selected ? (
            stepper
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={label}
              onPress={add}
              hitSlop={4}
              className="size-11 items-center justify-center rounded-control border-2 border-leaf bg-soft"
            >
              <Icon name="plus" size={20} color={leaf} active />
            </Pressable>
          )}
        </View>
      </View>
      {presets}
    </View>
  );
}
