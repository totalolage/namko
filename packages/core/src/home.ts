import * as Arr from "effect/Array";
import type { project, Row } from "./list";
import { measure } from "./unit-catalog";

export type HomeProjection = ReturnType<typeof project>;
type HomeRestock = HomeProjection["restock"][number];

export interface PendingRequest {
  readonly id: string;
  readonly name: string;
}

export interface HomeInput {
  readonly projection: HomeProjection;
  readonly membership: string;
  readonly pendingRequests: readonly PendingRequest[];
}

export interface PantryCardItem {
  readonly row: HomeRestock;
  readonly photo: string;
}

export type ActionRecommendation =
  | { readonly kind: "conflicts"; readonly count: number }
  | { readonly kind: "requests"; readonly count: number; readonly firstName: string }
  | { readonly kind: "shop"; readonly remaining: number; readonly bought: number };

export interface StripRecommendation {
  readonly kind: "pantry";
  readonly items: readonly PantryCardItem[];
}

export type HomeRecommendation = ActionRecommendation | StripRecommendation;

export type HomeDashboard =
  | { readonly state: "empty" }
  | { readonly state: "caughtUp" }
  | {
      readonly state: "active";
      readonly heroes: readonly ActionRecommendation[];
      readonly strips: readonly StripRecommendation[];
      readonly secondary: readonly HomeRecommendation[];
    };

/** Open Shopping List only when this member ticked in the active session and items remain. */
export function smartLaunchTarget(input: {
  readonly projection: Pick<HomeProjection, "activeShoppers" | "rows">;
  readonly membership: string;
}): "list" | "home" {
  const { projection, membership } = input;
  if (membership === "") return "home";
  const hasRemaining = Arr.some(projection.rows, (row) => !row.done);
  return hasRemaining && projection.activeShoppers.includes(membership) ? "list" : "home";
}

const sameMeasure =
  (units: HomeProjection["units"]) =>
  (a: Pick<Row, "item" | "unit">, b: Pick<Row, "item" | "unit">) =>
    a.item === b.item &&
    measure(units, a.item, a.unit).base === measure(units, b.item, b.unit).base;

function isListedUnchecked(projection: HomeProjection, row: HomeRestock): boolean {
  const matches = sameMeasure(projection.units);
  return Arr.some(projection.rows, (current) => !current.done && matches(current, row));
}

function duePantryItems(projection: HomeProjection): readonly PantryCardItem[] {
  return Arr.map(
    Arr.filter(projection.restock, (row) => !isListedUnchecked(projection, row)),
    (row) => ({ row, photo: projection.itemPhotos.get(row.item) ?? "" }),
  );
}

function isEmptyHousehold(input: HomeInput): boolean {
  const { projection, pendingRequests } = input;
  return (
    projection.recipes.length === 0 &&
    projection.rows.length === 0 &&
    projection.purchases.length === 0 &&
    projection.conflicts.length === 0 &&
    pendingRequests.length === 0
  );
}

function shoppingRecommendation(projection: HomeProjection): ActionRecommendation | undefined {
  if (projection.rows.length === 0) return undefined;
  const remaining = Arr.filter(projection.rows, (row) => !row.done).length;
  if (remaining === 0) return undefined;
  const bought = projection.rows.length - remaining;
  return { kind: "shop", remaining, bought };
}

function urgentRecommendations(input: HomeInput): readonly ActionRecommendation[] {
  const items: ActionRecommendation[] = [];
  if (input.projection.conflicts.length > 0)
    items.push({ kind: "conflicts", count: input.projection.conflicts.length });
  const firstRequest = input.pendingRequests[0];
  if (firstRequest !== undefined)
    items.push({
      kind: "requests",
      count: input.pendingRequests.length,
      firstName: firstRequest.name,
    });
  return items;
}

function liveRecommendations(input: HomeInput): readonly ActionRecommendation[] {
  const shop = shoppingRecommendation(input.projection);
  return shop === undefined ? [] : [shop];
}

function stripRecommendations(projection: HomeProjection): readonly StripRecommendation[] {
  const pantry = duePantryItems(projection);
  return pantry.length > 0 ? [{ kind: "pantry", items: pantry }] : [];
}

function partition(
  actions: readonly ActionRecommendation[],
  strips: readonly StripRecommendation[],
): {
  readonly heroes: readonly ActionRecommendation[];
  readonly strips: readonly StripRecommendation[];
  readonly secondary: readonly HomeRecommendation[];
} {
  if (actions.length >= 2) {
    return {
      heroes: actions.slice(0, 2),
      strips: [],
      secondary: [...actions.slice(2), ...strips],
    };
  }
  return {
    heroes: actions,
    strips,
    secondary: [],
  };
}

/** Pure, priority-ordered dashboard model derived solely from existing household state. */
export function homeDashboard(input: HomeInput): HomeDashboard {
  if (isEmptyHousehold(input)) return { state: "empty" };
  const actions = [...urgentRecommendations(input), ...liveRecommendations(input)];
  const strips = stripRecommendations(input.projection);
  if (actions.length === 0 && strips.length === 0) {
    return { state: "caughtUp" };
  }
  return {
    state: "active",
    ...partition(actions, strips),
  };
}
