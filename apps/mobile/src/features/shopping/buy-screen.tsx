import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { t } from "../../locale";
import { Icon } from "../../ui/art";
import { cn } from "../../ui/cn";
import { tactile } from "../../ui/haptics";
import { Sheet } from "../../ui/sheet";
import type { Row } from "../core";
import { freshId } from "../ids";
import { param } from "../params";
import { useHousehold } from "../session/hooks";
import { CustomPackForm } from "./custom-screen";
import { findRow } from "./list-view";
import { copyFor } from "./pack-copy";
import { PackNeedForm } from "./pack-form";
import { isPackRow, type PurchaseChoice, purchaseOptions } from "./purchase";
import { useRecordPurchase } from "./use-purchase";

const leaf = "#14573b";

function SizeTile({
  choice,
  onPick,
}: {
  readonly choice: PurchaseChoice;
  readonly onPick: (intent: PurchaseChoice["intent"]) => void;
}) {
  const label = choice.detail === "" ? choice.title : `${choice.title}, ${choice.detail}`;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      className="min-h-28 flex-1 items-center justify-center gap-1 rounded-control bg-sage p-3 active:bg-mint"
      onPress={tactile(() => onPick(choice.intent))}
    >
      <Text className="text-center text-3xl font-bold tracking-tight tabular-nums text-leaf">
        {choice.title}
      </Text>
      {choice.detail !== "" && (
        <Text className="text-center text-base font-bold text-leaf">{choice.detail}</Text>
      )}
    </Pressable>
  );
}

function UsualGrid({
  usual,
  onPick,
}: {
  readonly usual: readonly PurchaseChoice[];
  readonly onPick: (intent: PurchaseChoice["intent"]) => void;
}) {
  if (usual.length === 0) return null;
  return (
    <View className="gap-2.5">
      {Arr.map(Arr.chunksOf(2)(usual), (pair) => (
        <View className="flex-row gap-2.5" key={pair[0]?.key}>
          {Arr.map(pair, (option) => (
            <SizeTile choice={option} key={option.key} onPick={onPick} />
          ))}
        </View>
      ))}
    </View>
  );
}

const plannedSurface = {
  primary: {
    button: "min-h-20 bg-sage",
    text: "text-leaf",
  },
  secondary: {
    button: "min-h-16 border border-outline bg-white",
    text: "text-ink",
  },
} as const;

function PlannedButton({
  choice,
  primary,
  onPick,
}: {
  readonly choice: PurchaseChoice;
  readonly primary: boolean;
  readonly onPick: (intent: PurchaseChoice["intent"]) => void;
}) {
  const tone = primary ? plannedSurface.primary : plannedSurface.secondary;
  return (
    <Pressable
      accessibilityLabel={`${choice.detail} ${choice.title}`}
      accessibilityRole="button"
      className={cn(
        tone.button,
        "flex-row flex-wrap items-center justify-between gap-2 rounded-control px-4 py-3 active:bg-mint",
      )}
      onPress={tactile(() => onPick(choice.intent))}
    >
      <Text className={cn(tone.text, "text-base font-bold")}>{choice.detail}</Text>
      <Text className={cn(tone.text, "text-xl font-bold tabular-nums")}>{choice.title}</Text>
    </Pressable>
  );
}

function OtherButton({ onPress }: { readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-16 flex-row items-center justify-between gap-2 rounded-control bg-soft px-4 py-3 active:bg-mint"
      onPress={tactile(onPress)}
    >
      <Text className="text-base font-bold text-leaf">{t("Jiné množství", "Інша кількість")}</Text>
      <Icon color={leaf} name="go" />
    </Pressable>
  );
}

function SizesView({ row, onCustom }: { readonly row: Row; readonly onCustom: () => void }) {
  const send = useRecordPurchase();
  const options = purchaseOptions(freshId)(row);
  const record = (intent: PurchaseChoice["intent"]) => {
    send(intent);
    router.back();
  };
  return (
    <View className="gap-2.5">
      <UsualGrid onPick={record} usual={options.usual} />
      {options.planned !== undefined && (
        <PlannedButton
          choice={options.planned}
          onPick={record}
          primary={options.usual.length === 0}
        />
      )}
      <OtherButton onPress={onCustom} />
    </View>
  );
}

/** A need counted in packs or cups asks how many were taken and what one holds. */
function PackSheet({ row }: { readonly row: Row }) {
  return (
    <Sheet onClose={router.back} title={copyFor(row.unit).title}>
      <PackNeedForm row={row} />
    </Sheet>
  );
}

function BuySheet({ row }: { readonly row: Row }) {
  const hasChoices = row.usual.length > 0 || (row.due !== null && row.due > 0);
  const [custom, setCustom] = useState<boolean>(() => !hasChoices);
  return (
    <Sheet
      onBack={custom && hasChoices ? () => setCustom(false) : undefined}
      onClose={router.back}
      title={custom ? t("Kolik berete?", "Скільки берете?") : row.name}
    >
      {custom ? (
        <CustomPackForm row={row} size={undefined} />
      ) : (
        <SizesView onCustom={() => setCustom(true)} row={row} />
      )}
    </Sheet>
  );
}

/** L4: usual shortcuts, the planned amount and an in-place custom pack form, or the pack sheet. */
export function BuyScreen() {
  const params = useLocalSearchParams<{ item?: string; unit?: string }>();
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
  return isPackRow(row.value) ? <PackSheet row={row.value} /> : <BuySheet row={row.value} />;
}
