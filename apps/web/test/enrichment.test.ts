import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import type { ClientState } from "../../../packages/core/src/client";
import {
  type EnrichmentManifest,
  entityKey,
  RegenerateRequest,
  UpdateSettingsRequest,
} from "../../../packages/core/src/enrichment";
import { createMemoryEnrichmentCache } from "../../../packages/core/src/enrichment-cache";
import { HouseholdError } from "../src/household";
import { makeEnrichmentClient } from "../src/local/enrichment";

const sha = Str.repeat(64)("e");
const sample: EnrichmentManifest = {
  revision: 2,
  locales: ["cs", "uk"],
  entities: {
    [entityKey("ingredient", "i-1")]: {
      conceptId: "c-1",
      source: "auto",
      status: "ready",
      sharedCount: 1,
    },
  },
  concepts: {
    "c-1": {
      id: "c-1",
      kind: "ingredient",
      slug: "milk",
      variants: {
        profile: { sha256: sha, contentType: "image/webp", width: 768, height: 768 },
      },
    },
  },
  translations: {
    [entityKey("ingredient", "i-1")]: { cs: "Mléko", uk: "Молоко" },
  },
};

const readyState = (membership: string): ClientState => ({
  status: "ready",
  membership,
  operations: [],
  pending: 0,
  deferred: 0,
  offline: false,
});

const signedOutState: ClientState = {
  status: "login",
  membership: "",
  operations: [],
  pending: 0,
  deferred: 0,
  offline: false,
};

test("web local enrichment client caches manifest and blobs per membership, wipes on revocation and maps errors", async () => {
  let settingsStatus = 200;
  const patches: Array<Option.Option<UpdateSettingsRequest>> = [];
  const decodePatch = Schema.decodeUnknownOption(Schema.fromJsonString(UpdateSettingsRequest));
  let blobFetches = 0;
  const sampleBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01, 0x02]);

  const http = HttpClient.make((request, url) => {
    if (url.pathname === "/api/enrichment") {
      return Effect.succeed(
        HttpClientResponse.fromWeb(request, Response.json(sample, { status: 200 })),
      );
    }
    if (url.pathname === `/api/enrichment/blobs/${sha}`) {
      blobFetches += 1;
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(sampleBytes, {
            status: 200,
            headers: { "content-type": "image/webp" },
          }),
        ),
      );
    }
    if (url.pathname === "/api/enrichment/settings") {
      if (request.method === "PUT" && request.body._tag === "Uint8Array")
        patches.push(decodePatch(new TextDecoder().decode(request.body.body)));
      if (settingsStatus !== 200) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(request, new Response(null, { status: settingsStatus })),
        );
      }
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json(
            {
              month: "2026-12",
              spentMicrousd: 4200,
              settings: {
                enabled: true,
                geminiFallback: true,
                monthlyCapMicrousd: 10_000_000,
                locales: ["cs", "uk"],
              },
            },
            { status: 200 },
          ),
        ),
      );
    }
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 404 })));
  });

  await Effect.gen(function* () {
    const cache = createMemoryEnrichmentCache();
    const states = yield* Queue.unbounded<ClientState>();
    const reconnects = yield* Queue.unbounded<void>();
    let currentMembership = "m1";

    const service = yield* makeEnrichmentClient({
      origin: "https://namko.test",
      platform: "web",
      enrichmentSignals: Stream.empty,
      reconnects: Stream.fromQueue(reconnects),
      http,
      membership: Effect.suspend(() =>
        currentMembership === ""
          ? Effect.fail(HouseholdError.make({ reason: "stale", detail: "none" }))
          : Effect.succeed(currentMembership),
      ),
      states: Stream.fromQueue(states),
      latestMembership: () => currentMembership,
      cache,
    });

    yield* Queue.offer(states, readyState("m1"));
    yield* Effect.sleep("30 millis");

    // Manifest and variant blob are stored in the per-membership cache and exposed as local URLs.
    expect(blobFetches).toBe(1);
    // Subsequent reconnect reuses the cached blob without re-downloading.
    yield* Queue.offer(reconnects, undefined);
    yield* Effect.sleep("30 millis");
    expect(blobFetches).toBe(1);
    const cachedManifest = yield* cache.readManifest("m1");
    expect(cachedManifest.revision).toBe(sample.revision);
    const cachedBlob = yield* cache.readBlob("m1", sha);
    expect(Option.isSome(cachedBlob)).toBe(true);
    const latest = yield* service.enrichments.pipe(Stream.take(1), Stream.runHead);
    expect(Option.getOrUndefined(latest)?.blobs[sha]).toBeDefined();

    const settings = yield* service.enrichmentSettings;
    expect(settings.spentMicrousd).toBe(4200);

    const updated = yield* service.updateEnrichmentSettings({
      enabled: false,
    });
    expect(updated.settings.enabled).toBe(true);
    yield* service.updateEnrichmentSettings({ geminiFallback: false });
    yield* service.updateEnrichmentSettings({ monthlyCapMicrousd: 5_000_000 });
    expect(Arr.map(patches, Option.getOrUndefined)).toEqual([
      { membership: "m1", enabled: false },
      { membership: "m1", geminiFallback: false },
      { membership: "m1", monthlyCapMicrousd: 5_000_000 },
    ]);

    // HTTP error mapping covers 401/403 -> stale, 400 -> invalid, 500 -> rejected
    settingsStatus = 401;
    const staleErr = yield* service.enrichmentSettings.pipe(Effect.flip);
    expect(staleErr.reason).toBe("stale");

    settingsStatus = 400;
    const invalidErr = yield* service.enrichmentSettings.pipe(Effect.flip);
    expect(invalidErr.reason).toBe("invalid");

    settingsStatus = 500;
    const rejectedErr = yield* service.enrichmentSettings.pipe(Effect.flip);
    expect(rejectedErr.reason).toBe("rejected");

    // Scope transitions wipe BOTH manifest and blobs for the revoked/signed-out membership.
    currentMembership = "";
    yield* Queue.offer(states, signedOutState);
    yield* Effect.sleep("30 millis");
    const afterWipeManifest = yield* cache.readManifest("m1");
    expect(afterWipeManifest.revision).toBe(0);
    const afterWipeBlob = yield* cache.readBlob("m1", sha);
    expect(Option.isNone(afterWipeBlob)).toBe(true);
  }).pipe(Effect.scoped, Effect.runPromise);
});

