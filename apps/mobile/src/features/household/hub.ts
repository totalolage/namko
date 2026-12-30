import {
  type EnrichmentSettingsResponse,
  formatMicrousd,
} from "../../../../../packages/core/src/enrichment";
import type { PendingRequest } from "../../../../../packages/core/src/home";
import type { UnitPair } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";
import type { SymbolName } from "../../ui/art";
import type { List } from "../core";
import { formatNumber } from "../format";
import { counted } from "../plural";
import type { Availability } from "../session/availability";
import type { Directory } from "./api";

export type SpokeKey = "members" | "units" | "shopping" | "ai";

/** A single request opens directly. Several are chosen from the members list. */
export type RequestDestination =
  | "/members"
  | { readonly pathname: "/request"; readonly params: { readonly request: string } };

export function requestDestination(requests: readonly PendingRequest[]): RequestDestination {
  const [first, ...others] = requests;
  if (first === undefined || others.length > 0) return "/members";
  return { pathname: "/request", params: { request: first.id } };
}

export interface Spoke {
  readonly key: SpokeKey;
  readonly route: "/members" | "/units" | "/shopping-settings" | "/ai-settings";
  readonly icon: SymbolName;
  readonly title: string;
  readonly detail: string;
  readonly tone: "muted" | "leaf" | "offline";
  readonly badge: string;
}

interface Summary {
  readonly detail: string;
  readonly tone: Spoke["tone"];
}

/** A server summary, or why there is none. A retained copy still needs a connection to act on. */
function onlineSummary(state: Availability, text: string | undefined): Summary {
  if (state === "stale" || state === "unavailable")
    return { detail: t("Vyžaduje připojení", "Потрібне з’єднання"), tone: "offline" };
  return { detail: text ?? t("Načítáme…", "Завантажуємо…"), tone: "muted" };
}

const membersText = (directory: Directory) => {
  const people = counted({
    count: directory.members.length,
    cs: ["člen", "členové", "členů"],
    uk: ["учасник", "учасники", "учасників"],
  });
  const invited = counted({
    count: directory.invitations.length,
    cs: ["pozvánka", "pozvánky", "pozvánek"],
    uk: ["запрошення", "запрошення", "запрошень"],
  });
  return `${people} · ${invited}`;
};

const requestsText = (count: number) =>
  count === 0
    ? ""
    : counted({
        count,
        cs: ["žádost", "žádosti", "žádostí"],
        uk: ["запит", "запити", "запитів"],
      });

function unitsSummary(suggestions: readonly UnitPair[]): Summary {
  if (suggestions.length === 0)
    return {
      detail: t("Názvy, zkratky a balení", "Назви, скорочення та упаковки"),
      tone: "muted",
    };
  return {
    detail: counted({
      count: suggestions.length,
      cs: ["návrh k propojení", "návrhy k propojení", "návrhů k propojení"],
      uk: ["пропозиція зв’язку", "пропозиції зв’язків", "пропозицій зв’язків"],
    }),
    tone: "leaf",
  };
}

function pausesText(settings: List["settings"]): string {
  const { activeIdleMinutes, doneIdleMinutes, routeGapMinutes } = settings;
  const pauses = `${formatNumber(activeIdleMinutes)} / ${formatNumber(doneIdleMinutes)} / ${formatNumber(routeGapMinutes)}`;
  return t(`Pauzy ${pauses} min`, `Паузи ${pauses} хв`);
}

function aiText({ settings, spentMicrousd }: EnrichmentSettingsResponse): string {
  if (!settings.enabled) return t("Pozastaveno", "Призупинено");
  const spend = `${formatMicrousd(spentMicrousd)} / ${formatMicrousd(settings.monthlyCapMicrousd)}`;
  return `${t("Zapnuto", "Увімкнено")} · ${spend}`;
}

/** Each spoke's name, shared by the hub row and the panel it opens. */
export const spokeTitles = {
  members: () => t("Členové a pozvánky", "Учасники та запрошення"),
  units: () => t("Jednotky a převody", "Одиниці та перерахунки"),
  shopping: () => t("Automatické nákupy", "Автоматичні покупки"),
  ai: () => t("AI ilustrace a překlady", "AI-ілюстрації та переклади"),
} satisfies Record<SpokeKey, () => string>;

/** The shared household settings with a one-line state each. */
export function householdSpokes(input: {
  readonly directory: Directory | undefined;
  readonly directoryState: Availability;
  readonly suggestions: readonly UnitPair[];
  readonly settings: List["settings"];
  readonly ai: EnrichmentSettingsResponse | undefined;
  readonly aiState: Availability;
}): readonly Spoke[] {
  const { directory, ai } = input;
  return [
    {
      key: "members",
      route: "/members",
      icon: "people",
      title: spokeTitles.members(),
      badge: requestsText(input.directoryState === "ready" ? (directory?.requests.length ?? 0) : 0),
      ...onlineSummary(input.directoryState, directory && membersText(directory)),
    },
    {
      key: "units",
      route: "/units",
      icon: "ruler",
      title: spokeTitles.units(),
      badge: "",
      ...unitsSummary(input.suggestions),
    },
    {
      key: "shopping",
      route: "/shopping-settings",
      icon: "clock",
      title: spokeTitles.shopping(),
      badge: "",
      detail: pausesText(input.settings),
      tone: "muted",
    },
    {
      key: "ai",
      route: "/ai-settings",
      icon: "sparkles",
      title: spokeTitles.ai(),
      badge: "",
      ...onlineSummary(input.aiState, ai && aiText(ai)),
    },
  ];
}

export interface RequestBanner {
  readonly title: string;
  readonly detail: string;
  readonly destination: RequestDestination;
}

/** Announces people waiting for approval. Requests can only be decided online. */
export function requestBanner(input: {
  readonly requests: readonly PendingRequest[];
  readonly state: Availability;
}): RequestBanner | undefined {
  const [first, ...others] = input.requests;
  if (first === undefined || input.state !== "ready") return undefined;
  const destination = requestDestination(input.requests);
  if (others.length === 0)
    return {
      title: t("Nová žádost o přístup", "Новий запит на доступ"),
      detail: t(`${first.name} čeká na schválení`, `${first.name} очікує на схвалення`),
      destination,
    };
  const count = formatNumber(input.requests.length);
  return {
    title: t("Nové žádosti o přístup", "Нові запити на доступ"),
    detail: t(`${first.name} a další (${count})`, `${first.name} та інші (${count})`),
    destination,
  };
}
