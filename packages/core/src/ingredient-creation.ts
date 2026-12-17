import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { ingredientNamed, searchKey } from "./ingredient-lookup";

type Translate = (cs: string, uk: string) => string;
const maxName = 256;

interface CommonPack {
  readonly amount: number;
  readonly unit: string;
}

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

const packKey = (pack: CommonPack) => `${pack.amount}\u0000${searchKey(pack.unit)}`;

type PackResult =
  | { readonly ok: true; readonly value: readonly CommonPack[] }
  | { readonly ok: false; readonly error: string };

/** Both clients resolve the unit against their catalog before validating the size. */
export const appendPack =
  (t: Translate) =>
  (input: { readonly amount: string; readonly unit: string }) =>
  (packs: readonly CommonPack[]): PackResult => {
    const amount = Number(Str.replaceAll(" ", "")(Str.replace(",", ".")(Str.trim(input.amount))));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9)
      return {
        ok: false,
        error: t(
          "Velikost balení musí být kladné číslo.",
          "Розмір упаковки має бути додатним числом.",
        ),
      };
    const unit = Str.trim(input.unit);
    if (unit === "" || unit.length > maxName)
      return {
        ok: false,
        error: t("Zadejte jednotku balení.", "Введіть одиницю упаковки."),
      };
    const pack = { amount, unit };
    if (Arr.some(packs, (p) => packKey(p) === packKey(pack)))
      return {
        ok: false,
        error: t("Toto balení už je v seznamu.", "Ця упаковка вже є у списку."),
      };
    return { ok: true, value: [...packs, pack] };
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

/** Both fields blank means no pending pack. A partial entry must be validated. */
export const hasPendingPack = (input: { readonly amount: string; readonly unit: string }) =>
  Str.trim(input.amount) !== "" || Str.trim(input.unit) !== "";
