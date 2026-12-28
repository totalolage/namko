import type {
  ActionRecommendation,
  HomeDashboard,
  HomeRecommendation,
  PantryCardItem,
  PendingRequest,
  StripRecommendation,
} from "../../../../../packages/core/src/home";
import { homeDashboard } from "../../../../../packages/core/src/home";
import { t } from "../../locale";
import type { SymbolName } from "../../ui/art";
import type { ButtonVariant } from "../../ui/button-layout";
import type { HeroTone } from "../../ui/dashboard";
import type { List } from "../core";
import { formatNumber, formatQuantity } from "../format";

export type { PantryCardItem } from "../../../../../packages/core/src/home";
export { smartLaunchTarget } from "../../../../../packages/core/src/home";

export type HomeDestination = "/sync" | "/household" | "/list" | "/restock";

export interface HeroPresentation {
  readonly key: string;
  readonly tone: HeroTone;
  readonly icon: SymbolName;
  readonly title: string;
  readonly subtitle: string;
  readonly actionLabel: string;
  readonly actionIcon: SymbolName;
  readonly actionVariant: ButtonVariant;
  readonly destination: HomeDestination;
}

export interface SecondaryPresentation {
  readonly key: string;
  readonly icon: SymbolName;
  readonly title: string;
  readonly subtitle: string;
  readonly destination: HomeDestination;
}

export function buildHomeDashboard(input: {
  readonly list: List;
  readonly membership: string;
  readonly pendingRequests: readonly PendingRequest[];
}): HomeDashboard {
  return homeDashboard({
    projection: input.list,
    membership: input.membership,
    pendingRequests: input.pendingRequests,
  });
}

function csPlural(count: number, one: string, few: string, many: string): string {
  if (count === 1) return `${formatNumber(count)} ${one}`;
  if (count >= 2 && count <= 4) return `${formatNumber(count)} ${few}`;
  return `${formatNumber(count)} ${many}`;
}

function ukPlural(count: number, one: string, few: string, many: string): string {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod10 === 1 && mod100 !== 11) return `${formatNumber(count)} ${one}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14))
    return `${formatNumber(count)} ${few}`;
  return `${formatNumber(count)} ${many}`;
}

export function itemsCount(count: number): string {
  return t(
    csPlural(count, "položka", "položky", "položek"),
    ukPlural(count, "товар", "товари", "товарів"),
  );
}

function conflictsCount(count: number): string {
  return t(
    csPlural(count, "konflikt", "konflikty", "konfliktů"),
    ukPlural(count, "конфлікт", "конфлікти", "конфліктів"),
  );
}

export function pantryTileMeta(item: PantryCardItem): string {
  return formatQuantity(item.row);
}

export function heroPresentation(rec: ActionRecommendation): HeroPresentation {
  switch (rec.kind) {
    case "conflicts":
      return {
        key: "conflicts",
        tone: "warn",
        icon: "stock",
        title: t("K rozhodnutí", "Потрібне рішення"),
        subtitle: conflictsCount(rec.count),
        actionLabel: t("Vyřešit", "Вирішити"),
        actionIcon: "check",
        actionVariant: "primary",
        destination: "/sync",
      };
    case "requests":
      return {
        key: "requests",
        tone: "warm",
        icon: "people",
        title: t("Žádost o přístup", "Запит на доступ"),
        subtitle:
          rec.count === 1
            ? t(`${rec.firstName} · 1 čeká`, `${rec.firstName} · 1 очікує`)
            : t(
                `${rec.firstName} a další (${formatNumber(rec.count)})`,
                `${rec.firstName} та інші (${formatNumber(rec.count)})`,
              ),
        actionLabel: t("Zobrazit žádost", "Переглянути запит"),
        actionIcon: "people",
        actionVariant: "go",
        destination: "/household",
      };
    case "shop":
      return {
        key: "shop",
        tone: "sage",
        icon: "cart",
        title: t("Jdeme nakoupit", "Час за покупками"),
        subtitle: t(
          `${itemsCount(rec.remaining)} na seznamu`,
          `${itemsCount(rec.remaining)} у списку`,
        ),
        actionLabel: t("Otevřít nákup", "Відкрити список"),
        actionIcon: "cart",
        actionVariant: "primary",
        destination: "/list",
      };
  }
}

export function secondaryPresentation(rec: HomeRecommendation): SecondaryPresentation {
  switch (rec.kind) {
    case "pantry":
      return {
        key: "pantry",
        icon: "shelves",
        title: t("Dochází", "Закінчується"),
        subtitle: itemsCount(rec.items.length),
        destination: "/restock",
      };
    default: {
      const hero = heroPresentation(rec);
      return {
        key: hero.key,
        icon: hero.icon,
        title: hero.title,
        subtitle: hero.subtitle,
        destination: hero.destination,
      };
    }
  }
}

/**
 * Ordering for render:
 * - On desktop (`rail`): top-down (`heroes` -> `strips` -> `secondary`), omitting top rule on `secondary`
 *   whenever anything higher-priority sits above it.
 * - On phone (`!rail`): bottom-anchored (`secondary` -> `strips` reversed -> `heroes` reversed so #1 sits
 *   at the lowest thumb-reachable position), with `topRule: "show"` on `secondary` and no trailing bottom rule.
 */
export function layoutOrder(input: {
  readonly heroes: readonly ActionRecommendation[];
  readonly strips: readonly StripRecommendation[];
  readonly secondary: readonly HomeRecommendation[];
  readonly rail: boolean;
}) {
  return {
    heroes: input.rail ? input.heroes : [...input.heroes].reverse(),
    strips: input.rail ? input.strips : [...input.strips].reverse(),
    secondaryTopRule:
      input.rail && (input.heroes.length > 0 || input.strips.length > 0)
        ? ("omit" as const)
        : ("show" as const),
  };
}
