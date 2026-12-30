import { Command, Subscription } from "@effect/ui";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import type { SignOutConsent } from "../../../../packages/core/src/client-store";
import { itemTranslationAliases } from "../../../../packages/core/src/enrichment";
import { searchKey } from "../../../../packages/core/src/ingredient-lookup";
import { fresh, Household, HouseholdError, type Intent } from "../household";
import { projection, type Recipe } from "../present";
import { activeState } from "./active-state";
import {
  Action,
  AppMessage,
  type CommittedRecipe,
  EditOrigin,
  RecipeImageAction,
  type SavedIngredient,
} from "./messages";
import { rebaseRecipe, sameIngredients, toSavedIngredient } from "./recipe-changes";

const withLabel = (label: string | null) => (label === null ? {} : { label });
const withPack = <A>(pack: A | undefined) => (pack === undefined ? {} : { pack });
const withName = (name: string | null) => (name === null ? {} : { name });
const withIngredients = <A>(ingredients: A | null) => (ingredients === null ? {} : { ingredients });

type Ingredients = Extract<Action, { _tag: "SaveRecipe" }>["ingredients"];

/** New ingredients get fresh items, one per name, so a recipe never mints two items named alike. */
const ingredientIds = (ingredients: Ingredients) => {
  if (ingredients === null) return Effect.succeed(null);
  const minted = new Map<string, { readonly item: string; readonly name: string }>();
  return Effect.forEach(
    ingredients,
    (ingredient) => {
      if (ingredient.item !== "") return Effect.succeed(ingredient);
      const name = searchKey(ingredient.name);
      const known = minted.get(name);
      if (known !== undefined) return Effect.succeed({ ...ingredient, ...known });
      return Effect.map(fresh, (item) => {
        minted.set(name, { item, name: ingredient.name });
        return { ...ingredient, item };
      });
    },
    { concurrency: 1 },
  );
};

/** Builds the intent for an action that needs fresh identities, or null for non-journal work. */
const intentOf = Effect.fn("intentOf")(function* (action: Action) {
  switch (action._tag) {
    case "Record":
      return action.intent;
    case "AddItem": {
      const item = action.item ?? (yield* fresh);
      const intent: Intent = {
        kind: "add",
        item,
        name: action.name,
        unit: action.unit,
        amount: action.amount,
      };
      return intent;
    }
    case "Buy": {
      const purchase = yield* fresh;
      const intent: Intent = {
        kind: "buy",
        item: action.item,
        unit: action.unit,
        amount: action.amount,
        purchase,
        ...withLabel(action.label),
        ...withPack(action.pack),
      };
      return intent;
    }
    case "SaveRecipe": {
      const recipe = action.recipe === "" ? yield* fresh : action.recipe;
      const ingredients = yield* ingredientIds(action.ingredients);
      const intent: Intent = {
        kind: "recipe",
        recipe,
        base: action.base,
        ...withName(action.name),
        ...withIngredients(ingredients),
      };
      return intent;
    }
    default:
      return null;
  }
});

const signOut = Effect.fn("Perform.signOut")(function* (
  household: Household["Service"],
  consent: SignOutConsent | undefined,
) {
  const snapshot = consent ?? (yield* household.signOutSnapshot);
  if (consent === undefined && snapshot.pending > 0)
    return AppMessage.SignOutNeedsConfirm({ consent: snapshot });
  const outcome = yield* household.signOut(snapshot);
  if (outcome.kind === "changed") {
    const { pending, membership, sessionEpoch } = outcome;
    return AppMessage.SignOutNeedsConfirm({ consent: { pending, membership, sessionEpoch } });
  }
  if (outcome.kind === "busy")
    return yield* HouseholdError.make({
      reason: "rejected",
      detail: "Sign-out already in progress",
    });
  return AppMessage.SucceededAction({ action: "SignOut" });
});

