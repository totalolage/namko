import { expect, test } from "bun:test";
import { household } from "../operations-fixture";
import { removeIntent } from "./draft";
import { canRestore, restoreIntent } from "./removal";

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
