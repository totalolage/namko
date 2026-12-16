import { expect, test } from "bun:test";
import { household } from "../operations-fixture";
import { removeIntent } from "./draft";
import { canRestore, restoreIntent, showRemoval, withoutRemoval } from "./removal";

function removed(amount: number | null) {
  const home = household();
  home.send("f", {
    kind: "add",
    name: "Milk",
    item: "milk",
    amount,
    unit: "l",
    itemPhoto: "photo",
  });
  if (amount !== null)
    home.send("f", { kind: "buy", item: "milk", amount: 1, unit: "l", purchase: "one" });
  const [row] = home.list().rows;
  if (row === undefined) throw new Error("Missing need");
  const entry = { row, trip: home.list().trip, membership: "f" };
  home.send("f", removeIntent(row));
  return { home, entry };
}

test.each([null, 3])("undo restores the last row, photo and partial purchase for %p", (amount) => {
  const { home, entry } = removed(amount);
  expect(home.list().rows).toEqual([]);
  expect(canRestore({ membership: "f", list: home.list() })(entry)).toBe(true);
  home.send("f", restoreIntent(entry.row));
  expect(home.list().rows).toEqual([entry.row]);
  expect(home.list().itemPhotos.get("milk")).toBe("photo");
});

test("undo expires across membership and trip changes or a replacement in equivalent units", () => {
  const { home, entry } = removed(3);
  const list = home.list();
  expect(canRestore({ membership: "g", list })(entry)).toBe(false);
  expect(canRestore({ membership: "f", list: { ...list, trip: list.trip + 1 } })(entry)).toBe(
    false,
  );
  home.send("g", { kind: "add", name: "Milk", item: "milk", amount: 250, unit: "ml" });
  expect(canRestore({ membership: "f", list: home.list() })(entry)).toBe(false);
});

test("rapid removals expire independently and an old timer cannot dismiss a new removal", () => {
  const { entry } = removed(null);
  const other = { ...entry, row: { ...entry.row, item: "bread" } };
  const again = { ...entry };
  const both = showRemoval(other)([entry]);
  expect(withoutRemoval(entry)(both)).toEqual([other]);
  expect(withoutRemoval(entry)(showRemoval(again)(both))).toEqual([other, again]);
});

test("undo respects package links only for the item they describe", () => {
  const { home, entry } = removed(3);
  const link = { kind: "link", from: "karton", fromAmount: 1, to: "ml", toAmount: 1000 } as const;
  home.send("g", { kind: "add", name: "Milk", item: "milk", amount: 1, unit: "karton" });
  home.send("g", { ...link, forItem: "juice" });
  expect(canRestore({ membership: "f", list: home.list() })(entry)).toBe(true);
  home.send("g", { ...link, forItem: "milk" });
  expect(canRestore({ membership: "f", list: home.list() })(entry)).toBe(false);
});
