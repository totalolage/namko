import * as Str from "effect/String";
import type { Refusal } from "../household";
import { AppDef } from "./def";
import { perform } from "./update-list";

const loadMembers = perform({ _tag: "LoadMembers" });

const refusals: Readonly<Record<Refusal, string>> = {
  offline: "Tohle vyžaduje připojení k serveru. Zkuste to znovu po připojení.",
  invalid: "Zadejte platnou e-mailovou adresu Google.",
  duplicate: "Tahle adresa už je členem domácnosti nebo už je pozvaná.",
  decided: "O žádosti už rozhodl někdo jiný.",
  forbidden: "Odebrat můžete jen členy, které jste pozvali vy nebo vaši pozvaní.",
  stale: "Vaše členství se změnilo. Načítám znovu.",
  rejected: "Server požadavek odmítl.",
};

const failedAction = AppDef.update("FailedAction", ($, { action, reason }) => {
  const text = refusals[reason];
  if (action === "Invite") return $.evolve({ inviteError: text });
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
  const next = $.evolve({ client: state, members: (members) => (rejoined ? null : members) });
  const reload = rejoined && state.status === "ready" && $.model.section === "household";
  return reload ? next.run(loadMembers) : next;
});

const emailShape = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const submittedInvite = AppDef.update("SubmittedInvite", ($) => {
  const email = Str.toLowerCase(Str.trim($.model.inviteEmail));
  if (!emailShape.test(email)) return $.evolve({ inviteError: refusals.invalid });
  if ($.model.client.offline) return $.evolve({ inviteError: refusals.offline });
  return $.evolve({ inviteError: null }).run(perform({ _tag: "Invite", email }));
});

const selectedSection = AppDef.update("SelectedSection", ($, { section }) => {
  const next = $.evolve({
    section,
    viewing: null,
    editor: null,
    batch: null,
    row: null,
    picker: null,
  });
  return section === "household" && $.model.client.status === "ready"
    ? next.run(loadMembers)
    : next;
});

export const appUpdates = {
  ChangedClient: changedClient,
  SucceededAction: succeededAction,
  FailedAction: failedAction,
  LoadedMembers: AppDef.update("LoadedMembers", ($, { members }) => $.evolve({ members })),
  DismissedNotice: AppDef.update("DismissedNotice", ($) => $.evolve({ notice: null })),
  SelectedSection: selectedSection,
  ClickedRetry: AppDef.update("ClickedRetry", ($) => $.run(perform({ _tag: "Sync" }))),
  ClickedSignIn: AppDef.update("ClickedSignIn", ($) => $.run(perform({ _tag: "SignIn" }))),
  ClickedSignOut: AppDef.update("ClickedSignOut", ($) => $.run(perform({ _tag: "SignOut" }))),
  UpdatedInviteEmail: AppDef.update("UpdatedInviteEmail", ($, { email }) =>
    $.evolve({ inviteEmail: email, inviteError: null }),
  ),
  SubmittedInvite: submittedInvite,
  ClickedDecide: AppDef.update("ClickedDecide", ($, { request, decision }) =>
    $.model.client.offline
      ? $.evolve({ notice: refusals.offline })
      : $.run(perform({ _tag: "Decide", request, decision })),
  ),
  ClickedRemove: AppDef.update("ClickedRemove", ($, { membership, name }) =>
    $.evolve({ removal: { membership, name } }),
  ),
  ConfirmedRemove: AppDef.update("ConfirmedRemove", ($) => {
    const removal = $.model.removal;
    if (removal === null) return $.model;
    if ($.model.client.offline) return $.evolve({ notice: refusals.offline, removal: null });
    return $.run(perform({ _tag: "Remove", target: removal.membership }));
  }),
  CancelledRemove: AppDef.update("CancelledRemove", ($) => $.evolve({ removal: null })),
} as const;
