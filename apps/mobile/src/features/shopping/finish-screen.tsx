import * as Arr from "effect/Array";
import { router } from "expo-router";
import { useState } from "react";
import { Button } from "../../ui/button";
import { Hero, Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Row as Line, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { cookingQueue } from "../cooking/cooking";
import type { List } from "../core";
import { formatPurchase } from "../format";
import { formatMultiplier } from "../plan/plan";
import { useHousehold, useSend } from "../session/hooks";
import { type FinishView, finishIntent, finishView, joinIntent } from "./finish";
import { rowAmount, rowKey } from "./list-view";

function Carry({ view }: { readonly view: FinishView }) {
  return (
    <Section>
      {Arr.map(view.carry, (row) => (
        <Line
          end={rowAmount(row)}
          key={rowKey(row)}
          onPress={() =>
            router.push({ pathname: "/item", params: { item: row.item, unit: row.unit } })
          }
          title={row.name}
        />
      ))}
    </Section>
  );
}

function Bought({ view, list }: { readonly view: FinishView; readonly list: List }) {
  return (
    <>
      <Text variant="title">Koupeno</Text>
      <Section>
        {Arr.map(view.bought, (buy) => (
          <Line
            end={formatPurchase(buy)}
            key={buy.purchase}
            title={list.catalog.get(buy.item) ?? buy.item}
          />
        ))}
      </Section>
    </>
  );
}

function Review({
  view,
  list,
  solo,
}: {
  readonly view: FinishView;
  readonly list: List;
  readonly solo: boolean;
}) {
  const send = useSend();
  return (
    <Page
      footer={
        <Button
          label={solo ? "Dokončit nákup" : "Dokončit za sebe"}
          onPress={() => send(finishIntent(false))}
        />
      }
      onBack={router.back}
      title="Dokončit nákup?"
    >
      {solo && (
        <Note
          body="Ostatní jen upravovali seznam. Na jejich potvrzení nemusíte čekat."
          title="Nakupujete sami"
          tone="good"
        />
      )}
      <Text>
        {view.carry.length > 0
          ? "Nekoupené položky přeneseme na příští seznam. Co už nepotřebujete, odeberte."
          : "Vše je v košíku."}
      </Text>
      <Carry view={view} />
      <Bought list={list} view={view} />
      {!solo && <Note body="Svou část můžete dokončit už teď." title="Ostatní ještě nakupují" />}
    </Page>
  );
}

function Waiting({ view }: { readonly view: FinishView }) {
  const send = useSend();
  const [confirm, setConfirm] = useState(false);
  if (confirm === true)
    return (
      <Page
        footer={
          <>
            <Button label="Ukončit za všechny" onPress={() => send(finishIntent(true))} />
            <Button label="Zpět" onPress={() => setConfirm(false)} variant="plain" />
          </>
        }
        title="Ukončit za všechny?"
      >
        <Note
          body="Nákup uzavřete i pro ně. Jejich pozdější změny se po připojení porovnají."
          title="Ostatní stále nakupují"
          tone="warn"
        />
        <Text variant="title">
          {view.carry.length > 0 ? "Přeneseme na další nákup" : "Vše je v košíku"}
        </Text>
        <Carry view={view} />
      </Page>
    );
  return (
    <Page
      footer={
        <>
          <Button label="Zpět na seznam" onPress={() => router.navigate("/")} />
          <Button label="Ukončit za všechny" onPress={() => setConfirm(true)} variant="plain" />
        </>
      }
      title="Máte hotovo"
    >
      <Hero symbol="check" />
      <Text>{`Nákup se uzavře, až skončí i ostatní (${view.others}).`}</Text>
    </Page>
  );
}

/** F4: the trip closed. Remaining needs moved to the next list and batches to cooking. */
function Closed({ list }: { readonly list: List }) {
  const queue = cookingQueue(list);
  return (
    <Page
      footer={
        <>
          <Button label="Začít vařit" onPress={() => router.navigate("/cooking")} />
          <Button label="Další nákup" onPress={() => router.navigate("/")} variant="plain" />
        </>
      }
      title="Nakoupeno"
    >
      {list.rows.length === 0 ? (
        <Note body="Na další nákup nezbývá nic přenést." title="Vše je nakoupené" tone="good" />
      ) : (
        <Note
          body="Zbývající položky najdete na dalším seznamu."
          title="Příští seznam je připravený"
          tone="good"
        />
      )}
      <Text variant="title">Co budeme vařit</Text>
      <Section>
        {Arr.map(queue, (entry) => (
          <Line
            detail={formatMultiplier(entry.batch.multiplier)}
            key={entry.batch.batch}
            onPress={() =>
              router.push({ pathname: "/batch", params: { batch: entry.batch.batch } })
            }
            title={entry.batch.name}
          />
        ))}
      </Section>
    </Page>
  );
}

function NotShopping() {
  const send = useSend();
  return (
    <Page
      footer={<Button label="Přidat se k nákupu" onPress={() => send(joinIntent)} />}
      onBack={router.back}
      title="Nejste na nákupu"
    >
      <Text>
        Úpravy seznamu z domova z vás nákupčího nedělají. Přidejte se nebo označte první položku.
      </Text>
    </Page>
  );
}

/** F1 shared review, F2 waiting, F3 finish for everyone, F5 solo finish and F4 closed. */
export function FinishScreen() {
  const { list, membership } = useHousehold();
  const [trip] = useState(list.trip);
  const view = finishView(membership)(list);
  if (list.trip > trip) return <Closed list={list} />;
  switch (view.mode) {
    case "unavailable":
      return <NotShopping />;
    case "waiting":
      return <Waiting view={view} />;
    case "solo":
    case "shared":
      return <Review list={list} solo={view.mode === "solo"} view={view} />;
  }
}
