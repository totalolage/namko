import { describe, expect, test } from "bun:test";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import {
  createPhotoCache,
  loadStoredPhoto,
  type StoredPhotoOutcome,
  type StoredPhotoRecord,
  shouldRetryPhoto,
  startStoredPhoto,
  storedPhotoState,
} from "./stored-photo";

const photoResponse = (status: number, body: Uint8Array<ArrayBuffer>, contentType?: string) =>
  new Response(body, {
    status,
    headers: contentType === undefined ? {} : { "content-type": contentType },
  });

const mockHttp = (
  respond: (
    request: HttpClientRequest.HttpClientRequest,
    attempt: number,
  ) => Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>,
) => {
  const seen: HttpClientRequest.HttpClientRequest[] = [];
  const client = HttpClient.make((request) => {
    seen.push(request);
    return respond(request, seen.length);
  });
  return { seen, client };
};

const transportFailure = (request: HttpClientRequest.HttpClientRequest) =>
  Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({ request, description: "offline" }),
    }),
  );

const runLoad = (id: string, client: HttpClient.HttpClient) =>
  Effect.runPromise(
    loadStoredPhoto({ origin: "https://namko.test", id, retryBase: "1 millis" }).pipe(
      Effect.provideService(HttpClient.HttpClient, client),
    ),
  );

describe("loadStoredPhoto", () => {
  test("encodes the photo ID and returns a ready data URI with normalized media type", async () => {
    const { seen, client } = mockHttp((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          photoResponse(200, new Uint8Array([1, 2]), "image/png; charset=binary"),
        ),
      ),
    );
    expect(await runLoad("soup/1 2", client)).toEqual({
      kind: "ready",
      uri: "data:image/png;base64,AQI=",
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe("https://namko.test/api/photos/soup%2F1%202");
  });

  test("defaults a missing or blank content-type header to image/jpeg", async () => {
    const missing = mockHttp((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(new Uint8Array([1, 2]), { status: 200, headers: { "content-type": " " } }),
        ),
      ),
    );
    expect(await runLoad("p1", missing.client)).toEqual({
      kind: "ready",
      uri: "data:image/jpeg;base64,AQI=",
    });
  });

  test("keeps checking a slow upload beyond the initial fast retries", async () => {
    const { seen, client } = mockHttp((request, attempt) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          attempt <= 7
            ? photoResponse(404, new Uint8Array())
            : photoResponse(200, new Uint8Array([1, 2]), "image/webp"),
        ),
      ),
    );
    expect(await runLoad("queued", client)).toEqual({
      kind: "ready",
      uri: "data:image/webp;base64,AQI=",
    });
    expect(seen).toHaveLength(8);
  });

  test.each([401, 403, 500, 503])(
    "settles as unavailable without retrying on status %d",
    async (status) => {
      const { seen, client } = mockHttp((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(request, photoResponse(status, new Uint8Array([1]))),
        ),
      );
      expect(await runLoad("bad", client)).toEqual({ kind: "unavailable" });
      expect(seen).toHaveLength(1);
    },
  );

  test("settles as unavailable without retrying when offline or the body is empty", async () => {
    const offline = mockHttp((request) => transportFailure(request));
    expect(await runLoad("p1", offline.client)).toEqual({ kind: "unavailable" });
    expect(offline.seen).toHaveLength(1);

    const emptyBody = mockHttp((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(request, photoResponse(200, new Uint8Array(), "image/jpeg")),
      ),
    );
    expect(await runLoad("p1", emptyBody.client)).toEqual({ kind: "unavailable" });
    expect(emptyBody.seen).toHaveLength(1);

    const brokenBody = mockHttp((request) => {
      const stream = new ReadableStream({
        pull(controller) {
          controller.error(new TypeError("stream failed"));
        },
      });
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(stream, { status: 200, headers: { "content-type": "image/jpeg" } }),
        ),
      );
    });
    expect(await runLoad("p1", brokenBody.client)).toEqual({ kind: "unavailable" });
    expect(brokenBody.seen).toHaveLength(1);
  });
});

describe("storedPhotoState", () => {
  const ready: StoredPhotoRecord = {
    id: "p1",
    attempt: 0,
    outcome: { kind: "ready", uri: "data:image/jpeg;base64,AQI=" },
  };

  test("returns empty for an empty ID even when a prior record exists", () => {
    expect(storedPhotoState({ id: "", attempt: 0, record: ready })).toEqual({ kind: "empty" });
  });

  test("returns loading when no record matches the current ID or attempt", () => {
    expect(storedPhotoState({ id: "p1", attempt: 0, record: undefined })).toEqual({
      kind: "loading",
    });
    expect(storedPhotoState({ id: "p2", attempt: 0, record: ready })).toEqual({ kind: "loading" });
    expect(storedPhotoState({ id: "p1", attempt: 1, record: ready })).toEqual({ kind: "loading" });
  });

  test("returns the settled outcome when both ID and attempt match", () => {
    expect(storedPhotoState({ id: "p1", attempt: 0, record: ready })).toEqual(ready.outcome);
    const failed: StoredPhotoRecord = { id: "p1", attempt: 1, outcome: { kind: "unavailable" } };
    expect(storedPhotoState({ id: "p1", attempt: 1, record: failed })).toEqual({
      kind: "unavailable",
    });
  });
});

