import { expect, test } from "bun:test";
import { stockStops } from "../src/stock";
import { buildUnits, unitNames } from "../src/unit-catalog";
import { namedUnit } from "../src/unit-lookup";

test("unit input resolves Czech forms and aliases without shadowing stored spellings", () => {
  const match = namedUnit(unitNames(buildUnits(["konzerva", "konzervy"], [])));
  expect(match("konzervy")).toBe("konzervy");
  expect(match(" KONZERV ")).toBe("konzerva");
  expect(match("gramů")).toBe("g");
  expect(match("lzice")).toBe("lžíce");
  expect(match("ČL")).toBe("lžička");
  expect(match("  ")).toBeNull();
  expect(match("pytel")).toBeNull();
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
