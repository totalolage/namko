import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { packUnit } from "../../../../../packages/core/src/operations";
import { unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { cn } from "../../ui/cn";
import { Field } from "../../ui/field";
import { FieldFrame } from "../../ui/field-frame";
import { tactile } from "../../ui/haptics";
import { Sheet } from "../../ui/sheet";
import type { Row } from "../core";
import { freshId } from "../ids";
import { param } from "../params";
import { useHousehold } from "../session/hooks";
import { UnitField } from "../units/unit-field";
import { findRow } from "./list-view";
import { copyFor, type PackCopy } from "./pack-copy";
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
import { usePurchaseForm } from "./use-purchase";

type Size = Parameters<typeof packageDraft>[0];

/** A selectable pack size. */
export function SizeChip({
  active,
  label,
  onPick,
}: {
  readonly active: boolean;
  readonly label: string;
  readonly onPick: () => void;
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
      onPress={tactile(onPick)}
    >
      <Text className="text-center text-base font-bold text-leaf">{label}</Text>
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
        <SizeChip
          active={packSelected(pack.draft)(draft)}
          key={pack.key}
          label={pack.label}
          onPick={() => onPick(pack.draft)}
        />
      ))}
    </View>
  );
}

export function CountStepper({
  copy,
  value,
  onChange,
}: {
  readonly copy: PackCopy;
  readonly value: string;
  readonly onChange: (count: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  const label = copy.count;
  return (
    <FieldFrame active={focused} label={label}>
      <View className="h-16 flex-row items-center px-1.5 pt-2 pb-1">
        <Pressable
          accessibilityLabel={copy.less}
          accessibilityRole="button"
          className="h-full w-16 shrink-0 items-center justify-center rounded-lg bg-soft active:bg-mint disabled:opacity-40"
          disabled={!canDecrement(value)}
          onPress={tactile(() => onChange(stepCount(-1)(value)))}
        >
          <Text className="text-3xl font-semibold text-leaf">−</Text>
        </Pressable>
        <TextInput
          accessibilityLabel={label}
          className="h-full min-w-0 flex-1 px-2 text-center text-2xl font-bold tabular-nums text-ink outline-none"
          keyboardType="number-pad"
          onBlur={() => setFocused(false)}
          onChangeText={onChange}
          onFocus={() => setFocused(true)}
          value={value}
        />
        <Pressable
          accessibilityLabel={copy.more}
          accessibilityRole="button"
          className="h-full w-16 shrink-0 items-center justify-center rounded-lg bg-soft active:bg-mint"
          onPress={tactile(() => onChange(stepCount(1)(value)))}
        >
          <Text className="text-3xl font-semibold text-leaf">+</Text>
        </Pressable>
      </View>
    </FieldFrame>
  );
}

/** What one pack holds: an amount and its unit. */
export function ContentsFields<Draft extends { readonly contents: string; readonly unit: string }>({
  copy,
  draft,
  item,
  onChange,
}: {
  readonly copy: PackCopy;
  readonly draft: Draft;
  readonly item?: string | undefined;
  readonly onChange: (draft: Draft) => void;
}) {
  return (
    <View className="flex-row gap-2.5">
      <View className="min-w-0 flex-2">
        <Field
          keyboard="decimal"
          label={copy.contents}
          onChangeText={(contents) => onChange({ ...draft, contents })}
          value={draft.contents}
        />
      </View>
      <View className="min-w-0 flex-1">
        <UnitField
          amount={draft.contents}
          item={item}
          onChange={(unit) => onChange({ ...draft, unit })}
          placeholder={t("Volitelná", "Необов’язково")}
          unit={draft.unit}
        />
      </View>
    </View>
  );
}

export function ValidationMessage({ message }: { readonly message: string }) {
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
  const units = unitOptionsOf(list.units);
  const [draft, setDraft] = useState(() => packageDraft(size)(row));
  const packs = earlierPacks(row);
  const copy = copyFor(packUnit);
  const { error, submit } = usePurchaseForm();
  const checked = packageTotal(draft);
  const save = () => submit(customPurchase({ row, draft, id: freshId, units }));
  return (
    <View className="gap-4">
      <EarlierPackRow draft={draft} onPick={setDraft} packs={packs} />
      <CountStepper
        copy={copy}
        onChange={(count) => setDraft({ ...draft, count })}
        value={draft.count}
      />
      <ContentsFields copy={copy} draft={draft} onChange={setDraft} />
      <Field
        label={t("Název balení", "Назва упаковки")}
        maxLength={256}
        onChangeText={(label) => setDraft({ ...draft, label })}
        placeholder={t("Volitelné", "Необов’язково")}
        value={draft.label}
      />
      <ValidationMessage message={checked.ok ? error : checked.error} />
      <Button
        disabled={!checked.ok}
        label={purchaseButtonLabel({ ...draft, units })}
        onPress={save}
      />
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
