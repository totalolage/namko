import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Platform } from "react-native";
import { beginAndroidSignIn, signOutAndroid } from "./android-handoff";
import type { ApiConfig } from "./api";
import { host } from "./app-session";
import * as Browser from "./auth";

export const signIn = Effect.fn("session.signIn")(function* (
  config: ApiConfig,
  open: (url: string) => void,
) {
  if (Platform.OS !== "android") {
    const location = Reflect.get(globalThis, "location");
    const page = Schema.Struct({ pathname: Schema.String });
    return yield* Browser.signIn(config, open, Schema.is(page)(location) ? location.pathname : "/");
  }
  yield* beginAndroidSignIn({
    origin: config.origin,
    open: (url) => Effect.sync(() => open(url)),
  });
});

export const signOut = Effect.fn("session.signOut")(function* (config: ApiConfig) {
  if (Platform.OS !== "android") yield* Browser.signOut(config);
  else yield* signOutAndroid(config);
  yield* host.logout;
});
