import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { smartLaunchTarget } from "../../../../packages/core/src/home";
import type { Refusal } from "../household";
import { t } from "../locale";
import { shopOf } from "../present";
import { chooseLanguage } from "../ui/language";
import { stopEditing } from "./autosave";
import { AppDef } from "./def";
import { type AppModel, closedInvite, freshHousehold, freshKitchen } from "./model";
import { restoreBaseline } from "./recipe-changes";
import {
  recipeImageEnrichmentChanged,
  recipeImageFailed,
  recipeImageSucceeded,
} from "./recipe-image";
import { capText, changedCap, editedTimes } from "./settings";
import { closingRowEdit, perform, record, rowEdit } from "./update-list";
import { committedRecipe, recipeEdit } from "./update-meals";
import { unitsView } from "./update-units";

const loadMembers = perform({ _tag: "LoadMembers" });
const loadAi = perform({ _tag: "LoadAiSettings" });
const refreshPlan = (household: boolean, directory: boolean) => {
  if (household)
    return {
      state: { membersStatus: "loading", aiSettingsStatus: "loading" },
      commands: [loadMembers, loadAi],
    } as const;
  if (directory) return { state: { membersStatus: "loading" }, commands: [loadMembers] } as const;
  return { state: {}, commands: [] } as const;
};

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
      return $.evolve({
        editorError: error,
        savedRecipe: restoreBaseline({ current: $.model.savedRecipe, previous }),
      });
  } else if (row?.item === previous.item && row.unit === previous.unit) {
    return $.evolve({ row: { ...row, initial: previous.initial, error } });
  }
  return $.evolve({ notice: error });
});

const failedAction = AppDef.update("FailedAction", ($, { action, reason }) => {
  if (action === "LoadMembers") return $.evolve({ membersStatus: "error", members: null });
  if (action === "LoadAiSettings") return $.evolve({ aiSettingsStatus: "error" });
  if (action === "UpdateAiSettings")
    return $.evolve({
      aiSaving: false,
      aiSaved: false,
      notice: t(
        "Nastavení AI se nepodařilo uložit. Zkuste to znovu.",
        "Не вдалося зберегти налаштування ШІ. Спробуйте ще раз.",
      ),
    });
  const text = refusals()[reason];
  if (action === "Invite") return $.evolve({ inviteError: text, inviting: false });
  if (action === "Record")
    return $.evolve({
      notice: text,
      thresholdsSaved: false,
      householdView: (view) =>
        view._tag === "units" ? unitsView({ ...view.draft, saved: null }) : view,
    });
  if (action === "Decide" || action === "Remove")
    return $.evolve({ notice: text, removal: null, membersStatus: "loading" }).run(loadMembers);
  return $.evolve({ notice: text });
});

const succeededAction = AppDef.update("SucceededAction", ($, { action, committed, thresholds }) => {
  if (thresholds === true) return $.evolve({ thresholdsSaved: true });
  if (action === "Invite")
    return $.evolve({ ...closedInvite, membersStatus: "loading" }).run(loadMembers);
  if (action === "Decide" || action === "Remove")
    return $.evolve({ removal: null, membersStatus: "loading" }).run(loadMembers);
  if (committed !== undefined) return $.evolve(committedRecipe({ model: $.model, committed }));
  return $.model;
});

const sameJournal = Arr.makeEquivalence<AppModel["client"]["operations"][number]>(
  (a, b) => a.id === b.id,
);

const clientLanding = (model: AppModel, state: AppModel["client"], now: number) => {
  const rejoined = state.membership !== model.client.membership;
  const landing = state.status === "ready" && model.landedFor !== state.membership;
  const at = landing || !sameJournal(state.operations, model.client.operations) ? now : model.now;
  const target = landing
    ? smartLaunchTarget({
        projection: shopOf({ client: state, now: at }),
        membership: state.membership,
      })
    : model.section;
  const landedFor = state.status === "ready" ? state.membership : "";
  const online = state.status === "ready" && !state.offline;
  const refresh = online && (landing || model.client.offline);
  const loadHousehold = refresh && target === "household";
  const loadDirectory = refresh && (target === "home" || model.accountMenuOpen);
  return { rejoined, at, target, landedFor, plan: refreshPlan(loadHousehold, loadDirectory) };
};

const changedClient = AppDef.update("ChangedClient", ($, { state, now }) => {
  const { rejoined, at, target, landedFor, plan } = clientLanding(
    $.model,
    state,
    now ?? $.model.now,
  );
  const reset = rejoined
    ? {
        ...freshKitchen,
        ...freshHousehold,
        cookbookPicks: [],
        thresholds: {},
        thresholdError: false,
        editor: null,
        viewing: null,
        savedRecipe: null,
        recipeImage: null,
        row: null,
      }
    : {};
  const next = $.evolve({
    ...reset,
    ...plan.state,
    now: at,
    client: state,
    section: target,
    landedFor,
  });
  const cancel = rejoined && ($.model.editor !== null || $.model.row !== null);
  const pending = cancel ? next.run(stopEditing()) : next;
  return pending.run(...plan.commands);
});