test("web enrichment refreshes only for signals matching the active membership", async () => {
  let fetches = 0;
  const http = HttpClient.make((request, url) => {
    if (url.pathname === "/api/enrichment") {
      fetches += 1;
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json({ ...sample, revision: sample.revision + fetches }, { status: 200 }),
        ),
      );
    }
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 404 })));
  });

  await Effect.gen(function* () {
    const states = yield* Queue.unbounded<ClientState>();
    const signals = yield* Queue.unbounded<string>();
    const service = yield* makeEnrichmentClient({
      origin: "https://namko.test",
      platform: "web",
      reconnects: Stream.empty,
      enrichmentSignals: Stream.fromQueue(signals),
      http,
      membership: Effect.succeed("m1"),
      states: Stream.fromQueue(states),
      latestMembership: () => "m1",
    });
    const revision = (next: number) =>
      service.enrichments.pipe(
        Stream.filter((snapshot) => snapshot.manifest.revision === next),
        Stream.runHead,
        Effect.timeout("3 seconds"),
      );
    yield* Queue.offer(states, readyState("m1"));
    yield* revision(sample.revision + 1);
    yield* Queue.offer(signals, "other");
    yield* Queue.offer(signals, "m1");
    yield* revision(sample.revision + 2);
    expect(fetches).toBe(2);
  }).pipe(Effect.scoped, Effect.runPromise);
});

test("regenerateRecipeImage sends exact body for adjust vs regenerate, trims/omits blank instructions, never detaches and maps errors", async () => {
  const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(RegenerateRequest));
  const rawBodies: string[] = [];
  const bodies: Array<Option.Option<RegenerateRequest>> = [];
  let status = 202;
  const heroSha = Str.repeat(64)("d");

  const http = HttpClient.make((request, url) => {
    if (url.pathname === "/api/enrichment") {
      return Effect.succeed(
        HttpClientResponse.fromWeb(request, Response.json(sample, { status: 200 })),
      );
    }
    if (url.pathname === "/api/enrichment/regenerate") {
      return Effect.sync(() => {
        const raw =
          request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "{}";
        rawBodies.push(raw);
        bodies.push(decodeBody(raw));
        if (status !== 202) {
          return HttpClientResponse.fromWeb(request, new Response(null, { status }));
        }
        return HttpClientResponse.fromWeb(
          request,
          Response.json({ queued: true }, { status: 202 }),
        );
      });
    }
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 404 })));
  });

  await Effect.gen(function* () {
    const states = yield* Queue.unbounded<ClientState>();
    const reconnects = yield* Queue.unbounded<void>();
    const service = yield* makeEnrichmentClient({
      origin: "https://namko.test",
      platform: "web",
      enrichmentSignals: Stream.empty,
      reconnects: Stream.fromQueue(reconnects),
      http,
      membership: Effect.succeed("m1"),
      states: Stream.fromQueue(states),
      latestMembership: () => "m1",
    });

    const adjustRes = yield* service.regenerateRecipeImage({
      recipe: "r1",
      instructions: "   víc čerstvých bylinek   ",
      referenceSha256: heroSha,
    });
    expect(adjustRes).toEqual({ queued: true });
    expect(bodies[0]).toEqual(
      Option.some({
        membership: "m1",
        entityKind: "recipe",
        entityId: "r1",
        instructions: "víc čerstvých bylinek",
        referenceSha256: heroSha,
      }),
    );
    expect(rawBodies[0]).not.toContain("detach");

    const regenRes = yield* service.regenerateRecipeImage({
      recipe: "r1",
      instructions: "   \n\t  ",
    });
    expect(regenRes).toEqual({ queued: true });
    expect(bodies[1]).toEqual(
      Option.some({
        membership: "m1",
        entityKind: "recipe",
        entityId: "r1",
      }),
    );
    expect(rawBodies[1]).not.toContain("instructions");
    expect(rawBodies[1]).not.toContain("referenceSha256");
    expect(rawBodies[1]).not.toContain("detach");

    status = 400;
    const invalidErr = yield* service.regenerateRecipeImage({ recipe: "r1" }).pipe(Effect.flip);
    expect(invalidErr.reason).toBe("invalid");

    status = 401;
    const staleErr = yield* service.regenerateRecipeImage({ recipe: "r1" }).pipe(Effect.flip);
    expect(staleErr.reason).toBe("stale");

    status = 500;
    const rejectedErr = yield* service.regenerateRecipeImage({ recipe: "r1" }).pipe(Effect.flip);
    expect(rejectedErr.reason).toBe("rejected");
  }).pipe(Effect.scoped, Effect.runPromise);
});