describe("shouldRetryPhoto", () => {
  const unavailable: StoredPhotoRecord = { id: "p1", attempt: 0, outcome: { kind: "unavailable" } };
  const ready: StoredPhotoRecord = {
    id: "p1",
    attempt: 0,
    outcome: { kind: "ready", uri: "data:image/jpeg;base64,AQI=" },
  };

  test("retries the same photo on reconnect when unavailable or still loading", () => {
    expect(
      shouldRetryPhoto({
        id: "p1",
        previous: { id: "p1", online: false },
        online: true,
        record: unavailable,
      }),
    ).toBe(true);
    expect(
      shouldRetryPhoto({
        id: "p1",
        previous: { id: "p1", online: false },
        online: true,
        record: undefined,
      }),
    ).toBe(true);
  });

  test("does not retry when empty, already ready, switching IDs, or not reconnecting", () => {
    expect(
      shouldRetryPhoto({
        id: "",
        previous: { id: "", online: false },
        online: true,
        record: undefined,
      }),
    ).toBe(false);
    expect(
      shouldRetryPhoto({
        id: "p1",
        previous: { id: "p1", online: false },
        online: true,
        record: ready,
      }),
    ).toBe(false);
    expect(
      shouldRetryPhoto({
        id: "p2",
        previous: { id: "p1", online: false },
        online: true,
        record: unavailable,
      }),
    ).toBe(false);
    expect(
      shouldRetryPhoto({
        id: "p1",
        previous: { id: "p1", online: true },
        online: true,
        record: unavailable,
      }),
    ).toBe(false);
    expect(
      shouldRetryPhoto({
        id: "p1",
        previous: { id: "p1", online: true },
        online: false,
        record: unavailable,
      }),
    ).toBe(false);
  });
});

