import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { createAutosave } from "../autosave";
import type { Intent, Row } from "../core";
import { household, ids } from "../operations-fixture";
import type { Photo } from "../plan/photo";
import { makePhotoPersister } from "../plan/photo-target";
import { draftOf, type ItemDraft } from "./draft";
import { activeEditRow, itemSaveTiming, makeItemAutosaver } from "./item-autosave";
import { findRow } from "./list-view";

const photoA: Photo = { bytes: new Uint8Array([1, 2]), type: "image/jpeg" };

const must = <A>(value: A | undefined): A => {
  if (value === undefined) throw new Error("missing value");
  return value;
};

function makeHarness(initial: Row, home: ReturnType<typeof household>, duringAdd?: () => void) {
  let membership = "f";
  let draft: ItemDraft = draftOf(initial);
  let failOn: number | undefined;
  let recordCalls = 0;
  const recorded: Intent[] = [];
  const unitEvents: Array<string | undefined> = [];
  let activeUnit = initial.unit;
  const nextPhoto = ids("photo");

  const save = makeItemAutosaver({
    membership,
    item: initial.item,
    initialUnit: initial.unit,
    initialBaseline: draftOf(initial),
    draft: () => draft,
    snapshot: () => ({ client: { membership, operations: home.operations } }),
    record: (intent) =>
      Effect.suspend(() => {
        recordCalls += 1;
        if (failOn !== undefined && recordCalls === failOn) return Effect.fail("write-failed");
        recorded.push(intent);
        home.send(membership, intent);
        if (intent.kind === "add") duringAdd?.();
        return Effect.void;
      }),
    onMerged: (next) => {
      draft = next;
    },
    onUnitStart: (next) => {
      unitEvents.push(`start:${next}`);
    },
    onUnitDone: (next) => {
      unitEvents.push(next === undefined ? undefined : `done:${next}`);
      if (next !== undefined) activeUnit = next;
    },
  });

  const persistPhoto = makePhotoPersister({
    snapshot: () => ({ client: { membership, operations: home.operations } }),
    photo: () => Effect.succeed(nextPhoto()),
    record: (intent) =>
      Effect.sync(() => {
        recorded.push(intent);
        home.send(membership, intent);
      }),
  });

  return {
    get draft() {
      return draft;
    },
    setDraft: (next: ItemDraft) => {
      draft = next;
    },
    setMembership: (next: string) => {
      membership = next;
    },
    failNextRecord: (callOffset = 1) => {
      failOn = recordCalls + callOffset;
    },
    clearFailure: () => {
      failOn = undefined;
    },
    save: () => Effect.runPromise(save),
    saveEffect: save,
    persistPhoto,
    recorded,
    unitEvents,
    activeUnit: () => activeUnit,
    row: () =>
      Option.getOrUndefined(findRow({ item: initial.item, unit: activeUnit })(home.list().rows)),
  };
}

