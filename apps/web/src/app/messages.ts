import { UiSchema } from "@effect/ui";
import * as Schema from "effect/Schema";
import {
  EnrichmentManifest,
  EnrichmentSettingsResponse,
  EntityKind,
} from "../../../../packages/core/src/enrichment";
import { ClientState, Decision, GenerationRefusal, Intent, Members, Refusal } from "../household";
import { CameraRefusal } from "../ui/camera";
import { Language } from "../ui/language";

export const Section = Schema.Literals(["home", "list", "plan", "restock", "cooking", "household"]);
export type Section = typeof Section.Type;

const Amount = Schema.NullOr(Schema.Finite);

/**
 * A photo chosen for a household item while editing: `photo` is the queued photo ID, "" for none,
 * and `preview` a local object URL showing it until the upload lands.
 */
const ItemPicture = { photo: Schema.String, preview: Schema.String };

/** One common purchase pack size for a new household item. */
export const CommonPack = Schema.Struct({
  amount: Schema.Finite,
  unit: Schema.NonEmptyString,
});
export type CommonPack = typeof CommonPack.Type;

/**
 * One line of the recipe editor. `item` is "" until an existing household item or staged new item
 * is explicitly chosen; `fresh` distinguishes a staged item in `editor.fresh` from the catalog.
 */
export const DraftIngredient = Schema.Struct({
  replacing: Schema.optionalKey(Schema.Boolean),
  item: Schema.String,
  fresh: Schema.Boolean,
  name: Schema.String,
  amount: Schema.String,
  unit: Schema.String,
  /** Seasoned by taste. The typed amount and unit wait here in case that changes. */
  toTaste: Schema.Boolean,
});
export type DraftIngredient = typeof DraftIngredient.Type;

/** A new household item staged inside the recipe editor until the recipe saves. */
export const FreshIngredient = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  ...ItemPicture,
  commonPacks: Schema.Array(CommonPack),
});
export type FreshIngredient = typeof FreshIngredient.Type;

/** An open unit lookup: highlighted option (-1 for none) and text typed since opening. */
export const UnitLookup = Schema.Struct({
  active: Schema.Int,
  typed: Schema.NullOr(Schema.String),
});
export type UnitLookup = typeof UnitLookup.Type;

/** The open modal creating a new household item for one recipe line. */
export const NewIngredientDraft = Schema.Struct({
  line: Schema.Int,
  name: Schema.String,
  ...ItemPicture,
  packs: Schema.Array(CommonPack),
  packAmount: Schema.String,
  packUnit: Schema.String,
  packLookup: Schema.NullOr(UnitLookup),
  packError: Schema.NullOr(Schema.String),
});
export type NewIngredientDraft = typeof NewIngredientDraft.Type;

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

/** What the photo dialog shows: choices, the live camera or the generation consent. */
const PhotoPanel = Schema.Literals(["closed", "choose", "camera", "consent"]);

/** The live camera, starting until it shows a picture or is refused. */
const CameraState = Schema.Union([Schema.Literals(["starting", "live"]), CameraRefusal]);

/** What a photo is for: the open recipe, a new ingredient being created, the new item or the open row. */
export const PhotoTarget = Schema.Union([
  Schema.TaggedStruct("Recipe", {}),
  Schema.TaggedStruct("NewIngredient", {}),
  Schema.TaggedStruct("Draft", {}),
  Schema.TaggedStruct("Row", {}),
]);
export type PhotoTarget = typeof PhotoTarget.Type;

/**
 * The photo being chosen, for one target at a time. `work` is the one photo task running and
 * `shot` counts capture requests to the live camera. The photo and preview live on the target.
 */
export const PhotoDraft = Schema.Struct({
  target: PhotoTarget,
  panel: PhotoPanel,
  camera: CameraState,
  shot: Schema.Int,
  work: Schema.Literals(["idle", "storing", "generating"]),
  error: Schema.NullOr(Schema.String),
});
export type PhotoDraft = typeof PhotoDraft.Type;

export const RecipeDraft = Schema.Struct({
  recipe: Schema.String,
  base: Schema.String,
  name: Schema.String,
  photo: Schema.String,
  preview: Schema.String,
  ingredients: Schema.Array(DraftIngredient),
  fresh: Schema.Array(FreshIngredient),
  nextFresh: Schema.Int,
  creating: Schema.NullOr(NewIngredientDraft),
  lookup: Schema.NullOr(IngredientLookup),
  /** Line whose next focus event comes from closing the modal and must not reopen its listbox. */
  suppressFocus: Schema.NullOr(Schema.Int),
});
export type RecipeDraft = typeof RecipeDraft.Type;

export const ItemDraft = Schema.Struct({
  active: Schema.NullOr(Schema.Int),
  item: Schema.NullOr(Schema.String),
  name: Schema.String,
  amount: Schema.String,
  unit: Schema.String,
  unitLookup: Schema.NullOr(UnitLookup),
  ...ItemPicture,
});

