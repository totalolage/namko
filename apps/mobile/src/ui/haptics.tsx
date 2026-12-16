import * as Effect from "effect/Effect";
import { useEffect, useState } from "react";
import { NativeModules, Platform } from "react-native";
import { fork } from "../runtime/request-intent";

interface Haptics {
  readonly rumble: (duration: number) => void;
  readonly cancel: () => void;
  readonly tick: () => void;
  readonly confirm: () => void;
}

// Browsers lack amplitude control. Use separated pulses instead of a sustained buzz.
function vibrate(pattern: number | number[]) {
  const navigator = Reflect.get(globalThis, "navigator");
  const pulse: ((value: number | number[]) => boolean) | undefined = Reflect.get(
    navigator,
    "vibrate",
  );
  pulse?.call(navigator, pattern);
}

const web: Haptics = {
  rumble: (duration) => {
    const gap = Math.floor(duration / 4) - 5;
    vibrate([3, gap, 4, gap, 5, gap, 6]);
  },
  cancel: () => vibrate(0),
  tick: () => vibrate(10),
  confirm: () => vibrate([9, 55, 16]),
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

function withFeedback(cue: "tick" | "confirm") {
  return (action: () => void) => () => {
    fork(feedback((driver) => driver[cue]()));
    action();
  };
}
export const tactile = withFeedback("tick");
export const confirmTrip = withFeedback("confirm");

const settle = 170;
const pause = 35;

function stopRumble() {
  fork(feedback((driver) => driver.cancel()));
}

function holdPreview() {
  let stop: (() => void) | undefined;
  function cancel() {
    stop?.();
    stop = undefined;
  }
  function start(threshold: number) {
    cancel();
    const rumble = feedback((driver) => {
      driver.rumble(threshold - settle - pause);
      stop = stopRumble;
    });
    stop = fork(Effect.sleep(settle).pipe(Effect.andThen(rumble)));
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
