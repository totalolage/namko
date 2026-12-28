import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import type { ItemUnitGroups } from "../../../../../packages/core/src/item-units";
import type { UnitCatalog, UnitLink } from "../../../../../packages/core/src/unit-catalog";
import { unitDetail, unitLabel } from "../../../../../packages/core/src/unit-catalog";
import {
  aliases,
  matchesUnitTerms,
  namedUnit,
  namedUnitIn,
  namedUnitOption,
  optionTerms,
  toUnitOptions,
  type UnitSource,
  unitKey,
  unitOptionsOf,
} from "../../../../../packages/core/src/unit-lookup";
import { equalUnitPreview } from "../../../../../packages/core/src/unit-preview";
import { seedOf } from "../../../../../packages/core/src/unit-seeds";
import { t } from "../../locale";
import type { Intent } from "../core";
import { formatNumber, matchesQuery, parseAmount, searchKey } from "../format";
import type { Checked } from "../shopping/purchase";

export type LinkScope = "item" | "global";
export type LinkFault = "invalid" | "conflict" | "duplicate" | undefined;

/** The label for an ingredient seasoned to taste, with no amount or unit. */
export const toTaste = () => t("Podle chuti", "За смаком");

/** How a unit reads after an amount, such as "2 konzervy". */
export type UnitLabel = (unit: string, amount: number | null) => string;

/** A quantity with its household label. Unmeasured needs render as an empty string. */
export const quantityText =
  (label: UnitLabel) =>
  (quantity: { readonly amount: number | null; readonly unit: string }): string =>
    quantity.amount === null
      ? ""
      : Str.trim(`${formatNumber(quantity.amount)} ${label(quantity.unit, quantity.amount)}`);

/** The household unit typed text names, by name, form or abbreviation, or the trimmed text. */
export const resolveUnit = (names: UnitSource) => (text: string) =>
  unitKey(text) === "" ? "" : (namedUnitIn(names)(text) ?? Str.trim(text));

/** Units matching a search by any spelling, and the typed term to add when it names none. */
export const unitOptions = (names: readonly string[]) => (query: string) => {
  const term = Str.trim(query);
  const key = unitKey(term);
  const matches = matchesUnitTerms(term);
  return {
    matches: Arr.filter(names, (name) => matches([name, ...aliases(name)])),
    create: key === "" || namedUnit(names)(term) !== null ? undefined : term,
  };
};

/** Section labels for an ingredient's unit dropdown. */
const unitSectionLabels = () => ({
  existing: t("Pro tuto surovinu", "Для цього інгредієнта"),
  other: t("Ostatní jednotky", "Інші одиниці"),
});

/** Pieces are the default shopping unit; shopping rows leave the unit out. */
export { pieceUnit } from "../../../../../packages/core/src/item-units";

/** A unit dropdown option: a household unit, or the typed term to add. */
export interface UnitChoice {
  readonly key: string;
  readonly title: string;
  readonly unit: string;
  readonly add: boolean;
  readonly section?: string | undefined;
  /** Reveals every household unit instead of choosing one. */
  readonly more?: true;
}

const toUnitChoice =
  (titleOf: (unit: string) => string, section: string | undefined) =>
  (unit: string): UnitChoice => {
    const base: UnitChoice = {
      key: unit,
      title: titleOf(unit),
      unit,
      add: false,
    };
    return section === undefined ? base : { ...base, section };
  };

const withAddChoice = (found: UnitChoice[], create: string | undefined): UnitChoice[] => {
  if (create === undefined) return found;
  const title = t(`+ Přidat „${create}“`, `+ Додати «${create}»`);
  return [...found, { key: "\u0000add", title, unit: create, add: true }];
};

const sectionedChoices = (input: {
  readonly existing: readonly string[];
  readonly other: readonly string[];
  readonly titleOf: (unit: string) => string;
  readonly create: string | undefined;
  readonly labels?: ReturnType<typeof unitSectionLabels>;
}): UnitChoice[] => {
  const labels = input.labels ?? unitSectionLabels();
  const sectioned = input.existing.length > 0;
  const found = [
    ...Arr.map(
      input.existing,
      toUnitChoice(input.titleOf, sectioned ? labels.existing : undefined),
    ),
    ...Arr.map(input.other, toUnitChoice(input.titleOf, sectioned ? labels.other : undefined)),
  ];
  return withAddChoice(found, input.create);
};