/** The open list row: its amount being edited and a new photo for its item. */
export const RowDraft = Schema.Struct({
  error: Schema.NullOr(Schema.String),
  initial: Schema.String,
  item: Schema.String,
  unit: Schema.String,
  amount: Schema.String,
  ...ItemPicture,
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

/** Work the UI asks of the household boundary. Fresh identities are minted there. */
export const Action = Schema.Union([
  Schema.TaggedStruct("Record", { intent: Intent }),
  Schema.TaggedStruct("AddItem", {
    item: Schema.NullOr(Schema.String),
    name: Schema.NonEmptyString,
    unit: Schema.String,
    amount: Amount,
    itemPhoto: Schema.optionalKey(Schema.String),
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
      toTaste: Schema.optionalKey(Schema.Boolean),
      itemPhoto: Schema.optionalKey(Schema.String),
      commonPacks: CommonPack.pipe(Schema.Array, Schema.optionalKey),
    }).pipe(Schema.Array, Schema.NullOr),
  }),
  Schema.TaggedStruct("Sync", {}),
  Schema.TaggedStruct("SignIn", {}),
  Schema.TaggedStruct("SignOut", {}),
  Schema.TaggedStruct("LoadMembers", {}),
  Schema.TaggedStruct("Invite", { email: Schema.String }),
  Schema.TaggedStruct("Decide", { request: Schema.String, decision: Decision }),
  Schema.TaggedStruct("Remove", { target: Schema.String }),
  Schema.TaggedStruct("UpdateAiSettings", {
    enabled: Schema.optionalKey(Schema.Boolean),
    geminiFallback: Schema.optionalKey(Schema.Boolean),
    monthlyCapMicrousd: Schema.optionalKey(Schema.Int),
  }),
  Schema.TaggedStruct("RegenerateVisual", {
    entityKind: EntityKind,
    entityId: Schema.String,
    instructions: Schema.optionalKey(Schema.String),
    detach: Schema.optionalKey(Schema.Boolean),
  }),
]);
export type Action = typeof Action.Type;

export const EditOrigin = Schema.Struct({
  membership: Schema.String,
  previous: Schema.Union([RecipeDraft, RowDraft]),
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
  ClickedRegenerateVisual: {
    entityKind: EntityKind,
    entityId: Schema.String,
    detach: Schema.Boolean,
  },
  SucceededAction: { action: Schema.String },
  FailedEdit: { origin: EditOrigin },
  FailedAction: { action: Schema.String, reason: Refusal, detail: Schema.String },
  LoadedMembers: {
    members: Members,
    aiSettings: Schema.optionalKey(EnrichmentSettingsResponse),
  },
  UploadedPhoto: { attached: Schema.Boolean, photo: Schema.String, preview: Schema.String },
  FailedPhoto: { reason: Refusal },
  FailedGeneratePhoto: { reason: GenerationRefusal },
  DismissedNotice: {},
  SelectedSection: { section: Section },
  ClickedRetry: {},
  ClickedSignIn: {},
  ClickedSignOut: {},
  ChoseLanguage: { language: Language },
  // List (L0–L9)
  HighlightedDraftMatch: { active: Schema.NullOr(Schema.Int) },
  UpdatedDraft: { field: Schema.Literals(["name", "amount", "unit"]), value: Schema.String },
  OpenedDraftUnitLookup: { active: Schema.Int },
  ClosedDraftUnitLookup: {},
  PickedDraftUnit: { unit: Schema.String },
  PickedSuggestion: { item: Schema.String, name: Schema.String },
  SubmittedDraft: {},
  OpenedRow: { item: Schema.String, unit: Schema.String },
  UpdatedRowAmount: { amount: Schema.String },
  EditPaused: {},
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
  OpenedCustomUnitLookup: { active: Schema.Int },
  ClosedCustomUnitLookup: {},
  PickedCustomUnit: { unit: Schema.String },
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
  OpenedIngredientLookup: { index: Schema.Int, field: LookupField, active: Schema.Int },
  FocusedIngredientLookup: { index: Schema.Int },
  ClosedIngredientLookup: {},
  PickedIngredient: {
    index: Schema.Int,
    item: Schema.String,
    name: Schema.String,
    fresh: Schema.Boolean,
  },
  OpenedNewIngredient: { index: Schema.Int, name: Schema.String },
  CancelledNewIngredient: {},
  UpdatedNewIngredientName: { name: Schema.String },
  UpdatedPackAmount: { amount: Schema.String },
  UpdatedPackUnit: { unit: Schema.String },
  OpenedPackUnitLookup: { active: Schema.Int },
  ClosedPackUnitLookup: {},
  PickedPackUnit: { unit: Schema.String },
  ClickedAddPack: {},
  ClickedRemovePack: { index: Schema.Int },
  PickedExistingFromNew: { item: Schema.String, name: Schema.String, fresh: Schema.Boolean },
  SubmittedNewIngredient: {},
  PickedUnit: { index: Schema.Int, unit: Schema.String },
  ToggledToTaste: { index: Schema.Int },
  ClickedAddIngredient: {},
  ClickedRemoveIngredient: { index: Schema.Int },
  PickedPhoto: { files: Schema.Array(Schema.instanceOf(File)) },
  ClickedPhoto: { target: PhotoTarget },
  ClosedPhotoPanel: {},
  ClickedTakePhoto: {},
  ClickedUploadPhoto: {},
  ClickedCameraApp: {},
  ClickedGeneratePhoto: {},
  ConfirmedGeneratePhoto: {},
  ClickedCapture: {},
  StartedCamera: {},
  RefusedCamera: { reason: CameraRefusal },
  ClickedCancelPhotoWork: {},
  SubmittedRecipe: {},
  CancelledRecipe: {},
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
