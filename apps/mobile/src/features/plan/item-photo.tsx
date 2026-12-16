import type { ReactNode } from "react";
import { Image } from "react-native";
import { t } from "../../locale";
import { useStoredPhoto } from "./use-stored-photo";

/**
 * A household item's stored photo as a small thumbnail. While it is missing, loading or
 * unavailable offline, the row shows `fallback` instead of an empty box.
 */
export function ItemPhoto(props: {
  readonly id: string;
  readonly name: string;
  readonly fallback?: ReactNode;
}) {
  const uri = useStoredPhoto(props.id);
  if (uri === "") return props.fallback ?? null;
  return (
    <Image
      accessibilityLabel={t(`Fotka: ${props.name}`, `Фото: ${props.name}`)}
      className="size-10 rounded-lg"
      source={{ uri }}
    />
  );
}
