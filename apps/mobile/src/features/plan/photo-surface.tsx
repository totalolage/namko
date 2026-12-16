import { useState } from "react";
import { ActivityIndicator, Image, Text, View } from "react-native";
import { t } from "../../locale";
import { CameraMark, Icon } from "../../ui/art";
import type { Photo } from "./photo";
import { holdHint, type photoProgress } from "./photo-labels";
import { DraftPicture, PhotoProgress } from "./photo-progress";
import { useStoredPhoto } from "./use-stored-photo";

const leaf = "#14573b";
const status = {
  loading: () => t("Načítám fotku…", "Завантажую фото…"),
  unavailable: () => t("Fotka není dostupná", "Фото недоступне"),
  empty: () => t("Přidat fotku", "Додати фото"),
  hold: holdHint,
};

function Placeholder({
  rowSlot,
  kind,
  compact,
}: {
  readonly rowSlot?: boolean | undefined;
  readonly kind: "loading" | "unavailable" | "empty" | "hold";
  readonly compact: boolean;
}) {
  if (kind === "empty" && rowSlot === true) return <View className="size-full bg-placeholder" />;
  const label = status[kind]();
  const busy = kind === "loading";
  const size = compact ? 22 : 30;
  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityState={{ busy }}
      className="size-full items-center justify-center gap-1 bg-soft px-1"
    >
      {busy ? (
        <ActivityIndicator color={leaf} />
      ) : kind === "unavailable" ? (
        <Icon name="cloud" size={size} />
      ) : (
        <CameraMark size={size} />
      )}
      {!compact && <Text className="text-center text-sm text-muted">{label}</Text>}
    </View>
  );
}

function Picture(props: {
  readonly uri: string;
  readonly label: string | undefined;
  readonly compact: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (failed === true) return <Placeholder kind="unavailable" compact={props.compact} />;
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

/** Fills the caller's frame. Only an absent id represents an empty slot. */
export function PhotoSurface(props: {
  readonly id: string;
  readonly label?: string;
  readonly compact?: boolean;
  readonly hold?: boolean;
  readonly rowSlot?: boolean;
  readonly photo?: Photo | undefined;
  readonly progress?: ReturnType<typeof photoProgress>;
}) {
  const source = useStoredPhoto(props.photo === undefined ? props.id : "");
  const compact = props.compact ?? false;
  const { progress } = props;
  if (progress !== undefined && progress.preview === undefined)
    return (
      <PhotoProgress compact={compact} label={progress.label} generating={progress.generating} />
    );
  const draft = progress?.preview ?? props.photo;
  if (draft !== undefined) return <DraftPicture photo={draft} />;
  if (source.kind === "ready")
    return <Picture key={source.uri} uri={source.uri} label={props.label} compact={compact} />;
  return (
    <Placeholder
      rowSlot={props.rowSlot}
      kind={source.kind === "empty" && props.hold === true ? "hold" : source.kind}
      compact={compact}
    />
  );
}
