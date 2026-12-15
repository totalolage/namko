import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import { createAuthEndpoint, getSessionFromCtx } from "better-auth/api";
import { generateIdTokenNonce, generateState, getOAuthCallbackPath } from "better-auth/oauth2";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { requestLocale } from "../../../../packages/core/src/locale";
import {
  type AppReturn,
  appLinkUrl,
  codeIdentifier,
  codeTtlSeconds,
  ExchangeBody,
  errorReply,
  exchangePath,
  FinishQuery,
  finishPath,
  handoffCrypto,
  intentUrl,
  PendingCode,
  PendingStart,
  randomOpaque,
  redirect,
  returnPage,
  StartQuery,
  s256,
  sameSecret,
  signSessionToken,
  startIdentifier,
  startPath,
  startTtlSeconds,
  tokenReply,
} from "./android-protocol";

const handoffCookie = "android_handoff";
/** Better Auth or its database rejected a call. The client sees a 500. */
class HandoffStoreError extends Schema.TaggedError<
  HandoffStoreError,
  { readonly brand: unique symbol }
>()("HandoffStoreError", {}) {}

const foreign = <A>(call: () => Promise<A>) =>
  Effect.tryPromise({ try: call, catch: () => HandoffStoreError.make() });

// Providers may build their authorization URL synchronously.
const awaited = <A>(value: A | Promise<A>) =>
  value instanceof Promise ? foreign(() => value) : Effect.succeed(value);

const expiresIn = (seconds: number) =>
  DateTime.now.pipe(Effect.map((now) => now.pipe(DateTime.add({ seconds }), DateTime.toDateUtc)));

const live = (record: { readonly expiresAt: Date; readonly value: string } | null) =>
  DateTime.now.pipe(
    Effect.map((now) =>
      Option.fromNullishOr(record).pipe(
        Option.filter((found) => found.expiresAt.getTime() > DateTime.toEpochMillis(now)),
        Option.map((found) => found.value),
      ),
    ),
  );

const fail = (status: number, error: string) => Effect.succeed(errorReply({ status, error }));

/**
 * GET /android/start?state&challenge. The app opens this in the browser. It binds the browser
 * with a signed cookie and starts Google sign-in with Better Auth's own OAuth state.
 */
const startFlow = Effect.fn("android.start")(function* (c: GenericEndpointContext) {
  const query = Schema.decodeUnknownOption(StartQuery)(c.query);
  const provider = Arr.findFirst(c.context.socialProviders, (found) => found.id === "google");
  if (Option.isNone(query)) return yield* fail(400, "invalid_request");
  if (Option.isNone(provider)) return yield* fail(404, "provider_not_found");
  const id = yield* randomOpaque;
  const value = yield* Schema.encodeEffect(PendingStart)(query.value).pipe(Effect.orDie);
  const expiresAt = yield* expiresIn(startTtlSeconds);
  yield* foreign(() =>
    c.context.internalAdapter.createVerificationValue({
      identifier: startIdentifier(id),
      value,
      expiresAt,
    }),
  );
  const cookie = c.context.createAuthCookie(handoffCookie, { maxAge: startTtlSeconds });
  yield* foreign(() => c.setSignedCookie(cookie.name, id, c.context.secret, cookie.attributes));
  const finish = `${c.context.baseURL}${finishPath}`;
  const idTokenNonce = generateIdTokenNonce(provider.value);
  const oauth = yield* foreign(() =>
    generateState(
      { ...c, body: { callbackURL: finish, errorCallbackURL: finish } },
      { idTokenNonce },
    ),
  );
  const url = yield* awaited(
    provider.value.createAuthorizationURL({
      state: oauth.state,
      codeVerifier: oauth.codeVerifier,
      idTokenNonce,
      redirectURI: `${c.context.baseURL}${getOAuthCallbackPath(provider.value)}`,
    }),
  );
  return redirect(url.toString());
});

// Consumes the browser binding exactly once, whatever the outcome.
const takeStart = Effect.fn("android.takeStart")(function* (c: GenericEndpointContext) {
  const cookie = c.context.createAuthCookie(handoffCookie);
  const signed = yield* foreign(() => c.getSignedCookie(cookie.name, c.context.secret));
  c.setCookie(cookie.name, "", { ...cookie.attributes, maxAge: 0 });
  const id = Option.fromNullishOr(signed).pipe(Option.filter((found) => found !== false));
  if (Option.isNone(id)) return Option.none();
  const record = yield* foreign(() =>
    c.context.internalAdapter.consumeVerificationValue(startIdentifier(id.value)),
  );
  const value = yield* live(record);
  return Option.flatMap(value, Schema.decodeUnknownOption(PendingStart));
});

