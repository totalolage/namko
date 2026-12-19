import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Str from "effect/String";
import { type EnrichmentManifest, emptyEnrichmentManifest, entityKey } from "../src/enrichment";
import {
  createMemoryEnrichmentCache,
  type EnrichmentCache,
  type EnrichmentCacheError,
  type EnrichmentIdbDatabase,
  type EnrichmentIdbFactory,
  type EnrichmentIdbKey,
  type EnrichmentIdbObjectStore,
  type EnrichmentIdbOpenRequest,
  type EnrichmentIdbRequest,
  type EnrichmentIdbTransaction,
  type EnrichmentKeyRange,
  type EnrichmentKeyRangeFactory,
  type EnrichmentStored,
  openIndexedDbEnrichmentCache,
} from "../src/enrichment-cache";
import {
  fetchEnrichmentBlob,
  fetchEnrichmentManifest,
  fetchEnrichmentSettings,
  requestRegenerate,
  updateEnrichmentSettings,
} from "../src/enrichment-http";

const sha = Str.repeat(64)("a");
const sample: EnrichmentManifest = {
  revision: 3,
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
      slug: "cream",
      variants: {
        profile: { sha256: sha, contentType: "image/webp", width: 768, height: 768 },
      },
    },
  },
  translations: {
    [entityKey("ingredient", "i-1")]: { cs: "Smetana", uk: "Вершки" },
  },
};

const isKeyArray = (key: EnrichmentIdbKey): key is readonly EnrichmentIdbKey[] => Arr.isArray(key);

const keyToString = (key: EnrichmentIdbKey): string =>
  isKeyArray(key) ? Arr.join(Arr.map(key, keyToString), "\u0000") : String(key);

const extractKey = (value: EnrichmentStored, keyPath: string | string[]): EnrichmentIdbKey =>
  Arr.isArray(keyPath)
    ? Arr.map(keyPath, (part) => String(Reflect.get(value, part)))
    : String(Reflect.get(value, keyPath));

const isKeyRange = (value: EnrichmentIdbKey | EnrichmentKeyRange): value is EnrichmentKeyRange =>
  Predicate.isObject(value) && !Arr.isArray(value) && "lower" in value && "upper" in value;

