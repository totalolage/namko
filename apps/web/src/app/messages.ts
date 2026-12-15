import { UiSchema } from "@effect/ui";
import * as Schema from "effect/Schema";
import { ClientState, Decision, Intent, Members, Refusal } from "../household";
import { Language } from "../ui/language";

export const Section = Schema.Literals(["list", "plan", "restock", "cooking", "household"]);
export type Section = typeof Section.Type;

const Amount = Schema.NullOr(Schema.Finite);

/** One line of the recipe editor. An empty item is a new household item. */
export const DraftIngredient = Schema.Struct({
  item: Schema.String,
  name: Schema.String,
  amount: Schema.String,
  unit: Schema.String,
});
export type DraftIngredient = typeof DraftIngredient.Type;

/** The open ingredient lookup: which line it serves and its highlighted option, -1 for none. */
export const IngredientLookup = Schema.Struct({ line: Schema.Int, active: Schema.Int });
export type IngredientLookup = typeof IngredientLookup.Type;

export const RecipeDraft = Schema.Struct({
  recipe: Schema.String,
  base: Schema.String,
  name: Schema.String,
  photo: Schema.String,
  ingredients: Schema.Array(DraftIngredient),
  uploading: Schema.Boolean,
  lookup: Schema.NullOr(IngredientLookup),
});
export type RecipeDraft = typeof RecipeDraft.Type;

export const ItemDraft = Schema.Struct({
  item: Schema.NullOr(Schema.String),
  name: Schema.String,
  amount: Schema.String,
  unit: Schema.String,
});
export type ItemDraft = typeof ItemDraft.Type;

const CustomSize = Schema.Struct({
  count: Schema.String,
  size: Schema.String,
  unit: Schema.String,
  label: Schema.String,
});

export const Picker = Schema.Struct({
  item: Schema.String,
  unit: Schema.String,
  custom: Schema.NullOr(CustomSize),
  older: Schema.Boolean,
});
export type Picker = typeof Picker.Type;

export const Finishing = Schema.Literals(["closed", "review", "everyone"]);
export type Finishing = typeof Finishing.Type;

export const Kitchen = Schema.Literals(["closed", "check", "amounts"]);
export type Kitchen = typeof Kitchen.Type;

export const Removal = Schema.Struct({ membership: Schema.String, name: Schema.String });

