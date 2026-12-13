import type { UpgradeRequired } from "./app-version";
import type { UpdateActivity } from "./update-activity";
import type { UpdatePrompt } from "./update-prompt";

/** Czech update copy. Unsent changes survive every path, so the screens say so. */
export const updateCopy = {
  updating: "Aktualizuji…",
  install: "Aktualizovat",
  retry: "Zkusit znovu",
  later: "Teď ne",
  browser: "Stáhnout v prohlížeči",
  keptWork: "Neodeslané změny zůstanou v telefonu.",
} as const;

export const activityMessage = (activity: UpdateActivity): string | undefined => {
  switch (activity.kind) {
    case "downloading":
      return `Stahuji aktualizaci… ${Math.round(activity.fraction * 100)} %`;
    case "working":
      return updateCopy.updating;
    case "permission":
      return "Povolte Ňamku instalaci aplikací v nastavení a vraťte se zpět.";
    case "error":
      return "Aktualizace se nezdařila. Zkontrolujte připojení a zkuste to znovu.";
    case "idle":
      return undefined;
  }
};

export const requiredTitle = (requirement: UpgradeRequired): string =>
  requirement.reason === "native"
    ? "Je potřeba nainstalovat novou verzi"
    : "Je potřeba stáhnout aktualizaci";

export const requiredAction = (activity: UpdateActivity): string =>
  activity.kind === "error" ? updateCopy.retry : updateCopy.install;

export const bannerMessage = (prompt: UpdatePrompt): string => {
  switch (prompt.kind) {
    case "native-release":
      return `Je k dispozici Ňamko ${prompt.version}.`;
    case "ota-update":
      return "Aktualizace je připravená. Projeví se po restartu.";
    case "roll-back":
      return "Je připravená opravená verze. Projeví se po restartu.";
  }
};

/** A busy action hides the buttons so a second tap cannot start another one. */
export const actionsEnabled = (activity: UpdateActivity): boolean =>
  activity.kind === "idle" || activity.kind === "error";
