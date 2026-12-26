import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { type ApiConfig, decodeReply, json, send } from "./api";

// The app's half of Android sign-in. The browser signs in with Google and returns a one-time
// code through the verified App Link. Only this install holds the PKCE verifier, so only it can
// exchange the code. The resulting bearer token lives in SecureStore, apart from browser cookies.

/** Where the server's App Link returns. Matches app.json's verified `/app/` filter. */
export const returnPath = "/app/auth/android";
/** Matches the server's browser binding. */
const pendingTtlMillis = 10 * 60 * 1000;

export const sessionKey = "namko.android.session";
export const pendingKey = "namko.android.pending";

/** SecureStore failed or is unavailable. */
export class SecretStoreError extends Schema.TaggedError<
  SecretStoreError,
  { readonly brand: unique symbol }
>()("SecretStoreError", {}) {}

/** Device storage for secrets. On Android it is SecureStore, backed by the Keystore. */
export class SecretStore extends Context.Service<
  SecretStore,
  {
    readonly get: (key: string) => Effect.Effect<Option.Option<string>, SecretStoreError>;
    readonly set: (entry: {
      readonly key: string;
      readonly value: string;
    }) => Effect.Effect<void, SecretStoreError>;
    readonly remove: (key: string) => Effect.Effect<void, SecretStoreError>;
  }
>()("@namko/mobile/features/session/android-handoff/SecretStore") {}

/** The return link did not complete sign-in. Ask the person to try again. */
export class HandoffRejected extends Schema.TaggedError<
  HandoffRejected,
  { readonly brand: unique symbol }
>()("HandoffRejected", {
  reason: Schema.Literals(["expired", "state_mismatch", "provider_error", "exchange_failed"]),
}) {}

const Pending = Schema.fromJsonString(
  Schema.Struct({ state: Schema.String, verifier: Schema.String, startedAt: Schema.Int }),
);
const StoredSession = Schema.fromJsonString(
  Schema.Struct({ token: Schema.String, expiresAt: Schema.String }),
);
const TokenReply = Schema.Struct({ token: Schema.String, expiresAt: Schema.String });

const randomOpaque = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const bytes = yield* random.randomBytes(32);
  return Base64Url.encode(bytes);
});

const s256 = Effect.fn("namko.android.s256")(function* (verifier: string) {
  const digest = yield* Digest.Digest;
  const hash = yield* digest.digest(Digest.sha256, new TextEncoder().encode(verifier));
  return Base64Url.encode(hash);
});

const sameState = (pair: { readonly left: string; readonly right: string }) =>
  Mac.timingSafeEqual(new TextEncoder().encode(pair.left), new TextEncoder().encode(pair.right));

const encode =
  <A>(schema: Schema.Codec<A, string>) =>
  (value: A) =>
    Schema.encodeEffect(schema)(value).pipe(Effect.orDie);

/**
 * Starts sign-in: remembers a fresh state and verifier, then opens the server's start URL in
 * the browser. The pending entry survives the app being killed while the browser is open.
 */
export const beginAndroidSignIn = Effect.fn("namko.android.beginSignIn")(function* (input: {
  readonly origin: string;
  readonly open: (url: string) => Effect.Effect<void>;
}) {
  const secrets = yield* SecretStore;
  const state = yield* randomOpaque;
  const verifier = yield* randomOpaque;
  const challenge = yield* s256(verifier);
  const startedAt = yield* Clock.currentTimeMillis;
  const value = yield* encode(Pending)({ state, verifier, startedAt });
  yield* secrets.set({ key: pendingKey, value });
  const url = new URL("/api/auth/android/start", input.origin);
  url.searchParams.set("state", state);
  url.searchParams.set("challenge", challenge);
  yield* input.open(url.href);
});

const parseUrl = Option.liftThrowable((text: string) => new URL(text));

const ReturnQuery = Schema.Struct({
  state: Schema.String,
  code: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
});

/** Reads a sign-in return link. Other links, including other hosts, are not returns. */
export const readReturn = (input: { readonly origin: string; readonly url: string }) =>
  Option.all({ url: parseUrl(input.url), origin: parseUrl(input.origin) }).pipe(
    Option.filter(({ url, origin }) => url.origin === origin.origin && url.pathname === returnPath),
    Option.flatMap(({ url }) =>
      Schema.decodeUnknownOption(ReturnQuery)(Rec.fromEntries(url.searchParams)),
    ),
  );

const reject = (reason: HandoffRejected["reason"]) => HandoffRejected.make({ reason });

const takePending = Effect.fn("namko.android.takePending")(function* (state: string) {
  const secrets = yield* SecretStore;
  const stored = yield* secrets.get(pendingKey);
  const pending = Option.flatMap(stored, Schema.decodeUnknownOption(Pending));
  if (Option.isNone(pending)) return yield* reject("expired");
  // A link the app did not start leaves the real attempt in place.
  if (!sameState({ left: state, right: pending.value.state }))
    return yield* reject("state_mismatch");
  yield* secrets.remove(pendingKey);
  const now = yield* Clock.currentTimeMillis;
  if (now - pending.value.startedAt > pendingTtlMillis) return yield* reject("expired");
  return pending.value;
});

