import { expect, test } from "bun:test";
import * as Option from "effect/Option";
import { household } from "../operations-fixture";
import { batchIngredients, cookIntent, cookingQueue, dismissIntent, findBatch } from "./cooking";

test("closed batches move to cooking, stay independent and flag missing ingredients (C0–C2)", () => {
  const home = household();
  home.send("f", {
    kind: "recipe",
    recipe: "r",
    base: "",
    name: "Boršč",
    ingredients: [
      { item: "potato", name: "Brambory", unit: "g", amount: 500 },
      { item: "butter", name: "Máslo", unit: "g", amount: 50 },
    ],
  });
  home.send("f", { kind: "plan", recipe: "r", batch: "b1", multiplier: 1 });
  home.send("f", { kind: "plan", recipe: "r", batch: "b2", multiplier: 0.5 });
  home.send("f", { kind: "add", item: "butter", name: "Máslo", unit: "g", amount: 50 });
  home.send("f", { kind: "join" });
  expect(cookingQueue(home.list())).toEqual([]);
  home.send("f", { kind: "finish", everyone: false });
  const queue = cookingQueue(home.list());
  expect(queue).toHaveLength(2);
  expect(queue[0]?.missing).toEqual([{ item: "butter", name: "Máslo" }]);
  const half = Option.getOrThrow(findBatch("b2")(home.list()));
  expect(batchIngredients(half.batch)(home.list())).toMatchObject([
    { amount: 250 },
    { amount: 25 },
  ]);
  home.send("f", dismissIntent(half.batch)("butter"));
  expect(Option.getOrThrow(findBatch("b2")(home.list())).missing).toEqual([]);
  home.send("f", cookIntent(half.batch));
  expect(cookingQueue(home.list())).toHaveLength(1);
  expect(Option.isNone(findBatch("b2")(home.list()))).toBe(true);
  expect(batchIngredients({ ...half.batch, recipe: "gone" })(home.list())).toEqual([]);
});
