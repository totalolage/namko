import * as Arr from "effect/Array";
import * as Str from "effect/String";
import {
  type ActionRecommendation,
  type HomeDashboard,
  type HomeRecommendation,
  homeDashboard,
  type PantryCardItem,
  type PendingRequest,
} from "../../../../packages/core/src/home";
import type { Members } from "../household";
import { t } from "../locale";
import { amountText, numberText, type Projection, plural } from "../present";
import type { AppMessage } from "./messages";
import { Msg } from "./messages";
import type { AppModel } from "./model";

export type { PantryCardItem };

export type HomeIcon =
  | "cart"
  | "pot"
  | "shelves"
  | "book"
  | "people"
  | "check"
  | "plus"
  | "sync"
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
    pendingRequests: pendingRequestsOf(input.model.members),
  });

const itemsCount = (count: number) =>
  plural({
    count,
    cs: { one: "# položka", few: "# položky", other: "# položek" },
    uk: { one: "# товар", few: "# товари", other: "# товарів" },
  });

const conflictsCount = (count: number) =>
  plural({
    count,
    cs: { one: "# konflikt", few: "# konflikty", other: "# konfliktů" },
    uk: { one: "# конфлікт", few: "# конфлікти", other: "# конфліктів" },
  });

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
        onAction: Msg.SelectedHouseholdView({ view: "members" }),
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
  }
};

export const secondaryPresentation = (rec: HomeRecommendation): SecondaryPresentation => {
  switch (rec.kind) {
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
        onOpen: hero.onAction,
      };
    }
  }
};
