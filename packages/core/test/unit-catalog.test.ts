import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import { formIndex, quantityForms } from "../src/quantity-forms";
import {
  buildUnits,
  linkError,
  measure,
  packageUnit,
  type UnitLink,
  unitDetail,
  unitLabel,
  unitNames,
  unitScope,
  unitSuggestions,
} from "../src/unit-catalog";
import { formsOf, lemmas } from "../src/unit-forms";
import { namedUnitOption, unitOptionsOf } from "../src/unit-lookup";

const link = (from: string, fromAmount: number, to: string, toAmount: number): UnitLink => ({
  from,
  to,
  fromAmount,
  toAmount,
});
const forItem = (item: string, base: UnitLink): UnitLink => ({ ...base, forItem: item });
const seeded = buildUnits([], []);

describe("seeded units", () => {
  test("lists SI and kitchen units by name", () => {
    expect(unitNames(seeded)).toEqual([
      "balení",
      "dl",
      "g",
      "kg",
      "ks",
      "l",
      "lžíce",
      "lžička",
      "mg",
      "ml",
    ]);
  });

  test("measures mass and volume against g and ml", () => {
    const cases = [
      ["mg", "g", 0.001],
      ["g", "g", 1],
      ["kg", "g", 1000],
      ["ml", "ml", 1],
      ["dl", "ml", 100],
      ["l", "ml", 1000],
      ["lžíce", "ml", 15],
      ["lžička", "ml", 5],
      ["ks", "ks", 1],
    ] as const;
    for (const [unit, base, scale] of cases) {
      expect(measure(seeded, "any", unit)).toEqual({ base, scale });
    }
  });

  test("leaves unknown and empty units unchanged", () => {
    expect(measure(seeded, "x", "hrnek")).toEqual({ base: "hrnek", scale: 1 });
    expect(measure(seeded, "x", "")).toEqual({ base: "", scale: 1 });
    expect(unitLabel(seeded, "", 2)).toBe("");
  });

  test("labels and details match the household units screen", () => {
    const rows = Arr.map(
      unitNames(seeded),
      (u) => `${unitLabel(seeded, u, null)}: ${unitDetail(seeded, u)}`,
    );
    expect(rows).toEqual([
      "balení: ",
      "decilitr: dl · 100 ml",
      "gram: g · 1\u00a0000 mg",
      "kilogram: kg · 1\u00a0000 g",
      "kus: ks · kusy · kusů",
      "litr: l · 1\u00a0000 ml",
      "lžíce: PL · 15 ml",
      "lžička: ČL · 5 ml",
      "miligram: mg",
      "mililitr: ml",
    ]);
  });
});

