import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { knownPackSizes } from "../../../../../packages/core/src/pack-sizes";
import { unitNames } from "../../../../../packages/core/src/unit-catalog";
import { setLocale } from "../../locale";
import type { Intent, Row } from "../core";
import { household, ids } from "../operations-fixture";
import {
  addIntent,
  draftFromParams,
  draftOf,
  editIntents,
  emptyDraft,
  matchedItem,
  newItemDraft,
  pendingMatches,
  suggestions,
} from "./draft";
import { finishIntent, finishView, joinIntent } from "./finish";
import {
  arrivalOrder,
  basketAmount,
  findRow,
  listView,
  progress,
  progressCount,
  rowAmount,
} from "./list-view";
import {
  customPurchase,
  packageDraft,
  packageTotal,
  packDraft,
  packPurchase,
  purchaseButtonLabel,
  purchaseOptions,
  tap,
  undo,
} from "./purchase";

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
  const intent = tap(purchaseIds)(row);
  if (intent === undefined) throw new Error("row requires a purchase size");
  return intent;
};

const names = (rows: readonly Row[]) => Arr.map(rows, (row) => row.name);

const must = <A>(value: A | undefined): A => {
  if (value === undefined) throw new Error("missing value");
  return value;
};

describe("item photos", () => {
  test("the preview and save resolve Tuňák to the same household item without a stored photo", () => {
    const catalog = new Map([["tuna", "Tuňák"]]);
    const draft = { name: " tunak ", amount: "3", unit: "" };
    const item = matchedItem({ catalog, chosen: undefined, name: draft.name });
    expect(item).toBe("tuna");
    expect(addIntent({ draft, catalog, chosen: undefined, id: () => "new" })).toMatchObject({
      ok: true,
      value: { item },
    });
    expect(matchedItem({ catalog, chosen: "other", name: draft.name })).toBe("other");
    expect(matchedItem({ catalog, chosen: undefined, name: "" })).toBeUndefined();
  });
  test("an unchanged edit sends no duplicate intent while changed edits keep unit and amount rules", () => {
    const home = household();
    home.send("f", add("Brambory", "1", "kg"));
    const potato = must(home.list().rows[0]);
    const initial = draftOf(potato);
    const changed = editIntents({ ...initial, amount: "5", baseline: initial })(potato);
    if (!changed.ok) throw new Error(changed.error);
    expect(changed.value).toEqual([{ kind: "set", item: potato.item, unit: "kg", amount: 5 }]);
    const same = editIntents({ ...initial, baseline: initial })(potato);
    expect(same).toEqual({ ok: true, value: [] });
    const units = editIntents({ name: "Brambory", amount: "3", unit: "ks" })(potato);
    if (!units.ok) throw new Error(units.error);
    expect(units.value).toEqual([
      { kind: "remove", item: potato.item, unit: "kg" },
      { kind: "add", item: potato.item, name: "Brambory", unit: "ks", amount: 3 },
    ]);
  });
});

