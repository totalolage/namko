import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import { household } from "../operations-fixture";
import { listView, moveIntent } from "./list-view";

test("a drop can cross basket rows without changing who is shopping or what was bought", () => {
  const home = household();
  for (const item of ["a", "b", "c", "d"])
    home.send("f", { kind: "add", name: item, item, unit: "ks", amount: 1 });
  home.send("s", { kind: "buy", item: "b", purchase: "b1", unit: "ks", amount: 1 });
  const rows = home.list().rows;
  const [a, b] = rows;
  if (a === undefined || b === undefined) throw new Error("Missing rows");
  expect(moveIntent({ rows, row: a, to: 0 })).toBeUndefined();
  expect(moveIntent({ rows, row: b, to: 0 })).toBeUndefined();
  expect(moveIntent({ rows, row: a, to: 3 })).toBeUndefined();
  const down = moveIntent({ rows, row: a, to: 2 });
  if (down === undefined) throw new Error("Expected a move");
  home.send("f", down);
  const moved = home.list();
  const view = listView("f")(moved);
  expect(Arr.map(view.outstanding, (r) => r.item)).toEqual(["c", "d", "a"]);
  expect(moved.activeShoppers).toEqual(["s"]);
  expect(view.basket).toEqual([expect.objectContaining({ purchase: "b1" })]);
  const up = moveIntent({ rows: moved.rows, row: a, to: 0 });
  if (up === undefined) throw new Error("Expected a move");
  home.send("f", up);
  expect(Arr.map(listView("f")(home.list()).outstanding, (r) => r.item)).toEqual(["a", "c", "d"]);
});
