import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { setLocale } from "../../locale";
import { household } from "../operations-fixture";
import {
  changeSheet,
  editItemName,
  editSheetDraft,
  freshNameMessage,
  ingredientSuggestions,
  nameSuggestions,
  pantryItemIntents,
  type SheetChange,
} from "./new-ingredient";

afterEach(() => setLocale("cs"));

describe("ingredient search", () => {
  test("offers household names first by exactness without an add-new option", () => {
    const catalog = new Map<string, string>(
      Arr.map(Arr.range(1, 6), (n) => [String(n), `Mléko ${n}`] as const),
    );
    catalog.set("milk", "Mléko");
    const search = (query: string) => ingredientSuggestions({ query, catalog });
    expect(search(" ")).toHaveLength(5);
    const exact = search(" MLEKO ");
    expect(exact[0]).toEqual({ item: "milk", name: "Mléko" });
    expect(search("eko 2")).toEqual([{ item: "2", name: "Mléko 2" }]);
    expect(search(" Sůl ")).toEqual([]);
  });

  test("new names typed on other rows are suggested once and skip catalog duplicates", () => {
    const catalog = new Map([["milk", "Mléko"]]);
    expect(
      ingredientSuggestions({
        query: "kopr",
        catalog,
        draftNames: ["  Kopr ", "KOPR", "mléko", " "],
      }),
    ).toEqual([{ item: undefined, name: "Kopr" }]);
    expect(
      ingredientSuggestions({
        query: "mle",
        catalog,
        draftNames: ["Mléko", "Mléčná směs"],
      }),
    ).toEqual([
      { item: undefined, name: "Mléčná směs" },
      { item: "milk", name: "Mléko" },
    ]);
  });

  test("matches translated item aliases and skips draft names duplicating an alias", () => {
    const catalog = new Map([["milk", "Mléko"]]);
    const aliases = new Map<string, readonly string[]>([["milk", ["Молоко"]]]);
    expect(
      ingredientSuggestions({
        query: "моло",
        catalog,
        aliases,
        draftNames: ["Молоко", "Молочна каша"],
      }),
    ).toEqual([
      { item: "milk", name: "Mléko" },
      { item: undefined, name: "Молочна каша" },
    ]);
  });
});

describe("item name messages", () => {
  const catalog = new Map([["milk", "Mléko"]]);
  const check = editItemName({ item: "other", catalog });

  test("every refusal explains itself in both languages", () => {
    const refusals = [check(""), check(Str.repeat(257)("x")), check("mleko")];
    expect(freshNameMessage(check("Petržel"))).toBe("");
    expect(Arr.map(refusals, freshNameMessage)).toEqual([
      "Zadejte název suroviny.",
      "Název může mít nejvýš 256 znaků.",
      "„Mléko“ už v domácnosti je.",
    ]);
    setLocale("uk");
    expect(Arr.map(refusals, freshNameMessage)).toEqual([
      "Введіть назву інгредієнта.",
      "Назва може мати щонайбільше 256 символів.",
      "«Mléko» вже є в домівці.",
    ]);
  });
});

describe("name suggestions", () => {
  test("each match chooses itself, draft items say they are new and no add button appears", () => {
    const picked: Array<string | undefined> = [];
    const options = nameSuggestions({
      matches: [
        { item: "milk", name: "Mléko" },
        { item: undefined, name: "Mléčná směs" },
      ],
      choose: (match) => picked.push(match.item ?? `draft:${match.name}`),
    });
    expect(
      Arr.map(options, ({ key, title, detail, add }) => ({ key, title, detail, add })),
    ).toEqual([
      { key: "milk", title: "Mléko", detail: "", add: undefined },
      { key: "\u0000mlecna smes", title: "Mléčná směs", detail: "Nová", add: undefined },
    ]);
    for (const option of options) option.onPress();
    expect(picked).toEqual(["milk", "draft:Mléčná směs"]);
    const none = nameSuggestions({ matches: [], choose: () => 0 });
    expect(none).toEqual([]);
  });
});

describe("pantry sheet draft changes", () => {
  const photo = { bytes: new Uint8Array([1]), type: "image/png" };
  const baseline = { name: "petržel" };
  const apply = (changes: readonly SheetChange[]) =>
    Arr.reduce(changes, editSheetDraft(baseline), (draft, change) => changeSheet(change)(draft));

  test("keeps the name locked while a photo is being made", () => {
    const busy = apply([{ kind: "busy", busy: true }]);
    expect(changeSheet({ kind: "busy", busy: true })(busy)).toBe(busy);
    expect(changeSheet({ kind: "name", name: "Celer" })(busy).name).toBe("petržel");
    const done = apply([
      { kind: "busy", busy: true },
      { kind: "photo", photo },
      { kind: "busy", busy: false },
      { kind: "name", name: "Petržel kořen" },
    ]);
    expect(done).toMatchObject({ name: "Petržel kořen", photo, busy: false });
    expect(changeSheet({ kind: "error", error: "x" })(done).error).toBe("x");
  });
});

