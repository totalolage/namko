import { expect, test } from "bun:test";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type { ImagePickerResult } from "expo-image-picker";
import type { Photo } from "./photo";
import {
  type ChoicePorts,
  type ChoiceState,
  choiceRun,
  closedChoice,
  generating,
  PickFailed,
  photoChoice,
  picking,
  type Settled,
} from "./photo-controller";
import { GenerationRequestFixture } from "./photo-controller-fixture";

const prior: Photo = { bytes: new Uint8Array([9]), type: "image/png" };
const draft1: Photo = { bytes: new Uint8Array([2]), type: "image/jpeg" };
const draft2: Photo = { bytes: new Uint8Array([3]), type: "image/jpeg" };
const fresh: Photo = { bytes: new Uint8Array([1]), type: "image/jpeg" };

/** A host that keeps state and photo like the hook, running choices on demand. */
function host(overrides: Partial<ChoicePorts<never>> = {}) {
  let state: ChoiceState = closedChoice;
  let photo: Photo | undefined = prior;
  const runs: Effect.Effect<void>[] = [];
  const generated: unknown[] = [];
  let interrupts = 0;
  const runner = choiceRun<never>((run) => {
    runs.push(run);
    return () => {
      interrupts += 1;
    };
  });
  const choice = () =>
    photoChoice<never>({
      state,
      set: (next) => {
        state = next;
      },
      onPhoto: (next) => {
        photo = next;
      },
      start: runner.start,
      interrupt: runner.stop,
      camera: Effect.succeed({ photo: fresh }),
      library: Effect.succeed({}),
      request: () => ({ ok: true, value: GenerationRequestFixture }),
      generate: (request) => {
        generated.push(request);
        return Effect.succeed({ problem: "busy" });
      },
      ...overrides,
    });
  const finish = () => Effect.runSync(runs.shift() ?? Effect.void);
  return {
    choice,
    finish,
    state: () => state,
    photo: () => photo,
    runs,
    generated,
    interrupts: () => interrupts,
  };
}

test("tapping the tile opens and closes the choices", () => {
  const h = host();
  h.choice().toggle();
  expect(h.state().step).toEqual({ kind: "menu" });
  h.choice().toggle();
  expect(h.state()).toEqual(closedChoice);
});

test("closing dismisses the choices or the confirmation without running anything", () => {
  const h = host();
  h.choice().askGenerate();
  h.choice().close();
  expect(h.state()).toEqual(closedChoice);
  expect(h.runs).toHaveLength(0);
});

test("a photo from the camera replaces the shown photo only once it arrives", () => {
  const h = host();
  h.choice().toggle();
  h.choice().take();
  expect(h.state().step).toEqual({ kind: "picking" });
  expect(h.photo()).toBe(prior);
  h.finish();
  expect(h.photo()).toBe(fresh);
  expect(h.state()).toEqual(closedChoice);
});

test("a canceled upload keeps the prior photo and reports nothing", () => {
  const h = host();
  h.choice().upload();
  h.finish();
  expect(h.photo()).toBe(prior);
  expect(h.state()).toEqual(closedChoice);
});

test("generation asks first, sends the confirmed request once and keeps the photo on failure", () => {
  const h = host();
  h.choice().askGenerate();
  expect(h.state().step).toEqual({ kind: "confirm", request: GenerationRequestFixture });
  expect(h.runs).toHaveLength(0);
  h.choice().generate();
  expect(h.state().step).toEqual({ kind: "generating" });
  h.finish();
  expect(h.generated).toEqual([GenerationRequestFixture]);
  expect(h.photo()).toBe(prior);
  expect(h.state()).toEqual({ step: { kind: "closed" }, problem: "busy" });
  expect(h.runs).toHaveLength(0);
});

test("only the current confirmation adds instructions to the request", () => {
  const h = host();
  h.choice().askGenerate();
  h.choice().generate("  Bez omáčky.  ");
  h.finish();
  h.choice().askGenerate();
  h.choice().generate("  ");
  expect(h.generated).toEqual([
    { ...GenerationRequestFixture, instructions: "Bez omáčky." },
    GenerationRequestFixture,
  ]);
});

test("generate does nothing unless the confirmation is showing", () => {
  const h = host();
  h.choice().generate();
  expect(h.runs).toHaveLength(0);
  expect(h.generated).toHaveLength(0);
});

test("a draft without a dish name is reported before anything is confirmed or sent", () => {
  const h = host({ request: () => ({ ok: false, error: "name" }) });
  h.choice().toggle();
  h.choice().askGenerate();
  expect(h.state()).toEqual({ step: { kind: "menu" }, problem: "name" });
  expect(h.runs).toHaveLength(0);
});

