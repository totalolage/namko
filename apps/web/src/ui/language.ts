import { Command } from "@effect/ui";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { chooseLocale } from "../locale";

export const Language = Schema.Literals(["cs", "uk"]);
export type Language = typeof Language.Type;

/** Saves the reader's language and reloads the page in it. */
export class ChooseLanguage extends Command.Service<ChooseLanguage>()("namko/ChooseLanguage", {
  args: { language: Language },
  success: Schema.Void,
}) {
  static readonly layer = this.toLayer(({ language }) => Effect.sync(() => chooseLocale(language)));
}

/** Issues the language change; the reload replaces the page, so no message follows. */
export const chooseLanguage = (language: Language) =>
  ChooseLanguage.make({ language }).pipe(Command.asNoop);