const issueCode = Effect.fn("android.issueCode")(function* (
  c: GenericEndpointContext,
  challenge: string,
) {
  const session = yield* foreign(() => getSessionFromCtx(c));
  if (session === null || !session.user.emailVerified) return Option.none();
  const code = yield* randomOpaque;
  const value = yield* Schema.encodeEffect(PendingCode)({
    userId: session.user.id,
    challenge,
  }).pipe(Effect.orDie);
  const expiresAt = yield* expiresIn(codeTtlSeconds);
  const hash = yield* s256(code);
  const identifier = codeIdentifier(hash);
  yield* foreign(() =>
    c.context.internalAdapter.createVerificationValue({ identifier, value, expiresAt }),
  );
  return Option.some(code);
});

const toApp = (c: GenericEndpointContext, packageName: string, result: AppReturn) =>
  returnPage({
    href: intentUrl({
      appLink: appLinkUrl({ origin: new URL(c.context.baseURL).origin, result }),
      packageName,
    }),
    success: result.kind === "code",
    locale: requestLocale({
      cookie: c.headers?.get("cookie") ?? "",
      languages: c.headers?.get("accept-language") ?? "",
    }),
  });

/**
 * GET /android/finish. Better Auth's Google callback lands here with the browser session.
 * It mints a short-lived code for the App Link. The browser keeps its own session.
 */
const finishFlow = Effect.fn("android.finish")(function* (
  c: GenericEndpointContext,
  packageName: string,
) {
  const pending = yield* takeStart(c);
  if (Option.isNone(pending)) return yield* fail(400, "handoff_expired");
  const { state, challenge } = pending.value;
  const error = Schema.decodeUnknownOption(FinishQuery)(c.query).pipe(
    Option.flatMap((query) => Option.fromNullishOr(query.error)),
  );
  if (Option.isSome(error))
    return toApp(c, packageName, { kind: "error", state, error: error.value });
  const code = yield* issueCode(c, challenge);
  return Option.match(code, {
    onNone: () => toApp(c, packageName, { kind: "error", state, error: "unverified" }),
    onSome: (value) => toApp(c, packageName, { kind: "code", state, code: value }),
  });
});

const takeCode = Effect.fn("android.takeCode")(function* (c: GenericEndpointContext, code: string) {
  const hash = yield* s256(code);
  const identifier = codeIdentifier(hash);
  const record = yield* foreign(() =>
    c.context.internalAdapter.consumeVerificationValue(identifier),
  );
  const value = yield* live(record);
  return Option.flatMap(value, Schema.decodeUnknownOption(PendingCode));
});

/**
 * POST /android/exchange {code, verifier}. The app calls this without cookies and receives a
 * signed bearer token for a new session of its own.
 */
const exchangeFlow = Effect.fn("android.exchange")(function* (c: GenericEndpointContext) {
  const body = Schema.decodeUnknownOption(ExchangeBody)(c.body);
  if (Option.isNone(body)) return yield* fail(400, "invalid_request");
  const pending = yield* takeCode(c, body.value.code);
  if (Option.isNone(pending)) return yield* fail(400, "invalid_grant");
  const challenge = yield* s256(body.value.verifier);
  if (!sameSecret({ left: challenge, right: pending.value.challenge }))
    return yield* fail(400, "invalid_grant");
  const user = yield* foreign(() => c.context.internalAdapter.findUserById(pending.value.userId));
  if (user === null || !user.emailVerified) return yield* fail(400, "invalid_grant");
  const session = yield* foreign(() => c.context.internalAdapter.createSession(user.id));
  const token = yield* signSessionToken({ token: session.token, secret: c.context.secret });
  return tokenReply({ token, expiresAt: session.expiresAt.toISOString() });
});

/**
 * Android sign-in through the browser and a verified App Link. Pair it with
 * `bearer({ requireSignature: true })` so the returned token authenticates API requests.
 */
export const androidHandoff = (options: { readonly packageName: string }) => {
  // Better Auth endpoints are Promise callbacks. This runtime is their Effect boundary.
  const runtime = ManagedRuntime.make(handoffCrypto);
  const run = <E>(flow: Effect.Effect<Response, E, Layer.Success<typeof handoffCrypto>>) =>
    runtime.runPromise(
      flow.pipe(Effect.orElseSucceed(() => errorReply({ status: 500, error: "server_error" }))),
    );
  return {
    id: "namko-android-handoff",
    endpoints: {
      androidStart: createAuthEndpoint(startPath, { method: "GET" }, (c) => run(startFlow(c))),
      androidFinish: createAuthEndpoint(finishPath, { method: "GET" }, (c) =>
        run(finishFlow(c, options.packageName)),
      ),
      androidExchange: createAuthEndpoint(exchangePath, { method: "POST" }, (c) =>
        run(exchangeFlow(c)),
      ),
    },
  } satisfies BetterAuthPlugin;
};
