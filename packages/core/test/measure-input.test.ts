import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { projectAt } from "../src/list";
import type { Operation } from "../src/operations";
import { stockStops } from "../src/stock";
import { buildUnits, unitNames } from "../src/unit-catalog";
import {
  matchesUnitTerms,
  namedUnit,
  namedUnitIn,
  namedUnitOption,
  optionTerms,
  unitOptionsOf,
} from "../src/unit-lookup";

test("unit input resolves Czech forms and aliases without shadowing stored spellings", () => {
  const match = namedUnit(unitNames(buildUnits(["konzerva", "konzervy"], [])));
  expect(match("konzervy")).toBe("konzervy");
  expect(match(" KONZERV ")).toBe("konzerva");
  expect(match("gramů")).toBe("g");
  expect(match("lzice")).toBe("lžíce");
  expect(match("ČL")).toBe("lžička");
  expect(match("ks.")).toBe("ks");
  expect(match("KS.")).toBe("ks");
  expect(match("g.")).toBe("g");
  expect(match("PL.")).toBe("lžíce");
  expect(match(".")).toBeNull();
  expect(match("  ")).toBeNull();
  expect(match("pytel")).toBeNull();
});

test("ambiguous aliases cannot choose a conversion scale by catalog order", () => {
  const catalog = buildUnits([], [{ from: "číše", to: "číš", fromAmount: 1, toAmount: 2 }]);
  const options = unitOptionsOf(catalog);
  for (const order of [options, Arr.reverse(options)]) {
    const resolve = namedUnitOption(order);
    expect(resolve("číší")).toBeNull();
    expect(resolve("číše")).toBe("číše");
    expect(resolve("číš")).toBe("číš");
    expect(namedUnit(Arr.map(order, (option) => option.unit))("číší")).toBeNull();
    const matches = Arr.filter(order, (option) => matchesUnitTerms("číší")(optionTerms(option)));
    expect(matches).toHaveLength(2);
  }
});

test("selectable units collapse seeded aliases, 1 : 1 links, case/dot variants and known plurals", () => {
  const namesOf = (catalog: ReturnType<typeof buildUnits>) =>
    Arr.map(unitOptionsOf(catalog), (option) => option.unit);
  const historical = buildUnits(["konzervy", "ks."], []);
  expect(namesOf(historical)).toEqual([
    "balení",
    "dl",
    "g",
    "kg",
    "konzervy",
    "ks",
    "l",
    "lžíce",
    "lžička",
    "mg",
    "ml",
  ]);
  const noisy = buildUnits(
    [
      "ks.",
      "KS",
      "kus",
      "kusy",
      "G",
      "g.",
      "PL",
      "lžic",
      "konzerva",
      "konzervy",
      "konzerv",
      "Hrnek",
      "hrnek",
      "hrnek.",
      "sacek",
      "sáček",
    ],
    [],
  );
  expect(namesOf(noisy)).toEqual([
    "balení",
    "dl",
    "g",
    "hrnek",
    "kg",
    "konzerva",
    "ks",
    "l",
    "lžíce",
    "lžička",
    "mg",
    "ml",
    "sáček",
  ]);
  const linked = buildUnits(
    ["konzerva", "konz.", "hrnek", "šálek", "balení", "ks.", "konzervy"],
    [
      { from: "konzerva", to: "konz.", fromAmount: 1, toAmount: 1 },
      { from: "hrnek", to: "šálek", fromAmount: 1, toAmount: 2 },
      { from: "balení", to: "ks", fromAmount: 1, toAmount: 1, forItem: "eggs" },
      { from: "ks.", to: "balení", fromAmount: 1, toAmount: 2 },
      { from: "konzervy", to: "balení", fromAmount: 1, toAmount: 3 },
    ],
  );
  const options = unitOptionsOf(linked);
  const linkedNames = namesOf(linked);
  expect(linkedNames).toContain("konzerva");
  expect(linkedNames).not.toContain("konz.");
  expect(linkedNames).toContain("hrnek");
  expect(linkedNames).toContain("šálek");
  expect(linkedNames).toContain("balení");
  expect(linkedNames).toContain("ks.");
  expect(linkedNames).toContain("konzervy");
  expect(namedUnitOption(options)("konz.")).toBe("konzerva");
  expect(namedUnitIn(options)("konz.")).toBe("konzerva");
  const canOption = Option.getOrUndefined(Arr.findFirst(options, (o) => o.unit === "konzerva"));
  expect(canOption !== undefined && matchesUnitTerms("konz.")(optionTerms(canOption))).toBe(true);
});

test("historical item-scoped dotted links still replay without reopening satisfied rows", () => {
  const meta = { v: 1, membership: "m", trip: 0 } as const;
  const ops: Operation[] = [
    { ...meta, id: "1", at: 1, kind: "add", item: "eggs", name: "Vejce", amount: 6, unit: "ks." },
    {
      ...meta,
      id: "2",
      at: 2,
      kind: "link",
      from: "ks.",
      to: "ks",
      fromAmount: 1,
      toAmount: 1,
      forItem: "eggs",
    },
    {
      ...meta,
      id: "3",
      at: 3,
      kind: "buy",
      item: "eggs",
      amount: 6,
      unit: "ks",
      purchase: "p1",
    },
  ];
  const state = projectAt(10)(ops);
  expect(state.rows[0]).toMatchObject({ item: "eggs", due: 0, done: true });
  expect(Arr.map(unitOptionsOf(state.units), (o) => o.unit)).not.toContain("ks.");
});

test("stock input can represent partial quantities, including less than half a unit", () => {
  for (const unit of ["kg", "l", "konzerva", "lžička"]) {
    for (const amount of [0.125, 0.25, 0.5, 1, 2, 400]) {
      const stops = stockStops({ amount, unit });
      expect(stops).toBeGreaterThanOrEqual(4);
      expect(stops).toBeLessThanOrEqual(100);
      expect((amount / stops) * stops).toBeCloseTo(amount, 9);
    }
  }
});
