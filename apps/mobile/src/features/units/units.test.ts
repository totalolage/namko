import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { shoppingUnitGroups } from "../../../../../packages/core/src/item-units";
import {
  buildUnits,
  linkError,
  unitLabel,
  unitNames,
  unitScope,
  unitSuggestions,
} from "../../../../../packages/core/src/unit-catalog";
import { unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { setLocale } from "../../locale";
import { household } from "../operations-fixture";
import {
  catalogUnitChoices,
  itemChoices,
  type LinkDraft,
  linkCheck,
  linkDraft,
  linkPreview,
  linkScope,
  linkSubmission,
  newUnits,
  quantityText,
  resolveUnit,
  sectionedCatalogUnitChoices,
  sectionedUnitChoices,
  shoppingUnitChoices,
  toTaste,
  typeUnit,
  type UnitChoice,
  unchanged,
  unitChoices,
  unitDirectory,
  unitFieldText,
  unitIntent,
  unitOptions,
} from "./units";

afterEach(() => setLocale("cs"));

const names = ["g", "kg", "konzerva", "lžíce", "lžička"];
const ok = { fault: () => undefined } as const;
const draft = (change: Partial<LinkDraft> = {}): LinkDraft => ({
  from: "kg",
  to: "g",
  fromAmount: "1",
  toAmount: "1000",
  forItem: "",
  ...change,
});

describe("unit terms", () => {
  test("typed units resolve to household names ignoring case and diacritics", () => {
    expect(resolveUnit(names)(" LZICE ")).toBe("lžíce");
    expect(resolveUnit(names)(" hrnek ")).toBe("hrnek");
    expect(resolveUnit(names)("PL")).toBe("lžíce");
    expect(resolveUnit(names)("konzervy")).toBe("konzerva");
    expect(resolveUnit(names)("")).toBe("");
  });

  test("searching offers matches and adds only a term the household lacks", () => {
    expect(unitOptions(names)("")).toEqual({ matches: names, create: undefined });
    expect(unitOptions(names)("lz")).toEqual({ matches: ["lžíce", "lžička"], create: "lz" });
    expect(unitOptions(names)("Lžíce").matches).toContain("lžíce");
    expect(unitOptions(names)("Lžíce").create).toBeUndefined();
    expect(unitOptions(names)("PL")).toEqual({ matches: ["lžíce"], create: undefined });
    expect(unitOptions(names)("hrnek ")).toEqual({ matches: [], create: "hrnek" });
  });

  test("the dropdown lists all matches, then the term to add", () => {
    const many = ["a1", "a2", "a3", "a4", "a5", "a6", "a7"];
    expect(unitChoices(many)("a")).toHaveLength(8);
    expect(unitChoices(many)("a").at(-1)).toEqual({
      key: "\u0000add",
      title: "+ Přidat „a“",
      unit: "a",
      add: true,
    });
    expect(unitChoices(names)("kg")).toEqual([
      { key: "kg", title: "kilogram", unit: "kg", add: false },
    ]);
    setLocale("uk");
    expect(unitChoices(names)("hrnek").at(-1)?.title).toBe("+ Додати «hrnek»");
  });

  test("catalog dropdown deduplicates dotted, cased and linked variants without offering duplicates to add", () => {
    const units = buildUnits(
      ["konzervy", "ks.", "KS", "kus", "G", "konzerva", "konz."],
      [{ from: "konzerva", to: "konz.", fromAmount: 1, toAmount: 1 }],
    );
    const all = catalogUnitChoices(units)("");
    expect(Arr.filter(all, (choice) => choice.unit === "ks")).toHaveLength(1);
    expect(
      Arr.some(
        all,
        (choice) => choice.unit === "ks." || choice.unit === "KS" || choice.unit === "kus",
      ),
    ).toBe(false);
    expect(Arr.some(all, (choice) => choice.unit === "G")).toBe(false);
    expect(Arr.some(all, (choice) => choice.unit === "konzervy" || choice.unit === "konz.")).toBe(
      false,
    );
    expect(catalogUnitChoices(units)("ks.")).toEqual([
      { key: "ks", title: "kus", unit: "ks", add: false },
    ]);
    expect(catalogUnitChoices(units)("konz.")).toEqual([
      { key: "konzerva", title: "konzerva", unit: "konzerva", add: false },
    ]);
    const options = unitOptionsOf(units);
    expect(catalogUnitChoices(units)(".")).toEqual(all);
    expect(unitIntent(options)("ks.").ok).toBe(false);
    expect(unitIntent(options)("konz.").ok).toBe(false);
    expect(unitIntent(options)(".").ok).toBe(false);
    expect(resolveUnit(options)("konz.")).toBe("konzerva");
    expect(newUnits(options)(["konz.", "ks.", "."])).toEqual([]);
    expect(
      unitDirectory({
        names: options,
        detail: () => "",
        suggestions: [],
        query: "konz.",
      }).units,
    ).toEqual(["konzerva"]);
    const sectioned = sectionedCatalogUnitChoices({
      units,
      groups: { existing: ["konzerva"], other: ["ks"] },
    })("konz.");
    expect(sectioned).toEqual([
      {
        key: "konzerva",
        title: "konzerva",
        unit: "konzerva",
        add: false,
        section: "Pro tuto surovinu",
      },
    ]);
  });

  test("sectioned choices put existing and convertible units first and hide sections when empty", () => {
    const onionGroups = { existing: ["ks"], other: ["balení", "g", "kg"] };
    expect(sectionedUnitChoices(onionGroups)("")).toEqual([
      { key: "ks", title: "kus", unit: "ks", add: false, section: "Pro tuto surovinu" },
      { key: "balení", title: "balení", unit: "balení", add: false, section: "Ostatní jednotky" },
      { key: "g", title: "gram", unit: "g", add: false, section: "Ostatní jednotky" },
      { key: "kg", title: "kilogram", unit: "kg", add: false, section: "Ostatní jednotky" },
    ]);
    // Search matching both sections keeps both section labels and leaves + Přidat unsectioned.
    expect(sectionedUnitChoices(onionGroups)("k")).toEqual([
      { key: "ks", title: "kus", unit: "ks", add: false, section: "Pro tuto surovinu" },
      { key: "kg", title: "kilogram", unit: "kg", add: false, section: "Ostatní jednotky" },
      { key: "\u0000add", title: "+ Přidat „k“", unit: "k", add: true },
    ]);
    // Search matching only existing units keeps the top section and omits the other section.
    expect(sectionedUnitChoices(onionGroups)("ks")).toEqual([
      { key: "ks", title: "kus", unit: "ks", add: false, section: "Pro tuto surovinu" },
    ]);
    // Search matching only non-existing units shows a flat list without section headers.
    expect(sectionedUnitChoices(onionGroups)("g")).toEqual([
      { key: "g", title: "gram", unit: "g", add: false },
      { key: "kg", title: "kilogram", unit: "kg", add: false },
    ]);
    // Ukrainian section labels.
    setLocale("uk");
    expect(sectionedUnitChoices(onionGroups)("")).toEqual([
      { key: "ks", title: "kus", unit: "ks", add: false, section: "Для цього інгредієнта" },
      { key: "balení", title: "balení", unit: "balení", add: false, section: "Інші одиниці" },
      { key: "g", title: "gram", unit: "g", add: false, section: "Інші одиниці" },
      { key: "kg", title: "kilogram", unit: "kg", add: false, section: "Інші одиниці" },
    ]);
  });

  test("the unit field shows the form for the amount until text is typed", () => {
    const label = (unit: string) => (unit === "" ? "" : `${unit}y`);
    const typing = (text: string) => ({ text, origin: { unit: "konzerva", shown: "konzervay" } });
    const shown = (typed: string | undefined, unit: string) =>
      unitFieldText({
        focused: true,
        amount: 2,
        typing: typed === undefined ? undefined : typing(typed),
        unit,
        label,
      });
    expect(shown(undefined, "konzerva")).toBe("konzervay");
    expect(shown("Konz ", "Konz ")).toBe("Konz ");
    expect(shown("", "")).toBe("");
    // The cleared text stays cleared even before the form drops the old unit.
    expect(shown("", "konzerva")).toBe("");
  });

  test("focus keeps the amount label and leaves unmeasured symbols editable", () => {
    const units = buildUnits(["bochníku"], []);
    const field = (unit: string, amount: number | null, focused: boolean) =>
      unitFieldText({
        typing: undefined,
        unit,
        amount,
        focused,
        label: (name) => unitLabel(units, name, amount),
      });
    expect(field("bochníku", 1, true)).toBe("bochník");
    expect(field("bochníku", 2, false)).toBe("bochníky");
    expect(field("ks", null, true)).toBe("ks");
    expect(field("ks", null, false)).toBe("kus");
  });

  test("typing passes the text on, and typing the shown form back keeps the unit", () => {
    const first = typeUnit({
      typing: undefined,
      unit: "bochníku",
      shown: "bochník",
      text: "bochní",
    });
    expect(first.unit).toBe("bochní");
    expect(first.typing.text).toBe("bochní");
    const type = (text: string) =>
      typeUnit({ typing: first.typing, unit: first.unit, shown: "bochní", text });
    expect(type("bochník")).toEqual({
      typing: { text: "bochník", origin: { unit: "bochníku", shown: "bochník" } },
      unit: "bochníku",
    });
    expect(type("").unit).toBe("");
    expect(type("kg").unit).toBe("kg");
  });

  test("a recipe records each new term once and skips known or empty units", () => {
    expect(newUnits(names)(["hrnek", "", "g", "Hrnek", "špetka"])).toEqual([
      { kind: "unit", unit: "hrnek" },
      { kind: "unit", unit: "špetka" },
    ]);
    expect(newUnits(names)([])).toEqual([]);
  });

  test("adding a unit needs a new, bounded name", () => {
    expect(unitIntent(names)(" hrnek ")).toEqual({
      ok: true,
      value: { kind: "unit", unit: "hrnek" },
    });
    expect(unitIntent(names)("  ")).toEqual({ ok: false, error: "Zadejte název jednotky." });
    expect(unitIntent(names)("KG")).toEqual({ ok: false, error: "Jednotka „KG“ už existuje." });
    expect(unitIntent(names)("kg").ok).toBe(false);
    expect(unitIntent(names)("PL")).toEqual({ ok: false, error: "Jednotka „PL“ už existuje." });
    expect(unitIntent(names)(Str.repeat(257)("x")).ok).toBe(false);
    setLocale("uk");
    expect(unitIntent(names)("")).toEqual({ ok: false, error: "Введіть назву одиниці." });
  });

  test("quantities read with household labels and to-taste has its own label", () => {
    const text = quantityText((unit, amount) => (amount === 2 ? `${unit}y` : unit));
    expect(text({ amount: 2, unit: "konzerva" })).toBe("2 konzervay");
    expect(text({ amount: 1.5, unit: "" })).toBe("1,5");
    expect(text({ amount: null, unit: "g" })).toBe("");
    expect(toTaste()).toBe("Podle chuti");
    setLocale("uk");
    expect(toTaste()).toBe("За смаком");
  });
});

describe("household units screen", () => {
  test("search covers names, details and suggestions", () => {
    const shown = unitDirectory({
      names,
      detail: (unit) => (unit === "lžíce" ? "PL · 15 ml" : ""),
      suggestions: [{ from: "konzerva", to: "konzervy" }],
      query: "pl",
    });
    expect(shown).toEqual({ units: ["lžíce"], suggestions: [] });
    expect(
      unitDirectory({
        names,
        detail: () => "",
        suggestions: [{ from: "konzerva", to: "konzervy" }],
        query: "konz",
      }),
    ).toEqual({ units: ["konzerva"], suggestions: [{ from: "konzerva", to: "konzervy" }] });
  });

  test("items for package contents are sorted by name", () => {
    const catalog = new Map([
      ["b", "Čerstvé fazole"],
      ["a", "Loupaná rajčata"],
      ["c", "brambory"],
    ]);
    expect(itemChoices(catalog)).toEqual([
      { value: "c", label: "brambory" },
      { value: "b", label: "Čerstvé fazole" },
      { value: "a", label: "Loupaná rajčata" },
    ]);
  });
});

describe("linking units", () => {
  test("forms open from a suggestion, a unit row or empty", () => {
    expect(linkDraft({ from: "konzerva", to: "konzervy", fromAmount: "1", toAmount: "1" })).toEqual(
      { from: "konzerva", to: "konzervy", fromAmount: "1", toAmount: "1", forItem: "" },
    );
    expect(linkDraft({ from: "kg" })).toEqual({
      from: "kg",
      to: "",
      fromAmount: "1",
      toAmount: "",
      forItem: "",
    });
    expect(linkDraft({ to: "g" }).toAmount).toBe("1");
    const start = linkDraft({});
    expect(unchanged(start)(start)).toBe(true);
    expect(unchanged(start)({ ...start, forItem: "x" })).toBe(false);
  });

  test("local checks come first, in order", () => {
    const error = (change: Partial<LinkDraft>, scope: "item" | "global" = "global") => {
      const result = linkCheck({ draft: draft(change), scope, ...ok });
      return result.ok ? "" : result.error;
    };
    expect(error({ fromAmount: "0" })).toBe("Zadejte dvě kladná množství.");
    expect(error({ toAmount: "x" })).toBe("Zadejte dvě kladná množství.");
    expect(error({ toAmount: "" })).toBe("Zadejte dvě kladná množství.");
    expect(error({ to: "" })).toBe("Vyberte dvě jednotky.");
    expect(error({ to: "kg" })).toBe("Vyberte dvě různé jednotky.");
    expect(error({}, "item")).toBe("Vyberte surovinu pro tento převod.");
    expect(error({})).toBe("");
  });

  test("household faults read as messages and valid links become intents", () => {
    const fault = (kind: "invalid" | "conflict" | "duplicate") => {
      const result = linkCheck({ draft: draft(), scope: "global", fault: () => kind });
      return result.ok ? "" : result.error;
    };
    expect(fault("invalid")).toBe("Tento poměr nelze použít.");
    expect(fault("conflict")).toBe("Zkontrolujte poměr. Odporuje dřívějšímu propojení.");
    expect(fault("duplicate")).toBe("Tyto jednotky už jsou propojené.");
    const scoped = linkCheck({
      draft: draft({ from: "konzerva", toAmount: "400", forItem: "tom" }),
      scope: "item",
      ...ok,
    });
    expect(scoped).toEqual({
      ok: true,
      value: { from: "konzerva", to: "g", fromAmount: 1, toAmount: 400, forItem: "tom" },
    });
    expect(linkSubmission(scoped)).toEqual({
      ok: true,
      value: {
        kind: "link",
        from: "konzerva",
        to: "g",
        fromAmount: 1,
        toAmount: 400,
        forItem: "tom",
      },
    });
    expect(linkSubmission({ ok: false, error: "x" })).toEqual({ ok: false, error: "x" });
    const scopeOf = () => "item" as const;
    expect(linkScope(scopeOf)({ from: "", to: "g" })).toBe("global");
    expect(linkScope(scopeOf)({ from: "konzerva", to: "" })).toBe("global");
    expect(linkScope(scopeOf)({ from: "konzerva", to: "g" })).toBe("item");
  });

  test("the preview names the ratio, the item it applies to or the problem", () => {
    const label = (unit: string) => unit;
    const itemName = (item: string) => (item === "tom" ? "Loupaná rajčata" : "");
    expect(linkPreview({ check: { ok: false, error: "Chyba" }, label, itemName })).toEqual({
      failed: true,
      title: "Nelze propojit",
      body: "Chyba",
      hint: "",
    });
    expect(
      linkPreview({
        check: { ok: true, value: { from: "l", to: "ml", fromAmount: 0.5, toAmount: 500 } },
        label,
        itemName,
      }),
    ).toEqual({ failed: false, title: "Poměr 0,5 : 500", body: "0,5 l = 500 ml", hint: "" });
    const units = household().list().units;
    const example = (from: string, to: string) =>
      linkPreview({
        check: { ok: true, value: { from, to, fromAmount: 1, toAmount: 1 } },
        label: (unit, amount) => unitLabel(units, unit, amount),
        itemName,
      });
    const cans = {
      failed: false,
      title: "Poměr 1 : 1",
      body: "1 konzerva + 2 konzervy = 3 konzervy",
      hint: "Množství se sečtou jen u stejné suroviny.",
    };
    expect(example("konzerva", "konzervy")).toEqual(cans);
    expect(example("konzervy", "konzerva")).toEqual(cans);
    expect(example("hrnek", "šálek").body).toBe("1 hrnek + 2 šálky = 3 hrnky");
    const scoped = linkPreview({
      check: {
        ok: true,
        value: { from: "konzerva", to: "g", fromAmount: 1, toAmount: 400, forItem: "tom" },
      },
      label,
      itemName,
    });
    expect(scoped).toEqual({
      failed: false,
      title: "Loupaná rajčata",
      body: "1 konzerva = 400 g",
      hint: "U ostatních surovin se nic nezmění.",
    });
    setLocale("uk");
    expect(linkPreview({ check: { ok: false, error: "x" }, label, itemName }).title).toBe(
      "Неможливо пов’язати",
    );
  });

  test("against a real household: new terms, suggestions, scopes and faults", () => {
    const home = household();
    expect(newUnits(unitNames(home.list().units))(["konzerva", "konzervy"])).toEqual([
      { kind: "unit", unit: "konzerva" },
    ]);
    // An older journal can hold a plural form as its own unit.
    home.send("f", { kind: "unit", unit: "konzerva" });
    home.send("f", { kind: "unit", unit: "konzervy" });
    const units = home.list().units;
    expect(unitNames(units)).toContain("konzervy");
    expect(unitSuggestions(units)).toEqual([{ from: "konzerva", to: "konzervy" }]);
    const fault = (link: Parameters<typeof linkError>[1]) => linkError(units, link);
    const global = linkCheck({
      draft: draft({ toAmount: "900" }),
      scope: unitScope(units, "kg", "g"),
      fault,
    });
    expect(global).toEqual({
      ok: false,
      error: "Zkontrolujte poměr. Odporuje dřívějšímu propojení.",
    });
    const can = draft({ from: "konzerva", toAmount: "400", forItem: "tom" });
    const scope = unitScope(units, can.from, can.to);
    expect(scope).toBe("item");
    const checked = linkCheck({ draft: can, scope, fault });
    expect(checked.ok).toBe(true);
    const sent = linkSubmission(checked);
    if (!sent.ok) throw new Error(sent.error);
    home.send("f", sent.value);
    expect(unitLabel(home.list().units, "konzerva", 2)).toBe("konzervy");
  });
});

describe("shopping unit shortlist", () => {
  const home = household();
  home.send("f", { kind: "unit", unit: "konzerva" });
  const { units } = home.list();
  const groups = shoppingUnitGroups({ source: home.list(), item: undefined });
  const choices = (more: boolean) => shoppingUnitChoices({ units, groups, more });
  const unitsOf = (found: readonly UnitChoice[]) => Arr.map(found, (choice) => choice.unit);

  test("an untouched field offers only the shortlist and a way to the rest", () => {
    const short = choices(false)("");
    expect(unitsOf(Arr.filter(short, (choice) => choice.more !== true))).toEqual([
      ...groups.existing,
    ]);
    expect(groups.existing).toContain("ks");
    expect(groups.existing).toContain("balení");
    expect(groups.existing).not.toContain("konzerva");
    expect(short.at(-1)).toEqual({
      key: "\u0000more",
      title: "Další jednotky",
      unit: "",
      add: false,
      more: true,
    });
    expect(Arr.every(short, (choice) => choice.section === undefined)).toBe(true);
    expect(choices(false)("")).toEqual(choices(false)("  "));
    expect(
      shoppingUnitChoices({ units, groups: { ...groups, other: [] }, more: false })(""),
    ).toEqual(Arr.filter(short, (choice) => choice.more !== true));
  });

  test("asking for more lists every household unit after the shortlist", () => {
    const all = choices(true)("");
    expect(Arr.some(all, (choice) => choice.more === true)).toBe(false);
    expect(Arr.take(unitsOf(all), groups.existing.length)).toEqual([...groups.existing]);
    expect(unitsOf(all)).toContain("konzerva");
    expect(Arr.findFirst(all, (choice) => choice.unit === "ks")).toEqual(
      Option.some({ key: "ks", title: "kus", unit: "ks", add: false, section: "Nejčastější" }),
    );
    expect(Arr.findFirst(all, (choice) => choice.unit === "konzerva")).toEqual(
      Option.some({
        key: "konzerva",
        title: "konzerva",
        unit: "konzerva",
        add: false,
        section: "Ostatní jednotky",
      }),
    );
    expect(new Set(unitsOf(all)).size).toBe(all.length);
  });

  test("search is never restricted to the shortlist and offers unknown terms", () => {
    for (const more of [false, true]) {
      expect(unitsOf(choices(more)("konzerva"))).toEqual(["konzerva"]);
      expect(unitsOf(choices(more)("konz"))).toEqual(["konzerva", "konz"]);
      expect(unitsOf(choices(more)("bal"))).toEqual(["balení", "bal"]);
      // A shortlisted unit the household never recorded is chosen, not added again.
      expect(choices(more)("balení")).toEqual([
        { key: "balení", title: "balení", unit: "balení", add: false, section: "Nejčastější" },
      ]);
      expect(choices(more)("plato").at(-1)).toEqual({
        key: "\u0000add",
        title: "+ Přidat „plato“",
        unit: "plato",
        add: true,
      });
    }
  });

  test("labels follow the locale", () => {
    setLocale("uk");
    expect(choices(false)("").at(-1)?.title).toBe("Більше одиниць");
    expect(choices(true)("")[0]?.section).toBe("Найчастіші");
  });
});
