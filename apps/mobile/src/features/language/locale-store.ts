import * as Result from "effect/Result";
import * as SecureStore from "expo-secure-store";
import type { Locale } from "../../locale";
import { type LocaleStore, parseLocale } from "./preference";

const key = "namko-locale";

/** Android keeps the choice in SecureStore: synchronous, so the first frame is already translated. */
export const localeStore: LocaleStore = {
  saved: () =>
    Result.try(() => SecureStore.getItem(key)).pipe(
      Result.getOrElse(() => null),
      parseLocale,
    ),
  save: (next: Locale) => {
    Result.try(() => SecureStore.setItem(key, next));
  },
  device: () =>
    Result.getOrElse(
      Result.try(() => Intl.DateTimeFormat().resolvedOptions().locale),
      () => "",
    ),
};
