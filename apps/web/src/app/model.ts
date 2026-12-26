import * as Schema from "effect/Schema";
import {
  EnrichmentManifest,
  EnrichmentSettingsResponse,
  emptyEnrichmentManifest,
} from "../../../../packages/core/src/enrichment";
import { ClientState, Members } from "../household";
import { pieceUnit } from "../present";
import {
  ItemDraft,
  Picker,
  RecipeBaseline,
  RecipeDraft,
  RecipeImageState,
  Removal,
  RowDraft,
  Section,
  UnitsDraft,
} from "./messages";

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
  removal: Schema.NullOr(Removal),
  units: Schema.NullOr(UnitsDraft),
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

export const initial = (now: number): AppModel => ({
  now,
  client: { status: "loading", membership: "", operations: [], offline: false, pending: 0 },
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
  members: null,
  inviteEmail: "",
  inviteError: null,
  removal: null,
  units: null,
  enrichment: emptyEnrichmentManifest,
  enrichmentBlobs: {},
  aiSettings: null,
  aiCapInput: "",
});
