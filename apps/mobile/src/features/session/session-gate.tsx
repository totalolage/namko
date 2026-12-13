import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Linking from "expo-linking";
import { type ReactNode, useEffect } from "react";
import { Platform } from "react-native";
import { fork } from "../../runtime/request-intent";
import { Access } from "./access";
import { completeAndroidSignIn, readReturn } from "./android-handoff";
import { api, host } from "./app-session";
import { gate } from "./gate";
import { startSession, useSession } from "./hooks";

function useSignInReturn() {
  const url = Linking.useURL();
  useEffect(() => {
    if (Platform.OS !== "android" || api.origin === "" || url === null) return;
    const query = readReturn({ origin: api.origin, url });
    if (Option.isNone(query)) return;
    return fork(
      completeAndroidSignIn({ config: api, query: query.value }).pipe(
        Effect.andThen(host.retry),
        Effect.ignore,
      ),
    );
  }, [url]);
}

/** Withholds every household screen until the membership is active and synced once. */
export function SessionGate({ children }: { readonly children: ReactNode }) {
  useEffect(startSession, []);
  useSignInReturn();
  const current = gate(useSession().client);
  return current.screen === "ready" ? children : <Access gate={current} />;
}
