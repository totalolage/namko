import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  androidAuthHeaders,
  androidBearerHttp,
  androidSession,
  beginAndroidSignIn,
  completeAndroidSignIn,
  pendingKey,
  readReturn,
  returnPath,
  SecretStore,
  SecretStoreError,
  sessionKey,
  signOutAndroid,
} from "./android-handoff";

const origin = "https://namko.test";
const verifierPattern = /^[A-Za-z0-9_-]{43}$/;
const config = { origin };

interface Seen {
  readonly url: string;
  readonly authorization: string | null;
  readonly body: Schema.Json;
}

const Body = Schema.fromJsonString(Schema.Json);

/** A server double: answers every request with `reply` and records what it saw. */
const server = (reply: () => Response) => {
  const seen: Seen[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    const text = await request.text();
    const body = text === "" ? null : await Effect.runPromise(Schema.decodeEffect(Body)(text));
    seen.push({ url: request.url, authorization: request.headers.get("authorization"), body });
    return reply();
  };
  const layer = FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch)(Object.assign(fetch, { preconnect: () => undefined })),
    ),
  );
  return { seen, layer };
};

const offline = FetchHttpClient.layer.pipe(
  Layer.provide(
    Layer.succeed(FetchHttpClient.Fetch)(
      Object.assign(
        (): Promise<Response> => Promise.reject(new TypeError("Network request failed")),
        { preconnect: () => undefined },
      ),
    ),
  ),
);

/** An in-memory SecureStore. */
const memoryStore = () => {
  const entries = new Map<string, string>();
  const layer = Layer.succeed(SecretStore)({
    get: (key) => Effect.sync(() => Option.fromNullishOr(entries.get(key))),
    set: (entry) =>
      Effect.sync(() => {
        entries.set(entry.key, entry.value);
      }),
    remove: (key) =>
      Effect.sync(() => {
        entries.delete(key);
      }),
  });
  return { entries, layer };
};

/** SecureStore failing on every call, as when the Keystore is unavailable. */
const brokenStore = Layer.succeed(SecretStore)({
  get: () => Effect.fail(SecretStoreError.make()),
  set: () => Effect.fail(SecretStoreError.make()),
  remove: () => Effect.fail(SecretStoreError.make()),
});

const crypto = Layer.mergeAll(Digest.layerWebCrypto, SecureRandom.layerWebCrypto);

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    SecretStore | Digest.Digest | SecureRandom.SecureRandom | HttpClient.HttpClient
  >,
  layers: {
    readonly store: Layer.Layer<SecretStore>;
    readonly http: Layer.Layer<HttpClient.HttpClient>;
  },
) =>
  effect.pipe(
    Effect.provide([layers.store, layers.http, crypto]),
    Effect.result,
    Effect.runPromise,
  );

const sha256Url = async (text: string) =>
  Base64Url.encode(
    new Uint8Array(
      await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
    ),
  );

const Pending = Schema.fromJsonString(
  Schema.Struct({ state: Schema.String, verifier: Schema.String, startedAt: Schema.Int }),
);
const readPending = (text: string | undefined) =>
  Effect.runPromise(Schema.decodeUnknownEffect(Pending)(text));

/** Starts sign-in and returns the browser URL the app opened. */
const begin = async (store: ReturnType<typeof memoryStore>) => {
  const opened: string[] = [];
  const open = (url: string) =>
    Effect.sync(() => {
      opened.push(url);
    });
  await run(beginAndroidSignIn({ origin, open }), {
    store: store.layer,
    http: server(() => Response.json({})).layer,
  });
  return new URL(opened[0] ?? "");
};

const tokenReply = () =>
  Response.json({ token: "session.signature", expiresAt: "2999-01-01T00:00:00.000Z" });

const complete = (
  store: ReturnType<typeof memoryStore>,
  http: Layer.Layer<HttpClient.HttpClient>,
  query: { readonly state: string; readonly code?: string; readonly error?: string },
) => run(completeAndroidSignIn({ config, query }), { store: store.layer, http });

describe("beginning Android sign-in", () => {
  test("opens the server's start URL with a fresh state and an S256 challenge", async () => {
    const store = memoryStore();
    const url = await begin(store);
    expect(url.origin + url.pathname).toBe(`${origin}/api/auth/android/start`);
    const pending = await readPending(store.entries.get(pendingKey));
    expect(url.searchParams.get("state")).toBe(pending.state);
    expect(url.searchParams.get("challenge")).toBe(await sha256Url(pending.verifier));
    expect(pending.verifier).toMatch(verifierPattern);
    expect(pending.state).not.toBe(pending.verifier);
    expect(url.searchParams.has("verifier")).toBe(false);
  });
});

