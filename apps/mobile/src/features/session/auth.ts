import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { destination } from "../linking/destination";
import { type ApiConfig, decodeReply, json, send, Unexpected } from "./api";

const Redirect = Schema.Struct({ url: Schema.String });

/**
 * Starts Google sign-in through Better Auth and hands the provider URL to `open`.
 * The callback returns to the installed app's scope.
 */
export const signIn = Effect.fn("namko.auth.signIn")(function* (
  config: ApiConfig,
  open: (url: string) => void,
  pathname = "/",
) {
  const section = destination({ url: pathname, origin: config.origin });
  const reply = yield* send(
    config,
    json({
      method: "POST",
      path: "/api/auth/sign-in/social",
      body: { provider: "google", callbackURL: section === "/" ? "/app" : `/app${section}` },
    }),
  );
  const { url } = yield* decodeReply(Schema.decodeUnknownEffect(Redirect))(reply);
  yield* Effect.sync(() => open(url));
});

/** Ends the session. Local household data stays hidden until the same membership signs in. */
export const signOut = Effect.fn("namko.auth.signOut")(function* (config: ApiConfig) {
  const { status } = yield* send(
    config,
    json({ method: "POST", path: "/api/auth/sign-out", body: {} }),
  );
  if (status < 200 || status >= 300) return yield* Unexpected.make({ status });
});
