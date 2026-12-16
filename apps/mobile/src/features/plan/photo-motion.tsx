import LottieView from "lottie-react-native";
import type { MotionProps } from "./photo-progress";

export function PhotoMotion({ clip, reduced, width }: MotionProps) {
  return (
    <LottieView
      key={reduced ? "still" : "loop"}
      source={clip}
      autoPlay={!reduced}
      loop={!reduced}
      progress={reduced ? 0.18 : undefined}
      style={{ width, height: (width * 110) / 156 }}
    />
  );
}