const online = (
  household: Household["Service"],
  action: Action,
): Effect.Effect<AppMessage, HouseholdError> => {
  const done = AppMessage.SucceededAction({ action: action._tag });
  switch (action._tag) {
    case "Sync":
      return Effect.as(household.sync, done);
    case "SignIn":
      return Effect.as(household.signIn, done);
    case "SignOut":
      return signOut(household, action.consent);
    case "LoadMembers":
      return Effect.map(household.members, (members) => AppMessage.LoadedMembers({ members }));
    case "LoadAiSettings":
      return Effect.map(household.enrichmentSettings, (settings) =>
        AppMessage.LoadedAiSettings({ settings }),
      );
    case "Invite":
      return Effect.as(household.invite(action.email), done);
    case "Decide":
      return Effect.as(household.decide({ id: action.request, decision: action.decision }), done);
    case "Remove":
      return Effect.as(household.remove(action.target), done);
    case "UpdateAiSettings":
      return Effect.map(
        household.updateEnrichmentSettings({
          enabled: action.enabled,
          geminiFallback: action.geminiFallback,
          monthlyCapMicrousd: action.monthlyCapMicrousd,
        }),
        (settings) =>
          AppMessage.LoadedAiSettings({
            settings,
            saved: action.monthlyCapMicrousd === undefined ? "switch" : "cap",
          }),
      );
    default:
      return Effect.succeed(done);
  }
};

interface Request {
  readonly action: Action;
  readonly origin?: EditOrigin | undefined;
}

type MintedByRecipe = Map<string, Map<string, string>>;
type SaveAction = Extract<Action, { _tag: "SaveRecipe" }>;
type RecipeIntent = Extract<Intent, { kind: "recipe" }>;

const mintedKey = (membership: string, recipe: string) => `${membership}\0${recipe}`;

const rememberMinted = (
  minted: MintedByRecipe,
  membership: string,
  action: SaveAction,
  intent: RecipeIntent,
) => {
  const prefix = `${membership}\0`;
  for (const key of minted.keys()) {
    if (!Str.startsWith(prefix)(key)) minted.delete(key);
  }
  if (action.ingredients === null || intent.ingredients === undefined) return;
  const key = mintedKey(membership, intent.recipe);
  const entries = minted.get(key) ?? new Map<string, string>();
  for (const [index, line] of action.ingredients.entries()) {
    const saved = intent.ingredients[index];
    if (line.item === "" && saved !== undefined && saved.item !== "") {
      entries.set(searchKey(line.name), saved.item);
    }
  }
  if (entries.size > 0) minted.set(key, entries);
};

const committedIngredientsOf = (action: SaveAction, intent: RecipeIntent) => {
  if (intent.ingredients === undefined) return;
  return Arr.map(intent.ingredients, (line, index) => {
    const typed = action.ingredients?.[index];
    const name = typed?.item === "" ? typed.name : line.name;
    return toSavedIngredient({ ...line, name });
  });
};

const committedName = (
  name: string | undefined,
  dish: { readonly name: string; readonly base: string } | undefined,
) => (name !== undefined && dish?.name === name ? { name, nameBase: dish.base } : {});

const committedLines = (
  ingredients: readonly SavedIngredient[] | undefined,
  dish: Recipe | undefined,
) => {
  if (ingredients === undefined) return {};
  if (dish !== undefined && sameIngredients(ingredients)(dish.ingredients)) {
    return { ingredients, ingredientsBase: dish.base };
  }
  return { ingredients };
};

const committedRecipeOf = Effect.fn("committedRecipeOf")(function* (
  household: Household["Service"],
  request: Request,
  intent: Intent,
  minted: MintedByRecipe,
): Effect.fn.Return<CommittedRecipe | undefined> {
  if (
    intent.kind !== "recipe" ||
    request.origin === undefined ||
    request.action._tag !== "SaveRecipe"
  )
    return;
  const { membership } = request.origin;
  rememberMinted(minted, membership, request.action, intent);
  const latest = yield* Stream.runHead(household.states);
  const dish = latest.pipe(
    Option.flatMap((state) =>
      state.status === "ready" && state.membership === membership
        ? Arr.findFirst(projection(state.operations).recipes, (r) => r.recipe === intent.recipe)
        : Option.none(),
    ),
    Option.getOrUndefined,
  );
  return {
    membership,
    recipe: intent.recipe,
    ...committedName(intent.name, dish),
    ...committedLines(committedIngredientsOf(request.action, intent), dish),
  };
});

