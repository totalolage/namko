import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Alert, Platform } from "react-native";
import { t } from "../../locale";
import { beginAndroidSignIn, signOutAndroid } from "./android-handoff";
import type { ApiConfig } from "./api";
import { host } from "./app-session";
import * as Browser from "./auth";
import { signOutWithConsent } from "./confirm-sign-out";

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

function confirm(message: string) {
  if (Platform.OS === "web")
    return Effect.try({
      try: () => globalThis.confirm(message),
      catch: () => false,
    }).pipe(Effect.orElseSucceed(() => false));
  return Effect.callback<boolean>((resume) => {
    const cancel = () => resume(Effect.succeed(false));
    Alert.alert(
      t("Odhlásit se?", "Вийти?"),
      message,
      [
        { text: t("Zrušit", "Скасувати"), style: "cancel", onPress: cancel },
        {
          text: t("Odhlásit se", "Вийти"),
          style: "destructive",
          onPress: () => resume(Effect.succeed(true)),
        },
      ],
      { cancelable: true, onDismiss: cancel },
    );
  });
}

export const confirmSignOut = (config: ApiConfig) =>
  signOutWithConsent({ host, config, android: Platform.OS === "android", confirm });
