import {
  type GenerateContentParameters,
  ApiError as GoogleError,
  GoogleGenAI,
} from "@google/genai";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { busy, failed, type Preview, quota, visit, withDeadline } from "./provider";
import { maxPhotoBytes } from "./service";

export interface GeminiModels {
  readonly draw: (input: GenerateContentParameters) => Promise<unknown>;
  readonly stream: (input: GenerateContentParameters) => Promise<AsyncIterable<unknown>>;
}

const part = Schema.Struct({
  thought: Schema.optional(Schema.Boolean),
  inlineData: Schema.optional(
    Schema.Struct({
      mimeType: Schema.Literals(["image/png", "image/jpeg", "image/webp"]),
      data: Schema.Uint8ArrayFromBase64,
    }),
  ),
});
type Part = typeof part.Type;
const output = Schema.Struct({
  candidates: Schema.Tuple([
    Schema.Struct({
      finishReason: Schema.Literal("STOP"),
      content: Schema.Struct({ parts: Schema.Array(part) }),
    }),
  ]),
});
const chunk = Schema.Struct({
  candidates: Schema.optional(
    Schema.Tuple([
      Schema.Struct({
        finishReason: Schema.optional(Schema.String),
        content: Schema.optional(
          Schema.Struct({ parts: part.pipe(Schema.Array, Schema.optional) }),
        ),
      }),
    ]),
  ),
});
// Thought frames, the final image and metadata arrive in a few dozen chunks at most.
const maxChunks = 256;

// Gemini is the last provider, so its refusals are final.
function refusal(error: GoogleError) {
  if (error.status === 402) return quota;
  if (error.status !== 429) return failed;
  // This paid-only model has zero allowance on the Gemini free tier.
  return Str.includes("-FreeTier")(error.message) ? quota : busy;
}
const rejected = (error: Error) => (error instanceof GoogleError ? refusal(error) : failed);

const request = (prompt: string, signal: AbortSignal): GenerateContentParameters => ({
  model: "gemini-nano-banana-3",
  contents: prompt,
  config: {
    responseModalities: ["IMAGE"],
    imageConfig: { aspectRatio: "3:2", imageSize: "1K" },
    abortSignal: signal,
  },
});

// Thought images are drafts the model discards; only the final image counts.
const finals = (parts: ReadonlyArray<Part>) =>
  Arr.flatMap(parts, (p) =>
    p.thought !== true && p.inlineData !== undefined ? [p.inlineData.data] : [],
  );

const once = Effect.fn("Gemini.once")(function* (
  models: GeminiModels,
  prompt: string,
  signal: AbortSignal,
) {
  const raw = yield* Effect.tryPromise({
    try: () => models.draw(request(prompt, signal)),
    catch: (error) => (error instanceof Error ? rejected(error) : failed),
  });
  const {
    candidates: [candidate],
  } = yield* Schema.decodeUnknownEffect(output)(raw).pipe(Effect.mapError(() => failed));
  return finals(candidate.content.parts);
});

const streamed = Effect.fn("Gemini.streamed")(function* (
  models: GeminiModels,
  prompt: string,
  signal: AbortSignal,
) {
  const source = yield* Effect.tryPromise({
    try: () => models.stream(request(prompt, signal)),
    catch: (error) => (error instanceof Error ? rejected(error) : failed),
  });
  const images: Uint8Array[] = [];
  let finish: string | undefined;
  yield* visit(
    source,
    chunk,
    maxChunks,
    Effect.fn("Gemini.chunk")(function* ({ candidates }) {
      const [candidate] = candidates ?? [];
      images.push(...finals(candidate?.content?.parts ?? []));
      finish = candidate?.finishReason ?? finish;
      if (images.length > 1 || (finish !== undefined && finish !== "STOP")) return yield* failed;
      return "next" as const;
    }),
  );
  return finish === "STOP" ? images : yield* failed;
});

/**
 * Gemini Nano Banana 3. Its stream exposes only thought drafts before the final image,
 * so it never emits previews.
 */
const draw = Effect.fn("Gemini.draw")(function* (
  models: GeminiModels,
  prompt: string,
  streaming: boolean,
  signal: AbortSignal,
) {
  const images = yield* streaming ? streamed(models, prompt, signal) : once(models, prompt, signal);
  const [bytes] = images;
  if (images.length !== 1 || bytes === undefined || bytes.length > maxPhotoBytes)
    return yield* failed;
  // Keep the existing JPEG contract even when Gemini returns PNG.
  return yield* Effect.tryPromise({
    try: () => new Bun.Image(bytes, { maxPixels: 4000000 }).jpeg({ quality: 90 }).bytes(),
    catch: () => failed,
  });
});

export const geminiImage = (models: GeminiModels) => (prompt: string, preview?: Preview) =>
  withDeadline((signal) => draw(models, prompt, preview !== undefined, signal)).pipe(
    Effect.withSpan("Generation.gemini"),
  );

export const geminiClient = (apiKey: string): GeminiModels => {
  const google = new GoogleGenAI({
    apiKey,
    vertexai: false,
    httpOptions: { timeout: 90000, retryOptions: { attempts: 1 } },
  });
  return {
    draw: (input) => google.models.generateContent(input),
    stream: (input) => google.models.generateContentStream(input),
  };
};
