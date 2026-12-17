import { t } from "../../locale";
import { placeholderColor } from "../../ui/placeholder";
import type { Photo } from "./photo";
import { holdHint, type photoProgress } from "./photo-labels";
import type { StoredPhoto } from "./stored-photo";

type PlaceholderKind = "loading" | "unavailable" | "empty" | "hold";
export type PhotoProgressState = ReturnType<typeof photoProgress>;
type PlaceholderIndicator = "camera" | "loading" | "unavailable";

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
  empty: () => t("Přidat fotku", "Додати фото"),
  hold: holdHint,
} as const;

const indicatorOf: Readonly<Record<PlaceholderKind, PlaceholderIndicator>> = {
  loading: "loading",
  unavailable: "unavailable",
  empty: "camera",
  hold: "camera",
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
  | {
      readonly kind: "progress";
      readonly label: string;
      readonly generating: boolean;
      readonly compact: boolean;
    }
  | { readonly kind: "draft"; readonly photo: Photo }
  | { readonly kind: "ready"; readonly uri: string; readonly compact: boolean }
  | { readonly kind: "slot" }
  | { readonly kind: "placeholder"; readonly state: PlaceholderPresentation };

export const storedPhotoId = (input: {
  readonly id: string;
  readonly photo?: Photo | undefined;
}) => (input.photo === undefined ? input.id : "");

/** Resolves which visual state a photo frame should display without losing progress or error states. */
export function photoSurfaceView(input: {
  readonly source: StoredPhoto;
  readonly photo?: Photo | undefined;
  readonly progress?: PhotoProgressState;
  readonly compact?: boolean | undefined;
  readonly hold?: boolean | undefined;
  readonly rowSlot?: boolean | undefined;
}): PhotoSurfaceView {
  const compact = input.compact === true;
  const { progress } = input;
  if (progress !== undefined && progress.preview === undefined) {
    return {
      kind: "progress",
      label: progress.label,
      generating: progress.generating,
      compact,
    };
  }
  const draft = progress?.preview ?? input.photo;
  if (draft !== undefined) return { kind: "draft", photo: draft };
  if (input.source.kind === "ready") return { kind: "ready", uri: input.source.uri, compact };
  const kind: PlaceholderKind =
    input.source.kind === "empty" && input.hold === true ? "hold" : input.source.kind;
  if (kind === "empty" && input.rowSlot === true) return { kind: "slot" };
  return { kind: "placeholder", state: photoPlaceholder({ kind, compact }) };
}