describe("item editor (L3)", () => {
  const milk = (): Row => {
    const home = household();
    home.send("f", add("Mléko", "3", "l"));
    return must(home.list().rows[0]);
  };

  test("a rename alone names the household item without touching this trip's amount", () => {
    const row = milk();
    const renamed = editIntents({ ...draftOf(row), name: "  Mléko polotučné " })(row);
    expect(renamed).toEqual({
      ok: true,
      value: [
        {
          kind: "set",
          item: row.item,
          unit: "l",
          amount: 3,
          name: "Mléko polotučné",
          photoOnly: true,
        },
      ],
    });
  });

  test("an open editor preserves concurrent changes to untouched fields", () => {
    const row = milk();
    const baseline = draftOf(row);
    const resize = editIntents({ ...baseline, amount: "5", baseline })({ ...row, name: "Kefír" });
    expect(resize.ok && resize.value).toEqual([
      { kind: "set", item: row.item, unit: "l", amount: 5 },
    ]);
    const rename = editIntents({ ...baseline, name: "Kefír", baseline })({ ...row, amount: 5 });
    expect(rename.ok && rename.value[0]).toMatchObject({
      kind: "set",
      name: "Kefír",
      photoOnly: true,
    });
  });

  test("a rename with a new amount sets both, and an untouched name sends none", () => {
    const row = milk();
    expect(editIntents({ name: "Kefír", amount: "2", unit: "l" })(row)).toEqual({
      ok: true,
      value: [{ kind: "set", item: row.item, unit: "l", amount: 2, name: "Kefír" }],
    });
    expect(editIntents({ name: " Mléko ", amount: "2", unit: "l" })(row)).toEqual({
      ok: true,
      value: [{ kind: "set", item: row.item, unit: "l", amount: 2 }],
    });
  });

  test("a rename with a new unit replaces the row and renames the item on its own", () => {
    const row = milk();
    const changed = editIntents({ name: "Kefír", amount: "6", unit: "ks" })(row);
    expect(changed).toEqual({
      ok: true,
      value: [
        { kind: "remove", item: row.item, unit: "l" },
        { kind: "add", item: row.item, name: "Kefír", unit: "ks", amount: 6 },
        { kind: "set", item: row.item, unit: "ks", amount: 6, name: "Kefír", photoOnly: true },
      ],
    });
  });

  test("a rename leaves the photo untouched", () => {
    const row = milk();
    const initial = draftOf(row);
    const pictured = editIntents({ ...initial, name: "Kefír", baseline: initial })(row);
    if (!pictured.ok) throw new Error(pictured.error);
    expect(pictured.value).toEqual([
      {
        kind: "set",
        item: row.item,
        unit: "l",
        amount: 3,
        name: "Kefír",
        photoOnly: true,
      },
    ]);
  });

  test("an empty or overlong name keeps the draft unsaved", () => {
    const row = milk();
    expect(editIntents({ ...draftOf(row), name: "  " })(row)).toEqual({
      ok: false,
      error: "Zadejte název položky.",
    });
    expect(editIntents({ ...draftOf(row), name: Str.repeat(257)("x") })(row).ok).toBe(false);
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
    // Pieces drop their unit on shopping rows.
    expect(rowAmount(must(view.next))).toBe("10");
    home.send("o", buyOf(listView("o")(home.list()).next));
    const after = listView("f")(home.list());
    expect(after.next?.name).toBe("Chléb");
    expect(after.basket).toHaveLength(2);
    expect(progress(after)).toBeCloseTo(2 / 3);
    expect(progressCount(after)).toBe("2/3");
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
    expect(partial.joined).toBe(true);
    home.send("f", undo(must(partial.basket[0])));
    expect(rowAmount(must(listView("f")(home.list()).next))).toBe("3 l");
    const again = buyOf(listView("f")(home.list()).next);
    expect(again).toMatchObject({ kind: "buy", amount: 3, unit: "l" });
    expect(again.kind === "buy" && again.purchase).not.toBe(custom.value.purchase);
  });

  test("tap always records the listed outstanding amount while picker offers usual sizes (L4)", () => {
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
    expect(buyOf(row)).toMatchObject({ amount: 8, unit: "ks" });
    const competing = { ...row, usual: [...row.usual, ...row.usual] };
    expect(tap(ids("t"))(competing)).toEqual({
      kind: "buy",
      item: row.item,
      amount: 8,
      unit: "ks",
      purchase: "t-1",
    });
    expect(purchaseOptions(ids())(row).usual[0]).toMatchObject({
      title: "12 ks",
      detail: "Plato",
    });
  });

  test("a name-only item requires specifying a bought quantity and completes once bought", () => {
    const home = household();
    home.send("f", add("Jogurt", "", "ks"));
    const row = must(home.list().rows[0]);
    expect(row.amount).toBeNull();
    expect(row.unit).toBe("");
    expect(tap(ids())(row)).toBeUndefined();
    expect(purchaseOptions(ids())(row).planned).toBeUndefined();
    const bought = customPurchase({
      row,
      draft: { count: "1", contents: "150", unit: "g", label: "" },
      id: ids("j"),
    });
    if (!bought.ok) throw new Error(bought.error);
    home.send("f", bought.value);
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
    ).toEqual({ ok: false, error: "Zadejte obsah balení." });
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
    // A new item starts as one piece; a re-added unmeasured purchase stays unmeasured.
    expect(draftFromParams({})).toEqual({ name: "", amount: "1", unit: "ks" });
    expect(draftFromParams({ name: "Rohlík" })).toEqual({ ...newItemDraft, name: "Rohlík" });
    expect(draftFromParams({ name: "Sůl", amount: "", unit: "" })).toEqual({
      name: "Sůl",
      amount: "",
      unit: "",
    });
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

  test("adding or editing shopping units resolves dotted and cased spellings to canonical units", () => {
    const units = ["g", "ks", "l"];
    expect(
      addIntent({
        draft: { name: "Vejce", amount: "6", unit: "ks." },
        catalog: new Map(),
        id: ids(),
        chosen: undefined,
        units,
      }),
    ).toEqual({
      ok: true,
      value: { kind: "add", item: "id-1", name: "Vejce", amount: 6, unit: "ks" },
    });
    const row = {
      item: "eggs",
      name: "Vejce",
      amount: 6,
      unit: "ks.",
      due: 6,
      done: false,
      usual: [],
      sizes: [],
    };
    expect(editIntents({ name: "Vejce", amount: "10", unit: "ks.", units })(row)).toEqual({
      ok: true,
      value: [{ kind: "set", item: "eggs", unit: "ks.", amount: 10 }],
    });
    expect(editIntents({ name: "Vejce", amount: "10", unit: "KS.", units })(row)).toEqual({
      ok: true,
      value: [
        { kind: "remove", item: "eggs", unit: "ks." },
        { kind: "add", item: "eggs", name: "Vejce", unit: "ks", amount: 10 },
      ],
    });
  });

  test("edits amounts and changes units for this trip only", () => {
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
  });

  test("resolves typed unit aliases and preserves new terms in the household catalog", () => {
    const home = household();
    const known = unitNames(home.list().units);
    const added = addIntent({
      draft: { name: "Olej", amount: "2", unit: " LZICE " },
      catalog: home.list().catalog,
      id: ids("oil"),
      chosen: undefined,
      units: known,
    });
    expect(added).toEqual({
      ok: true,
      value: { kind: "add", item: "oil-1", name: "Olej", amount: 2, unit: "lžíce" },
    });
    if (!added.ok) throw new Error(added.error);
    home.send("f", added.value);

    const custom = addIntent({
      draft: { name: "Bobkový list", amount: "1", unit: " balení " },
      catalog: home.list().catalog,
      id: ids("bay"),
      chosen: undefined,
      units: known,
    });
    expect(custom).toEqual({
      ok: true,
      value: { kind: "add", item: "bay-1", name: "Bobkový list", amount: 1, unit: "balení" },
    });
    if (!custom.ok) throw new Error(custom.error);
    home.send("f", custom.value);
    expect(unitNames(home.list().units)).toContain("balení");

    const oil = must(home.list().rows[0]);
    const edited = editIntents({
      ...draftOf(oil),
      unit: "PL",
      baseline: draftOf(oil),
      units: unitNames(home.list().units),
    })(oil);
    expect(edited).toEqual({ ok: true, value: [] });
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
      usual: [{ unit: "l", amount: 1 }],
      sizes: [],
    } satisfies Row;
    const options = purchaseOptions(ids())(row);
    expect(options.planned).toMatchObject({ title: "3 l", detail: "За списком" });
    expect(options.usual[0]).toMatchObject({ title: "1 l", detail: "" });
    expect(purchaseOptions(ids())({ ...row, due: null }).planned).toBeUndefined();
    expect(packageTotal({ count: "0", contents: "1", unit: "l", label: "" })).toEqual({
      ok: false,
      error: "Кількість має бути цілим числом.",
    });
    expect(packageTotal({ count: "1", contents: "x", unit: "l", label: "" })).toEqual({
      ok: false,
      error: "Вміст має бути числом.",
    });
  });

  test("household names stay as typed and purchase button copy is translated", () => {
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
    expect(purchaseButtonLabel({ count: "12", contents: "1", unit: "l", label: "" })).toBe(
      "У кошик · 12 l",
    );
    setLocale("cs");
    expect(purchaseButtonLabel({ count: "12", contents: "1", unit: "l", label: "" })).toBe(
      "Do košíku · 12 l",
    );
  });
});

