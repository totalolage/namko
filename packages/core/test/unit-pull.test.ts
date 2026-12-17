import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { pull } from "../src/client-http";

test("the pull client advertises item pack, common pack, recipe unit, item photo and shopping edit support", async () => {
  const client = HttpClient.make((request, url) => {
    const supported =
      url.searchParams.get("itemPacks") === "1" &&
      url.searchParams.get("commonPacks") === "1" &&
      url.searchParams.get("shoppingEdits") === "1" &&
      url.searchParams.get("recipeUnits") === "1" &&
      url.searchParams.get("itemPhotos") === "1";
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json({ operations: [], cursor: 7 }, { status: supported ? 200 : 426 }),
      ),
    );
  });
  const result = await pull({ origin: "https://namko.test", membership: "m", cursor: 7 }).pipe(
    Effect.provideService(HttpClient.HttpClient, client),
    Effect.runPromise,
  );
  expect(result).toEqual({ operations: [], cursor: 7 });
});
