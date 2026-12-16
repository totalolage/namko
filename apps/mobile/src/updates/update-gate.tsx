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
  optionalAction,
  progressPercent,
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
  readonly expoProgress: number | undefined;
}

type UpdateSurface = Omit<SurfaceProps, "children">;

function Button({
  label,
  onPress,
  secondary = false,
  disabled = false,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly secondary?: boolean;
  readonly disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      className={
        secondary
          ? "min-h-12 justify-center rounded-full bg-sage px-4 py-3"
          : "min-h-12 justify-center rounded-full bg-tomato px-4 py-3"
      }
      onPress={onPress}
    >
      <Text
        className={
          secondary ? "text-center font-bold text-leaf" : "text-center font-bold text-cream"
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}

function FallbackLink({ snapshot, session }: UpdateSurface) {
  if (snapshot.fallbackUrl === undefined) return null;
  return (
    <Pressable
      accessibilityRole="link"
      className="min-h-12 justify-center px-2"
      onPress={session.openFallback}
    >
      <Text className="text-center text-leaf underline">{updateCopy.browser()}</Text>
    </Pressable>
  );
}

function foregroundProgress({ snapshot, expoProgress }: UpdateSurface) {
  return snapshot.activity.kind === "downloading" ? snapshot.activity.fraction : expoProgress;
}

function UpdateProgress({ fraction }: { readonly fraction: number }) {
  const percent = progressPercent(fraction);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={updateCopy.downloading()}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      className="h-2 w-full overflow-hidden rounded-full bg-track"
    >
      <View className="h-full rounded-full bg-progress" style={{ width: `${percent}%` }} />
    </View>
  );
}

function UpdateStatus({
  fraction,
  message,
}: {
  readonly fraction: number | undefined;
  readonly message: string | undefined;
}) {
  if (fraction !== undefined) {
    return (
      <View className="w-full gap-2">
        <Text className="text-center text-leaf">
          {activityMessage({ kind: "downloading", fraction })}
        </Text>
        <UpdateProgress fraction={fraction} />
      </View>
    );
  }
  if (message === undefined) return null;
  return (
    <Text accessibilityLiveRegion="polite" className="text-center text-leaf">
      {message}
    </Text>
  );
}

function RequiredUpdateScreen(props: UpdateSurface) {
  const { snapshot, session } = props;
  const requirement = snapshot.requirement;
  if (requirement === undefined) return null;
  const fraction = foregroundProgress(props);
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-cream px-6">
      <Text accessibilityRole="header" className="text-center text-2xl font-black text-tomato">
        {requiredTitle(requirement)}
      </Text>
      <Text className="text-center text-leaf">{updateCopy.keptWork()}</Text>
      <UpdateStatus fraction={fraction} message={activityMessage(snapshot.activity)} />
      {fraction === undefined && actionsEnabled(snapshot.activity) && (
        <View className="items-center gap-2">
          <Button label={requiredAction(snapshot.activity)} onPress={session.accept} />
          <FallbackLink {...props} />
        </View>
      )}
    </View>
  );
}

function UpdatingScreen(props: UpdateSurface) {
  return (
    <View className="flex-1 items-center justify-center gap-3 bg-cream px-6">
      <Text className="text-5xl font-black italic text-tomato">{t("Ňamko", "Нямко")}</Text>
      <UpdateStatus
        fraction={foregroundProgress(props)}
        message={activityMessage(props.snapshot.activity) ?? updateCopy.updating()}
      />
    </View>
  );
}

const hiddenPrompt = {
  style: { opacity: 0 },
  pointerEvents: "none",
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

function UpdateBanner(props: UpdateSurface) {
  const { snapshot, session } = props;
  const { activity, backgroundProgress, prompt } = snapshot;
  const fraction = foregroundProgress(props);
  const background =
    activity.kind === "idle" && fraction === undefined ? backgroundProgress : undefined;
  const displayedPrompt =
    background === undefined ? prompt : { ...background.offer, kind: "native-release" as const };
  if (displayedPrompt === undefined && fraction === undefined) return null;
  const showActions =
    displayedPrompt !== undefined && fraction === undefined && actionsEnabled(activity);
  const downloading = background !== undefined;
  return (
    <View className="bg-cream px-3 py-2">
      <View>
        {/* Reserve the exact prompt height even when translated labels wrap. */}
        <View
          className="min-h-12 flex-row items-center justify-center gap-2"
          {...(downloading && hiddenPrompt)}
        >
          <View className={fraction === undefined ? "shrink" : "flex-1"}>
            <UpdateStatus
              fraction={fraction}
              message={
                activityMessage(activity) ?? (displayedPrompt && bannerMessage(displayedPrompt))
              }
            />
          </View>
          {showActions && (
            <View className="max-w-[65%] flex-row flex-wrap justify-center gap-2">
              <Button
                disabled={downloading}
                label={updateCopy.later()}
                onPress={session.dismiss}
                secondary
              />
              <Button
                disabled={downloading}
                label={optionalAction({ activity, downloadRequired: snapshot.downloadRequired })}
                onPress={session.accept}
              />
            </View>
          )}
        </View>
        {background !== undefined && (
          <View className="absolute inset-0 justify-center">
            <UpdateProgress fraction={background.fraction} />
          </View>
        )}
      </View>
      {showActions && <FallbackLink {...props} />}
    </View>
  );
}

const surfaces = {
  required: (props) => <RequiredUpdateScreen {...props} />,
  updating: (props) => <UpdatingScreen {...props} />,
  checking: () => null,
  restoring: () => null,
  ready: (props) => (
    <View className="flex-1">
      <UpdateBanner {...props} />
      {props.children}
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
  const { restartCount, isDownloading, downloadProgress } = Updates.useUpdates();
  const expoProgress = isDownloading ? downloadProgress : undefined;
  const [session] = useState(
    () => new UpdateSession(updateEnvironment({ origin, fork, restartCount })),
  );
  useEffect(() => session.start(), [session]);
  const snapshot = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const settled = snapshot.gate !== "checking";
  useEffect(() => {
    if (settled) SplashScreen.hide();
  }, [settled]);
  return surfaces[snapshot.gate]({ snapshot, session, children, expoProgress });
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
