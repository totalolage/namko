import { languageTag } from "../../../../packages/core/src/locale";
import { locale, t } from "../locale";
import type { UpgradeRequired } from "./app-version";
import type { UpdateActivity } from "./update-activity";
import type { UpdatePrompt } from "./update-prompt";
import type { UpdateSnapshot } from "./update-session";

/** Update copy in the active language. Unsent changes survive every path, so the screens say so. */
export const updateCopy = {
  updating: () => t("Aktualizuji…", "Оновлюємо…"),
  install: () => t("Aktualizovat", "Оновити"),
  download: () => t("Stáhnout", "Завантажити"),
  downloading: () => t("Stahuji aktualizaci…", "Завантажуємо оновлення…"),
  preparing: () => t("Připravuji aktualizaci…", "Готуємо оновлення…"),
  retry: () => t("Zkusit znovu", "Спробувати ще раз"),
  later: () => t("Teď ne", "Не зараз"),
  browser: () => t("Stáhnout v prohlížeči", "Завантажити в браузері"),
  keptWork: () =>
    t("Neodeslané změny zůstanou v telefonu.", "Ненадіслані зміни залишаться в телефоні."),
} as const;

const megabyteFormat = {
  cs: new Intl.NumberFormat(languageTag("cs"), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }),
  uk: new Intl.NumberFormat(languageTag("uk"), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }),
} as const;

const bytesPerMegabyte = 1_000_000;

const formatMegabytes = (bytes: number): string =>
  megabyteFormat[locale()].format(bytes / bytesPerMegabyte);

/** Rounds to whole percent, holding below 100 until the download reaches fraction 1. */
export const progressPercent = (fraction: number): number => {
  if (!Number.isFinite(fraction)) return 0;
  const clamped = Math.max(0, Math.min(1, fraction));
  return clamped >= 1 ? 100 : Math.min(99, Math.round(clamped * 100));
};

export interface OtaDownloadState {
  readonly isDownloading: boolean;
  readonly downloadProgress?: number | undefined;
  readonly downloadTotalBytes?: number | undefined;
}

export interface ForegroundDownload {
  readonly message: string;
  readonly fraction: number | undefined;
  readonly accessibilityLabel: string;
}

const finiteFraction = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : undefined;

const positiveBytes = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;

/** Formats Expo's OTA download state without inventing progress when total bytes are absent. */
export const otaDownloadProgress = ({
  isDownloading,
  downloadProgress,
  downloadTotalBytes,
}: OtaDownloadState): ForegroundDownload | undefined => {
  if (!isDownloading) return undefined;
  const fraction = finiteFraction(downloadProgress);
  const totalBytes = positiveBytes(downloadTotalBytes);
  if (fraction !== undefined && fraction >= 1) {
    const label = updateCopy.preparing();
    return {
      message: label,
      fraction: totalBytes === undefined ? undefined : 1,
      accessibilityLabel: label,
    };
  }
  if (fraction !== undefined && totalBytes !== undefined) {
    const label = updateCopy.downloading();
    const read = formatMegabytes(fraction * totalBytes);
    const total = formatMegabytes(totalBytes);
    const transferred = t(`${read} / ${total} MB`, `${read} / ${total} МБ`);
    return {
      message: `${label} ${progressPercent(fraction)} % · ${transferred}`,
      fraction,
      accessibilityLabel: label,
    };
  }
  const label = updateCopy.downloading();
  return { message: label, fraction: undefined, accessibilityLabel: label };
};

export const foregroundDownload = ({
  activity,
  ota,
}: {
  readonly activity: UpdateActivity;
  readonly ota: ForegroundDownload | undefined;
}): ForegroundDownload | undefined => {
  if (activity.kind === "downloading") {
    const label = updateCopy.downloading();
    return {
      message: `${label} ${progressPercent(activity.fraction)} %`,
      fraction: activity.fraction,
      accessibilityLabel: label,
    };
  }
  return ota;
};

export const activityMessage = (activity: UpdateActivity): string | undefined => {
  switch (activity.kind) {
    case "downloading":
      return `${updateCopy.downloading()} ${progressPercent(activity.fraction)} %`;
    case "working":
      return updateCopy.updating();
    case "permission":
      return t(
        "Povolte Ňamku instalaci aplikací v nastavení a vraťte se zpět.",
        "У налаштуваннях дозвольте Нямко встановлювати застосунки й поверніться назад.",
      );
    case "error":
      return t(
        "Aktualizace se nezdařila. Zkontrolujte připojení a zkuste to znovu.",
        "Оновлення не вдалося. Перевірте з'єднання і спробуйте ще раз.",
      );
    case "idle":
      return undefined;
  }
};

export const requiredTitle = (requirement: UpgradeRequired): string =>
  requirement.reason === "native"
    ? t("Je potřeba nainstalovat novou verzi", "Потрібно встановити нову версію")
    : t("Je potřeba stáhnout aktualizaci", "Потрібно завантажити оновлення");

export const requiredAction = (activity: UpdateActivity): string =>
  activity.kind === "error" ? updateCopy.retry() : updateCopy.install();

export const optionalAction = ({
  activity,
  downloadRequired,
}: {
  readonly activity: UpdateActivity;
  readonly downloadRequired: boolean;
}): string =>
  downloadRequired && activity.kind === "idle" ? updateCopy.download() : requiredAction(activity);

export const bannerMessage = (prompt: UpdatePrompt): string => {
  switch (prompt.kind) {
    case "native-release":
      return t(`Je k dispozici Ňamko ${prompt.version}.`, `Доступне Нямко ${prompt.version}.`);
    case "ota-update":
      return t(
        "Aktualizace je připravená. Projeví se po restartu.",
        "Оновлення готове. Застосується після перезапуску.",
      );
    case "roll-back":
      return t(
        "Je připravená opravená verze. Projeví se po restartu.",
        "Виправлена версія готова. Застосується після перезапуску.",
      );
  }
};

/** A busy action hides the buttons so a second tap cannot start another one. */
export const actionsEnabled = (activity: UpdateActivity): boolean =>
  activity.kind === "idle" || activity.kind === "error";

export function bannerContent({
  snapshot,
  download,
}: {
  readonly snapshot: Pick<UpdateSnapshot, "activity" | "backgroundProgress" | "prompt">;
  readonly download: ForegroundDownload | undefined;
}) {
  const { activity, backgroundProgress, prompt } = snapshot;
  const background =
    activity.kind === "idle" && download === undefined ? backgroundProgress : undefined;
  const displayedPrompt =
    background === undefined ? prompt : { ...background.offer, kind: "native-release" as const };
  if (displayedPrompt === undefined && download === undefined) return null;
  const showActions =
    displayedPrompt !== undefined && download === undefined && actionsEnabled(activity);
  const message = activityMessage(activity) ?? (displayedPrompt && bannerMessage(displayedPrompt));
  return { background, message, showActions };
}
