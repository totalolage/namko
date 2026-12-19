import * as Arr from "effect/Array";
import { router } from "expo-router";
import { useWindowDimensions } from "react-native";
import { type EntityKind, resolveEntityAsset } from "../../../../../packages/core/src/enrichment";
import type {
  ActionRecommendation,
  HomeDashboard,
  HomeRecommendation,
  StripRecommendation,
} from "../../../../../packages/core/src/home";
import { t } from "../../locale";
import { Icon } from "../../ui/art";
import {
  FlatList,
  type FlatRowItem,
  HeroActionCard,
  HomeCanvas,
  OfflineStrip,
  QuietHero,
  StripSection,
  StripTile,
  TileAction,
  TileIconAction,
} from "../../ui/dashboard";
import { hasRail } from "../../ui/navigation";
import { cookIntent } from "../cooking/cooking";
import { useEnrichment, useLocalizedName } from "../enrichment/hooks";
import { formatNumber } from "../format";
import { PhotoSurface } from "../plan/photo-surface";
import { restockIntent, skipIntent } from "../restock/restock";
import { useHousehold, useSend } from "../session/hooks";
import { usePendingRequests } from "../session/household-requests";
import { useTabNavigation } from "../session/tab-navigation";
import { joinIntent } from "../shopping/finish";
import { rowKey } from "../shopping/list-view";
import { syncView } from "../sync/sync";
import {
  buildHomeDashboard,
  type CookingCardItem,
  cookingTileMeta,
  type HomeDestination,
  heroPresentation,
  layoutOrder,
  mealsCount,
  type PantryCardItem,
  pantryTileMeta,
  secondaryPresentation,
} from "./home";

const leaf = "#14573b";
const mildInk = "#953221";

/** Household landing dashboard with actionable recommendations, bottom-anchored on phones. */
export function HomeScreen() {
  const { list, membership, snapshot } = useHousehold();
  const pendingRequests = usePendingRequests();
  const rail = hasRail(useWindowDimensions().width);
  const sync = syncView(snapshot.client)(list);
  const dashboard = buildHomeDashboard({
    list,
    membership,
    pendingClosure: sync.pendingClosure,
    pendingRequests,
  });

  const top = dashboard.pendingClosure ? (
    <OfflineStrip
      message={t("Minulý nákup čeká na spojení", "Минула покупка чекає на з’єднання")}
    />
  ) : null;

  if (dashboard.state === "empty") return <EmptyHome rail={rail} top={top} />;
  if (dashboard.state === "caughtUp")
    return <CaughtUpHome planned={dashboard.planned} rail={rail} top={top} />;
  return <ActiveHome dashboard={dashboard} rail={rail} top={top} />;
}

function ActiveHome({
  dashboard,
  rail,
  top,
}: {
  readonly dashboard: Extract<HomeDashboard, { readonly state: "active" }>;
  readonly rail: boolean;
  readonly top: React.ReactNode;
}) {
  const ordered = layoutOrder({
    heroes: dashboard.heroes,
    strips: Arr.map(dashboard.strips, (strip) => strip.kind),
    secondary: dashboard.secondary,
    rail,
  });
  const heroes = <HeroCards heroes={ordered.heroes} />;
  const strips = <StripList kinds={ordered.strips} strips={dashboard.strips} />;
  const secondary = (
    <SecondaryRows items={dashboard.secondary} topRule={ordered.secondaryTopRule} />
  );
  return (
    <HomeCanvas title={t("Domů", "Головна")} top={top}>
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
  const send = useSend();
  const navigate = useTabNavigation();
  return (
    <>
      {Arr.map(heroes, (rec) => {
        const card = heroPresentation(rec);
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
              if (card.joinFirst) send(joinIntent);
              openDestination(card.destination, navigate);
            }}
          />
        );
      })}
    </>
  );
}

