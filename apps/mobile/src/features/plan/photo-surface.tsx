import * as Arr from "effect/Array";
import { useEffect, useState } from "react";
import { Animated, Easing, Image, Platform, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { CameraMark, Icon } from "../../ui/art";
import { useReducedMotion } from "../../ui/use-reduced-motion";
import type { Photo } from "./photo";
import { usePhotoCounter } from "./photo-counter";
import {
  type LoadingDot,
  loadingMetrics,
  loadingMotion,
  type PhotoProgressState,
  type PhotoSurfaceView,
  type PlaceholderPresentation,
  photoPlaceholder,
  photoPlaceholderTone,
  photoSurfaceView,
  storedPhotoId,
} from "./photo-placeholder";
import { DraftPicture, PhotoProgress } from "./photo-progress";
import { useStoredPhoto } from "./use-stored-photo";

/** Keep status marks above the 44px counter and its 8px bottom inset. */
const counterSpace = { paddingBottom: 52 };

const nativeDriver = Platform.OS !== "web";

function useLoadingPhase(reduced: boolean) {
  const [phase] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) return;
    phase.setValue(0);
    const loop = Animated.loop(
      Animated.timing(phase, {
        toValue: 1,
        duration: loadingMotion.duration,
        easing: Easing.linear,
        useNativeDriver: nativeDriver,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, reduced]);
  return phase;
}

function LoadingDotView({
  dot,
  phase,
  reduced,
  size,
}: {
  readonly dot: LoadingDot;
  readonly phase: Animated.Value;
  readonly reduced: boolean;
  readonly size: number;
}) {
  const opacity = reduced
    ? dot.stillOpacity
    : phase.interpolate({
        inputRange: [...dot.inputRange],
        outputRange: [...dot.outputRange],
      });
  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: photoPlaceholderTone.loading,
        opacity,
      }}
    />
  );
}

function LoadingDots({ compact }: { readonly compact: boolean }) {
  const reduced = useReducedMotion();
  const phase = useLoadingPhase(reduced);
  const { dot, gap } = loadingMetrics(compact);
  return (
    <View
      accessible={false}
      pointerEvents="none"
      className="flex-row items-center justify-center"
      style={{ gap }}
    >
      {Arr.map(loadingMotion.dots, (spec, index) => (
        <LoadingDotView key={String(index)} dot={spec} phase={phase} reduced={reduced} size={dot} />
      ))}
    </View>
  );
}

const bowlLine = "#969e9b";
/** A recipe without a photo: a gray bowl outline. */
function BowlMark({ size }: { readonly size: number }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      stroke={bowlLine}
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      accessible={false}
    >
      <Path d="M5 18h38c-1 10-7 17-19 17S6 28 5 18Z M17 39h14" />
    </Svg>
  );
}

function PlaceholderMark({ state }: { readonly state: PlaceholderPresentation }) {
  if (state.indicator === "loading") return <LoadingDots compact={state.compact} />;
  if (state.indicator === "unavailable")
    return <Icon name="cloud" size={state.iconSize} color={photoPlaceholderTone.unavailable} />;
  return <CameraMark size={state.iconSize} />;
}

function Placeholder({ state }: { readonly state: PlaceholderPresentation }) {
  return (
    <View
      accessible
      style={usePhotoCounter() ? counterSpace : undefined}
      accessibilityLabel={state.label}
      accessibilityState={{ busy: state.busy }}
      className="size-full items-center justify-center gap-1 bg-soft px-1"
    >
      <PlaceholderMark state={state} />
      {state.caption !== undefined && (
        <Text className="text-center text-sm text-muted">{state.caption}</Text>
      )}
    </View>
  );
}

function Picture(props: {
  readonly uri: string;
  readonly label: string | undefined;
  readonly compact: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (failed === true)
    return (
      <Placeholder state={photoPlaceholder({ kind: "unavailable", compact: props.compact })} />
    );
  return (
    <Image
      accessible={props.label !== undefined}
      accessibilityLabel={props.label}
      className="size-full"
      source={{ uri: props.uri }}
      onError={() => setFailed(true)}
    />
  );
}

export function StaticSurface({
  view,
  label,
  dish,
}: {
  readonly dish: boolean;
  readonly view: Exclude<PhotoSurfaceView, { readonly kind: "progress" | "draft" }>;
  readonly label: string | undefined;
}) {
  const counter = usePhotoCounter();
  if (view.kind === "ready")
    return <Picture key={view.uri} uri={view.uri} label={label} compact={view.compact} />;
  if (view.kind === "slot") return <View className="size-full bg-placeholder" />;
  if (dish && view.state.indicator === "camera")
    return (
      <View
        accessible
        style={counter ? counterSpace : undefined}
        accessibilityLabel={view.state.label}
        className="size-full items-center justify-center bg-dish"
      >
        <BowlMark size={counter ? 34 : 60} />
      </View>
    );
  return <Placeholder state={view.state} />;
}

/** Fills the caller's frame. Only an absent id represents an empty slot. */
export function PhotoSurface(props: {
  readonly id: string;
  readonly label?: string;
  readonly compact?: boolean;
  readonly hold?: boolean;
  readonly rowSlot?: boolean;
  readonly dish?: boolean;
  readonly photo?: Photo | undefined;
  readonly progress?: PhotoProgressState;
}) {
  const source = useStoredPhoto(storedPhotoId(props));
  const counter = usePhotoCounter();
  const view = photoSurfaceView({ ...props, source, compact: counter || props.compact });
  if (view.kind === "progress")
    return (
      <View className="size-full bg-soft" style={counter ? counterSpace : undefined}>
        <PhotoProgress compact={view.compact} label={view.label} generating={view.generating} />
      </View>
    );
  if (view.kind === "draft") return <DraftPicture photo={view.photo} />;
  return <StaticSurface view={view} label={props.label} dish={props.dish ?? false} />;
}
