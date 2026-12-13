import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";

/**
 * Where online-only requests go. The app runtime adds version headers and cookies;
 * `headers` carries per-request credentials such as an Android bearer session.
 */
export interface ApiConfig {
  readonly origin: string;
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

/** The request could not reach the server. Online-only actions wait for a connection. */
class Offline extends Schema.TaggedError<Offline, { readonly brand: unique symbol }>()(
  "Offline",
  {},
) {}

/** The server answered with a status or body the client does not understand. */
export class Unexpected extends Schema.TaggedError<Unexpected, { readonly brand: unique symbol }>()(
  "Unexpected",
  {
    status: Schema.Int,
  },
) {}

export interface Reply {
  readonly status: number;
  readonly body: Schema.Json;
}

/** Sends a JSON request with the session cookie and returns its status and body. */
export const send = Effect.fn("namko.api.send")(function* (
  config: ApiConfig,
  request: HttpClientRequest.HttpClientRequest,
) {
  const response = yield* HttpClient.execute(
    request.pipe(
      HttpClientRequest.prependUrl(config.origin),
      HttpClientRequest.setHeaders(config.headers ?? {}),
      HttpClientRequest.acceptJson,
    ),
  ).pipe(Effect.mapError(() => Offline.make()));
  const body = yield* response.json.pipe(Effect.orElseSucceed((): Schema.Json => null));
  return { status: response.status, body } satisfies Reply;
});

/** Decodes a reply body, failing with its status when it has another shape. */
export const decodeReply =
  <A>(decoder: (body: Schema.Json) => Effect.Effect<A, Schema.SchemaError>) =>
  (reply: Reply) =>
    decoder(reply.body).pipe(Effect.mapError(() => Unexpected.make({ status: reply.status })));

/** A JSON request for an online-only route. */
export const json = (request: {
  readonly method: "POST" | "DELETE";
  readonly path: string;
  readonly body: Schema.Json;
}) =>
  HttpClientRequest.bodyJsonUnsafe(
    HttpClientRequest.make(request.method)(request.path),
    request.body,
  );
