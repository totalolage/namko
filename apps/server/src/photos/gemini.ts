import { type GenerateContentParameters, ApiError as GoogleError } from "@google/genai";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { ApiError } from "../http/errors";
import { maxPhotoBytes } from "./service";

const part = Schema.Struct({
  thought: Schema.optional(Schema.Boolean),
  inlineData: Schema.optional(
    Schema.Struct({
      mimeType: Schema.Literals(["image/png", "image/jpeg", "image/webp"]),
      data: Schema.Uint8ArrayFromBase64,
    }),
  ),
});
const output = Schema.Struct({
  candidates: Schema.Tuple([
    Schema.Struct({
      finishReason: Schema.Literal("STOP"),
      content: Schema.Struct({ parts: Schema.Array(part) }),
    }),
  ]),
});

export const failed = ApiError.make({ status: 502, body: { error: "generation-failed" } });
export const busy = ApiError.make({ status: 429, body: { error: "generation-busy" } });
export const quota = ApiError.make({ status: 402, body: { error: "generation-quota" } });

function refusal(error: GoogleError) {
  if (error.status === 402) return quota;
  if (error.status !== 429) return failed;
  // This paid-only model has zero allowance on the Gemini free tier.
  return Str.includes("-FreeTier")(error.message) ? quota : busy;
}

export const geminiImage = (send: (input: GenerateContentParameters) => Promise<unknown>) =>
  Effect.fn("Gemini.image")(function* (prompt: string) {
    const raw = yield* Effect.tryPromise({
      try: () =>
        send({
          model: "gemini-nano-banana-3",
          contents: prompt,
          config: {
            responseModalities: ["IMAGE"],
            imageConfig: { aspectRatio: "3:2", imageSize: "1K" },
          },
        }),
      catch: (error) => (error instanceof GoogleError ? refusal(error) : failed),
    });
    const {
      candidates: [candidate],
    } = yield* Schema.decodeUnknownEffect(output)(raw).pipe(Effect.mapError(() => failed));
    const images = Arr.filter(
      candidate.content.parts,
      (p) => p.thought !== true && p.inlineData !== undefined,
    );
    const bytes = images[0]?.inlineData?.data;
    if (images.length !== 1 || bytes === undefined || bytes.length > maxPhotoBytes)
      return yield* failed;
    // Keep the existing JPEG contract even when Gemini returns PNG.
    return yield* Effect.tryPromise({
      try: () => new Bun.Image(bytes, { maxPixels: 4000000 }).jpeg({ quality: 90 }).bytes(),
      catch: () => failed,
    });
  });
