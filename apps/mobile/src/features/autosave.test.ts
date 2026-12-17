import { describe, expect, test } from "bun:test";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { AUTOSAVE_DELAY_MS, type AutosaveOutcome, createAutosave } from "./autosave";

const must = <A>(value: A | undefined): A => {
  if (value === undefined) throw new Error("missing value");
  return value;
};

const fork = (effect: Effect.Effect<void>) => {
  const fiber = Effect.runFork(effect);
  return () => fiber.interruptUnsafe();
};

const wait = (ms: number) => Effect.runPromise(Effect.sleep(`${ms} millis`));

describe("createAutosave", () => {
  test("uses a 500ms default typing pause and saves once after rapid edits", async () => {
    expect(AUTOSAVE_DELAY_MS).toBe(500);
    let value = "";
    const saved: string[] = [];
    const errors: string[] = [];
    const controller = createAutosave({
      delayMs: 25,
      fork,
      onError: (error) => errors.push(error),
      save: Effect.sync((): AutosaveOutcome => {
        saved.push(value);
        return { kind: "saved" };
      }),
    });

    value = "M";
    controller.schedule();
    await wait(12);
    value = "Ml";
    controller.schedule();
    await wait(12);
    value = "Mléko";
    controller.schedule();
    expect(saved).toEqual([]);

    await wait(45);
    expect(saved).toEqual(["Mléko"]);
    expect(errors.at(-1)).toBe("");

    // Subsequent flush with no new edits does not duplicate the save.
    controller.flush();
    controller.dispose();
    await wait(10);
    expect(saved).toEqual(["Mléko"]);
  });

  test("opening and closing with no edits never runs save", async () => {
    let calls = 0;
    const controller = createAutosave({
      delayMs: 20,
      fork,
      onError: () => undefined,
      save: Effect.sync(() => {
        calls += 1;
        return { kind: "noop" } as const;
      }),
    });

    controller.flush();
    controller.dispose();
    await wait(30);
    expect(calls).toBe(0);
  });

  test("flush cancels pending debounce and saves immediately without duplicating", async () => {
    let value = "";
    const saved: string[] = [];
    const controller = createAutosave({
      delayMs: 200,
      fork,
      onError: () => undefined,
      save: Effect.sync(() => {
        saved.push(value);
        return { kind: "saved" } as const;
      }),
    });

    value = "Chléb";
    controller.schedule();
    controller.flush();
    await wait(15);
    expect(saved).toEqual(["Chléb"]);

    // Repeated flush and unmount after flush do not write again.
    controller.flush();
    controller.dispose();
    await wait(15);
    expect(saved).toEqual(["Chléb"]);
  });

  test("serializes edits during an in-flight save and flushes latest edit even after unmount", async () => {
    let value = "A";
    let active = 0;
    let maxConcurrent = 0;
    const started: string[] = [];
    const gates: Deferred.Deferred<AutosaveOutcome>[] = [];
    const errors: string[] = [];

    const controller = createAutosave({
      delayMs: 15,
      fork,
      onError: (error) => errors.push(error),
      save: Effect.gen(function* () {
        active += 1;
        maxConcurrent = Math.max(maxConcurrent, active);
        started.push(value);
        const gate = Deferred.makeUnsafe<AutosaveOutcome>();
        gates.push(gate);
        const outcome = yield* Deferred.await(gate);
        active -= 1;
        return outcome;
      }),
    });

    controller.schedule();
    controller.flush();
    await wait(10);
    expect(started).toEqual(["A"]);
    expect(gates).toHaveLength(1);

    // Flush without new edits while save 1 is in flight does not schedule a duplicate save.
    controller.flush();

    // User types "B" while save 1 is in flight, then unmounts immediately.
    value = "B";
    controller.schedule();
    controller.dispose();

    // Finish save 1; save 2 must run sequentially and finish even though disposed.
    Deferred.doneUnsafe(must(gates[0]), Effect.succeed({ kind: "saved" } as const));
    await wait(15);
    expect(started).toEqual(["A", "B"]);
    expect(maxConcurrent).toBe(1);
    expect(gates).toHaveLength(2);

    const errorsBeforeSettle = errors.length;
    Deferred.doneUnsafe(must(gates[1]), Effect.succeed({ kind: "failed", error: "late" } as const));
    await wait(15);
    // Disposed controller never pushes UI errors to an unmounted screen.
    expect(errors).toHaveLength(errorsBeforeSettle);

    // Scheduling after dispose is ignored.
    value = "C";
    controller.schedule();
    await wait(30);
    expect(started).toEqual(["A", "B"]);
  });

  test("slow save completes then runs queued timer save when typing pause elapsed mid-flight", async () => {
    let value = "A";
    const started: string[] = [];
    const gates: Deferred.Deferred<AutosaveOutcome>[] = [];

    const controller = createAutosave({
      delayMs: 15,
      fork,
      onError: () => undefined,
      save: Effect.gen(function* () {
        started.push(value);
        const gate = Deferred.makeUnsafe<AutosaveOutcome>();
        gates.push(gate);
        return yield* Deferred.await(gate);
      }),
    });

    controller.schedule();
    controller.flush();
    await wait(5);
    expect(started).toEqual(["A"]);

    value = "B";
    controller.schedule();
    // Wait longer than delayMs while save 1 is still in flight.
    await wait(30);
    expect(started).toEqual(["A"]);

    Deferred.doneUnsafe(must(gates[0]), Effect.succeed({ kind: "saved" } as const));
    await wait(15);
    expect(started).toEqual(["A", "B"]);

    Deferred.doneUnsafe(must(gates[1]), Effect.succeed({ kind: "saved" } as const));
    await wait(10);
    expect(started).toEqual(["A", "B"]);
  });

  test("handles invalid input, clears error on next edit, and retries transient failures on flush", async () => {
    let value = "";
    let failMessage = "";
    const saved: string[] = [];
    const errors: string[] = [];

    const controller = createAutosave({
      delayMs: 15,
      fork,
      onError: (error) => errors.push(error),
      save: Effect.sync((): AutosaveOutcome => {
        if (Str.trim(value) === "") return { kind: "invalid", error: "Zadejte název." };
        if (failMessage !== "") return { kind: "failed", error: failMessage };
        saved.push(value);
        return { kind: "saved" };
      }),
    });

    // Invalid input reports error and does not save.
    value = "   ";
    controller.schedule();
    await wait(30);
    expect(saved).toEqual([]);
    expect(errors.at(-1)).toBe("Zadejte název.");

    // Flush while still invalid at the same revision does not re-run uselessly.
    controller.flush();
    await wait(10);
    expect(saved).toEqual([]);

    // Fixing input clears error immediately and saves after pause, or surfaces failure.
    failMessage = "Uložení selhalo.";
    value = "Polévka";
    controller.schedule();
    expect(errors.at(-1)).toBe("");
    await wait(30);
    expect(saved).toEqual([]);
    expect(errors.at(-1)).toBe("Uložení selhalo.");

    // Failure does not infinite-loop, and flushing retries once storage recovers.
    failMessage = "";
    controller.flush();
    await wait(15);
    expect(saved).toEqual(["Polévka"]);
    expect(errors.at(-1)).toBe("");
  });

  test("stale in-flight error does not overwrite a newer edit's cleared error", async () => {
    const gate = Deferred.makeUnsafe<AutosaveOutcome>();
    const errors: string[] = [];
    let attempt = 0;

    const controller = createAutosave({
      delayMs: 20,
      fork,
      onError: (error) => errors.push(error),
      save: Effect.suspend(() => {
        attempt += 1;
        if (attempt === 1) return Deferred.await(gate);
        return Effect.succeed({ kind: "saved" } as const);
      }),
    });

    controller.schedule();
    controller.flush();
    await wait(5);
    // User edits again while attempt 1 is still running.
    controller.schedule();
    expect(errors.at(-1)).toBe("");

    // Attempt 1 settles with an invalid/failed error — must NOT surface for revision 2.
    Deferred.doneUnsafe(gate, Effect.succeed({ kind: "invalid", error: "stale error" } as const));
    await wait(5);
    expect(errors.at(-1)).toBe("");

    // Revision 2 succeeds after debounce.
    await wait(35);
    expect(attempt).toBe(2);
    expect(errors.at(-1)).toBe("");
  });
});
