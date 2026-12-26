import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  type Client,
  type ClientState,
  clientHttp,
  createClient,
} from "../../../../packages/core/src/client";
import type { SignOutConsent } from "../../../../packages/core/src/client-store";
import {
  Household,
  HouseholdError,
  Members,
  type Refusal,
  type SignOutOutcome,
} from "../household";
import { makeEnrichmentClient } from "./enrichment";

/** The household origin and how the app was opened. Supplied by the browser entry. */
export interface Place {
  readonly origin: string;
  readonly platform: "web" | "pwa";
  readonly navigate: (url: string) => void;
  /** Emits on reconnect, page show or return to the foreground, so queued work uploads without waiting. */
  readonly reconnects: Stream.Stream<unknown>;
}

const ErrorBody = Schema.Struct({
  error: Schema.optional(Schema.String),
  decision: Schema.optional(Schema.String),
});
const SignIn = Schema.Struct({ url: Schema.String });

const refuse = (reason: Refusal, detail: string) => HouseholdError.make({ reason, detail });

/** Maps an online-only household response to a refusal the UI explains (docs/api.md). */
const refusal = (status: number, error: string | undefined): Refusal => {
  if (status === 400) return "invalid";
  if (status === 401) return "stale";
  if (status === 403) return error === "forbidden" ? "forbidden" : "stale";
  if (status === 409)
    return error === "duplicate" ? "duplicate" : error === "removed" ? "rejected" : "decided";
  return "rejected";
};

const checked = (response: HttpClientResponse.HttpClientResponse) =>
  response.status >= 200 && response.status < 300
    ? Effect.succeed(response)
    : HttpClientResponse.schemaBodyJson(ErrorBody)(response).pipe(
        Effect.orElseSucceed(() => ({ error: undefined, decision: undefined })),
        Effect.flatMap((body) =>
          Effect.fail(
            refuse(refusal(response.status, body.error), body.error ?? `HTTP ${response.status}`),
          ),
        ),
      );

type Sender = (
  build: (membership: string) => HttpClientRequest.HttpClientRequest,
) => Effect.Effect<HttpClientResponse.HttpClientResponse, HouseholdError>;
type Address = (path: string) => string;
type Services = Household["Service"];

function directory(
  request: Sender,
  url: Address,
): Pick<Services, "members" | "invite" | "decide" | "remove"> {
  return {
    members: request((scope) =>
      HttpClientRequest.get(url("/api/household/members")).pipe(
        HttpClientRequest.setUrlParam("membership", scope),
      ),
    ).pipe(
      Effect.flatMap((response) =>
        HttpClientResponse.schemaBodyJson(Members)(response).pipe(
          Effect.mapError(() => refuse("rejected", "Unexpected household response")),
        ),
      ),
    ),
    invite: Effect.fn("Household.invite")((email) =>
      Effect.asVoid(
        request((scope) =>
          HttpClientRequest.post(url("/api/household/invitations")).pipe(
            HttpClientRequest.bodyJsonUnsafe({ membership: scope, email }),
          ),
        ),
      ),
    ),
    decide: Effect.fn("Household.decide")(({ id, decision }) =>
      Effect.asVoid(
        request((scope) =>
          HttpClientRequest.post(url(`/api/household/requests/${encodeURIComponent(id)}`)).pipe(
            HttpClientRequest.bodyJsonUnsafe({ membership: scope, decision }),
          ),
        ),
      ),
    ),
    remove: Effect.fn("Household.remove")((target) =>
      Effect.asVoid(
        request((scope) =>
          HttpClientRequest.make("DELETE")(
            url(`/api/household/members/${encodeURIComponent(target)}`),
          ).pipe(HttpClientRequest.setUrlParam("membership", scope)),
        ),
      ),
    ),
  };
}

function account(context: {
  readonly place: Place;
  readonly client: Client;
  readonly http: HttpClient.HttpClient;
  readonly url: Address;
  readonly withoutMembership: () => boolean;
}) {
  const { place, client, http, url } = context;
  const revoke = http
    .execute(
      HttpClientRequest.post(url("/api/auth/sign-out")).pipe(HttpClientRequest.bodyJsonUnsafe({})),
    )
    .pipe(
      Effect.flatMap(checked),
      Effect.timeout("20 seconds"),
      Effect.mapError(() => refuse("offline", "Sign-out needs a connection")),
    );
  const stale = () => refuse("stale", "Could not access the current session");
  const signOut = Effect.fn("Household.signOut")(function* (consent: SignOutConsent) {
    // Waiting, declined and removed accounts have no household journal to fence.
    if (context.withoutMembership()) {
      if (consent.membership !== "") return yield* stale();
      yield* revoke;
    } else {
      const attempt = yield* client.beginSignOut(consent).pipe(Effect.mapError(stale));
      if (attempt.kind === "stale") {
        return yield* refuse("stale", "Session changed");
      }
      if (attempt.kind !== "started") return attempt;
      const { attemptId, sessionEpoch } = attempt;
      yield* revoke.pipe(Effect.onError(() => client.cancelSignOut(attemptId).pipe(Effect.ignore)));
      yield* client.finishSignOut({ attemptId, sessionEpoch }).pipe(Effect.mapError(stale));
    }
    yield* Effect.sync(() => place.navigate("/"));
    return { kind: "signed-out" } satisfies SignOutOutcome;
  });
  return {
    signIn: signIn(place, http, url),
    signOutSnapshot: Effect.suspend(() =>
      context.withoutMembership()
        ? Effect.succeed({ pending: 0, membership: "", sessionEpoch: 0 })
        : client.signOutSnapshot.pipe(Effect.mapError(stale)),
    ),
    signOut,
  };
}

