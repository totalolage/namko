import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import type { Intent, Recipe } from "../core";

const supported = new Set(["image/jpeg", "image/png", "image/webp", "image/heic"]);
export function selectedPhoto(asset: {
  readonly base64?: string | null;
  readonly mimeType?: string;
  readonly fileSize?: number;
}) {
  const type = asset.mimeType ?? "image/jpeg";
  if (!supported.has(type) || (asset.fileSize ?? 0) > 10485760) return;
  const decoded = Base64.decode(asset.base64 ?? "");
  if (Result.isFailure(decoded)) return;
  const bytes = decoded.success;
  if (bytes.length === 0 || bytes.length > 10485760) return;
  return { bytes, type };
}

export const withPhoto = (input: {
  readonly recipe: Recipe | undefined;
  readonly edits: readonly Intent[];
  readonly id: string;
}): readonly Intent[] => {
  const first = input.edits[0];
  if (first?.kind === "recipe") return [{ ...first, photo: input.id }];
  if (input.recipe === undefined) return input.edits;
  return [
    { kind: "recipe", recipe: input.recipe.recipe, base: input.recipe.base, photo: input.id },
  ];
};