const seedTitle = (unit: string) => seedOf.get(unit)?.name ?? unit;

/** All matching units, then the typed term when the household lacks it. */
export const unitChoices =
  (names: readonly string[]) =>
  (query: string): UnitChoice[] =>
    sectionedUnitChoices({ existing: [], other: names })(query);

/**
 * Matching units split into the ingredient's existing/convertible section first and other
 * household units second, followed by the typed term when the household lacks it.
 */
export const sectionedUnitChoices =
  (groups: Pick<ItemUnitGroups, "existing" | "other">) =>
  (query: string): UnitChoice[] => {
    const { create } = unitOptions([...groups.existing, ...groups.other])(query);
    return sectionedChoices({
      existing: unitOptions(groups.existing)(query).matches,
      other: unitOptions(groups.other)(query).matches,
      titleOf: seedTitle,
      create,
    });
  };

const matchedCatalogUnits = (units: UnitCatalog, query: string) => {
  const term = Str.trim(query);
  const key = unitKey(term);
  const options = unitOptionsOf(units);
  const matches = matchesUnitTerms(term);
  const matched = Arr.map(
    Arr.filter(options, (option) =>
      matches([...optionTerms(option), unitDetail(units, option.unit)]),
    ),
    (option) => option.unit,
  );
  const create = key === "" || namedUnitOption(options)(term) !== null ? undefined : term;
  return { matched, create, titleOf: (unit: string) => unitLabel(units, unit, null) };
};

/** Deduplicated household unit options matching a search, then the typed term when new. */
export const catalogUnitChoices =
  (units: UnitCatalog) =>
  (query: string): UnitChoice[] => {
    const { matched, create, titleOf } = matchedCatalogUnits(units, query);
    return sectionedChoices({ existing: [], other: matched, titleOf, create });
  };

/**
 * Deduplicated household unit options split into the ingredient's existing/convertible section
 * first and other household units second, then the typed term when new.
 */
export const sectionedCatalogUnitChoices =
  (input: {
    readonly units: UnitCatalog;
    readonly groups: Pick<ItemUnitGroups, "existing" | "other">;
  }) =>
  (query: string): UnitChoice[] => {
    const { matched, create, titleOf } = matchedCatalogUnits(input.units, query);
    if (input.groups.existing.length === 0)
      return sectionedChoices({ existing: [], other: matched, titleOf, create });
    const matchedSet = new Set(matched);
    const existing = Arr.filter(input.groups.existing, (unit) => matchedSet.has(unit));
    const existingSet = new Set(existing);
    const other = Arr.filter(matched, (unit) => !existingSet.has(unit));
    return sectionedChoices({ existing, other, titleOf, create });
  };

const shoppingSectionLabels = () => ({
  existing: t("Nejčastější", "Найчастіші"),
  other: t("Ostatní jednotky", "Інші одиниці"),
});

const moreUnits = (): UnitChoice => ({
  key: "\u0000more",
  title: t("Další jednotky", "Більше одиниць"),
  unit: "",
  add: false,
  more: true,
});

/**
 * A shopping row's unit options. An untouched field offers the shortlist and a way to the rest.
 * Searching, or asking for more, covers every household unit and the typed term when new.
 */
export const shoppingUnitChoices =
  (input: {
    readonly units: UnitCatalog;
    readonly groups: Pick<ItemUnitGroups, "existing" | "other">;
    readonly more: boolean;
  }) =>
  (query: string): UnitChoice[] => {
    const { groups } = input;
    const { matched, create, titleOf } = matchedCatalogUnits(input.units, query);
    if (unitKey(query) === "" && !input.more) {
      const shortlist = Arr.map(groups.existing, toUnitChoice(titleOf, undefined));
      return groups.other.length === 0 ? shortlist : [...shortlist, moreUnits()];
    }
    // The shortlist can name units the household has not recorded yet.
    const matchedSet = new Set(matched);
    const matches = matchesUnitTerms(Str.trim(query));
    const existing = Arr.filter(
      groups.existing,
      (unit) => matchedSet.has(unit) || matches([unit, ...aliases(unit)]),
    );
    const other = Arr.filter(matched, (unit) => !existing.includes(unit));
    const known = create !== undefined && namedUnit(groups.existing)(create) !== null;
    return sectionedChoices({
      existing,
      other,
      titleOf,
      create: known ? undefined : create,
      labels: shoppingSectionLabels(),
    });
  };

