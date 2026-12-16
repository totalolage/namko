import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { dishOf } from "../../../../../packages/core/src/recipe-image";
import { boundedPhoto } from "./photo";
import type { RecipeDraft } from "./plan";

/**
 * Exactly what leaves the device for an image: the dish name and ingredient names, or one
 * ingredient's name with `subject: "ingredient"` and no ingredients. `generatePhoto` adds only
 * `fallback: "gemini"`, which lets the server pass the same names to Google Gemini.
 */
export interface GenerationRequest {
  readonly membership: string;
  readonly name: string;
  readonly ingredients: readonly string[];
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

/**
 * Asks the server to draw the dish, falling back to Google Gemini as the consent discloses.
 * The returned JPEG saves like any chosen photo.
 */
export const generatePhoto = Effect.fn("recipe.generatePhoto")(function* (
  origin: string,
  request: GenerationRequest,
) {
  const client = yield* HttpClient.HttpClient;
  const response = yield* client
    .execute(
      HttpClientRequest.post(`${origin}/api/photos/generate`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ ...request, fallback: "gemini" }),
        HttpClientRequest.accept("image/jpeg"),
      ),
    )
    .pipe(Effect.mapError(() => fail("offline")));
  const reason = generationReason(response.status);
  if (reason !== undefined) return yield* fail(reason);
  const type = Str.trim(Str.split(response.headers["content-type"] ?? "", ";")[0] ?? "");
  const bytes = yield* response.arrayBuffer.pipe(Effect.mapError(() => fail("failed")));
  const photo = boundedPhoto({ bytes: new Uint8Array(bytes), type: Str.toLowerCase(type) });
  if (photo === undefined || photo.type !== "image/jpeg") return yield* fail("failed");
  return photo;
});
