import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Fn from "effect/Function";
import * as HttpClient from "effect/http/HttpClient";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

/** Retrieval state of a stored photo for the requested ID. */
export type StoredPhoto =
  | { readonly kind: "empty" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly uri: string }
  | { readonly kind: "unavailable" };

/** Settled outcome of retrieving one stored photo. */
export type StoredPhotoOutcome =
  | { readonly kind: "ready"; readonly uri: string }
  | { readonly kind: "unavailable" };

/** A settled retrieval tied to the photo ID and retry attempt that produced it. */
export interface StoredPhotoRecord {
  readonly id: string;
  readonly attempt: number;
  readonly outcome: StoredPhotoOutcome;
}

const emptyPhoto: StoredPhoto = { kind: "empty" };
const loadingPhoto: StoredPhoto = { kind: "loading" };
const unavailablePhoto: StoredPhotoOutcome = { kind: "unavailable" };

const defaultRetryBase: Duration.Input = "250 millis";

class PhotoNotReady extends Schema.TaggedError<PhotoNotReady, { readonly brand: unique symbol }>()(
  "PhotoNotReady",
  {},
) {}

class PhotoUnavailable extends Schema.TaggedError<
  PhotoUnavailable,
  { readonly brand: unique symbol }
>()("PhotoUnavailable", {}) {}

const photoMediaType = (header: string | undefined) => {
  const mediaType = Str.trim(Str.split(header ?? "", ";")[0] ?? "");
  return mediaType === "" ? "image/jpeg" : mediaType;
};

const loadOnce = Effect.fn("recipe.loadPhoto")(function* (input: {
  readonly origin: string;
  readonly id: string;
}) {
  const client = yield* HttpClient.HttpClient;
  const response = yield* client.get(`${input.origin}/api/photos/${encodeURIComponent(input.id)}`);
  // The recipe can reach the planner before its queued photo finishes uploading.
  if (response.status === 404) return yield* PhotoNotReady.make();
  if (response.status !== 200) return yield* PhotoUnavailable.make();
  const buffer = yield* response.arrayBuffer;
  const bytes = new Uint8Array(buffer);
  if (bytes.length === 0) return yield* PhotoUnavailable.make();
  const type = photoMediaType(response.headers["content-type"]);
  return `data:${type};base64,${Base64.encode(bytes)}`;
});

/**
 * Fetches a stored photo as a data URI, retrying while a freshly queued upload is not yet ready.
 * Any other failure settles as `unavailable` instead of staying stuck in `loading`.
 */
export const loadStoredPhoto = Effect.fn("recipe.loadStoredPhoto")(
  (input: { readonly origin: string; readonly id: string; readonly retryBase?: Duration.Input }) =>
    loadOnce(input).pipe(
      Effect.retry({
        while: (error) => error._tag === "PhotoNotReady",
        // The mounted slot owns the retry fiber. Uploads can outlast the initial fast retries.
        schedule: Schedule.exponential(input.retryBase ?? defaultRetryBase).pipe(
          Schedule.modifyDelay(({ duration }) =>
            duration.pipe(Duration.min(Duration.seconds(30)), Effect.succeed),
          ),
        ),
      }),
      Effect.match({
        onFailure: (): StoredPhotoOutcome => unavailablePhoto,
        onSuccess: (uri): StoredPhotoOutcome => ({ kind: "ready", uri }),
      }),
    ),
);

/** Projects the current retrieval state; empty IDs never load and stale records never leak. */
export function storedPhotoState(input: {
  readonly id: string;
  readonly attempt: number;
  readonly record: StoredPhotoRecord | undefined;
}): StoredPhoto {
  if (input.id === "") return emptyPhoto;
  if (
    input.record !== undefined &&
    input.record.id === input.id &&
    input.record.attempt === input.attempt
  ) {
    return input.record.outcome;
  }
  return loadingPhoto;
}

/** Retries the same non-empty photo once on reconnect unless it is already ready. */
export function shouldRetryPhoto(input: {
  readonly id: string;
  readonly previous: { readonly id: string; readonly online: boolean };
  readonly online: boolean;
  readonly record: StoredPhotoRecord | undefined;
}): boolean {
  if (input.id === "" || input.previous.id !== input.id) return false;
  if (input.previous.online || !input.online) return false;
  return !(input.record?.id === input.id && input.record.outcome.kind === "ready");
}

/** Bound retained base64 characters per active household. Map order tracks recent mounts. */
export function createPhotoCache(limit = 24 * 1024 * 1024) {
  const photos = new Map<string, Extract<StoredPhotoOutcome, { kind: "ready" }>>();
  let size = 0;
  function remove(id: string) {
    size -= photos.get(id)?.uri.length ?? 0;
    photos.delete(id);
  }
  return {
    peek: (id: string) => photos.get(id),
    remember(id: string, outcome: StoredPhotoOutcome) {
      if (outcome.kind !== "ready" || outcome.uri.length > limit) return;
      remove(id);
      photos.set(id, outcome);
      size += outcome.uri.length;
      for (const key of photos.keys()) {
        if (size <= limit) break;
        remove(key);
      }
    },
  };
}

/** Starts loading one photo ID and returns a cancel handle that ignores stale completions. */
export function startStoredPhoto<R>(input: {
  readonly id: string;
  readonly attempt: number;
  readonly cache: ReturnType<typeof createPhotoCache>;
  readonly load: (id: string) => Effect.Effect<StoredPhotoOutcome, never, R>;
  readonly fork: (effect: Effect.Effect<void, never, R>) => () => void;
  readonly clear: () => void;
  readonly settle: (record: StoredPhotoRecord) => void;
}): () => void {
  input.clear();
  if (input.id === "") return Fn.constVoid;
  const settle = (outcome: StoredPhotoOutcome) => {
    input.cache.remember(input.id, outcome);
    input.settle({ id: input.id, attempt: input.attempt, outcome });
  };
  const cached = input.cache.peek(input.id);
  if (cached !== undefined) {
    settle(cached);
    return Fn.constVoid;
  }
  let active = true;
  const stop = input.fork(
    input.load(input.id).pipe(
      Effect.tap((outcome) =>
        Effect.sync(() => {
          if (active) settle(outcome);
        }),
      ),
      Effect.asVoid,
    ),
  );
  return () => {
    active = false;
    stop();
  };
}
