import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

export const imagePlaceholder = "ghcr.io/totalolage/namko:VERSION";

class ComposeTemplateError extends Schema.TaggedError<
  ComposeTemplateError,
  { readonly brand: unique symbol }
>()("ComposeTemplateError", {
  message: Schema.String,
}) {}

const versionPattern = /^\d+\.\d+\.\d+$/;

/** The household Compose YAML with every Namko image pinned to one release tag. */
export const renderCompose = Effect.fn("renderCompose")(function* (release: {
  readonly template: string;
  readonly version: string;
}) {
  if (!versionPattern.test(release.version))
    return yield* ComposeTemplateError.make({ message: `Invalid version ${release.version}` });
  if (!Str.includes(imagePlaceholder)(release.template))
    return yield* ComposeTemplateError.make({ message: `Template lacks ${imagePlaceholder}` });
  return Str.replaceAll(
    imagePlaceholder,
    `ghcr.io/totalolage/namko:${release.version}`,
  )(release.template);
});
