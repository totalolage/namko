import * as Effect from "effect/Effect";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { fork } from "../../runtime/request-intent";
import { cn } from "../../ui/cn";
import { curves } from "../../ui/motion";
import { pageTitleClass, pageTitleType } from "../../ui/page-title";
import { useReducedMotion } from "../../ui/use-reduced-motion";
import { PhotoCounter } from "./photo-counter";
import { photoSurfaceView } from "./photo-placeholder";
import { StaticSurface } from "./photo-surface";
import {
  abandon,
  awaitLanding,
  decodeMillis,
  endProgress,
  type Flight,
  type Frames,
  flightDuration,
  landingMillis,
  photoFrame,
  rolesOf,
  titleFrame,
} from "./shared-photo";
import { flights, progress } from "./shared-photo-flight";

const current = () => flights.overlay();

/** Lands the waiting flight, or abandons it after `landingMillis`; reduced motion never flies. */
function useLanding(flight: Flight | undefined, reduced: boolean) {
  useEffect(() => {
    if (flight === undefined || flight.to !== undefined) return;
    if (reduced) return flights.finish();
    const stop = awaitLanding({ store: flights, flight, frame: requestAnimationFrame });
    const cancel = fork(
      Effect.sleep(`${landingMillis} millis`).pipe(Effect.map(abandon({ store: flights, flight }))),
    );
    return () => {
      cancel();
      stop();
    };
  }, [flight, reduced]);
}

/** Mount once near the root, above every screen; it draws the recipe photo and title in flight. */
export function SharedPhotoHost() {
  const flight = useSyncExternalStore(flights.subscribe, current, current);
  const pending = flight !== flights.flight();
  useEffect(() => {
    if (!pending || flight === undefined) return;
    return fork(
      Effect.sleep(`${decodeMillis} millis`).pipe(
        Effect.map(() => flights.prepared(flight, false)),
      ),
    );
  }, [pending, flight]);
  useLanding(pending ? undefined : flight, useReducedMotion());
  if (flight === undefined) return null;
  // Hold the source in place while the destination mounts and reports its bounds.
  const roles = rolesOf(flight) ?? { card: flight.from, hero: flight.from };
  return <Overlay flight={flight} card={roles.card} hero={roles.hero} />;
}

const easing = Easing.bezier(...curves.out);

function useFlightMotion(flight: Flight) {
  const ready = flight.to !== undefined;
  useLayoutEffect(() => {
    if (!ready) return;
    progress.set(
      withTiming(
        endProgress(flight.direction),
        { duration: flightDuration(flight.direction), easing },
        (done) => {
          if (done === true) scheduleOnRN(flights.finish);
        },
      ),
    );
  }, [ready, flight.direction]);
}

/** Blend the two placeholder layouts without loading the same photo twice. */
function FlightPhoto({ flight, counter }: { readonly flight: Flight; readonly counter: boolean }) {
  const source = flight.photo;
  const hero = photoSurfaceView({ source });
  const fade = useAnimatedStyle(() => ({ opacity: progress.get() }));
  if (source.kind === "ready")
    return (
      <Image
        className="size-full"
        source={{ uri: source.uri }}
        fadeDuration={0}
        onLoad={() => flights.prepared(flight, true)}
        onError={() => flights.prepared(flight, false)}
      />
    );
  const full = <StaticSurface view={hero} label={undefined} dish />;
  if (!counter || hero.kind !== "placeholder") return full;
  const card = photoSurfaceView({ source, compact: true });
  if (card.kind !== "placeholder") return full;
  return (
    <>
      <PhotoCounter value={true}>
        <StaticSurface view={card} label={undefined} dish />
      </PhotoCounter>
      <Animated.View style={[StyleSheet.absoluteFill, fade]}>{full}</Animated.View>
    </>
  );
}

function Overlay({
  flight,
  card,
  hero,
}: {
  readonly flight: Flight;
  readonly card: Frames;
  readonly hero: Frames;
}) {
  useFlightMotion(flight);
  const photo = useAnimatedStyle(() => photoFrame({ card, hero, p: progress.get() }));
  const label = useAnimatedStyle(() => titleFrame({ card, hero, role: "card", p: progress.get() }));
  const heading = useAnimatedStyle(() =>
    titleFrame({ card, hero, role: "hero", p: progress.get() }),
  );
  return (
    <View
      aria-hidden
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { opacity: flight === flights.flight() ? 1 : 0 }]}
    >
      <Animated.View testID="recipe-flight-photo" style={[styles.photo, photo]}>
        <FlightPhoto flight={flight} counter={card.counter === true} />
      </Animated.View>
      <Animated.View style={[styles.title, label]}>
        <Text className="text-base font-semibold text-ink" numberOfLines={2}>
          {flight.title}
        </Text>
      </Animated.View>
      <Animated.View testID="recipe-flight-heading" style={[styles.title, heading]}>
        <Text className={cn(pageTitleClass, "text-center")} style={pageTitleType(hero.size)}>
          {flight.title}
        </Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  photo: { position: "absolute", overflow: "hidden" },
  title: { position: "absolute", left: 0, top: 0 },
});
