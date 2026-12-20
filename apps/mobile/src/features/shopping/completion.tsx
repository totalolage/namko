import { useEffect, useState } from "react";
import { Animated, Easing, Platform, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { t } from "../../locale";
import { Icon } from "../../ui/art";
import { curves, durations } from "../../ui/motion";
import { useReducedMotion } from "../../ui/use-reduced-motion";

const gold = "#e9a324";
const tomato = "#d94128";
const green = "#4f9954";

function Confetti() {
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const burst = Animated.timing(progress, {
      toValue: 1,
      duration: durations.celebrate,
      easing: Easing.bezier(...curves.out),
      useNativeDriver: Platform.OS !== "web",
    });
    burst.start();
    return () => burst.stop();
  }, [progress]);
  return (
    <Animated.View
      pointerEvents="none"
      className="absolute"
      style={{
        opacity: progress.interpolate({
          inputRange: [0, 0.16, 0.65, 1],
          outputRange: [0, 1, 1, 0],
        }),
        transform: [
          { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }) },
        ],
      }}
    >
      <Svg
        width={224}
        height={144}
        viewBox="0 0 224 144"
        fill="none"
        strokeLinecap="round"
        strokeWidth={5}
      >
        <Path d="M37 27l9 10m128 66 8 7M17 76l7 -1M168 20l-4 9" stroke={gold} />
        <Path d="M57 102l-8 9M184 46l12 -7M76 11l1 5M146 132l2 3" stroke={tomato} />
        <Path d="M22 49l8 3m161 24 8 3M135 9l2 -4M77 128l-3 5" stroke={green} />
      </Svg>
    </Animated.View>
  );
}

export function Completion({ celebrate }: { readonly celebrate: boolean }) {
  const reduced = useReducedMotion();
  return (
    <View className="items-center gap-2 px-5 pb-6 pt-3" accessibilityLiveRegion="polite">
      <View className="h-36 items-center justify-center">
        {celebrate && !reduced && <Confetti />}
        <View className="rounded-full bg-sage p-2.5">
          <View className="size-22 items-center justify-center rounded-full bg-leaf">
            <Icon name="check" color="white" size={60} active />
          </View>
        </View>
      </View>
      <Text
        accessibilityRole="header"
        className="text-center text-heading font-extrabold text-leaf"
      >
        {t("Vše je v košíku!", "Усе в кошику!")}
      </Text>
    </View>
  );
}