test("stopping interrupts the running choice and closes it", () => {
  const h = host();
  h.choice().askGenerate();
  h.choice().generate();
  h.choice().stop();
  expect(h.interrupts()).toBe(1);
  expect(h.state()).toEqual(closedChoice);
});

test("picker outcomes become a photo, a problem or nothing", async () => {
  const outcome = (source: Effect.Effect<ImagePickerResult, PickFailed>) =>
    picking(source).pipe(Effect.runPromise);
  expect(await outcome(Effect.succeed({ canceled: true, assets: null }))).toEqual({});
  expect(
    await outcome(
      Effect.succeed({
        canceled: false,
        assets: [{ uri: "f", width: 1, height: 1, base64: "AQI=", mimeType: "image/jpeg" }],
      }),
    ),
  ).toEqual({ photo: { type: "image/jpeg", bytes: new Uint8Array([1, 2]) } });
  expect(
    await outcome(
      Effect.succeed({
        canceled: false,
        assets: [{ uri: "f", width: 1, height: 1, base64: "AQI=", mimeType: "image/gif" }],
      }),
    ),
  ).toEqual({ problem: "invalid" });
  expect(await PickFailed.make({ reason: "cameraDenied" }).pipe(Effect.fail, outcome)).toEqual({
    problem: "cameraDenied",
  });
});

test("generation outcomes carry the photo or the failure reason", async () => {
  expect(await Effect.succeed(fresh).pipe(generating, Effect.runPromise)).toEqual({ photo: fresh });
  expect(
    await Effect.fail({ reason: "unconfigured" as const }).pipe(generating, Effect.runPromise),
  ).toEqual<Settled>({ problem: "unconfigured" });
});

test("an interrupted choice never settles, so the prior photo stays", async () => {
  const gate = await Effect.runPromise(Deferred.make<Settled>());
  const h = host({ camera: Deferred.await(gate) });
  h.choice().take();
  const fiber = Effect.runFork(h.runs[0] ?? Effect.void);
  await fiber.pipe(Fiber.interrupt, Effect.runPromise);
  await gate.pipe(Deferred.succeed<Settled>({ photo: fresh }), Effect.runPromise);
  expect(h.photo()).toBe(prior);
  expect(h.state().step).toEqual({ kind: "picking" });
});

test("renaming an ingredient after confirmation opens prevents sending the stale name", () => {
  let name = "Mouka";
  const h = host({
    request: () => ({
      ok: true,
      value: { ...GenerationRequestFixture, subject: "ingredient", name, ingredients: [] },
    }),
  });
  h.choice().askGenerate();
  name = "Cukr";
  h.choice().generate();
  expect(h.generated).toEqual([]);
  expect(h.state()).toEqual(closedChoice);
  h.choice().askGenerate();
  h.choice().generate();
  expect(h.generated).toEqual([
    { ...GenerationRequestFixture, subject: "ingredient", name, ingredients: [] },
  ]);
});

test("generation exposes incremental previews on the generating step and persists only the final photo", async () => {
  const gate = await Effect.runPromise(Deferred.make<Settled>());
  let emit: ((photo: Photo) => Effect.Effect<void>) | undefined;
  const h = host({
    generate: (_request, onPreview) => {
      emit = onPreview;
      return Deferred.await(gate);
    },
  });
  h.choice().askGenerate();
  h.choice().generate();
  expect(h.state()).toEqual({ step: { kind: "generating" }, problem: "" });
  const fiber = Effect.runFork(h.runs[0] ?? Effect.void);
  await Effect.runPromise(Effect.yieldNow);
  expect(emit).toBeDefined();
  await Effect.runPromise(emit?.(draft1) ?? Effect.void);
  expect(h.state()).toEqual({ step: { kind: "generating", preview: draft1 }, problem: "" });
  expect(h.photo()).toBe(prior);
  await Effect.runPromise(emit?.(draft2) ?? Effect.void);
  expect(h.state()).toEqual({ step: { kind: "generating", preview: draft2 }, problem: "" });
  expect(h.photo()).toBe(prior);
  await gate.pipe(Deferred.succeed<Settled>({ photo: fresh }), Effect.runPromise);
  await fiber.pipe(Fiber.await, Effect.runPromise);
  expect(h.photo()).toBe(fresh);
  expect(h.state()).toEqual(closedChoice);
  // A late preview arriving after settlement is ignored.
  await Effect.runPromise(emit?.(draft1) ?? Effect.void);
  expect(h.state()).toEqual(closedChoice);
  expect(h.photo()).toBe(fresh);
});