function createFakeEnrichmentIdb(): {
  readonly factory: EnrichmentIdbFactory;
  readonly keyRange: EnrichmentKeyRangeFactory;
} {
  const tables = new Map<
    string,
    { readonly keyPath: string | string[]; readonly rows: Map<string, EnrichmentStored> }
  >();

  const fire = <T>(result: T): EnrichmentIdbRequest<T> => {
    const req: EnrichmentIdbRequest<T> = { result, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };

  const makeStore = (name: string): EnrichmentIdbObjectStore => {
    const table = tables.get(name);
    return {
      put: (value) => {
        if (table === undefined) return fire("");
        const key = extractKey(value, table.keyPath);
        table.rows.set(keyToString(key), value);
        return fire(key);
      },
      get: (key) => fire(table?.rows.get(keyToString(key))),
      delete: (query) => {
        if (table === undefined) return fire(undefined);
        if (isKeyRange(query)) {
          const low = keyToString(query.lower);
          const high = keyToString(query.upper);
          for (const k of [...table.rows.keys()]) {
            if (k >= low && k <= high) table.rows.delete(k);
          }
        } else {
          table.rows.delete(keyToString(query));
        }
        return fire(undefined);
      },
    };
  };

  const db: EnrichmentIdbDatabase = {
    createObjectStore: (name, options) => {
      tables.set(name, { keyPath: options.keyPath, rows: new Map() });
    },
    transaction: () => {
      const tx: EnrichmentIdbTransaction = {
        error: null,
        objectStore: (name) => makeStore(name),
        oncomplete: null,
        onerror: null,
        onabort: null,
      };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
    close: () => undefined,
    onversionchange: null,
  };

  const factory: EnrichmentIdbFactory = {
    open: () => {
      const req: EnrichmentIdbOpenRequest = {
        result: db,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        if (tables.size === 0) req.onupgradeneeded?.({ oldVersion: 0 });
        req.onsuccess?.();
      });
      return req;
    },
  };

  return {
    factory,
    keyRange: { bound: (lower, upper) => ({ lower, upper }) },
  };
}

async function exerciseCache(open: () => Effect.Effect<EnrichmentCache, EnrichmentCacheError>) {
  const cache = await Effect.runPromise(open());
  try {
    const initial = await Effect.runPromise(cache.readManifest("m1"));
    await Effect.runPromise(cache.writeManifest("m1", sample));
    await Effect.runPromise(cache.writeManifest("m2", { ...sample, revision: 9 }));
    const m1 = await Effect.runPromise(cache.readManifest("m1"));
    const m2 = await Effect.runPromise(cache.readManifest("m2"));

    const bytes = new Uint8Array([1, 2, 3, 4]);
    await Effect.runPromise(
      cache.writeBlob("m1", { sha256: sha, contentType: "image/webp", bytes }),
    );
    await Effect.runPromise(
      cache.writeBlob("m2", { sha256: sha, contentType: "image/webp", bytes }),
    );
    const found = await Effect.runPromise(cache.readBlob("m1", sha));

    await Effect.runPromise(cache.forget("m1"));
    const m1After = await Effect.runPromise(cache.readManifest("m1"));
    const blob1After = await Effect.runPromise(cache.readBlob("m1", sha));
    const m2After = await Effect.runPromise(cache.readManifest("m2"));
    const blob2After = await Effect.runPromise(cache.readBlob("m2", sha));
    return { initial, m1, m2, found, m1After, blob1After, m2After, blob2After };
  } finally {
    await Effect.runPromise(cache.close);
  }
}

test("memory enrichment cache satisfies membership-scoped contract", async () => {
  const res = await exerciseCache(() => Effect.succeed(createMemoryEnrichmentCache()));
  expect(res.initial).toEqual(emptyEnrichmentManifest);
  expect(res.m1).toEqual(sample);
  expect(res.m2.revision).toBe(9);
  expect(
    Option.map(res.found, (b) => ({ contentType: b.contentType, bytes: [...b.bytes] })),
  ).toEqual(Option.some({ contentType: "image/webp", bytes: [1, 2, 3, 4] }));
  expect(res.m1After).toEqual(emptyEnrichmentManifest);
  expect(Option.isNone(res.blob1After)).toBe(true);
  expect(res.m2After.revision).toBe(9);
  expect(Option.isSome(res.blob2After)).toBe(true);
});

test("IndexedDB enrichment cache satisfies membership-scoped contract", async () => {
  const fake = createFakeEnrichmentIdb();
  const res = await exerciseCache(() =>
    openIndexedDbEnrichmentCache({
      name: "namko-enrichment-test",
      factory: fake.factory,
      keyRange: fake.keyRange,
    }),
  );
  expect(res.initial).toEqual(emptyEnrichmentManifest);
  expect(res.m1).toEqual(sample);
  expect(res.m2.revision).toBe(9);
  expect(
    Option.map(res.found, (b) => ({ contentType: b.contentType, bytes: [...b.bytes] })),
  ).toEqual(Option.some({ contentType: "image/webp", bytes: [1, 2, 3, 4] }));
  expect(res.m1After).toEqual(emptyEnrichmentManifest);
  expect(Option.isNone(res.blob1After)).toBe(true);
  expect(res.m2After.revision).toBe(9);
  expect(Option.isSome(res.blob2After)).toBe(true);
});

test("enrichment HTTP client handles manifest, 304, blobs, regenerate, settings and auth errors", async () => {
  const fakeHttp = HttpClient.make((request, url) => {
    if (url.pathname === "/api/enrichment" && url.searchParams.get("since") === "3") {
      return Effect.succeed(
        HttpClientResponse.fromWeb(request, new Response(null, { status: 304 })),
      );
    }
    if (url.pathname === "/api/enrichment") {
      return Effect.succeed(
        HttpClientResponse.fromWeb(request, Response.json(sample, { status: 200 })),
      );
    }
    if (url.pathname === `/api/enrichment/blobs/${sha}`) {
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(new Uint8Array([9, 8, 7]), {
            status: 200,
            headers: { "content-type": "image/webp" },
          }),
        ),
      );
    }
    if (url.pathname === "/api/enrichment/regenerate") {
      return Effect.succeed(
        HttpClientResponse.fromWeb(request, Response.json({ queued: true }, { status: 202 })),
      );
    }
    if (url.pathname === "/api/enrichment/settings") {
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json(
            {
              month: "2026-12",
              spentMicrousd: 1500,
              settings: {
                enabled: true,
                geminiFallback: true,
                monthlyCapMicrousd: 5_000_000,
                locales: ["cs", "uk"],
              },
            },
            { status: 200 },
          ),
        ),
      );
    }
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 401 })));
  });

  const run = <A, E>(eff: Effect.Effect<A, E, HttpClient.HttpClient>) =>
    Effect.runPromise(eff.pipe(Effect.provideService(HttpClient.HttpClient, fakeHttp)));

  expect(
    await run(fetchEnrichmentManifest({ origin: "https://namko.test/", membership: "m1" })),
  ).toEqual(sample);
  expect(
    await run(
      fetchEnrichmentManifest({ origin: "https://namko.test", membership: "m1", since: 3 }),
    ),
  ).toBe("unchanged");

  const blob = await run(fetchEnrichmentBlob({ origin: "https://namko.test", sha256: sha }));
  expect([...blob.bytes]).toEqual([9, 8, 7]);

  expect(
    await run(
      requestRegenerate({
        origin: "https://namko.test",
        body: { membership: "m1", entityKind: "ingredient", entityId: "i-1", detach: true },
      }),
    ),
  ).toEqual({ queued: true });

  const settings = await run(
    fetchEnrichmentSettings({ origin: "https://namko.test", membership: "m1" }),
  );
  expect(settings.spentMicrousd).toBe(1500);

  const updated = await run(
    updateEnrichmentSettings({
      origin: "https://namko.test",
      body: { membership: "m1", monthlyCapMicrousd: 5_000_000 },
    }),
  );
  expect(updated.settings.monthlyCapMicrousd).toBe(5_000_000);

  const unauthorized = await run(
    fetchEnrichmentBlob({ origin: "https://namko.test", sha256: Str.repeat(64)("b") }).pipe(
      Effect.flip,
    ),
  );
  expect(unauthorized.reason).toBe("login");
});
