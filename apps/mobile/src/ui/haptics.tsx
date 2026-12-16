import * as Effect from "effect/Effect";
import { useEffect, useState } from "react";
import { NativeModules, Platform } from "react-native";
import { fork } from "../runtime/request-intent";
import { previewWindow, webCues } from "./haptic-cues";

interface Haptics {
  readonly rumble: (duration: number) => void;
  readonly cancel: () => void;
  readonly tick: () => void;
  readonly confirm: () => void;
}

function vibrate(pattern: number | readonly number[]) {
  const navigator = Reflect.get(globalThis, "navigator");
  const buzz: ((value: number | readonly number[]) => boolean) | undefined = Reflect.get(
    navigator,
    "vibrate",
  );
  buzz?.call(navigator, pattern);
}

const web: Haptics = {
  rumble: (duration) => vibrate(webCues.rumble(duration)),
  cancel: () => vibrate(0),
  tick: () => vibrate(webCues.tick),
  confirm: () => vibrate(webCues.confirm),
};

function feedback(play: (driver: Haptics) => void) {
  return Effect.try({
    try: () => {
      const driver: Haptics | undefined =
        Platform.OS === "web" ? web : Reflect.get(NativeModules, "NamkoHaptics");
      if (driver !== undefined) play(driver);
    },
    catch: () => "unavailable",
  }).pipe(Effect.ignore);
}

/** One faint tick, for gesture code that has no action to wrap. */
export function pulse() {
  fork(feedback((driver) => driver.tick()));
}

function withFeedback(cue: "tick" | "confirm") {
  return (action: () => void) => () => {
    fork(feedback((driver) => driver[cue]()));
    action();
  };
}
export const tactile = withFeedback("tick");
export const confirmTrip = withFeedback("confirm");

function stopRumble() {
  fork(feedback((driver) => driver.cancel()));
}

/** A faint preview that plays just before a hold completes. Starting again restarts it. */
export function holdPreview() {
  let stop: (() => void) | undefined;
  function cancel() {
    stop?.();
    stop = undefined;
  }
  function start(remaining: number) {
    cancel();
    const window = previewWindow(remaining);
    const rumble = feedback((driver) => {
      driver.rumble(window.duration);
      stop = stopRumble;
    });
    stop = fork(Effect.sleep(window.start).pipe(Effect.andThen(rumble)));
  }
  return { start, cancel };
}

/** Pressable owns recognition. A tap, scroll takeover or unmount interrupts the preview. */
export function useHoldFeedback({
  delayLongPress,
  onHold,
}: {
  readonly delayLongPress: number;
  readonly onHold: () => void;
}) {
  const [preview] = useState(holdPreview);
  useEffect(() => preview.cancel, [preview]);
  return {
    delayLongPress,
    onPressIn: () => preview.start(delayLongPress),
    onPressOut: preview.cancel,
    onLongPress: () => {
      preview.cancel();
      tactile(onHold)();
    },
  };
}
