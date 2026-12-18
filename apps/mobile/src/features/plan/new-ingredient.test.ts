import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { buildUnits } from "../../../../../packages/core/src/unit-catalog";
import { unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { setLocale } from "../../locale";
import { household } from "../operations-fixture";
import {
  changeSheet,
  editItemName,
  editSheetDraft,
  emptyPack,
  freshName,
  freshNameMessage,
  ingredientSuggestions,
  nameSuggestions,
  pantryItemIntents,
  type SheetChange,
  sheetDraft,
  sheetItem,
  withoutPack,
  withPack,
  withPendingPack,
} from "./new-ingredient";

afterEach(() => setLocale("cs"));

const kopr = { item: "new-1", name: "Kopr", photo: undefined, packs: [] };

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

describe("common packs", () => {
  const units = ["g", "lžíce"];

  test("adds positive sizes in household units, refuses duplicates and removes by position", () => {
    const one = withPack({ amount: "500", unit: " G ", units })([]);
    expect(one).toEqual({ ok: true, value: [{ amount: 500, unit: "g" }] });
    if (!one.ok) throw new Error(one.error);
    const two = withPack({ amount: "1,5", unit: "kelímek", units })(one.value);
    expect(two).toEqual({
      ok: true,
      value: [
        { amount: 500, unit: "g" },
        { amount: 1.5, unit: "kelímek" },
      ],
    });
    expect(withPack({ amount: "500", unit: "g", units })(one.value)).toEqual({
      ok: false,
      error: "Toto balení už je v seznamu.",
    });
    if (!two.ok) throw new Error(two.error);
    expect(withoutPack(0)(two.value)).toEqual([{ amount: 1.5, unit: "kelímek" }]);
  });

  test("refuses zero, negative, oversized or unreadable amounts and blank or long units", () => {
    const error = (amount: string, unit: string) => {
      const result = withPack({ amount, unit, units })([]);
      return result.ok ? "" : result.error;
    };
    for (const amount of ["0", "-1", "", "x", "2000000000"])
      expect(error(amount, "g")).toBe("Velikost balení musí být kladné číslo.");
    expect(error("1", "  ")).toBe("Zadejte jednotku balení.");
    expect(error("1", Str.repeat(257)("x"))).toBe("Zadejte jednotku balení.");
  });

  test("a size typed but not added is included on create, checked, or skipped when blank", () => {
    const packs = [{ amount: 1, unit: "g" }];
    expect(withPendingPack({ ...emptyPack, units })(packs)).toEqual({ ok: true, value: packs });
    expect(withPendingPack({ amount: " ", unit: " ", units })(packs)).toEqual({
      ok: true,
      value: packs,
    });
    expect(withPendingPack({ amount: "2", unit: "lzice", units })(packs)).toEqual({
      ok: true,
      value: [...packs, { amount: 2, unit: "lžíce" }],
    });
    expect(withPendingPack({ amount: "", unit: "g", units })(packs).ok).toBe(false);
  });

  test("pack errors read in Ukrainian", () => {
    setLocale("uk");
    expect(withPack({ amount: "0", unit: "g", units })([])).toEqual({
      ok: false,
      error: "Розмір упаковки має бути додатним числом.",
    });
    expect(withPack({ amount: "1", unit: "", units })([])).toEqual({
      ok: false,
      error: "Введіть одиницю упаковки.",
    });
    expect(withPack({ amount: "1", unit: "g", units })([{ amount: 1, unit: "g" }])).toEqual({
      ok: false,
      error: "Ця упаковка вже є у списку.",
    });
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
  const units = ["g"];
  const context = { catalog: new Map([["milk", "Mléko"]]), fresh: [kopr], units };
  const apply = (changes: readonly SheetChange[]) =>
    Arr.reduce(changes, sheetDraft(" petržel "), (draft, change) => changeSheet(change)(draft));

  test("starts from the trimmed search and keeps the name while a photo is being made", () => {
    expect(sheetDraft(" petržel ")).toEqual({
      name: "petržel",
      photo: undefined,
      packs: [],
      pack: emptyPack,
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
  });

  test("typed sizes are added, refused with a reason, cleared and removed", () => {
    const added = apply([
      { kind: "pack", pack: { amount: "100" } },
      { kind: "pack", pack: { unit: "g" } },
      { kind: "add", units },
    ]);
    expect(added).toMatchObject({
      packs: [{ amount: 100, unit: "g" }],
      pack: emptyPack,
      error: "",
    });
    const refused = changeSheet({ kind: "add", units })(added);
    expect(refused.error).toBe("Velikost balení musí být kladné číslo.");
    expect(changeSheet({ kind: "remove", index: 0 })(refused).packs).toEqual([]);
    expect(changeSheet({ kind: "error", error: "x" })(added).error).toBe("x");
  });

  test("create stages the name, photo and every size, including one typed but not added", () => {
    const draft = apply([
      { kind: "photo", photo },
      { kind: "pack", pack: { amount: "100", unit: "g" } },
      { kind: "add", units },
      { kind: "pack", pack: { amount: "1", unit: "svazek" } },
    ]);
    expect(sheetItem(context)(draft)).toEqual({
      ok: true,
      value: {
        name: "petržel",
        photo,
        packs: [
          { amount: 100, unit: "g" },
          { amount: 1, unit: "svazek" },
        ],
      },
    });
  });

  test("create waits for a photo and refuses duplicate, blank names or a bad typed size", () => {
    const refusal = (changes: readonly SheetChange[]) => {
      const result = sheetItem(context)(apply(changes));
      return result.ok ? "" : result.error;
    };
    expect(refusal([{ kind: "busy", busy: true }])).toBe("Počkejte, než bude fotka hotová.");
    expect(refusal([{ kind: "name", name: "MLEKO" }])).toBe("„Mléko“ už v domácnosti je.");
    expect(refusal([{ kind: "name", name: "kopr" }])).toBe("„Kopr“ už v domácnosti je.");
    expect(refusal([{ kind: "name", name: " " }])).toBe("Zadejte název suroviny.");
    expect(refusal([{ kind: "pack", pack: { unit: "g" } }])).toBe(
      "Velikost balení musí být kladné číslo.",
    );
  });
});

describe("pantry item editor", () => {
  const catalog = new Map([
    ["potato", "Brambory"],
    ["milk", "Mléko"],
  ]);
  const units = ["g", "ks", "kg"];
  const baseline = { name: "Brambory", packs: [{ amount: 2, unit: "ks" }] };
  const context = { item: "potato", baseline, catalog, units };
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

  test("records new pack units, includes pending packs, supports removing packs and updates projection", () => {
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
          commonPacks: [{ amount: 2, unit: "ks" }],
        },
      ],
    });
    home.send("f", { kind: "add", item: "potato", name: "Brambory", amount: 6, unit: "ks" });

    const edited = apply([
      { kind: "name", name: "Brambory rané" },
      { kind: "pack", pack: { amount: "5", unit: "pytel" } },
    ]);
    const saved = pantryItemIntents({
      item: "potato",
      baseline,
      catalog: home.list().catalog,
      units,
    })(edited);
    expect(saved).toEqual({
      ok: true,
      value: [
        { kind: "unit", unit: "pytel" },
        {
          kind: "set",
          item: "potato",
          unit: "",
          amount: null,
          photoOnly: true,
          name: "Brambory rané",
          commonPacks: [
            { amount: 2, unit: "ks" },
            { amount: 5, unit: "pytel" },
          ],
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
    expect(home.list().itemPacks.get("potato")).toEqual([
      { amount: 2, unit: "ks" },
      { amount: 5, unit: "pytel" },
    ]);
    expect(home.list().recipes[0]?.ingredients[0]).toMatchObject({
      name: "Brambory rané",
      amount: 4,
      unit: "ks",
    });
    expect(home.list().rows[0]).toMatchObject({ name: "Brambory rané", amount: 6, due: 6 });

    const removed = pantryItemIntents({
      item: "potato",
      baseline: {
        name: "Brambory rané",
        packs: [
          { amount: 2, unit: "ks" },
          { amount: 5, unit: "pytel" },
        ],
      },
      catalog: home.list().catalog,
      units: [...units, "pytel"],
    })(
      changeSheet({ kind: "remove", index: 0 })(
        changeSheet({ kind: "remove", index: 1 })(
          editSheetDraft({
            name: "Brambory rané",
            packs: [
              { amount: 2, unit: "ks" },
              { amount: 5, unit: "pytel" },
            ],
          }),
        ),
      ),
    );
    expect(removed).toEqual({
      ok: true,
      value: [
        {
          kind: "set",
          item: "potato",
          unit: "",
          amount: null,
          photoOnly: true,
          commonPacks: [],
        },
      ],
    });
    if (!removed.ok) throw new Error(removed.error);
    for (const intent of removed.value) home.send("f", intent);
    expect(home.list().itemPacks.get("potato")).toEqual([]);
    expect(home.list().rows[0]?.usual).toEqual([]);
  });

  test("preserves untouched historical dotted pack units on rename while canonicalizing new packs", () => {
    const home = household();
    home.send("f", {
      kind: "recipe",
      recipe: "r-eggs",
      base: "",
      name: "Omeleta",
      ingredients: [
        {
          item: "eggs",
          name: "Vejce",
          amount: 6,
          unit: "ks.",
          commonPacks: [{ amount: 10, unit: "ks." }],
        },
      ],
    });
    home.send("f", { kind: "add", item: "eggs", name: "Vejce", amount: 6, unit: "ks." });
    const eggBaseline = { name: "Vejce", packs: [{ amount: 10, unit: "ks." }] };
    const options = unitOptionsOf(buildUnits(["ks."], []));
    const eggContext = {
      item: "eggs",
      baseline: eggBaseline,
      catalog: home.list().catalog,
      units: options,
    };

    expect(pantryItemIntents(eggContext)(editSheetDraft(eggBaseline))).toEqual({
      ok: true,
      value: [],
    });

    const renamed = pantryItemIntents(eggContext)(
      changeSheet({ kind: "name", name: "Vejce M" })(editSheetDraft(eggBaseline)),
    );
    expect(renamed).toEqual({
      ok: true,
      value: [
        {
          kind: "set",
          item: "eggs",
          unit: "",
          amount: null,
          photoOnly: true,
          name: "Vejce M",
        },
      ],
    });
    if (!renamed.ok) throw new Error(renamed.error);
    for (const intent of renamed.value) home.send("f", intent);
    expect(home.list().rows[0]?.usual).toEqual([{ amount: 10, unit: "ks." }]);

    const withNewPack = pantryItemIntents(eggContext)(
      changeSheet({ kind: "pack", pack: { amount: "6", unit: "ks." } })(
        editSheetDraft(eggBaseline),
      ),
    );
    expect(withNewPack).toEqual({
      ok: true,
      value: [
        {
          kind: "set",
          item: "eggs",
          unit: "",
          amount: null,
          photoOnly: true,
          commonPacks: [
            { amount: 10, unit: "ks." },
            { amount: 6, unit: "ks" },
          ],
        },
      ],
    });
  });

  test("refuses saving while photo is busy, on duplicate/blank names or invalid pending pack", () => {
    const refusal = (changes: readonly SheetChange[]) => {
      const result = pantryItemIntents(context)(apply(changes));
      return result.ok ? "" : result.error;
    };
    expect(refusal([{ kind: "busy", busy: true }])).toBe("Počkejte, než bude fotka hotová.");
    expect(refusal([{ kind: "name", name: "MLEKO" }])).toBe("„Mléko“ už v domácnosti je.");
    expect(refusal([{ kind: "name", name: "  " }])).toBe("Zadejte název suroviny.");
    expect(refusal([{ kind: "pack", pack: { unit: "g" } }])).toBe(
      "Velikost balení musí být kladné číslo.",
    );
    setLocale("uk");
    expect(refusal([{ kind: "busy", busy: true }])).toBe("Зачекайте, доки фото буде готове.");
  });
});
