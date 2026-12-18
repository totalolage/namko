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
import {
  type Dish,
  GenerationError,
  type GenerationRefusal,
  Household,
  HouseholdError,
  Members,
  type Refusal,
} from "../household";
import { makeEnrichmentClient } from "./enrichment";

/** The household origin and how the app was opened. Supplied by the browser entry. */
export interface Place {
  readonly origin: string;
  readonly platform: "web" | "pwa";
  readonly navigate: (url: string) => void;
  /** Emits when the browser regains a connection, so queued work uploads without waiting. */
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

/** Maps a photo generation response status to what the editor explains. */
export const generationRefusal = (status: number): GenerationRefusal => {
  if (status === 400) return "invalid";
  if (status === 401 || status === 403) return "stale";
  if (status === 402) return "quota";
  if (status === 429) return "busy";
  if (status === 503) return "unconfigured";
  return "failed";
};

const generationFailure = (reason: GenerationRefusal, detail: string) =>
  GenerationError.make({ reason, detail });

/** Reads generated JPEG bytes; any other answer is a refusal with no retry. */
const generatedBytes = (response: HttpClientResponse.HttpClientResponse) =>
  response.status === 200
    ? response.arrayBuffer.pipe(
        Effect.mapBoth({
          onFailure: () => generationFailure("offline", "The photo download broke off"),
          onSuccess: (buffer) => new Uint8Array(buffer),
        }),
        Effect.filterOrFail(
          (bytes) => bytes.length > 0,
          () => generationFailure("failed", "The server sent no photo"),
        ),
      )
    : Effect.fail(generationFailure(generationRefusal(response.status), `HTTP ${response.status}`));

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
}) {
  const { place, client, http, url } = context;
  return {
    signIn: http
      .execute(
        HttpClientRequest.post(url("/api/auth/sign-in/social")).pipe(
          HttpClientRequest.bodyJsonUnsafe({ provider: "google", callbackURL: "/?desktop=1" }),
        ),
      )
      .pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(SignIn)),
        Effect.flatMap(({ url: target }) => Effect.sync(() => place.navigate(target))),
        Effect.mapError(() => refuse("offline", "Google sign-in could not start")),
      ),
    signOut: http
      .execute(
        HttpClientRequest.post(url("/api/auth/sign-out")).pipe(
          HttpClientRequest.bodyJsonUnsafe({}),
        ),
      )
      .pipe(
        Effect.flatMap(checked),
        Effect.andThen(client.logout),
        Effect.andThen(Effect.sync(() => place.navigate("/"))),
        Effect.mapError(() => refuse("offline", "Sign-out needs a connection")),
      ),
  };
}

/** Photo generation is online-only and, like uploads, acts as the active membership. */
function generation(context: {
  readonly membership: Effect.Effect<string, HouseholdError>;
  readonly http: HttpClient.HttpClient;
  readonly url: Address;
  readonly resync: Effect.Effect<void>;
}): Pick<Services, "generatePhoto"> {
  const { http, url } = context;
  const scope = Effect.mapError(context.membership, () =>
    generationFailure("stale", "No active household"),
  );
  // Only sent after consent that discloses Google Gemini as the fallback provider.
  const post = (body: Dish & { readonly membership: string }) =>
    http
      .execute(
        HttpClientRequest.post(url("/api/photos/generate")).pipe(
          HttpClientRequest.bodyJsonUnsafe({ ...body, fallback: "gemini" }),
        ),
      )
      .pipe(
        Effect.mapError(() => generationFailure("offline", "The household server is unreachable")),
      );
  return {
    generatePhoto: Effect.fn("Household.generatePhoto")(
      function* (dish: Dish) {
        const membership = yield* scope;
        const response = yield* post({ membership, ...dish });
        return yield* generatedBytes(response);
      },
      Effect.tapError((error) =>
        context.resync.pipe(Effect.when(Effect.succeed(error.reason === "stale"))),
      ),
    ),
  };
}

function journal(
  client: Client,
  http: HttpClient.HttpClient,
): Pick<Services, "states" | "send" | "sync" | "photo"> {
  const provideHttp = Effect.provideService(HttpClient.HttpClient, http);
  const states = Stream.callback<ClientState>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => client.subscribe((state) => Queue.offerUnsafe(queue, state))),
      (unsubscribe) => Effect.sync(unsubscribe),
    ),
  );

  return {
    states,
    send: Effect.fn("Household.send")((intent) =>
      provideHttp(client.send(intent)).pipe(
        Effect.mapError((error) =>
          refuse(error.reason === "not-ready" ? "stale" : "invalid", error.reason),
        ),
      ),
    ),
    sync: provideHttp(client.sync),
    photo: Effect.fn("Household.photo")((file) =>
      Effect.tryPromise({
        try: () => file.arrayBuffer(),
        catch: () => refuse("invalid", "The photo could not be read"),
      }).pipe(
        Effect.flatMap((buffer) =>
          provideHttp(
            client.photo({ bytes: new Uint8Array(buffer), type: file.type || "image/jpeg" }),
          ),
        ),
        Effect.mapError((error) =>
          error._tag === "HouseholdError" ? error : refuse("invalid", error.reason),
        ),
      ),
    ),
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
    Stream.filter(() => latest?.status === "ready"),
    Stream.runForEach(() => provideHttp(client.sync)),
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
    latestMembership: () => (latest?.status === "ready" ? latest.membership : ""),
  });

  return Household.of({
    ...generation({ membership, http, url, resync: provideHttp(client.sync) }),
    ...directory(request, url),
    ...account({ place, client, http, url }),
    ...journalServices,
    ...enrichment,
  });
});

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