function StripList({
  kinds,
  strips,
}: {
  readonly kinds: readonly StripRecommendation["kind"][];
  readonly strips: readonly StripRecommendation[];
}) {
  const byKind = new Map(Arr.map(strips, (strip) => [strip.kind, strip] as const));
  const ordered = Arr.flatMap(kinds, (kind) => {
    const found = byKind.get(kind);
    return found === undefined ? [] : [found];
  });
  return (
    <>
      {Arr.map(ordered, (strip) => (
        <StripBlock key={strip.kind} strip={strip} />
      ))}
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
  const rows: readonly FlatRowItem[] = Arr.map(items, (rec) => {
    const item = secondaryPresentation(rec);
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
  if (
    destination === "/list" ||
    destination === "/plan" ||
    destination === "/cooking" ||
    destination === "/restock" ||
    destination === "/household"
  ) {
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
  readonly tone: "leaf" | "mild";
}) {
  const { manifest } = useEnrichment();
  const hasEnriched = resolveEntityAsset(manifest, entity.kind, entity.id, "icon") !== undefined;
  if (hasEnriched || photo !== "") {
    return <PhotoSurface compact rowSlot entity={entity} variant="icon" id={photo} label={label} />;
  }
  return <Icon name={fallback} size={22} color={tone === "mild" ? mildInk : leaf} />;
}

function CookingStrip({ batches }: { readonly batches: readonly CookingCardItem[] }) {
  const navigate = useTabNavigation();
  return (
    <StripSection
      count={formatNumber(batches.length)}
      icon="pot"
      linkLabel={t("Plán", "План")}
      onLink={() => navigate("/cooking")}
      title={t("Vaříme", "Готуємо")}
    >
      {Arr.map(batches, (item) => (
        <CookingTile key={item.batch.batch} item={item} />
      ))}
    </StripSection>
  );
}

function CookingTile({ item }: { readonly item: CookingCardItem }) {
  const send = useSend();
  const title = useLocalizedName({
    kind: "recipe",
    id: item.batch.recipe,
    fallbackName: item.batch.name,
  });
  const openBatch = () => router.push({ pathname: "/batch", params: { batch: item.batch.batch } });
  const action = item.canQuickCook ? (
    <TileAction
      icon="check"
      label={t("Uvařeno", "Приготовано")}
      onPress={() => send(cookIntent(item.batch))}
      variant="leaf"
    />
  ) : (
    <TileAction label={t("Detail ›", "Деталі ›")} onPress={openBatch} variant="warn" />
  );
  return (
    <StripTile
      art={
        <TilePhoto
          entity={{ kind: "recipe", id: item.batch.recipe }}
          fallback="pot"
          label={title}
          photo={item.photo}
          tone={item.canQuickCook ? "leaf" : "mild"}
        />
      }
      meta={cookingTileMeta(item)}
      metaTone={item.canQuickCook ? "muted" : "warn"}
      onHeaderPress={openBatch}
      title={title}
      tone={item.canQuickCook ? "neutral" : "warn"}
      actions={action}
    />
  );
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
          tone="mild"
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
      iconTone="mild"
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

function StripBlock({ strip }: { readonly strip: StripRecommendation }) {
  return strip.kind === "cooking" ? (
    <CookingStrip batches={strip.batches} />
  ) : (
    <PantryStrip items={strip.items} />
  );
}

function EmptyHome({ rail, top }: { readonly rail: boolean; readonly top: React.ReactNode }) {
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
    <HomeCanvas title={rail ? t("Kde začít?", "З чого почати?") : t("Domů", "Головна")} top={top}>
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

function CaughtUpHome({
  planned,
  rail,
  top,
}: {
  readonly planned: number;
  readonly rail: boolean;
  readonly top: React.ReactNode;
}) {
  const navigate = useTabNavigation();
  const rows: readonly FlatRowItem[] = [
    {
      key: "plan",
      icon: "calendar",
      title: t("Plán jídel", "План страв"),
      subtitle: mealsCount(planned),
      onPress: () => navigate("/cooking"),
    },
    {
      key: "add",
      icon: "plus",
      title: t("Přidat položku", "Додати товар"),
      subtitle: t("Na seznam", "До списку"),
      onPress: () => router.push("/add"),
    },
  ];
  return (
    <HomeCanvas title={t("Domů", "Головна")} top={top}>
      <QuietHero
        subtitle={
          planned > 0 ? t(`${mealsCount(planned)} v plánu`, `${mealsCount(planned)} у плані`) : ""
        }
        title={t("Vše je připraveno", "Усе готово")}
        variant="caughtUp"
      />
      <FlatList items={rows} topRule={rail ? "omit" : "show"} />
    </HomeCanvas>
  );
}