/** Text being typed into a unit field, and the unit it showed before the first keystroke. */
export interface UnitTyping {
  readonly text: string;
  readonly origin: { readonly unit: string; readonly shown: string };
}

/** The unit field's text: exactly what was typed, or the unit's form for the amount. */
export const unitFieldText = (input: {
  readonly focused: boolean;
  readonly amount: number | null;
  readonly typing: UnitTyping | undefined;
  readonly unit: string;
  readonly label: (unit: string) => string;
}) => {
  if (input.typing !== undefined) return input.typing.text;
  if (input.focused && input.amount === null) return input.unit;
  return input.label(input.unit);
};

/** A keystroke in the unit field. Typing the shown form back keeps the unit it stood for. */
export const typeUnit = (input: {
  readonly typing: UnitTyping | undefined;
  readonly unit: string;
  readonly shown: string;
  readonly text: string;
}): { readonly typing: UnitTyping; readonly unit: string } => {
  const { text } = input;
  const origin = input.typing?.origin ?? { unit: input.unit, shown: input.shown };
  return { typing: { text, origin }, unit: text === origin.shown ? origin.unit : text };
};

/** Terms a recipe introduces, each recorded once before the recipe that uses it. */
export const newUnits =
  (names: UnitSource) =>
  (units: readonly string[]): Intent[] => {
    const known = namedUnitIn(names);
    const fresh: string[] = [];
    for (const unit of units)
      if (unitKey(unit) !== "" && known(unit) === null && namedUnit(fresh)(unit) === null)
        fresh.push(unit);
    return Arr.map(fresh, (unit) => ({ kind: "unit", unit }));
  };

/** Adds a household unit by name. */
export const unitIntent =
  (names: UnitSource) =>
  (text: string): Checked<Intent> => {
    const unit = Str.trim(text);
    if (unitKey(unit) === "")
      return { ok: false, error: t("Zadejte název jednotky.", "Введіть назву одиниці.") };
    if (unit.length > 256)
      return { ok: false, error: t("Název jednotky je příliš dlouhý.", "Назва одиниці задовга.") };
    if (namedUnitIn(names)(unit) !== null)
      return {
        ok: false,
        error: t(`Jednotka „${unit}“ už existuje.`, `Одиниця «${unit}» вже існує.`),
      };
    return { ok: true, value: { kind: "unit", unit } };
  };

/** Household units and suggestions matching a search on the units screen. */
export const unitDirectory = (input: {
  readonly names: UnitSource;
  readonly detail: (unit: string) => string;
  readonly suggestions: readonly { readonly from: string; readonly to: string }[];
  readonly query: string;
}) => {
  const matches = matchesQuery(input.query);
  const matchesTerms = matchesUnitTerms(input.query);
  return {
    units: Arr.map(
      Arr.filter(
        toUnitOptions(input.names),
        (option) =>
          matches(`${option.unit} ${input.detail(option.unit)}`) ||
          matchesTerms(optionTerms(option)),
      ),
      (option) => option.unit,
    ),
    suggestions: Arr.filter(input.suggestions, (s) => matches(`${s.from} ${s.to}`)),
  };
};

/** The editable link form: two typed amounts, two units and an optional item. */
export interface LinkDraft {
  readonly fromAmount: string;
  readonly from: string;
  readonly toAmount: string;
  readonly to: string;
  readonly forItem: string;
}

/** A link form opened from a suggestion, a unit row or the footer. */
export const linkDraft = (params: {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly fromAmount?: string | undefined;
  readonly toAmount?: string | undefined;
}): LinkDraft => ({
  from: params.from ?? "",
  to: params.to ?? "",
  fromAmount: params.fromAmount ?? "1",
  toAmount: params.toAmount ?? (params.to === undefined ? "" : "1"),
  forItem: "",
});

const positive = (text: string) => {
  const parsed = parseAmount(text);
  return Option.isSome(parsed) && parsed.value !== null && parsed.value > 0
    ? parsed.value
    : undefined;
};

const faults = {
  invalid: () => t("Tento poměr nelze použít.", "Це співвідношення не можна використати."),
  conflict: () =>
    t(
      "Zkontrolujte poměr. Odporuje dřívějšímu propojení.",
      "Перевірте співвідношення. Воно суперечить попередньому зв’язку.",
    ),
  duplicate: () => t("Tyto jednotky už jsou propojené.", "Ці одиниці вже пов’язані."),
} satisfies Record<NonNullable<LinkFault>, () => string>;

