import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Rec from "effect/Record";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import type { ClientState } from "../../../../packages/core/src/client";
import {
  allVariants,
  type EnrichmentManifest,
  emptyEnrichmentManifest,
} from "../../../../packages/core/src/enrichment";
import {
  type CachedBlob,
  createMemoryEnrichmentCache,
  type EnrichmentCache,
  openIndexedDbEnrichmentCache,
} from "../../../../packages/core/src/enrichment-cache";
import {
  fetchEnrichmentBlob,
  fetchEnrichmentManifest,
  fetchEnrichmentSettings,
  requestRegenerate,
  updateEnrichmentSettings,
} from "../../../../packages/core/src/enrichment-http";
import {
  type EnrichmentSettingsPatch,
  type EnrichmentSnapshot,
  HouseholdError,
  type Refusal,
  type RegenerateTarget,
} from "../household";

interface EventSourceLike {
  readonly addEventListener: (type: string, listener: () => void) => void;
  readonly close: () => void;
}
type EventSourceCtor = new (
  url: string,
  init: { readonly withCredentials: boolean },
) => EventSourceLike;

interface EnrichmentState {
  manifest: EnrichmentManifest;
  scope: string;
  stream: EventSourceLike | undefined;
  readonly blobUrls: Map<string, string>;
}

export const makeEnrichmentClient = Effect.fn("Household.enrichment")(function* (input: {
  readonly origin: string;
  readonly platform: "web" | "pwa";
  readonly reconnects: Stream.Stream<unknown>;
  readonly http: HttpClient.HttpClient;
  readonly membership: Effect.Effect<string, HouseholdError>;
  readonly states: Stream.Stream<ClientState>;
  readonly latestMembership: () => string;
  readonly cache?: EnrichmentCache | undefined;
}) {
  const cache =
    input.cache ??
    (yield* openIndexedDbEnrichmentCache({
      name: `namko-enrichment-${input.platform}`,
    }).pipe(Effect.orElseSucceed(() => createMemoryEnrichmentCache())));
  yield* Effect.addFinalizer(() => cache.close);

  const hub = yield* PubSub.sliding<EnrichmentSnapshot>(16);
  const state: EnrichmentState = {
    manifest: emptyEnrichmentManifest,
    scope: "",
    stream: undefined,
    blobUrls: new Map(),
  };
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      state.stream?.close();
      state.stream = undefined;
      revokeAllBlobs(state.blobUrls);
    }),
  );
  const refresh = (scope: string) =>
    refreshManifest({ origin: input.origin, http: input.http, cache, hub, state, scope });
  const eventsQueue = yield* Queue.unbounded<string>();
  yield* Stream.fromQueue(eventsQueue).pipe(
    Stream.runForEach((scope) => Effect.ignore(refresh(scope))),
    Effect.forkScoped,
  );

  yield* input.states.pipe(
    Stream.runForEach((clientState) =>
      Effect.ignore(
        syncState({
          origin: input.origin,
          http: input.http,
          clientState,
          cache,
          hub,
          state,
          refresh,
          onSignal: (scope) => Queue.offerUnsafe(eventsQueue, scope),
        }),
      ),
    ),
    Effect.forkScoped,
  );
  yield* input.reconnects.pipe(
    Stream.runForEach(() => Effect.ignore(refresh(input.latestMembership()))),
    Effect.forkScoped,
  );

  return enrichmentActions({
    origin: input.origin,
    http: input.http,
    membership: input.membership,
    hub,
    state,
    refresh,
  });
});

function refuse(reason: Refusal, detail: string) {
  return HouseholdError.make({ reason, detail });
}

function mapHttpError(reason: "offline" | "login" | "stale" | "notFound" | "invalid" | "failed") {
  if (reason === "offline") return refuse("offline", reason);
  if (reason === "login" || reason === "stale") return refuse("stale", reason);
  if (reason === "invalid") return refuse("invalid", reason);
  return refuse("rejected", reason);
}

function regenerateBody(scope: string, target: RegenerateTarget) {
  const base = { membership: scope, entityKind: target.entityKind, entityId: target.entityId };
  const withDetach = target.detach === true ? { ...base, detach: true } : base;
  return target.instructions !== undefined && target.instructions !== ""
    ? { ...withDetach, instructions: target.instructions }
    : withDetach;
}

