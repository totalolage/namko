import * as Fn from "effect/Function";
import * as Str from "effect/String";

export type Locale = "cs" | "uk";
/** Each language names itself so people can switch from an unfamiliar language. */
export const languages: ReadonlyArray<readonly [Locale, string]> = [
  ["cs", "Čeština"],
  ["uk", "Українська"],
];

export const translate: {
  (cs: string, uk: string): (locale: Locale) => string;
  (locale: Locale, cs: string, uk: string): string;
} = Fn.dual(3, (locale: Locale, cs: string, uk: string) => (locale === "uk" ? uk : cs));

/** Resolve the language at the point of use so mounted clients can switch in place. */
export const translator = (
  current: () => Locale,
): {
  (uk: string): (cs: string) => string;
  (cs: string, uk: string): string;
} => Fn.dual(2, (cs: string, uk: string) => translate(current(), cs, uk));

export const languageTag = (locale: Locale) => translate(locale, "cs-CZ", "uk-UA");

/** Shopping amounts use up to three decimal places on every client. */
export function quantityFormatter(current: () => Locale) {
  const decimals = {
    cs: new Intl.NumberFormat(languageTag("cs"), { maximumFractionDigits: 3 }),
    uk: new Intl.NumberFormat(languageTag("uk"), { maximumFractionDigits: 3 }),
  };
  return (value: number) => decimals[current()].format(value);
}

const cookiePattern = /(?:^|;\s*)namko-locale=(cs|uk)(?:;|$)/u;
export const savedLocale = (cookie: string) => {
  const match = cookiePattern.exec(cookie)?.[1];
  return match === "uk" || match === "cs" ? match : undefined;
};

const range = /^(cs|uk|\*)(?:-[a-z0-9]{1,8})*(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/iu;
interface Preference {
  readonly weight: number;
  readonly index: number;
}

function preferences(header: string) {
  const result = new Map<string, Preference>();
  for (const [index, part] of Str.split(header, ",").entries()) {
    const match = range.exec(Str.trim(part));
    if (match === null) continue;
    const locale = Str.toLowerCase(match[1] ?? "");
    const weight = Number(match[2] ?? "1");
    if (locale !== "cs" && locale !== "uk" && locale !== "*") continue;
    if (weight > (result.get(locale)?.weight ?? -1)) result.set(locale, { weight, index });
  }
  return result;
}

/** Explicit ranges override the wildcard. For equal weights prefer header order. */
export function preferredLocale(header: string): Locale {
  const ranges = preferences(header);
  const cs = ranges.get("cs") ?? ranges.get("*");
  const uk = ranges.get("uk") ?? ranges.get("*");
  if (uk === undefined) return cs?.weight === 0 && !ranges.has("*") ? "uk" : "cs";
  if (uk.weight === 0) return "cs";
  if (cs === undefined || uk.weight > cs.weight) return "uk";
  return uk.weight === cs.weight && uk.index < cs.index ? "uk" : "cs";
}

export const requestLocale = (headers: { readonly cookie: string; readonly languages: string }) =>
  savedLocale(headers.cookie) ?? preferredLocale(headers.languages);

// Conflict choices are part of the persisted operation format. Translate only their labels.
const ukrainianChoices = new Map([
  ["Původní", "Початкова версія"],
  ["Nová verze", "Нова версія"],
  ["Jeden nákup", "Одна покупка"],
  ["Oba nákupy", "Обидві покупки"],
  ["Sečíst", "Додати кількості"],
  ["Pouze jednou", "Врахувати лише раз"],
  ["Ponechat", "Залишити"],
  ["Odečíst nákup", "Відняти куплене"],
]);

export const choiceLabel: {
  (choice: string): (locale: Locale) => string;
  (locale: Locale, choice: string): string;
} = Fn.dual(2, (locale: Locale, choice: string) =>
  locale === "uk" ? (ukrainianChoices.get(choice) ?? choice) : choice,
);

interface Conflict {
  readonly description: string;
  readonly choices: readonly string[];
}
export const conflictTitle: {
  (conflict: Conflict): (locale: Locale) => string;
  (locale: Locale, conflict: Conflict): string;
} = Fn.dual(2, (locale: Locale, conflict: Conflict) =>
  locale === "uk" && conflict.choices[0] === "Jeden nákup"
    ? "Ви купили те саме?"
    : conflict.description,
);
