import * as Arr from "effect/Array";
import { router } from "expo-router";
import { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import type { EnrichmentSettingsResponse } from "../../../../../packages/core/src/enrichment";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import type { ButtonSize } from "../../ui/button-layout";
import { Card, Divider, Pill, RowCard, SavedBadge } from "../../ui/cards";
import { Field } from "../../ui/field";
import { Page } from "../../ui/layout";
import { Meter } from "../../ui/meter";
import { isDesktop } from "../../ui/navigation";
import { Note } from "../../ui/note";
import { Panel } from "../../ui/panel";
import { ToggleRow } from "../../ui/switch";
import { Text } from "../../ui/text";
import { spokeTitles } from "../household/hub";
import { RetryNote } from "../retry-note";
import { type AiSettingsPatch, capDraft, localeLabels, spending, withPatch } from "./ai-settings";
import { useAiSettings, useSaveAiSettings } from "./ai-settings-state";

function useAiForm() {
  const settings = useAiSettings();
  const { save, status, patch } = useSaveAiSettings();
  const [edit, setEdit] = useState<string | undefined>(undefined);
  const locked = settings.state !== "ready" || status === "pending";
  return {
    ...settings,
    patch,
    status,
    locked,
    edit,
    setEdit,
    save: (change: AiSettingsPatch) => save(change),
    // Text typed while the limit was saving stays as a newer draft.
    saveCap: (monthlyCapMicrousd: number) =>
      save({ monthlyCapMicrousd }, () => setEdit((now) => (now === edit ? undefined : now))),
  };
}

type Form = ReturnType<typeof useAiForm>;

interface LoadedProps {
  readonly form: Form;
  readonly data: EnrichmentSettingsResponse;
}

function Switches({ form, data }: LoadedProps) {
  const shown = withPatch({ data, patch: form.patch });
  return (
    <RowCard>
      <ToggleRow
        checked={shown.enabled}
        detail={t(
          "Ilustrace a překlady pro nové recepty a suroviny",
          "Ілюстрації та переклади для нових рецептів і товарів",
        )}
        disabled={form.locked}
        onChange={(enabled) => form.save({ enabled })}
        title={t("Automatické generování", "Автоматичне створення")}
      />
      <Divider />
      <ToggleRow
        checked={shown.geminiFallback}
        detail={t("Použít Gemini při výpadku OpenAI", "Задіяти Gemini, якщо OpenAI недоступний")}
        disabled={form.locked}
        onChange={(geminiFallback) => form.save({ geminiFallback })}
        title={t("Záložní poskytovatel Gemini", "Резервний провайдер Gemini")}
      />
    </RowCard>
  );
}

const spendingHint = (reached: boolean) =>
  reached
    ? t(
        "Limit je vyčerpaný. Nové ilustrace čekají na další měsíc nebo vyšší limit.",
        "Ліміт досягнуто. Нові ілюстрації призупинено до наступного місяця або збільшення ліміту.",
      )
    : t(
        "Odhad nákladů domácnosti. Po dosažení limitu se generování pozastaví.",
        "Орієнтовна вартість для домівки. Після досягнення ліміту створення призупиниться.",
      );

function CapField({ form, data }: LoadedProps) {
  const cap = capDraft({ saved: data.settings.monthlyCapMicrousd, edit: form.edit });
  return (
    <View className="min-w-0 flex-1 gap-1.5">
      <Field
        invalid={cap.invalid}
        keyboard="decimal"
        label={t("Měsíční limit domácnosti", "Місячний ліміт домівки")}
        onChangeText={form.setEdit}
        suffix="USD"
        surface="card"
        value={cap.text}
      />
      {cap.invalid && (
        <Text variant="small">
          {t(
            "Zadejte částku v dolarech, například 5.00.",
            "Введіть суму в доларах, наприклад 5.00.",
          )}
        </Text>
      )}
    </View>
  );
}

function SaveCap({ form, data, size }: LoadedProps & { readonly size: ButtonSize }) {
  const { change } = capDraft({ saved: data.settings.monthlyCapMicrousd, edit: form.edit });
  return (
    <Button
      disabled={form.locked || change === undefined}
      label={t("Uložit limit", "Зберегти ліміт")}
      onPress={() => {
        if (change !== undefined) form.saveCap(change);
      }}
      size={size}
    />
  );
}

function Budget({ form, data, inline }: LoadedProps & { readonly inline: boolean }) {
  const { reached, fraction, spent, cap } = spending(data);
  return (
    <Card>
      <Meter
        fraction={fraction}
        label={t(`Útrata za ${data.month}`, `Витрати за ${data.month}`)}
        limit={cap}
        tone={reached ? "reached" : "within"}
        value={spent}
      />
      <Text variant="small">{spendingHint(reached)}</Text>
      <View className={inline ? "flex-row items-end gap-3" : "gap-3"}>
        <CapField data={data} form={form} />
        {inline && <SaveCap data={data} form={form} size="fit" />}
      </View>
    </Card>
  );
}

/** A finished save, until the limit is edited again. */
const hasOutcome = ({ status, edit }: Form) =>
  status === "failed" || (status === "done" && edit === undefined);

function Outcome({ form }: { readonly form: Form }) {
  if (form.status === "failed")
    return (
      <Note
        size="brief"
        title={t("Nastavení se nepodařilo uložit.", "Не вдалося зберегти налаштування.")}
        tone="warn"
      />
    );
  if (!hasOutcome(form)) return null;
  return <SavedBadge label={t("Nastavení uloženo", "Налаштування збережено")} />;
}

function Locales({ locales }: { readonly locales: readonly string[] }) {
  return (
    <Card tone="quiet">
      <Text variant="strong">{t("Jazyky překladů", "Мови перекладів")}</Text>
      <View className="flex-row flex-wrap gap-2">
        {Arr.map(localeLabels(locales), (label) => (
          <Pill key={label} label={label} tone="outline" />
        ))}
      </View>
    </Card>
  );
}

const troubles = {
  offline: () => ({
    title: t("Bez připojení", "Немає з’єднання"),
    body: t(
      "Nastavení AI ilustrací a měsíční limit vyžadují připojení k serveru. Zkuste to znovu po připojení.",
      "Налаштування AI та місячний ліміт потребують з’єднання із сервером. Спробуйте ще раз після підключення.",
    ),
  }),
  failed: () => ({
    title: t("Nastavení se nepodařilo načíst", "Не вдалося завантажити налаштування"),
    body: t(
      "Server neodpověděl. Zkuste to za chvíli znovu.",
      "Сервер не відповів. Спробуйте трохи згодом.",
    ),
  }),
};

function Connection({ form }: { readonly form: Form }) {
  if (form.state === "ready") return null;
  if (form.state === "loading")
    return <Text>{t("Načítáme nastavení AI…", "Завантажуємо налаштування AI…")}</Text>;
  return (
    <RetryNote
      {...troubles[form.offline ? "offline" : "failed"]()}
      onRetry={form.retry}
      pending={form.pending}
    />
  );
}

function AiBody({ form, inline }: { readonly form: Form; readonly inline: boolean }) {
  const { data } = form;
  return (
    <>
      <Connection form={form} />
      {data !== undefined && (
        <>
          <Switches data={data} form={form} />
          <Budget data={data} form={form} inline={inline} />
          <Locales locales={data.settings.locales} />
        </>
      )}
    </>
  );
}

function AiFooter({ form, data, size }: LoadedProps & { readonly size: ButtonSize }) {
  return (
    <>
      <Outcome form={form} />
      <SaveCap data={data} form={form} size={size} />
    </>
  );
}

/** Household-wide AI illustration, translation and monthly budget controls. */
export function AiSettingsScreen() {
  const form = useAiForm();
  const { data } = form;
  return (
    <Page
      footer={data === undefined ? undefined : <AiFooter data={data} form={form} size="full" />}
      onBack={router.back}
      title={spokeTitles.ai()}
    >
      <AiBody form={form} inline={false} />
    </Page>
  );
}

function panelFooter({ form, inline }: { readonly form: Form; readonly inline: boolean }) {
  if (form.data === undefined) return;
  if (!inline) return <AiFooter data={form.data} form={form} size="fit" />;
  return hasOutcome(form) ? <Outcome form={form} /> : undefined;
}

export function AiSettingsPanel() {
  const form = useAiForm();
  const inline = isDesktop(useWindowDimensions().width);
  return (
    <Panel
      footer={panelFooter({ form, inline })}
      subtitle={t(
        "Automatické ilustrace, překlady receptů a měsíční rozpočet domácnosti",
        "Автоматичні ілюстрації, переклади рецептів і місячний бюджет домівки",
      )}
      title={spokeTitles.ai()}
    >
      <AiBody form={form} inline={inline} />
    </Panel>
  );
}