describe("pieces and packs on the shopping list", () => {
  test("a default piece ticks at once, hides its unit and a legacy unmeasured need stays unmeasured", () => {
    const home = household();
    home.send("f", add("Sůl", "", ""));
    home.send("f", add("Vejce", "10", "ks"));
    home.send("f", add("Rohlík", newItemDraft.amount, newItemDraft.unit));
    const rows = home.list().rows;
    const row = (name: string) =>
      must(Arr.findFirst(rows, (r) => r.name === name).pipe(Option.getOrUndefined));
    expect(rowAmount(row("Rohlík"))).toBe("");
    expect(rowAmount(row("Vejce"))).toBe("10");
    expect(rowAmount(row("Sůl"))).toBe("");
    expect(row("Sůl")).toMatchObject({ amount: null, due: null, unit: "" });
    expect(draftOf(row("Sůl"))).toEqual({ name: "Sůl", amount: "", unit: "" });
    expect(
      editIntents({ ...draftOf(row("Sůl")), baseline: draftOf(row("Sůl")) })(row("Sůl")),
    ).toEqual({
      ok: true,
      value: [],
    });
    expect(tap(purchaseIds)(row("Sůl"))).toBeUndefined();
    home.send("f", buyOf(row("Rohlík")));
    home.send("f", buyOf(row("Vejce")));
    const view = listView("f")(home.list());
    expect(names(view.outstanding)).toEqual(["Sůl"]);
    expect(Arr.map(view.basket, basketAmount)).toEqual(["10", ""]);
    // A partly bought piece row keeps counting without the unit.
    home.send("f", add("Vejce", "3", "ks"));
    expect(rowAmount(must(listView("f")(home.list()).next))).toBe("3");
  });

  test("a pack need asks first, records the count with an optional size and undoes cleanly", () => {
    const home = household();
    home.send("f", add("Mouka", "2", "balení"));
    home.send("f", add("Mléko", "3", "l"));
    const flour = () =>
      must(Arr.findFirst(home.list().rows, (r) => r.name === "Mouka").pipe(Option.getOrUndefined));
    expect(rowAmount(flour())).toBe("2 balení");
    expect(tap(purchaseIds)(flour())).toBeUndefined();
    expect(knownPackSizes(home.list().purchases, flour().item)).toEqual([]);
    const draft = packDraft([])(flour());
    expect(draft).toEqual({ count: "2", contents: "", unit: "" });
    const sized = packPurchase({
      row: flour(),
      draft: { count: "1", contents: "0,5", unit: "kg" },
      sized: true,
      id: purchaseIds,
    });
    if (!sized.ok) throw new Error(sized.error);
    expect(sized.value).toMatchObject({
      kind: "buy",
      amount: 1,
      unit: "balení",
      pack: { amount: 0.5, unit: "kg" },
    });
    home.send("f", sized.value);
    expect(flour()).toMatchObject({ due: 1, done: false });
    expect(Arr.map(listView("f")(home.list()).basket, basketAmount)).toEqual(["1 × 0,5 kg"]);
    const known = knownPackSizes(home.list().purchases, flour().item);
    expect(known).toEqual([{ amount: 0.5, unit: "kg" }]);
    expect(packDraft(known)(flour())).toEqual({ count: "1", contents: "0,5", unit: "kg" });
    const skipped = packPurchase({
      row: flour(),
      draft: packDraft(known)(flour()),
      sized: false,
      id: purchaseIds,
    });
    if (!skipped.ok) throw new Error(skipped.error);
    expect(skipped.value).not.toHaveProperty("pack");
    home.send("f", skipped.value);
    expect(flour().done).toBe(true);
    expect(Arr.map(listView("f")(home.list()).basket, basketAmount)).toEqual([
      "1 balení",
      "1 × 0,5 kg",
    ]);
    // Measured rows beside it still tick with one tap.
    expect(buyOf(listView("f")(home.list()).next)).toMatchObject({ amount: 3, unit: "l" });
    home.send("f", undo(sized.value));
    expect(flour()).toMatchObject({ due: 1, done: false });
    expect(knownPackSizes(home.list().purchases, flour().item)).toEqual([]);
  });
});

test("purchases stay where they were shown and later arrivals join at the top", () => {
  const opened = arrivalOrder([])(["c", "a"]);
  expect(opened).toEqual(["c", "a"]);
  expect(arrivalOrder(opened)(["c", "a"])).toBe(opened);
  // "b" was bought between the others on a device that was offline.
  const late = arrivalOrder(opened)(["c", "b", "a"]);
  expect(late).toEqual(["b", "c", "a"]);
  expect(arrivalOrder(late)(["b", "a"])).toEqual(["b", "a"]);
  // A new trip starts over.
  expect(arrivalOrder(late)(["e", "d"])).toEqual(["e", "d"]);
});
