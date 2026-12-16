import * as Arr from "effect/Array";
import { router } from "expo-router";
import { View } from "react-native";
import { t } from "../../locale";
import { AnchoredList } from "../../ui/anchored-list";
import { Icon } from "../../ui/art";
import { Button } from "../../ui/button";
import { Food } from "../../ui/food";
import { GroceryRow } from "../../ui/grocery";
import { Hero, Page, Progress, Stack } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import type { Buy, List, Row } from "../core";
import { formatPurchase } from "../format";
import { freshId } from "../ids";
import { ItemPhoto } from "../plan/item-photo";
import { useHousehold, useSend } from "../session/hooks";
import { type SyncView, syncView } from "../sync/sync";
import { joinIntent } from "./finish";
import { type ListView, listView, progress, rowAmount, rowDetail, rowKey } from "./list-view";
import { tap, undo } from "./purchase";
import { SwipeRow } from "./swipe-row";
import { useRemove } from "./use-remove";

const openRow = (row: Row) =>
  router.push({ pathname: "/item", params: { item: row.item, unit: row.unit } });
const openSizes = (row: Row) =>
  router.push({ pathname: "/buy", params: { item: row.item, unit: row.unit } });

/** An item's photo in place of its illustration, which stays while the photo is unavailable. */
function photoOf(photos: List["itemPhotos"], item: string, name: string) {
  const id = photos.get(item);
  if (id === undefined) return;
  return <ItemPhoto fallback={<Food name={name} />} id={id} name={name} />;
}

/** L0: an empty household or a cleared list. The catalog is never seeded. */
function EmptyList() {
  return (
    <Page
      footer={
        <Button
          icon="plus"
          label={t("Přidat položku", "Додати товар")}
          onPress={() => router.push("/add")}
        />
      }
      title={t("První nákup", "Перша покупка")}
    >
      <Hero symbol="bag" />
      <Text>
        {t(
          "Co doma chybí? Začněte jednou položkou nebo vyberte jídla na příští dny.",
          "Чого бракує вдома? Почніть з одного товару або виберіть страви на найближчі дні.",
        )}
      </Text>
      <Section>
        <Choice
          icon="plan"
          onPress={() => router.navigate("/plan")}
          title={t("Přidat první recept", "Додати перший рецепт")}
        />
        <Choice
          icon="stock"
          onPress={() => router.navigate("/restock")}
          title={t("Doplnit zásoby", "Поповнити запаси")}
        />
      </Section>
    </Page>
  );
}

function Notices({
  view,
  sync,
  failed,
}: {
  readonly view: ListView;
  readonly sync: SyncView;
  readonly failed: boolean;
}) {
  const send = useSend();
  return (
    <>
      {sync.pendingClosure && (
        <Note
          body={t("Na nový seznam už můžete přidávat.", "До нового списку вже можна додавати.")}
          title={t("Minulý nákup čeká na spojení", "Минула покупка чекає на з’єднання")}
          tone="warn"
        />
      )}
      {sync.conflicts.length > 0 && (
        <Button
          label={t("K rozhodnutí", "Потрібне рішення")}
          onPress={() => router.push("/sync")}
          variant="plain"
        />
      )}
      {failed && (
        <Note
          body={t("Zkuste to prosím znovu.", "Спробуйте ще раз.")}
          title={t("Změnu se nepodařilo uložit", "Не вдалося зберегти зміну")}
          tone="warn"
        />
      )}
      {view.othersShopping > 0 && !view.joined && (
        <Note
          body={t(
            "Přidejte se tlačítkem nebo označte první položku.",
            "Приєднайтеся кнопкою або відмітьте перший товар.",
          )}
          title={t("Někdo už nakupuje", "Хтось уже купує")}
          tone="good"
        >
          <Button
            label={t("Přidat se k nákupu", "Приєднатися до покупки")}
            onPress={() => send(joinIntent)}
            size="fit"
            variant="link"
          />
        </Note>
      )}
    </>
  );
}

