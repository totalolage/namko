import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ApiError } from "../http/errors";
import { maxPhotoBytes } from "./service";

export const failed = ApiError.make({ status: 502, body: { error: "generation-failed" } });
export const busy = ApiError.make({ status: 429, body: { error: "generation-busy" } });
export const quota = ApiError.make({ status: 402, body: { error: "generation-quota" } });

/** Receives a validated provider preview. It must not block past the provider deadline. */
export type Preview = (jpeg: Uint8Array) => Effect.Effect<void>;

/** The provider refused before producing anything, so a consented fallback may run. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  { error: ApiError },
) {}

export const isRefused = Schema.is(Refused);

export type Draw = (
  prompt: string,
  preview?: Preview,
) => Effect.Effect<Uint8Array, ApiError | Refused>;

const providerTimeout = 90000;

export const isJpeg = (bytes: Uint8Array) =>
  bytes.length <= maxPhotoBytes && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;

/** Bounds a whole provider exchange, stream included, and aborts its request when it ends. */
export const withDeadline = <A, E>(call: (signal: AbortSignal) => Effect.Effect<A, E>) =>
  Effect.suspend(() => {
    const controller = new AbortController();
    return call(controller.signal).pipe(
      Effect.timeoutOrElse({ duration: providerTimeout, orElse: () => Effect.fail(failed) }),
      Effect.ensuring(Effect.sync(() => controller.abort())),
    );
  });

/** Decodes at most `limit` events and fails if the source neither ends nor is stopped by then. */
export const visit = Effect.fn("Generation.visit")(function* <A>(
  source: AsyncIterable<unknown>,
  schema: Schema.ConstraintDecoder<A, never>,
  limit: number,
  step: (event: A, index: number) => Effect.Effect<"next" | "stop", ApiError>,
) {
  const events = source[Symbol.asyncIterator]();
  const decode = Schema.decodeUnknownEffect(schema);
  for (let seen = 0; seen < limit; seen++) {
    const next = yield* Effect.tryPromise({ try: () => events.next(), catch: () => failed });
    if (next.done === true) return;
    const event = yield* decode(next.value).pipe(Effect.mapError(() => failed));
    if ((yield* step(event, seen)) === "stop") return;
  }
  return yield* failed;
});
