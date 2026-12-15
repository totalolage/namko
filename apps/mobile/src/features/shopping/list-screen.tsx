import * as Arr from "effect/Array";
import { router } from "expo-router";
import { View } from "react-native";
import { AnchoredList } from "../../ui/anchored-list";
import { Button } from "../../ui/button";
import { GroceryRow } from "../../ui/grocery";
import { Hero, Page, Pair, Progress, Stack } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import type { Buy, List, Row } from "../core";
import { formatPurchase } from "../format";
import { freshId } from "../ids";
import { useHousehold, useSend } from "../session/hooks";
import { type SyncView, syncView } from "../sync/sync";
import { joinIntent } from "./finish";
import { type ListView, listView, progress, rowAmount, rowDetail, rowKey } from "./list-view";
import { tap, undo } from "./purchase";

const openRow = (row: Row) =>
  router.push({ pathname: "/item", params: { item: row.item, unit: row.unit } });
const openSizes = (row: Row) =>
  router.push({ pathname: "/buy", params: { item: row.item, unit: row.unit } });

/** L0: an empty household or a cleared list. The catalog is never seeded. */
function EmptyList() {
  return (
    <Page
      footer={<Button label="+ Přidat položku" onPress={() => router.push("/add")} />}
      title="První nákup"
    >
      <Hero symbol="bag" />
      <Text>Co doma chybí? Začněte jednou položkou nebo vyberte jídla na příští dny.</Text>
      <Section>
        <Choice onPress={() => router.navigate("/plan")} icon="plan" title="Přidat první recept" />
        <Choice onPress={() => router.navigate("/restock")} icon="stock" title="Doplnit zásoby" />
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
          body="Na nový seznam už můžete přidávat."
          title="Minulý nákup čeká na spojení"
          tone="warn"
        >
          <Button
            label="Zobrazit změny"
            onPress={() => router.push("/sync")}
            size="fit"
            variant="link"
          />
        </Note>
      )}
      {sync.offline && !sync.pendingClosure && (
        <Note
          body="Nákup zůstává v telefonu. Změny odešleme po připojení."
          title="Bez připojení"
          tone="warn"
        />
      )}
      {failed && (
        <Note body="Zkuste to prosím znovu." title="Změnu se nepodařilo uložit" tone="warn" />
      )}
      {view.othersShopping > 0 && !view.joined && (
        <Note
          body="Přidejte se tlačítkem nebo označte první položku."
          title="Někdo už nakupuje"
          tone="good"
        >
          <Button
            label="Přidat se k nákupu"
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
        <Text variant="heading">Nákup</Text>
        {view.joined && (
          <Button
            label="Dokončit"
            onPress={() => router.push("/finish")}
            size="fit"
            variant="plain"
          />
        )}
      </View>
      <Notices failed={failed} sync={sync} view={view} />
      <Progress label={`Koupeno ${view.done} z ${view.total}`} value={progress(view)} />
      <Text variant="small">{`Zbývá ${view.outstanding.length} · V košíku ${view.basket.length}`}</Text>
    </View>
  );
}

function Todo({ view }: { readonly view: ListView }) {
  const send = useSend();
  const onTick = (row: Row) => {
    const action = tap(freshId)(row);
    if (action.kind === "buy") send(action.intent);
    else openSizes(row);
  };
  if (view.everythingBought)
    return (
      <Stack>
        <Hero symbol="bag" />
        <Text variant="title">Vše je v košíku</Text>
        <Button label="Dokončit nákup" onPress={() => router.push("/finish")} />
      </Stack>
    );
  return (
    <>
      {Arr.map(view.outstanding, (row) => (
        <GroceryRow
          amount={rowAmount(row)}
          checked={false}
          detail={rowDetail(view.basket)(row)}
          key={rowKey(row)}
          name={row.name}
          next={row === view.next}
          onHold={() => openSizes(row)}
          onOpen={() => openRow(row)}
          onTick={() => onTick(row)}
        />
      ))}
    </>
  );
}

function Basket({
  basket,
  catalog,
}: {
  readonly basket: readonly Buy[];
  readonly catalog: List["catalog"];
}) {
  const send = useSend();
  return (
    <>
      <Text variant="title">V košíku</Text>
      {basket.length === 0 && (
        <Text variant="small">Zatím nic. Odškrtnuté položky se objeví tady.</Text>
      )}
      {Arr.map(basket, (buy) => (
        <GroceryRow
          amount={formatPurchase(buy)}
          checked
          detail=""
          key={buy.purchase}
          name={catalog.get(buy.item) ?? buy.item}
          next={false}
          onHold={() => send(undo(buy))}
          onOpen={() => send(undo(buy))}
          onTick={() => send(undo(buy))}
        />
      ))}
    </>
  );
}

/** L1 shared list, L7 bought and undo, L8 shopping together, L9 everything bought, S1, S2. */
export function ListScreen() {
  const { list, membership, snapshot } = useHousehold();
  const view = listView(membership)(list);
  const sync = syncView(snapshot.client)(list);
  if (view.empty && !sync.pendingClosure && list.purchases.length === 0) return <EmptyList />;
  return (
    <View className="flex-1 bg-paper">
      <ListTop failed={snapshot.failed} sync={sync} view={view} />
      <AnchoredList
        basket={<Basket basket={view.basket} catalog={list.catalog} />}
        label="Položky"
        todo={<Todo view={view} />}
      />
      <View className="border-t border-line px-5 py-3">
        <Pair>
          <View className="flex-1">
            <Button label="+ Přidat položku" onPress={() => router.push("/add")} />
          </View>
          <Button
            accessibilityLabel={`Synchronizace, čeká ${snapshot.client.pending}`}
            label={snapshot.client.pending > 0 ? `⟳ ${snapshot.client.pending}` : "⟳"}
            onPress={() => router.push("/sync")}
            size="fit"
            variant="plain"
          />
        </Pair>
      </View>
    </View>
  );
}