function signIn(place: Place, http: HttpClient.HttpClient, url: Address) {
  return http
    .execute(
      HttpClientRequest.post(url("/api/auth/sign-in/social")).pipe(
        HttpClientRequest.bodyJsonUnsafe({ provider: "google", callbackURL: "/?desktop=1" }),
      ),
    )
    .pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(SignIn)),
      Effect.flatMap(({ url: target }) => Effect.sync(() => place.navigate(target))),
      Effect.mapError(() => refuse("offline", "Google sign-in could not start")),
    );
}

function journal(
  client: Client,
  http: HttpClient.HttpClient,
): Pick<Services, "states" | "send" | "sync"> {
  const provideHttp = Effect.provideService(HttpClient.HttpClient, http);
  return {
    states: clientStream(client.subscribe),
    send: Effect.fn("Household.send")((intent) =>
      provideHttp(client.send(intent)).pipe(
        Effect.mapError((error) =>
          refuse(error.reason === "not-ready" ? "stale" : "invalid", error.reason),
        ),
      ),
    ),
    sync: provideHttp(client.sync),
  };
}

export const makeHousehold = Effect.fn("Household.open")(function* (place: Place, client: Client) {
  const http = yield* HttpClient.HttpClient;
  // The newest published state names the active membership for online-only requests.
  let latest: ClientState | null = null;
  const remember = client.subscribe((state) => {
    latest = state;
  });
  yield* Effect.addFinalizer(() => Effect.andThen(Effect.sync(remember), client.stop));
  yield* Effect.forkScoped(client.start);

  const provideHttp = Effect.provideService(HttpClient.HttpClient, http);
  const withoutMembership = () => {
    const status = latest?.status;
    return status === "waiting" || status === "declined" || status === "removed";
  };
  const membership = Effect.suspend(() => activeMembership(latest));
  const request = Effect.fn("Household.request")(
    function* (build: (membership: string) => HttpClientRequest.HttpClientRequest) {
      const scope = yield* membership;
      const response = yield* http
        .execute(build(scope))
        .pipe(Effect.mapError(() => refuse("offline", "The household server is unreachable")));
      return yield* checked(response);
    },
    Effect.tapError((error) =>
      provideHttp(client.sync).pipe(Effect.when(Effect.succeed(error.reason === "stale"))),
    ),
  );
  yield* place.reconnects.pipe(
    Stream.filter(
      () =>
        latest?.status === "ready" || latest?.status === "waiting" || latest?.status === "error",
    ),
    Stream.runForEach(() => provideHttp(client.wake)),
    Effect.forkScoped,
  );
  const url = (path: string) => `${place.origin}${path}`;
  const journalServices = journal(client, http);
  const enrichment = yield* makeEnrichmentClient({
    origin: place.origin,
    platform: place.platform,
    reconnects: place.reconnects,
    http,
    membership,
    states: journalServices.states,
    enrichmentSignals: clientStream(client.onEnrichment),
    latestMembership: () => (latest?.status === "ready" ? latest.membership : ""),
  });

  return Household.of({
    ...directory(request, url),
    ...account({
      place,
      client,
      http,
      url,
      withoutMembership,
    }),
    ...journalServices,
    ...enrichment,
  });
});

function clientStream<A>(subscribe: (listener: (value: A) => void) => () => void) {
  return Stream.callback<A>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => subscribe((value) => Queue.offerUnsafe(queue, value))),
      (unsubscribe) => Effect.sync(unsubscribe),
    ),
  );
}

function activeMembership(latest: ClientState | null) {
  if (latest === null || latest.status !== "ready" || latest.membership === "")
    return Effect.fail(refuse("stale", "No active household"));
  return Effect.succeed(latest.membership);
}

export const householdLayer = (place: Place) =>
  Layer.effect(
    Household,
    makeHousehold(place, createClient({ origin: place.origin, platform: place.platform })),
  ).pipe(Layer.provide(clientHttp));