describe("Czech forms", () => {
  test("picks the form for each amount", () => {
    expect(Arr.map([1, 2, 4, 5, 0, 1.5, -1, 22], (n) => formIndex(n))).toEqual([
      0, 1, 1, 2, 2, 3, 0, 2,
    ]);
    const amounts = [1, 3, 5, 0.5];
    const label = (unit: string) => Arr.map(amounts, (n) => unitLabel(seeded, unit, n));
    expect(label("lžíce")).toEqual(["lžíce", "lžíce", "lžic", "lžíce"]);
    expect(label("lžička")).toEqual(["lžička", "lžičky", "lžiček", "lžičky"]);
    expect(label("konzerva")).toEqual(["konzerva", "konzervy", "konzerv", "konzervy"]);
    expect(label("plechovka")).toEqual(["plechovka", "plechovky", "plechovek", "plechovky"]);
    expect(label("sáček")).toEqual(["sáček", "sáčky", "sáčků", "sáčku"]);
    expect(label("hrnek")).toEqual(["hrnek", "hrnky", "hrnků", "hrnku"]);
    expect(label("kg")).toEqual(["kg", "kg", "kg", "kg"]);
    expect(label("ks")).toEqual(["ks", "ks", "ks", "ks"]);
    expect(label("balení")).toEqual(["balení", "balení", "balení", "balení"]);
    expect(label("pytel")).toEqual(["pytel", "pytle", "pytlů", "pytle"]);
  });

  test("looks up irregular nouns from saved quantity forms without guessing unknown words", () => {
    expect(quantityForms("šálky")).toBeUndefined();
    expect(quantityForms("vajec")).toEqual(["vejce", "vejce", "vajec", "vejce"]);
    expect(quantityForms("pytlů")).toEqual(["pytel", "pytle", "pytlů", "pytle"]);
    expect(quantityForms("lžic")).toEqual(["lžíce", "lžíce", "lžic", "lžíce"]);
    expect(unitLabel(buildUnits(["konzervy"], []), "konzervy", 1)).toBe("konzerva");
    expect(unitLabel(seeded, "xyzík", 2)).toBe("xyzík");
    expect(unitLabel(seeded, "xyzka", 5)).toBe("xyzka");
    expect(namedUnitOption(unitOptionsOf(buildUnits(["vajec"], [])))("vejce")).toBe("vajec");
  });

  test("dictionary forms never change the replay of saved ratios", () => {
    const units = buildUnits([], [link("pytel", 1, "pytle", 2)]);
    expect(measure(units, "x", "pytle").scale).toBe(0.5);
  });

  test("renders and finds -ík units from any saved form without changing their identity", () => {
    const forms = ["bochník", "bochníky", "bochníků", "bochníku"];
    for (const saved of forms) {
      const catalog = buildUnits([saved], []);
      expect(Arr.map([1, 2, 5, 0.5], (n) => unitLabel(catalog, saved, n))).toEqual(forms);
      expect(unitLabel(catalog, saved, null)).toBe(saved);
      expect(measure(catalog, "chleba", saved)).toEqual({ base: saved, scale: 1 });
      const resolve = namedUnitOption(unitOptionsOf(catalog));
      for (const form of forms) expect(resolve(form)).toBe(saved);
      expect(resolve("bochniku")).toBe(saved);
    }
    expect(unitLabel(buildUnits(forms, []), "bochníku", 1)).toBe("bochník");
    expect(unitLabel(seeded, "půl bochníku", 1)).toBe("půl bochníku");
    expect(unitLabel(seeded, "balíku", 4)).toBe("balíky");
    expect(unitLabel(seeded, "rohlík", 0)).toBe("rohlíků");
  });

  test("an exact linked spelling wins over another unit's generated alias", () => {
    const catalog = buildUnits(["bochník"], [link("bochníku", 1, "bochníky", 1)]);
    const resolve = namedUnitOption(unitOptionsOf(catalog));
    expect(resolve("bochník")).toBe("bochník");
    expect(measure(catalog, "chleba", resolve("bochníky") ?? "")).toEqual({
      base: "bochníku",
      scale: 1,
    });
  });

  test("finds the singular of a form", () => {
    expect(lemmas("konzervy")).toEqual(["konzerva"]);
    expect(lemmas("konzerv")).toEqual(["konzerva"]);
    expect(lemmas("lžic")).toEqual(["lžíce"]);
    expect(lemmas("sklenic")).toEqual(["sklenice"]);
    expect(lemmas("špetek")).toContain("špetka");
    expect(lemmas("kafe")).toEqual([]);
    expect(formsOf("lžic")).toBeUndefined();
  });
});

