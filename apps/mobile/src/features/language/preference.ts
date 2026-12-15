import { preferredLocale } from "../../../../../packages/core/src/locale";
import { type Locale, setLocale } from "../../locale";

/** Where the chosen language survives restarts, and what the device prefers before a choice. */
export interface LocaleStore {
  /** The saved choice, if any. */
  readonly saved: () => Locale | undefined;
  readonly save: (next: Locale) => void;
  /** The device or browser language ranges, as an Accept-Language value. */
  readonly device: () => string;
}

/** A saved choice wins. Without one the device language picks, and anything else is Czech. */
export const initialLocale = (store: LocaleStore): Locale =>
  store.saved() ?? preferredLocale(store.device());

/** Applies the starting language before the first render. */
export const restoreLocale = (store: LocaleStore) => setLocale(initialLocale(store));

/** Switches every mounted screen immediately and remembers the choice. */
export const chooseLocale = (store: LocaleStore) => (next: Locale) => {
  setLocale(next);
  store.save(next);
};

/** Reads a stored value back. Unknown values count as no choice. */
export const parseLocale = (value: string | null | undefined): Locale | undefined =>
  value === "cs" || value === "uk" ? value : undefined;
