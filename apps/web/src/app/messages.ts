import { UiSchema } from "@effect/ui";
import * as Schema from "effect/Schema";
import {
  EnrichmentManifest,
  EnrichmentSettingsResponse,
} from "../../../../packages/core/src/enrichment";
import { ClientState, Decision, Intent, Members, Refusal } from "../household";
import { Language } from "../ui/language";

export const Section = Schema.Literals(["home", "list", "plan", "restock", "cooking", "household"]);
export type Section = typeof Section.Type;

const Amount = Schema.NullOr(Schema.Finite);
const PositiveAmount = Schema.Finite.check(
  Schema.isBetween({ minimum: 0, maximum: 1e9 }),
  Schema.isGreaterThan(0),
);

/**
 * One line of the recipe editor. `item` is "" until an existing household item is chosen or
 * resolved on save.
 */
export const DraftIngredient = Schema.Struct({
  replacing: Schema.optionalKey(Schema.Boolean),
  item: Schema.String,
  name: Schema.String,
  amount: Schema.String,
  unit: Schema.String,
  /** Seasoned by taste. The typed amount and unit wait here in case that changes. */
  toTaste: Schema.Boolean,
});
export type DraftIngredient = typeof DraftIngredient.Type;

/** An open unit lookup: highlighted option (-1 for none) and text typed since opening. */
export const UnitLookup = Schema.Struct({
  active: Schema.Int,
  typed: Schema.NullOr(Schema.String),
  /** The full catalogue was asked for instead of the shortlist. */
  more: Schema.optionalKey(Schema.Boolean),
});
export type UnitLookup = typeof UnitLookup.Type;

const LookupField = Schema.Literals(["name", "unit"]);

/**
 * The open lookup of an ingredient line: the field it serves, its highlighted option, -1 for none,
 * and the text typed since it opened, null before any typing.
 */
export const IngredientLookup = Schema.Struct({
  line: Schema.Int,
  field: LookupField,
  active: Schema.Int,
  typed: Schema.NullOr(Schema.String),
});
export type IngredientLookup = typeof IngredientLookup.Type;

export const RecipeDraft = Schema.Struct({
  recipe: Schema.String,
  base: Schema.String,
  name: Schema.String,
  ingredients: Schema.Array(DraftIngredient),
  lookup: Schema.NullOr(IngredientLookup),
});
export type RecipeDraft = typeof RecipeDraft.Type;

export const RecipeImageMode = Schema.Literals(["adjust", "regenerate"]);
export type RecipeImageMode = typeof RecipeImageMode.Type;

export const RecipeImageState = Schema.Struct({
  recipe: Schema.String,
  open: Schema.Boolean,
  mode: RecipeImageMode,
  referenceSha256: Schema.NullOr(Schema.String),
  instructions: Schema.String,
  status: Schema.Literals(["idle", "pending", "queued"]),
  error: Schema.NullOr(Schema.String),
  queuedSha: Schema.NullOr(Schema.String),
});
export type RecipeImageState = typeof RecipeImageState.Type;

/** One ingredient as resolved and sent by the recipe editor. */
export const SavedIngredient = Schema.Struct({
  item: Schema.String,
  name: Schema.String,
  unit: Schema.String,
  amount: Amount,
  toTaste: Schema.optionalKey(Schema.Boolean),
});
export type SavedIngredient = typeof SavedIngredient.Type;

/** What this recipe editor opened from or last sent, per independently mergeable field. */
export const RecipeBaseline = Schema.Struct({
  recipe: Schema.String,
  name: Schema.String,
  nameBase: Schema.String,
  ingredients: Schema.Array(SavedIngredient),
  ingredientsBase: Schema.String,
});
export type RecipeBaseline = typeof RecipeBaseline.Type;

