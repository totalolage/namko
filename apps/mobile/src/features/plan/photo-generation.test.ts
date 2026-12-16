import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Str from "effect/String";
import {
  type GenerationReason,
  generatePhoto,
  generationReason,
  generationRequest,
  itemGenerationRequest,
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

const outcome = (client: HttpClient.HttpClient) =>
  Effect.runPromise(
    generatePhoto("https://namko.test", request).pipe(
      Effect.map((photo) => ({ photo })),
      Effect.catchTag("GenerationFailed", (error) => Effect.succeed({ reason: error.reason })),
      Effect.provideService(HttpClient.HttpClient, client),
    ),
  );

const jpeg = (status: number, body: Uint8Array, type = "image/jpeg") =>
  new Response(body, { status, headers: { "content-type": type } });

describe("generatePhoto", () => {
  test("posts the JSON request once and returns the JPEG bytes", async () => {
    const { seen, client } = run(() => jpeg(200, new Uint8Array([255, 216, 255])));
    expect(await outcome(client)).toEqual({
      photo: { type: "image/jpeg", bytes: new Uint8Array([255, 216, 255]) },
    });
    expect(seen).toHaveLength(1);
    const sent = seen[0];
    expect(sent?.method).toBe("POST");
    expect(sent?.url).toBe("https://namko.test/api/photos/generate");
    expect(sent?.headers).toMatchObject({ accept: "image/jpeg" });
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
});
