import type { project } from "../../../../packages/core/src/list";

/** The household projection every screen renders. */
export type List = ReturnType<typeof project>;
export type Row = List["rows"][number];
export type Buy = List["purchases"][number];
export type Recipe = List["recipes"][number];
export type Ingredient = Recipe["ingredients"][number];
export type Batch = List["plan"][number];
export type Need = List["kitchen"][number];
export type Conflict = List["conflicts"][number];
export type { Client, ClientState } from "../../../../packages/core/src/client";
export { project } from "../../../../packages/core/src/list";
export type { Intent } from "../../../../packages/core/src/operations";
export { baseUnit } from "../../../../packages/core/src/units";
