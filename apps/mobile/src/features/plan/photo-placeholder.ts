import { t } from "../../locale";
import { placeholderColor } from "../../ui/placeholder";
import type { StoredPhoto } from "./stored-photo";

type PlaceholderKind = "loading" | "unavailable" | "empty";
type PlaceholderIndicator = "empty" | "loading" | "unavailable";

export const photoPlaceholderTone = {
  loading: placeholderColor,
  unavailable: "#596358",
} as const;

export interface LoadingDot {
  readonly inputRange: readonly number[];
  readonly outputRange: readonly number[];
  readonly stillOpacity: number;
}

/** Staggered low-key opacity wave for the three stored-photo loading dots. */
export const loadingMotion = {
  duration: 1350,
  dots: [
    { inputRange: [0, 0.25, 0.55, 1], outputRange: [0.35, 1, 0.35, 0.35], stillOpacity: 0.45 },
    {
      inputRange: [0, 0.2, 0.5, 0.8, 1],
      outputRange: [0.35, 0.35, 1, 0.35, 0.35],
      stillOpacity: 0.72,
    },
    { inputRange: [0, 0.45, 0.75, 1], outputRange: [0.35, 0.35, 1, 0.35], stillOpacity: 1 },
  ],
} as const satisfies {
  readonly duration: number;
  readonly dots: readonly LoadingDot[];
};

export const loadingMetrics = (compact: boolean) =>
  compact ? { dot: 5, gap: 4 } : { dot: 6, gap: 6 };

const status = {
  loading: () => t("Načítám fotku…", "Завантажую фото…"),
  unavailable: () => t("Fotka není dostupná", "Фото недоступне"),
  empty: () => t("Bez obrázku", "Без зображення"),
} as const;

const indicatorOf: Readonly<Record<PlaceholderKind, PlaceholderIndicator>> = {
  loading: "loading",
  unavailable: "unavailable",
  empty: "empty",
};

export interface PlaceholderPresentation {
  readonly kind: PlaceholderKind;
  readonly indicator: PlaceholderIndicator;
  readonly label: string;
  readonly busy: boolean;
  readonly compact: boolean;
  readonly iconSize: number;
  /** Empty and loading surfaces stay icon-only visually; unavailable keeps its caption when room allows. */
  readonly caption: string | undefined;
}

export function photoPlaceholder({
  kind,
  compact,
}: {
  readonly kind: PlaceholderKind;
  readonly compact: boolean;
}): PlaceholderPresentation {
  const label = status[kind]();
  return {
    kind,
    indicator: indicatorOf[kind],
    label,
    busy: kind === "loading",
    compact,
    iconSize: compact ? 22 : 32,
    caption: kind === "unavailable" && !compact ? label : undefined,
  };
}

export type PhotoSurfaceView =
  | { readonly kind: "ready"; readonly uri: string; readonly compact: boolean }
  | { readonly kind: "slot" }
  | { readonly kind: "placeholder"; readonly state: PlaceholderPresentation };

export function photoSurfaceView(input: {
  readonly source: StoredPhoto;
  readonly compact?: boolean | undefined;
  readonly rowSlot?: boolean | undefined;
}): PhotoSurfaceView {
  const compact = input.compact === true;
  if (input.source.kind === "ready") return { kind: "ready", uri: input.source.uri, compact };
  const kind = input.source.kind;
  if (kind === "empty" && input.rowSlot === true) return { kind: "slot" };
  return { kind: "placeholder", state: photoPlaceholder({ kind, compact }) };
}