describe("shopping item autosave", () => {
  test("saves rename, amount, unit transitions and unmeasured edits without duplicates", async () => {
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 3, unit: "l" });
    const initial = must(home.list().rows[0]);
    const h = makeHarness(initial, home);

    // Unchanged draft and formatting-only edits emit nothing.
    expect(await h.save()).toEqual({ kind: "noop" });
    h.setDraft({ ...h.draft, name: " Mléko ", amount: "3,0" });
    expect(await h.save()).toEqual({ kind: "noop" });
    expect(h.recorded).toEqual([]);

    // Rename alone uses photoOnly so it leaves quantity alone.
    h.setDraft({ ...h.draft, name: "Kefír" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.recorded).toEqual([
      { kind: "set", item: "milk", unit: "l", amount: 3, name: "Kefír", photoOnly: true },
    ]);
    expect(h.row()?.name).toBe("Kefír");

    // Repeated save does not duplicate.
    expect(await h.save()).toEqual({ kind: "noop" });
    expect(h.recorded).toHaveLength(1);

    // Sequential unit changes (l -> ml -> ks) track the row cleanly without losing it.
    h.setDraft({ ...h.draft, amount: "500", unit: "ml" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.activeUnit()).toBe("ml");
    expect(h.row()).toMatchObject({ name: "Kefír", amount: 500, unit: "ml" });

    h.setDraft({ ...h.draft, amount: "2", unit: "ks" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.activeUnit()).toBe("ks");
    expect(h.row()).toMatchObject({ name: "Kefír", amount: 2, unit: "ks" });
    expect(h.unitEvents).toEqual(["start:ml", "done:ml", "start:ks", "done:ks"]);

    // Clearing amount moves row to unmeasured ("") while keeping typed unit in the draft.
    h.setDraft({ ...h.draft, amount: "" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.activeUnit()).toBe("");
    expect(h.row()).toMatchObject({ name: "Kefír", amount: null, unit: "" });

    // Typing a unit while amount stays empty produces no spurious save.
    h.setDraft({ ...h.draft, unit: "bal" });
    expect(await h.save()).toEqual({ kind: "noop" });

    // Typing an amount again restores the unit.
    h.setDraft({ ...h.draft, amount: "4" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.activeUnit()).toBe("bal");
    expect(h.row()).toMatchObject({ name: "Kefír", amount: 4, unit: "bal" });
  });

  test("invalid intermediate input keeps last valid item and saves once fixed", async () => {
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "l" });
    const h = makeHarness(must(home.list().rows[0]), home);

    // Empty name.
    h.setDraft({ ...h.draft, name: "   " });
    expect((await h.save()).kind).toBe("invalid");
    expect(h.row()?.name).toBe("Mléko");

    // Overlong name.
    h.setDraft({ ...h.draft, name: Str.repeat(257)("x") });
    expect((await h.save()).kind).toBe("invalid");

    // Invalid amount.
    h.setDraft({ name: "Kefír", amount: "hodně", unit: "l" });
    expect((await h.save()).kind).toBe("invalid");
    expect(h.row()?.amount).toBe(2);
    expect(h.row()?.name).toBe("Kefír");
    h.setDraft({ name: "", amount: "3", unit: "l" });
    expect((await h.save()).kind).toBe("invalid");
    expect(h.row()).toMatchObject({ name: "Kefír", amount: 3 });

    // Valid edit saves cleanly.
    h.setDraft({ name: "Mléko", amount: "1,5", unit: "l" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.row()?.amount).toBe(1.5);
  });

  test("preserves concurrent unrelated edits across multiple sequential autosaves and photo updates", async () => {
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 3, unit: "l" });
    const h = makeHarness(must(home.list().rows[0]), home);

    // Immediate photo update does not interfere with text/quantity autosave.
    expect(
      await Effect.runPromise(
        h.persistPhoto({ membership: "f", owner: { item: "milk" }, photo: photoA }),
      ),
    ).toBe(true);
    expect(await h.save()).toEqual({ kind: "noop" });
    expect(home.list().itemPhotos.get("milk")).toBe("photo-1");

    // Another phone renames the item concurrently.
    home.send("o", {
      kind: "set",
      item: "milk",
      unit: "l",
      amount: 3,
      name: "Mléko bio",
      photoOnly: true,
    });

    // Local shopper edits amount TWICE and then changes unit -> remote rename survives every save!
    h.setDraft({ ...h.draft, amount: "4" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.row()).toMatchObject({ name: "Mléko bio", amount: 4, unit: "l" });

    h.setDraft({ ...h.draft, amount: "5" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.row()).toMatchObject({ name: "Mléko bio", amount: 5, unit: "l" });

    h.setDraft({ ...h.draft, amount: "500", unit: "ml" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.row()).toMatchObject({ name: "Mléko bio", amount: 500, unit: "ml" });

    // Symmetric direction: remote shopper edits amount while local shopper renames twice.
    const home2 = household();
    home2.send("f", { kind: "add", item: "bread", name: "Chléb", amount: 1, unit: "ks" });
    const h2 = makeHarness(must(home2.list().rows[0]), home2);

    home2.send("o", { kind: "set", item: "bread", unit: "ks", amount: 3 });

    h2.setDraft({ ...h2.draft, name: "Chléb žitný" });
    expect(await h2.save()).toEqual({ kind: "saved" });
    expect(h2.row()).toMatchObject({ name: "Chléb žitný", amount: 3, unit: "ks" });

    h2.setDraft({ ...h2.draft, name: "Chléb kváskový" });
    expect(await h2.save()).toEqual({ kind: "saved" });
    expect(h2.row()).toMatchObject({ name: "Chléb kváskový", amount: 3, unit: "ks" });
  });

  test("handles record failures, partial unit transitions, remote deletion and membership changes", async () => {
    const home = household();
    home.send("f", { kind: "add", item: "potato", name: "Brambory", amount: 1, unit: "kg" });
    const h = makeHarness(must(home.list().rows[0]), home);

    // Simple set failure preserves baseline and recovers on retry.
    h.failNextRecord(1);
    h.setDraft({ ...h.draft, amount: "2" });
    expect((await h.save()).kind).toBe("failed");
    expect(h.row()?.amount).toBe(1);

    h.clearFailure();
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.row()?.amount).toBe(2);

    // Unit transition failure before add clears pending unit cleanly.
    h.failNextRecord(1);
    h.setDraft({ ...h.draft, unit: "ks" });
    expect((await h.save()).kind).toBe("failed");
    expect(h.activeUnit()).toBe("kg");
    expect(h.unitEvents.at(-1)).toBeUndefined();

    // Unit transition where remove + add succeed but trailing rename fails still tracks moved unit.
    h.clearFailure();
    h.failNextRecord(3);
    h.setDraft({ name: "Brambory rané", amount: "2", unit: "ks" });
    expect((await h.save()).kind).toBe("failed");
    expect(h.activeUnit()).toBe("ks");
    expect(h.row()).toMatchObject({ unit: "ks", amount: 2 });

    // The add already carries the name. Retrying must not overwrite the moved quantity.
    expect(h.row()?.name).toBe("Brambory rané");
    h.clearFailure();
    expect(await h.save()).toEqual({ kind: "noop" });
    expect(h.row()).toMatchObject({ name: "Brambory rané", unit: "ks", amount: 2 });

    // Row removed remotely turns autosave into noop.
    home.send("o", { kind: "remove", item: "potato", unit: "ks" });
    h.setDraft({ ...h.draft, amount: "9" });
    expect(await h.save()).toEqual({ kind: "noop" });

    // Membership change turns autosave into noop.
    home.send("f", { kind: "add", item: "potato", name: "Brambory", amount: 1, unit: "ks" });
    h.setMembership("other");
    h.setDraft({ ...h.draft, amount: "5" });
    expect(await h.save()).toEqual({ kind: "noop" });
  });

  test("moving onto an existing row shows the combined amount and edits from that total", async () => {
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "kg" });
    const h = makeHarness(must(home.list().rows[0]), home);
    home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 5, unit: "l" });
    h.setDraft({ ...h.draft, unit: "l" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.draft).toMatchObject({ amount: "7", unit: "l" });
    expect(h.row()?.amount).toBe(7);
    expect(await h.save()).toEqual({ kind: "noop" });
    h.setDraft({ ...h.draft, amount: String(Number(h.draft.amount) + 1) });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.row()?.amount).toBe(8);
  });

  for (const unit of ["l", "ks"]) {
    test(`an edit to 4 ${unit} during a move keeps the other shopper's 5 l`, async () => {
      const home = household();
      home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "kg" });
      let onAdd: (() => void) | undefined;
      const h = makeHarness(must(home.list().rows[0]), home, () => onAdd?.());
      home.send("o", { kind: "add", item: "milk", name: "Mléko", amount: 5, unit: "l" });
      const controller = createAutosave({
        save: h.saveEffect,
        onError: () => undefined,
        fork: (effect) => {
          const fiber = Effect.runFork(effect);
          return () => fiber.interruptUnsafe();
        },
      });
      const edit = (next: ItemDraft) => {
        const before = h.draft;
        h.setDraft(next);
        controller.schedule(itemSaveTiming({ before, next }));
        controller.flush();
      };
      onAdd = () => {
        onAdd = undefined;
        edit({ ...h.draft, amount: "4", unit });
      };
      edit({ ...h.draft, unit: "l" });
      await Effect.runPromise(Effect.sleep("30 millis"));
      const total = unit === "l" ? 9 : 4;
      expect(h.row()).toMatchObject({ amount: total, unit });
      expect(h.draft.amount).toBe(String(total));
      expect(home.list().rows).toContainEqual(
        expect.objectContaining({ unit: "l", amount: unit === "l" ? 9 : 5 }),
      );
      controller.dispose();
    });
  }

  async function failedMove() {
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "kg" });
    let onAdd: (() => void) | undefined;
    const h = makeHarness(must(home.list().rows[0]), home, () => onAdd?.());
    home.send("o", { kind: "add", item: "milk", name: "Mléko", amount: 5, unit: "l" });
    onAdd = () => {
      onAdd = undefined;
      h.setDraft({ ...h.draft, amount: "4", unit: "ks" });
    };
    h.setDraft({ ...h.draft, unit: "l" });
    const first = await h.save();
    // second save: set l <other>, then add ks 4 -> fail the add (2nd record call)
    h.failNextRecord(2);
    const failed = await h.save();
    h.clearFailure();
    return { h, home, first, failed };
  }

  for (const amount of [2, 4]) {
    test(`returning to the original unit adds ${amount} to the remaining 5 l`, async () => {
      const { h } = await failedMove();
      h.setDraft({ ...h.draft, unit: "l", amount: String(amount) });
      expect(await h.save()).toEqual({ kind: "saved" });
      expect(h.row()).toMatchObject({ unit: "l", amount: 5 + amount });
      expect(await h.save()).toEqual({ kind: "noop" });
    });
  }

  test("invalid input after a failed move leaves other rows untouched until correction", async () => {
    const { h, home } = await failedMove();
    home.send("o", { kind: "add", item: "milk", name: "Mléko", unit: "", amount: null });
    const beforeRetry = h.recorded.length;
    h.setDraft({ ...h.draft, amount: "4,5," });
    expect((await h.save()).kind).toBe("invalid");
    expect(h.recorded).toHaveLength(beforeRetry);
    h.setDraft({ ...h.draft, amount: "4" });
    expect((await h.save()).kind).toBe("saved");
    expect(h.recorded.slice(beforeRetry)).toEqual([
      expect.objectContaining({ kind: "add", unit: "ks", amount: 4 }),
    ]);
    expect(home.list().rows).toContainEqual(expect.objectContaining({ unit: "", amount: null }));
    expect(home.list().rows).toContainEqual(expect.objectContaining({ unit: "l", amount: 5 }));
  });

  test("failed add after restoring the other share keeps 5 l on retry", async () => {
    const { h, home, first, failed } = await failedMove();
    expect(first.kind).toBe("saved");
    expect(failed.kind).toBe("failed");
    expect(home.list().rows).toContainEqual(expect.objectContaining({ unit: "l", amount: 5 }));
    const beforeRetry = h.recorded.length;
    const retried = await h.save();
    expect(retried.kind).toBe("saved");
    expect(h.recorded.slice(beforeRetry)).toEqual([
      expect.objectContaining({ kind: "add", unit: "ks", amount: 4 }),
    ]);
    expect(home.list().rows).toContainEqual(expect.objectContaining({ unit: "l", amount: 5 }));
    expect(home.list().rows).toContainEqual(expect.objectContaining({ unit: "ks", amount: 4 }));
  });

  test("a pause between units cannot merge and then remove another shopping row", async () => {
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "kg" });
    const h = makeHarness(must(home.list().rows[0]), home);
    home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 1, unit: "" });
    const controller = createAutosave({
      delayMs: 10,
      save: h.saveEffect,
      onError: () => undefined,
      fork: (effect) => {
        const fiber = Effect.runFork(effect);
        return () => fiber.interruptUnsafe();
      },
    });
    const typeUnit = (unit: string) => {
      const before = h.draft;
      const next = { ...before, unit };
      h.setDraft(next);
      controller.schedule(itemSaveTiming({ before, next }));
    };
    typeUnit("");
    await Effect.runPromise(Effect.sleep("30 millis"));
    expect(h.recorded).toEqual([]);
    typeUnit("l");
    controller.flush();
    await Effect.runPromise(Effect.sleep("20 millis"));
    expect(home.list().rows).toHaveLength(2);
    expect(home.list().rows).toContainEqual(expect.objectContaining({ unit: "", amount: 1 }));
    expect(home.list().rows).toContainEqual(expect.objectContaining({ unit: "l", amount: 2 }));
    controller.dispose();
  });

  test("integrates with createAutosave for typing pause and close flush", async () => {
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 1, unit: "l" });
    const h = makeHarness(must(home.list().rows[0]), home);
    const controller = createAutosave({
      delayMs: 25,
      fork: (effect) => {
        const fiber = Effect.runFork(effect);
        return () => fiber.interruptUnsafe();
      },
      onError: () => undefined,
      save: h.saveEffect,
    });

    h.setDraft({ ...h.draft, amount: "2" });
    controller.schedule();
    controller.flush();
    await Effect.runPromise(Effect.sleep("15 millis"));
    expect(h.row()?.amount).toBe(2);
    expect(Arr.filter(h.recorded, (i) => i.kind === "set")).toHaveLength(1);
    controller.dispose();
  });

  test("activeEditRow keeps last row during a pending unit transition and drops it on remote removal", () => {
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 1, unit: "l" });
    const row = must(home.list().rows[0]);
    expect(
      activeEditRow({ found: Option.some(row), pendingUnit: undefined, last: undefined }),
    ).toBe(row);
    expect(activeEditRow({ found: Option.none(), pendingUnit: "ml", last: row })).toBe(row);
    expect(
      activeEditRow({ found: Option.none(), pendingUnit: undefined, last: row }),
    ).toBeUndefined();
  });

  test("picked units autosave without waiting for blur and typed aliases resolve canonically", async () => {
    const before = { name: "Olej", amount: "2", unit: "l" };
    const next = { name: "Olej", amount: "2", unit: "lžíce" };
    expect(itemSaveTiming({ before, next })).toBe("blur");
    expect(itemSaveTiming({ before, next, unitPicked: true })).toBeUndefined();

    const home = household();
    home.send("f", { kind: "add", item: "oil", name: "Olej", amount: 2, unit: "lžíce" });
    const h = makeHarness(must(home.list().rows[0]), home);
    h.setDraft({ ...h.draft, unit: "PL" });
    expect(await h.save()).toEqual({ kind: "noop" });

    h.setDraft({ ...h.draft, unit: "LZICKA" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.activeUnit()).toBe("lžička");
    expect(h.row()).toMatchObject({ name: "Olej", amount: 2, unit: "lžička" });
  });
});
