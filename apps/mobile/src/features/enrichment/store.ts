import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import {
  type EnrichmentManifest,
  emptyEnrichmentManifest,
  type RegenerateRequest,
} from "../../../../../packages/core/src/enrichment";
import {
  createMemoryEnrichmentCache,
  type EnrichmentCache,
} from "../../../../../packages/core/src/enrichment-cache";
import {
  fetchEnrichmentBlob,
  fetchEnrichmentManifest,
  requestRegenerate,
} from "../../../../../packages/core/src/enrichment-http";
import { openEnrichmentCache } from "../../enrichment-storage";
import { fork } from "../../runtime/request-intent";
import { api, host } from "../session/app-session";

interface EventSourceLike {
  readonly addEventListener: (type: string, listener: () => void) => void;
  readonly close: () => void;
}

type EventSourceCtor = new (
  url: string,
  init?: { readonly withCredentials?: boolean },
) => EventSourceLike;

function openEnrichmentStream(origin: string, membership: string): EventSourceLike | undefined {
  if (origin === "" || membership === "") return undefined;
  const Source: EventSourceCtor | undefined = Reflect.get(globalThis, "EventSource");
  if (Source === undefined) return undefined;
  return new Source(`${origin}/api/sync/events?membership=${encodeURIComponent(membership)}`, {
    withCredentials: true,
  });
}

export interface EnrichmentSnapshot {
  readonly membership: string;
  readonly manifest: EnrichmentManifest;
}

const listeners = new Set<() => void>();
const blobMemory = new Map<string, string>();
let state: EnrichmentSnapshot = { membership: "", manifest: emptyEnrichmentManifest };
let cachePromise: EnrichmentCache | undefined;
let stream: EventSourceLike | undefined;
let started = false;
let lastMembership = "";

function emit() {
  for (const listener of listeners) listener();
}

const getCache = Effect.fn("EnrichmentClient.getCache")(function* () {
  if (cachePromise !== undefined) return cachePromise;
  const opened = yield* openEnrichmentCache.pipe(
    Effect.orElseSucceed(() => createMemoryEnrichmentCache()),
  );
  cachePromise = opened;
  return opened;
});

function closeStream() {
  stream?.close();
  stream = undefined;
}

const refreshEnrichment = Effect.fn("EnrichmentClient.refresh")(function* (membership: string) {
  if (api.origin === "" || membership === "") return;
  const since = state.membership === membership ? state.manifest.revision : undefined;
  const result = yield* fetchEnrichmentManifest({
    origin: api.origin,
    membership,
    since,
  }).pipe(Effect.orElseSucceed(() => "unchanged" as const));
  if (result === "unchanged" || state.membership !== membership) return;
  state = { membership, manifest: result };
  emit();
  const cache = yield* getCache();
  yield* Effect.ignore(cache.writeManifest(membership, result));
});

function attachStream(membership: string) {
  const opened = openEnrichmentStream(api.origin, membership);
  if (opened === undefined) return;
  opened.addEventListener("enrichment", () => {
    fork(refreshEnrichment(membership));
  });
  stream = opened;
}

const forgetPrevious = Effect.fn("EnrichmentClient.forgetPrevious")(function* (
  cache: EnrichmentCache,
  previous: string,
  next: string,
) {
  if (previous === "" || previous === next) return;
  blobMemory.clear();
  yield* Effect.ignore(cache.forget(previous));
});

const activateMembership = Effect.fn("EnrichmentClient.activate")(function* (
  membership: string,
  previous: string,
) {
  const cache = yield* getCache();
  yield* forgetPrevious(cache, previous, membership);
  closeStream();
  if (membership === "") {
    state = { membership: "", manifest: emptyEnrichmentManifest };
    emit();
    return;
  }
  const cached = yield* cache
    .readManifest(membership)
    .pipe(Effect.orElseSucceed(() => emptyEnrichmentManifest));
  state = { membership, manifest: cached };
  emit();
  attachStream(membership);
  yield* refreshEnrichment(membership);
});

function handleHostSnapshot() {
  const { status, membership } = host.snapshot().client;
  const active = status === "ready" ? membership : "";
  if (active === lastMembership) {
    if (active !== "") fork(refreshEnrichment(active));
    return;
  }
  const previous = lastMembership;
  lastMembership = active;
  fork(activateMembership(active, previous));
}

function ensureEnrichmentStarted() {
  if (started) return;
  started = true;
  host.subscribe(handleHostSnapshot);
  handleHostSnapshot();
}

export const subscribeEnrichment = (listener: () => void) => {
  ensureEnrichmentStarted();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getEnrichmentSnapshot = (): EnrichmentSnapshot => state;

const maxMemoryBlobs = 200;

function rememberBlob(key: string, uri: string) {
  if (blobMemory.size >= maxMemoryBlobs) {
    const oldest = blobMemory.keys().next().value;
    if (oldest !== undefined) blobMemory.delete(oldest);
  }
  blobMemory.set(key, uri);
}

/** Loads an immutable generated WebP blob: RAM LRU -> SQLite/IDB cache -> network. */
export const loadEnrichmentBlob = Effect.fn("EnrichmentClient.loadBlob")(function* (
  membership: string,
  sha256: string,
) {
  const key = `${membership}:${sha256}`;
  const hit = blobMemory.get(key);
  if (hit !== undefined) return Option.some(hit);
  const cache = yield* getCache();
  const stored = yield* cache
    .readBlob(membership, sha256)
    .pipe(Effect.orElseSucceed(() => Option.none()));
  if (Option.isSome(stored)) {
    const uri = `data:${stored.value.contentType};base64,${Base64.encode(stored.value.bytes)}`;
    rememberBlob(key, uri);
    return Option.some(uri);
  }
  if (api.origin === "") return Option.none<string>();
  const fetched = yield* fetchEnrichmentBlob({ origin: api.origin, sha256 }).pipe(Effect.option);
  if (Option.isNone(fetched)) return Option.none<string>();
  yield* Effect.ignore(cache.writeBlob(membership, fetched.value));
  const uri = `data:${fetched.value.contentType};base64,${Base64.encode(fetched.value.bytes)}`;
  rememberBlob(key, uri);
  return Option.some(uri);
});

export const triggerRegenerate = Effect.fn("EnrichmentClient.regenerate")(function* (
  request: RegenerateRequest,
) {
  if (api.origin === "") return false;
  const result = yield* requestRegenerate({ origin: api.origin, body: request }).pipe(
    Effect.map((r) => r.queued),
    Effect.orElseSucceed(() => false),
  );
  if (result) yield* refreshEnrichment(request.membership);
  return result;
});
