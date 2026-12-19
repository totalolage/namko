import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  EnrichmentManifest,
  EnrichmentSettingsResponse,
  type RegenerateRequest,
  type UpdateSettingsRequest,
} from "./enrichment";
import type { CachedBlob } from "./enrichment-cache";

export class EnrichmentHttpError extends Schema.TaggedError<
  EnrichmentHttpError,
  { readonly brand: unique symbol }
>()("EnrichmentHttpError", {
  reason: Schema.Literals(["offline", "login", "stale", "notFound", "invalid", "failed"]),
}) {}

const httpError = (reason: EnrichmentHttpError["reason"]) => EnrichmentHttpError.make({ reason });

const trimOrigin = (origin: string) =>
  Str.endsWith("/")(origin) ? Str.slice(0, -1)(origin) : origin;

const statusReason = (status: number): EnrichmentHttpError["reason"] => {
  if (status === 401) return "login";
  if (status === 403) return "stale";
  if (status === 404) return "notFound";
  if (status === 400) return "invalid";
  return "failed";
};

const QueuedResponse = Schema.Struct({ queued: Schema.Boolean });

const execute = (request: HttpClientRequest.HttpClientRequest) =>
  Effect.flatMap(HttpClient.HttpClient, (http) =>
    http.execute(request).pipe(Effect.mapError(() => httpError("offline"))),
  );

export const fetchEnrichmentManifest = Effect.fn("EnrichmentHttp.fetchManifest")(function* (input: {
  readonly origin: string;
  readonly membership: string;
  readonly since?: number | undefined;
}) {
  let req = HttpClientRequest.get(`${trimOrigin(input.origin)}/api/enrichment`).pipe(
    HttpClientRequest.setUrlParam("membership", input.membership),
  );
  if (input.since !== undefined) {
    req = HttpClientRequest.setUrlParam("since", String(input.since))(req);
  }
  const response = yield* execute(req);
  if (response.status === 304) return "unchanged" as const;
  if (response.status !== 200) return yield* httpError(statusReason(response.status));
  return yield* HttpClientResponse.schemaBodyJson(EnrichmentManifest)(response).pipe(
    Effect.mapError(() => httpError("failed")),
  );
});

const mediaType = (header: string | undefined): string => {
  const clean = Str.trim(Str.split(header ?? "", ";")[0] ?? "");
  return clean === "" ? "image/webp" : clean;
};

export const fetchEnrichmentBlob = Effect.fn("EnrichmentHttp.fetchBlob")(function* (input: {
  readonly origin: string;
  readonly sha256: string;
}) {
  const req = HttpClientRequest.get(
    `${trimOrigin(input.origin)}/api/enrichment/blobs/${encodeURIComponent(input.sha256)}`,
  );
  const response = yield* execute(req);
  if (response.status !== 200) return yield* httpError(statusReason(response.status));
  const buffer = yield* response.arrayBuffer.pipe(Effect.mapError(() => httpError("offline")));
  const bytes = new Uint8Array(buffer);
  if (bytes.length === 0) return yield* httpError("failed");
  return {
    sha256: input.sha256,
    contentType: mediaType(response.headers["content-type"]),
    bytes,
  } satisfies CachedBlob;
});

export const requestRegenerate = Effect.fn("EnrichmentHttp.requestRegenerate")(function* (input: {
  readonly origin: string;
  readonly body: RegenerateRequest;
}) {
  const req = HttpClientRequest.post(`${trimOrigin(input.origin)}/api/enrichment/regenerate`).pipe(
    HttpClientRequest.bodyJsonUnsafe(input.body),
  );
  const response = yield* execute(req);
  if (response.status !== 202 && response.status !== 200)
    return yield* httpError(statusReason(response.status));
  return yield* HttpClientResponse.schemaBodyJson(QueuedResponse)(response).pipe(
    Effect.mapError(() => httpError("failed")),
  );
});

export const fetchEnrichmentSettings = Effect.fn("EnrichmentHttp.fetchSettings")(function* (input: {
  readonly origin: string;
  readonly membership: string;
}) {
  const req = HttpClientRequest.get(`${trimOrigin(input.origin)}/api/enrichment/settings`).pipe(
    HttpClientRequest.setUrlParam("membership", input.membership),
  );
  const response = yield* execute(req);
  if (response.status !== 200) return yield* httpError(statusReason(response.status));
  return yield* HttpClientResponse.schemaBodyJson(EnrichmentSettingsResponse)(response).pipe(
    Effect.mapError(() => httpError("failed")),
  );
});

export const updateEnrichmentSettings = Effect.fn("EnrichmentHttp.updateSettings")(
  function* (input: { readonly origin: string; readonly body: UpdateSettingsRequest }) {
    const req = HttpClientRequest.put(`${trimOrigin(input.origin)}/api/enrichment/settings`).pipe(
      HttpClientRequest.bodyJsonUnsafe(input.body),
    );
    const response = yield* execute(req);
    if (response.status !== 200) return yield* httpError(statusReason(response.status));
    return yield* HttpClientResponse.schemaBodyJson(EnrichmentSettingsResponse)(response).pipe(
      Effect.mapError(() => httpError("failed")),
    );
  },
);
