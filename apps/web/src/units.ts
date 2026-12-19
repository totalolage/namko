import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import type { ItemUnitGroups } from "../../../packages/core/src/item-units";
import {
  linkError,
  type UnitCatalog,
  type UnitLink,
  unitDetail,
  unitLabel,
  unitNames,
  unitScope,
} from "../../../packages/core/src/unit-catalog";
import {
  matchesUnitTerms,
  namedUnit,
  namedUnitOption,
  optionTerms,
  unitKey,
  unitOptionsOf,
} from "../../../packages/core/src/unit-lookup";
import { equalUnitPreview } from "../../../packages/core/src/unit-preview";
import type { LinkDraft } from "./app/messages";
import { t } from "./locale";
import { amountText, languageTag, numberText, parseAmount } from "./present";

/** A unit's readable name, such as "gram" for g. */
export const unitName = (units: UnitCatalog) => (unit: string) => unitLabel(units, unit, null);

/** The household unit a typed word refers to. A unit's own name wins over another's plural. */
export const unitNamed = (units: UnitCatalog) => namedUnit(unitNames(units));

/** The canonical household unit a newly typed word refers to, collapsing aliases and linked forms. */
export const canonicalUnitNamed = (units: UnitCatalog) => namedUnitOption(unitOptionsOf(units));

/** Deduplicated household units matching the typed text by name, form, alias or detail. */
export const unitLookup = (units: UnitCatalog) => (text: string) => {
  const key = unitKey(text);
  const collator = new Intl.Collator(languageTag());
  const options = unitOptionsOf(units);
  const matchesQuery = matchesUnitTerms(text);
  const found = Arr.map(
    Arr.filter(options, (option) =>
      matchesQuery([
        ...optionTerms(option),
        unitDetail(units, option.unit),
        unitName(units)(option.unit),
      ]),
    ),
    ({ unit }) => ({ unit, name: unitName(units)(unit), detail: unitDetail(units, unit) }),
  );
  const starts = (name: string) => Str.startsWith(key)(unitKey(name));
  const named = namedUnitOption(options)(text);
  type Match = (typeof found)[number];
  // The named unit first, then names starting with the text, each alphabetically.
  const rank = ({ unit, name }: Match) => (unit === named ? 0 : starts(name) ? 1 : 2);
  const byRank = Order.mapInput(Order.Number, rank);
  const byName = Order.make((a: Match, b: Match) =>
    Order.Number(collator.compare(a.name, b.name), 0),
  );
  const matches = Arr.sort(found, Order.combine(byRank, byName));
  return { matches, create: key !== "" && named === null ? Str.trim(text) : null };
};

/**
 * Household units matching `text`, split into the ingredient's existing/convertible units first
 * (exact match, then direct units, then convertible units) and remaining units second.
 */
export const sectionedUnitLookup =
  ({ units, groups }: { readonly units: UnitCatalog; readonly groups: ItemUnitGroups }) =>
  (text: string) => {
    const { matches, create } = unitLookup(units)(text);
    if (groups.existing.length === 0) return { existing: [], other: matches, create };
    const named = canonicalUnitNamed(units)(text);
    const directSet = new Set(groups.direct);
    const existingSet = new Set(groups.existing);
    const existing = Arr.filter(matches, (match) => existingSet.has(match.unit));
    const other = Arr.filter(matches, (match) => !existingSet.has(match.unit));
    const tier = (unit: string) => (unit === named ? 0 : directSet.has(unit) ? 1 : 2);
    const ordered = Arr.sort(
      existing,
      Order.mapInput(Order.Number, (match: (typeof existing)[number]) => tier(match.unit)),
    );
    return { existing: ordered, other, create };
  };

export const blankLink: LinkDraft = { fromAmount: "1", from: "", toAmount: "1", to: "", item: "" };

/** Whether these units relate differently for each item, so the link must name one. */
export const needsItem = (units: UnitCatalog) => (draft: Pick<LinkDraft, "from" | "to">) =>
  draft.from !== "" &&
  draft.to !== "" &&
  draft.from !== draft.to &&
  unitScope(units, draft.from, draft.to) === "item";

/** What the link form can do now: keep filling in, fix a mistake, or save with a preview. */
export type LinkState =
  | { readonly kind: "incomplete" | "error"; readonly text: string }
  | {
      readonly kind: "ready";
      readonly link: UnitLink;
      readonly title: string;
      readonly text: string;
      readonly hint: string | null;
    };

const positive = (text: string) => {
  const amount = parseAmount(text);
  return amount === "invalid" || amount === null || amount === 0 ? null : amount;
};

const linkProblems = () => ({
  invalid: t("Zkontrolujte množství a jednotky.", "Перевірте кількість та одиниці."),
  conflict: t(
    "Poměr neodpovídá tomu, co už o těchto jednotkách platí.",
    "Співвідношення суперечить уже відомому для цих одиниць.",
  ),
  duplicate: t("Tyto jednotky už jsou propojené.", "Ці одиниці вже пов’язані."),
});

/** One worked example of a link, so a swapped ratio is easy to notice. */
const preview = (
  context: { readonly units: UnitCatalog; readonly item: string | undefined },
  link: UnitLink,
) => {
  const text = amountText(context.units);
  const { from, to, fromAmount, toAmount } = link;
  if (context.item !== undefined)
    return {
      title: context.item,
      text: `${text({ amount: 2 * fromAmount, unit: from })} = ${text({ amount: 2 * toAmount, unit: to })}`,
      hint: t("U ostatních surovin se nic nezmění.", "Для інших інгредієнтів нічого не зміниться."),
    };
  if (fromAmount === toAmount)
    return equalUnitPreview({ link, quantity: text, number: numberText, t });
  const ratio = `${numberText(fromAmount)} : ${numberText(toAmount)}`;
  return {
    title: t(`Poměr ${ratio}`, `Співвідношення ${ratio}`),
    text: `${text({ amount: fromAmount, unit: from })} = ${text({ amount: toAmount, unit: to })}`,
    hint: null,
  };
};

/** Judges a typed link against the household's units and items. */
export const judgeLink =
  (context: { readonly units: UnitCatalog; readonly catalog: ReadonlyMap<string, string> }) =>
  (draft: LinkDraft): LinkState => {
    const { units, catalog } = context;
    const { from, to } = draft;
    const fromAmount = positive(draft.fromAmount);
    const toAmount = positive(draft.toAmount);
    if (fromAmount === null || toAmount === null)
      return {
        kind: "error",
        text: t("Zadejte dvě kladná množství.", "Введіть дві додатні кількості."),
      };
    if (from === "" || to === "")
      return { kind: "incomplete", text: t("Vyberte dvě jednotky.", "Виберіть дві одиниці.") };
    if (from === to)
      return {
        kind: "error",
        text: t("Vyberte dvě různé jednotky.", "Виберіть дві різні одиниці."),
      };
    const scoped = needsItem(units)(draft);
    const item = scoped ? catalog.get(draft.item) : undefined;
    if (scoped && item === undefined)
      return {
        kind: "incomplete",
        text: t("Vyberte surovinu pro tento převod.", "Виберіть інгредієнт для цього переведення."),
      };
    const ratio: UnitLink = { from, to, fromAmount, toAmount };
    const link = scoped ? { ...ratio, forItem: draft.item } : ratio;
    const problem = linkError(units, link);
    if (problem !== undefined) return { kind: "error", text: linkProblems()[problem] };
    return { kind: "ready", link, ...preview({ units, item }, link) };
  };
