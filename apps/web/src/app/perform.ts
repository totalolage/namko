import { Command, Subscription } from "@effect/ui";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { searchKey } from "../../../../packages/core/src/ingredient-lookup";
import { fresh, Household, type HouseholdError, type Intent } from "../household";
import { Action, AppMessage } from "./messages";

const withLabel = (label: string | null) => (label === null ? {} : { label });
const withName = (name: string | null) => (name === null ? {} : { name });
const withPhoto = (photo: string | null) => (photo === null ? {} : { photo });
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
      };
      return intent;
    }
    case "Plan": {
      const batch = yield* fresh;
      const intent: Intent = { kind: "plan", recipe: action.recipe, batch, multiplier: 1 };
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
        ...withPhoto(action.photo),
        ...withIngredients(ingredients),
      };
      return intent;
    }
    default:
      return null;
  }
});

const online = (
  household: Household["Service"],
  action: Action,
): Effect.Effect<AppMessage, HouseholdError> => {
  const done = AppMessage.SucceededAction({ action: action._tag });
  switch (action._tag) {
    case "Photo":
      return Effect.map(household.photo(action.file), (photo) =>
        AppMessage.UploadedPhoto({ photo }),
      );
    case "Sync":
      return Effect.as(household.sync, done);
    case "SignIn":
      return Effect.as(household.signIn, done);
    case "SignOut":
      return Effect.as(household.signOut, done);
    case "LoadMembers":
      return Effect.map(household.members, (members) => AppMessage.LoadedMembers({ members }));
    case "Invite":
      return Effect.as(household.invite(action.email), done);
    case "Decide":
      return Effect.as(household.decide({ id: action.request, decision: action.decision }), done);
    case "Remove":
      return Effect.as(household.remove(action.target), done);
    default:
      return Effect.succeed(done);
  }
};

/** Runs one household action. Journal writes never wait for the network. */
export class Perform extends Command.Service<Perform>()("namko/Perform", {
  args: { action: Action },
  success: AppMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const household = yield* Household;
      return Effect.fn("Perform")(
        function* ({ action }: { readonly action: Action }) {
          const intent = yield* intentOf(action);
          if (intent !== null) {
            yield* household.send(intent);
            return AppMessage.SucceededAction({ action: action._tag });
          }
          return yield* online(household, action);
        },
        (effect, { action }) =>
          Effect.catchTag(effect, "HouseholdError", (error) =>
            Effect.succeed(
              action._tag === "Photo"
                ? AppMessage.FailedPhoto({ reason: error.reason })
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
      return Stream.map(household.states, (state) => AppMessage.ChangedClient({ state }));
    }),
  ),
);