/** The resolved identities and bases a recipe save just recorded in the household journal. */
export const CommittedRecipe = Schema.Struct({
  membership: Schema.String,
  recipe: Schema.String,
  name: Schema.optionalKey(Schema.String),
  nameBase: Schema.optionalKey(Schema.String),
  ingredients: SavedIngredient.pipe(Schema.Array, Schema.optionalKey),
  ingredientsBase: Schema.optionalKey(Schema.String),
});
export type CommittedRecipe = typeof CommittedRecipe.Type;

export const ItemDraft = Schema.Struct({
  active: Schema.NullOr(Schema.Int),
  item: Schema.NullOr(Schema.String),
  name: Schema.String,
  amount: Schema.String,
  unit: Schema.String,
  unitLookup: Schema.NullOr(UnitLookup),
});

/** The open list row: its amount and unit being edited. `unit` is the row's current unit. */
export const RowDraft = Schema.Struct({
  error: Schema.NullOr(Schema.String),
  initial: Schema.String,
  item: Schema.String,
  unit: Schema.String,
  amount: Schema.String,
  /** The chosen unit; the row moves there once the unit field is finished. */
  nextUnit: Schema.optionalKey(Schema.String),
  unitLookup: UnitLookup.pipe(Schema.NullOr, Schema.optionalKey),
});
export type RowDraft = typeof RowDraft.Type;
export type ItemDraft = typeof ItemDraft.Type;

const CustomSize = Schema.Struct({
  count: Schema.String,
  size: Schema.String,
  unit: Schema.String,
  unitLookup: Schema.NullOr(UnitLookup),
  label: Schema.String,
});

/** A pack purchase being described: how many packs and, optionally, a new size per pack. */
const PackDraft = Schema.Struct({
  count: Schema.String,
  size: Schema.String,
  unit: Schema.String,
  unitLookup: Schema.NullOr(UnitLookup),
});
export type PackDraft = typeof PackDraft.Type;

export const Picker = Schema.Struct({
  item: Schema.String,
  unit: Schema.String,
  custom: Schema.NullOr(CustomSize),
  older: Schema.Boolean,
  pack: PackDraft.pipe(Schema.NullOr, Schema.optionalKey),
});
export type Picker = typeof Picker.Type;

export const Finishing = Schema.Literals(["closed", "review", "everyone"]);
export type Finishing = typeof Finishing.Type;

export const Kitchen = Schema.Literals(["closed", "check", "amounts"]);
export type Kitchen = typeof Kitchen.Type;

/** A unit relationship as typed: `fromAmount from = toAmount to`, for one item when needed. */
export const LinkDraft = Schema.Struct({
  fromAmount: Schema.String,
  from: Schema.String,
  toAmount: Schema.String,
  to: Schema.String,
  item: Schema.String,
});
export type LinkDraft = typeof LinkDraft.Type;

/** The open household units: their search, a unit being added and a link being edited. */
export const UnitsDraft = Schema.Struct({
  query: Schema.String,
  adding: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  /** What was just saved, as the list announces it. */
  saved: Schema.NullOr(Schema.String),
  linking: Schema.NullOr(
    Schema.Struct({ draft: LinkDraft, initial: LinkDraft, suggested: Schema.Boolean }),
  ),
});
export type UnitsDraft = typeof UnitsDraft.Type;

export const Removal = Schema.Struct({ membership: Schema.String, name: Schema.String });