describe("links", () => {
  const household = buildUnits(["konzerva", "konzervy", "konzerv"], []);

  test("suggests linking plural forms 1 : 1", () => {
    expect(unitSuggestions(household)).toEqual([
      { from: "konzerva", to: "konzerv" },
      { from: "konzerv", to: "konzervy" },
      { from: "konzerva", to: "konzervy" },
    ]);
    const linked = buildUnits(
      ["konzerva", "konzervy", "konzerv"],
      [link("konzerva", 1, "konzervy", 1), link("konzerv", 1, "konzervy", 1)],
    );
    expect(unitSuggestions(linked)).toEqual([]);
  });

  test("suggests linking a typed form to its seeded unit", () => {
    const typed = buildUnits(["lžic", "kusy"], []);
    expect(unitSuggestions(typed)).toEqual([
      { from: "ks", to: "kusy" },
      { from: "lžíce", to: "lžic" },
    ]);
    const linked = buildUnits(
      ["lžic", "kusy"],
      [link("lžíce", 1, "lžic", 1), link("kusy", 1, "ks", 1)],
    );
    expect(measure(linked, "x", "lžic")).toEqual({ base: "ml", scale: 15 });
    expect(unitLabel(linked, "lžic", 1)).toBe("lžíce");
    expect(unitLabel(linked, "kusy", 7)).toBe("ks");
    expect(unitLabel(buildUnits(["lžic"], []), "lžic", 1)).toBe("lžic");
  });

  test("keeps forms independent until linked, then bases them on the singular", () => {
    expect(measure(household, "x", "konzervy")).toEqual({ base: "konzervy", scale: 1 });
    expect(unitLabel(household, "konzervy", 1)).toBe("konzervy");
    const linked = buildUnits(["konzervy", "konzerva"], [link("konzervy", 1, "konzerva", 1)]);
    expect(measure(linked, "x", "konzervy")).toEqual({ base: "konzerva", scale: 1 });
    expect(unitLabel(linked, "konzervy", 1)).toBe("konzerva");
    expect(unitLabel(linked, "konzervy", null)).toBe("konzervy");
    expect(unitDetail(linked, "konzervy")).toBe("konzerva");
    expect(unitDetail(linked, "konzerva")).toBe("konzervy · konzerv");
  });

  test("decides scope from the units' global components", () => {
    expect(unitScope(household, "konzerva", "konzervy")).toBe("global");
    expect(unitScope(household, "konzerva", "g")).toBe("item");
    expect(unitScope(household, "g", "ml")).toBe("item");
    expect(unitScope(household, "ks", "g")).toBe("item");
    expect(unitScope(household, "kg", "g")).toBe("global");
    expect(unitScope(household, "lžic", "lžíce")).toBe("global");
    expect(unitScope(household, "hrnek", "šálek")).toBe("global");
  });

  test("rejects invalid, conflicting and duplicate links", () => {
    const cases: readonly [UnitLink, ReturnType<typeof linkError>][] = [
      [link("g", 1, "g", 1), "invalid"],
      [link("", 1, "g", 1), "invalid"],
      [link("kg", 0, "g", 1), "invalid"],
      [link("kg", 1, "g", Number.NaN), "invalid"],
      [link("kg", 1, "g", Number.POSITIVE_INFINITY), "invalid"],
      [link("kg", 1e-320, "g", 1e300), "invalid"],
      [link("konzerva", 1, "g", 400), "invalid"],
      [forItem("", link("konzerva", 1, "g", 400)), "invalid"],
      [forItem("rajčata", link("konzerva", 1, "konzervy", 1)), "invalid"],
      [link("kg", 1, "g", 1000), "duplicate"],
      [link("lžíce", 1, "lžička", 3), "duplicate"],
      [link("lžíce", 1, "lžička", 4), "conflict"],
      [link("kg", 1, "g", 999), "conflict"],
      [link("konzerva", 1, "konzervy", 2), "conflict"],
      [link("lžic", 2, "lžíce", 1), "conflict"],
      [link("konzerva", 1, "konzervy", 1), undefined],
      [forItem("rajčata", link("konzerva", 1, "g", 400)), undefined],
      [forItem("olej", link("l", 1, "g", 920)), undefined],
    ];
    for (const [candidate, error] of cases) expect(linkError(household, candidate)).toBe(error);
  });

  test("checks item links transitively and global links against every item", () => {
    const catalog = buildUnits(
      ["konzerva", "konzervy", "sklenice"],
      [
        link("konzerva", 1, "konzervy", 1),
        forItem("rajčata", link("konzerva", 1, "g", 400)),
        forItem("rajčata", link("sklenice", 1, "g", 300)),
      ],
    );
    expect(linkError(catalog, forItem("rajčata", link("konzervy", 2, "kg", 0.8)))).toBe(
      "duplicate",
    );
    expect(linkError(catalog, forItem("rajčata", link("konzervy", 1, "g", 500)))).toBe("conflict");
    expect(linkError(catalog, forItem("fazole", link("konzervy", 1, "g", 500)))).toBeUndefined();
    expect(linkError(catalog, link("konzerva", 1, "sklenice", 1))).toBe("conflict");
    expect(linkError(catalog, link("konzerva", 3, "sklenice", 4))).toBeUndefined();
  });

  test("converts packages only for their item", () => {
    const catalog = buildUnits(
      ["konzerva", "konzervy", "balení"],
      [
        forItem("rajčata", link("konzervy", 1, "g", 400)),
        link("konzerva", 1, "konzervy", 1),
        forItem("vejce", link("balení", 1, "ks", 10)),
        forItem("rajčata", link("lžíce", 1, "g", 18)),
      ],
    );
    expect(measure(catalog, "rajčata", "konzerva")).toEqual({ base: "g", scale: 400 });
    expect(measure(catalog, "rajčata", "kg")).toEqual({ base: "g", scale: 1000 });
    expect(measure(catalog, "rajčata", "l")).toEqual({ base: "g", scale: 1200 });
    expect(measure(catalog, "fazole", "konzerva")).toEqual({ base: "konzerva", scale: 1 });
    expect(measure(catalog, "vejce", "balení")).toEqual({ base: "ks", scale: 10 });
    expect(packageUnit(catalog, "rajčata", "g")).toBe("konzerva");
    expect(packageUnit(catalog, "rajčata", "ml")).toBeUndefined();
    expect(packageUnit(catalog, "vejce", "ks")).toBe("balení");
    expect(packageUnit(catalog, "fazole", "g")).toBeUndefined();
  });

  test("skips rejected links while building", () => {
    const catalog = buildUnits(
      [],
      [link("kg", 1, "g", 999), link("konzerva", 1, "g", 400), link("hrnek", 1, "šálek", 2)],
    );
    expect(measure(catalog, "x", "kg")).toEqual({ base: "g", scale: 1000 });
    expect(measure(catalog, "x", "konzerva")).toEqual({ base: "konzerva", scale: 1 });
    expect(unitNames(catalog)).toContain("šálek");
    expect(unitNames(catalog)).not.toContain("konzerva");
    expect(unitDetail(catalog, "hrnek")).toBe("hrnky · hrnků · 2 šálky");
  });
});

