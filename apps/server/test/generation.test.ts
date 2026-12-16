import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import OpenAI from "openai";
import { Generation, generateImage, limited } from "../src/photos/generation";
import { run, startWithGeneration } from "./harness";

const dish = { name: "Krabí salát", ingredients: ["Kukuřice", "Surimi"] };
const jpeg = new Uint8Array([255, 216, 255, 217]);

test("a draft preview uses only the dish and ingredients and does not store a photo", async () => {
  const account = "cook@example.test";
  const prompts: string[] = [];
  const choices: Array<string | undefined> = [];
  const harness = await startWithGeneration({
    seed: account,
    generation: Layer.succeed(Generation, {
      generate: limited((input) =>
        generateImage(input, (request) => {
          choices.push(input.fallback);
          prompts.push(request.prompt);
          expect(request.output_format).toBe("jpeg");
          return Promise.resolve({ data: [{ b64_json: "/9j/2Q==" }] });
        }),
      ),
    }),
  });
  try {
    const cook = harness.as(account);
    const membership = await Effect.runPromise(cook.membership);
    const body = new Uint8Array(
      await Response.json({ ...dish, membership, notes: "private" }).arrayBuffer(),
    );
    const response = await Effect.runPromise(
      cook.request("POST", "/api/photos/generate", { body, type: "application/json" }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(await response.bytes()).toEqual(jpeg);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("gouache");
    expect(prompts[0]).toContain(dish.name);
    expect(prompts[0]).toContain("Kukuřice");
    for (const value of ["private", account, membership]) expect(prompts[0]).not.toContain(value);
    const ingredient = {
      fallback: "gemini",
      membership,
      name: "Mrkev",
      subject: "ingredient",
      ingredients: [],
    };
    const request = async (value: {
      readonly subject: string;
      readonly fallback?: string;
      readonly ingredients: readonly string[];
      readonly notes?: string;
      readonly name: string;
      readonly membership: string;
    }) =>
      Effect.runPromise(
        cook.request("POST", "/api/photos/generate", {
          body: new Uint8Array(await Response.json(value).arrayBuffer()),
          type: "application/json",
        }),
      );
    expect((await request({ ...ingredient, ingredients: ["private"] })).status).toBe(400);
    expect((await request({ ...ingredient, fallback: "unknown" })).status).toBe(400);
    expect((await request({ ...ingredient, subject: "other" })).status).toBe(400);
    expect((await request({ ...ingredient, notes: "private" })).status).toBe(200);
    expect(prompts).toHaveLength(2);
    expect(choices).toEqual([undefined, "gemini"]);
    expect(prompts[1]).not.toContain("fallback");
    expect(prompts[1]).toContain("single grocery ingredient");
    expect(prompts[1]).toContain("Mrkev");
    expect(prompts[1]).toContain("gouache");
    for (const value of ["private", account, membership, dish.name, "Kukuřice"])
      expect(prompts[1]).not.toContain(value);
    expect(await Effect.runPromise(harness.sql("SELECT * FROM photo"))).toEqual([]);
  } finally {
    await harness.close();
  }
});

test(
  "bad output and upstream failures are sanitized and never retried",
  run(
    Effect.gen(function* () {
      const failures = yield* Effect.all(
        [
          generateImage(dish, () => Promise.reject(new Error("upstream detail"))).pipe(Effect.flip),
          generateImage(dish, () => Promise.resolve({ data: [] })).pipe(Effect.flip),
          generateImage(dish, () => Promise.resolve({ data: [{ b64_json: "AAAA" }] })).pipe(
            Effect.flip,
          ),
        ],
        { concurrency: 1 },
      );
      for (const failure of failures) {
        expect(failure.status).toBe(502);
        expect(failure.body).toEqual({ error: "generation-failed" });
      }
    }).pipe(Effect.orDie),
  ),
);

test(
  "concurrent generation is rejected and the hourly allowance caps paid calls",
  run(
    Effect.gen(function* () {
      const generate = limited(() => Effect.as(Effect.yieldNow, jpeg));
      const results = yield* Effect.all([generate(dish), generate(dish).pipe(Effect.flip)], {
        concurrency: 2,
      });
      expect(results[0]).toEqual(jpeg);
      expect(results[1].status).toBe(429);
      yield* Effect.all(Arr.replicate(generate(dish), 9), { concurrency: 1 });
      const failure = yield* Effect.flip(generate(dish));
      expect(failure.status).toBe(429);
    }).pipe(Effect.orDie),
  ),
);

test("an absent or blank server key disables generation without contacting OpenAI", async () => {
  for (const settings of [{}, { OPENAI_API_KEY: "  " }]) {
    const layer = Generation.layer.pipe(
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings))),
    );
    const result = await Effect.flatMap(Generation, (generator) => generator.generate(dish)).pipe(
      Effect.flip,
      Effect.provide(layer),
      Effect.runPromise,
    );
    expect(result.status).toBe(503);
  }
});

test.each([
  { code: "credit_balance_exhausted", type: "insufficient_quota" },
  { code: "insufficient_quota", type: "other" },
  { code: "other", type: "insufficient_quota" },
])("exhausted provider quota is distinct from temporary throttling (%o)", async (detail) => {
  const rejection = new OpenAI.APIError(429, detail, "private provider detail", new Headers());
  const error = await generateImage(dish, () => Promise.reject(rejection)).pipe(
    Effect.flip,
    Effect.runPromise,
  );
  expect(error.status).toBe(402);
  expect(error.body).toEqual({ error: "generation-quota" });
});

test("a provider limit returns a single busy response and releases the active slot", async () => {
  const rejection = new OpenAI.APIError(429, {}, "provider detail", new Headers());
  let attempts = 0;
  const draw = limited((input) =>
    generateImage(input, () => {
      attempts += 1;
      return attempts === 1
        ? Promise.reject(rejection)
        : Promise.resolve({ data: [{ b64_json: "/9j/2Q==" }] });
    }),
  );
  const error = await draw(dish).pipe(Effect.flip, Effect.runPromise);
  expect(error.status).toBe(429);
  expect(error.body).toEqual({ error: "generation-busy" });
  expect(attempts).toBe(1);
  expect(await Effect.runPromise(draw(dish))).toEqual(jpeg);
});
