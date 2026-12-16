import { describe, expect, test } from "bun:test";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import type { FetchRequestInit } from "expo/fetch";
import type { Photo } from "./photo";
import {
  asFetch,
  type GenerationReason,
  generatePhoto,
  generationReason,
  generationRequest,
  itemGenerationRequest,
  streamLimits,
} from "./photo-generation";
import { emptyIngredient } from "./plan";

const named = (name: string) => ({ ...emptyIngredient, name });

describe("the generation request", () => {
  test("sends only the trimmed dish name and distinct, bounded ingredient names", () => {
    const draft = {
      name: "  Bramboráky ",
      ingredients: [named(" brambory "), named(""), named("  "), named("brambory"), named("vejce")],
    };
    expect(generationRequest("m1")(draft)).toEqual({
      ok: true,
      value: { membership: "m1", name: "Bramboráky", ingredients: ["brambory", "vejce"] },
    });
  });
  test("caps ingredient names at 64 and keeps names of exactly 256 characters", () => {
    const many = Array.from({ length: 70 }, (_, i) => named(`i${i}`));
    const result = generationRequest("m1")({ name: Str.repeat(256)("x"), ingredients: many });
    expect(result.ok && result.value.ingredients).toHaveLength(64);
    expect(result.ok && result.value.ingredients.at(-1)).toBe("i63");
  });
  test("refuses an overlong ingredient instead of silently omitting it", () => {
    expect(
      generationRequest("m1")({ name: "Polévka", ingredients: [named(Str.repeat(257)("x"))] }),
    ).toEqual({ ok: false, error: "nameLength" });
  });
  test("refuses a missing or overlong dish name", () => {
    expect(generationRequest("m1")({ name: "  ", ingredients: [] })).toEqual({
      ok: false,
      error: "name",
    });
    expect(generationRequest("m1")({ name: Str.repeat(257)("x"), ingredients: [] })).toEqual({
      ok: false,
      error: "nameLength",
    });
  });
});

describe("the ingredient generation request", () => {
  test("sends only the trimmed item name with the ingredient subject", () => {
    expect(itemGenerationRequest("m1")("  mouka ")).toEqual({
      ok: true,
      value: { membership: "m1", name: "mouka", ingredients: [], subject: "ingredient" },
    });
  });
  test("refuses a missing or overlong item name", () => {
    expect(itemGenerationRequest("m1")(" ")).toEqual({ ok: false, error: "itemName" });
    expect(itemGenerationRequest("m1")(Str.repeat(256)("x")).ok).toBe(true);
    expect(itemGenerationRequest("m1")(Str.repeat(257)("x"))).toEqual({
      ok: false,
      error: "nameLength",
    });
  });
});

test("statuses map to their reasons and only 200 succeeds", () => {
  expect(generationReason(200)).toBeUndefined();
  expect(generationReason(503)).toBe("unconfigured");
  expect(generationReason(429)).toBe("busy");
  expect(generationReason(502)).toBe("failed");
  expect(generationReason(400)).toBe("failed");
  expect(generationReason(401)).toBe("failed");
});

const request = { membership: "m1", name: "Chléb", ingredients: ["mouka"] };

const run = (respond: (request: HttpClientRequest.HttpClientRequest) => Response | undefined) => {
  const seen: HttpClientRequest.HttpClientRequest[] = [];
  const client = HttpClient.make((sent) => {
    seen.push(sent);
    const response = respond(sent);
    return response === undefined
      ? Effect.die("unreachable")
      : Effect.succeed(HttpClientResponse.fromWeb(sent, response));
  });
  const offline = HttpClient.make((sent) => {
    seen.push(sent);
    return Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({ request: sent, description: "offline" }),
      }),
    );
  });
  return { seen, client, offline };
};

const outcome = (
  client: HttpClient.HttpClient,
  onPreview?: (photo: Photo) => Effect.Effect<void>,
) =>
  Effect.runPromise(
    generatePhoto("https://namko.test", request, onPreview).pipe(
      Effect.map((photo) => ({ photo })),
      Effect.catchTag("GenerationFailed", (error) => Effect.succeed({ reason: error.reason })),
      Effect.provideService(HttpClient.HttpClient, client),
    ),
  );

const jpeg = (status: number, body: Uint8Array, type = "image/jpeg") =>
  new Response(body, { status, headers: { "content-type": type } });

const encoder = new TextEncoder();

type StreamBody = string | Uint8Array | ReadableStream<Uint8Array> | null;

