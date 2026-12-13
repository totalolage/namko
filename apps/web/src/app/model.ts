import * as Schema from "effect/Schema";
import { ClientState, Members } from "../household";
import { Finishing, ItemDraft, Kitchen, Picker, RecipeDraft, Removal, Section } from "./messages";

export const AppModel = Schema.Struct({
  client: ClientState,
  section: Section,
  notice: Schema.NullOr(Schema.String),
  draft: ItemDraft,
  draftError: Schema.NullOr(Schema.String),
  row: Schema.NullOr(
    Schema.Struct({ item: Schema.String, unit: Schema.String, amount: Schema.String }),
  ),
  picker: Schema.NullOr(Picker),
  pickerError: Schema.NullOr(Schema.String),
  finishing: Finishing,
  recipeQuery: Schema.String,
  viewing: Schema.NullOr(Schema.String),
  editor: Schema.NullOr(RecipeDraft),
  editorError: Schema.NullOr(Schema.String),
  kitchen: Kitchen,
  excluded: Schema.Array(Schema.String),
  shares: Schema.Record(Schema.String, Schema.String),
  batch: Schema.NullOr(Schema.String),
  historyQuery: Schema.String,
  merge: Schema.NullOr(Schema.Struct({ from: Schema.String, into: Schema.String })),
  members: Schema.NullOr(Members),
  inviteEmail: Schema.String,
  inviteError: Schema.NullOr(Schema.String),
  removal: Schema.NullOr(Removal),
});
export type AppModel = typeof AppModel.Type;

export const emptyDraft = { item: null, name: "", amount: "", unit: "" } as const;

export const initial: AppModel = {
  client: { status: "loading", membership: "", operations: [], offline: false, pending: 0 },
  section: "list",
  notice: null,
  draft: emptyDraft,
  draftError: null,
  row: null,
  picker: null,
  pickerError: null,
  finishing: "closed",
  recipeQuery: "",
  viewing: null,
  editor: null,
  editorError: null,
  kitchen: "closed",
  excluded: [],
  shares: {},
  batch: null,
  historyQuery: "",
  merge: null,
  members: null,
  inviteEmail: "",
  inviteError: null,
  removal: null,
};