describe("pantry item editor", () => {
  const catalog = new Map([
    ["potato", "Brambory"],
    ["milk", "Mléko"],
  ]);
  const baseline = { name: "Brambory" };
  const context = { item: "potato", baseline, catalog };
  const apply = (changes: readonly SheetChange[]) =>
    Arr.reduce(changes, editSheetDraft(baseline), (draft, change) => changeSheet(change)(draft));

  test("allows keeping or recasing the item's own name while refusing another item's name", () => {
    const check = editItemName({ item: "potato", catalog });
    expect(check("Brambory")).toEqual({ kind: "ok", name: "Brambory" });
    expect(check("  brambory  ")).toEqual({ kind: "ok", name: "brambory" });
    expect(check("Brambory rané")).toEqual({ kind: "ok", name: "Brambory rané" });
    expect(check("mleko")).toEqual({ kind: "existing", item: "milk", name: "Mléko" });
    expect(check("   ")).toEqual({ kind: "empty" });
  });

  test("emits no intents when nothing changed, and only changed metadata fields when saved", () => {
    expect(pantryItemIntents(context)(editSheetDraft(baseline))).toEqual({ ok: true, value: [] });
    expect(pantryItemIntents(context)(apply([{ kind: "name", name: " Brambory " }]))).toEqual({
      ok: true,
      value: [],
    });

    expect(pantryItemIntents(context)(apply([{ kind: "name", name: "Brambory rané" }]))).toEqual({
      ok: true,
      value: [
        {
          kind: "set",
          item: "potato",
          unit: "",
          amount: null,
          photoOnly: true,
          name: "Brambory rané",
        },
      ],
    });
  });

  test("renames a household item and updates projection across recipes and shopping rows", () => {
    const home = household();
    home.send("f", {
      kind: "recipe",
      recipe: "r1",
      base: "",
      name: "Bramboráky",
      ingredients: [
        {
          item: "potato",
          name: "Brambory",
          amount: 4,
          unit: "ks",
          itemPhoto: "img-1",
        },
      ],
    });
    home.send("f", { kind: "add", item: "potato", name: "Brambory", amount: 6, unit: "ks" });

    const edited = apply([{ kind: "name", name: "Brambory rané" }]);
    const saved = pantryItemIntents({
      item: "potato",
      baseline,
      catalog: home.list().catalog,
    })(edited);
    expect(saved).toEqual({
      ok: true,
      value: [
        {
          kind: "set",
          item: "potato",
          unit: "",
          amount: null,
          photoOnly: true,
          name: "Brambory rané",
        },
      ],
    });
    if (!saved.ok) throw new Error(saved.error);
    home.send("f", {
      kind: "set",
      item: "potato",
      unit: "",
      amount: null,
      photoOnly: true,
      itemPhoto: "img-2",
    });
    for (const intent of saved.value) home.send("f", intent);

    expect(home.list().catalog.get("potato")).toBe("Brambory rané");
    expect(home.list().itemPhotos.get("potato")).toBe("img-2");
    expect(home.list().recipes[0]?.ingredients[0]).toMatchObject({
      name: "Brambory rané",
      amount: 4,
      unit: "ks",
    });
    expect(home.list().rows[0]).toMatchObject({ name: "Brambory rané", amount: 6, due: 6 });
  });

  test("refuses saving while photo is busy or on duplicate/blank names", () => {
    const refusal = (changes: readonly SheetChange[]) => {
      const result = pantryItemIntents(context)(apply(changes));
      return result.ok ? "" : result.error;
    };
    expect(refusal([{ kind: "busy", busy: true }])).toBe("Počkejte, než bude fotka hotová.");
    expect(refusal([{ kind: "name", name: "MLEKO" }])).toBe("„Mléko“ už v domácnosti je.");
    expect(refusal([{ kind: "name", name: "  " }])).toBe("Zadejte název suroviny.");
    setLocale("uk");
    expect(refusal([{ kind: "busy", busy: true }])).toBe("Зачекайте, доки фото буде готове.");
  });
});
