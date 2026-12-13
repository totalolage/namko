import * as Arr from "effect/Array";

/** One route parameter as a string. Repeated parameters use the first value. */
export function param(value: string | readonly string[] | undefined): string {
  if (value === undefined) return "";
  return Arr.ensure(value)[0] ?? "";
}
