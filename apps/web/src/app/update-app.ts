import * as Str from "effect/String";
import type { Refusal } from "../household";
import { t } from "../locale";
import { chooseLanguage } from "../ui/language";
import { EditDelay, stopEditing } from "./autosave";
import { AppDef } from "./def";
import { closingRow, perform, rowEdit } from "./update-list";
import { closingEditor, recipeEdit } from "./update-meals";
import { refreshCover } from "./update-photo";

const loadMembers = perform({ _tag: "LoadMembers" });

const refusals = (): Readonly<Record<Refusal, string>> => ({
  offline: t(
    "Tohle vyžaduje připojení k serveru. Zkuste to znovu po připojení.",
    "Для цього потрібне з’єднання із сервером. Спробуйте ще раз після підключення.",
  ),
  invalid: t(
    "Zadejte platnou e-mailovou adresu Google.",
    "Введіть дійсну адресу електронної пошти Google.",
  ),
  duplicate: t(
    "Tahle adresa už je členem domácnosti nebo už je pozvaná.",
    "Ця адреса вже належить учасникові домівки або вже запрошена.",
  ),
  decided: t("O žádosti už rozhodl někdo jiný.", "Про цей запит уже вирішив хтось інший."),
  forbidden: t(
    "Odebrat můžete jen členy, které jste pozvali vy nebo vaši pozvaní.",
    "Вилучати можна лише учасників, яких запросили ви або ваші запрошені.",
  ),
  stale: t(
    "Vaše členství se změnilo. Načítám znovu.",
    "Ваше членство змінилося. Завантажую знову.",
  ),
  rejected: t("Server požadavek odmítl.", "Сервер відхилив запит."),
});

const failedEdit = AppDef.update("FailedEdit", ($, { origin }) => {
  const { row, editor, client } = $.model;
  const { previous } = origin;
  if (client.membership !== origin.membership) return $.model;
  const error = t("Změny se nepodařilo uložit.", "Не вдалося зберегти зміни.");
  if ("recipe" in previous) {
    if (editor?.recipe === previous.recipe)
      return $.evolve({ editorError: error, savedRecipe: previous });
  } else if (row?.item === previous.item && row.unit === previous.unit) {
    return $.evolve({ row: { ...row, initial: previous.initial, error } });
  }
  return $.evolve({ notice: error });
});

const failedAction = AppDef.update("FailedAction", ($, { action, reason }) => {
  const text = refusals()[reason];
  if (action === "Invite") return $.evolve({ inviteError: text });
  if (action === "Record")
    return $.evolve({
      notice: text,
      units: (units) => (units === null ? null : { ...units, saved: null }),
    });
  if (action === "Decide" || action === "Remove")
    return $.evolve({ notice: text, removal: null }).run(loadMembers);
  return $.evolve({ notice: text });
});

const succeededAction = AppDef.update("SucceededAction", ($, { action }) => {
  if (action === "Invite") return $.evolve({ inviteEmail: "", inviteError: null }).run(loadMembers);
  if (action === "Decide" || action === "Remove")
    return $.evolve({ removal: null }).run(loadMembers);
  return $.model;
});

const changedClient = AppDef.update("ChangedClient", ($, { state }) => {
  const rejoined = state.membership !== $.model.client.membership;
  if (rejoined && ($.model.editor !== null || $.model.row !== null)) {
    const closing = closingEditor($.model);
    const row = closingRow({ ...$.model, picture: closing.picture });
    return $.evolve({
      client: state,
      members: null,
      editor: null,
      viewing: null,
      savedRecipe: null,
      row: null,
      picture: row.picture,
    }).run(stopEditing(), ...closing.commands, ...row.commands);
  }
  const { editor, commands } = refreshCover({ ...$.model, client: state });
  const next = $.evolve({
    client: state,
    editor,
    members: (members) => (rejoined ? null : members),
  }).run(...commands);
  const reload = rejoined && state.status === "ready" && $.model.section === "household";
  return reload ? next.run(loadMembers) : next;
});

