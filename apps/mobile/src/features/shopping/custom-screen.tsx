import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { cn } from "../../ui/cn";
import { tactile } from "../../ui/haptics";
import { Sheet } from "../../ui/sheet";
import type { Row } from "../core";
import { freshId } from "../ids";
import { param } from "../params";
import { useHousehold } from "../session/hooks";
import { useSubmit } from "../use-submit";
import { findRow } from "./list-view";
import {
  canDecrement,
  customPurchase,
  type EarlierPack,
  earlierPacks,
  type PackageDraft,
  packageDraft,
  packageTotal,
  packSelected,
  purchaseButtonLabel,
  sizeFromParams,
  stepCount,
} from "./purchase";

type Size = Parameters<typeof packageDraft>[0];

function PackChip({
  active,
  pack,
  onPick,
}: {
  readonly active: boolean;
  readonly pack: EarlierPack;
  readonly onPick: (draft: PackageDraft) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      aria-selected={active}
      className={cn(
        "min-h-12 min-w-24 flex-1 items-center justify-center rounded-control border px-2.5 py-2 active:bg-mint",
        active ? "border-leaf bg-sage" : "border-transparent bg-soft",
      )}
      onPress={tactile(() => onPick(pack.draft))}
    >
      <Text className="text-center text-base font-bold text-leaf">{pack.label}</Text>
    </Pressable>
  );
}

function EarlierPackRow({
  packs,
  draft,
  onPick,
}: {
  readonly packs: readonly EarlierPack[];
  readonly draft: PackageDraft;
  readonly onPick: (draft: PackageDraft) => void;
}) {
  if (packs.length === 0) return null;
  return (
    <View className="flex-row flex-wrap gap-2.5">
      {Arr.map(packs, (pack) => (
        <PackChip
          active={packSelected(pack.draft)(draft)}
          key={pack.key}
          onPick={onPick}
          pack={pack}
        />
      ))}
    </View>
  );
}

function CountStepper({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (count: string) => void;
}) {
  const label = t("Počet balení", "Кількість упаковок");
  return (
    <View className="gap-2">
      <Text className="text-base font-bold text-ink">{label}</Text>
      <View className="h-15 flex-row items-center rounded-control border border-outline bg-white">
        <Pressable
          accessibilityLabel={t("Ubrat balení", "Зменшити кількість")}
          accessibilityRole="button"
          className="h-full w-17.5 items-center justify-center rounded-xl bg-soft active:bg-mint disabled:opacity-40"
          disabled={!canDecrement(value)}
          onPress={tactile(() => onChange(stepCount(-1)(value)))}
        >
          <Text className="text-3xl font-semibold text-leaf">−</Text>
        </Pressable>
        <TextInput
          accessibilityLabel={label}
          className="h-full flex-1 px-2 text-center text-2xl font-bold tabular-nums text-ink"
          keyboardType="number-pad"
          onChangeText={onChange}
          value={value}
        />
        <Pressable
          accessibilityLabel={t("Přidat balení", "Збільшити кількість")}
          accessibilityRole="button"
          className="h-full w-17.5 items-center justify-center rounded-xl bg-soft active:bg-mint"
          onPress={tactile(() => onChange(stepCount(1)(value)))}
        >
          <Text className="text-3xl font-semibold text-leaf">+</Text>
        </Pressable>
      </View>
    </View>
  );
}

function ContentsFields({
  draft,
  onChange,
}: {
  readonly draft: PackageDraft;
  readonly onChange: (draft: PackageDraft) => void;
}) {
  const contentsLabel = t("Obsah balení", "Вміст упаковки");
  const unitLabel = t("Jednotka", "Одиниця");
  return (
    <View className="flex-row gap-2.5">
      <View className="flex-2 gap-2">
        <Text className="text-base font-bold text-ink">{contentsLabel}</Text>
        <TextInput
          accessibilityLabel={contentsLabel}
          className="h-14 rounded-control border border-outline bg-white px-3.5 text-lg text-ink"
          keyboardType="decimal-pad"
          onChangeText={(contents) => onChange({ ...draft, contents })}
          value={draft.contents}
        />
      </View>
      <View className="flex-1 gap-2">
        <Text className="text-base font-bold text-ink">{unitLabel}</Text>
        <TextInput
          accessibilityLabel={unitLabel}
          autoCapitalize="none"
          className="h-14 rounded-control border border-outline bg-white px-3.5 text-lg text-ink"
          onChangeText={(unit) => onChange({ ...draft, unit })}
          value={draft.unit}
        />
      </View>
    </View>
  );
}

function ValidationMessage({ message }: { readonly message: string }) {
  if (message === "") return null;
  return (
    <Text accessibilityRole="alert" className="text-sm font-medium text-mild-ink">
      {message}
    </Text>
  );
}

/** L5: earlier packs, count stepper, editable contents, optional name and live total. */
export function CustomPackForm({ row, size }: { readonly row: Row; readonly size: Size }) {
  const { list } = useHousehold();
  const [draft, setDraft] = useState(() => packageDraft(size)(row));
  const packs = earlierPacks(row);
  const { error, submit } = useSubmit(tactile(() => router.back()));
  const checked = packageTotal(draft);
  const save = () =>
    submit(customPurchase({ row, draft, id: freshId, units: unitOptionsOf(list.units) }));
  return (
    <View className="gap-4">
      <EarlierPackRow draft={draft} onPick={setDraft} packs={packs} />
      <CountStepper onChange={(count) => setDraft({ ...draft, count })} value={draft.count} />
      <ContentsFields draft={draft} onChange={setDraft} />
      <TextInput
        accessibilityLabel={t("Název balení", "Назва упаковки")}
        autoCapitalize="sentences"
        className="h-12.5 rounded-control border border-outline bg-white px-3.5 text-base text-ink"
        maxLength={256}
        onChangeText={(label) => setDraft({ ...draft, label })}
        placeholder={t("Název balení (volitelné)", "Назва упаковки (необов’язково)")}
        placeholderTextColorClassName="accent-muted"
        value={draft.label}
      />
      <ValidationMessage message={checked.ok ? error : checked.error} />
      <Button disabled={!checked.ok} label={purchaseButtonLabel(draft)} onPress={save} />
    </View>
  );
}

/** Direct `/custom` route sharing the same sheet and custom pack form. */
export function CustomScreen() {
  const params = useLocalSearchParams<{
    item?: string;
    unit?: string;
    amount?: string;
    sizeUnit?: string;
    label?: string;
  }>();
  const { list } = useHousehold();
  const row = findRow({ item: param(params.item), unit: param(params.unit) })(list.rows);
  if (Option.isNone(row))
    return (
      <Sheet
        onClose={router.back}
        title={t("Položka už není na seznamu", "Товару вже немає у списку")}
      >
        {null}
      </Sheet>
    );
  return (
    <Sheet onClose={router.back} title={t("Kolik berete?", "Скільки берете?")}>
      <CustomPackForm row={row.value} size={sizeFromParams(params)} />
    </Sheet>
  );
}
