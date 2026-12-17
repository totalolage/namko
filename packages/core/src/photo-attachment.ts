interface Cover {
  readonly base: string;
  readonly photo: string;
}

/** Advance across unrelated edits, but preserve conflicts with a competing cover. */
export const coverBase = (seen: Cover) => (current: Cover | undefined) =>
  current?.photo === seen.photo ? current.base : seen.base;

type Owner = { readonly recipe: string; readonly base: string } | { readonly item: string };

export const attachPhoto = (owner: Owner) => (photo: string) =>
  "recipe" in owner
    ? ({ kind: "recipe", recipe: owner.recipe, base: owner.base, photo } as const)
    : ({
        kind: "set",
        item: owner.item,
        unit: "",
        amount: null,
        photoOnly: true,
        itemPhoto: photo,
      } as const);
