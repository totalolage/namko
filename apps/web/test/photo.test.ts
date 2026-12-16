import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { dishLimits, dishOf } from "../../../packages/core/src/recipe-image";
import { AppMessage } from "../src/app/messages";
import { type PhotoSource, PhotoWork } from "../src/app/photo";
import {
  type Dish,
  GenerationError,
  type GenerationRefusal,
  Household,
  HouseholdError,
} from "../src/household";

const line = (name: string) => ({ item: "", name, amount: "", unit: "" });

test("a generation sends the trimmed dish name and distinct ingredient names in order", () => {
  expect(dishOf({ name: "   ", ingredients: [line("Mléko")] })).toEqual({ _tag: "Unnamed" });
  expect(
    dishOf({
      name: "  Lívance ",
      ingredients: [line(" Mléko "), line(""), line("  "), line("Vejce"), line("Mléko")],
    }),
  ).toEqual({ _tag: "Ready", dish: { name: "Lívance", ingredients: ["Mléko", "Vejce"] } });
  expect(dishOf({ name: "Voda", ingredients: [] })).toEqual({
    _tag: "Ready",
    dish: { name: "Voda", ingredients: [] },
  });
});

test("a generation keeps the server's limits at their boundaries", () => {
  const longest = Str.repeat(dishLimits.length)("a");
  const over = `${longest}a`;
  expect(dishOf({ name: longest, ingredients: [line(longest)] })._tag).toBe("Ready");
  expect(dishOf({ name: over, ingredients: [] })).toEqual({ _tag: "TooLong" });
  expect(dishOf({ name: "Polévka", ingredients: [line(over)] })).toEqual({ _tag: "TooLong" });
  const many = Arr.makeBy(dishLimits.ingredients + 1, (i) => line(`Surovina ${i}`));
  const capped = dishOf({ name: "Guláš", ingredients: many });
  const sent = capped._tag === "Ready" ? capped.dish.ingredients : [];
  expect(sent).toHaveLength(dishLimits.ingredients);
  expect(sent.at(-1)).toBe("Surovina 63");
});

interface Calls {
  readonly stored: File[];
  readonly generated: Dish[];
}

const run = (
  source: PhotoSource,
  options: {
    readonly photo?: HouseholdError;
    readonly generate?: GenerationRefusal;
  } = {},
) => {
  const calls: Calls = { stored: [], generated: [] };
  const fake = Layer.succeed(
    Household,
    Household.of({
      states: Stream.empty,
      send: () => Effect.void,
      sync: Effect.void,
      photo: (file) =>
        Effect.sync(() => calls.stored.push(file)).pipe(
          Effect.andThen(options.photo === undefined ? Effect.succeed("p1") : options.photo),
        ),
      generatePhoto: (asked) =>
        Effect.sync(() => calls.generated.push(asked)).pipe(
          Effect.andThen(
            options.generate === undefined
              ? Effect.succeed(new Uint8Array([0xff, 0xd8, 0xff]))
              : GenerationError.make({ reason: options.generate, detail: "refused" }),
          ),
        ),
      signIn: Effect.void,
      signOut: Effect.void,
      members: Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
      invite: () => Effect.void,
      decide: () => Effect.void,
      remove: () => Effect.void,
    }),
  );
  return PhotoWork.make({ source }).effect.pipe(
    Effect.provide(PhotoWork.layer.pipe(Layer.provide(fake))),
    Effect.map((message) => ({ message, calls })),
    Effect.runPromise,
  );
};

/** Runs one case after another. */
const each = <A, B>(inputs: ReadonlyArray<A>, f: (input: A) => Promise<B>) =>
  Effect.runPromise(
    Effect.forEach(inputs, (input) => Effect.promise(() => f(input)), { concurrency: 1 }),
  );

const jpeg = new File([new Uint8Array([1, 2, 3])], "a.jpg", { type: "image/jpeg" });

test("a chosen photo is queued and previewed locally", async () => {
  const { message, calls } = await run({ _tag: "Chosen", file: jpeg });
  expect(message._tag).toBe("UploadedPhoto");
  expect(message._tag === "UploadedPhoto" && message.photo).toBe("p1");
  expect(message._tag === "UploadedPhoto" && message.preview).toStartWith("blob:");
  expect(calls.stored).toEqual([jpeg]);
});

test("files the upload cannot take are refused before queueing", async () => {
  const cases = [
    new File([], "empty.jpg", { type: "image/jpeg" }),
    new File(["GIF89a"], "a.gif", { type: "image/gif" }),
    new File([new Uint8Array(10 * 1024 * 1024 + 1)], "huge.jpg", { type: "image/jpeg" }),
  ];
  const results = await each(cases, (file) => run({ _tag: "Chosen", file }));
  for (const { message, calls } of results) {
    expect(message).toEqual(AppMessage.FailedPhoto({ reason: "invalid" }));
    expect(calls.stored).toEqual([]);
  }
  const untyped = new File(["x"], "photo.heic");
  expect((await run({ _tag: "Chosen", file: untyped })).message._tag).toBe("UploadedPhoto");
});

test("a queueing failure keeps its reason", async () => {
  const offline = HouseholdError.make({ reason: "offline", detail: "offline" });
  const { message } = await run({ _tag: "Chosen", file: jpeg }, { photo: offline });
  expect(message).toEqual(AppMessage.FailedPhoto({ reason: "offline" }));
});

const dish = { name: "Lívance", ingredients: ["Mléko"] };

test("a generated photo goes through the usual upload path as a JPEG", async () => {
  const { message, calls } = await run({ _tag: "Generated", dish });
  expect(message._tag).toBe("UploadedPhoto");
  expect(calls.generated).toEqual([dish]);
  const [stored] = calls.stored;
  expect(stored?.type).toBe("image/jpeg");
  expect(new Uint8Array((await stored?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(
    new Uint8Array([0xff, 0xd8, 0xff]),
  );
});

test("each generation refusal is reported once, without a retry or an upload", async () => {
  const reasons: GenerationRefusal[] = [
    "offline",
    "stale",
    "invalid",
    "unconfigured",
    "quota",
    "busy",
    "failed",
  ];
  const results = await each(reasons, (reason) =>
    run({ _tag: "Generated", dish }, { generate: reason }),
  );
  for (const [index, { message, calls }] of results.entries()) {
    expect(message).toEqual(AppMessage.FailedGeneratePhoto({ reason: reasons[index] ?? "failed" }));
    expect(calls.generated).toHaveLength(1);
    expect(calls.stored).toEqual([]);
  }
});