describe("reading the App Link", () => {
  test("a build without an origin accepts no return link", () => {
    expect(readReturn({ origin: "", url: `${origin}${returnPath}?state=s&code=c` })).toEqual(
      Option.none(),
    );
  });

  test("accepts only the household origin's return path", () => {
    const link = `${origin}${returnPath}?state=s&code=c`;
    expect(readReturn({ origin, url: link })).toEqual(Option.some({ state: "s", code: "c" }));
    expect(
      readReturn({ origin, url: `${origin}${returnPath}?state=s&error=access_denied` }),
    ).toEqual(Option.some({ state: "s", error: "access_denied" }));
    for (const url of [
      `https://evil.test${returnPath}?state=s&code=c`,
      `http://namko.test${returnPath}?state=s&code=c`,
      `${origin}/app/other?state=s&code=c`,
      `${origin}${returnPath}?code=c`,
      "namko://app/auth/android?state=s&code=c",
      "not a url",
    ]) {
      expect(readReturn({ origin, url })).toEqual(Option.none());
    }
  });
});

describe("completing Android sign-in", () => {
  test("exchanges the code with the verifier and stores the bearer session", async () => {
    const store = memoryStore();
    const url = await begin(store);
    const { verifier } = await readPending(store.entries.get(pendingKey));
    const api = server(tokenReply);
    const state = url.searchParams.get("state") ?? "";
    const result = await complete(store, api.layer, { state, code: "one-time-code" });
    expect(Result.isSuccess(result)).toBe(true);
    expect(api.seen).toEqual([
      {
        url: `${origin}/api/auth/android/exchange`,
        authorization: null,
        body: { code: "one-time-code", verifier },
      },
    ]);
    expect(store.entries.has(pendingKey)).toBe(false);
    const headers = await run(androidAuthHeaders, { store: store.layer, http: api.layer });
    expect(headers).toEqual(Result.succeed({ authorization: "Bearer session.signature" }));
    // The pending attempt is gone, so the same link cannot be replayed.
    const replay = await complete(store, api.layer, { state, code: "one-time-code" });
    expect(Result.isFailure(replay) && replay.failure._tag).toBe("HandoffRejected");
    expect(api.seen).toHaveLength(1);
  });

  test("a link the app did not start is refused and leaves the real attempt in place", async () => {
    const store = memoryStore();
    await begin(store);
    const api = server(tokenReply);
    const result = await complete(store, api.layer, { state: "forged", code: "attacker-code" });
    expect(result).toEqual(Result.fail(expect.objectContaining({ reason: "state_mismatch" })));
    expect(api.seen).toHaveLength(0);
    expect(store.entries.has(pendingKey)).toBe(true);
    expect(store.entries.has(sessionKey)).toBe(false);
  });

  test("without a pending attempt or after ten minutes the link has expired", async () => {
    const api = server(tokenReply);
    const empty = memoryStore();
    expect(await complete(empty, api.layer, { state: "s", code: "c" })).toEqual(
      Result.fail(expect.objectContaining({ reason: "expired" })),
    );
    const stale = memoryStore();
    const value = await Effect.runPromise(
      Schema.encodeEffect(Pending)({ state: "s", verifier: "v", startedAt: 0 }),
    );
    stale.entries.set(pendingKey, value);
    expect(await complete(stale, api.layer, { state: "s", code: "c" })).toEqual(
      Result.fail(expect.objectContaining({ reason: "expired" })),
    );
    expect(stale.entries.has(pendingKey)).toBe(false);
    expect(api.seen).toHaveLength(0);
  });

  test("a provider error consumes the attempt without calling the server", async () => {
    const store = memoryStore();
    const state = (await begin(store)).searchParams.get("state") ?? "";
    const api = server(tokenReply);
    expect(await complete(store, api.layer, { state, error: "access_denied" })).toEqual(
      Result.fail(expect.objectContaining({ reason: "provider_error" })),
    );
    expect(store.entries.has(pendingKey)).toBe(false);
    expect(api.seen).toHaveLength(0);
  });

  test("a refused exchange stores no session, and offline reports Offline", async () => {
    const refused = memoryStore();
    const state = (await begin(refused)).searchParams.get("state") ?? "";
    const api = server(() => Response.json({ error: "invalid_grant" }, { status: 400 }));
    expect(await complete(refused, api.layer, { state, code: "c" })).toEqual(
      Result.fail(expect.objectContaining({ reason: "exchange_failed" })),
    );
    expect(refused.entries.has(sessionKey)).toBe(false);

    const disconnected = memoryStore();
    const again = (await begin(disconnected)).searchParams.get("state") ?? "";
    const result = await complete(disconnected, offline, { state: again, code: "c" });
    expect(Result.isFailure(result) && result.failure._tag).toBe("Offline");
    expect(disconnected.entries.has(sessionKey)).toBe(false);
  });

  test("a malformed exchange reply is Unexpected", async () => {
    const store = memoryStore();
    const state = (await begin(store)).searchParams.get("state") ?? "";
    const api = server(() => Response.json({ token: 1 }));
    const result = await complete(store, api.layer, { state, code: "c" });
    expect(Result.isFailure(result) && result.failure._tag).toBe("Unexpected");
  });
});