const ndjson = (body: StreamBody, type = "application/x-ndjson", status = 200) =>
  new Response(body, { status, headers: { "content-type": type } });

const imageLine = (type: "preview" | "complete", bytes: Uint8Array) =>
  `{"type":"${type}","image":"${Base64.encode(bytes)}"}\n`;

const errorLine = (status: number) => `{"type":"error","status":${status}}\n`;

function controllableStream() {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let canceled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(next) {
      controller = next;
    },
    cancel() {
      canceled = true;
    },
  });
  return {
    stream,
    push: (chunk: string | Uint8Array) =>
      controller?.enqueue(chunk instanceof Uint8Array ? chunk : encoder.encode(chunk)),
    close: () => controller?.close(),
    error: (cause: unknown) => controller?.error(cause),
    canceled: () => canceled,
  };
}

describe("generatePhoto", () => {
  test("posts the JSON request once asking for NDJSON and still accepts a legacy JPEG response", async () => {
    const { seen, client } = run(() => jpeg(200, new Uint8Array([255, 216, 255])));
    expect(await outcome(client)).toEqual({
      photo: { type: "image/jpeg", bytes: new Uint8Array([255, 216, 255]) },
    });
    expect(seen).toHaveLength(1);
    const sent = seen[0];
    expect(sent?.method).toBe("POST");
    expect(sent?.url).toBe("https://namko.test/api/photos/generate");
    expect(sent?.headers).toMatchObject({ accept: "application/x-ndjson" });
    expect(sent?.body._tag).toBe("Uint8Array");
    const body = sent?.body._tag === "Uint8Array" ? sent.body : undefined;
    expect(body?.contentType).toBe("application/json");
    expect(new TextDecoder().decode(body?.body)).toBe(
      '{"membership":"m1","name":"Chléb","ingredients":["mouka"],"fallback":"gemini"}',
    );
  });
  test("an ingredient request posts its subject and no ingredients", async () => {
    const { seen, client } = run(() => jpeg(200, new Uint8Array([1])));
    const item = {
      membership: "m1",
      name: "mouka",
      ingredients: [],
      subject: "ingredient",
      instructions: "V misce",
    } as const;
    await Effect.runPromise(
      generatePhoto("https://namko.test", item).pipe(
        Effect.provideService(HttpClient.HttpClient, client),
      ),
    );
    const body = seen[0]?.body;
    expect(body?._tag === "Uint8Array" && new TextDecoder().decode(body.body)).toBe(
      '{"membership":"m1","name":"mouka","ingredients":[],"subject":"ingredient","instructions":"V misce","fallback":"gemini"}',
    );
  });
  test.each<[number, GenerationReason]>([
    [503, "unconfigured"],
    [402, "quota"],
    [429, "busy"],
    [502, "failed"],
    [500, "failed"],
  ])("status %d fails as %s without retrying", async (status, reason) => {
    const { seen, client } = run(() => jpeg(status, new Uint8Array([1])));
    expect(await outcome(client)).toEqual({ reason });
    expect(seen).toHaveLength(1);
  });
  test("a success that is not a bounded JPEG fails", async () => {
    expect(await outcome(run(() => jpeg(200, new Uint8Array())).client)).toEqual({
      reason: "failed",
    });
    expect(await outcome(run(() => jpeg(200, new Uint8Array([1]), "image/png")).client)).toEqual({
      reason: "failed",
    });
    expect(
      await outcome(run(() => jpeg(200, new Uint8Array([1]), "Image/JPEG; q=1")).client),
    ).toEqual({ photo: { type: "image/jpeg", bytes: new Uint8Array([1]) } });
  });
  test("an unreachable server fails as offline", async () => {
    const { seen, offline } = run(() => undefined);
    expect(await outcome(offline)).toEqual({ reason: "offline" });
    expect(seen).toHaveLength(1);
  });
  test("streams incremental previews before completion, even across arbitrary chunk splits", async () => {
    const source = controllableStream();
    const { client } = run(() => ndjson(source.stream, "Application/X-NDJSON; charset=utf-8"));
    const previews: Photo[] = [];
    const firstSeen = await Effect.runPromise(Deferred.make<void>());
    const secondSeen = await Effect.runPromise(Deferred.make<void>());
    const pending = outcome(client, (photo) =>
      Effect.gen(function* () {
        previews.push(photo);
        if (previews.length === 1) yield* Deferred.succeed(firstSeen, undefined);
        if (previews.length === 2) yield* Deferred.succeed(secondSeen, undefined);
      }),
    );
    const p1 = new Uint8Array([255, 216, 1]);
    const p2 = new Uint8Array([255, 216, 2, 3]);
    const done = new Uint8Array([255, 216, 255, 217]);
    source.push(imageLine("preview", p1));
    await firstSeen.pipe(Deferred.await, Effect.runPromise);
    expect(previews).toEqual([{ type: "image/jpeg", bytes: p1 }]);
    // Split the second preview across multiple chunks, including an empty chunk and a lone LF.
    const second = imageLine("preview", p2);
    source.push(new Uint8Array(0));
    source.push(Str.slice(0, 12)(second));
    source.push(Str.slice(12, second.length - 1)(second));
    source.push("\n");
    await secondSeen.pipe(Deferred.await, Effect.runPromise);
    expect(previews).toEqual([
      { type: "image/jpeg", bytes: p1 },
      { type: "image/jpeg", bytes: p2 },
    ]);
    source.push(imageLine("complete", done));
    source.close();
    expect(await pending).toEqual({ photo: { type: "image/jpeg", bytes: done } });
    expect(previews).toHaveLength(2);
  });
  test("handles complete without previews and stops at complete even with trailing lines in the same chunk", async () => {
    const done = new Uint8Array([1, 2, 3]);
    const previews: Photo[] = [];
    const { client } = run(() => ndjson(imageLine("complete", done)));
    expect(await outcome(client, (photo) => Effect.sync(() => previews.push(photo)))).toEqual({
      photo: { type: "image/jpeg", bytes: done },
    });
    expect(previews).toEqual([]);

    const p1 = new Uint8Array([9]);
    const trailing = new Uint8Array([8]);
    const batched = `${imageLine("preview", p1)}${imageLine("complete", done)}${imageLine("preview", trailing)}${errorLine(500)}`;
    const batchedPreviews: Photo[] = [];
    expect(
      await outcome(run(() => ndjson(batched)).client, (photo) =>
        Effect.sync(() => batchedPreviews.push(photo)),
      ),
    ).toEqual({ photo: { type: "image/jpeg", bytes: done } });
    expect(batchedPreviews).toEqual([{ type: "image/jpeg", bytes: p1 }]);
  });
  test.each<[number, GenerationReason]>([
    [503, "unconfigured"],
    [402, "quota"],
    [429, "busy"],
    [502, "failed"],
    [500, "failed"],
    [200, "failed"],
  ])(
    "an NDJSON error line with status %d fails as %s without returning previews",
    async (status, reason) => {
      const previews: Photo[] = [];
      const body = `${imageLine("preview", new Uint8Array([7]))}${errorLine(status)}`;
      expect(
        await outcome(run(() => ndjson(body)).client, (photo) =>
          Effect.sync(() => previews.push(photo)),
        ),
      ).toEqual({ reason });
      expect(previews).toEqual([{ type: "image/jpeg", bytes: new Uint8Array([7]) }]);
    },
  );
  test.each<[string, StreamBody]>([
    ["null body", null],
    ["empty body", ""],
    ["blank line", "\n"],
    ["preview only without complete", imageLine("preview", new Uint8Array([1]))],
    ["unterminated complete line", Str.slice(0, -1)(imageLine("complete", new Uint8Array([1])))],
    ["truncated trailing frame", `${imageLine("preview", new Uint8Array([1]))}{"type":"complete"`],
    ["invalid UTF-8", new Uint8Array([0xff, 0xfe, 0x0a])],
    ["invalid JSON", "not json\n"],
    ["unknown frame type", '{"type":"other","image":"AQ=="}\n'],
    ["invalid base64", '{"type":"complete","image":"!!!"}\n'],
    ["empty complete image", '{"type":"complete","image":""}\n'],
    ["empty preview image", '{"type":"preview","image":""}\n'],
    ["non-integer error status", '{"type":"error","status":429.5}\n'],
    ["string error status", '{"type":"error","status":"429"}\n'],
  ])("rejects %s without returning partials", async (_label, body) => {
    expect(await outcome(run(() => ndjson(body)).client)).toEqual({ reason: "failed" });
  });
  test("fails when the NDJSON stream errors mid-transfer", async () => {
    const failing = controllableStream();
    const pending = outcome(run(() => ndjson(failing.stream)).client);
    failing.error(new Error("reset"));
    expect(await pending).toEqual({ reason: "failed" });
  });
  test("bounds NDJSON line length and preview count", async () => {
    // Unterminated line exceeding maxLineBytes across chunks fails immediately without EOF.
    const longOpen = controllableStream();
    const pendingLong = outcome(run(() => ndjson(longOpen.stream)).client);
    const half = Math.floor(streamLimits.maxLineBytes / 2) + 1;
    longOpen.push(new Uint8Array(half).fill(0x61));
    longOpen.push(new Uint8Array(half).fill(0x61));
    expect(await pendingLong).toEqual({ reason: "failed" });

    // Terminated line exceeding maxLineBytes fails.
    const terminated = new Uint8Array(streamLimits.maxLineBytes + 2).fill(0x61);
    terminated[terminated.length - 1] = 0x0a;
    expect(await outcome(run(() => ndjson(terminated)).client)).toEqual({ reason: "failed" });

    // More than maxPreviews preview lines fails before reaching complete.
    const tooMany = `${Str.repeat(streamLimits.maxPreviews + 1)(imageLine("preview", new Uint8Array([1])))}${imageLine("complete", new Uint8Array([2]))}`;
    expect(await outcome(run(() => ndjson(tooMany)).client)).toEqual({ reason: "failed" });
  });
  test("interrupting mid-stream aborts the fetch signal and cancels the stream", async () => {
    const source = controllableStream();
    const previewSeen = await Effect.runPromise(Deferred.make<void>());
    let capturedSignal: FetchRequestInit["signal"];
    const fakeExpo = (_input: string | URL, init?: FetchRequestInit) => {
      capturedSignal = init?.signal;
      return Effect.runPromise(Effect.succeed(ndjson(source.stream)));
    };
    const fiber = Effect.runFork(
      generatePhoto("https://namko.test", request, () =>
        previewSeen.pipe(Deferred.succeed<void>(undefined), Effect.asVoid),
      ).pipe(
        Effect.provideService(FetchHttpClient.Fetch, asFetch(fakeExpo)),
        Effect.provide(FetchHttpClient.layer),
      ),
    );
    source.push(imageLine("preview", new Uint8Array([5])));
    await previewSeen.pipe(Deferred.await, Effect.runPromise);
    expect(capturedSignal?.aborted).toBe(false);
    await fiber.pipe(Fiber.interrupt, Effect.runPromise);
    expect(capturedSignal?.aborted).toBe(true);
    expect(source.canceled()).toBe(true);
  });
  test("asFetch preserves credentials, auth headers and streaming through FetchHttpClient layers", async () => {
    const calls: Array<{ readonly url: string; readonly init: FetchRequestInit | undefined }> = [];
    const done = new Uint8Array([4, 5, 6]);
    const fakeExpo = (input: string | URL, init?: FetchRequestInit) => {
      calls.push({ url: String(input), init });
      return Effect.runPromise(Effect.succeed(ndjson(imageLine("complete", done))));
    };
    const androidLayer = Layer.effect(
      HttpClient.HttpClient,
      HttpClient.HttpClient.pipe(
        Effect.map((base) =>
          base.pipe(
            HttpClient.mapRequest(
              HttpClientRequest.setHeaders({
                authorization: "Bearer android-secret",
                "x-namko-app-version": "1/3",
              }),
            ),
          ),
        ),
      ),
    ).pipe(
      Layer.provide(
        FetchHttpClient.layer.pipe(
          Layer.provide(
            Layer.succeed(FetchHttpClient.RequestInit, {
              credentials: "omit",
              redirect: "manual",
            }),
          ),
        ),
      ),
    );
    const androidPhoto = await Effect.runPromise(
      generatePhoto("https://namko.test", request).pipe(
        Effect.provideService(FetchHttpClient.Fetch, asFetch(fakeExpo)),
        Effect.provide(androidLayer),
      ),
    );
    expect(androidPhoto).toEqual({ type: "image/jpeg", bytes: done });
    expect(calls[0]?.url).toBe("https://namko.test/api/photos/generate");
    expect(calls[0]?.init?.credentials).toBe("omit");
    expect(calls[0]?.init?.redirect).toBe("manual");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.headers).toMatchObject({
      accept: "application/x-ndjson",
      authorization: "Bearer android-secret",
      "x-namko-app-version": "1/3",
    });

    const webLayer = FetchHttpClient.layer.pipe(
      Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { credentials: "include" })),
    );
    await Effect.runPromise(
      generatePhoto("https://namko.test", request).pipe(
        Effect.provideService(FetchHttpClient.Fetch, asFetch(fakeExpo)),
        Effect.provide(webLayer),
      ),
    );
    expect(calls[1]?.init?.credentials).toBe("include");

    expect(asFetch(fakeExpo).preconnect).toBe(globalThis.fetch.preconnect);
  });
});
