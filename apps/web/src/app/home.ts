import * as Arr from "effect/Array";
import * as Str from "effect/String";
import {
  type ActionRecommendation,
  type CookingCardItem,
  type HomeDashboard,
  type HomeRecommendation,
  homeDashboard,
  type PantryCardItem,
  type PendingRequest,
} from "../../../../packages/core/src/home";
import type { Members } from "../household";
import { t } from "../locale";
import {
  amountText,
  multiplierText,
  numberText,
  type Projection,
  pendingClosure,
  plural,
} from "../present";
import type { AppMessage } from "./messages";
import { Msg } from "./messages";
import type { AppModel } from "./model";

export type { CookingCardItem, PantryCardItem };

export type HomeIcon =
  | "cart"
  | "pot"
  | "shelves"
  | "calendar"
  | "book"
  | "people"
  | "check"
  | "plus"
  | "sync"
  | "cloud"
  | "close";

export type HeroTone = "sage" | "white" | "warn";

export interface HeroPresentation {
  readonly key: string;
  readonly tone: HeroTone;
  readonly icon: HomeIcon;
  readonly title: string;
  readonly subtitle: string;
  readonly actionLabel: string;
  readonly actionVariant: "primary" | "leaf";
  readonly onAction: AppMessage;
}

export interface SecondaryPresentation {
  readonly key: string;
  readonly icon: HomeIcon;
  readonly title: string;
  readonly subtitle: string;
  readonly onOpen: AppMessage;
}

const pendingRequestsOf = (members: Members | null): readonly PendingRequest[] =>
  members === null
    ? []
    : Arr.map(members.requests, (request) => ({
        id: request.id,
        name: Str.trim(request.name) || request.email,
      }));

export const buildHomeDashboard = (input: {
  readonly model: AppModel;
  readonly shop: Projection;
}): HomeDashboard =>
  homeDashboard({
    projection: input.shop,
    membership: input.model.client.membership,
    pendingClosure: pendingClosure({
      operations: input.model.client.operations,
      pending: input.model.client.pending,
    }),
    pendingRequests: pendingRequestsOf(input.model.members),
  });

const itemsCount = (count: number) =>
  plural({
    count,
    cs: { one: "# položka", few: "# položky", other: "# položek" },
    uk: { one: "# товар", few: "# товари", other: "# товарів" },
  });

export const mealsCount = (count: number) =>
  plural({
    count,
    cs: { one: "# jídlo", few: "# jídla", other: "# jídel" },
    uk: { one: "# страва", few: "# страви", other: "# страв" },
  });

const conflictsCount = (count: number) =>
  plural({
    count,
    cs: { one: "# konflikt", few: "# konflikty", other: "# konfliktů" },
    uk: { one: "# конфлікт", few: "# конфлікти", other: "# конфліктів" },
  });

const plannedCount = (count: number) =>
  plural({
    count,
    cs: { one: "# naplánované jídlo", few: "# naplánovaná jídla", other: "# naplánovaných jídel" },
    uk: { one: "# запланована страва", few: "# заплановані страви", other: "# запланованих страв" },
  });

/** Named missing ingredient when one is missing ("Chybí Máslo"), count+noun for multiple. */
const missingIngredientLabel = (names: readonly string[]) => {
  if (names.length === 0) return "";
  if (names.length === 1) return t(`Chybí ${names[0]}`, `Бракує: ${names[0]}`);
  return plural({
    count: names.length,
    cs: { one: "Chybí # surovina", few: "Chybí # suroviny", other: "Chybí # surovin" },
    uk: { other: "Бракує: # інгр." },
  });
};

export const cookingTileMeta = (item: CookingCardItem) =>
  item.missingNames.length > 0
    ? missingIngredientLabel(item.missingNames)
    : multiplierText(item.batch.multiplier);

export const pantryTileMeta = (shop: Projection) => (item: PantryCardItem) =>
  amountText(shop.units)(item.row);

