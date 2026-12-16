import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { tactile } from "../../ui/haptics";
import { Page } from "../../ui/layout";
import { Choice, Row as Line, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import type { Intent, Row } from "../core";
import { freshId } from "../ids";
import { param } from "../params";
import { useHousehold, useSend } from "../session/hooks";
import { findRow, rowAmount } from "./list-view";
import { type PurchaseChoice, purchaseOptions } from "./purchase";

const custom = (row: Row, size?: PurchaseChoice["intent"]) => {
  const base = { item: row.item, unit: row.unit };
  const params =
    size === undefined
      ? base
      : {
          ...base,
          amount: String(size.amount ?? ""),
          sizeUnit: size.unit,
          label: size.label ?? "",
        };
  router.replace({ pathname: "/custom", params });
};

function Sizes({ row }: { readonly row: Row }) {
  const send = useSend();
  const options = purchaseOptions(freshId)(row);
  const record = (intent: Intent) => {
    send(intent);
    router.back();
  };
  const choice = (option: PurchaseChoice) => (
    <Choice
      detail={option.detail}
      key={option.key}
      onPress={tactile(() => record(option.intent))}
      title={option.title}
    />
  );
  return (
    <Page
      footer={
        <Button
          label={t("Zpět na seznam", "Назад до списку")}
          onPress={router.back}
          variant="plain"
        />
      }
      onBack={router.back}
      title={t(`Kolik berete: ${row.name}?`, `Скільки берете: ${row.name}?`)}
    >
      <Line detail={t("Na seznamu", "У списку")} end={rowAmount(row)} title={row.name} />
      <Section>
        {Arr.map(options.usual, choice)}
        {options.planned !== undefined && choice(options.planned)}
        <Choice onPress={() => custom(row)} title={t("Jiné množství", "Інша кількість")} />
      </Section>
      {options.older.length > 0 && (
        <Text variant="title">{t("Dřívější balení", "Попередні упаковки")}</Text>
      )}
      <Section>
        {Arr.map(options.older, (option) => (
          <Choice
            detail={t("Upravit množství", "Змінити кількість")}
            key={option.key}
            onPress={() => custom(row, option.intent)}
            title={option.title}
          />
        ))}
      </Section>
      <Text variant="small">
        {t(
          "Podržením kolečka otevřete množství u každé položky.",
          "Утримуйте кружечок, щоб вибрати кількість для будь-якого товару.",
        )}
      </Text>
    </Page>
  );
}

/** L4: usual shortcuts, the planned amount, older sizes on demand and a custom entry. */
export function BuyScreen() {
  const params = useLocalSearchParams<{ item?: string; unit?: string }>();
  const { list } = useHousehold();
  const row = findRow({ item: param(params.item), unit: param(params.unit) })(list.rows);
  if (Option.isNone(row))
    return (
      <Page
        onBack={router.back}
        title={t("Položka už není na seznamu", "Товару вже немає у списку")}
      />
    );
  return <Sizes row={row.value} />;
}
