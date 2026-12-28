import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { useState } from "react";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Note } from "../../ui/note";
import { Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { host } from "../session/app-session";
import { loaded, useHousehold, useRequest } from "../session/hooks";
import { type Minutes, sessionDraft, settingsIntent } from "./session-settings";

const thresholds = [
  ["activeIdleMinutes", () => t("Když zbývají položky (min)", "Коли ще є товари у списку (хв)")],
  ["doneIdleMinutes", () => t("Když je vše koupeno (min)", "Коли все куплено (хв)")],
  [
    "routeGapMinutes",
    () => t("Pauza mezi trasami v obchodě (min)", "Перерва між маршрутами в магазині (хв)"),
  ],
] as const;

function useSettingsForm() {
  const { list } = useHousehold();
  const [edits, setEdits] = useState<Partial<Minutes>>({});
  const [invalid, setInvalid] = useState(false);
  const [state, run] = useRequest<Partial<Minutes>>();
  const form = sessionDraft({
    settings: list.settings,
    edits,
    committed: loaded(state),
  });
  const save = () => {
    const intent = settingsIntent(form.fields);
    if (intent === undefined) return setInvalid(true);
    run(host.record(intent).pipe(Effect.as(edits)));
  };
  const edit = (key: keyof Minutes, value: string) => {
    setInvalid(false);
    setEdits({ ...form.draft, [key]: value });
  };
  return { ...form, save, edit, invalid, status: state._tag };
}

export function SessionSection() {
  const form = useSettingsForm();
  return (
    <Section>
      <Text variant="title">
        {t("Automatické ukončení nákupu", "Автоматичне завершення покупок")}
      </Text>
      <Text>
        {t(
          "Nákup se uzavře po pauze od poslední koupené položky. Delší pauza mezi položkami rozdělí trasu při učení pořadí.",
          "Покупки завершуються після перерви від останнього придбаного товару. Довша перерва між товарами розділяє маршрут під час вивчення порядку.",
        )}
      </Text>
      {Arr.map(thresholds, ([key, label]) => (
        <Field
          key={key}
          label={label()}
          keyboard="decimal"
          value={form.fields[key]}
          onChangeText={(value) => form.edit(key, value)}
        />
      ))}
      <SaveStatus {...form} />
      <Button
        disabled={form.saved || form.status === "pending"}
        label={t("Uložit časy", "Зберегти час")}
        onPress={form.save}
      />
    </Section>
  );
}

function SaveStatus({ invalid, status, saved }: ReturnType<typeof useSettingsForm>) {
  if (invalid === true)
    return (
      <Note
        tone="warn"
        title={t(
          "Zadejte kladný počet minut do všech polí.",
          "У кожному полі введіть кількість хвилин більшу за нуль.",
        )}
      />
    );
  if (status === "failed")
    return (
      <Note
        tone="warn"
        title={t("Nastavení se nepodařilo uložit.", "Не вдалося зберегти налаштування.")}
      />
    );
  return saved ? <Note tone="good" title={t("Časy uloženy", "Час збережено")} /> : null;
}
