import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { smartLaunchTarget } from "../../../../packages/core/src/home";
import type { Members, Refusal } from "../household";
import { t } from "../locale";
import { parseAmount, shopOf } from "../present";
import { chooseLanguage } from "../ui/language";
import { stopEditing } from "./autosave";
import { AppDef } from "./def";
import { type AppModel, freshKitchen } from "./model";
import { restoreBaseline } from "./recipe-changes";
import {
  recipeImageEnrichmentChanged,
  recipeImageFailed,
  recipeImageSucceeded,
} from "./recipe-image";
import { closingRowEdit, perform, record, rowEdit } from "./update-list";
import { committedRecipe, recipeEdit } from "./update-meals";

const loadMembers = perform({ _tag: "LoadMembers" });

const capPattern = /^\d+(?:\.\d{1,2})?$/u;

const parseCap = (value: string): number | undefined => {
  const clean = Str.replace(",", ".")(Str.trim(value));
  if (!capPattern.test(clean)) return undefined;
  const parsed = Number(clean);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 1_000_000) : undefined;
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
  if (action === "LoadMembers" && $.model.section === "home") return $.model;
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

const succeededAction = AppDef.update("SucceededAction", ($, { action, committed }) => {
  if (action === "Invite") return $.evolve({ inviteEmail: "", inviteError: null }).run(loadMembers);
  if (action === "Decide" || action === "Remove")
    return $.evolve({ removal: null }).run(loadMembers);
  if (committed !== undefined) return $.evolve(committedRecipe({ model: $.model, committed }));
  return $.model;
});

const sameJournal = Arr.makeEquivalence<AppModel["client"]["operations"][number]>(
  (a, b) => a.id === b.id,
);

const changedClient = AppDef.update("ChangedClient", ($, { state, now }) => {
  const rejoined = state.membership !== $.model.client.membership;
  const landing = state.status === "ready" && $.model.landedFor !== state.membership;
  const at =
    landing || !sameJournal(state.operations, $.model.client.operations)
      ? (now ?? $.model.now)
      : $.model.now;
  const target = landing
    ? smartLaunchTarget({
        projection: shopOf({ client: state, now: at }),
        membership: state.membership,
      })
    : $.model.section;
  const landedFor = state.status === "ready" ? state.membership : "";
  const reset = rejoined
    ? {
        ...freshKitchen,
        signOutConfirm: null,
        cookbookPicks: [],
        thresholds: {},
        thresholdError: false,
        members: null,
        editor: null,
        viewing: null,
        savedRecipe: null,
        recipeImage: null,
        row: null,
      }
    : {};
  const next = $.evolve({
    ...reset,
    now: at,
    client: state,
    section: target,
    landedFor,
  });
  if (rejoined && ($.model.editor !== null || $.model.row !== null)) return next.run(stopEditing());
  const reload = shouldReloadMembers({
    state,
    previous: $.model.client,
    target,
    landing,
    rejoined,
    members: $.model.members,
  });
  return reload ? next.run(loadMembers) : next;
});

function shouldReloadMembers(input: {
  readonly state: { readonly status: string; readonly offline: boolean };
  readonly previous: { readonly offline: boolean };
  readonly target: string;
  readonly landing: boolean;
  readonly rejoined: boolean;
  readonly members: Members | null;
}): boolean {
  if (input.state.status !== "ready") return false;
  if (input.rejoined && input.target === "household") return true;
  if (input.target !== "home" || input.state.offline) return false;
  return input.landing || (input.previous.offline && input.members === null);
}

const emailShape = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const submittedInvite = AppDef.update("SubmittedInvite", ($) => {
  const email = Str.toLowerCase(Str.trim($.model.inviteEmail));
  if (!emailShape.test(email)) return $.evolve({ inviteError: refusals().invalid });
  if ($.model.client.offline) return $.evolve({ inviteError: refusals().offline });
  return $.evolve({ inviteError: null }).run(perform({ _tag: "Invite", email }));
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
  const next = $.evolve({
    section,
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
    units: null,
  }).run(stopEditing(), ...recipe.commands, ...item.commands);
  const shouldLoad =
    $.model.client.status === "ready" &&
    (section === "household" ||
      (section === "home" && $.model.members === null && !$.model.client.offline));
  return shouldLoad ? next.run(loadMembers) : next;
});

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
  LoadedAiSettings: AppDef.update("LoadedAiSettings", ($, { settings }) =>
    $.evolve({
      aiSettings: settings,
      aiCapInput: (settings.settings.monthlyCapMicrousd / 1_000_000).toFixed(2),
    }),
  ),
  UpdatedAiCapInput: AppDef.update("UpdatedAiCapInput", ($, { value }) =>
    $.evolve({ aiCapInput: value }),
  ),
  ClickedToggleAi: AppDef.update("ClickedToggleAi", ($) =>
    $.model.aiSettings === null
      ? $.model
      : $.run(
          perform({
            _tag: "UpdateAiSettings",
            enabled: !$.model.aiSettings.settings.enabled,
          }),
        ),
  ),
  ClickedToggleGemini: AppDef.update("ClickedToggleGemini", ($) =>
    $.model.aiSettings === null
      ? $.model
      : $.run(
          perform({
            _tag: "UpdateAiSettings",
            geminiFallback: !$.model.aiSettings.settings.geminiFallback,
          }),
        ),
  ),
  SubmittedAiCap: AppDef.update("SubmittedAiCap", ($) => {
    const cap = parseCap($.model.aiCapInput);
    if (cap === undefined) return $.model;
    return $.run(perform({ _tag: "UpdateAiSettings", monthlyCapMicrousd: cap }));
  }),
} as const;

const submittedThresholds = AppDef.update("SubmittedThresholds", ($) => {
  const { settings } = shopOf($.model);
  const minutes = (field: keyof typeof settings) => {
    const value = parseAmount($.model.thresholds[field] ?? String(settings[field]));
    return value !== null && value !== "invalid" && value > 0 ? value : null;
  };
  const activeIdleMinutes = minutes("activeIdleMinutes");
  const doneIdleMinutes = minutes("doneIdleMinutes");
  const routeGapMinutes = minutes("routeGapMinutes");
  if (activeIdleMinutes === null || doneIdleMinutes === null || routeGapMinutes === null)
    return $.evolve({ thresholdError: true });
  return $.evolve({ thresholds: {}, thresholdError: false }).run(
    record({ kind: "settings", activeIdleMinutes, doneIdleMinutes, routeGapMinutes }),
  );
});

export const appUpdates = {
  EditPaused: editPaused,
  ChangedClient: changedClient,
  ...aiUpdates,
  SucceededAction: succeededAction,
  FailedEdit: failedEdit,
  FailedAction: failedAction,
  LoadedMembers: AppDef.update("LoadedMembers", ($, { members, aiSettings }) =>
    aiSettings === undefined
      ? $.evolve({ members })
      : $.evolve({
          members,
          aiSettings,
          aiCapInput: (aiSettings.settings.monthlyCapMicrousd / 1_000_000).toFixed(2),
        }),
  ),
  DismissedNotice: AppDef.update("DismissedNotice", ($) => $.evolve({ notice: null })),
  SelectedSection: selectedSection,
  ReturnedToForeground: AppDef.update("ReturnedToForeground", ($, { now }) => $.evolve({ now })),
  UpdatedThreshold: AppDef.update("UpdatedThreshold", ($, { field, value }) =>
    $.evolve({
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
