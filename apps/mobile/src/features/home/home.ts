import type {
  ActionRecommendation,
  CookingCardItem,
  HomeDashboard,
  HomeRecommendation,
  PantryCardItem,
  PendingRequest,
} from "../../../../../packages/core/src/home";
import { homeDashboard } from "../../../../../packages/core/src/home";
import { t } from "../../locale";
import type { SymbolName } from "../../ui/art";
import type { ButtonVariant } from "../../ui/button-layout";
import type { HeroTone } from "../../ui/dashboard";
import type { List } from "../core";
import { formatNumber, formatQuantity } from "../format";
import { formatMultiplier } from "../plan/plan";

export type { CookingCardItem, PantryCardItem } from "../../../../../packages/core/src/home";
export { smartLaunchTarget } from "../../../../../packages/core/src/home";

export type HomeDestination =
  | "/sync"
  | "/household"
  | "/finish"
  | "/list"
  | "/review"
  | "/kitchen"
  | "/plan"
  | "/cooking"
  | "/restock";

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
  readonly joinFirst: boolean;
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
  readonly pendingClosure: boolean;
  readonly pendingRequests: readonly PendingRequest[];
}): HomeDashboard {
  return homeDashboard({
    projection: input.list,
    membership: input.membership,
    pendingClosure: input.pendingClosure,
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

export function mealsCount(count: number): string {
  return t(
    csPlural(count, "jídlo", "jídla", "jídel"),
    ukPlural(count, "страва", "страви", "страв"),
  );
}

function conflictsCount(count: number): string {
  return t(
    csPlural(count, "konflikt", "konflikty", "konfliktů"),
    ukPlural(count, "конфлікт", "конфлікти", "конфліктів"),
  );
}

function plannedMealsLabel(count: number): string {
  return t(
    csPlural(count, "naplánované jídlo", "naplánovaná jídla", "naplánovaných jídel"),
    ukPlural(count, "запланована страва", "заплановані страви", "запланованих страв"),
  );
}

/** Named missing ingredient for 1 missing item ("Chybí Máslo"), count+noun for multiple. */
export function missingIngredientLabel(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return t(`Chybí ${names[0]}`, `Бракує: ${names[0]}`);
  return t(
    `Chybí ${csPlural(names.length, "surovina", "suroviny", "surovin")}`,
    `Бракує: ${formatNumber(names.length)} інгр.`,
  );
}

export function cookingTileMeta(item: CookingCardItem): string {
  if (item.missingNames.length > 0) return missingIngredientLabel(item.missingNames);
  return formatMultiplier(item.batch.multiplier);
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
        joinFirst: false,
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
        joinFirst: false,
      };
    case "finish":
      return {
        key: "finish",
        tone: "sage",
        icon: "check",
        title: t("Vše v košíku", "Усе в кошику"),
        subtitle: t(
          `${formatNumber(rec.bought)} z ${formatNumber(rec.bought)} koupeno`,
          `${formatNumber(rec.bought)} з ${formatNumber(rec.bought)} куплено`,
        ),
        actionLabel: t("Dokončit nákup", "Завершити покупку"),
        actionIcon: "check",
        actionVariant: "go",
        destination: "/finish",
        joinFirst: false,
      };
    case "join":
      return {
        key: "join",
        tone: "sage",
        icon: "cart",
        title: t("Někdo už nakupuje", "Хтось уже купує"),
        subtitle:
          rec.bought > 0
            ? t(
                `${formatNumber(rec.remaining)} zbývá · ${formatNumber(rec.bought)} v košíku`,
                `${formatNumber(rec.remaining)} залиш. · ${formatNumber(rec.bought)} у кошику`,
              )
            : t(`${itemsCount(rec.remaining)} zbývá`, `${itemsCount(rec.remaining)} залишилося`),
        actionLabel: t("Přidat se k nákupu", "Приєднатися до покупки"),
        actionIcon: "plus",
        actionVariant: "primary",
        destination: "/list",
        joinFirst: true,
      };
    case "review":
      return {
        key: "review",
        tone: "warn",
        icon: "calendar",
        title: t("Změněné suroviny", "Змінені інгредієнти"),
        subtitle: t(
          `${formatNumber(rec.count)} k potvrzení`,
          `${formatNumber(rec.count)} для підтвердження`,
        ),
        actionLabel: t("Zkontrolovat", "Перевірити"),
        actionIcon: "check",
        actionVariant: "primary",
        destination: "/review",
        joinFirst: false,
      };
    case "kitchen":
      return {
        key: "kitchen",
        tone: "warm",
        icon: "calendar",
        title: t("Zkontrolovat kuchyni", "Перевірити кухню"),
        subtitle: plannedMealsLabel(rec.planned),
        actionLabel: t("Zkontrolovat", "Перевірити"),
        actionIcon: "check",
        actionVariant: "go",
        destination: "/kitchen",
        joinFirst: false,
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
        joinFirst: false,
      };
    case "plan":
      return {
        key: "plan",
        tone: "warm",
        icon: "calendar",
        title: t("Naplánovat jídla", "Запланувати страви"),
        subtitle: t("0 jídel k uvaření", "0 страв до приготування"),
        actionLabel: t("Vybrat z kuchařky", "Вибрати з рецептів"),
        actionIcon: "book",
        actionVariant: "primary",
        destination: "/plan",
        joinFirst: false,
      };
  }
}

export function secondaryPresentation(rec: HomeRecommendation): SecondaryPresentation {
  switch (rec.kind) {
    case "cooking":
      return {
        key: "cooking",
        icon: "pot",
        title: t("Vaříme", "Готуємо"),
        subtitle: mealsCount(rec.batches.length),
        destination: "/cooking",
      };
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
  readonly strips: readonly ("cooking" | "pantry")[];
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
