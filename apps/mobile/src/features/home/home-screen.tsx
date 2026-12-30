import * as Arr from "effect/Array";
import { router } from "expo-router";
import { useWindowDimensions } from "react-native";
import { type EntityKind, resolveEntityAsset } from "../../../../../packages/core/src/enrichment";
import type {
  ActionRecommendation,
  HomeDashboard,
  HomeRecommendation,
} from "../../../../../packages/core/src/home";
import { t } from "../../locale";
import { Icon } from "../../ui/art";
import {
  FlatList,
  type FlatRowItem,
  HeroActionCard,
  HomeCanvas,
  QuietHero,
  StripSection,
  StripTile,
  TileAction,
  TileIconAction,
} from "../../ui/dashboard";
import { hasRail } from "../../ui/navigation";
import { useEnrichment, useLocalizedName } from "../enrichment/hooks";
import { formatNumber } from "../format";
import { PhotoSurface } from "../plan/photo-surface";
import { restockIntent, skipIntent } from "../restock/restock";
import { useHousehold, useSend } from "../session/hooks";
import { usePendingRequests } from "../session/household-requests";
import { useTabNavigation } from "../session/tab-navigation";
import { rowKey } from "../shopping/list-view";
import {
  buildHomeDashboard,
  type HomeDestination,
  heroPresentation,
  layoutOrder,
  type PantryCardItem,
  pantryTileMeta,
  secondaryPresentation,
} from "./home";

const leaf = "#14573b";
const brandInk = "#a84300";

/** Household landing dashboard with actionable recommendations, bottom-anchored on phones. */
export function HomeScreen() {
  const { list, membership } = useHousehold();
  const pendingRequests = usePendingRequests();
  const rail = hasRail(useWindowDimensions().width);
  const dashboard = buildHomeDashboard({
    list,
    membership,
    pendingRequests,
  });

  if (dashboard.state === "empty") return <EmptyHome rail={rail} />;
  if (dashboard.state === "caughtUp") return <CaughtUpHome rail={rail} />;
  return <ActiveHome dashboard={dashboard} rail={rail} />;
}

function ActiveHome({
  dashboard,
  rail,
}: {
  readonly dashboard: Extract<HomeDashboard, { readonly state: "active" }>;
  readonly rail: boolean;
}) {
  const ordered = layoutOrder({
    heroes: dashboard.heroes,
    strips: dashboard.strips,
    secondary: dashboard.secondary,
    rail,
  });
  const heroes = <HeroCards heroes={ordered.heroes} />;
  const strips = Arr.map(ordered.strips, (strip) => (
    <PantryStrip key={strip.kind} items={strip.items} />
  ));
  const secondary = (
    <SecondaryRows items={dashboard.secondary} topRule={ordered.secondaryTopRule} />
  );
  return (
    <HomeCanvas title={t("Domů", "Головна")}>
      {rail ? (
        <>
          {heroes}
          {strips}
          {secondary}
        </>
      ) : (
        <>
          {secondary}
          {strips}
          {heroes}
        </>
      )}
    </HomeCanvas>
  );
}

function HeroCards({ heroes }: { readonly heroes: readonly ActionRecommendation[] }) {
  const navigate = useTabNavigation();
  const requests = usePendingRequests();
  return (
    <>
      {Arr.map(heroes, (rec) => {
        const card = heroPresentation({ rec, requests });
        return (
          <HeroActionCard
            key={card.key}
            actionIcon={card.actionIcon}
            actionLabel={card.actionLabel}
            actionVariant={card.actionVariant}
            icon={card.icon}
            subtitle={card.subtitle}
            title={card.title}
            tone={card.tone}
            onAction={() => {
              openDestination(card.destination, navigate);
            }}
          />
        );
      })}
    </>
  );
}

function SecondaryRows({
  items,
  topRule,
}: {
  readonly items: readonly HomeRecommendation[];
  readonly topRule: "show" | "omit";
}) {
  const navigate = useTabNavigation();
  const requests = usePendingRequests();
  const rows: readonly FlatRowItem[] = Arr.map(items, (rec) => {
    const item = secondaryPresentation({ rec, requests });
    return {
      key: item.key,
      icon: item.icon,
      title: item.title,
      subtitle: item.subtitle,
      onPress: () => openDestination(item.destination, navigate),
    };
  });
  return <FlatList items={rows} topRule={topRule} />;
}

