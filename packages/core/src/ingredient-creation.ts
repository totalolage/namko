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
  (items: ReadonlyMap<string, string>) =>
  (text: string): FreshNameCheck => {
    const name = Str.trim(text);
    if (name === "") return { kind: "empty" };
    if (name.length > maxName) return { kind: "long" };
    const item = ingredientNamed(name)(items);
    return item === null
      ? { kind: "ok", name }
      : { kind: "existing", item, name: items.get(item) ?? name };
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

export const unchosenIngredient = (t: Translate) => (name: string) =>
  t(
    `Vyberte „${name}“ ze seznamu, nebo přidejte novou surovinu.`,
    `Виберіть «${name}» зі списку або додайте новий інгредієнт.`,
  );

export const staleIngredient = (t: Translate) => (name: string) =>
  t(
    `Surovina „${name}“ už v domácnosti není. Vyberte ji znovu.`,
    `Інгредієнта «${name}» вже немає в домівці. Виберіть його знову.`,
  );