const syncState = Effect.fn("Household.syncEnrichmentState")(function* (input: {
  readonly origin: string;
  readonly http: HttpClient.HttpClient;
  readonly clientState: ClientState;
  readonly cache: EnrichmentCache;
  readonly hub: PubSub.PubSub<EnrichmentSnapshot>;
  readonly state: EnrichmentState;
  readonly refresh: (scope: string) => Effect.Effect<void>;
  readonly onSignal: (scope: string) => void;
}) {
  const scope = input.clientState.status === "ready" ? input.clientState.membership : "";
  if (scope === input.state.scope) return yield* input.refresh(scope);
  input.state.stream?.close();
  input.state.stream = undefined;
  revokeAllBlobs(input.state.blobUrls);
  if (input.state.scope !== "") yield* Effect.ignore(input.cache.forget(input.state.scope));
  input.state.scope = scope;
  input.state.manifest = yield* readCachedManifest(input.cache, scope);
  yield* PubSub.publish(input.hub, snapshotOf(input.state));
  yield* hydrateBlobs({ ...input, scope, allowNetwork: false });
  const opened = openEvents(input.origin, scope);
  if (opened !== undefined) {
    opened.addEventListener("enrichment", () => input.onSignal(scope));
    input.state.stream = opened;
  }
  yield* input.refresh(scope);
});

const refreshManifest = Effect.fn("Household.refreshEnrichment")(function* (input: {
  readonly origin: string;
  readonly http: HttpClient.HttpClient;
  readonly cache: EnrichmentCache;
  readonly hub: PubSub.PubSub<EnrichmentSnapshot>;
  readonly state: EnrichmentState;
  readonly scope: string;
}) {
  if (input.scope === "") return;
  const since = input.state.scope === input.scope ? input.state.manifest.revision : undefined;
  const fetched = yield* fetchEnrichmentManifest({
    origin: input.origin,
    membership: input.scope,
    since,
  }).pipe(
    Effect.provideService(HttpClient.HttpClient, input.http),
    Effect.orElseSucceed(() => "unchanged" as const),
  );
  if (fetched !== "unchanged" && input.state.scope === input.scope) {
    input.state.manifest = fetched;
    yield* Effect.ignore(input.cache.writeManifest(input.scope, fetched));
    yield* PubSub.publish(input.hub, snapshotOf(input.state));
  }
  yield* hydrateBlobs({ ...input, allowNetwork: true });
});

const hydrateBlobs = Effect.fn("Household.hydrateEnrichmentBlobs")(function* (input: {
  readonly origin: string;
  readonly http: HttpClient.HttpClient;
  readonly cache: EnrichmentCache;
  readonly hub: PubSub.PubSub<EnrichmentSnapshot>;
  readonly state: EnrichmentState;
  readonly scope: string;
  readonly allowNetwork: boolean;
}) {
  if (input.scope === "" || input.state.scope !== input.scope) return;
  let changed = false;
  for (const sha256 of manifestShas(input.state.manifest)) {
    if (input.state.blobUrls.has(sha256)) continue;
    const url = yield* loadOneBlob({
      origin: input.origin,
      http: input.http,
      cache: input.cache,
      scope: input.scope,
      sha256,
      allowNetwork: input.allowNetwork,
    });
    if (input.state.scope !== input.scope) {
      if (Option.isSome(url)) revokeBlobUrl(url.value);
      return;
    }
    if (Option.isSome(url)) {
      input.state.blobUrls.set(sha256, url.value);
      changed = true;
    }
  }
  if (changed) yield* PubSub.publish(input.hub, snapshotOf(input.state));
});

const loadOneBlob = Effect.fn("Household.loadEnrichmentBlob")(function* (input: {
  readonly origin: string;
  readonly http: HttpClient.HttpClient;
  readonly cache: EnrichmentCache;
  readonly scope: string;
  readonly sha256: string;
  readonly allowNetwork: boolean;
}) {
  const cached = yield* input.cache
    .readBlob(input.scope, input.sha256)
    .pipe(Effect.orElseSucceed(() => Option.none()));
  if (Option.isSome(cached)) return Option.some(toLocalUrl(cached.value));
  if (!input.allowNetwork || input.origin === "") return Option.none<string>();
  const fetched = yield* fetchEnrichmentBlob({
    origin: input.origin,
    sha256: input.sha256,
  }).pipe(Effect.provideService(HttpClient.HttpClient, input.http), Effect.option);
  if (Option.isNone(fetched)) return Option.none<string>();
  yield* Effect.ignore(input.cache.writeBlob(input.scope, fetched.value));
  return Option.some(toLocalUrl(fetched.value));
});

