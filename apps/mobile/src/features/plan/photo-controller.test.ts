import { expect, test } from "bun:test";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type { ImagePickerResult } from "expo-image-picker";
import type { Photo } from "./photo";
import {
  type ChoicePorts,
  type ChoiceState,
  closedChoice,
  generating,
  PickFailed,
  photoChoice,
  picking,
  type Settled,
} from "./photo-controller";
import { GenerationRequestFixture } from "./photo-controller-fixture";

const prior: Photo = { bytes: new Uint8Array([9]), type: "image/png" };
const fresh: Photo = { bytes: new Uint8Array([1]), type: "image/jpeg" };

/** A host that keeps state and photo like the hook, running choices on demand. */
function host(overrides: Partial<ChoicePorts<never>> = {}) {
  let state: ChoiceState = closedChoice;
  let photo: Photo | undefined = prior;
  const runs: Effect.Effect<void>[] = [];
  const generated: unknown[] = [];
  let interrupts = 0;
  const choice = () =>
    photoChoice<never>({
      state,
      set: (next) => {
        state = next;
      },
      onPhoto: (next) => {
        photo = next;
      },
      start: (run) => {
        runs.push(run);
      },
      interrupt: () => {
        interrupts += 1;
      },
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
