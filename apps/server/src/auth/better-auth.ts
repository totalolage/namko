import { AuthDatabase } from "@namko/db";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { googleConfig } from "./google";
import { Identity, type Viewer } from "./identity";

/** Better Auth over the household database. */
export const makeAuth = (setup: {
  readonly options: BetterAuthOptions;
  readonly database: AuthDatabase["Service"];
}) =>
  betterAuth({
    ...setup.options,
    database: drizzleAdapter(setup.database.db, { provider: "pg", schema: setup.database.schema }),
  });

type Auth = ReturnType<typeof makeAuth>;
type Session = Awaited<ReturnType<Auth["api"]["getSession"]>>;

// Only a provider-verified email counts as signed in.
const viewerOf = (session: Session): Option.Option<Viewer> =>
  session?.user.emailVerified === true
    ? Option.some({
        userId: session.user.id,
        email: Str.toLowerCase(session.user.email),
        name: session.user.name,
      })
    : Option.none();

export const identityFor = (auth: Auth) => ({
  viewer: Effect.fn("Identity.viewer")(function* (headers: globalThis.Headers) {
    const session = yield* Effect.tryPromise({
      try: () => auth.api.getSession({ headers }),
      catch: () => Option.none<Viewer>(),
    }).pipe(Effect.orElseSucceed(() => null));
    return viewerOf(session);
  }),
});

const authRoute = (auth: Auth) =>
  HttpRouter.add(
    "*",
    "/api/auth/*",
    Effect.fn("Auth.handler")(function* (request: HttpServerRequest.HttpServerRequest) {
      const web = yield* HttpServerRequest.toWeb(request).pipe(Effect.orDie);
      const response = yield* Effect.promise(() => auth.handler(web));
      return HttpServerResponse.fromWeb(response);
    }),
  );

/** Identity and /api/auth routes from Better Auth with Google sign-in. */
export const betterAuthLayer = Effect.gen(function* () {
  const options = yield* googleConfig;
  const database = yield* AuthDatabase;
  const auth = makeAuth({ options: options(), database });
  return authRoute(auth).pipe(Layer.merge(Layer.succeed(Identity, identityFor(auth))));
}).pipe(Layer.unwrap);
