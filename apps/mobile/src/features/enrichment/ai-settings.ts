import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type {
  EnrichmentSettingsResponse,
  UpdateSettingsRequest,
} from "../../../../../packages/core/src/enrichment";
import { formatMicrousd } from "../../../../../packages/core/src/enrichment";
import { languages } from "../../../../../packages/core/src/locale";

/** One saved change. Locales are set by the server and stay read only here. */
export type AiSettingsPatch = Pick<
  UpdateSettingsRequest,
  "enabled" | "geminiFallback" | "monthlyCapMicrousd"
>;

const dollarPattern = /^\d+(?:\.\d{1,2})?$/u;

/** Whole cents typed with a point or a comma, or undefined for anything else. */
export function parseCap(text: string): number | undefined {
  const normalized = Str.replace(",", ".")(Str.trim(text));
  if (!dollarPattern.test(normalized)) return undefined;
  const microusd = Math.round(Number(normalized) * 1_000_000);
  return Number.isSafeInteger(microusd) ? microusd : undefined;
}

const capText = (microusd: number) => (microusd / 1_000_000).toFixed(2);

/** The limit field: the draft while there is one, otherwise the saved limit. */
export function capDraft(input: { readonly saved: number; readonly edit: string | undefined }) {
  const text = input.edit ?? capText(input.saved);
  const cap = parseCap(text);
  return {
    text,
    invalid: cap === undefined,
    /** The limit to save, or undefined when it is invalid or already saved. */
    change: cap === input.saved ? undefined : cap,
  };
}

/** Spending against the limit. A limit of zero counts as reached. */
export function spending({ settings, spentMicrousd }: EnrichmentSettingsResponse) {
  const cap = settings.monthlyCapMicrousd;
  const reached = spentMicrousd >= cap;
  return {
    reached,
    fraction: reached ? 1 : spentMicrousd / cap,
    spent: formatMicrousd(spentMicrousd),
    cap: formatMicrousd(cap),
  };
}

const languageNames = new Map<string, string>(languages);

/** A translation locale with its own name, or only its code when the app has no name for it. */
export const localeLabels = (locales: readonly string[]) =>
  Arr.map(locales, (code) => {
    const name = languageNames.get(code);
    return name === undefined ? code : `${name} · ${code}`;
  });

/** Shows an instant switch in its new position while the server confirms it. */
export const withPatch = (input: {
  readonly data: EnrichmentSettingsResponse;
  readonly patch: AiSettingsPatch | undefined;
}) => ({
  enabled: input.patch?.enabled ?? input.data.settings.enabled,
  geminiFallback: input.patch?.geminiFallback ?? input.data.settings.geminiFallback,
});
