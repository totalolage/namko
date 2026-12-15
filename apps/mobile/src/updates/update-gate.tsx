import { SplashScreen } from "expo-router";
import * as Updates from "expo-updates";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { t } from "../locale";
import type { LaunchGate } from "./launch-update";
import { apiOrigin, updateEnvironment } from "./native-environment";
import {
  actionsEnabled,
  activityMessage,
  bannerMessage,
  requiredAction,
  requiredTitle,
  updateCopy,
} from "./update-copy";
import { type ForkEffect, UpdateSession, type UpdateSnapshot } from "./update-session";

// The splash stays up while the cold-start check runs. The gate hides it once settled.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

interface SurfaceProps {
  readonly snapshot: UpdateSnapshot;
  readonly session: UpdateSession;
  readonly children: ReactNode;
}

function Button({ label, onPress }: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      className="rounded-full bg-tomato px-6 py-3"
      onPress={onPress}
    >
      <Text className="text-center text-lg font-bold text-cream">{label}</Text>
    </Pressable>
  );
}

function FallbackLink({ snapshot, session }: Omit<SurfaceProps, "children">) {
  if (snapshot.fallbackUrl === undefined) return null;
  return (
    <Pressable accessibilityRole="link" onPress={session.openFallback}>
      <Text className="text-center text-leaf underline">{updateCopy.browser()}</Text>
    </Pressable>
  );
}

function RequiredUpdateScreen({ snapshot, session }: Omit<SurfaceProps, "children">) {
  const requirement = snapshot.requirement;
  if (requirement === undefined) return null;
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-cream px-6">
      <Text accessibilityRole="header" className="text-center text-2xl font-black text-tomato">
        {requiredTitle(requirement)}
      </Text>
      <Text className="text-center text-leaf">{updateCopy.keptWork()}</Text>
      <Text accessibilityLiveRegion="polite" className="text-center text-leaf">
        {activityMessage(snapshot.activity)}
      </Text>
      {actionsEnabled(snapshot.activity) && (
        <Button label={requiredAction(snapshot.activity)} onPress={session.accept} />
      )}
      <FallbackLink session={session} snapshot={snapshot} />
    </View>
  );
}

function UpdatingScreen({ snapshot }: Omit<SurfaceProps, "children">) {
  return (
    <View className="flex-1 items-center justify-center gap-3 bg-cream px-6">
      <Text className="text-5xl font-black italic text-tomato">{t("Ňamko", "Нямко")}</Text>
      <Text accessibilityLiveRegion="polite" className="text-center text-lg text-leaf">
        {activityMessage(snapshot.activity) ?? updateCopy.updating()}
      </Text>
    </View>
  );
}

function UpdateBanner({ snapshot, session }: Omit<SurfaceProps, "children">) {
  const prompt = snapshot.prompt;
  if (prompt === undefined) return null;
  return (
    <View className="absolute inset-x-3 bottom-6 gap-2 rounded-2xl bg-leaf p-4">
      <Text className="text-cream">
        {activityMessage(snapshot.activity) ?? bannerMessage(prompt)}
      </Text>
      <View className="flex-row items-center justify-end gap-4">
        <Pressable accessibilityRole="button" onPress={session.dismiss}>
          <Text className="text-cream">{updateCopy.later()}</Text>
        </Pressable>
        <FallbackLink session={session} snapshot={snapshot} />
        {actionsEnabled(snapshot.activity) && (
          <Button label={updateCopy.install()} onPress={session.accept} />
        )}
      </View>
    </View>
  );
}

const surfaces = {
  required: (props) => <RequiredUpdateScreen session={props.session} snapshot={props.snapshot} />,
  updating: (props) => <UpdatingScreen session={props.session} snapshot={props.snapshot} />,
  checking: () => null,
  restoring: () => null,
  ready: (props) => (
    <View className="flex-1">
      {props.children}
      <UpdateBanner session={props.session} snapshot={props.snapshot} />
    </View>
  ),
} satisfies Record<LaunchGate, (props: SurfaceProps) => ReactNode>;

function SessionGate({
  children,
  fork,
  origin,
}: {
  readonly children: ReactNode;
  readonly fork: ForkEffect;
  readonly origin: string;
}) {
  const { restartCount } = Updates.useUpdates();
  const [session] = useState(
    () => new UpdateSession(updateEnvironment({ origin, fork, restartCount })),
  );
  useEffect(() => session.start(), [session]);
  const snapshot = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const settled = snapshot.gate !== "checking";
  useEffect(() => {
    if (settled) SplashScreen.hide();
  }, [settled]);
  return surfaces[snapshot.gate]({ snapshot, session, children });
}

function HideSplash({ children }: { readonly children: ReactNode }) {
  useEffect(() => SplashScreen.hide(), []);
  return children;
}

/**
 * Wraps the app's routes. Holds the splash for the cold-start OTA check,
 * blocks on a required upgrade, shows the optional update banner and runs
 * installs. `fork` runs an effect in the app runtime and returns its interrupt.
 * Without a configured HTTPS origin it renders the app unchanged.
 */
export function UpdateGate({
  children,
  fork,
}: {
  readonly children: ReactNode;
  readonly fork: ForkEffect;
}) {
  if (apiOrigin === undefined) return <HideSplash>{children}</HideSplash>;
  return (
    <SessionGate fork={fork} origin={apiOrigin}>
      {children}
    </SessionGate>
  );
}
