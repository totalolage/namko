import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import type { fetch as expoFetch, FetchRequestInit } from "expo/fetch";
import { dishOf } from "../../../../../packages/core/src/recipe-image";
import { boundedPhoto, type Photo } from "./photo";
import type { RecipeDraft } from "./plan";

export interface GenerationRequest {
  readonly membership: string;
  readonly name: string;
  readonly ingredients: readonly string[];
  readonly instructions?: string;
  readonly subject?: "ingredient";
}

export type GenerationProblem = "name" | "itemName" | "nameLength";

export type CheckedRequest =
  | { readonly ok: true; readonly value: GenerationRequest }
  | { readonly ok: false; readonly error: GenerationProblem };

/** Builds the request from the draft, or says why the draft cannot be sent. */
export const generationRequest =
  (membership: string) =>
  (draft: RecipeDraft): CheckedRequest => {
    const check = dishOf(draft);
    if (check._tag === "Unnamed") return { ok: false, error: "name" };
    if (check._tag === "TooLong") return { ok: false, error: "nameLength" };
    return { ok: true, value: { membership, ...check.dish } };
  };

/** Builds the request for one household item's picture; only its name is sent. */
export const itemGenerationRequest =
  (membership: string) =>
  (name: string): CheckedRequest => {
    const check = dishOf({ name, ingredients: [] });
    if (check._tag === "Unnamed") return { ok: false, error: "itemName" };
    if (check._tag === "TooLong") return { ok: false, error: "nameLength" };
    return {
      ok: true,
      value: { membership, name: check.dish.name, ingredients: [], subject: "ingredient" },
    };
  };

export type GenerationReason = "offline" | "unconfigured" | "quota" | "busy" | "failed";

/** The image was not generated. Nothing retries automatically. */
class GenerationFailed extends Schema.TaggedError<
  GenerationFailed,
  { readonly brand: unique symbol }
>()("GenerationFailed", {
  reason: Schema.Literals(["offline", "unconfigured", "quota", "busy", "failed"]),
}) {}

const statusReasons: Readonly<Record<number, GenerationReason>> = {
  503: "unconfigured",
  402: "quota",
  429: "busy",
};

/** 200 succeeds; 402, 503 and 429 have their own reasons and every other status failed. */
export const generationReason = (status: number): GenerationReason | undefined =>
  status === 200 ? undefined : (statusReasons[status] ?? "failed");

const fail = (reason: GenerationReason) => GenerationFailed.make({ reason });

const imageStreamType = "application/x-ndjson";
const lf = 0x0a;
const maxImageBytes = 10485760;

/** Bounds per NDJSON frame and preview count so a malformed or runaway stream stops early. */
export const streamLimits = {
  maxLineBytes: Math.ceil(maxImageBytes / 3) * 4 + 1024,
  maxPreviews: 16,
} as const;

const ImageFrame = Schema.Struct({
  type: Schema.Literals(["preview", "complete"]),
  image: Schema.Uint8ArrayFromBase64,
});

const ErrorFrame = Schema.Struct({
  type: Schema.Literal("error"),
  status: Schema.Int,
});

const decodeFrame = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Union([ImageFrame, ErrorFrame])),
);

const utf8 = new TextDecoder("utf-8", { fatal: true });

interface LineBuffer {
  chunks: Uint8Array[];
  bytes: number;
}

function joinLine(chunks: readonly Uint8Array[], total: number, tail: Uint8Array): Uint8Array {
  if (chunks.length === 0) return tail;
  const merged = new Uint8Array(total + tail.byteLength);
  let offset = 0;
  for (const part of chunks) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  merged.set(tail, offset);
  return merged;
}

function pushChunk(
  buffer: LineBuffer,
  chunk: Uint8Array,
  maxBytes: number,
): { readonly ok: true; readonly lines: readonly Uint8Array[] } | { readonly ok: false } {
  const lines: Uint8Array[] = [];
  let start = 0;
  while (start < chunk.byteLength) {
    const end = chunk.indexOf(lf, start);
    if (end === -1) {
      const rest = chunk.subarray(start);
      if (buffer.bytes + rest.byteLength > maxBytes) return { ok: false };
      buffer.chunks.push(rest);
      buffer.bytes += rest.byteLength;
      break;
    }
    const piece = chunk.subarray(start, end);
    if (buffer.bytes + piece.byteLength > maxBytes) return { ok: false };
    lines.push(joinLine(buffer.chunks, buffer.bytes, piece));
    buffer.chunks = [];
    buffer.bytes = 0;
    start = end + 1;
  }
  return { ok: true, lines };
}