const queuedAction = Effect.fn("queuedAction")(function* (
  household: Household["Service"],
  { action, origin }: Request,
  minted: MintedByRecipe,
) {
  if (origin === undefined) return action;
  const state = yield* activeState(household, origin.membership);
  const previous = origin.previous;
  const shop = projection(state.operations);
  if (!("recipe" in previous)) {
    const present = Arr.some(
      shop.rows,
      (row) => row.item === previous.item && row.unit === previous.unit,
    );
    if (!present) return yield* HouseholdError.make({ reason: "stale", detail: "Row removed" });
    return action;
  }
  if (action._tag !== "SaveRecipe") return action;
  const enrichment = yield* Stream.runHead(household.enrichments);
  const aliases = enrichment.pipe(
    Option.map(({ manifest }) => itemTranslationAliases({ manifest, catalog: shop.catalog })),
    Option.getOrUndefined,
  );
  const rebased = rebaseRecipe({
    action,
    previous,
    shop,
    aliases,
    minted: minted.get(mintedKey(origin.membership, action.recipe)),
  });
  if (rebased === null)
    return yield* HouseholdError.make({ reason: "stale", detail: "Recipe removed" });
  return rebased;
});

/** Slow image requests must never queue ahead of journal writes. */
export class RequestRecipeImage extends Command.Service<RequestRecipeImage>()(
  "namko/RequestRecipeImage",
  {
    args: { action: RecipeImageAction },
    success: AppMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const household = yield* Household;
      return Effect.fn("RequestRecipeImage")(function* ({
        action,
      }: {
        readonly action: RecipeImageAction;
      }) {
        const { recipe, instructions, referenceSha256 } = action;
        return yield* Effect.match(
          household.regenerateRecipeImage({ recipe, instructions, referenceSha256 }),
          {
            onSuccess: ({ queued }) =>
              AppMessage.RecipeImageResult({ recipe, failure: queued ? null : "rejected" }),
            onFailure: (error) => AppMessage.RecipeImageResult({ recipe, failure: error.reason }),
          },
        );
      });
    }),
  );
}

/** Runs one household action. Journal writes never wait for the network. */
export class Perform extends Command.Service<Perform>()("namko/Perform", {
  args: { action: Action, origin: Schema.optional(EditOrigin) },
  success: AppMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const household = yield* Household;
      const minted: MintedByRecipe = new Map();
      return Effect.fn("Perform")(
        function* (request: Request) {
          const action = yield* queuedAction(household, request, minted);
          const intent = yield* intentOf(action);
          if (intent !== null) {
            yield* household.send(intent);
            if (intent.kind === "settings")
              return AppMessage.SucceededAction({ action: action._tag, thresholds: true });
            const committed = yield* committedRecipeOf(household, request, intent, minted);
            return committed === undefined
              ? AppMessage.SucceededAction({ action: action._tag })
              : AppMessage.SucceededAction({ action: action._tag, committed });
          }
          return yield* online(household, action);
        },
        (effect, { action, origin }) =>
          Effect.catchTag(effect, "HouseholdError", (error) =>
            Effect.succeed(
              origin !== undefined
                ? AppMessage.FailedEdit({ origin })
                : AppMessage.FailedAction({
                    action: action._tag,
                    reason: error.reason,
                    detail: error.detail,
                  }),
            ),
          ),
      );
    }),
  );
}

/** Each client state the sync engine publishes, as a message. */
export const clientStates = Subscription.make(
  "client",
  Stream.unwrap(
    Effect.gen(function* () {
      const household = yield* Household;
      return Stream.mapEffect(household.states, (state) =>
        Effect.map(Clock.currentTimeMillis, (now) => AppMessage.ChangedClient({ state, now })),
      );
    }),
  ),
);

/** Server-derived illustrations and translations cached locally for offline reading. */
export const enrichmentManifests = Subscription.make(
  "enrichment",
  Stream.unwrap(
    Effect.gen(function* () {
      const household = yield* Household;
      return Stream.map(household.enrichments, ({ manifest, blobs }) =>
        AppMessage.ChangedEnrichment({ manifest, blobs }),
      );
    }),
  ),
);

/** Only a return to a visible page advances an idle list without an edit. */
export const foreground = Subscription.make(
  "foreground",
  Stream.suspend(() =>
    globalThis.document === undefined
      ? Stream.empty
      : Stream.fromEventListener(document, "visibilitychange").pipe(
          Stream.filter(() => document.visibilityState === "visible"),
          Stream.mapEffect(() =>
            Effect.map(Clock.currentTimeMillis, (now) => AppMessage.ReturnedToForeground({ now })),
          ),
        ),
  ),
);