const emailShape = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const submittedInvite = AppDef.update("SubmittedInvite", ($) => {
  const email = Str.toLowerCase(Str.trim($.model.inviteEmail));
  if (!emailShape.test(email)) return $.evolve({ inviteError: refusals().invalid });
  if ($.model.client.offline) return $.evolve({ inviteError: refusals().offline });
  return $.evolve({ inviteError: null }).run(perform({ _tag: "Invite", email }));
});

const editPaused = AppDef.update("EditPaused", ($) => {
  const { picture, editor } = $.model;
  // A pause inside a lookup isn't confirmation of a new household item or unit.
  if ((editor?.lookup?.typed ?? null) !== null) return $.model;
  if (picture.work !== "idle" && picture.target._tag === "Ingredient")
    return $.run(EditDelay.make({}));
  const recipe = recipeEdit($.model);
  const item = rowEdit($.model);
  return $.evolve({
    row: item.row,
    savedRecipe: recipe.savedRecipe,
    editorError: recipe.editorError,
  }).run(...recipe.commands, ...item.commands);
});

/** Leaving a screen closes its dialogs, stops their photo work and frees their previews. */
const selectedSection = AppDef.update("SelectedSection", ($, { section }) => {
  const recipe = recipeEdit($.model);
  const item = rowEdit($.model);
  const editor = closingEditor($.model);
  const row = closingRow({ ...$.model, picture: editor.picture });
  const next = $.evolve({
    section,
    savedRecipe: null,
    notice: recipe.editorError ?? item.row?.error ?? $.model.notice,
    viewing: null,
    editor: null,
    batch: null,
    row: null,
    picker: null,
    units: null,
    picture: { ...row.picture, panel: "closed" },
  }).run(stopEditing(), ...editor.commands, ...row.commands, ...recipe.commands, ...item.commands);
  return section === "household" && $.model.client.status === "ready"
    ? next.run(loadMembers)
    : next;
});

export const appUpdates = {
  EditPaused: editPaused,
  ChangedClient: changedClient,
  SucceededAction: succeededAction,
  FailedEdit: failedEdit,
  FailedAction: failedAction,
  LoadedMembers: AppDef.update("LoadedMembers", ($, { members }) => $.evolve({ members })),
  DismissedNotice: AppDef.update("DismissedNotice", ($) => $.evolve({ notice: null })),
  SelectedSection: selectedSection,
  ClickedRetry: AppDef.update("ClickedRetry", ($) => $.run(perform({ _tag: "Sync" }))),
  ClickedSignIn: AppDef.update("ClickedSignIn", ($) => $.run(perform({ _tag: "SignIn" }))),
  ClickedSignOut: AppDef.update("ClickedSignOut", ($) => $.run(perform({ _tag: "SignOut" }))),
  ChoseLanguage: AppDef.update("ChoseLanguage", ($, { language }) =>
    $.run(chooseLanguage(language)),
  ),
  UpdatedInviteEmail: AppDef.update("UpdatedInviteEmail", ($, { email }) =>
    $.evolve({ inviteEmail: email, inviteError: null }),
  ),
  SubmittedInvite: submittedInvite,
  ClickedDecide: AppDef.update("ClickedDecide", ($, { request, decision }) =>
    $.model.client.offline
      ? $.evolve({ notice: refusals().offline })
      : $.run(perform({ _tag: "Decide", request, decision })),
  ),
  ClickedRemove: AppDef.update("ClickedRemove", ($, { membership, name }) =>
    $.evolve({ removal: { membership, name } }),
  ),
  ConfirmedRemove: AppDef.update("ConfirmedRemove", ($) => {
    const removal = $.model.removal;
    if (removal === null) return $.model;
    if ($.model.client.offline) return $.evolve({ notice: refusals().offline, removal: null });
    return $.run(perform({ _tag: "Remove", target: removal.membership }));
  }),
  CancelledRemove: AppDef.update("CancelledRemove", ($) => $.evolve({ removal: null })),
} as const;
