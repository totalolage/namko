import { Command, Component } from "@effect/ui";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Dish, Household, HouseholdError } from "../household";
import { AppMessage } from "./messages";

/** Image types the photo upload accepts, offered by the picker and checked before queueing. */
export const photoTypes = ["image/jpeg", "image/png", "image/webp", "image/heic"] as const;
const maxBytes = 10 * 1024 * 1024;

/** Where a recipe photo comes from: a file the user chose or took, or a generation. */
export const PhotoSource = Schema.Union([
  Schema.TaggedStruct("Chosen", { file: Schema.instanceOf(File) }),
  Schema.TaggedStruct("Generated", { dish: Dish }),
]);
export type PhotoSource = typeof PhotoSource.Type;

/** Some pickers leave the type empty; the upload then names it JPEG, as before. */
const acceptable = (file: File) =>
  (file.type === "" || Arr.contains(photoTypes, file.type)) &&
  file.size > 0 &&
  file.size <= maxBytes;

const refusedFile = HouseholdError.make({ reason: "invalid", detail: "Unsupported photo file" });

/**
 * Queues a recipe photo through the usual upload path and gives a local preview of it. A new
 * photo interrupts the previous one, and so does the cancel button. Generation is never retried.
 */
export class PhotoWork extends Command.Service<PhotoWork>()("namko/PhotoWork", {
  args: { source: PhotoSource },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const household = yield* Household;
      const store = Effect.fn("PhotoWork.store")(function* (file: File) {
        if (!acceptable(file)) return yield* refusedFile;
        const photo = yield* household.photo(file);
        const preview = yield* Effect.sync(() => URL.createObjectURL(file));
        return AppMessage.UploadedPhoto({ photo, preview });
      });
      const stored = (file: File) =>
        store(file).pipe(
          Effect.catchTag("HouseholdError", (error) =>
            Effect.succeed(AppMessage.FailedPhoto({ reason: error.reason })),
          ),
        );
      return Effect.fn("PhotoWork")(function* ({ source }: { readonly source: PhotoSource }) {
        if (source._tag === "Chosen") return yield* stored(source.file);
        return yield* household.generatePhoto(source.dish).pipe(
          Effect.flatMap((bytes) =>
            stored(new File([bytes], "generated.jpg", { type: "image/jpeg" })),
          ),
          Effect.catchTag("GenerationError", (error) =>
            Effect.succeed(AppMessage.FailedGeneratePhoto({ reason: error.reason })),
          ),
        );
      });
    }),
  );
}

/** Frees a local preview once nothing shows it. */
export const ReleasePreview = Command.make(
  "namko/ReleasePreview",
  { args: { url: Schema.String } },
  ({ url }) => Effect.sync(() => URL.revokeObjectURL(url)).pipe(Effect.as(Component.noop)),
);
