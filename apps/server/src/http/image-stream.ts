import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Response from "effect/http/HttpServerResponse";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { ApiError } from "./errors";

export const imageStreamType = "application/x-ndjson";

type Draw = (
  preview: (bytes: Uint8Array) => Effect.Effect<void>,
) => Effect.Effect<Uint8Array, ApiError>;

const line = (type: "preview" | "complete", bytes: Uint8Array) =>
  `{"type":"${type}","image":"${Base64.encode(bytes)}"}\n`;

// Once streaming starts the HTTP status is fixed. Exactly one terminal line settles the draft.
export function imageStream(draw: Draw) {
  const body = Stream.callback<string>(
    Effect.fn("Generation.stream")(function* (queue) {
      const preview = (bytes: Uint8Array) =>
        Effect.asVoid(Queue.offer(queue, line("preview", bytes)));
      const terminal = yield* draw(preview).pipe(
        Effect.match({
          onSuccess: (bytes) => line("complete", bytes),
          onFailure: (error) => `{"type":"error","status":${error.status}}\n`,
        }),
      );
      yield* Queue.offer(queue, terminal);
      yield* Queue.end(queue);
    }),
  );
  return Response.stream(Stream.encodeText(body), {
    contentType: imageStreamType,
    headers: { "cache-control": "no-store, no-transform", "x-accel-buffering": "no" },
  });
}