const emailShape = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const submittedInvite = AppDef.update("SubmittedInvite", ($) => {
  if ($.model.inviting) return $.model;
  const email = Str.toLowerCase(Str.trim($.model.inviteEmail));
  if (!emailShape.test(email)) return $.evolve({ inviteError: refusals().invalid });
  if ($.model.client.offline) return $.evolve({ inviteError: refusals().offline });
  return $.evolve({ inviteError: null, inviting: true }).run(perform({ _tag: "Invite", email }));
});

const editPaused = AppDef.update("EditPaused", ($) => {
  const { editor } = $.model;
  // A pause inside a lookup isn't confirmation of a typed name or unit.
  if ((editor?.lookup?.typed ?? null) !== null) return $.model;
  const recipe = recipeEdit($.model);
  const item = rowEdit($.model);
  return $.evolve({
    row: item.row,
    editor: recipe.editor,
    savedRecipe: recipe.savedRecipe,
    editorError: recipe.editorError,
  }).run(...recipe.commands, ...item.commands);
});

/** Leaving a screen closes its dialogs and flushes pending edits. */
const selectedSection = AppDef.update("SelectedSection", ($, { section }) => {
  const recipe = recipeEdit($.model);
  const item = closingRowEdit($.model);
  const online = $.model.client.status === "ready" && !$.model.client.offline;
  const household = online && section === "household";
  const home = online && section === "home" && $.model.members === null;
  const plan = refreshPlan(household, home);
  const next = $.evolve({
    section,
    ...closedInvite,
    accountMenuOpen: false,
    removal: null,
    thresholdsSaved: false,
    aiSaved: false,
    ...plan.state,
    savedRecipe: null,
    notice: recipe.editorError ?? item.row?.error ?? $.model.notice,
    viewing: null,
    editor: null,
    recipeImage: null,
    ...freshKitchen,
    thresholds: {},
    thresholdError: false,
    row: null,
    picker: null,
    householdView: { _tag: "hub" },
  }).run(stopEditing(), ...recipe.commands, ...item.commands);
  return next.run(...plan.commands);
});

const selectedView = AppDef.update("SelectedHouseholdView", ($, { view }) => {
  if ($.model.section === "household" && $.model.householdView._tag === view) return $.model;
  const opening = $.model.section !== "household" && !$.model.client.offline;
  const plan = refreshPlan(opening, false);
  const next = $.evolve({
    section: "household",
    householdView: view === "units" ? unitsView() : { _tag: view },
    ...closedInvite,
    removal: null,
    ...plan.state,
  });
  return next.run(...plan.commands);
});

const writableAi = (model: AppModel) =>
  model.client.offline || model.aiSaving || model.aiSettingsStatus !== "ready"
    ? null
    : model.aiSettings;

const aiUpdates = {
  RecipeImageResult: AppDef.update("RecipeImageResult", ($, { recipe, failure }) => {
    const current = $.model.recipeImage;
    if (current !== null && (current.recipe !== recipe || current.status !== "pending"))
      return $.model;
    if (failure === null) return $.evolve({ recipeImage: recipeImageSucceeded($.model) });
    const failed = recipeImageFailed({ model: $.model, reason: failure });
    return failed.notice === undefined
      ? $.evolve({ recipeImage: failed.recipeImage })
      : $.evolve({ recipeImage: failed.recipeImage, notice: failed.notice });
  }),
  ChangedEnrichment: AppDef.update("ChangedEnrichment", ($, { manifest, blobs }) => {
    const nextBlobs = blobs ?? {};
    return $.evolve({
      enrichment: manifest,
      enrichmentBlobs: nextBlobs,
      recipeImage: recipeImageEnrichmentChanged({
        model: $.model,
        manifest,
        blobs: nextBlobs,
      }),
    });
  }),
  LoadedAiSettings: AppDef.update("LoadedAiSettings", ($, { settings, saved }) => {
    if ($.model.aiSettingsStatus === "idle") return $.model;
    const keepDraft =
      saved === "switch" &&
      $.model.aiCapInput !== capText($.model.aiSettings?.settings.monthlyCapMicrousd ?? 0);
    return $.evolve({
      aiSettings: settings,
      aiSettingsStatus: "ready",
      aiSaving: false,
      aiSaved: saved !== undefined,
      aiCapInput: keepDraft ? $.model.aiCapInput : capText(settings.settings.monthlyCapMicrousd),
    });
  }),
  UpdatedAiCapInput: AppDef.update("UpdatedAiCapInput", ($, { value }) =>
    $.evolve({ aiCapInput: value, aiSaved: false }),
  ),
  ClickedToggleAi: AppDef.update("ClickedToggleAi", ($) => {
    const ai = writableAi($.model);
    if (ai === null) return $.model;
    return $.evolve({ aiSaving: true, aiSaved: false }).run(
      perform({ _tag: "UpdateAiSettings", enabled: !ai.settings.enabled }),
    );
  }),
  ClickedToggleGemini: AppDef.update("ClickedToggleGemini", ($) => {
    const ai = writableAi($.model);
    if (ai === null) return $.model;
    return $.evolve({ aiSaving: true, aiSaved: false }).run(
      perform({ _tag: "UpdateAiSettings", geminiFallback: !ai.settings.geminiFallback }),
    );
  }),
  SubmittedAiCap: AppDef.update("SubmittedAiCap", ($) => {
    const cap = changedCap($.model);
    if (cap === undefined || writableAi($.model) === null) return $.model;
    return $.evolve({ aiSaving: true, aiSaved: false }).run(
      perform({ _tag: "UpdateAiSettings", monthlyCapMicrousd: cap }),
    );
  }),
} as const;

