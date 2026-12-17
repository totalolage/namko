import { Command, Component } from "@effect/ui";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { attachPhoto } from "../../../../packages/core/src/photo-attachment";
import { Dish, Household, HouseholdError } from "../household";
import { activeState } from "./active-state";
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

export const PhotoOwner = Schema.Union([
  Schema.Struct({ recipe: Schema.String, base: Schema.String }),
  Schema.Struct({ item: Schema.String }),
]);
export type PhotoOwner = typeof PhotoOwner.Type;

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
  args: { membership: Schema.String, source: PhotoSource, owner: Schema.optional(PhotoOwner) },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const household = yield* Household;
      const store = Effect.fn("PhotoWork.store")(function* (
        membership: string,
        file: File,
        owner: PhotoOwner | undefined,
      ) {
        if (!acceptable(file)) return yield* refusedFile;
        yield* activeState(household, membership);
        const photo = yield* owner === undefined
          ? household.photo(file)
          : Effect.uninterruptible(
              Effect.gen(function* () {
                const id = yield* household.photo(file);
                yield* activeState(household, membership);
                yield* household.send(attachPhoto(owner)(id));
                return id;
              }),
            );
        const preview = yield* Effect.sync(() => URL.createObjectURL(file));
        return AppMessage.UploadedPhoto({
          photo,
          attached: owner !== undefined,
          preview,
        });
      });
      const stored = (membership: string, file: File, owner: PhotoOwner | undefined) =>
        store(membership, file, owner).pipe(
          Effect.catchTag("HouseholdError", (error) =>
            Effect.succeed(AppMessage.FailedPhoto({ reason: error.reason })),
          ),
        );
      return Effect.fn("PhotoWork")(function* ({
        membership,
        source,
        owner,
      }: {
        readonly membership: string;
        readonly source: PhotoSource;
        readonly owner?: PhotoOwner | undefined;
      }) {
        if (source._tag === "Chosen") return yield* stored(membership, source.file, owner);
        return yield* household.generatePhoto(source.dish).pipe(
          Effect.flatMap((bytes) =>
            stored(membership, new File([bytes], "generated.jpg", { type: "image/jpeg" }), owner),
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