test("failing after a preview clears the preview and never persists the partial photo", async () => {
  const gate = await Effect.runPromise(Deferred.make<Settled>());
  let emit: ((photo: Photo) => Effect.Effect<void>) | undefined;
  const h = host({
    generate: (_request, onPreview) => {
      emit = onPreview;
      return Deferred.await(gate);
    },
  });
  h.choice().askGenerate();
  h.choice().generate();
  const fiber = Effect.runFork(h.runs[0] ?? Effect.void);
  await Effect.runPromise(Effect.yieldNow);
  await Effect.runPromise(emit?.(draft1) ?? Effect.void);
  expect(h.state().step).toEqual({ kind: "generating", preview: draft1 });
  expect(h.photo()).toBe(prior);
  await gate.pipe(Deferred.succeed<Settled>({ problem: "busy" }), Effect.runPromise);
  await fiber.pipe(Fiber.await, Effect.runPromise);
  expect(h.photo()).toBe(prior);
  expect(h.state()).toEqual({ step: { kind: "closed" }, problem: "busy" });
});

test("stopping after a preview ignores stale previews and stale completions", async () => {
  const gate = await Effect.runPromise(Deferred.make<Settled>());
  let emit: ((photo: Photo) => Effect.Effect<void>) | undefined;
  const h = host({
    generate: (_request, onPreview) => {
      emit = onPreview;
      return Deferred.await(gate);
    },
  });
  h.choice().askGenerate();
  h.choice().generate();
  const fiber = Effect.runFork(h.runs[0] ?? Effect.void);
  await Effect.runPromise(Effect.yieldNow);
  await Effect.runPromise(emit?.(draft1) ?? Effect.void);
  expect(h.state().step).toEqual({ kind: "generating", preview: draft1 });

  h.choice().stop();
  expect(h.interrupts()).toBe(1);
  expect(h.state()).toEqual(closedChoice);
  expect(h.photo()).toBe(prior);

  // Even if the stopped run still executes a preview or settles before unwinding, it is ignored.
  await Effect.runPromise(emit?.(draft2) ?? Effect.void);
  expect(h.state()).toEqual(closedChoice);
  await gate.pipe(Deferred.succeed<Settled>({ photo: fresh }), Effect.runPromise);
  await fiber.pipe(Fiber.await, Effect.runPromise);
  expect(h.photo()).toBe(prior);
  expect(h.state()).toEqual(closedChoice);
});

test("starting a new generation invalidates an earlier run and ignores its late previews and result", async () => {
  const firstGate = await Effect.runPromise(Deferred.make<Settled>());
  const secondGate = await Effect.runPromise(Deferred.make<Settled>());
  const gates = [firstGate, secondGate];
  const emits: Array<(photo: Photo) => Effect.Effect<void>> = [];
  let index = 0;
  const h = host({
    generate: (_request, onPreview) => {
      emits.push(onPreview);
      const gate = gates[index];
      index += 1;
      return gate === undefined ? Effect.succeed({}) : Deferred.await(gate);
    },
  });
  h.choice().askGenerate();
  h.choice().generate();
  const firstFiber = Effect.runFork(h.runs[0] ?? Effect.void);
  await Effect.runPromise(Effect.yieldNow);

  h.choice().stop();
  h.choice().askGenerate();
  h.choice().generate();
  const secondFiber = Effect.runFork(h.runs[1] ?? Effect.void);
  await Effect.runPromise(Effect.yieldNow);

  // Stale run 1 preview and completion do not touch run 2's state or photo.
  await Effect.runPromise(emits[0]?.(draft1) ?? Effect.void);
  expect(h.state()).toEqual({ step: { kind: "generating" }, problem: "" });
  await firstGate.pipe(Deferred.succeed<Settled>({ photo: draft1 }), Effect.runPromise);
  await firstFiber.pipe(Fiber.await, Effect.runPromise);
  expect(h.state()).toEqual({ step: { kind: "generating" }, problem: "" });
  expect(h.photo()).toBe(prior);

  // Run 2 previews and settles normally.
  await Effect.runPromise(emits[1]?.(draft2) ?? Effect.void);
  expect(h.state()).toEqual({ step: { kind: "generating", preview: draft2 }, problem: "" });
  await secondGate.pipe(Deferred.succeed<Settled>({ photo: fresh }), Effect.runPromise);
  await secondFiber.pipe(Fiber.await, Effect.runPromise);
  expect(h.photo()).toBe(fresh);
  expect(h.state()).toEqual(closedChoice);
});

test("starting a choice directly interrupts any previous running choice", () => {
  const h = host();
  h.choice().askGenerate();
  h.choice().generate();
  expect(h.interrupts()).toBe(0);
  h.choice().take();
  expect(h.interrupts()).toBe(1);
});