/**
 * Completes sign-in from the App Link: checks the state, exchanges the code with the verifier
 * and stores the bearer session. The pending attempt is used at most once.
 */
export const completeAndroidSignIn = Effect.fn("namko.android.completeSignIn")(function* (input: {
  readonly config: ApiConfig;
  readonly query: typeof ReturnQuery.Type;
}) {
  const pending = yield* takePending(input.query.state);
  const code = Option.fromNullishOr(input.query.code);
  if (Option.isNone(code)) return yield* reject("provider_error");
  const reply = yield* send(
    input.config,
    json({
      method: "POST",
      path: "/api/auth/android/exchange",
      body: { code: code.value, verifier: pending.verifier },
    }),
  );
  if (reply.status !== 200) return yield* reject("exchange_failed");
  const session = yield* decodeReply(Schema.decodeUnknownEffect(TokenReply))(reply);
  const value = yield* encode(StoredSession)(session);
  const secrets = yield* SecretStore;
  yield* secrets.set({ key: sessionKey, value });
});

/** The signed-in session's bearer token, unless none is stored or it has expired. */
export const androidSession = Effect.gen(function* () {
  const secrets = yield* SecretStore;
  const stored = yield* secrets.get(sessionKey);
  const now = yield* Clock.currentTimeMillis;
  return Option.flatMap(stored, Schema.decodeUnknownOption(StoredSession)).pipe(
    Option.filter((session) =>
      DateTime.make(session.expiresAt).pipe(
        Option.exists((expiresAt) => DateTime.toEpochMillis(expiresAt) > now),
      ),
    ),
    Option.map((session) => session.token),
  );
});

/** Headers for Namko's API on Android. Empty before sign-in. */
export const androidAuthHeaders = androidSession.pipe(
  Effect.map(
    Option.match({
      onNone: (): Readonly<Record<string, string>> => ({}),
      onSome: (token) => ({ authorization: `Bearer ${token}` }),
    }),
  ),
);

/** Forgets the stored session, for example after the server confirms it is gone. */
const forgetAndroidSession = Effect.gen(function* () {
  const secrets = yield* SecretStore;
  yield* secrets.remove(sessionKey);
});

/**
 * Signs out on this device. The server revokes only this app's session. The local token is
 * removed even when the server cannot be reached.
 */
export const signOutAndroid = Effect.fn("namko.android.signOut")(function* (config: ApiConfig) {
  const token = yield* androidSession;
  if (Option.isSome(token)) {
    const request = json({ method: "POST", path: "/api/auth/sign-out", body: {} }).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${token.value}`),
    );
    yield* send(config, request).pipe(Effect.timeout(15_000), Effect.ignore);
  }
  yield* forgetAndroidSession;
});

// The bearer token goes only to Namko's own API, never to another host, scheme or port.
const authorization = "authorization";
const isNamkoApi = (input: { readonly origin: string; readonly url: string }) =>
  Option.all({ url: parseUrl(input.url), origin: parseUrl(input.origin) }).pipe(
    Option.exists(
      ({ url, origin }) =>
        url.origin === origin.origin &&
        url.username === "" &&
        url.password === "" &&
        Str.startsWith("/api/")(url.pathname),
    ),
  );

/**
 * Adds the stored bearer token to requests for `origin`'s `/api/` routes. Android only: web
 * and PWA requests carry Better Auth's cookie instead.
 */
export const androidBearerHttp = (origin: string) =>
  Layer.effect(HttpClient.HttpClient)(
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const secrets = yield* SecretStore;
      const headers = androidAuthHeaders.pipe(
        Effect.provideService(SecretStore, secrets),
        Effect.orElseSucceed((): Readonly<Record<string, string>> => ({})),
      );
      return client.pipe(
        HttpClient.mapRequestEffect((request) =>
          isNamkoApi({ origin, url: request.url })
            ? headers.pipe(Effect.map((values) => HttpClientRequest.setHeaders(request, values)))
            : Effect.succeed(request),
        ),
        HttpClient.tap((response) => {
          const sent = response.request.headers[authorization];
          if (
            response.status !== 401 ||
            sent === undefined ||
            !isNamkoApi({ origin, url: response.request.url })
          )
            return Effect.void;
          return headers.pipe(
            Effect.flatMap((current) =>
              forgetAndroidSession.pipe(
                Effect.when(Effect.succeed(current[authorization] === sent)),
              ),
            ),
            Effect.provideService(SecretStore, secrets),
            Effect.ignore,
          );
        }),
      );
    }),
  );