function ListTop({
  view,
  sync,
  failed,
}: {
  readonly view: ListView;
  readonly sync: SyncView;
  readonly failed: boolean;
}) {
  return (
    <View className="gap-2 px-5 pb-1 pt-4">
      <View className="flex-row items-center justify-between gap-3">
        <Text variant="heading">{t("Nákup", "Покупки")}</Text>
        {view.joined && (
          <Button
            label={t("Dokončit", "Завершити")}
            onPress={() => router.push("/finish")}
            size="fit"
            variant="plain"
          />
        )}
      </View>
      <Notices failed={failed} sync={sync} view={view} />
      <Progress
        label={t(`Koupeno ${view.done} z ${view.total}`, `Куплено ${view.done} з ${view.total}`)}
        value={progress(view)}
      />
      <Text variant="small">
        {t(
          `Zbývá ${view.outstanding.length} · V košíku ${view.basket.length}`,
          `Залишилось ${view.outstanding.length} · У кошику ${view.basket.length}`,
        )}
      </Text>
    </View>
  );
}

function Todo({ view, photos }: { readonly view: ListView; readonly photos: List["itemPhotos"] }) {
  const onTick = useTick();
  const remove = useRemove();
  if (view.everythingBought)
    return (
      <Stack>
        <Hero symbol="bag" />
        <Text variant="title">{t("Vše je v košíku", "Усе в кошику")}</Text>
        <Button
          label={t("Dokončit nákup", "Завершити покупку")}
          onPress={() => router.push("/finish")}
        />
      </Stack>
    );
  return (
    <>
      {Arr.map(view.outstanding, (row) => (
        <SwipeRow key={rowKey(row)} name={row.name} onDelete={() => remove(row)}>
          <GroceryRow
            amount={rowAmount(row)}
            checked={false}
            detail={rowDetail(view.basket)(row)}
            name={row.name}
            next={row === view.next}
            onHold={() => openSizes(row)}
            onOpen={() => openRow(row)}
            onTick={() => onTick(row)}
            photo={photoOf(photos, row.item, row.name)}
          />
        </SwipeRow>
      ))}
    </>
  );
}

function useTick() {
  const send = useSend();
  return (row: Row) => {
    const action = tap(freshId)(row);
    if (action.kind === "buy") send(action.intent);
    else openSizes(row);
  };
}

function Basket({
  basket,
  catalog,
  photos,
}: {
  readonly basket: readonly Buy[];
  readonly catalog: List["catalog"];
  readonly photos: List["itemPhotos"];
}) {
  const send = useSend();
  if (basket.length === 0)
    return (
      <View
        accessible
        accessibilityLabel={t("Prázdný košík", "Порожній кошик")}
        accessibilityRole="image"
        className="items-center"
      >
        <Icon name="cartOff" size={32} />
      </View>
    );
  return (
    <>
      <Text variant="title">{t("V košíku", "У кошику")}</Text>
      {Arr.map(basket, (buy) => {
        const name = catalog.get(buy.item) ?? buy.item;
        return (
          <GroceryRow
            amount={formatPurchase(buy)}
            checked
            detail=""
            key={buy.purchase}
            name={name}
            next={false}
            onHold={() => send(undo(buy))}
            onOpen={() => send(undo(buy))}
            onTick={() => send(undo(buy))}
            photo={photoOf(photos, buy.item, name)}
          />
        );
      })}
    </>
  );
}

/** L1 shared list, L7 bought and undo, L8 shopping together, L9 everything bought, S1, S2. */
export function ListScreen() {
  const { list, membership, snapshot } = useHousehold();
  const view = listView(membership)(list);
  const sync = syncView(snapshot.client)(list);
  if (
    view.empty &&
    !sync.pendingClosure &&
    sync.conflicts.length === 0 &&
    !snapshot.failed &&
    list.purchases.length === 0
  )
    return <EmptyList />;
  return (
    <View className="flex-1 bg-paper">
      <ListTop failed={snapshot.failed} sync={sync} view={view} />
      <AnchoredList
        basket={<Basket basket={view.basket} catalog={list.catalog} photos={list.itemPhotos} />}
        label={t("Položky", "Товари")}
        todo={<Todo photos={list.itemPhotos} view={view} />}
      />
      <View className="border-t border-line px-5 py-3">
        <Button
          icon="plus"
          label={t("Přidat položku", "Додати товар")}
          onPress={() => router.push("/add")}
        />
      </View>
    </View>
  );
}
