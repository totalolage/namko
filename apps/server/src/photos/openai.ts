import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import OpenAI, { APIError } from "openai";
import type { ApiError } from "../http/errors";
import {
  busy,
  type Draw,
  failed,
  isJpeg,
  type Preview,
  quota,
  Refused,
  visit,
  withDeadline,
} from "./provider";

type Request = { readonly signal: AbortSignal };
export interface OpenAIImages {
  readonly draw: (
    input: OpenAI.Images.ImageGenerateParamsNonStreaming,
    request: Request,
  ) => Promise<unknown>;
  readonly stream: (
    input: OpenAI.Images.ImageGenerateParamsStreaming,
    request: Request,
  ) => Promise<AsyncIterable<unknown>>;
}

const settings = {
  model: "gpt-image-2",
  size: "1152x768",
  quality: "medium",
  output_format: "jpeg",
  n: 1,
} as const;
const partialImages = 2;

const output = Schema.Struct({
  data: Schema.Tuple([Schema.Struct({ b64_json: Schema.Uint8ArrayFromBase64 })]),
});
const event = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("image_generation.partial_image"),
    b64_json: Schema.Uint8ArrayFromBase64,
  }),
  Schema.Struct({
    type: Schema.Literal("image_generation.completed"),
    b64_json: Schema.Uint8ArrayFromBase64,
  }),
]);

function refusal(error: APIError): ApiError | Refused {
  if (
    error.type === "insufficient_quota" ||
    error.code === "credit_balance_exhausted" ||
    error.code === "insufficient_quota" ||
    error.status === 402
  )
    return Refused.make({ error: quota });
  if (error.status === 429) return Refused.make({ error: busy });
  if (error.status === 503 || error.status === 500 || error.status === 502)
    return Refused.make({ error: failed });
  return failed;
}
const rejected = (error: Error) => (error instanceof APIError ? refusal(error) : failed);

const once = Effect.fn("OpenAI.once")(function* (
  images: OpenAIImages,
  prompt: string,
  signal: AbortSignal,
) {
  const raw = yield* Effect.tryPromise({
    try: () => images.draw({ ...settings, prompt }, { signal }),
    catch: (error) => (error instanceof Error ? rejected(error) : failed),
  });
  const {
    data: [{ b64_json: bytes }],
  } = yield* Schema.decodeUnknownEffect(output)(raw).pipe(Effect.mapError(() => failed));
  return bytes;
});

// Only a refusal of the request itself may fall back; once the stream is open it may be billed.
const streamed = Effect.fn("OpenAI.streamed")(function* (
  images: OpenAIImages,
  prompt: string,
  preview: Preview,
  signal: AbortSignal,
) {
  const source = yield* Effect.tryPromise({
    try: () =>
      images.stream(
        { ...settings, prompt, stream: true, partial_images: partialImages },
        { signal },
      ),
    catch: (error) => (error instanceof Error ? rejected(error) : failed),
  });
  let result: Uint8Array | undefined;
  yield* visit(
    source,
    event,
    partialImages + 1,
    Effect.fn("OpenAI.event")(function* ({ type, b64_json: bytes }, index) {
      if (!isJpeg(bytes)) return yield* failed;
      if (type === "image_generation.completed") {
        result = bytes;
        return "stop" as const;
      }
      if (index >= partialImages) return yield* failed;
      yield* preview(bytes);
      return "next" as const;
    }),
  );
  return result ?? (yield* failed);
});

/** GPT Image. With a preview it streams up to two partial JPEGs before the final image. */
export const openaiImage =
  (images: OpenAIImages): Draw =>
  (prompt, preview) =>
    withDeadline((signal) =>
      preview === undefined
        ? once(images, prompt, signal)
        : streamed(images, prompt, preview, signal),
    ).pipe(Effect.withSpan("Generation.openai"));

export const openaiClient = (apiKey: string): OpenAIImages => {
  const client = new OpenAI({
    apiKey,
    baseURL: "https://api.openai.com/v1",
    maxRetries: 0,
    timeout: 90000,
    logLevel: "off",
  });
  return {
    draw: (input, request) => client.images.generate(input, request),
    stream: (input, request) => client.images.generate(input, request),
  };
};
