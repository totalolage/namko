import * as Arr from "effect/Array";
import type { project, Row } from "./list";
import { measure } from "./unit-catalog";

export type HomeProjection = ReturnType<typeof project>;
type HomeBatch = HomeProjection["cooking"][number];
type HomeRestock = HomeProjection["restock"][number];

export interface PendingRequest {
  readonly id: string;
  readonly name: string;
}

export interface HomeInput {
  readonly projection: HomeProjection;
  readonly membership: string;
  readonly pendingClosure: boolean;
  readonly pendingRequests: readonly PendingRequest[];
}

export interface CookingCardItem {
  readonly batch: HomeBatch;
  readonly photo: string;
  readonly missingNames: readonly string[];
  readonly canQuickCook: boolean;
}

export interface PantryCardItem {
  readonly row: HomeRestock;
  readonly photo: string;
}

export type ActionRecommendation =
  | { readonly kind: "conflicts"; readonly count: number }
  | { readonly kind: "requests"; readonly count: number; readonly firstName: string }
  | { readonly kind: "finish"; readonly bought: number }
  | { readonly kind: "join"; readonly remaining: number; readonly bought: number }
  | { readonly kind: "review"; readonly count: number }
  | { readonly kind: "kitchen"; readonly planned: number }
  | { readonly kind: "shop"; readonly remaining: number; readonly bought: number }
  | { readonly kind: "plan" };

export type StripRecommendation =
  | { readonly kind: "cooking"; readonly batches: readonly CookingCardItem[] }
  | { readonly kind: "pantry"; readonly items: readonly PantryCardItem[] };

export type HomeRecommendation = ActionRecommendation | StripRecommendation;

export type HomeDashboard =
  | { readonly state: "empty"; readonly pendingClosure: boolean }
  | {
      readonly state: "caughtUp";
      readonly planned: number;
      readonly pendingClosure: boolean;
    }
  | {
      readonly state: "active";
      readonly pendingClosure: boolean;
      readonly heroes: readonly ActionRecommendation[];
      readonly strips: readonly StripRecommendation[];
      readonly secondary: readonly HomeRecommendation[];
    };

/** Open Shopping List only when this member joined or ticked in the open trip and has not finished. */
export function smartLaunchTarget(input: {
  readonly projection: Pick<HomeProjection, "participants" | "finished">;
  readonly membership: string;
}): "list" | "home" {
  const { projection, membership } = input;
  if (membership === "") return "home";
  const active =
    projection.participants.includes(membership) && !projection.finished.includes(membership);
  return active ? "list" : "home";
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

function cookingItems(projection: HomeProjection): readonly CookingCardItem[] {
  const photos = new Map(Arr.map(projection.recipes, (recipe) => [recipe.recipe, recipe.photo]));
  return Arr.map(projection.cooking, (batch) => ({
    batch,
    photo: photos.get(batch.recipe) ?? "",
    missingNames: Arr.map(batch.missing, (id) => projection.catalog.get(id) ?? id),
    canQuickCook: batch.missing.length === 0,
  }));
}

function isEmptyHousehold(input: HomeInput): boolean {
  const { projection, pendingRequests } = input;
  return (
    projection.recipes.length === 0 &&
    projection.rows.length === 0 &&
    projection.cooking.length === 0 &&
    projection.plan.length === 0 &&
    projection.purchases.length === 0 &&
    projection.conflicts.length === 0 &&
    pendingRequests.length === 0
  );
}

function shoppingRecommendation(
  projection: HomeProjection,
  membership: string,
): ActionRecommendation | undefined {
  if (projection.rows.length === 0) return undefined;
  const remaining = Arr.filter(projection.rows, (row) => !row.done).length;
  const bought = projection.rows.length - remaining;
  if (remaining === 0) return { kind: "finish", bought };
  const joined = projection.participants.includes(membership);
  const othersShopping = Arr.filter(
    projection.participants,
    (participant) => participant !== membership,
  ).length;
  if (othersShopping > 0 && !joined) return { kind: "join", remaining, bought };
  return { kind: "shop", remaining, bought };
}

function kitchenRecommendation(projection: HomeProjection): ActionRecommendation | undefined {
  const changed = Arr.filter(projection.kitchen, (need) => need.changed).length;
  if (changed > 0) return { kind: "review", count: changed };
  const unreviewed = Arr.some(projection.kitchen, (need) => !need.reviewed);
  if (projection.plan.length > 0 && unreviewed)
    return { kind: "kitchen", planned: projection.plan.length };
  return undefined;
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
  const items: ActionRecommendation[] = [];
  const shop = shoppingRecommendation(input.projection, input.membership);
  const kitchen = kitchenRecommendation(input.projection);
  if (shop !== undefined && (shop.kind === "finish" || shop.kind === "join")) items.push(shop);
  if (kitchen !== undefined) items.push(kitchen);
  if (shop !== undefined && shop.kind === "shop") items.push(shop);
  if (input.projection.cooking.length === 0 && input.projection.plan.length === 0)
    items.push({ kind: "plan" });
  return items;
}

function stripRecommendations(projection: HomeProjection): readonly StripRecommendation[] {
  const strips: StripRecommendation[] = [];
  const batches = cookingItems(projection);
  if (batches.length > 0) strips.push({ kind: "cooking", batches });
  const pantry = duePantryItems(projection);
  if (pantry.length > 0) strips.push({ kind: "pantry", items: pantry });
  return strips;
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
  if (isEmptyHousehold(input)) return { state: "empty", pendingClosure: input.pendingClosure };
  const actions = [...urgentRecommendations(input), ...liveRecommendations(input)];
  const strips = stripRecommendations(input.projection);
  if (actions.length === 0 && strips.length === 0) {
    return {
      state: "caughtUp",
      planned: input.projection.plan.length,
      pendingClosure: input.pendingClosure,
    };
  }
  return {
    state: "active",
    pendingClosure: input.pendingClosure,
    ...partition(actions, strips),
  };
}
