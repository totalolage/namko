import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { setLocale } from "../../locale";
import { household } from "../operations-fixture";
import {
  changeSheet,
  editItemName,
  editSheetDraft,
  freshName,
  freshNameMessage,
  ingredientSuggestions,
  nameSuggestions,
  pantryItemIntents,
  type SheetChange,
  sheetDraft,
  sheetItem,
} from "./new-ingredient";

afterEach(() => setLocale("cs"));

const kopr = { item: "new-1", name: "Kopr", photo: undefined };

describe("ingredient search", () => {
  test("offers household names first by exactness and creates only an unknown name", () => {
    const catalog = new Map<string, string>(
      Arr.map(Arr.range(1, 6), (n) => [String(n), `Mléko ${n}`] as const),
    );
    catalog.set("milk", "Mléko");
    const search = (query: string) => ingredientSuggestions({ query, catalog, fresh: [] });
    expect(search(" ").matches).toHaveLength(5);
    expect(search(" ").create).toBeUndefined();
    const exact = search(" MLEKO ");
    expect(exact.matches[0]).toEqual({ item: "milk", name: "Mléko", fresh: false });
    expect(exact.create).toBeUndefined();
    expect(search("eko 2").matches).toEqual([{ item: "2", name: "Mléko 2", fresh: false }]);
    expect(search(" Sůl ")).toEqual({ matches: [], create: "Sůl" });
  });

  test("items created in the draft are found and never offered again", () => {
    const result = ingredientSuggestions({ query: "kopr", catalog: new Map(), fresh: [kopr] });
    expect(result).toEqual({
      matches: [{ item: "new-1", name: "Kopr", fresh: true }],
      create: undefined,
    });
  });
});

describe("new ingredient names", () => {
  const catalog = new Map([["milk", "Mléko"]]);
  const check = freshName({ catalog, fresh: [kopr] });

  test("a unique trimmed name is created and duplicates point at the existing item", () => {
    expect(check("  Petržel ")).toEqual({ kind: "ok", name: "Petržel" });
    expect(check("mleko")).toEqual({ kind: "existing", item: "milk", name: "Mléko" });
    expect(check("KOPR")).toEqual({ kind: "existing", item: "new-1", name: "Kopr" });
    expect(check("  ")).toEqual({ kind: "empty" });
    expect(check(Str.repeat(257)("x"))).toEqual({ kind: "long" });
  });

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
  test("each match chooses itself, draft items say they are new and creating comes last", () => {
    const picked: string[] = [];
    const options = nameSuggestions({
      matches: [
        { item: "milk", name: "Mléko", fresh: false },
        { item: "new-1", name: "Mléčná směs", fresh: true },
      ],
      create: "Mlé",
      choose: (match) => picked.push(match.item),
      createNew: (name) => picked.push(`create:${name}`),
    });
    expect(
      Arr.map(options, ({ key, title, detail, add }) => ({ key, title, detail, add })),
    ).toEqual([
      { key: "milk", title: "Mléko", detail: "", add: undefined },
      { key: "new-1", title: "Mléčná směs", detail: "Nová", add: undefined },
      { key: "\u0000add", title: "+ Nová surovina „Mlé“", detail: undefined, add: true },
    ]);
    for (const option of options) option.onPress();
    expect(picked).toEqual(["milk", "new-1", "create:Mlé"]);
    const none = nameSuggestions({
      matches: [],
      create: undefined,
      choose: () => 0,
      createNew: () => 0,
    });
    expect(none).toEqual([]);
  });
});

describe("new ingredient sheet", () => {
  const photo = { bytes: new Uint8Array([1]), type: "image/png" };
  const context = { catalog: new Map([["milk", "Mléko"]]), fresh: [kopr] };
  const apply = (changes: readonly SheetChange[]) =>
    Arr.reduce(changes, sheetDraft(" petržel "), (draft, change) => changeSheet(change)(draft));

  test("starts from the trimmed search and keeps the name while a photo is being made", () => {
    expect(sheetDraft(" petržel ")).toEqual({
      name: "petržel",
      photo: undefined,
      error: "",
      busy: false,
    });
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

  test("create stages the name and photo", () => {
    const draft = apply([{ kind: "photo", photo }]);
    expect(sheetItem(context)(draft)).toEqual({
      ok: true,
      value: {
        name: "petržel",
        photo,
      },
    });
  });

  test("create waits for a photo and refuses duplicate or blank names", () => {
    const refusal = (changes: readonly SheetChange[]) => {
      const result = sheetItem(context)(apply(changes));
      return result.ok ? "" : result.error;
    };
    expect(refusal([{ kind: "busy", busy: true }])).toBe("Počkejte, než bude fotka hotová.");
    expect(refusal([{ kind: "name", name: "MLEKO" }])).toBe("„Mléko“ už v domácnosti je.");
    expect(refusal([{ kind: "name", name: "kopr" }])).toBe("„Kopr“ už v domácnosti je.");
    expect(refusal([{ kind: "name", name: " " }])).toBe("Zadejte název suroviny.");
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
