import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { router } from "expo-router";
import { type ComponentRef, type ReactNode, type RefObject, useRef, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { t } from "../../locale";
import { AnchoredList } from "../../ui/anchored-list";
import { Icon, PlaceholderIcon } from "../../ui/art";
import { Button } from "../../ui/button";
import { cn } from "../../ui/cn";
import { GroceryRow } from "../../ui/grocery";
import { EmptyState, Page, Progress } from "../../ui/layout";
import { pageMetrics } from "../../ui/navigation";
import { Note, type NoteProps } from "../../ui/note";
import { Choice, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import type { Buy, List, Row } from "../core";
import { useLocalizedName } from "../enrichment/hooks";
import { freshId } from "../ids";
import { ItemIcon } from "../plan/photo-surface";
import { useHousehold, useSend } from "../session/hooks";
import { useTabNavigation } from "../session/tab-navigation";
import { listStatus, syncView } from "../sync/sync";
import { Completion } from "./completion";
import { joinIntent } from "./finish";
import {
  arrivalOrder,
  basketAmount,
  type ListView,
  listView,
  moveIntent,
  progress,
  rowAmount,
  rowKey,
} from "./list-view";
import { tap, undo } from "./purchase";
import { PurchaseToast } from "./purchase-feedback";
import { ShoppingRow } from "./shopping-row";
import { useLatestPurchase, useRecordPurchase } from "./use-purchase";
import { useRemove } from "./use-remove";

const leaf = "#14573b";
const openRow = (row: Row) =>
  router.push({ pathname: "/item", params: { item: row.item, unit: row.unit } });
const openSizes = (row: Row) =>
  router.push({ pathname: "/buy", params: { item: row.item, unit: row.unit } });

function photoOf(
  photos: List["itemPhotos"],
  item: string,
  name: string,
  ref?: RefObject<ComponentRef<typeof View> | null>,
) {
  return (
    <View
      ref={ref}
      collapsable={false}
      pointerEvents="none"
      className="size-10 overflow-hidden rounded-lg"
    >
      <ItemIcon item={item} photos={photos} label={t(`Fotka: ${name}`, `Фото: ${name}`)} />
    </View>
  );
}

/** L0: an empty household or a cleared list. The catalog is never seeded. */
function EmptyList() {
  const navigate = useTabNavigation();
  return (
    <Page footer={<AddButton />} title={t("První nákup", "Перша покупка")}>
      <EmptyState symbol="bag" message={t("Nákupní seznam je prázdný", "Список покупок порожній")}>
        <Section>
          <Choice
            icon="book"
            onPress={() => navigate("/plan")}
            title={t("Přidat první recept", "Додати перший рецепт")}
          />
          <Choice
            icon="stock"
            onPress={() => navigate("/restock")}
            title={t("Doplnit zásoby", "Поповнити запаси")}
          />
        </Section>
      </EmptyState>
    </Page>
  );
}

function ConflictButton() {
  return (
    <Button
      label={t("K rozhodnutí", "Потрібне рішення")}
      onPress={() => router.push("/sync")}
      variant="plain"
    />
  );
}

function SaveFailure({ size }: Pick<NoteProps, "size">) {
  return (
    <Note
      body={t("Zkuste to prosím znovu.", "Спробуйте ще раз.")}
      {...(size !== undefined && { size })}
      title={t("Změnu se nepodařilo uložit", "Не вдалося зберегти зміну")}
      tone="warn"
    />
  );
}

interface StatusProps {
  readonly view: ListView;
  readonly status: ReturnType<typeof listStatus>;
}

function Notices({ status }: Pick<StatusProps, "status">) {
  return (
    <>
      {/* While rows remain, the footer shows these without resizing the list. */}
      {status.showConflict && <ConflictButton />}
      {status.showFailure && <SaveFailure />}
    </>
  );
}

/** Joining and finishing share one place, so a first tick never resizes the list. */
function TripButton({ view }: { readonly view: ListView }) {
  const send = useSend();
  if (view.everythingBought) return null;
  if (view.joined)
    return (
      <Button
        label={t("Dokončit", "Завершити")}
        onPress={() => router.push("/finish")}
        size="fit"
        variant="plain"
      />
    );
  if (view.othersShopping === 0) return null;
  return (
    <Button
      label={t("Přidat se k nákupu", "Приєднатися до покупки")}
      onPress={() => send(joinIntent)}
      size="fit"
      variant="plain"
    />
  );
}

/** Stays on one line, so the list below keeps its size when someone starts shopping. */
function TripStatus({ view }: { readonly view: ListView }) {
  const counts = t(
    `Zbývá ${view.outstanding.length} · V košíku ${view.basket.length}`,
    `Залишилось ${view.outstanding.length} · У кошику ${view.basket.length}`,
  );
  const invited = view.othersShopping > 0 && !view.joined && !view.everythingBought;
  return (
    <Text lines={1} variant="small">
      {invited ? `${counts} · ${t("Někdo už nakupuje", "Хтось уже купує")}` : counts}
    </Text>
  );
}

function ListTop({ view, status }: StatusProps) {
  return (
    <View className="gap-2 px-5 pb-1 pt-4">
      <View className="min-h-11 flex-row items-center justify-between gap-3">
        <Text variant="heading">{t("Nákup", "Покупки")}</Text>
        <TripButton view={view} />
      </View>
      <Notices status={status} />
      <Progress
        label={t(`Koupeno ${view.done} z ${view.total}`, `Куплено ${view.done} з ${view.total}`)}
        value={progress(view)}
      />
      <TripStatus view={view} />
    </View>
  );
}

interface PendingProps {
  readonly list: List;
  readonly view: ListView;
}

function useTick(row: Row) {
  const record = useRecordPurchase();
  const photo = useRef<ComponentRef<typeof View>>(null);
  const tick = () => {
    const intent = tap(freshId)(row);
    if (intent === undefined) openSizes(row);
    else record(intent, photo.current?.getBoundingClientRect());
  };
  return { photo, tick };
}

function PendingRow({
  list,
  view,
  row,
  index,
}: PendingProps & { readonly row: Row; readonly index: number }) {
  const send = useSend();
  const remove = useRemove();
  const { photo, tick } = useTick(row);
  const displayName = useLocalizedName({
    kind: "ingredient",
    id: row.item,
    fallbackName: row.name,
  });
  const move = (to: number) => {
    const intent = moveIntent({ rows: list.rows, row, to });
    if (intent !== undefined) send(intent);
  };
  return (
    <ShoppingRow
      index={index}
      amount={rowAmount(row)}
      name={displayName}
      next={row === view.next}
      onHold={() => openSizes(row)}
      onEdit={() => openRow(row)}
      onDelete={() => remove(row)}
      onMove={move}
      onTick={tick}
      photo={photoOf(list.itemPhotos, row.item, displayName, photo)}
    />
  );
}

function Todo({ view, list }: PendingProps) {
  // A restored completed trip shows the check without replaying the burst.
  const [startedComplete, setStartedComplete] = useState(view.everythingBought);
  if (view.everythingBought) return <Completion celebrate={startedComplete === false} />;
  if (startedComplete === true) setStartedComplete(false);
  return Arr.map(view.outstanding, (row, index) => (
    <PendingRow key={rowKey(row)} list={list} view={view} row={row} index={index} />
  ));
}

function AddButton({ compact = false }: { readonly compact?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("Přidat položku", "Додати товар")}
      onPress={() => router.push("/add")}
      className="h-12 items-center justify-center rounded-control bg-soft active:bg-sage"
      style={{ width: compact ? 52 : "100%" }}
    >
      <Icon name="plus" color={leaf} size={28} />
    </Pressable>
  );
}

function BasketRow({
  buy,
  fallbackName,
  photos,
  onUndo,
}: {
  readonly buy: Buy;
  readonly fallbackName: string;
  readonly photos: List["itemPhotos"];
  readonly onUndo: () => void;
}) {
  const name = useLocalizedName({
    kind: "ingredient",
    id: buy.item,
    fallbackName,
  });
  return (
    <GroceryRow
      amount={basketAmount(buy)}
      checked
      name={name}
      next={false}
      onTick={onUndo}
      photo={photoOf(photos, buy.item, name)}
    />
  );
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
        <PlaceholderIcon name="cart" size={32} />
      </View>
    );
  return (
    <>
      <Text variant="title">{t("V košíku", "У кошику")}</Text>
      {Arr.map(basket, (buy) => (
        <BasketRow
          key={buy.purchase}
          buy={buy}
          fallbackName={catalog.get(buy.item) ?? buy.item}
          photos={photos}
          onUndo={() => send(undo(buy))}
        />
      ))}
    </>
  );
}

