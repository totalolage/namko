import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { ingredientNamed, sameName } from "../../../../../packages/core/src/ingredient-lookup";
import { attachPhoto, coverBase } from "../../../../../packages/core/src/photo-attachment";
import { type ClientState, type Intent, project, type Recipe } from "../core";
import type { Photo } from "./photo";
import { generationRequest, itemGenerationRequest } from "./photo-generation";
import { recipeDraft } from "./plan";

export type Target = { readonly recipe: Recipe } | { readonly item: string; readonly name: string };

export type PhotoOwner =
  | { readonly recipe: string; readonly base: string; readonly photo: string }
  | { readonly item: string };

export type ItemTarget =
  | { readonly kind: "fixed"; readonly item: string }
  /** An item being created: its photo stays staged until Create, whatever name is typed. */
  | { readonly kind: "new" }
  | { readonly kind: "draft"; readonly item: string | undefined; readonly name: string };

export type ItemPhotoDecision =
  | { readonly kind: "persist"; readonly owner: { readonly item: string } }
  | { readonly kind: "stage" }
  | { readonly kind: "ignore" };

export const ownerOfTarget = (target: Target): PhotoOwner =>
  "recipe" in target
    ? { recipe: target.recipe.recipe, base: target.recipe.base, photo: target.recipe.photo }
    : { item: target.item };

/** Existing recipes show their stored photo and never stage; new recipes show their staged draft. */
export const recipeEditorPhoto = ({
  recipe,
  staged,
}: {
  readonly recipe: Recipe | undefined;
  readonly staged: Photo | undefined;
}) =>
  recipe === undefined
    ? { current: "", photo: staged }
    : { current: recipe.photo, photo: undefined };

export const requestFor = (membership: string) => (target: Target) =>
  "recipe" in target
    ? generationRequest(membership)(recipeDraft(target.recipe))
    : itemGenerationRequest(membership)(target.name);

/** Existing household item this draft refers to, or undefined when it would create a new one. */
export function existingItem(input: {
  readonly item: string | undefined;
  readonly name: string;
  readonly catalog: ReadonlyMap<string, string>;
}): string | undefined {
  if (input.item !== undefined) return input.item;
  const trimmed = Str.trim(input.name);
  if (trimmed === "") return undefined;
  return ingredientNamed(trimmed)(input.catalog) ?? undefined;
}

/** Decides whether a finished item photo saves immediately, stages on a new item, or drops. */
export function decideItemPhoto(input: {
  readonly startedName: string;
  readonly current: ItemTarget;
  readonly catalog: ReadonlyMap<string, string>;
}): ItemPhotoDecision {
  if (input.current.kind === "fixed")
    return { kind: "persist", owner: { item: input.current.item } };
  if (input.current.kind === "new") return { kind: "stage" };
  if (!sameName({ before: input.startedName, after: input.current.name }))
    return { kind: "ignore" };
  const item = existingItem({
    item: input.current.item,
    name: input.current.name,
    catalog: input.catalog,
  });
  return item === undefined ? { kind: "stage" } : { kind: "persist", owner: { item } };
}

/** Builds the photo-only intent for an existing entity against the latest household operations. */
export function photoOnlyIntent(input: {
  readonly owner: PhotoOwner;
  readonly id: string;
  readonly operations: ClientState["operations"];
}): Intent | undefined {
  const { owner, id } = input;
  if ("item" in owner) return attachPhoto(owner)(id);
  const current = Arr.findFirst(
    project(input.operations).recipes,
    (r) => r.recipe === owner.recipe,
  );
  if (Option.isNone(current)) return undefined;
  return attachPhoto({ recipe: owner.recipe, base: coverBase(owner)(current.value) })(id);
}

export interface PhotoHost<E, R> {
  readonly snapshot: () => { readonly client: Pick<ClientState, "membership" | "operations"> };
  readonly photo: (photo: Photo) => Effect.Effect<string, E, R>;
  readonly record: (intent: Intent) => Effect.Effect<void, E, R>;
  readonly remember?: (id: string, photo: Photo) => void;
}

function commitPhoto<E, R>(ports: PhotoHost<E, R>) {
  return Effect.fn("photo.commit")(function* (input: {
    readonly membership: string;
    readonly owner: PhotoOwner;
    readonly photo: Photo;
  }) {
    const id = yield* ports.photo(input.photo);
    const after = ports.snapshot().client;
    if (after.membership !== input.membership) return false;
    const intent = photoOnlyIntent({ owner: input.owner, id, operations: after.operations });
    if (intent === undefined) return false;
    ports.remember?.(id, input.photo);
    yield* ports.record(intent);
    return true;
  });
}

/**
 * Persists a finished photo immediately for an existing recipe or household item.
 * Returns true once the bytes are queued and the photo-only intent is recorded.
 */
export function makePhotoPersister<E, R>(ports: PhotoHost<E, R>) {
  const commit = commitPhoto(ports);
  return Effect.fn("photo.persist")(function* (input: {
    readonly membership: string;
    readonly owner: PhotoOwner;
    readonly photo: Photo;
  }) {
    const before = ports.snapshot().client;
    if (before.membership !== input.membership) return false;
    const ready = photoOnlyIntent({
      owner: input.owner,
      id: "check",
      operations: before.operations,
    });
    if (ready === undefined) return false;
    return yield* commit(input).pipe(Effect.orElseSucceed(() => false));
  });
}
