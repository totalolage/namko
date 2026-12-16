import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { setLocale } from "../../locale";
import type { Intent, Row } from "../core";
import { household, ids } from "../operations-fixture";
import {
  addIntent,
  draftFromParams,
  draftOf,
  editIntents,
  emptyDraft,
  moveIntent,
  pendingMatches,
  suggestions,
  withItemPhoto,
} from "./draft";
import { finishIntent, finishView, joinIntent } from "./finish";
import { findRow, listView, progress, rowAmount, rowDetail } from "./list-view";
import { customPurchase, packageDraft, packageTotal, purchaseOptions, tap, undo } from "./purchase";

const add = (name: string, amount: string, unit: string, catalog = new Map<string, string>()) => {
  const result = addIntent({
    draft: { name, amount, unit },
    catalog,
    id: ids(name),
    chosen: undefined,
  });
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const purchaseIds = ids("p");

const buyOf = (row: Row | undefined): Intent => {
  if (row === undefined) throw new Error("missing row");
  const action = tap(purchaseIds)(row);
  if (action.kind !== "buy") throw new Error("expected a direct purchase");
  return action.intent;
};

const names = (rows: readonly Row[]) => Arr.map(rows, (row) => row.name);

const must = <A>(value: A | undefined): A => {
  if (value === undefined) throw new Error("missing value");
  return value;
};

describe("item photos", () => {
  test("an added item names its queued photo and the list shows it by household item", () => {
    const home = household();
    for (const intent of withItemPhoto("p1")([add("Jogurt", "", "")])) home.send("f", intent);
    const row = must(home.list().rows[0]);
    expect(home.list().itemPhotos.get(row.item)).toBe("p1");
  });

  test("a photo-only edit keeps the quantity and a unit change carries it on the new row", () => {
    const home = household();
    home.send("f", add("Brambory", "1", "kg"));
    const potato = must(home.list().rows[0]);
    const initial = draftOf(potato);
    const changed = editIntents({ ...initial, amount: "5", photoBaseline: initial })(potato);
    if (!changed.ok) throw new Error(changed.error);
    expect(withItemPhoto("p1")(changed.value)).toEqual([
      { kind: "set", item: potato.item, unit: "kg", amount: 5, itemPhoto: "p1" },
    ]);
    const same = editIntents({ ...initial, photoBaseline: initial })(potato);
    if (!same.ok) throw new Error(same.error);
    const pictured = withItemPhoto("p2")(same.value);
    expect(pictured).toEqual([
      { kind: "set", item: potato.item, unit: "kg", amount: 1, itemPhoto: "p2", photoOnly: true },
    ]);
    for (const intent of pictured) home.send("f", intent);
    expect(home.list().rows[0]).toMatchObject({ amount: 1, unit: "kg" });
    expect(home.list().itemPhotos.get(potato.item)).toBe("p2");
    const units = editIntents({ name: "Brambory", amount: "3", unit: "ks" })(potato);
    if (!units.ok) throw new Error(units.error);
    expect(withItemPhoto("p3")(units.value)).toEqual([
      { kind: "remove", item: potato.item, unit: "kg" },
      { kind: "add", item: potato.item, name: "Brambory", unit: "ks", amount: 3, itemPhoto: "p3" },
    ]);
  });
});

describe("shared list (L0–L3, L7)", () => {
  test("starts empty, then new items appear at the bottom for both phones", () => {
    const home = household();
    expect(listView("f")(home.list()).empty).toBe(true);
    home.send("f", add("Chléb", "1", "ks"));
    home.send("o", add("Mléko", "3", "l"));
    const filip = listView("f")(home.list());
    expect(names(filip.outstanding)).toEqual(["Chléb", "Mléko"]);
    const milk = must(filip.next);
    expect(Option.getOrThrow(findRow(milk)(home.list().rows)).name).toBe("Mléko");
    expect(Option.isNone(findRow({ item: milk.item, unit: "kg" })(home.list().rows))).toBe(true);
    expect(filip.next?.name).toBe("Mléko");
    expect(listView("o")(home.list()).next?.name).toBe("Mléko");
  });

  test("a tick moves the row to the basket and keeps the next unchecked row at the bottom", () => {
    const home = household();
    home.send("f", add("Chléb", "1", "ks"));
    home.send("f", add("Vejce", "10", "ks"));
    home.send("f", add("Mléko", "3", "l"));
    home.send("o", buyOf(listView("o")(home.list()).next));
    const view = listView("f")(home.list());
    expect(view.next?.name).toBe("Vejce");
    expect(rowAmount(must(view.next))).toBe("10 ks");
    home.send("o", buyOf(listView("o")(home.list()).next));
    const after = listView("f")(home.list());
    expect(after.next?.name).toBe("Chléb");
    expect(after.basket).toHaveLength(2);
    expect(progress(after)).toBeCloseTo(2 / 3);
    expect(after.othersShopping).toBe(1);
    expect(after.joined).toBe(false);
  });

  test("a partial purchase leaves the remainder, undo restores it and a re-tick is fresh", () => {
    const home = household();
    home.send("f", add("Mléko", "3", "l"));
    const row = must(home.list().rows[0]);
    const options = purchaseOptions(ids("p"))(row);
    expect(options.planned?.title).toBe("3 l");
    const custom = customPurchase({
      row,
      draft: { count: "1", contents: "1", unit: "l", label: "" },
      id: ids("c"),
    });
    if (!custom.ok) throw new Error(custom.error);
    home.send("f", custom.value);
    const partial = listView("f")(home.list());
    expect(rowAmount(must(partial.next))).toBe("2 l");
    expect(rowDetail(partial.basket)(must(partial.next))).toBe("1 l v košíku");
    expect(partial.joined).toBe(true);
    home.send("f", undo(must(partial.basket[0])));
    expect(rowAmount(must(listView("f")(home.list()).next))).toBe("3 l");
    const again = buyOf(listView("f")(home.list()).next);
    expect(again).toMatchObject({ kind: "buy", amount: 3, unit: "l" });
    expect(again.kind === "buy" && again.purchase).not.toBe(custom.value.purchase);
  });

  test("one usual pack is shown and recorded on tap, competing sizes open the picker (L4)", () => {
    const home = household();
    home.send("f", add("Vejce", "8", "ks"));
    const first = must(home.list().rows[0]);
    const pack = customPurchase({
      row: first,
      draft: { count: "1", contents: "12", unit: "ks", label: "Plato" },
      id: ids("a"),
    });
    if (!pack.ok) throw new Error(pack.error);
    home.send("f", pack.value);
    home.send("f", finishIntent(false));
    home.send("f", add("Vejce", "8", "ks"));
    const row = must(listView("f")(home.list()).next);
    expect(rowDetail([])(row)).toBe("Obvykle Plato · 12 ks");
    expect(buyOf(row)).toMatchObject({ amount: 12, unit: "ks", label: "Plato" });
    const competing = { ...row, usual: [...row.usual, ...row.usual] };
    expect(tap(ids())(competing)).toEqual({ kind: "pick" });
    expect(rowDetail([])(competing)).toBe("Vybrat balení");
    expect(purchaseOptions(ids())(row).usual[0]?.title).toBe("Plato · 12 ks");
  });

  test("a name-only item can be bought without inventing a quantity", () => {
    const home = household();
    home.send("f", add("Jogurt", "", "ks"));
    const row = must(home.list().rows[0]);
    expect(row.amount).toBeNull();
    expect(row.unit).toBe("");
    expect(purchaseOptions(ids())(row).planned?.title).toBe("Bez množství");
    home.send("f", buyOf(row));
    expect(listView("f")(home.list()).everythingBought).toBe(true);
  });

  test("custom packages remember count and contents and validate the draft (L5)", () => {
    const row = {
      item: "milk",
      name: "Mléko",
      unit: "l",
      amount: 3,
      due: 3,
      done: false,
      usual: [],
      sizes: [],
    } satisfies Row;
    const older = {
      v: 1,
      id: "x",
      membership: "f",
      trip: 0,
      at: 1,
      kind: "buy",
      item: "milk",
      unit: "l",
      amount: 2,
      purchase: "p",
      label: "2 × 1 l",
    } as const;
    expect(packageDraft(older)(row)).toEqual({ count: "2", contents: "1", unit: "l", label: "" });
    expect(packageDraft(undefined)(row)).toEqual({
      count: "1",
      contents: "3",
      unit: "l",
      label: "",
    });
    const twelve = customPurchase({
      row,
      draft: { count: "12", contents: "1", unit: "l", label: "" },
      id: ids(),
    });
    expect(twelve).toMatchObject({ ok: true, value: { amount: 12, label: "12 × 1 l" } });
    expect(packageTotal({ count: "0", contents: "1", unit: "l", label: "" }).ok).toBe(false);
    expect(packageTotal({ count: "2", contents: "x", unit: "l", label: "" }).ok).toBe(false);
    expect(
      customPurchase({
        row,
        draft: { count: "1", contents: "", unit: "l", label: "Karton" },
        id: ids(),
      }),
    ).toMatchObject({ ok: true, value: { amount: null, unit: "", label: "Karton" } });
  });
});

describe("add and edit (L2, L3)", () => {
  test("suggests household items, reuses an exact match and keeps invalid drafts", () => {
    const catalog = new Map([
      ["milk", "Mléko"],
      ["bread", "Chléb"],
    ]);
    expect(suggestions("mle")(catalog)).toEqual([{ item: "milk", name: "Mléko" }]);
    expect(suggestions(" ")(catalog)).toEqual([]);
    const draft = draftFromParams({ name: ["mle", "x"], unit: "l" });
    expect(draft).toEqual({ name: "mle", amount: "", unit: "l" });
    expect(pendingMatches({ chosen: undefined, draft })(catalog)).toHaveLength(1);
    expect(pendingMatches({ chosen: "milk", draft })(catalog)).toEqual([]);
    expect(
      addIntent({
        draft: { name: "mléko", amount: "2", unit: "l" },
        catalog,
        id: ids(),
        chosen: undefined,
      }),
    ).toEqual({
      ok: true,
      value: { kind: "add", item: "milk", name: "mléko", amount: 2, unit: "l" },
    });
    expect(addIntent({ draft: emptyDraft, catalog, id: ids(), chosen: undefined }).ok).toBe(false);
    expect(
      addIntent({
        draft: { name: "Sýr", amount: "hodně", unit: "" },
        catalog,
        id: ids(),
        chosen: undefined,
      }).ok,
    ).toBe(false);
    expect(
      addIntent({
        draft: { name: Str.repeat(257)("x"), amount: "", unit: "" },
        catalog,
        id: ids(),
        chosen: undefined,
      }).ok,
    ).toBe(false);
    expect(
      addIntent({
        draft: { name: "Sýr", amount: "", unit: "g" },
        catalog,
        id: ids("n"),
        chosen: undefined,
      }),
    ).toEqual({
      ok: true,
      value: { kind: "add", item: "n-1", name: "Sýr", amount: null, unit: "" },
    });
  });

  test("adding an item already listed increases that need", () => {
    const home = household();
    home.send("f", add("Mléko", "1", "l"));
    home.send("f", add("Mléko", "2", "l", home.list().catalog));
    expect(home.list().rows).toHaveLength(1);
    expect(home.list().rows[0]?.amount).toBe(3);
  });

  test("edits amounts, changes units and moves rows for this trip only", () => {
    const home = household();
    home.send("f", add("Chléb", "1", "ks"));
    home.send("f", add("Brambory", "1", "kg"));
    home.send("f", add("Mléko", "3", "l"));
    const rows = home.list().rows;
    const potato = must(rows[1]);
    expect(draftOf(potato)).toEqual({ name: "Brambory", amount: "1", unit: "kg" });
    const set = editIntents({ name: "Brambory", amount: "1,5", unit: "kg" })(potato);
    if (!set.ok) throw new Error(set.error);
    expect(set.value).toEqual([{ kind: "set", item: potato.item, unit: "kg", amount: 1.5 }]);
    const units = editIntents({ name: "Brambory", amount: "3", unit: "ks" })(potato);
    expect(units.ok && Arr.map(units.value, (i) => i.kind)).toEqual(["remove", "add"]);
    expect(editIntents({ name: "", amount: "x", unit: "" })(potato).ok).toBe(false);
    const up = moveIntent({ rows, row: potato, direction: "up" });
    home.send("f", Option.getOrThrow(up));
    expect(names(home.list().rows)).toEqual(["Brambory", "Chléb", "Mléko"]);
    const down = moveIntent({
      rows: home.list().rows,
      row: must(home.list().rows[0]),
      direction: "down",
    });
    home.send("f", Option.getOrThrow(down));
    expect(names(home.list().rows)).toEqual(["Chléb", "Brambory", "Mléko"]);
    expect(
      Option.isNone(
        moveIntent({ rows: home.list().rows, row: must(home.list().rows[0]), direction: "up" }),
      ),
    ).toBe(true);
  });
});

describe("finish (F1, F2, F5, L8)", () => {
  test("editing alone does not make a shopper, joining does", () => {
    const home = household();
    home.send("f", add("Chléb", "1", "ks"));
    expect(finishView("f")(home.list()).mode).toBe("unavailable");
    home.send("f", joinIntent);
    expect(finishView("f")(home.list()).mode).toBe("solo");
  });

  test("shared shoppers finish separately and the last closes the trip with carryover", () => {
    const home = household();
    home.send("f", add("Chléb", "1", "ks"));
    home.send("f", add("Mléko", "3", "l"));
    home.send("o", joinIntent);
    home.send("f", buyOf(listView("f")(home.list()).next));
    expect(finishView("f")(home.list())).toMatchObject({ mode: "shared", others: 1 });
    expect(finishView("f")(home.list()).carry).toHaveLength(1);
    home.send("f", finishIntent(false));
    expect(finishView("f")(home.list()).mode).toBe("waiting");
    expect(listView("f")(home.list()).finished).toBe(true);
    home.send("o", finishIntent(false));
    const next = listView("f")(home.list());
    expect(home.list().trip).toBe(1);
    expect(names(next.outstanding)).toEqual(["Chléb"]);
    expect(next.basket).toHaveLength(0);
  });

  test("finish for everyone closes a shared trip from one phone", () => {
    const home = household();
    home.send("f", add("Chléb", "1", "ks"));
    home.send("o", joinIntent);
    home.send("f", joinIntent);
    home.send("f", finishIntent(true));
    expect(home.list().trip).toBe(1);
  });
});

describe("Ukrainian copy", () => {
  afterEach(() => setLocale("cs"));

  test("validation, row details and purchase choices follow the active language", () => {
    setLocale("uk");
    const catalog = new Map([["milk", "Mléko"]]);
    const error = (draft: { name: string; amount: string; unit: string }) => {
      const result = addIntent({ draft, catalog, id: ids(), chosen: undefined });
      return result.ok ? "" : result.error;
    };
    expect(error(emptyDraft)).toBe("Введіть назву товару.");
    expect(error({ name: Str.repeat(257)("x"), amount: "", unit: "" })).toBe("Назва задовга.");
    expect(error({ name: "Sýr", amount: "hodně", unit: "" })).toBe("Кількість має бути числом.");
    const row = {
      item: "milk",
      name: "Mléko",
      unit: "l",
      amount: 3,
      due: 3,
      done: false,
      usual: [
        {
          v: 1,
          id: "x",
          membership: "f",
          trip: 0,
          at: 1,
          kind: "buy",
          item: "milk",
          unit: "l",
          amount: 1,
          purchase: "p",
        },
      ],
      sizes: [],
    } satisfies Row;
    expect(rowDetail([])(row)).toBe("Зазвичай 1 l");
    expect(rowDetail([])({ ...row, usual: [...row.usual, ...row.usual] })).toBe("Вибрати упаковку");
    const options = purchaseOptions(ids())(row);
    expect(options.planned).toMatchObject({ title: "3 l", detail: "За списком" });
    expect(options.usual[0]?.detail).toBe("залишається 2 l");
    expect(purchaseOptions(ids())({ ...row, due: null }).planned?.title).toBe("Без кількості");
    expect(packageTotal({ count: "0", contents: "1", unit: "l", label: "" })).toEqual({
      ok: false,
      error: "Кількість має бути цілим числом.",
    });
    expect(packageTotal({ count: "1", contents: "x", unit: "l", label: "" })).toEqual({
      ok: false,
      error: "Вміст має бути числом.",
    });
  });

  test("household names stay as typed and basket progress is translated", () => {
    setLocale("uk");
    const home = household();
    home.send("f", add("Mléko", "3", "l"));
    const row = must(home.list().rows[0]);
    const custom = customPurchase({
      row,
      draft: { count: "1", contents: "1", unit: "l", label: "" },
      id: ids("c"),
    });
    if (!custom.ok) throw new Error(custom.error);
    home.send("f", custom.value);
    const view = listView("f")(home.list());
    expect(must(view.next).name).toBe("Mléko");
    expect(rowDetail(view.basket)(must(view.next))).toBe("1 l у кошику");
    setLocale("cs");
    expect(rowDetail(view.basket)(must(view.next))).toBe("1 l v košíku");
  });
});
