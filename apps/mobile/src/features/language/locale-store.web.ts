import { browserLocale, saveBrowserLocale } from "../../../../../packages/core/src/browser-locale";
import type { LocaleStore } from "./preference";

/** The browser keeps the choice in a cookie the server also reads for the page language. */
export const localeStore: LocaleStore = {
  saved: browserLocale,
  save: saveBrowserLocale,
  device: () => "",
};
