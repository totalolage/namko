import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { createClient } from "../../../packages/core/src/client";
import { createMemoryStore } from "../../../packages/core/src/client-store";
import type { GenerationRefusal } from "../src/household";
import { generationRefusal, makeHousehold } from "../src/local/household";

const origin = "https://namko.test";

const Generation = Schema.fromJsonString(
  Schema.Struct({
    membership: Schema.String,
    name: Schema.String,
    ingredients: Schema.Array(Schema.String),
    subject: Schema.optionalKey(Schema.String),
    fallback: Schema.String,
  }),
);

interface Sent {
  readonly type: string | null;
  readonly body: typeof Generation.Type;
}
const sent: Sent[] = [];

/** The household server; a generation answers with the status the dish name asks for. */
const respond = async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.pathname === "/api/household")
    return Response.json({ status: "active", membership: "m" });
  if (url.pathname === "/api/sync/pull")
    return Response.json({ operations: [], cursor: 0, more: false });
  if (url.pathname !== "/api/photos/generate") return Response.json({});
  const body = await Effect.runPromise(Schema.decodeEffect(Generation)(await request.text()));
  sent.push({ type: request.headers.get("content-type"), body });
  const { name } = body;
  if (name === "Lívance" || name === "Mléko")
    return new Response(new Uint8Array([0xff, 0xd8]), {
      headers: { "content-type": "image/jpeg" },
    });
  if (name === "Prázdné") return new Response(new Uint8Array(), { status: 200 });
  return Response.json({ error: "x" }, { status: Number(name) });
};

const transport = FetchHttpClient.layer.pipe(
  Layer.provide(
    Layer.succeed(FetchHttpClient.Fetch)(Object.assign(respond, { preconnect: () => undefined })),
  ),
);

test("statuses map to the refusals the editor explains", () => {
  const expected: ReadonlyArray<readonly [number, GenerationRefusal]> = [
    [400, "invalid"],
    [401, "stale"],
    [403, "stale"],
    [402, "quota"],
    [429, "busy"],
    [502, "failed"],
    [503, "unconfigured"],
    [500, "failed"],
    [404, "failed"],
  ];
  for (const [status, reason] of expected) expect(generationRefusal(status)).toBe(reason);
});

test("a generation posts only the membership, names, subject and Gemini fallback as JSON", () =>
  Effect.gen(function* () {
    const client = createClient({
      origin,
      platform: "web",
      store: Effect.succeed(createMemoryStore()),
    });
    const home = yield* makeHousehold(
      { origin, platform: "web", navigate: () => undefined, reconnects: Stream.never },
      client,
    );
    // Before the household is ready nothing is sent.
    const early = yield* Effect.flip(home.generatePhoto({ name: "Lívance", ingredients: [] }));
    expect(early.reason).toBe("stale");
    yield* home.states.pipe(
      Stream.filter((s) => s.status === "ready"),
      Stream.runHead,
      Effect.timeout("3 seconds"),
    );
    sent.length = 0;
    const bytes = yield* home.generatePhoto({ name: "Lívance", ingredients: ["Mléko", "Vejce"] });
    expect(bytes).toEqual(new Uint8Array([0xff, 0xd8]));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.type).toStartWith("application/json");
    expect(sent[0]?.body).toEqual({
      membership: "m",
      name: "Lívance",
      ingredients: ["Mléko", "Vejce"],
      fallback: "gemini",
    });
    // A household item is sent as its name alone, marked as an ingredient.
    sent.length = 0;
    yield* home.generatePhoto({ name: "Mléko", ingredients: [], subject: "ingredient" });
    expect(sent[0]?.body).toEqual({
      membership: "m",
      name: "Mléko",
      ingredients: [],
      subject: "ingredient",
      fallback: "gemini",
    });
    const empty = yield* Effect.flip(home.generatePhoto({ name: "Prázdné", ingredients: [] }));
    expect(empty.reason).toBe("failed");
    for (const [status, reason] of [
      ["402", "quota"],
      ["429", "busy"],
      ["502", "failed"],
      ["503", "unconfigured"],
      ["400", "invalid"],
    ] as const) {
      sent.length = 0;
      const refused = yield* Effect.flip(home.generatePhoto({ name: status, ingredients: [] }));
      expect(refused.reason).toBe(reason);
      // A refusal is final: the adapter never asks again on its own.
      expect(sent).toHaveLength(1);
    }
  }).pipe(Effect.scoped, Effect.provide(transport), Effect.runPromise));
