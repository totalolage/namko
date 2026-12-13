import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { Button } from "../../ui/button";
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
      onPress={() => record(option.intent)}
      title={option.title}
    />
  );
  return (
    <Page
      footer={<Button label="Zpět na seznam" onPress={router.back} variant="plain" />}
      onBack={router.back}
      title={`Kolik berete: ${row.name}?`}
    >
      <Line detail="Na seznamu" end={rowAmount(row)} title={row.name} />
      <Section>
        {Arr.map(options.usual, choice)}
        {options.planned !== undefined && choice(options.planned)}
        <Choice onPress={() => custom(row)} title="Jiné množství" />
      </Section>
      {options.older.length > 0 && <Text variant="title">Dřívější balení</Text>}
      <Section>
        {Arr.map(options.older, (option) => (
          <Choice
            detail="Upravit množství"
            key={option.key}
            onPress={() => custom(row, option.intent)}
            title={option.title}
          />
        ))}
      </Section>
      <Text variant="small">Podržením kolečka otevřete množství u každé položky.</Text>
    </Page>
  );
}

/** L4: usual shortcuts, the planned amount, older sizes on demand and a custom entry. */
export function BuyScreen() {
  const params = useLocalSearchParams<{ item?: string; unit?: string }>();
  const { list } = useHousehold();
  const row = findRow({ item: param(params.item), unit: param(params.unit) })(list.rows);
  if (Option.isNone(row)) return <Page onBack={router.back} title="Položka už není na seznamu" />;
  return <Sizes row={row.value} />;
}
