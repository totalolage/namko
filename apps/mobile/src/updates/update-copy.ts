import { t } from "../locale";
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
  retry: () => t("Zkusit znovu", "Спробувати ще раз"),
  later: () => t("Teď ne", "Не зараз"),
  browser: () => t("Stáhnout v prohlížeči", "Завантажити в браузері"),
  keptWork: () =>
    t("Neodeslané změny zůstanou v telefonu.", "Ненадіслані зміни залишаться в телефоні."),
} as const;

export const progressPercent = (fraction: number): number =>
  Number.isFinite(fraction) ? Math.round(Math.max(0, Math.min(1, fraction)) * 100) : 0;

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
  fraction,
}: {
  readonly snapshot: Pick<UpdateSnapshot, "activity" | "backgroundProgress" | "prompt">;
  readonly fraction: number | undefined;
}) {
  const { activity, backgroundProgress, prompt } = snapshot;
  const background =
    activity.kind === "idle" && fraction === undefined ? backgroundProgress : undefined;
  const displayedPrompt =
    background === undefined ? prompt : { ...background.offer, kind: "native-release" as const };
  if (displayedPrompt === undefined && fraction === undefined) return null;
  const showActions =
    displayedPrompt !== undefined && fraction === undefined && actionsEnabled(activity);
  const message = activityMessage(activity) ?? (displayedPrompt && bannerMessage(displayedPrompt));
  return { background, message, showActions };
}
