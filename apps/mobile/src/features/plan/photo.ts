import * as Arr from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import type { Intent, Recipe } from "../core";

const supported = new Set(["image/jpeg", "image/png", "image/webp", "image/heic"]);
const maxBytes = 10485760;

/** Photo bytes queued with a recipe save. */
export interface Photo {
  readonly bytes: Uint8Array;
  readonly type: string;
}

/** Only supported, nonempty images up to 10 MB may be queued. */
export function boundedPhoto(photo: Photo): Photo | undefined {
  if (!supported.has(photo.type)) return;
  if (photo.bytes.length === 0 || photo.bytes.length > maxBytes) return;
  return photo;
}

export function selectedPhoto(asset: {
  readonly base64?: string | null;
  readonly mimeType?: string;
  readonly fileSize?: number;
}) {
  if ((asset.fileSize ?? 0) > maxBytes) return;
  const decoded = Base64.decode(asset.base64 ?? "");
  if (Result.isFailure(decoded)) return;
  return boundedPhoto({ bytes: decoded.success, type: asset.mimeType ?? "image/jpeg" });
}

/** A data URI that previews photo bytes before they are saved. */
export const photoUri = (photo: Photo) => `data:${photo.type};base64,${Base64.encode(photo.bytes)}`;

/** Names the photo on the recipe edit, keeping edits it depends on, such as new units. */
export const withPhoto = (input: {
  readonly recipe: Recipe | undefined;
  readonly edits: readonly Intent[];
  readonly id: string;
}): readonly Intent[] => {
  if (Arr.some(input.edits, (edit) => edit.kind === "recipe"))
    return Arr.map(input.edits, (edit) =>
      edit.kind === "recipe" ? { ...edit, photo: input.id } : edit,
    );
  if (input.recipe === undefined) return input.edits;
  return [
    ...input.edits,
    { kind: "recipe", recipe: input.recipe.recipe, base: input.recipe.base, photo: input.id },
  ];
};
