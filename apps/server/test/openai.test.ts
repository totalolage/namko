import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import OpenAI from "openai";
import { geminiImage } from "../src/photos/gemini";
import { generateImage, limited } from "../src/photos/generation";
import { type OpenAIImages, openaiImage } from "../src/photos/openai";

const dish = { name: "Čočka", ingredients: ["Sůl"] };
const consent = { ...dish, fallback: "gemini" } as const;
const first = "/9j/4A==";
const second = "/9j/4Q==";
const done = "/9j/2Q==";
const bytes = (base64: string) => Uint8Array.fromBase64(base64);
const partial = (b64_json: string) => ({ type: "image_generation.partial_image", b64_json });
const completed = (b64_json: string) => ({ type: "image_generation.completed", b64_json });
const unused = () => Promise.reject(new Error("unused"));
async function* events(...items: ReadonlyArray<unknown>) {
  yield* items;
}
const streaming = (stream: OpenAIImages["stream"]) => openaiImage({ draw: unused, stream });

const collect = () => {
  const previews: Uint8Array[] = [];
  return { previews, preview: (jpeg: Uint8Array) => Effect.sync(() => previews.push(jpeg)) };
};

test("a preview callback streams partial JPEGs before the final image", async () => {
  const { previews, preview } = collect();
  const requests: Array<OpenAI.Images.ImageGenerateParamsStreaming> = [];
  let signal: AbortSignal | undefined;
  const draw = streaming((input, request) => {
    requests.push(input);
    signal = request.signal;
    return Promise.resolve(events(partial(first), partial(second), completed(done)));
  });
  const generate = generateImage({ primary: draw });
  expect(await Effect.runPromise(generate(dish, preview))).toEqual(bytes(done));
  expect(previews).toEqual([bytes(first), bytes(second)]);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    model: "gpt-image-2",
    size: "1152x768",
    quality: "medium",
    output_format: "jpeg",
    n: 1,
    stream: true,
    partial_images: 2,
  });
  expect(requests[0]?.prompt).toContain("Čočka");
  expect(signal?.aborted).toBe(true);
});

test("without a callback the request is not streamed", async () => {
  const kinds: string[] = [];
  const draw = openaiImage({
    draw: (input) => {
      kinds.push(`draw:${String(input.stream)}`);
      return Promise.resolve({ data: [{ b64_json: done }] });
    },
    stream: () => {
      kinds.push("stream");
      return unused();
    },
  });
  expect(await Effect.runPromise(draw("test"))).toEqual(bytes(done));
  expect(kinds).toEqual(["draw:undefined"]);
});

test("the provider may finish before sending any partial", async () => {
  const { previews, preview } = collect();
  const draw = streaming(() => Promise.resolve(events(completed(done), partial(first))));
  expect(await Effect.runPromise(draw("test", preview))).toEqual(bytes(done));
  expect(previews).toEqual([]);
});

test.each([
  ["a third partial", [partial(first), partial(first), partial(first), completed(done)]],
  ["a corrupt partial", [partial("AAAA"), completed(done)]],
  ["a corrupt final image", [partial(first), completed("AAAA")]],
  ["an unknown event", [{ type: "error", b64_json: done }]],
  ["a stream that ends early", [partial(first)]],
] as const)("%s fails closed without forwarding it", async (_, items) => {
  const { previews, preview } = collect();
  const draw = streaming(() => Promise.resolve(events(...items)));
  const error = await draw("test", preview).pipe(Effect.flip, Effect.runPromise);
  expect(error).toMatchObject({ status: 502, body: { error: "generation-failed" } });
  expect(previews.length).toBeLessThanOrEqual(2);
  for (const shown of previews) expect(shown.slice(0, 3)).toEqual(new Uint8Array([255, 216, 255]));
});

test("a refused stream request falls back with consent and Gemini sends no preview", async () => {
  const { previews, preview } = collect();
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const image = { inlineData: { mimeType: "image/png", data: png } };
  let streamed = 0;
  const generate = generateImage({
    primary: streaming(() =>
      Promise.reject(new OpenAI.APIError(429, {}, "private", new Headers())),
    ),
    fallback: geminiImage({
      draw: unused,
      stream: () => {
        streamed++;
        return Promise.resolve(
          events({ candidates: [{ content: { parts: [image] }, finishReason: "STOP" }] }),
        );
      },
    }),
  });
  const result = await Effect.runPromise(generate(consent, preview));
  expect(result.slice(0, 3)).toEqual(new Uint8Array([255, 216, 255]));
  expect(streamed).toBe(1);
  expect(previews).toEqual([]);
});

test("a stream that fails after a partial never falls back", async () => {
  const { previews, preview } = collect();
  async function* broken() {
    yield partial(first);
    await Promise.reject(new OpenAI.APIError(429, {}, "private", new Headers()));
  }
  let fallbacks = 0;
  const generate = generateImage({
    primary: streaming(() => Promise.resolve(broken())),
    fallback: geminiImage({
      draw: unused,
      stream: () => {
        fallbacks++;
        return unused();
      },
    }),
  });
  const error = await generate(consent, preview).pipe(Effect.flip, Effect.runPromise);
  expect(error).toMatchObject({ status: 502, body: { error: "generation-failed" } });
  expect(previews).toEqual([bytes(first)]);
  expect(fallbacks).toBe(0);
});

test("the deadline covers the whole stream and aborts the request", async () => {
  const { previews, preview } = collect();
  let signal: AbortSignal | undefined;
  async function* stalled() {
    yield partial(first);
    const aborted = Promise.withResolvers<void>();
    signal?.addEventListener("abort", () => aborted.resolve());
    await aborted.promise;
    throw new Error("aborted");
  }
  const draw = limited(
    generateImage({
      primary: streaming((_, request) => {
        signal = request.signal;
        return Promise.resolve(stalled());
      }),
    }),
  );
  const error = await Effect.gen(function* () {
    const fiber = yield* draw(dish, preview).pipe(Effect.flip, Effect.forkChild);
    yield* TestClock.adjust(89999);
    expect(signal?.aborted).toBe(false);
    yield* TestClock.adjust(1);
    return yield* Fiber.join(fiber);
  }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise);
  expect(error).toMatchObject({ status: 502, body: { error: "generation-failed" } });
  expect(signal?.aborted).toBe(true);
  expect(previews).toEqual([bytes(first)]);
});

test("streamed generations share the household limits", async () => {
  const { preview } = collect();
  let calls = 0;
  const draw = limited(
    generateImage({
      primary: streaming(() => {
        calls++;
        return Promise.resolve(events(completed(done)));
      }),
    }),
  );
  const results = await Effect.runPromise(
    Effect.all(Arr.replicate(draw(dish, preview), 10), { concurrency: 1 }),
  );
  expect(results).toHaveLength(10);
  expect((await draw(dish, preview).pipe(Effect.flip, Effect.runPromise)).status).toBe(429);
  expect(calls).toBe(10);
});