const submittedThresholds = AppDef.update("SubmittedThresholds", ($) => {
  const times = editedTimes(shopOf($.model).settings)($.model.thresholds);
  if (times === null) return $.evolve({ thresholdError: true });
  if (times === undefined) return $.model;
  return $.evolve({ thresholds: {}, thresholdError: false, thresholdsSaved: false }).run(
    record({ kind: "settings", ...times }),
  );
});

const panelUpdates = {
  LoadedMembers: AppDef.update("LoadedMembers", ($, { members }) =>
    members.me !== $.model.client.membership
      ? $.model
      : $.evolve({ members, membersStatus: "ready" }),
  ),
  SelectedHouseholdView: selectedView,
  RetriedMembers: AppDef.update("RetriedMembers", ($) =>
    $.model.client.offline
      ? $.run(perform({ _tag: "Sync" }))
      : $.evolve({ membersStatus: "loading" }).run(loadMembers),
  ),
  RetriedAiSettings: AppDef.update("RetriedAiSettings", ($) =>
    $.model.client.offline
      ? $.run(perform({ _tag: "Sync" }))
      : $.evolve({ aiSettingsStatus: "loading" }).run(loadAi),
  ),
  OpenedAccountMenu: AppDef.update("OpenedAccountMenu", ($) => {
    const { members, membersStatus, client } = $.model;
    if (members !== null || membersStatus === "loading" || client.offline)
      return $.evolve({ accountMenuOpen: true });
    return $.evolve({ accountMenuOpen: true, membersStatus: "loading" }).run(loadMembers);
  }),
  ClosedAccountMenu: AppDef.update("ClosedAccountMenu", ($) =>
    $.evolve({ accountMenuOpen: false }),
  ),
  OpenedInvite: AppDef.update("OpenedInvite", ($) => $.evolve({ inviteOpen: true })),
  ClosedInvite: AppDef.update("ClosedInvite", ($) => $.evolve(closedInvite)),
} as const;

export const appUpdates = {
  EditPaused: editPaused,
  ChangedClient: changedClient,
  ...aiUpdates,
  SucceededAction: succeededAction,
  FailedEdit: failedEdit,
  FailedAction: failedAction,
  ...panelUpdates,
  DismissedNotice: AppDef.update("DismissedNotice", ($) => $.evolve({ notice: null })),
  SelectedSection: selectedSection,
  ReturnedToForeground: AppDef.update("ReturnedToForeground", ($, { now }) => $.evolve({ now })),
  UpdatedThreshold: AppDef.update("UpdatedThreshold", ($, { field, value }) =>
    $.evolve({
      thresholdsSaved: false,
      thresholds: (draft) => ({ ...draft, [field]: value }),
      thresholdError: false,
    }),
  ),
  SubmittedThresholds: submittedThresholds,
  ClickedRetry: AppDef.update("ClickedRetry", ($) => $.run(perform({ _tag: "Sync" }))),
  ClickedSignIn: AppDef.update("ClickedSignIn", ($) => $.run(perform({ _tag: "SignIn" }))),
  SignOutNeedsConfirm: AppDef.update("SignOutNeedsConfirm", ($, { consent }) =>
    $.evolve({ signOutConfirm: consent.membership === $.model.client.membership ? consent : null }),
  ),
  ConfirmedSignOut: AppDef.update("ConfirmedSignOut", ($, { consent }) => {
    const shown = $.model.signOutConfirm;
    if (
      shown?.membership !== consent.membership ||
      shown.sessionEpoch !== consent.sessionEpoch ||
      shown.pending !== consent.pending ||
      $.model.client.offline
    )
      return $.model;
    return $.evolve({ signOutConfirm: null }).run(perform({ _tag: "SignOut", consent }));
  }),
  CancelledSignOut: AppDef.update("CancelledSignOut", ($) => $.evolve({ signOutConfirm: null })),
  ClickedSignOut: AppDef.update("ClickedSignOut", ($) =>
    $.evolve({ accountMenuOpen: false }).run(perform({ _tag: "SignOut" })),
  ),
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