/** What the footer shows beside the add button, if anything. All have the same height. */
function footerAction({ view, status }: StatusProps) {
  if (view.everythingBought)
    return (
      <Button
        variant="go"
        label={t("Dokončit nákup", "Завершити покупку")}
        onPress={() => router.push("/finish")}
      />
    );
  if (status.failed) return <SaveFailure size="compact" />;
  return status.conflict ? <ConflictButton /> : undefined;
}

function Footer(status: { readonly action: ReactNode; readonly toast: ReactNode }) {
  const { width } = useWindowDimensions();
  const action = status.action;
  const slot = action ?? status.toast;
  return (
    <View
      className={cn(
        "flex-row items-center gap-2.5 border-t border-line bg-paper",
        pageMetrics(width).footer,
      )}
    >
      <AddButton compact={slot !== null} />
      {slot !== null && <View className="flex-1">{slot}</View>}
    </View>
  );
}

function useArrivalOrder(basket: readonly Buy[]): readonly Buy[] {
  const [shown, setShown] = useState<readonly string[]>([]);
  const order = arrivalOrder(shown)(Arr.map(basket, (buy) => buy.purchase));
  if (order !== shown) setShown(order);
  return Arr.sortBy(Order.mapInput(Order.Number, (buy: Buy) => order.indexOf(buy.purchase)))(
    basket,
  );
}

function useToast(basket: readonly Buy[], list: List) {
  const receipt = useLatestPurchase(basket);
  return receipt === undefined ? null : (
    <PurchaseToast key={receipt.buy.purchase} {...receipt} list={list} />
  );
}

/** L1 shared list, L7 bought and undo, L8 shopping together, L9 everything bought, S1, S2. */
export function ListScreen() {
  const { list, membership, snapshot } = useHousehold();
  const view = listView(membership)(list);
  const basket = useArrivalOrder(view.basket);
  const toast = useToast(basket, list);
  const sync = syncView(snapshot.client)(list);
  const status = listStatus({
    view,
    sync,
    failed: snapshot.failed,
    purchases: list.purchases.length,
  });
  const action = footerAction({ view, status });
  if (status.empty) return <EmptyList />;
  return (
    <View className="flex-1 bg-paper">
      <ListTop status={status} view={view} />
      <View className="flex-1">
        <AnchoredList
          basket={<Basket basket={basket} catalog={list.catalog} photos={list.itemPhotos} />}
          label={t("Položky", "Товари")}
          purchaseCount={view.basket.length}
          rows={Arr.map(view.outstanding, rowKey)}
          todo={<Todo list={list} view={view} />}
        />
        {action !== undefined && toast !== null && (
          <View className="absolute bottom-2 inset-x-4">{toast}</View>
        )}
      </View>
      <Footer toast={toast} action={action} />
    </View>
  );
}