export const heroPresentation = (rec: ActionRecommendation): HeroPresentation => {
  switch (rec.kind) {
    case "conflicts":
      return {
        key: "conflicts",
        tone: "warn",
        icon: "sync",
        title: t("K rozhodnutí", "Потрібне рішення"),
        subtitle: conflictsCount(rec.count),
        actionLabel: t("Vyřešit", "Вирішити"),
        actionVariant: "primary",
        onAction: Msg.SelectedSection({ section: "list" }),
      };
    case "requests":
      return {
        key: "requests",
        tone: "white",
        icon: "people",
        title: t("Žádost o přístup", "Запит на доступ"),
        subtitle:
          rec.count === 1
            ? t(`${rec.firstName} · 1 čeká`, `${rec.firstName} · 1 очікує`)
            : t(
                `${rec.firstName} a další (${numberText(rec.count)})`,
                `${rec.firstName} та інші (${numberText(rec.count)})`,
              ),
        actionLabel: t("Zobrazit žádost", "Переглянути запит"),
        actionVariant: "leaf",
        onAction: Msg.SelectedSection({ section: "household" }),
      };
    case "finish":
      return {
        key: "finish",
        tone: "sage",
        icon: "check",
        title: t("Vše v košíku", "Усе в кошику"),
        subtitle: t(
          `${numberText(rec.bought)} z ${numberText(rec.bought)} koupeno`,
          `${numberText(rec.bought)} з ${numberText(rec.bought)} куплено`,
        ),
        actionLabel: t("Dokončit nákup", "Завершити покупку"),
        actionVariant: "leaf",
        onAction: Msg.ClickedHomeOpenFinish(),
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
                `${numberText(rec.remaining)} zbývá · ${numberText(rec.bought)} v košíku`,
                `${numberText(rec.remaining)} залиш. · ${numberText(rec.bought)} у кошику`,
              )
            : t(`${itemsCount(rec.remaining)} zbývá`, `${itemsCount(rec.remaining)} залишилося`),
        actionLabel: t("Přidat se k nákupu", "Приєднатися до покупки"),
        actionVariant: "primary",
        onAction: Msg.ClickedHomeJoin(),
      };
    case "review":
      return {
        key: "review",
        tone: "warn",
        icon: "calendar",
        title: t("Změněné suroviny", "Змінені інгредієнти"),
        subtitle: t(
          `${numberText(rec.count)} k potvrzení`,
          `${numberText(rec.count)} для підтвердження`,
        ),
        actionLabel: t("Zkontrolovat", "Перевірити"),
        actionVariant: "primary",
        onAction: Msg.ClickedHomeOpenKitchen(),
      };
    case "kitchen":
      return {
        key: "kitchen",
        tone: "white",
        icon: "calendar",
        title: t("Zkontrolovat kuchyni", "Перевірити кухню"),
        subtitle: plannedCount(rec.planned),
        actionLabel: t("Zkontrolovat", "Перевірити"),
        actionVariant: "leaf",
        onAction: Msg.ClickedHomeOpenKitchen(),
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
        actionVariant: "primary",
        onAction: Msg.SelectedSection({ section: "list" }),
      };
    case "plan":
      return {
        key: "plan",
        tone: "white",
        icon: "calendar",
        title: t("Naplánovat jídla", "Запланувати страви"),
        subtitle: t("0 jídel k uvaření", "0 страв до приготування"),
        actionLabel: t("Vybrat z kuchařky", "Вибрати з рецептів"),
        actionVariant: "primary",
        onAction: Msg.SelectedSection({ section: "plan" }),
      };
  }
};

export const secondaryPresentation = (rec: HomeRecommendation): SecondaryPresentation => {
  switch (rec.kind) {
    case "cooking":
      return {
        key: "cooking",
        icon: "pot",
        title: t("Vaříme", "Готуємо"),
        subtitle: mealsCount(rec.batches.length),
        onOpen: Msg.SelectedSection({ section: "cooking" }),
      };
    case "pantry":
      return {
        key: "pantry",
        icon: "shelves",
        title: t("Dochází", "Закінчується"),
        subtitle: itemsCount(rec.items.length),
        onOpen: Msg.SelectedSection({ section: "restock" }),
      };
    default: {
      const hero = heroPresentation(rec);
      return {
        key: hero.key,
        icon: hero.icon,
        title: hero.title,
        subtitle: hero.subtitle,
        onOpen: rec.kind === "join" ? Msg.SelectedSection({ section: "list" }) : hero.onAction,
      };
    }
  }
};
