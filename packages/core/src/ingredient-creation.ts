import * as Str from "effect/String";
import { ingredientNamed } from "./ingredient-lookup";

type Translate = (cs: string, uk: string) => string;
const maxName = 256;

/** Why a new ingredient's name cannot be created as typed. */
export type FreshNameCheck =
  | { readonly kind: "ok"; readonly name: string }
  | { readonly kind: "empty" }
  | { readonly kind: "long" }
  | { readonly kind: "existing"; readonly item: string; readonly name: string };

export const checkIngredientName =
  ({
    catalog,
    aliases,
  }: {
    readonly catalog: ReadonlyMap<string, string>;
    readonly aliases?: ReadonlyMap<string, readonly string[]> | undefined;
  }) =>
  (text: string): FreshNameCheck => {
    const name = Str.trim(text);
    if (name === "") return { kind: "empty" };
    if (name.length > maxName) return { kind: "long" };
    const item = ingredientNamed({ text: name, aliases })(catalog);
    return item === null
      ? { kind: "ok", name }
      : { kind: "existing", item, name: catalog.get(item) ?? name };
  };

export const ingredientNameMessage = (t: Translate) => (check: FreshNameCheck) => {
  switch (check.kind) {
    case "ok":
      return "";
    case "empty":
      return t("Zadejte název suroviny.", "Введіть назву інгредієнта.");
    case "long":
      return t("Název může mít nejvýš 256 znaků.", "Назва може мати щонайбільше 256 символів.");
    case "existing":
      return t(`„${check.name}“ už v domácnosti je.`, `«${check.name}» вже є в домівці.`);
  }
};

export const staleIngredient = (t: Translate) => (name: string) =>
  t(
    `Surovina „${name}“ už v domácnosti není. Vyberte ji znovu.`,
    `Інгредієнта «${name}» вже немає в домівці. Виберіть його знову.`,
  );
