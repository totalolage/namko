import * as Arr from "effect/Array";

/** Joins class names, skipping empty and false entries. */
export const cn = (...classes: readonly (string | false | undefined)[]) =>
  Arr.join(
    Arr.filter(classes, (c): c is string => c !== undefined && c !== false && c !== ""),
    " ",
  );
