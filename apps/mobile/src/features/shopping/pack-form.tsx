import * as Arr from "effect/Array";
import { useState } from "react";
import { View } from "react-native";
import { knownPackSizes } from "../../../../../packages/core/src/pack-sizes";
import { unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Text } from "../../ui/text";
import type { Row } from "../core";
import { freshId } from "../ids";
import { useHousehold } from "../session/hooks";
import { ContentsFields, CountStepper, SizeChip, ValidationMessage } from "./custom-screen";
import { copyFor } from "./pack-copy";
import {
  type PackChoice,
  type PackDraft,
  packChoices,
  packDraft,
  packFormState,
  packPurchase,
  packSizeSelected,
  withPackSize,
} from "./purchase";
import { usePurchaseForm } from "./use-purchase";

function KnownSizes({
  choices,
  draft,
  onPick,
}: {
  readonly choices: readonly PackChoice[];
  readonly draft: PackDraft;
  readonly onPick: (draft: PackDraft) => void;
}) {
  if (choices.length === 0) return null;
  return (
    <View className="flex-row flex-wrap gap-2.5">
      {Arr.map(choices, (choice) => (
        <SizeChip
          active={packSizeSelected(choice.size)(draft)}
          key={choice.key}
          label={choice.label}
          onPick={() => onPick(withPackSize(choice.size)(draft))}
        />
      ))}
    </View>
  );
}

/**
 * The pack sheet for a need counted in packs or cups: an editable count, sizes this item was
 * bought in before, a new size, or no size at all. The count is the purchase; the size only describes it.
 */
export function PackNeedForm({ row }: { readonly row: Row }) {
  const { list } = useHousehold();
  const copy = copyFor(row.unit);
  const units = unitOptionsOf(list.units);
  const sizes = knownPackSizes(list.purchases, row.item, row.unit);
  const [draft, setDraft] = useState(() => packDraft(sizes)(row));
  const { error, submit } = usePurchaseForm();
  const state = packFormState({ ...draft, counted: row.unit, units, error });
  const save = (sized: boolean) => submit(packPurchase({ row, draft, sized, id: freshId, units }));
  return (
    <View className="gap-4">
      <CountStepper
        copy={copy}
        onChange={(count) => setDraft({ ...draft, count })}
        value={draft.count}
      />
      <Text variant="title">{copy.size}</Text>
      <KnownSizes choices={packChoices(sizes)} draft={draft} onPick={setDraft} />
      <ContentsFields copy={copy} draft={draft} item={row.item} onChange={setDraft} />
      <ValidationMessage message={state.fault} />
      <Button disabled={!state.canBuy} label={state.label} onPress={() => save(true)} />
      <Button
        disabled={!state.canSkip}
        label={t("Přeskočit velikost", "Пропустити розмір")}
        onPress={() => save(false)}
        variant="plain"
      />
    </View>
  );
}
