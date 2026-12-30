import * as Arr from "effect/Array";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import type { UnitLink } from "../../../../../packages/core/src/unit-catalog";
import {
  linkError,
  unitDetail,
  unitLabel,
  unitNames,
  unitScope,
  unitSuggestions,
} from "../../../../../packages/core/src/unit-catalog";
import { unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import type { ButtonSize } from "../../ui/button-layout";
import { Field } from "../../ui/field";
import { Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Panel } from "../../ui/panel";
import { Row, Section } from "../../ui/rows";
import { Select } from "../../ui/select";
import { Text } from "../../ui/text";
import type { List } from "../core";
import { ErrorNote } from "../error-note";
import { param } from "../params";
import { useHousehold } from "../session/hooks";
import type { Checked } from "../shopping/purchase";
import { useSubmit } from "../use-submit";
import {
  itemChoices,
  type LinkDraft,
  linkCheck,
  linkDraft,
  linkPreview,
  linkScope,
  linkSubmission,
  unchanged,
  unitDirectory,
  unitIntent,
} from "./units";

const labeller = (list: List) => (unit: string, amount: number | null) =>
  unitLabel(list.units, unit, amount);

function Suggestion(props: { readonly from: string; readonly to: string }) {
  return (
    <Note
      body={`${props.from} = ${props.to}`}
      title={t("Navržené propojení · 1 : 1", "Запропонований зв’язок · 1 : 1")}
      tone="good"
    >
      <Button
        label={t("Propojit", "Пов’язати")}
        onPress={() =>
          router.push({
            pathname: "/unit-link",
            params: { from: props.from, to: props.to, fromAmount: "1", toAmount: "1" },
          })
        }
        size="fit"
        variant="go"
      />
    </Note>
  );
}

function useUnitSearch() {
  const { list } = useHousehold();
  const [query, setQuery] = useState("");
  const shown = unitDirectory({
    names: unitOptionsOf(list.units),
    detail: (unit) => unitDetail(list.units, unit),
    suggestions: unitSuggestions(list.units),
    query,
  });
  return { units: list.units, query, setQuery, shown };
}

type UnitSearch = ReturnType<typeof useUnitSearch>;

function UnitsActions({ query, size }: { readonly query: string; readonly size: ButtonSize }) {
  return (
    <>
      <Button
        label={t("Propojit jednotky", "Пов’язати одиниці")}
        onPress={() => router.push("/unit-link")}
        size={size}
      />
      <Button
        label={t("+ Přidat jednotku", "+ Додати одиницю")}
        onPress={() => router.push({ pathname: "/unit-add", params: { name: query } })}
        size={size}
        variant="plain"
      />
    </>
  );
}

function UnitsBody({ units, query, setQuery, shown }: UnitSearch) {
  return (
    <>
      <Field
        label={t("Hledat jednotku", "Шукати одиницю")}
        onChangeText={setQuery}
        placeholder={t("Název nebo zkratka", "Назва або скорочення")}
        value={query}
      />
      {Arr.map(Arr.take(shown.suggestions, 3), (s) => (
        <Suggestion from={s.from} key={`${s.from}\u0000${s.to}`} to={s.to} />
      ))}
      <Text variant="title">{t("Jednotky domácnosti", "Одиниці домівки")}</Text>
      {shown.units.length === 0 && (
        <Text>{t("Žádná jednotka nenalezena.", "Одиниць не знайдено.")}</Text>
      )}
      <Section>
        {Arr.map(shown.units, (unit) => (
          <Row
            detail={unitDetail(units, unit)}
            key={unit}
            onPress={() => router.push({ pathname: "/unit-link", params: { from: unit } })}
            title={unitLabel(units, unit, null)}
          />
        ))}
      </Section>
    </>
  );
}

/** U1: household units with search, suggested links and a way to add or link units. */
export function UnitsScreen() {
  const search = useUnitSearch();
  return (
    <Page
      footer={<UnitsActions query={search.query} size="full" />}
      onBack={router.back}
      title={t("Jednotky", "Одиниці")}
    >
      <UnitsBody {...search} />
    </Page>
  );
}

export function UnitsPanel() {
  const search = useUnitSearch();
  return (
    <Panel
      footer={<UnitsActions query={search.query} size="fit" />}
      subtitle={t(
        "Názvy, zkratky a vztahy mezi jednotkami",
        "Назви, скорочення та зв’язки між одиницями",
      )}
      title={t("Jednotky a převody", "Одиниці та перерахунки")}
    >
      <UnitsBody {...search} />
    </Panel>
  );
}

/** U2: adds a household unit by name. */
export function UnitAddScreen() {
  const params = useLocalSearchParams<{ name?: string }>();
  const { list } = useHousehold();
  const [name, setName] = useState(() => param(params.name));
  const { error, submit } = useSubmit();
  const save = () => submit(unitIntent(unitOptionsOf(list.units))(name));
  return (
    <Page
      footer={<Button label={t("Přidat jednotku", "Додати одиницю")} onPress={save} />}
      onBack={router.back}
      title={t("Nová jednotka", "Нова одиниця")}
    >
      <Field
        autoFocus
        keyboard="unit"
        label={t("Název jednotky", "Назва одиниці")}
        onChangeText={setName}
        onSubmit={save}
        placeholder={t("Např. hrnek", "Напр., чашка")}
        value={name}
      />
      <ErrorNote error={error} />
    </Page>
  );
}

function LinkForm({ initial }: { readonly initial: LinkDraft }) {
  const { list } = useHousehold();
  const [draft, setDraft] = useState(initial);
  const { submit } = useSubmit();
  const scope = linkScope((from, to) => unitScope(list.units, from, to))(draft);
  const check = linkCheck({ draft, scope, fault: (link) => linkError(list.units, link) });
  const edit = (change: Partial<LinkDraft>) => setDraft({ ...draft, ...change });
  return (
    <Page
      footer={
        <LinkActions
          changed={!unchanged(initial)(draft)}
          fromSuggestion={initial.to !== ""}
          link={() => submit(linkSubmission(check))}
          ready={check.ok}
          reset={() => setDraft(initial)}
        />
      }
      onBack={router.back}
      title={t("Propojit jednotky", "Пов’язати одиниці")}
    >
      <Ratio draft={draft} edit={edit} />
      {scope === "item" && <ItemScope draft={draft} edit={edit} />}
      <Preview check={check} />
    </Page>
  );
}

interface DraftProps {
  readonly draft: LinkDraft;
  readonly edit: (change: Partial<LinkDraft>) => void;
}

/** The two sides of the equality. */
function Ratio({ draft, edit }: DraftProps) {
  const { list } = useHousehold();
  const names = unitNames(list.units);
  return (
    <>
      <Side
        amount={draft.fromAmount}
        onAmount={(fromAmount) => edit({ fromAmount })}
        onUnit={(from) => edit({ from })}
        unit={draft.from}
        units={names}
      />
      <Text variant="title">=</Text>
      <Side
        amount={draft.toAmount}
        onAmount={(toAmount) => edit({ toAmount })}
        onUnit={(to) => edit({ to })}
        unit={draft.to}
        units={names}
      />
    </>
  );
}

/** Package contents apply to one household item. */
function ItemScope({ draft, edit }: DraftProps) {
  const { list } = useHousehold();
  return (
    <Select
      accessibilityLabel={t("Platí jen pro surovinu", "Діє лише для інгредієнта")}
      label={t("Platí jen pro surovinu", "Діє лише для інгредієнта")}
      onChange={(forItem) => edit({ forItem })}
      options={itemChoices(list.catalog)}
      placeholder={t("Vyberte surovinu", "Виберіть інгредієнт")}
      value={draft.forItem}
    />
  );
}

function LinkActions(props: {
  readonly ready: boolean;
  readonly changed: boolean;
  readonly fromSuggestion: boolean;
  readonly link: () => void;
  readonly reset: () => void;
}) {
  return (
    <>
      <Button
        disabled={!props.ready}
        label={t("Propojit jednotky", "Пов’язати одиниці")}
        onPress={props.link}
      />
      {props.changed && (
        <Button
          label={
            props.fromSuggestion
              ? t("Obnovit návrh", "Відновити пропозицію")
              : t("Vrátit změny", "Скасувати зміни")
          }
          onPress={props.reset}
          variant="plain"
        />
      )}
    </>
  );
}

function Side(props: {
  readonly amount: string;
  readonly unit: string;
  readonly units: readonly string[];
  readonly onAmount: (amount: string) => void;
  readonly onUnit: (unit: string) => void;
}) {
  return (
    <View className="flex-row gap-3">
      <View className="basis-1/3">
        <Field
          keyboard="decimal"
          label={t("Množství", "Кількість")}
          onChangeText={props.onAmount}
          value={props.amount}
        />
      </View>
      <Select
        accessibilityLabel={t("Jednotka", "Одиниця")}
        label={t("Jednotka", "Одиниця")}
        onChange={props.onUnit}
        options={Arr.map(props.units, (unit) => ({ value: unit, label: unit }))}
        placeholder={t("Vyberte jednotku", "Виберіть одиницю")}
        value={props.unit}
      />
    </View>
  );
}

/** The live result of the form: the ratio, the item it applies to, or why it cannot link. */
function Preview({ check }: { readonly check: Checked<UnitLink> }) {
  const { list } = useHousehold();
  const preview = linkPreview({
    check,
    label: labeller(list),
    itemName: (item) => list.catalog.get(item) ?? "",
  });
  return (
    <Note body={preview.hint} title={preview.title} tone={preview.failed ? "warn" : "good"}>
      <Text variant="strong">{preview.body}</Text>
    </Note>
  );
}

/** U3: links two units with a ratio, scoped to one item when the conversion depends on it. */
export function UnitLinkScreen() {
  const params = useLocalSearchParams<{
    from?: string;
    to?: string;
    fromAmount?: string;
    toAmount?: string;
  }>();
  const read = (value: string | string[] | undefined) => {
    const text = param(value);
    return text === "" ? undefined : text;
  };
  const initial = linkDraft({
    from: read(params.from),
    to: read(params.to),
    fromAmount: read(params.fromAmount),
    toAmount: read(params.toAmount),
  });
  const key = Arr.join([initial.from, initial.to, initial.fromAmount, initial.toAmount], "\u0000");
  return <LinkForm initial={initial} key={key} />;
}
