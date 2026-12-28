import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";
import type { Photo } from "./client-store";
import { Operation } from "./operations";

/** What the server says about this device's account. See docs/api.md. */
export type Access =
  | { readonly kind: "member"; readonly membership: string }
  | {
      readonly kind: "login" | "waiting" | "declined" | "removed" | "offline" | "incompatible";
    };

/** Why a membership-scoped request did not succeed. `rejected` is permanent for that request. */
export type Failure = "login" | "stale" | "offline" | "rejected" | "incompatible";

export interface Scoped {
  readonly origin: string;
  readonly membership: string;
}

/** Push sends at most this many operations per request. The server accepts up to 500. */
export const pushLimit = 500;

const HouseholdBody = Schema.Union([
  Schema.Struct({ status: Schema.Literal("active"), membership: Schema.NonEmptyString }),
  Schema.Struct({ status: Schema.Literals(["waiting", "declined", "removed"]) }),
]);
const PullBody = Schema.Struct({
  operations: Schema.Array(Operation),
  cursor: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  more: Schema.optional(Schema.Boolean),
});

/** 401 signs out, 403 is a membership error, 426 requires an update, everything else retries. */
function failure(status: number): Failure {
  if (status === 401) return "login";
  if (status === 403) return "stale";
  if (status === 426) return "incompatible";
  return "offline";
}

const offline = Effect.orElseSucceed((): Failure => "offline");

export const household = Effect.fn("household")(
  function* (origin: string) {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.get(`${origin}/api/household`);
    if (response.status === 401) return { kind: "login" } satisfies Access;
    if (response.status === 426) return { kind: "incompatible" } satisfies Access;
    if (response.status !== 200) return { kind: "offline" } satisfies Access;
    const decoded = yield* response.pipe(
      HttpClientResponse.schemaBodyJson(HouseholdBody),
      Effect.result,
    );
    if (decoded._tag === "Failure") {
      return (
        Schema.isSchemaError(decoded.failure) ? { kind: "incompatible" } : { kind: "offline" }
      ) satisfies Access;
    }
    const body = decoded.success;
    return body.status === "active"
      ? ({ kind: "member", membership: body.membership } satisfies Access)
      : ({ kind: body.status } satisfies Access);
  },
  Effect.orElseSucceed((): Access => ({ kind: "offline" })),
);

export interface PushRequest extends Scoped {
  readonly operations: readonly Operation[];
}

export const push = Effect.fn("push")(function* (request: PushRequest) {
  const client = yield* HttpClient.HttpClient;
  const body = yield* HttpClientRequest.bodyJson(
    HttpClientRequest.post(`${request.origin}/api/sync/push`),
    { membership: request.membership, operations: request.operations },
  );
  const response = yield* client.execute(body);
  return response.status === 200 ? true : failure(response.status);
}, offline);

export interface PullRequest extends Scoped {
  readonly cursor: number;
}

export const pull = Effect.fn("pull")(function* (request: PullRequest) {
  const client = yield* HttpClient.HttpClient;
  const response = yield* client.get(`${request.origin}/api/sync/pull`, {
    urlParams: {
      membership: request.membership,
      cursor: String(request.cursor),
      itemPhotos: "1",
      recipeUnits: "1",
      packSizes: "1",
      cupSizes: "1",
      sessionSettings: "1",
      shoppingEdits: "1",
    },
  });
  if (response.status !== 200) return failure(response.status);
  const decoded = yield* response.pipe(HttpClientResponse.schemaBodyJson(PullBody), Effect.result);
  if (decoded._tag === "Failure") {
    return Schema.isSchemaError(decoded.failure)
      ? ("incompatible" satisfies Failure)
      : ("offline" satisfies Failure);
  }
  return decoded.success;
}, offline);

export interface UploadRequest extends Scoped {
  readonly photo: Photo;
}

/** 200 and 201 store the bytes. 422 means the ID holds different bytes, so retrying cannot help. */
export const upload = Effect.fn("upload")(function* (request: UploadRequest) {
  const client = yield* HttpClient.HttpClient;
  const { photo } = request;
  const response = yield* client.execute(
    HttpClientRequest.put(`${request.origin}/api/photos/${encodeURIComponent(photo.id)}`, {
      urlParams: { membership: request.membership },
    }).pipe(HttpClientRequest.bodyUint8Array(photo.bytes, photo.type)),
  );
  if (response.status === 200 || response.status === 201) return true;
  return response.status === 422 ? "rejected" : failure(response.status);
}, offline);

export const eventsUrl = (request: Scoped) =>
  `${request.origin}/api/sync/events?${new URLSearchParams({ membership: request.membership })}`;