describe("the stored Android session", () => {
  const signedIn = (expiresAt: string) => {
    const store = memoryStore();
    store.entries.set(sessionKey, `{"token":"t.sig","expiresAt":"${expiresAt}"}`);
    return store;
  };

  test("an expired or unreadable session is no session", async () => {
    const http = server(tokenReply).layer;
    const stores = [signedIn("2000-01-01T00:00:00.000Z"), signedIn("never"), memoryStore()];
    const sessions = await Promise.all(
      Arr.map(stores, (store) => run(androidSession, { store: store.layer, http })),
    );
    expect(sessions).toEqual(Arr.map(stores, () => Result.succeed(Option.none())));
  });

  test("a rejected bearer is forgotten before the next request", async () => {
    const api = server(() => Response.json({}, { status: 401 }));
    const store = signedIn("2999-01-01T00:00:00.000Z").layer;
    const http = androidBearerHttp(origin).pipe(Layer.provide([api.layer, store]));
    const request = HttpClient.execute(HttpClientRequest.get(`${origin}/api/household`));
    await run(request, { store, http });
    await run(request, { store, http });
    expect(Arr.map(api.seen, (seen) => seen.authorization)).toEqual(["Bearer t.sig", null]);
  });

  test("sign-out revokes the app's session and forgets it, even offline", async () => {
    const online = signedIn("2999-01-01T00:00:00.000Z");
    const api = server(() => Response.json({ success: true }));
    expect(
      Result.isSuccess(await run(signOutAndroid(config), { store: online.layer, http: api.layer })),
    ).toBe(true);
    expect(api.seen).toEqual([
      { url: `${origin}/api/auth/sign-out`, authorization: "Bearer t.sig", body: {} },
    ]);
    expect(online.entries.has(sessionKey)).toBe(false);

    const away = signedIn("2999-01-01T00:00:00.000Z");
    expect(
      Result.isSuccess(await run(signOutAndroid(config), { store: away.layer, http: offline })),
    ).toBe(true);
    expect(away.entries.has(sessionKey)).toBe(false);

    const none = server(tokenReply);
    await run(signOutAndroid(config), { store: memoryStore().layer, http: none.layer });
    expect(none.seen).toHaveLength(0);
  });

  test("the bearer client adds the token only while a session is stored and readable", async () => {
    const request = HttpClient.execute(HttpClientRequest.get(`${origin}/api/household`));
    const api = server(() => Response.json({}));
    const send = (store: Layer.Layer<SecretStore>) =>
      run(request, {
        store,
        http: androidBearerHttp(origin).pipe(Layer.provide([api.layer, store])),
      });
    await send(signedIn("2999-01-01T00:00:00.000Z").layer);
    await send(brokenStore);
    await send(memoryStore().layer);
    expect(Arr.map(api.seen, (seen) => seen.authorization)).toEqual(["Bearer t.sig", null, null]);
  });

  test("a build without an origin sends the token nowhere", async () => {
    const api = server(() => Response.json({}));
    const store = signedIn("2999-01-01T00:00:00.000Z").layer;
    const http = androidBearerHttp("").pipe(Layer.provide([api.layer, store]));
    await run(HttpClient.execute(HttpClientRequest.get(`${origin}/api/household`)), {
      store,
      http,
    });
    expect(Arr.map(api.seen, (seen) => seen.authorization)).toEqual([null]);
  });

  test("the bearer client sends the token only to the exact origin's API", async () => {
    const api = server(() => Response.json({}));
    const store = signedIn("2999-01-01T00:00:00.000Z").layer;
    const http = androidBearerHttp(origin).pipe(Layer.provide([api.layer, store]));
    const urls = [
      `${origin}/api/household`,
      `${origin}/api/auth/sign-out`,
      `${origin}/app/`,
      `${origin}/apikeys`,
      "http://namko.test/api/household",
      "https://namko.test:8443/api/household",
      "https://evil.namko.test/api/household",
      "https://namko.test.evil.example/api/household",
      "https://user:pass@namko.test/api/household",
      "https://other.example/api/household",
    ];
    await Promise.all(
      Arr.map(urls, (url) => run(HttpClient.execute(HttpClientRequest.get(url)), { store, http })),
    );
    const sent = new Map(Arr.map(api.seen, (seen) => [seen.url, seen.authorization] as const));
    expect(api.seen).toHaveLength(urls.length);
    expect(Arr.map(urls, (url) => sent.get(new URL(url).href))).toEqual([
      "Bearer t.sig",
      "Bearer t.sig",
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});
