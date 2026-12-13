import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";
import { type ApiConfig, decodeReply, json, send, Unexpected } from "../session/api";

const Member = Schema.Struct({
  membership: Schema.String,
  email: Schema.String,
  name: Schema.String,
  parent: Schema.NullOr(Schema.String),
  root: Schema.Boolean,
  removable: Schema.Boolean,
});
export type Member = typeof Member.Type;

const Request = Schema.Struct({ id: Schema.String, email: Schema.String, name: Schema.String });
export type AccessRequest = typeof Request.Type;

const Invitation = Schema.Struct({ email: Schema.String, inviter: Schema.String });
export type Invitation = typeof Invitation.Type;

const Directory = Schema.Struct({
  me: Schema.String,
  members: Schema.Array(Member),
  requests: Schema.Array(Request),
  invitations: Schema.Array(Invitation),
});
export type Directory = typeof Directory.Type;

const Decided = Schema.Struct({
  decision: Schema.Literals(["approve", "decline", "superseded"]),
  by: Schema.NullOr(Schema.String),
});
type Decided = typeof Decided.Type;

const Failure = Schema.Struct({ error: Schema.String });

/** The household tree, pending requests and unused invitations (H1). */
export const members = Effect.fn("namko.household.members")(function* (
  config: ApiConfig,
  membership: string,
) {
  const reply = yield* send(
    config,
    HttpClientRequest.get("/api/household/members", { urlParams: { membership } }),
  );
  if (reply.status !== 200) return yield* Unexpected.make({ status: reply.status });
  return yield* decodeReply(Schema.decodeUnknownEffect(Directory))(reply);
});

/** Why an invitation was not stored (H6). */
export type InviteOutcome = "invited" | "invalid" | "duplicate";

const failure = (reply: { readonly status: number; readonly body: Schema.Json }) =>
  decodeReply(Schema.decodeUnknownEffect(Failure))(reply).pipe(Effect.map((body) => body.error));

/** Preapproves the next verified sign-in with this Google address (H2). */
export const invite = Effect.fn("namko.household.invite")(function* (
  config: ApiConfig,
  input: { readonly membership: string; readonly email: string },
) {
  const reply = yield* send(
    config,
    json({ method: "POST", path: "/api/household/invitations", body: input }),
  );
  if (reply.status === 201) return "invited" satisfies InviteOutcome;
  const error = yield* failure(reply);
  if (error === "invalid" || error === "duplicate") return error satisfies InviteOutcome;
  return yield* Unexpected.make({ status: reply.status });
});

/** The decision that stands, ours or the one the server accepted first (H3, H5). */
export interface DecisionOutcome {
  readonly accepted: boolean;
  readonly decided: Decided;
}

export const decide = Effect.fn("namko.household.decide")(function* (
  config: ApiConfig,
  input: {
    readonly membership: string;
    readonly request: string;
    readonly decision: "approve" | "decline";
  },
) {
  const reply = yield* send(
    config,
    json({
      method: "POST",
      path: `/api/household/requests/${encodeURIComponent(input.request)}`,
      body: { membership: input.membership, decision: input.decision },
    }),
  );
  if (reply.status !== 200 && reply.status !== 409)
    return yield* Unexpected.make({ status: reply.status });
  const decided = yield* decodeReply(Schema.decodeUnknownEffect(Decided))(reply);
  return { accepted: reply.status === 200, decided } satisfies DecisionOutcome;
});

/** Removal outcome. `gone` means someone else removed them first (H4). */
export type RemoveOutcome = "removed" | "gone" | "forbidden";

export const remove = Effect.fn("namko.household.remove")(function* (
  config: ApiConfig,
  input: { readonly membership: string; readonly target: string },
) {
  const reply = yield* send(
    config,
    HttpClientRequest.delete(`/api/household/members/${encodeURIComponent(input.target)}`, {
      urlParams: { membership: input.membership },
    }),
  );
  if (reply.status === 200) return "removed" satisfies RemoveOutcome;
  if (reply.status === 403) return "forbidden" satisfies RemoveOutcome;
  if (reply.status === 404 || reply.status === 409) return "gone" satisfies RemoveOutcome;
  return yield* Unexpected.make({ status: reply.status });
});