/** Work the UI asks of the household boundary. Fresh identities are minted there. */
export const Action = Schema.Union([
  Schema.TaggedStruct("Record", { intent: Intent }),
  Schema.TaggedStruct("AddItem", {
    item: Schema.NullOr(Schema.String),
    name: Schema.NonEmptyString,
    unit: Schema.String,
    amount: Amount,
  }),
  Schema.TaggedStruct("Buy", {
    item: Schema.String,
    unit: Schema.String,
    amount: Amount,
    label: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Plan", { recipe: Schema.String }),
  Schema.TaggedStruct("SaveRecipe", {
    recipe: Schema.String,
    base: Schema.String,
    name: Schema.NullOr(Schema.String),
    photo: Schema.NullOr(Schema.String),
    ingredients: Schema.Struct({
      item: Schema.String,
      name: Schema.String,
      unit: Schema.String,
      amount: Amount,
    }).pipe(Schema.Array, Schema.NullOr),
  }),
  Schema.TaggedStruct("Photo", { file: Schema.instanceOf(File) }),
  Schema.TaggedStruct("Sync", {}),
  Schema.TaggedStruct("SignIn", {}),
  Schema.TaggedStruct("SignOut", {}),
  Schema.TaggedStruct("LoadMembers", {}),
  Schema.TaggedStruct("Invite", { email: Schema.String }),
  Schema.TaggedStruct("Decide", { request: Schema.String, decision: Decision }),
  Schema.TaggedStruct("Remove", { target: Schema.String }),
]);
export type Action = typeof Action.Type;

export const AppMessage = UiSchema.TaggedEnum({
  ChangedClient: { state: ClientState },
  SucceededAction: { action: Schema.String },
  FailedAction: { action: Schema.String, reason: Refusal, detail: Schema.String },
  LoadedMembers: { members: Members },
  UploadedPhoto: { photo: Schema.String },
  FailedPhoto: { reason: Refusal },
  DismissedNotice: {},
  SelectedSection: { section: Section },
  ClickedRetry: {},
  ClickedSignIn: {},
  ClickedSignOut: {},
  ChoseLanguage: { language: Language },
  // List (L0–L9)
  UpdatedDraft: { field: Schema.Literals(["name", "amount", "unit"]), value: Schema.String },
  PickedSuggestion: { item: Schema.String, name: Schema.String },
  SubmittedDraft: {},
  OpenedRow: { item: Schema.String, unit: Schema.String },
  UpdatedRowAmount: { amount: Schema.String },
  SubmittedRowAmount: {},
  ClickedRemoveRow: {},
  ClickedMoveRow: { step: Schema.Literals([-1, 1]) },
  ClosedRow: {},
  TappedCheckbox: { item: Schema.String, unit: Schema.String },
  HeldCheckbox: { item: Schema.String, unit: Schema.String },
  PickedSize: { amount: Amount, unit: Schema.String, label: Schema.NullOr(Schema.String) },
  ClickedOlderSizes: {},
  OpenedCustomSize: {
    count: Schema.String,
    size: Schema.String,
    unit: Schema.String,
    label: Schema.String,
  },
  UpdatedCustomSize: {
    field: Schema.Literals(["count", "size", "unit", "label"]),
    value: Schema.String,
  },
  SubmittedCustomSize: {},
  ClosedPicker: {},
  ClickedUndo: { purchase: Schema.String },
  ClickedJoin: {},
  ClickedFinish: {},
  ClickedFinishEveryone: {},
  ConfirmedFinish: { everyone: Schema.Boolean },
  ClosedFinish: {},
  ClickedResolve: { conflict: Schema.String, choice: Schema.String },
  // Recipes and planning (P0–P8)
  UpdatedRecipeSearch: { query: Schema.String },
  OpenedRecipe: { recipe: Schema.String },
  ClosedRecipe: {},
  ClickedNewRecipe: {},
  ClickedEditRecipe: { recipe: Schema.String },
  UpdatedRecipeName: { name: Schema.String },
  UpdatedIngredient: {
    index: Schema.Int,
    field: Schema.Literals(["name", "amount", "unit"]),
    value: Schema.String,
  },
  OpenedIngredientLookup: { index: Schema.Int, active: Schema.Int },
  ClosedIngredientLookup: {},
  PickedIngredient: { index: Schema.Int, item: Schema.String, name: Schema.String },
  ClickedAddIngredient: {},
  ClickedRemoveIngredient: { index: Schema.Int },
  PickedPhoto: { files: Schema.Array(Schema.instanceOf(File)) },
  SubmittedRecipe: {},
  CancelledRecipe: {},
  ClickedPlanRecipe: { recipe: Schema.String },
  ClickedMultiplier: { recipe: Schema.String, batch: Schema.String, multiplier: Schema.Finite },
  OpenedKitchen: {},
  ToggledNeed: { key: Schema.String },
  UpdatedNeedShare: { key: Schema.String, value: Schema.String },
  ClickedAmounts: {},
  ConfirmedKitchen: {},
  ClosedKitchen: {},
  // Cooking (C0–C2)
  OpenedBatch: { batch: Schema.String },
  ClosedBatch: {},
  ClickedCooked: { batch: Schema.String },
  ClickedDismissMissing: { batch: Schema.String, item: Schema.String },
  // Restock (R0–R3)
  UpdatedHistorySearch: { query: Schema.String },
  ClickedRestock: { item: Schema.String, name: Schema.String, unit: Schema.String, amount: Amount },
  ClickedSkip: { item: Schema.String, forever: Schema.Boolean },
  ClickedReAdd: {
    item: Schema.String,
    name: Schema.String,
    unit: Schema.String,
    amount: Amount,
  },
  ClickedMerge: {},
  PickedMerge: { role: Schema.Literals(["from", "into"]), item: Schema.String },
  ConfirmedMerge: {},
  ClosedMerge: {},
  // Household (H1–H6)
  UpdatedInviteEmail: { email: Schema.String },
  SubmittedInvite: {},
  ClickedDecide: { request: Schema.String, decision: Decision },
  ClickedRemove: { membership: Schema.String, name: Schema.String },
  ConfirmedRemove: {},
  CancelledRemove: {},
});
export type AppMessage = typeof AppMessage.Type;

type Constructors = typeof AppMessage;
type Tag = AppMessage["_tag"];

type Widened = { readonly [K in Tag]: (...args: Parameters<Constructors[K]>) => AppMessage };
const widen = (constructors: Widened): Widened => constructors;

/** Case constructors widened to the whole message, so sibling elements share one message type. */
export const Msg = widen(AppMessage);
