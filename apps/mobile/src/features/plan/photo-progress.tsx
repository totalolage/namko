import { Image } from "expo-image";
import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { durations } from "../../ui/motion";
import { useReducedMotion } from "../../ui/use-reduced-motion";
import generate from "./motion/generate.json" with { type: "json" };
import upload from "./motion/upload.json" with { type: "json" };
import { type Photo, photoUri } from "./photo";
import { PhotoMotion } from "./photo-motion";

export interface MotionProps {
  readonly clip: typeof generate | typeof upload;
  readonly reduced: boolean;
  readonly width: number;
}

export function PhotoProgress(props: {
  readonly compact: boolean;
  readonly label: string;
  readonly generating: boolean;
}) {
  const reduced = useReducedMotion();
  return (
    <View
      accessible
      accessibilityLabel={props.label}
      accessibilityState={{ busy: true }}
      className="size-full items-center justify-center gap-1 bg-soft px-1"
    >
      <PhotoMotion
        clip={props.generating ? generate : upload}
        reduced={reduced}
        width={props.compact ? 36 : 96}
      />
      {!props.compact && (
        <Text className="text-center text-base font-semibold text-ink">{props.label}</Text>
      )}
    </View>
  );
}

/** Keep the same native view across partials and the finished draft. */
export function DraftPicture({ photo }: { readonly photo: Photo }) {
  const reduced = useReducedMotion();
  const uri = useMemo(() => photoUri(photo), [photo]);
  return (
    <Image
      source={uri}
      style={StyleSheet.absoluteFill}
      cachePolicy="none"
      contentFit="cover"
      transition={reduced ? 0 : durations.short}
    />
  );
}
