import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Linking from "expo-linking";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { fork } from "../../runtime/request-intent";
import { JS_API_VERSION, upgradeStore } from "../../updates";
import { destination } from "../linking/destination";
import { Access } from "./access";
import { completeAndroidSignIn, readReturn } from "./android-handoff";
import { api, host } from "./app-session";
import { gate } from "./gate";
import { startSession, useSession } from "./hooks";
import { PendingSection } from "./pending-section";

function useSignInReturn() {
  const [pending, setPending] = useState<ReturnType<typeof destination>>("/");
  const url = Linking.useURL();
  useEffect(() => {
    if (Platform.OS !== "android" || api.origin === "" || url === null) return;
    const query = readReturn({ origin: api.origin, url });
    if (Option.isNone(query)) {
      setPending(destination({ url, origin: api.origin }));
      return;
    }
    return fork(
      completeAndroidSignIn({ config: api, query: query.value }).pipe(
        Effect.andThen(host.retry),
        Effect.ignore,
      ),
    );
  }, [url]);
  return pending;
}

/** Withholds every household screen until the membership is active and synced once. */
export function SessionGate({ children }: { readonly children: ReactNode }) {
  useEffect(startSession, []);
  const pending = useSignInReturn();
  const client = useSession().client;
  const upgradeRequired = useSyncExternalStore(
    upgradeStore.subscribe,
    upgradeStore.get,
    upgradeStore.get,
  );
  useEffect(() => {
    if (client.status !== "incompatible") return;
    upgradeStore.report({
      minSupportedVersionCode: 1,
      minSupportedJsApiVersion: JS_API_VERSION + 1,
    });
  }, [client.status]);
  const current = upgradeRequired !== undefined ? ({ screen: "upgrade" } as const) : gate(client);
  return current.screen === "ready" ? (
    <PendingSection.Provider value={pending}>{children}</PendingSection.Provider>
  ) : (
    <Access gate={current} />
  );
}
