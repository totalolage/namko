import { useState } from "react";
import { ActivityIndicator, Image, Text, View } from "react-native";
import { t } from "../../locale";
import { CameraMark, Icon } from "../../ui/art";
import { type Photo, photoUri } from "./photo";
import { useStoredPhoto } from "./use-stored-photo";

const leaf = "#14573b";
const status = {
  picking: () => t("Načítám obrázek…", "Завантажую зображення…"),
  generating: () => t("Vytvářím obrázek…", "Створюю зображення…"),
  saving: () => t("Ukládám fotku…", "Зберігаю фото…"),
  loading: () => t("Načítám fotku…", "Завантажую фото…"),
  unavailable: () => t("Fotka není dostupná", "Фото недоступне"),
  empty: () => t("Přidat fotku", "Додати фото"),
  hold: () => t("Podržením přidáte fotku", "Утримуйте, щоб додати фото"),
};

function Placeholder({
  kind,
  compact,
}: {
  readonly kind: keyof typeof status;
  readonly compact: boolean;
}) {
  const label = status[kind]();
  const busy = kind !== "unavailable" && kind !== "empty" && kind !== "hold";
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
  readonly photo?: Photo | undefined;
  readonly busy?: "picking" | "generating" | "saving" | undefined;
}) {
  const stored = useStoredPhoto(props.photo === undefined ? props.id : "");
  const compact = props.compact ?? false;
  if (props.busy !== undefined) return <Placeholder kind={props.busy} compact={compact} />;
  const source =
    props.photo === undefined ? stored : { kind: "ready" as const, uri: photoUri(props.photo) };
  if (source.kind === "ready")
    return <Picture key={source.uri} uri={source.uri} label={props.label} compact={compact} />;
  return (
    <Placeholder
      kind={source.kind === "empty" && props.hold === true ? "hold" : source.kind}
      compact={compact}
    />
  );
}
