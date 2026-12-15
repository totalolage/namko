import { browserLocale, saveBrowserLocale } from "../../../packages/core/src/browser-locale";
import { type Locale, translator } from "../../../packages/core/src/locale";

export type { Locale } from "../../../packages/core/src/locale";

export const locale = browserLocale();
export const t = translator(() => locale);

export function chooseLocale(next: Locale) {
  if (next === locale) return;
  saveBrowserLocale(next);
  globalThis.location.reload();
}
