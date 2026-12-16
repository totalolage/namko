import { expect, test } from "bun:test";
import { ApiError as GoogleError } from "@google/genai";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import OpenAI from "openai";
import { geminiImage } from "../src/photos/gemini";
import { generateImage, limited } from "../src/photos/generation";

const dish = { name: "Čočka", ingredients: ["Sůl"] };
const consent = { ...dish, fallback: "gemini" } as const;
const refuse = (status: number) => () =>
  Promise.reject(new OpenAI.APIError(status, {}, "private", new Headers()));
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const image = { inlineData: { mimeType: "image/png", data: png } };
const result = {
  candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, ...image }, image] } }],
};

test("a successful primary never contacts Google", async () => {
  let calls = 0;
  const draw = generateImage(
    consent,
    async () => ({ data: [{ b64_json: "/9j/2Q==" }] }),
    geminiImage(() => {
      calls++;
      return Promise.resolve(result);
    }),
  );
  expect(await Effect.runPromise(draw)).toEqual(new Uint8Array([255, 216, 255, 217]));
  expect(calls).toBe(0);
});

test.each([402, 429, 500, 502, 503])(
  "OpenAI %d falls back once with the same prompt and returns JPEG",
  async (status) => {
    const prompts: string[] = [];
    const draw = generateImage(
      consent,
      (input) => {
        prompts.push(input.prompt);
        return refuse(status)();
      },
      geminiImage((input) => {
        prompts.push(String(input.contents));
        expect(input.model).toBe("gemini-nano-banana-3");
        expect(input.config?.imageConfig).toEqual({ aspectRatio: "3:2", imageSize: "1K" });
        return Promise.resolve(result);
      }),
    );
    const bytes = await Effect.runPromise(draw);
    expect(bytes.slice(0, 3)).toEqual(new Uint8Array([255, 216, 255]));
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toBe(prompts[0]);
    expect(prompts[0]).toContain("Čočka");
    expect(prompts[0]).not.toContain("fallback");
  },
);

test("no fallback without consent or after a refusal, timeout or corrupt success", async () => {
  let calls = 0;
  const fallback = geminiImage(() => {
    calls++;
    return Promise.resolve(result);
  });
  const failures = await Effect.runPromise(
    Effect.forEach(
      [
        generateImage(dish, refuse(429), fallback),
        generateImage(consent, refuse(400), fallback),
        generateImage(consent, refuse(504), fallback),
        generateImage(consent, () => Promise.reject(new Error("timeout")), fallback),
        generateImage(consent, async () => ({ data: [] }), fallback),
      ],
      Effect.flip,
      { concurrency: 1 },
    ),
  );
  expect(Arr.map(failures, (f) => f.status)).toEqual([429, 502, 502, 502, 502]);
  expect(calls).toBe(0);
});

test.each([
  [429, "-FreeTier", 402],
  [429, "throttled", 429],
  [402, "credit", 402],
  [500, "private", 502],
] as const)("Gemini %d %s is sanitized", async (status, message, expected) => {
  const fallback = geminiImage(() => Promise.reject(new GoogleError({ status, message })));
  const error = await generateImage(consent, refuse(429), fallback).pipe(
    Effect.flip,
    Effect.runPromise,
  );
  expect(error.status).toBe(expected);
  expect(error.body["error"]).toBe(
    expected === 402
      ? "generation-quota"
      : expected === 429
        ? "generation-busy"
        : "generation-failed",
  );
});

test("blocked, duplicate and unreadable images fail closed", async () => {
  for (const candidate of [
    { finishReason: "SAFETY", content: { parts: [image] } },
    { finishReason: "STOP", content: { parts: [image, image] } },
    {
      finishReason: "STOP",
      content: { parts: [{ inlineData: { mimeType: "image/png", data: "AAAA" } }] },
    },
  ]) {
    const fallback = geminiImage(() => Promise.resolve({ candidates: [candidate] }));
    const error = await fallback("test").pipe(Effect.flip, Effect.runPromise);
    expect(error.status).toBe(502);
  }
});

test("the household cap counts confirmed requests and never triggers fallback itself", async () => {
  let calls = 0;
  const fallback = geminiImage(() => {
    calls++;
    return Promise.resolve(result);
  });
  const draw = limited((input) => generateImage(input, refuse(429), fallback));
  await Effect.runPromise(
    Effect.all(
      Array.from({ length: 10 }, () => draw(consent)),
      { concurrency: 1 },
    ),
  );
  expect((await draw(consent).pipe(Effect.flip, Effect.runPromise)).status).toBe(429);
  expect(calls).toBe(10);
});
