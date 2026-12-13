import * as Arr from "effect/Array";
import { router } from "expo-router";
import { useState } from "react";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice, Row, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import type { Need } from "../core";
import { ErrorNote } from "../error-note";
import { formatQuantity } from "../format";
import { useHousehold } from "../session/hooks";
import { useSubmit } from "../use-submit";
import {
  amountOf,
  changedNeeds,
  checkAll,
  needDetail,
  needGroups,
  needKey,
  proposedTotal,
  reviewIntent,
  shortages,
  toggleKey,
  withAmount,
} from "./kitchen";

function NeedAmount(props: {
  readonly need: Need;
  readonly amounts: ReadonlyMap<string, string>;
  readonly onChange: (amounts: ReadonlyMap<string, string>) => void;
}) {
  const { need, amounts } = props;
  if (need.amount === null) return <Row detail="Bez množství" title={need.name} />;
  return (
    <Field
      keyboard="decimal"
      label={`${need.name} (${need.unit}) · ${needDetail(need)}`}
      onChangeText={(text) => props.onChange(withAmount({ need, text })(amounts))}
      value={amountOf(amounts)(need)}
    />
  );
}

const toList = () => router.navigate("/");

function Amounts({
  needs,
  onBack,
}: {
  readonly needs: readonly Need[];
  readonly onBack: () => void;
}) {
  const [amounts, setAmounts] = useState<ReadonlyMap<string, string>>(() => shortages(needs));
  const { error, submit } = useSubmit(toList);
  return (
    <Page
      footer={<Button label="Přidat na seznam" onPress={() => submit(checkAll(amounts)(needs))} />}
      onBack={onBack}
      title="Kolik chybí?"
    >
      <Text>Zadejte jen to, co potřebujete dokoupit. Kusy a hmotnost zůstávají zvlášť.</Text>
      {Arr.map(needs, (need) => (
        <NeedAmount amounts={amounts} key={needKey(need)} need={need} onChange={setAmounts} />
      ))}
      <ErrorNote error={error} />
    </Page>
  );
}

function Checklist(props: {
  readonly needs: readonly Need[];
  readonly missing: ReadonlySet<string>;
  readonly toggle: (need: Need) => void;
}) {
  return Arr.map(needGroups(props.needs), (group) => (
    <Section key={group.item}>
      {Arr.map(group.needs, (need) => (
        <Choice
          detail={needDetail(need)}
          key={needKey(need)}
          onPress={() => props.toggle(need)}
          selected={props.missing.has(needKey(need))}
          title={`${need.name} ${formatQuantity(need)}`}
        />
      ))}
    </Section>
  ));
}

/** P5 kitchen check and P7 amounts to buy. Starts fresh for each trip. */
export function KitchenScreen() {
  const { list } = useHousehold();
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState(false);
  const selected = Arr.filter(list.kitchen, (n) => missing.has(needKey(n)));
  if (editing === true) return <Amounts needs={selected} onBack={() => setEditing(false)} />;
  return (
    <Page
      footer={
        <Button
          disabled={selected.length === 0}
          label={`Pokračovat (${selected.length})`}
          onPress={() => setEditing(true)}
        />
      }
      onBack={router.back}
      title="Co doma chybí?"
    >
      <Text>Vyberte jen to, co chybí. Množství upravíte v dalším kroku.</Text>
      <Checklist
        missing={missing}
        needs={list.kitchen}
        toggle={(need) => setMissing(toggleKey(needKey(need))(missing))}
      />
    </Page>
  );
}

function Review({ need }: { readonly need: Need }) {
  const [total, setTotal] = useState(() => proposedTotal(need));
  const { error, submit } = useSubmit(() => undefined);
  const confirm = () => submit(reviewIntent(total)(need));
  return (
    <Section>
      <Text variant="strong">{need.name}</Text>
      <Row end={formatQuantity({ amount: need.current, unit: need.unit })} title="Teď na seznamu" />
      <Row
        end={formatQuantity({ amount: need.share, unit: need.unit })}
        title="Dříve pro recepty"
      />
      <Row end={formatQuantity(need)} title="Nově pro recepty" />
      <Field
        keyboard="decimal"
        label={`Nový celkem (${need.unit})`}
        onChangeText={setTotal}
        value={total}
      />
      {error !== "" && <Note title={error} tone="warn" />}
      <Button label="Potvrdit změnu" onPress={confirm} variant="go" />
    </Section>
  );
}

/** P6: only affected ingredients. The list keeps its amounts until someone confirms. */
export function ReviewScreen() {
  const { list } = useHousehold();
  const changed = changedNeeds(list.kitchen);
  return (
    <Page
      footer={<Button label="Později" onPress={router.back} variant="plain" />}
      onBack={router.back}
      title="Změněné suroviny"
    >
      {changed.length === 0 && <Note title="Vše je potvrzené" tone="good" />}
      {Arr.map(changed, (need) => (
        <Review key={needKey(need)} need={need} />
      ))}
    </Page>
  );
}
