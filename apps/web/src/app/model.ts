import * as Schema from "effect/Schema";
import { ClientState, Members } from "../household";
import {
  Finishing,
  ItemDraft,
  Kitchen,
  PhotoDraft,
  Picker,
  RecipeDraft,
  Removal,
  RowDraft,
  Section,
  UnitsDraft,
} from "./messages";

export const AppModel = Schema.Struct({
  client: ClientState,
  section: Section,
  notice: Schema.NullOr(Schema.String),
  draft: ItemDraft,
  draftError: Schema.NullOr(Schema.String),
  row: Schema.NullOr(RowDraft),
  picture: PhotoDraft,
  picker: Schema.NullOr(Picker),
  pickerError: Schema.NullOr(Schema.String),
  finishing: Finishing,
  recipeQuery: Schema.String,
  viewing: Schema.NullOr(Schema.String),
  editor: Schema.NullOr(RecipeDraft),
  savedRecipe: Schema.NullOr(RecipeDraft),
  editorError: Schema.NullOr(Schema.String),
  kitchen: Kitchen,
  /** Keys of the needs missing at home, and how much of each is in stock. */
  missing: Schema.Array(Schema.String),
  stock: Schema.Record(Schema.String, Schema.Finite),
  shares: Schema.Record(Schema.String, Schema.String),
  batch: Schema.NullOr(Schema.String),
  historyQuery: Schema.String,
  merge: Schema.NullOr(Schema.Struct({ from: Schema.String, into: Schema.String })),
  members: Schema.NullOr(Members),
  inviteEmail: Schema.String,
  inviteError: Schema.NullOr(Schema.String),
  removal: Schema.NullOr(Removal),
  units: Schema.NullOr(UnitsDraft),
});
export type AppModel = typeof AppModel.Type;

export const emptyDraft = {
  item: null,
  name: "",
  amount: "",
  unit: "",
  photo: "",
  preview: "",
} as const;

export const blankPicture: PhotoDraft = {
  target: { _tag: "Recipe" },
  panel: "closed",
  camera: "starting",
  shot: 0,
  work: "idle",
  error: null,
};

export const initial: AppModel = {
  client: { status: "loading", membership: "", operations: [], offline: false, pending: 0 },
  section: "list",
  notice: null,
  draft: emptyDraft,
  draftError: null,
  row: null,
  picture: blankPicture,
  picker: null,
  pickerError: null,
  finishing: "closed",
  recipeQuery: "",
  viewing: null,
  editor: null,
  savedRecipe: null,
  editorError: null,
  kitchen: "closed",
  missing: [],
  stock: {},
  shares: {},
  batch: null,
  historyQuery: "",
  merge: null,
  members: null,
  inviteEmail: "",
  inviteError: null,
  removal: null,
  units: null,
};