export const SignOutConfirm = Schema.Struct({
  pending: Schema.Int,
  membership: Schema.String,
  sessionEpoch: Schema.Int,
});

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
    amount: PositiveAmount,
    label: Schema.NullOr(Schema.String),
    pack: Schema.optionalKey(
      Schema.Struct({ amount: PositiveAmount, unit: Schema.NonEmptyString }),
    ),
  }),
  Schema.TaggedStruct("Plan", { recipe: Schema.String }),
  Schema.TaggedStruct("SaveRecipe", {
    recipe: Schema.String,
    base: Schema.String,
    name: Schema.NullOr(Schema.String),
    ingredients: Schema.Struct({
      item: Schema.String,
      name: Schema.String,
      unit: Schema.String,
      amount: Amount,
      toTaste: Schema.optionalKey(Schema.Boolean),
    }).pipe(Schema.Array, Schema.NullOr),
  }),
  Schema.TaggedStruct("Sync", {}),
  Schema.TaggedStruct("SignIn", {}),
  Schema.TaggedStruct("SignOut", { consent: Schema.optional(SignOutConfirm) }),
  Schema.TaggedStruct("LoadMembers", {}),
  Schema.TaggedStruct("Invite", { email: Schema.String }),
  Schema.TaggedStruct("Decide", { request: Schema.String, decision: Decision }),
  Schema.TaggedStruct("Remove", { target: Schema.String }),
  Schema.TaggedStruct("UpdateAiSettings", {
    enabled: Schema.optionalKey(Schema.Boolean),
    geminiFallback: Schema.optionalKey(Schema.Boolean),
    monthlyCapMicrousd: Schema.optionalKey(Schema.Int),
  }),
]);
export type Action = typeof Action.Type;

export const RecipeImageAction = Schema.TaggedStruct("RegenerateRecipeImage", {
  recipe: Schema.String,
  instructions: Schema.optionalKey(Schema.String),
  referenceSha256: Schema.optionalKey(Schema.String),
});
export type RecipeImageAction = typeof RecipeImageAction.Type;

export const EditOrigin = Schema.Struct({
  membership: Schema.String,
  previous: Schema.Union([RecipeBaseline, RowDraft]),
});
export type EditOrigin = typeof EditOrigin.Type;