const readCachedManifest = Effect.fn("Household.readCachedManifest")(function* (
  cache: EnrichmentCache,
  scope: string,
) {
  if (scope === "") return emptyEnrichmentManifest;
  return yield* cache.readManifest(scope).pipe(Effect.orElseSucceed(() => emptyEnrichmentManifest));
});

function snapshotOf(state: EnrichmentState): EnrichmentSnapshot {
  return { manifest: state.manifest, blobs: Rec.fromEntries(state.blobUrls) };
}

function toLocalUrl(blob: CachedBlob): string {
  const createUrl: ((value: Blob) => string) | undefined = Reflect.get(URL, "createObjectURL");
  if (createUrl !== undefined) {
    const copy = new Uint8Array(blob.bytes.byteLength);
    copy.set(blob.bytes);
    return createUrl(new Blob([copy], { type: blob.contentType }));
  }
  return `data:${blob.contentType};base64,${Base64.encode(blob.bytes)}`;
}

function revokeBlobUrl(url: string) {
  const revokeUrl: ((value: string) => void) | undefined = Reflect.get(URL, "revokeObjectURL");
  if (Str.startsWith("blob:")(url) && revokeUrl !== undefined) {
    revokeUrl(url);
  }
}

function revokeAllBlobs(urls: Map<string, string>) {
  for (const url of urls.values()) revokeBlobUrl(url);
  urls.clear();
}

function manifestShas(manifest: EnrichmentManifest): readonly string[] {
  const seen = new Set<string>();
  for (const concept of Rec.values(manifest.concepts)) {
    for (const variant of allVariants) {
      const asset = concept.variants[variant];
      if (asset !== undefined) seen.add(asset.sha256);
    }
  }
  return [...seen];
}

function openEvents(origin: string, scope: string): EventSourceLike | undefined {
  if (origin === "" || scope === "") return undefined;
  const Source: EventSourceCtor | undefined = Reflect.get(globalThis, "EventSource");
  if (Source === undefined) return undefined;
  return new Source(`${origin}/api/sync/events?membership=${encodeURIComponent(scope)}`, {
    withCredentials: true,
  });
}

function enrichmentActions(input: {
  readonly origin: string;
  readonly http: HttpClient.HttpClient;
  readonly membership: Effect.Effect<string, HouseholdError>;
  readonly hub: PubSub.PubSub<EnrichmentSnapshot>;
  readonly state: EnrichmentState;
  readonly refresh: (scope: string) => Effect.Effect<void>;
}) {
  const provideHttp = Effect.provideService(HttpClient.HttpClient, input.http);
  return {
    enrichments: Stream.concat(
      Stream.sync(() => snapshotOf(input.state)),
      Stream.fromPubSub(input.hub),
    ),
    enrichmentSettings: Effect.gen(function* () {
      const scope = yield* input.membership;
      return yield* provideHttp(
        fetchEnrichmentSettings({ origin: input.origin, membership: scope }),
      ).pipe(Effect.mapError((e) => mapHttpError(e.reason)));
    }),
    updateEnrichmentSettings: Effect.fn("Household.updateEnrichmentSettings")(function* (
      patch: EnrichmentSettingsPatch,
    ) {
      const scope = yield* input.membership;
      const updated = yield* provideHttp(
        updateEnrichmentSettings({
          origin: input.origin,
          body: { membership: scope, ...patch },
        }),
      ).pipe(Effect.mapError((e) => mapHttpError(e.reason)));
      yield* Effect.ignore(input.refresh(scope));
      return updated;
    }),
    regenerateEnrichment: Effect.fn("Household.regenerateEnrichment")(function* (
      target: RegenerateTarget,
    ) {
      const scope = yield* input.membership;
      yield* provideHttp(
        requestRegenerate({ origin: input.origin, body: regenerateBody(scope, target) }),
      ).pipe(Effect.mapError((e) => mapHttpError(e.reason)));
      yield* Effect.ignore(input.refresh(scope));
    }),
  };
}
