import { useSyncExternalStore } from "react";
import { type Locale, languageTag, translator } from "../../../packages/core/src/locale";

export type { Locale } from "../../../packages/core/src/locale";

let current: Locale = "cs";
const listeners = new Set<() => void>();

/** The active display language. Read it at call time; never cache derived strings. */
export const locale = (): Locale => current;

export const t = translator(locale);

/** Switches the language synchronously and re-renders subscribed components. Does not persist. */
export function setLocale(next: Locale): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

/** Calls `listener` after each language change. Returns the unsubscribe. */
export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Re-renders the caller whenever the language changes. */
export const useLocale = (): Locale => useSyncExternalStore(subscribeLocale, locale, locale);

/** The BCP 47 tag for `Intl` formatting and `lang` attributes. */
export const localeTag = (): string => languageTag(current);
