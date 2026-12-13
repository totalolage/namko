import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as UrlParams from "effect/http/UrlParams";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { EventSourceLike } from "../src/client";
import { Operation } from "../src/operations";

type StreamEvent = "open" | "error" | "cursor" | "revoked";
interface FakeSource extends EventSourceLike {
  readonly emit: (type: StreamEvent) => void;
}

interface Reply {
  readonly status: number;
  readonly body: Schema.Json;
}

interface Faults {
  offline: boolean;
  /** Commit the next push, then lose its response. */
  dropPushResponse: boolean;
  /** Fail pulls whose cursor is at or past this value. */
  failPullFrom: number;
  photoStatus: number;
}

export interface FakeServer {
  readonly log: Operation[];
  readonly photos: Map<string, { readonly type: string; readonly bytes: Uint8Array }>;
  readonly faults: Faults;
  readonly active: Set<string>;
  readonly sources: Set<FakeSource>;
  readonly member: (membership: string) => void;
  readonly refuse: (reply: Reply) => void;
  readonly emit: (type: StreamEvent) => void;
  readonly events: (url: string) => Option.Option<EventSourceLike>;
  readonly client: HttpClient.HttpClient;
}

const PushBody = Schema.fromJsonString(
  Schema.Struct({ membership: Schema.String, operations: Schema.Array(Operation) }),
);
const decodePush = Schema.decodeUnknownEffect(PushBody);
const encodeOperations = Schema.encodeUnknownEffect(Schema.toCodecJson(Schema.Array(Operation)));

const lost = (request: HttpClientRequest.HttpClientRequest, description: string) =>
  Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({ request, description }),
    }),
  );

const bytesOf = (request: HttpClientRequest.HttpClientRequest) =>
  request.body._tag === "Uint8Array" ? request.body.body : new Uint8Array();

const param = (request: HttpClientRequest.HttpClientRequest, name: string) =>
  request.urlParams.pipe(
    UrlParams.getFirst(name),
    Option.getOrElse(() => ""),
  );

/** An in-process household server with a deduplicating, ordered log and fault switches. */
export function createFakeServer(page = 2): FakeServer {
  const log: Operation[] = [];
  const accepted = new Set<string>();
  const photos = new Map<string, { readonly type: string; readonly bytes: Uint8Array }>();
  const sources = new Set<FakeSource>();
  const active = new Set(["m1"]);
  const faults: Faults = {
    offline: false,
    dropPushResponse: false,
    failPullFrom: Number.POSITIVE_INFINITY,
    photoStatus: 201,
  };
  let access: Reply = { status: 200, body: { status: "active", membership: "m1" } };

  const route = (request: HttpClientRequest.HttpClientRequest, url: URL) =>
    Effect.gen(function* () {
      const respond = (body: Schema.Json, status = 200) =>
        HttpClientResponse.fromWeb(request, Response.json(body, { status }));
      if (faults.offline) return yield* lost(request, "Network request failed");
      if (url.pathname === "/api/household") return respond(access.body, access.status);
      if (url.pathname === "/api/sync/push") {
        const text = new TextDecoder().decode(bytesOf(request));
        const body = yield* decodePush(text).pipe(Effect.orDie);
        if (!active.has(body.membership)) return respond({ error: "membership-stale" }, 403);
        for (const operation of body.operations)
          if (!accepted.has(operation.id)) {
            accepted.add(operation.id);
            log.push(operation);
          }
        if (faults.dropPushResponse) {
          faults.dropPushResponse = false;
          return yield* lost(request, "Connection reset after commit");
        }
        return respond({ accepted: Arr.map(body.operations, (o) => o.id) });
      }
      if (!active.has(param(request, "membership")))
        return respond({ error: "membership-stale" }, 403);
      if (url.pathname === "/api/sync/pull") {
        const cursor = Number(param(request, "cursor"));
        if (cursor >= faults.failPullFrom)
          return yield* lost(request, "Connection reset during pull");
        const operations = Arr.take(Arr.drop(log, cursor), page);
        const next = cursor + operations.length;
        const encoded = yield* encodeOperations(operations).pipe(Effect.orDie);
        return respond({ operations: encoded, cursor: next, more: next < log.length });
      }
      if (faults.photoStatus >= 300) return respond({ error: "photo" }, faults.photoStatus);
      const id = decodeURIComponent(Str.slice("/api/photos/".length)(url.pathname));
      const type = request.body._tag === "Uint8Array" ? request.body.contentType : "";
      photos.set(id, { type, bytes: bytesOf(request) });
      return respond({ id, sha256: "" }, faults.photoStatus);
    });

  const events = (_url: string) => {
    const listeners = new Map<string, Array<() => void>>();
    const source: FakeSource = {
      addEventListener: (type, listener) => {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
      close: () => {
        sources.delete(source);
      },
      emit: (type) => {
        for (const listener of listeners.get(type) ?? []) listener();
      },
    };
    sources.add(source);
    return Option.some(source);
  };

  return {
    log,
    photos,
    faults,
    active,
    sources,
    member: (membership) => {
      access = { status: 200, body: { status: "active", membership } };
      active.add(membership);
    },
    refuse: (reply) => {
      access = reply;
    },
    emit: (type) => {
      for (const source of sources) source.emit(type);
    },
    events,
    client: HttpClient.make(route),
  };
}
