import { isCupUnit } from "../../../../../packages/core/src/operations";
import { t } from "../../locale";

const packCopy = () => ({
  title: t("Kolik balení berete?", "Скільки упаковок берете?"),
  size: t("Velikost jednoho balení", "Розмір однієї упаковки"),
  count: t("Počet balení", "Кількість упаковок"),
  less: t("Ubrat balení", "Зменшити кількість"),
  more: t("Přidat balení", "Збільшити кількість"),
  contents: t("Obsah balení", "Вміст упаковки"),
  missing: t("Zadejte obsah balení.", "Введіть вміст упаковки."),
  sameUnit: t("Obsah balení potřebuje jinou jednotku.", "Вміст упаковки потребує іншої одиниці."),
});

export type PackCopy = ReturnType<typeof packCopy>;

const cupCopy = (): PackCopy => ({
  title: t("Kolik kelímků berete?", "Скільки стаканчиків берете?"),
  size: t("Jak velký je jeden kelímek?", "Якого розміру один стаканчик?"),
  count: t("Počet kelímků", "Кількість стаканчиків"),
  less: t("Ubrat kelímek", "Зменшити кількість"),
  more: t("Přidat kelímek", "Збільшити кількість"),
  contents: t("Obsah kelímku", "Вміст стаканчика"),
  missing: t("Zadejte obsah kelímku.", "Введіть вміст стаканчика."),
  sameUnit: t(
    "Obsah kelímku potřebuje jinou jednotku.",
    "Вміст стаканчика потребує іншої одиниці.",
  ),
});

/** Wording for the container a need is counted in. */
export const copyFor = (unit: string): PackCopy => (isCupUnit(unit) ? cupCopy() : packCopy());