describe("determinism", () => {
  const links: readonly UnitLink[] = [
    link("hrnek", 1, "šálek", 2),
    link("šálek", 1, "lok", 4),
    link("konzervy", 1, "konzerva", 1),
    forItem("mouka", link("hrnek", 1, "g", 120)),
    forItem("mouka", link("konzerva", 1, "kg", 1)),
    forItem("mléko", link("l", 1, "g", 1030)),
    link("plechovka", 1, "konzerva", 1),
  ];
  const permutations = (list: readonly UnitLink[]): readonly (readonly UnitLink[])[] =>
    list.length <= 1
      ? [list]
      : Arr.flatMap(list, (first, i) =>
          Arr.map(permutations(Arr.remove(list, i)), (rest) => [first, ...rest]),
        );
  const units = [
    "hrnek",
    "šálek",
    "lok",
    "konzerva",
    "konzervy",
    "plechovka",
    "g",
    "kg",
    "ml",
    "l",
  ];
  const snapshot = (order: readonly UnitLink[]) => {
    const catalog = buildUnits([], order);
    return Arr.flatMap(["mouka", "mléko", "jiné"], (item) =>
      Arr.map(units, (unit) => {
        const { base, scale } = measure(catalog, item, unit);
        return `${item}/${unit}=${Number(scale.toPrecision(10))} ${base}`;
      }),
    );
  };

  test("gives the same measures for every order of consistent links", () => {
    const expected = snapshot(links);
    for (const order of permutations(links)) expect(snapshot(order)).toEqual(expected);
    expect(expected).toContain("mouka/lok=15 g");
    expect(expected).toContain("mouka/plechovka=1000 g");
    expect(expected).toContain("mléko/ml=1.03 g");
    expect(expected).toContain("jiné/hrnek=1 hrnek");
    expect(expected).toContain("jiné/plechovka=1 konzerva");
  });

  test("matches an independent path-product oracle for every unit pair", () => {
    const catalog = buildUnits([], links);
    const edges = Arr.filter(links, (l) => l.forItem === undefined || l.forItem === "mouka");
    const seededEdges = Arr.map(["mg", "kg"], (u) => ({
      from: u,
      to: "g",
      factor: u === "mg" ? 0.001 : 1000,
    }));
    const graph = [
      ...seededEdges,
      ...Arr.map(edges, (l) => ({ from: l.from, to: l.to, factor: l.toAmount / l.fromAmount })),
    ];
    const reach = (from: string): ReadonlyMap<string, number> => {
      const seen = new Map([[from, 1]]);
      const queue = [from];
      for (let unit = queue.shift(); unit !== undefined; unit = queue.shift()) {
        const here = seen.get(unit) ?? 1;
        for (const e of graph) {
          const next =
            e.from === unit
              ? ([e.to, here * e.factor] as const)
              : e.to === unit
                ? ([e.from, here / e.factor] as const)
                : undefined;
          if (next !== undefined && !seen.has(next[0])) {
            seen.set(next[0], next[1]);
            queue.push(next[0]);
          }
        }
      }
      return seen;
    };
    const names = ["hrnek", "šálek", "lok", "konzerva", "konzervy", "mg", "g", "kg"];
    for (const a of names) {
      const paths = reach(a);
      for (const b of names) {
        const expected = paths.get(b);
        const x = measure(catalog, "mouka", a);
        const y = measure(catalog, "mouka", b);
        const actual = x.base === y.base ? x.scale / y.scale : undefined;
        expect(actual?.toPrecision(9)).toEqual(expected?.toPrecision(9));
      }
    }
  });
});