describe("startStoredPhoto", () => {
  test("clears prior state and does not fork for an empty ID", () => {
    let clears = 0;
    let forks = 0;
    const stop = startStoredPhoto<never>({
      id: "",
      attempt: 0,
      cache: createPhotoCache(),
      load: () => Effect.succeed({ kind: "unavailable" }),
      fork: () => {
        forks += 1;
        return () => undefined;
      },
      clear: () => {
        clears += 1;
      },
      settle: () => undefined,
    });
    stop();
    expect(clears).toBe(1);
    expect(forks).toBe(0);
  });

  test("canceling interrupts the running fetch and ignores stale completions", async () => {
    const first = await Effect.runPromise(Deferred.make<StoredPhotoOutcome>());
    const second = await Effect.runPromise(Deferred.make<StoredPhotoOutcome>());
    let record: StoredPhotoRecord | undefined;
    let attempt = 0;
    let currentId = "p1";

    const runFork = (effect: Effect.Effect<void>) => {
      const fiber = Effect.runFork(effect);
      return () => {
        fiber.interruptUnsafe();
      };
    };

    const start = (id: string) =>
      startStoredPhoto<never>({
        id,
        attempt,
        cache: createPhotoCache(),
        load: (photoId) => Deferred.await(photoId === "p1" ? first : second),
        fork: runFork,
        clear: () => {
          record = undefined;
        },
        settle: (next) => {
          record = next;
        },
      });

    const cancelFirst = start("p1");
    expect(storedPhotoState({ id: currentId, attempt, record })).toEqual({ kind: "loading" });

    // Switching to p2 interrupts p1 and replaces it.
    currentId = "p2";
    cancelFirst();
    const cancelSecond = start("p2");
    expect(storedPhotoState({ id: currentId, attempt, record })).toEqual({ kind: "loading" });

    await second.pipe(
      Deferred.succeed<StoredPhotoOutcome>({ kind: "ready", uri: "data:image/jpeg;base64,Ag==" }),
      Effect.runPromise,
    );
    await first.pipe(
      Deferred.succeed<StoredPhotoOutcome>({ kind: "ready", uri: "data:image/jpeg;base64,AQ==" }),
      Effect.runPromise,
    );
    await Bun.sleep(5);

    expect(storedPhotoState({ id: currentId, attempt, record })).toEqual({
      kind: "ready",
      uri: "data:image/jpeg;base64,Ag==",
    });

    // Clearing to empty drops prior state so returning to p2 starts fresh in loading.
    currentId = "";
    cancelSecond();
    start("");
    expect(storedPhotoState({ id: currentId, attempt, record })).toEqual({ kind: "empty" });
    expect(record).toBeUndefined();

    // Even a synchronous late callback after cancel cannot overwrite state.
    let pending: Effect.Effect<void> | undefined;
    attempt += 1;
    const cancelLate = startStoredPhoto<never>({
      id: "p3",
      attempt,
      cache: createPhotoCache(),
      load: () => Effect.succeed({ kind: "ready", uri: "data:image/jpeg;base64,Aw==" }),
      fork: (effect) => {
        pending = effect;
        return () => undefined;
      },
      clear: () => {
        record = undefined;
      },
      settle: (next) => {
        record = next;
      },
    });
    cancelLate();
    await Effect.runPromise(pending ?? Effect.void);
    expect(record).toBeUndefined();
  });

  test("retries an unavailable photo once when reconnecting and keeps it ready afterward", async () => {
    const id = "p1";
    let attempt = 0;
    let record: StoredPhotoRecord | undefined;
    let previous = { id, online: false };
    const fibers: Fiber.Fiber<void>[] = [];

    const { seen, client } = mockHttp((request, call) =>
      call === 1
        ? transportFailure(request)
        : Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              photoResponse(200, new Uint8Array([1, 2]), "image/jpeg"),
            ),
          ),
    );

    const launch = () =>
      startStoredPhoto({
        id,
        attempt,
        cache: createPhotoCache(),
        load: (photoId) =>
          loadStoredPhoto({ origin: "https://namko.test", id: photoId, retryBase: "1 millis" }),
        fork: (effect) => {
          const fiber = Effect.runFork(
            effect.pipe(Effect.provideService(HttpClient.HttpClient, client)),
          );
          fibers.push(fiber);
          return () => {
            fiber.interruptUnsafe();
          };
        },
        clear: () => {
          record = undefined;
        },
        settle: (next) => {
          record = next;
        },
      });

    let cancel = launch();
    await Effect.runPromise(Fiber.joinAll(fibers.splice(0)));
    expect(storedPhotoState({ id, attempt, record })).toEqual({ kind: "unavailable" });
    expect(seen).toHaveLength(1);

    // Reconnecting retries and loads the photo.
    const shouldRetry = shouldRetryPhoto({ id, previous, online: true, record });
    previous = { id, online: true };
    expect(shouldRetry).toBe(true);
    attempt += 1;
    expect(storedPhotoState({ id, attempt, record })).toEqual({ kind: "loading" });
    cancel();
    cancel = launch();
    await Effect.runPromise(Fiber.joinAll(fibers.splice(0)));
    expect(storedPhotoState({ id, attempt, record })).toEqual({
      kind: "ready",
      uri: "data:image/jpeg;base64,AQI=",
    });
    expect(seen).toHaveLength(2);

    // Going offline and back online does not re-fetch an already ready photo.
    previous = { id, online: false };
    expect(shouldRetryPhoto({ id, previous, online: true, record })).toBe(false);
    expect(seen).toHaveLength(2);
    cancel();
  });
});

test("cookbook and detail reuse the same ready photo across remounts", () => {
  const cache = createPhotoCache();
  const ready = { kind: "ready", uri: "chili" } as const;
  let requests = 0;
  const mount = () =>
    startStoredPhoto<never>({
      cache,
      id: "dish",
      attempt: 0,
      load: () => {
        requests += 1;
        return Effect.succeed(ready);
      },
      fork: (effect) => {
        Effect.runSync(effect);
        return () => undefined;
      },
      clear: () => undefined,
      settle: (record) => expect(record.outcome).toEqual(ready),
    });
  mount()();
  expect(cache.peek("dish")).toEqual(ready);
  mount()();
  mount()();
  expect(requests).toBe(1);
  expect(createPhotoCache().peek("dish")).toBeUndefined();
});

test("photo cache retains recent successes within the URI budget", () => {
  const cache = createPhotoCache(4);
  const ready = { kind: "ready", uri: "ab" } as const;
  cache.remember("a", ready);
  cache.remember("b", ready);
  cache.remember("a", ready);
  cache.remember("c", ready);
  cache.remember("failed", { kind: "unavailable" });
  cache.remember("large", { kind: "ready", uri: "12345" });
  expect(cache.peek("a")).toEqual(ready);
  expect(cache.peek("b")).toBeUndefined();
  expect(cache.peek("c")).toEqual(ready);
  expect(cache.peek("failed")).toBeUndefined();
  expect(cache.peek("large")).toBeUndefined();
});
