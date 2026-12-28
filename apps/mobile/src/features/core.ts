import type { project } from "../../../../packages/core/src/list";

/** The household projection every screen renders. */
export type List = ReturnType<typeof project>;
export type Row = List["rows"][number];
export type Buy = List["purchases"][number];
export type Recipe = List["recipes"][number];
export type Ingredient = Recipe["ingredients"][number];
export type { KitchenNeed as Need, RecipePick } from "../../../../packages/core/src/list";
export type Conflict = List["conflicts"][number];
export type { Client, ClientState, Edit } from "../../../../packages/core/src/client";
export { kitchenNeeds, project, projectAt } from "../../../../packages/core/src/list";
export type { Intent } from "../../../../packages/core/src/operations";
