import { afterEach, beforeEach, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { dishLimits } from "../../../packages/core/src/recipe-image";
import { type Harness, run, startHarness } from "./harness";

let harness: Harness;
let root = "";
const rootEmail = "root@example.test";
beforeEach(async () => {
  harness = await startHarness(rootEmail);
  root = await Effect.runPromise(harness.as(rootEmail).membership);
});
afterEach(() => harness.close());

const sha256 = /^[0-9a-f]{64}$/;
const bytes = (text: string) => new TextEncoder().encode(text);
const put = (email: string, path: string, body: Uint8Array<ArrayBuffer>, type = "image/jpeg") =>
  harness.as(email).request("PUT", path, { body, type });
const json = (response: Response) => Effect.promise(() => response.json());

test(
  "photo uploads are idempotent per ID and served only to members",
  run(
    Effect.gen(function* () {
      const path = `/api/photos/soup-1?membership=${root}`;
      const first = yield* put(rootEmail, path, bytes("jpeg bytes"));
      expect(first.status).toBe(201);
      const stored = yield* json(first);
      expect(stored).toEqual({ id: "soup-1", sha256: expect.stringMatching(sha256) });
      // An interrupted upload is retried whole.
      const retry = yield* put(rootEmail, path, bytes("jpeg bytes"));
      const value1 = yield* json(retry);
      expect([retry.status, value1]).toEqual([200, stored]);
      const conflict = yield* put(rootEmail, path, bytes("other"));
      const value2 = yield* json(conflict);
      expect([conflict.status, value2]).toEqual([422, { error: "photo-conflict" }]);

      const download = yield* harness.as(rootEmail).request("GET", "/api/photos/soup-1");
      expect(download.status).toBe(200);
      expect(download.headers.get("content-type")).toBe("image/jpeg");
      expect(download.headers.get("cache-control")).toBe("private, no-store");
      const value3 = yield* Effect.promise(() => download.text());
      expect(value3).toBe("jpeg bytes");
      const value4 = yield* harness.as(rootEmail).request("GET", "/api/photos/missing");
      expect(value4.status).toBe(404);
      const value5 = yield* harness
        .as("stranger@example.test")
        .request("GET", "/api/photos/soup-1");
      expect(value5.status).toBe(403);
      const value6 = yield* harness.anonymous.request("GET", "/api/photos/soup-1");
      expect(value6.status).toBe(401);
    }),
  ),
);

test(
  "photo uploads validate type, size, ID and membership",
  run(
    Effect.gen(function* () {
      const path = `/api/photos/p?membership=${root}`;
      const statuses = yield* Effect.all(
        [
          put(rootEmail, path, bytes("x"), "text/plain"),
          put(rootEmail, path, new Uint8Array()),
          put(rootEmail, `/api/photos/bad%20id?membership=${root}`, bytes("x")),
          put(rootEmail, "/api/photos/p", bytes("x")),
          put(rootEmail, path, new Uint8Array(10 * 1024 * 1024 + 1)),
          put("stranger@example.test", path, bytes("x")),
          put(rootEmail, "/api/photos/p?membership=other", bytes("x"), "image/png; charset=binary"),
          put(rootEmail, path, bytes("x"), "image/webp"),
        ],
        { concurrency: 1 },
      );
      expect(Arr.map(statuses, (response) => response.status)).toEqual([
        400, 400, 400, 400, 413, 403, 403, 201,
      ]);
    }),
  ),
);

test(
  "generation requires a current member, bounded recipe data and server configuration",
  run(
    Effect.gen(function* () {
      const path = "/api/photos/generate";
      const member = harness.as(rootEmail);
      const dish = { membership: root, name: "Krabí salát", ingredients: ["Kukuřice"] };
      const ingredient = {
        membership: root,
        subject: "ingredient",
        name: "Mrkev",
        ingredients: [],
      };
      const post = (body: Schema.Json) => member.call("POST", path, body);
      const responses = yield* Effect.all(
        [
          harness.anonymous.call("POST", path, dish),
          harness.as("guest@example.test").call("POST", path, dish),
          post({ ...dish, membership: "stale" }),
          post({ ...dish, name: " " }),
          post({ ...dish, ingredients: [Str.repeat("x", dishLimits.length + 1)] }),
          post({ ...dish, ingredients: Arr.replicate("x", dishLimits.ingredients + 1) }),
          post({ ...dish, instructions: "" }),
          post({ ...dish, instructions: "   " }),
          post({ ...dish, instructions: " V misce" }),
          post({ ...dish, instructions: "V misce " }),
          post({ ...dish, instructions: "\nV misce" }),
          post({ ...dish, instructions: Str.repeat("x", dishLimits.instructions + 1) }),
          post({ ...dish, instructions: null }),
          post({ ...dish, instructions: 42 }),
          post({ ...ingredient, ingredients: ["Sůl"], instructions: "V misce" }),
          post({ ...dish, instructions: Str.repeat("x", dishLimits.instructions) }),
          post({ ...dish, instructions: "V misce\nbez ozdoby" }),
          post({ ...ingredient, instructions: "V misce" }),
          post(dish),
        ],
        { concurrency: 1 },
      );
      expect(Arr.map(responses, (r) => r.status)).toEqual([
        401, 403, 403, 400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 503, 503, 503,
        503,
      ]);
    }),
  ),
);