export const AppMessage = UiSchema.TaggedEnum({
  ChangedClient: { state: ClientState },
  ChangedEnrichment: {
    manifest: EnrichmentManifest,
    blobs: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  },
  LoadedAiSettings: { settings: EnrichmentSettingsResponse },
  UpdatedAiCapInput: { value: Schema.String },
  ClickedToggleAi: {},
  ClickedToggleGemini: {},
  SubmittedAiCap: {},
  RecipeImageResult: { recipe: Schema.String, failure: Schema.NullOr(Refusal) },
  SucceededAction: {
    action: Schema.String,
    committed: Schema.optionalKey(CommittedRecipe),
  },
  FailedEdit: { origin: EditOrigin },
  FailedAction: { action: Schema.String, reason: Refusal, detail: Schema.String },
  LoadedMembers: {
    members: Members,
    aiSettings: Schema.optionalKey(EnrichmentSettingsResponse),
  },
  DismissedNotice: {},
  SelectedSection: { section: Section },
  ClickedRetry: {},
  ClickedSignIn: {},
  ClickedSignOut: {},
  ConfirmedSignOut: { consent: SignOutConfirm },
  CancelledSignOut: {},
  SignOutNeedsConfirm: { consent: SignOutConfirm },
  ChoseLanguage: { language: Language },
  // List (L0–L9)
  HighlightedDraftMatch: { active: Schema.NullOr(Schema.Int) },
  UpdatedDraft: { field: Schema.Literals(["name", "amount", "unit"]), value: Schema.String },
  OpenedDraftUnitLookup: { active: Schema.Int },
  ClosedDraftUnitLookup: {},
  PickedDraftUnit: { unit: Schema.String },
  ShowedMoreDraftUnits: {},
  PickedSuggestion: { item: Schema.String, name: Schema.String },
  SubmittedDraft: {},
  OpenedRow: { item: Schema.String, unit: Schema.String },
  UpdatedRowAmount: { amount: Schema.String },
  UpdatedRowUnit: { value: Schema.String },
  OpenedRowUnitLookup: { active: Schema.Int },
  ClosedRowUnitLookup: {},
  PickedRowUnit: { unit: Schema.String },
  ShowedMoreRowUnits: {},
  EditPaused: {},
  ClickedRemoveRow: {},
  ClickedMoveRow: { step: Schema.Literals([-1, 1]) },
  ClosedRow: {},
  TappedCheckbox: { item: Schema.String, unit: Schema.String },
  HeldCheckbox: { item: Schema.String, unit: Schema.String },
  PickedSize: { amount: PositiveAmount, unit: Schema.String, label: Schema.NullOr(Schema.String) },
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
  OpenedCustomUnitLookup: { active: Schema.Int },
  ClosedCustomUnitLookup: {},
  PickedCustomUnit: { unit: Schema.String },
  SubmittedCustomSize: {},
  UpdatedPack: { field: Schema.Literals(["count", "size", "unit"]), value: Schema.String },
  OpenedPackUnitLookup: { active: Schema.Int },
  ClosedPackUnitLookup: {},
  PickedPackUnit: { unit: Schema.String },
  PickedPackSize: { amount: PositiveAmount, unit: Schema.String },
  SubmittedPackSize: {},
  SkippedPackSize: {},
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
  OpenedIngredientLookup: { index: Schema.Int, field: LookupField, active: Schema.Int },
  ClosedIngredientLookup: {},
  PickedIngredient: {
    index: Schema.Int,
    item: Schema.String,
    name: Schema.String,
  },
  PickedUnit: { index: Schema.Int, unit: Schema.String },
  ToggledToTaste: { index: Schema.Int },
  ClickedAddIngredient: {},
  ClickedRemoveIngredient: { index: Schema.Int },
  SubmittedRecipe: {},
  CancelledRecipe: {},
  OpenedRecipeImage: {},
  ClosedRecipeImage: {},
  SelectedRecipeImageMode: { mode: RecipeImageMode },
  UpdatedRecipeImageInstructions: { value: Schema.String },
  SubmittedRecipeImage: {},
  ClickedPlanRecipe: { recipe: Schema.String },
  ClickedMultiplier: { recipe: Schema.String, batch: Schema.String, multiplier: Schema.Finite },
  OpenedKitchen: {},
  ToggledNeed: { key: Schema.String },
  UpdatedStock: { key: Schema.String, amount: Schema.Finite },
  UpdatedNeedShare: { key: Schema.String, value: Schema.String },
  ClickedAmounts: {},
  ClickedBackToStock: {},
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
  // Home dashboard actions
  ClickedHomeOpenBatch: { batch: Schema.String },
  ClickedHomeOpenKitchen: {},
  ClickedHomeOpenFinish: {},
  ClickedHomeJoin: {},
  ClickedHomeStartRecipe: {},
  // Household (H1–H6)
  UpdatedInviteEmail: { email: Schema.String },
  SubmittedInvite: {},
  ClickedDecide: { request: Schema.String, decision: Decision },
  ClickedRemove: { membership: Schema.String, name: Schema.String },
  ConfirmedRemove: {},
  CancelledRemove: {},
  // Household units
  OpenedUnits: {},
  ClosedUnits: {},
  UpdatedUnitSearch: { query: Schema.String },
  ClickedAddUnit: { name: Schema.String },
  UpdatedNewUnit: { name: Schema.String },
  SubmittedNewUnit: {},
  ClosedNewUnit: {},
  OpenedLink: { draft: LinkDraft, suggested: Schema.Boolean },
  UpdatedLink: {
    field: Schema.Literals(["fromAmount", "from", "toAmount", "to", "item"]),
    value: Schema.String,
  },
  ClickedResetLink: {},
  SubmittedLink: {},
  ClosedLink: {},
});
export type AppMessage = typeof AppMessage.Type;

type Constructors = typeof AppMessage;
type Tag = AppMessage["_tag"];

type Widened = { readonly [K in Tag]: (...args: Parameters<Constructors[K]>) => AppMessage };
const widen = (constructors: Widened): Widened => constructors;

/** Case constructors widened to the whole message, so sibling elements share one message type. */
export const Msg = widen(AppMessage);
