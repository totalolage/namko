import * as Arr from "effect/Array";
import { type ReactElement, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import { Icon } from "../../ui/art";
import { Button } from "../../ui/button";
import { Pair } from "../../ui/layout";
import type { Batch, Recipe } from "../core";
import { host } from "../session/app-session";
import { PhotoCounter } from "./photo-counter";
import { formatMultiplier, multipliers, type PlanChange } from "./plan";
import { makePlanWriter } from "./plan-writer";

const leaf = "#14573b";
const writePlan = makePlanWriter(host);
function changePlan(change: PlanChange) {
  fork(writePlan(change));
}

function Stepper({
  batch,
  toggle,
  expanded,
}: {
  readonly batch: Batch;
  readonly toggle: () => void;
  readonly expanded: boolean;
}) {
  const { name, multiplier, recipe } = batch;
  const amount = formatMultiplier(multiplier);
  const less = multiplier <= 1 ? t("Odebrat", "Прибрати") : t("Snížit", "Зменшити");
  return (
    <View className="flex-row items-center justify-between rounded-control bg-leaf">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${less} ${name}`}
        className="min-h-11 min-w-11 items-center justify-center"
        onPress={() => changePlan({ recipe, batch: batch.batch, quantity: "less" })}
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
        onPress={() => changePlan({ recipe, batch: batch.batch, quantity: "more" })}
      >
        <Text className="text-xl font-bold text-white">+</Text>
      </Pressable>
    </View>
  );
}

function Presets({ batch: b, close }: { readonly batch: Batch; readonly close: () => void }) {
  return (
    <Pair>
      {Arr.map([...multipliers, 0], (m) => (
        <Button
          key={String(m)}
          size="fit"
          variant={m === b.multiplier ? "go" : "plain"}
          label={m === 0 ? t("Odebrat", "Прибрати") : formatMultiplier(m)}
          onPress={() => {
            close();
            changePlan({ recipe: b.recipe, batch: b.batch, quantity: m });
          }}
        />
      ))}
    </Pair>
  );
}

/** Adds one usual batch at 1×, undated. */
const addToPlan = (recipe: Recipe) => () => changePlan({ recipe: recipe.recipe, quantity: "more" });

const addLabel = (recipe: Recipe) =>
  t(`Přidat ${recipe.name} do plánu`, `Додати ${recipe.name} до плану`);

/** The outlined plus inset in the bottom-right corner of an unplanned dish's photo. */
function AddPlus({ recipe }: { readonly recipe: Recipe }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={addLabel(recipe)}
      onPress={addToPlan(recipe)}
      hitSlop={4}
      className="size-11 items-center justify-center rounded-control border-2 border-leaf bg-soft"
    >
      <Icon name="plus" size={20} color={leaf} active />
    </Pressable>
  );
}

interface PlanProps {
  readonly recipe: Recipe;
  readonly batches: readonly Batch[];
}

function useBatchControls(batches: readonly Batch[]) {
  const [open, setOpen] = useState("");
  const editing = Arr.filter(batches, (b) => b.batch === open);
  const steppers = Arr.map(batches, (b) => (
    <Stepper
      key={b.batch}
      batch={b}
      expanded={open === b.batch}
      toggle={() => setOpen(open === b.batch ? "" : b.batch)}
    />
  ));
  const presets = Arr.map(editing, (b) => (
    <Presets key={b.batch} batch={b} close={() => setOpen("")} />
  ));
  return { steppers, presets };
}

export function CardControls({
  recipe,
  batches,
  children,
}: PlanProps & { readonly children: ReactElement }) {
  const { steppers, presets } = useBatchControls(batches);
  const [first, ...others] = steppers;
  return (
    <View className="grow gap-2">
      <View>
        <PhotoCounter value={batches.length > 0}>{children}</PhotoCounter>
        <View className="absolute bottom-2 right-2">{first ?? <AddPlus recipe={recipe} />}</View>
      </View>
      {others}
      {presets}
    </View>
  );
}

export function PlanControls({ recipe, batches }: PlanProps) {
  const { steppers, presets } = useBatchControls(batches);
  if (batches.length === 0)
    return (
      <Button
        label={t("Přidat do plánu", "Додати до плану")}
        accessibilityLabel={addLabel(recipe)}
        onPress={addToPlan(recipe)}
        size="fit"
        variant="primary"
      />
    );
  return (
    <View className="gap-2">
      {steppers}
      {presets}
    </View>
  );
}
