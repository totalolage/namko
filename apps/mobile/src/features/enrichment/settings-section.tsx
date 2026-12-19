import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  type EnrichmentSettingsResponse,
  formatMicrousd,
} from "../../../../../packages/core/src/enrichment";
import {
  fetchEnrichmentSettings,
  updateEnrichmentSettings,
} from "../../../../../packages/core/src/enrichment-http";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Note } from "../../ui/note";
import { Row, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { api } from "../session/app-session";
import { useHousehold, useRequest } from "../session/hooks";

const dollarPattern = /^\d+(?:\.\d{1,2})?$/u;

const parseDollarsToMicrousd = (text: string): number | undefined => {
  const normalized = Str.replace(",", ".")(Str.trim(text));
  if (!dollarPattern.test(normalized)) return undefined;
  const value = Number(normalized);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 1_000_000) : undefined;
};

/** Household-wide AI illustration, translation and monthly budget controls. */
export function AiSettingsSection() {
  const { membership } = useHousehold();
  const [state, run] = useRequest<EnrichmentSettingsResponse>();
  const [savedNotice, setSavedNotice] = useState<boolean>(false);
  useEffect(() => {
    if (api.origin !== "" && membership !== "") {
      run(fetchEnrichmentSettings({ origin: api.origin, membership }));
    }
  }, [run, membership]);
  if (state._tag !== "done") return null;
  return (
    <AiSettingsForm
      data={state.value}
      savedNotice={savedNotice}
      onSave={(patch) => {
        setSavedNotice(false);
        run(updateEnrichmentSettings({ origin: api.origin, body: { membership, ...patch } }));
        setSavedNotice(true);
      }}
    />
  );
}

function AiSettingsForm(props: {
  readonly data: EnrichmentSettingsResponse;
  readonly savedNotice: boolean;
  readonly onSave: (patch: SettingsPatch) => void;
}) {
  const [capInput, setCapInput] = useState(() => capDollars(props.data));
  useEffect(() => {
    setCapInput(capDollars(props.data));
  }, [props.data]);
  return (
    <AiSettingsBody
      data={props.data}
      capInput={capInput}
      savedNotice={props.savedNotice}
      onChangeCap={setCapInput}
      onSave={props.onSave}
    />
  );
}

function capDollars(data: EnrichmentSettingsResponse): string {
  return (data.settings.monthlyCapMicrousd / 1_000_000).toFixed(2);
}

type SettingsPatch = {
  readonly enabled?: boolean;
  readonly geminiFallback?: boolean;
  readonly monthlyCapMicrousd?: number;
};

function AiSettingsBody(props: {
  readonly data: EnrichmentSettingsResponse;
  readonly capInput: string;
  readonly savedNotice: boolean;
  readonly onChangeCap: (value: string) => void;
  readonly onSave: (patch: SettingsPatch) => void;
}) {
  const { settings, month, spentMicrousd } = props.data;
  const parsedCap = parseDollarsToMicrousd(props.capInput);
  return (
    <View className="gap-2.5">
      <Text variant="title">{t("AI ilustrace a překlady", "AI-ілюстрації та переклади")}</Text>
      <Section>
        <Row
          title={t("Automatické ilustrace a překlady", "Автоматичні ілюстрації та переклади")}
          detail={
            settings.enabled
              ? t("Zapnuto · nové recepty a suroviny", "Увімкнено · нові рецепти й товари")
              : t("Pozastaveno", "Призупинено")
          }
          onPress={() => props.onSave({ enabled: !settings.enabled })}
        />
        <Row
          title={t("Záložní poskytovatel Gemini", "Резервний провайдер Gemini")}
          detail={settings.geminiFallback ? t("Zapnuto", "Увімкнено") : t("Vypnuto", "Вимкнено")}
          onPress={() => props.onSave({ geminiFallback: !settings.geminiFallback })}
        />
        <Row
          title={t(`Útrata za ${month}`, `Витрати за ${month}`)}
          detail={`${formatMicrousd(spentMicrousd)} / ${formatMicrousd(settings.monthlyCapMicrousd)} · ${Arr.join(settings.locales, ", ")}`}
        />
      </Section>
      <Field
        keyboard="decimal"
        label={t("Měsíční limit domácnosti (USD)", "Місячний ліміт домівки (USD)")}
        onChangeText={props.onChangeCap}
        value={props.capInput}
      />
      <Button
        disabled={parsedCap === undefined}
        label={t("Uložit limit", "Зберегти ліміт")}
        onPress={() => {
          if (parsedCap !== undefined) props.onSave({ monthlyCapMicrousd: parsedCap });
        }}
        variant="plain"
      />
      {props.savedNotice && (
        <Note title={t("Nastavení uloženo", "Налаштування збережено")} tone="good" />
      )}
    </View>
  );
}