const decodeUtf8 = (bytes: Uint8Array) =>
  Effect.try({
    try: () => utf8.decode(bytes),
    catch: () => fail("failed"),
  });

const parseFrame = Effect.fn("recipe.parseFrame")(function* (bytes: Uint8Array) {
  const text = yield* decodeUtf8(bytes);
  const frame = yield* decodeFrame(text).pipe(Effect.mapError(() => fail("failed")));
  if (frame.type === "error") return yield* fail(generationReason(frame.status) ?? "failed");
  const photo = boundedPhoto({ bytes: frame.image, type: "image/jpeg" });
  if (photo === undefined) return yield* fail("failed");
  return { kind: frame.type, photo } as const;
});

const readImageStream = Effect.fn("recipe.readImageStream")(function* <E>(
  stream: Stream.Stream<Uint8Array, E>,
  onPreview?: (photo: Photo) => Effect.Effect<void>,
) {
  const buffer: LineBuffer = { chunks: [], bytes: 0 };
  let previews = 0;
  let completed: Photo | undefined;
  const consumeChunk = Effect.fn("recipe.streamChunk")(function* (chunk: Uint8Array) {
    const pushed = pushChunk(buffer, chunk, streamLimits.maxLineBytes);
    if (!pushed.ok) return yield* fail("failed");
    for (const line of pushed.lines) {
      const frame = yield* parseFrame(line);
      if (frame.kind === "complete") {
        completed = frame.photo;
        return false;
      }
      previews += 1;
      if (previews > streamLimits.maxPreviews) return yield* fail("failed");
      if (onPreview !== undefined) yield* onPreview(frame.photo);
    }
    return true;
  });
  yield* stream.pipe(
    Stream.mapError(() => fail("failed")),
    Stream.runForEachWhile(consumeChunk),
  );
  return completed ?? (yield* fail("failed"));
});

const readJpegResponse = Effect.fn("recipe.readJpeg")(function* (
  response: HttpClientResponse.HttpClientResponse,
) {
  const bytes = yield* response.arrayBuffer.pipe(Effect.mapError(() => fail("failed")));
  const photo = boundedPhoto({ bytes: new Uint8Array(bytes), type: "image/jpeg" });
  if (photo === undefined) return yield* fail("failed");
  return photo;
});

const requestPhoto = Effect.fn("recipe.requestPhoto")(function* (
  origin: string,
  request: GenerationRequest,
  onPreview?: (photo: Photo) => Effect.Effect<void>,
) {
  const client = (yield* HttpClient.HttpClient).pipe(HttpClient.withScope);
  const response = yield* client
    .execute(
      HttpClientRequest.post(`${origin}/api/photos/generate`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ ...request, fallback: "gemini" }),
        HttpClientRequest.accept(imageStreamType),
      ),
    )
    .pipe(Effect.mapError(() => fail("offline")));
  const reason = generationReason(response.status);
  if (reason !== undefined) return yield* fail(reason);
  const mediaType = Str.toLowerCase(
    Str.trim(Str.split(response.headers["content-type"] ?? "", ";")[0] ?? ""),
  );
  if (mediaType === imageStreamType) return yield* readImageStream(response.stream, onPreview);
  if (mediaType !== "image/jpeg") return yield* fail("failed");
  return yield* readJpegResponse(response);
});

type FetchFn = Context.Service.Shape<typeof FetchHttpClient.Fetch>;

type ExpoResponse = Awaited<ReturnType<typeof expoFetch>>;

export type StreamingFetch = (
  input: string | URL,
  init?: FetchRequestInit,
) => Promise<ExpoResponse | Response>;

// Keep the host fetch function's platform extensions. Only this request's transport
// changes, after Effect has supplied the URL, version, authentication and abort signal.
export const asFetch = (impl: StreamingFetch): FetchFn =>
  new Proxy(globalThis.fetch, {
    apply(_target, _receiver, [url, init]: [string | URL, FetchRequestInit?]) {
      return impl(url, init);
    },
  });

/**
 * Requests the confirmed image with Gemini fallback enabled.
 * Streams previews as NDJSON when supported and returns only the final JPEG.
 */
export const generatePhoto = Effect.fn("recipe.generatePhoto")(function* (
  origin: string,
  request: GenerationRequest,
  onPreview?: (photo: Photo) => Effect.Effect<void>,
) {
  return yield* Effect.scoped(requestPhoto(origin, request, onPreview));
});
