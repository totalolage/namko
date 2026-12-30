import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { router } from "expo-router";
import { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import type { ButtonSize } from "../../ui/button-layout";
import { Card, GroupLabel, SavedBadge } from "../../ui/cards";
import { Field } from "../../ui/field";
import { Page } from "../../ui/layout";
import { isDesktop } from "../../ui/navigation";
import { Note } from "../../ui/note";
import { Panel } from "../../ui/panel";
import { Text } from "../../ui/text";
import { host } from "../session/app-session";
import { loaded, useHousehold, useRequest } from "../session/hooks";
import { spokeTitles } from "./hub";
import { type Minutes, settingsForm, settingsIntent } from "./session-settings";

const pauses = {
  activeIdleMinutes: {
    label: () => t("Když zbývají položky", "Коли ще є товари у списку"),
    hint: () =>
      t(
        "Po této pauze bez dalšího zaškrtnutí se rozdělaný nákup uzavře.",
        "Після цієї паузи без нових позначок незавершені покупки закриються.",
      ),
  },
  doneIdleMinutes: {
    label: () => t("Když je vše koupeno", "Коли все куплено"),
    hint: () =>
      t(
        "Kratší pauza, po které se hotový košík přesune do historie.",
        "Коротша пауза, після якої готовий кошик переходить в історію.",
      ),
  },
  routeGapMinutes: {
    label: () => t("Pauza mezi trasami", "Перерва між маршрутами"),
    hint: () =>
      t(
        "Delší pauza mezi položkami rozdělí trasu při učení pořadí.",
        "Довша пауза між товарами розділяє маршрут під час вивчення порядку.",
      ),
  },
} satisfies Record<keyof Minutes, { label: () => string; hint: () => string }>;

function useSettingsForm() {
  const { settings } = useHousehold().list;
  const [edits, setEdits] = useState<Partial<Minutes>>({});
  const [refused, setRefused] = useState<boolean>(false);
  const [state, run] = useRequest<Partial<Minutes>>();
  const form = settingsForm({
    settings,
    edits,
    committed: loaded(state),
    refused,
    status: state._tag,
  });
  const save = () => {
    const intent = settingsIntent(form.fields);
    setRefused(intent === undefined);
    if (intent !== undefined) run(host.record(intent).pipe(Effect.as(edits)));
  };
  const edit = (key: keyof Minutes, value: string) => setEdits({ ...form.draft, [key]: value });
  return { ...form, save, edit };
}

type Form = ReturnType<typeof useSettingsForm>;

function MinutesField({ form, name }: { readonly form: Form; readonly name: keyof Minutes }) {
  const { label, hint } = pauses[name];
  return (
    <View className="min-w-0 flex-1 gap-1.5">
      <Field
        invalid={Arr.contains(form.invalid, name)}
        keyboard="decimal"
        label={label()}
        onChangeText={(value) => form.edit(name, value)}
        suffix={t("min", "хв")}
        surface="card"
        value={form.fields[name]}
      />
      <Text variant="small">{hint()}</Text>
    </View>
  );
}

function SettingsBody({ form }: { readonly form: Form }) {
  const wide = isDesktop(useWindowDimensions().width);
  return (
    <>
      <Card>
        <GroupLabel>{t("Uzavření nákupu", "Завершення покупок")}</GroupLabel>
        <View className={wide ? "flex-row gap-4" : "gap-4"}>
          <MinutesField form={form} name="activeIdleMinutes" />
          <MinutesField form={form} name="doneIdleMinutes" />
        </View>
      </Card>
      <Card>
        <GroupLabel>{t("Učení trasy v obchodě", "Вивчення маршруту в магазині")}</GroupLabel>
        <View className={wide ? "flex-row gap-4" : "gap-4"}>
          <MinutesField form={form} name="routeGapMinutes" />
          {wide && <View className="flex-1" />}
        </View>
      </Card>
      <Text variant="small">
        {t(
          "Změna platí pro další nákupy a synchronizuje se všem. Starší nákupy nemění.",
          "Зміна діє для наступних покупок і синхронізується з усіма. Попередні покупки не змінюються.",
        )}
      </Text>
    </>
  );
}

/** What came of the last save. It stays beside the button, in view while the form scrolls. */
function Outcome({ form }: { readonly form: Form }) {
  if (form.invalid.length > 0)
    return (
      <Note
        size="brief"
        title={t(
          "Zadejte kladný počet minut do každého pole.",
          "Введіть додатну кількість хвилин у кожному полі.",
        )}
        tone="error"
      />
    );
  if (form.failed)
    return (
      <Note
        size="brief"
        title={t("Nastavení se nepodařilo uložit.", "Не вдалося зберегти налаштування.")}
        tone="warn"
      />
    );
  return form.saved ? <SavedBadge label={t("Časy uloženy", "Час збережено")} /> : null;
}

function SaveButton({ form, size }: { readonly form: Form; readonly size: ButtonSize }) {
  return (
    <Button
      disabled={!form.ready}
      label={t("Uložit časy", "Зберегти час")}
      onPress={form.save}
      size={size}
    />
  );
}

/** When an idle shopping trip closes and when a pause starts a new store route. */
export function SessionSettingsScreen() {
  const form = useSettingsForm();
  return (
    <Page
      footer={
        <>
          <Outcome form={form} />
          <SaveButton form={form} size="full" />
        </>
      }
      onBack={router.back}
      title={spokeTitles.shopping()}
    >
      <SettingsBody form={form} />
    </Page>
  );
}

export function SessionSettingsPanel() {
  const form = useSettingsForm();
  return (
    <Panel
      footer={
        <>
          <View className="flex-1">
            <Outcome form={form} />
          </View>
          <SaveButton form={form} size="fit" />
        </>
      }
      subtitle={t(
        "Nastavení pauz pro uzavření nákupu a rozdělení trasy v obchodě",
        "Паузи для завершення покупок і поділу маршруту в магазині",
      )}
      title={spokeTitles.shopping()}
    >
      <SettingsBody form={form} />
    </Panel>
  );
}