function draftLink(draft: LinkDraft, scope: LinkScope): Checked<UnitLink> {
  const fromAmount = positive(draft.fromAmount);
  const toAmount = positive(draft.toAmount);
  if (fromAmount === undefined || toAmount === undefined)
    return {
      ok: false,
      error: t("Zadejte dvě kladná množství.", "Введіть дві додатні кількості."),
    };
  if (draft.from === "" || draft.to === "")
    return { ok: false, error: t("Vyberte dvě jednotky.", "Виберіть дві одиниці.") };
  if (draft.from === draft.to)
    return { ok: false, error: t("Vyberte dvě různé jednotky.", "Виберіть дві різні одиниці.") };
  const link = { from: draft.from, to: draft.to, fromAmount, toAmount };
  if (scope === "global") return { ok: true, value: link };
  if (draft.forItem === "")
    return {
      ok: false,
      error: t("Vyberte surovinu pro tento převod.", "Виберіть інгредієнт для цього перерахунку."),
    };
  return { ok: true, value: { ...link, forItem: draft.forItem } };
}

/** The link a form describes, checked locally and then against the household's units. */
export const linkCheck = (input: {
  readonly draft: LinkDraft;
  readonly scope: LinkScope;
  readonly fault: (link: UnitLink) => LinkFault;
}): Checked<UnitLink> => {
  const local = draftLink(input.draft, input.scope);
  if (!local.ok) return local;
  const fault = input.fault(local.value);
  return fault === undefined ? local : { ok: false, error: faults[fault]() };
};

/** A checked link as the intent to send, or its first problem. */
export const linkSubmission = (check: Checked<UnitLink>): Checked<Intent> =>
  check.ok ? { ok: true, value: { kind: "link", ...check.value } } : check;

/** Whether a pair needs an item: only once both units are chosen and the household says so. */
export const linkScope =
  (scopeOf: (from: string, to: string) => LinkScope) =>
  (draft: Pick<LinkDraft, "from" | "to">): LinkScope =>
    draft.from === "" || draft.to === "" ? "global" : scopeOf(draft.from, draft.to);

/** The live preview under the link form. */
export const linkPreview = (input: {
  readonly check: Checked<UnitLink>;
  readonly label: UnitLabel;
  readonly itemName: (item: string) => string;
}) => {
  const { check, label } = input;
  if (!check.ok)
    return {
      failed: true,
      title: t("Nelze propojit", "Неможливо пов’язати"),
      body: check.error,
      hint: "",
    };
  const link = check.value;
  const quantity = quantityText(label);
  if (link.forItem === undefined && link.fromAmount === link.toAmount) {
    const { title, text, hint } = equalUnitPreview({ link, quantity, number: formatNumber, t });
    return { failed: false, title, body: text, hint };
  }
  const body = `${quantity({ amount: link.fromAmount, unit: link.from })} = ${quantity({ amount: link.toAmount, unit: link.to })}`;
  if (link.forItem === undefined)
    return {
      failed: false,
      title: t(
        `Poměr ${formatNumber(link.fromAmount)} : ${formatNumber(link.toAmount)}`,
        `Співвідношення ${formatNumber(link.fromAmount)} : ${formatNumber(link.toAmount)}`,
      ),
      body,
      hint: "",
    };
  return {
    failed: false,
    title: input.itemName(link.forItem),
    body,
    hint: t("U ostatních surovin se nic nezmění.", "Для інших інгредієнтів нічого не зміниться."),
  };
};

/** Whether the form still holds the values it opened with. */
export const unchanged = (a: LinkDraft) => (b: LinkDraft) =>
  a.from === b.from &&
  a.to === b.to &&
  a.fromAmount === b.fromAmount &&
  a.toAmount === b.toAmount &&
  a.forItem === b.forItem;

/** Household items for the package-contents selector, by name. */
export const itemChoices = (catalog: ReadonlyMap<string, string>) =>
  Arr.sort(
    Arr.map([...catalog], ([value, label]) => ({ value, label })),
    Order.mapInput(Order.String, (choice: { readonly label: string }) => searchKey(choice.label)),
  );