function openDestination(
  destination: HomeDestination,
  navigateTab: ReturnType<typeof useTabNavigation>,
) {
  if (destination === "/list" || destination === "/restock") {
    navigateTab(destination);
    return;
  }
  router.push(destination);
}

function TilePhoto({
  entity,
  photo,
  label,
  fallback,
  tone,
}: {
  readonly entity: { readonly kind: EntityKind; readonly id: string };
  readonly photo: string;
  readonly label: string;
  readonly fallback: "pot" | "bag";
  readonly tone: "leaf" | "brand";
}) {
  const { manifest } = useEnrichment();
  const hasEnriched = resolveEntityAsset(manifest, entity.kind, entity.id, "icon") !== undefined;
  if (hasEnriched || photo !== "") {
    return <PhotoSurface compact rowSlot entity={entity} variant="icon" id={photo} label={label} />;
  }
  return <Icon name={fallback} size={22} color={tone === "brand" ? brandInk : leaf} />;
}

function PantryTile({ item }: { readonly item: PantryCardItem }) {
  const send = useSend();
  const title = useLocalizedName({
    kind: "ingredient",
    id: item.row.item,
    fallbackName: item.row.name,
  });
  return (
    <StripTile
      art={
        <TilePhoto
          entity={{ kind: "ingredient", id: item.row.item }}
          fallback="bag"
          label={title}
          photo={item.photo}
          tone="brand"
        />
      }
      meta={pantryTileMeta(item)}
      title={title}
      actions={
        <>
          <TileAction
            icon="plus"
            label={t("Přidat", "Додати")}
            onPress={() => send(restockIntent(item.row))}
            variant="leaf"
          />
          <TileIconAction
            icon="close"
            label={t("Tentokrát ne", "Цього разу ні")}
            onPress={() => send(skipIntent(false)(item.row))}
          />
        </>
      }
    />
  );
}

function PantryStrip({ items }: { readonly items: readonly PantryCardItem[] }) {
  const navigate = useTabNavigation();
  return (
    <StripSection
      count={formatNumber(items.length)}
      icon="shelves"
      iconTone="brand"
      linkLabel={t("Spíž", "Комора")}
      onLink={() => navigate("/restock")}
      title={t("Dochází", "Закінчується")}
    >
      {Arr.map(items, (item) => (
        <PantryTile key={rowKey(item.row)} item={item} />
      ))}
    </StripSection>
  );
}

function EmptyHome({ rail }: { readonly rail: boolean }) {
  const secondary: readonly FlatRowItem[] = [
    {
      key: "add-item",
      icon: "plus",
      title: t("Přidat první položku", "Додати перший товар"),
      subtitle: t("Nákup", "Покупки"),
      onPress: () => router.push("/add"),
    },
    {
      key: "invite",
      icon: "people",
      title: t("Pozvat člena", "Запросити учасника"),
      subtitle: t("Domácnost", "Домівка"),
      onPress: () => router.push("/invite"),
    },
  ];
  const hero = (
    <HeroActionCard
      actionIcon="plus"
      actionLabel={t("Nový recept", "Новий рецепт")}
      icon="book"
      onAction={() => router.push("/recipe-edit")}
      subtitle={t("Kuchařka je prázdná", "Рецептів ще немає")}
      title={t("Přidat první recept", "Додати перший рецепт")}
      tone="warm"
    />
  );
  return (
    <HomeCanvas title={rail ? t("Kde začít?", "З чого почати?") : t("Domů", "Головна")}>
      {!rail && <QuietHero title={t("Kde začít?", "З чого почати?")} variant="empty" />}
      {rail ? (
        <>
          {hero}
          <FlatList items={secondary} topRule="omit" />
        </>
      ) : (
        <>
          <FlatList items={secondary} topRule="show" />
          {hero}
        </>
      )}
    </HomeCanvas>
  );
}

function CaughtUpHome({ rail }: { readonly rail: boolean }) {
  const rows: readonly FlatRowItem[] = [
    {
      key: "add",
      icon: "plus",
      title: t("Přidat položku", "Додати товар"),
      subtitle: t("Na seznam", "До списку"),
      onPress: () => router.push("/add"),
    },
  ];
  return (
    <HomeCanvas title={t("Domů", "Головна")}>
      <QuietHero title={t("Vše je připraveno", "Усе готово")} variant="caughtUp" />
      <FlatList items={rows} topRule={rail ? "omit" : "show"} />
    </HomeCanvas>
  );
}
