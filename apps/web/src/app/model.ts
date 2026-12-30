import * as Schema from "effect/Schema";
import {
  EnrichmentManifest,
  EnrichmentSettingsResponse,
  emptyEnrichmentManifest,
} from "../../../../packages/core/src/enrichment";
import { ClientState, Members } from "../household";
import { pieceUnit } from "../present";
import {
  HouseholdView,
  ItemDraft,
  Picker,
  RecipeBaseline,
  RecipeDraft,
  RecipeImageState,
  Removal,
  RowDraft,
  Section,
  SignOutConfirm,
} from "./messages";

const LoadStatus = Schema.Literals(["idle", "loading", "ready", "error"]);

export const AppModel = Schema.Struct({
  client: ClientState,
  section: Section,
  landedFor: Schema.String,
  notice: Schema.NullOr(Schema.String),
  draft: ItemDraft,
  draftError: Schema.NullOr(Schema.String),
  row: Schema.NullOr(RowDraft),
  picker: Schema.NullOr(Picker),
  pickerError: Schema.NullOr(Schema.String),
  now: Schema.Int,
  recipeQuery: Schema.String,
  viewing: Schema.NullOr(Schema.String),
  editor: Schema.NullOr(RecipeDraft),
  savedRecipe: Schema.NullOr(RecipeBaseline),
  editorError: Schema.NullOr(Schema.String),
  recipeImage: Schema.NullOr(RecipeImageState),
  cookbookPicks: Schema.Array(Schema.Struct({ recipe: Schema.String, multiplier: Schema.Finite })),
  kitchen: Schema.Literals(["closed", "stock", "amounts"]),
  kitchenError: Schema.NullOr(Schema.String),
  /** Keys of the needs missing at home, and how much of each is in stock. */
  missing: Schema.Array(Schema.String),
  stock: Schema.Record(Schema.String, Schema.Finite),
  shares: Schema.Record(Schema.String, Schema.String),
  thresholds: Schema.Struct({
    activeIdleMinutes: Schema.optionalKey(Schema.String),
    doneIdleMinutes: Schema.optionalKey(Schema.String),
    routeGapMinutes: Schema.optionalKey(Schema.String),
  }),
  thresholdError: Schema.Boolean,
  historyQuery: Schema.String,
  merge: Schema.NullOr(Schema.Struct({ from: Schema.String, into: Schema.String })),
  members: Schema.NullOr(Members),
  inviteEmail: Schema.String,
  inviteError: Schema.NullOr(Schema.String),
  signOutConfirm: Schema.NullOr(SignOutConfirm),
  removal: Schema.NullOr(Removal),
  householdView: HouseholdView,
  accountMenuOpen: Schema.Boolean,
  inviteOpen: Schema.Boolean,
  inviting: Schema.Boolean,
  membersStatus: LoadStatus,
  aiSettingsStatus: LoadStatus,
  aiSaving: Schema.Boolean,
  aiSaved: Schema.Boolean,
  thresholdsSaved: Schema.Boolean,
  enrichment: EnrichmentManifest,
  enrichmentBlobs: Schema.Record(Schema.String, Schema.String),
  aiSettings: Schema.NullOr(EnrichmentSettingsResponse),
  aiCapInput: Schema.String,
});
export type AppModel = typeof AppModel.Type;

export const emptyDraft = {
  active: null,
  item: null,
  name: "",
  amount: "1",
  unit: pieceUnit,
  unitLookup: null,
} as const;

export const freshKitchen = {
  kitchen: "closed",
  kitchenError: null,
  missing: [],
  stock: {},
  shares: {},
} as const;

export const closedInvite = {
  inviteOpen: false,
  inviteEmail: "",
  inviteError: null,
  inviting: false,
} as const;

export const freshHousehold = {
  ...closedInvite,
  members: null,
  signOutConfirm: null,
  removal: null,
  householdView: { _tag: "hub" },
  accountMenuOpen: false,
  membersStatus: "idle",
  aiSettingsStatus: "idle",
  aiSettings: null,
  aiCapInput: "",
  aiSaving: false,
  aiSaved: false,
  thresholdsSaved: false,
} as const;

export const initial = (now: number): AppModel => ({
  now,
  client: {
    status: "loading",
    membership: "",
    operations: [],
    offline: false,
    pending: 0,
    deferred: 0,
  },
  section: "home",
  landedFor: "",
  notice: null,
  draft: emptyDraft,
  draftError: null,
  row: null,
  picker: null,
  pickerError: null,
  recipeQuery: "",
  viewing: null,
  editor: null,
  savedRecipe: null,
  editorError: null,
  recipeImage: null,
  ...freshKitchen,
  cookbookPicks: [],
  thresholds: {},
  thresholdError: false,
  historyQuery: "",
  merge: null,
  ...freshHousehold,
  enrichment: emptyEnrichmentManifest,
  enrichmentBlobs: {},
});