test("camera, upload and generation persist immediately when delivery chooses persist", async () => {
  const persisted: Photo[] = [];
  let savedCalls = 0;
  let saveGate = await Effect.runPromise(Deferred.make<boolean>());
  const h = host({
    library: Effect.succeed({ photo: draft1 }),
    generate: (_request, onPreview) =>
      Effect.gen(function* () {
        yield* onPreview(draft2);
        return { photo: fresh };
      }),
    deliver: (photo) => ({
      kind: "persist",
      run: Effect.suspend(() => {
        persisted.push(photo);
        return Deferred.await(saveGate);
      }),
      onSaved: () => {
        savedCalls += 1;
      },
    }),
  });

  // Camera
  h.choice().take();
  const camFiber = Effect.runFork(h.runs.shift() ?? Effect.void);
  await Effect.runPromise(Effect.yieldNow);
  expect(h.state()).toEqual({ step: { kind: "saving" }, problem: "" });
  expect(h.photo()).toBe(prior);
  await saveGate.pipe(Deferred.succeed(true), Effect.runPromise);
  await camFiber.pipe(Fiber.await, Effect.runPromise);
  expect(h.state()).toEqual(closedChoice);
  expect(h.photo()).toBe(prior);
  expect(savedCalls).toBe(1);

  // Upload
  saveGate = await Effect.runPromise(Deferred.make<boolean>());
  h.choice().upload();
  const uploadFiber = Effect.runFork(h.runs.shift() ?? Effect.void);
  await Effect.runPromise(Effect.yieldNow);
  expect(h.state()).toEqual({ step: { kind: "saving" }, problem: "" });
  await saveGate.pipe(Deferred.succeed(true), Effect.runPromise);
  await uploadFiber.pipe(Fiber.await, Effect.runPromise);
  expect(h.state()).toEqual(closedChoice);
  expect(savedCalls).toBe(2);

  // Generation: previews never trigger persist; only the finished photo persists.
  saveGate = await Effect.runPromise(Deferred.make<boolean>());
  h.choice().askGenerate();
  h.choice().generate();
  const genFiber = Effect.runFork(h.runs.shift() ?? Effect.void);
  await Effect.runPromise(Effect.yieldNow);
  expect(h.state()).toEqual({ step: { kind: "saving" }, problem: "" });
  expect(persisted).toEqual([fresh, draft1, fresh]);
  await saveGate.pipe(Deferred.succeed(true), Effect.runPromise);
  await genFiber.pipe(Fiber.await, Effect.runPromise);
  expect(h.state()).toEqual(closedChoice);
  expect(h.photo()).toBe(prior);
  expect(savedCalls).toBe(3);
});

test("a failed immediate save reports saveFailed, keeps the prior photo and skips staging", async () => {
  let savedCalls = 0;
  const h = host({
    deliver: () => ({
      kind: "persist",
      run: Effect.succeed(false),
      onSaved: () => {
        savedCalls += 1;
      },
    }),
  });
  h.choice().take();
  await Effect.runPromise(h.runs.shift() ?? Effect.void);
  expect(h.photo()).toBe(prior);
  expect(savedCalls).toBe(0);
  expect(h.state()).toEqual({ step: { kind: "closed" }, problem: "saveFailed" });
});

test("leaving while saving lets the persist finish without touching stale state", async () => {
  const saveGate = await Effect.runPromise(Deferred.make<boolean>());
  let completed = false;
  let savedCalls = 0;
  const h = host({
    deliver: () => ({
      kind: "persist",
      run: Deferred.await(saveGate).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            completed = true;
          }),
        ),
      ),
      onSaved: () => {
        savedCalls += 1;
      },
    }),
  });
  h.choice().take();
  const fiber = Effect.runFork(h.runs.shift() ?? Effect.void);
  await Effect.runPromise(Effect.yieldNow);
  expect(h.state()).toEqual({ step: { kind: "saving" }, problem: "" });

  h.choice().stop();
  expect(h.state()).toEqual(closedChoice);
  const interrupting = fiber.pipe(Fiber.interrupt, Effect.runFork);
  await Effect.runPromise(Effect.yieldNow);
  expect(completed).toBe(false);
  await saveGate.pipe(Deferred.succeed(true), Effect.runPromise);
  await interrupting.pipe(Fiber.await, Effect.runPromise);
  expect(completed).toBe(true);
  expect(savedCalls).toBe(0);
  expect(h.state()).toEqual(closedChoice);
});

test("ignoring a stale completion closes without staging or persisting", () => {
  const h = host({
    deliver: () => ({ kind: "ignore" }),
  });
  h.choice().take();
  h.finish();
  expect(h.photo()).toBe(prior);
  expect(h.state()).toEqual(closedChoice);
});
