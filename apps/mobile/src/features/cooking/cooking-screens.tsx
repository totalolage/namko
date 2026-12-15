import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { Button } from "../../ui/button";
import { Hero, Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Row, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { formatQuantity } from "../format";
import { param } from "../params";
import { formatMultiplier } from "../plan/plan";
import { useHousehold, useSend } from "../session/hooks";
import {
  batchIngredients,
  type CookingBatch,
  cookIntent,
  cookingQueue,
  dismissIntent,
  findBatch,
} from "./cooking";

const status = (entry: CookingBatch) =>
  entry.missing.length === 0
    ? formatMultiplier(entry.batch.multiplier)
    : `${formatMultiplier(entry.batch.multiplier)} · Chybí ${Arr.join(
        Arr.map(entry.missing, (m) => m.name),
        ", ",
      )}`;

/** C0 nothing to cook and C1 the queue. Repeated dishes stay separate batches. */
export function CookingScreen() {
  const { list } = useHousehold();
  const queue = cookingQueue(list);
  if (queue.length === 0)
    return (
      <Page
        footer={<Button label="Vybrat další jídla" onPress={() => router.navigate("/plan")} />}
        title="Všechno uvařeno"
      >
        <Hero symbol="pot" />
        <Text>Po dalším nákupu se tu objeví vybraná jídla.</Text>
      </Page>
    );
  return (
    <Page
      footer={
        <Button
          label="+ Naplánovat další jídla"
          onPress={() => router.navigate("/plan")}
          variant="plain"
        />
      }
      title="Co vaříme"
    >
      <Text>Každou várku můžete dokončit zvlášť.</Text>
      <Section>
        {Arr.map(queue, (entry) => (
          <Row
            detail={status(entry)}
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

function Batch({ entry }: { readonly entry: CookingBatch }) {
  const { list } = useHousehold();
  const send = useSend();
  return (
    <Page
      footer={
        <Button
          label="Označit jako uvařené"
          onPress={() => {
            send(cookIntent(entry.batch));
            router.back();
          }}
        />
      }
      onBack={router.back}
      title={`${entry.batch.name} · ${formatMultiplier(entry.batch.multiplier)}`}
    >
      {Arr.map(entry.missing, (missing) => (
        <Note
          body="Po nákupu upozornění zmizí."
          key={missing.item}
          title={`Chybí ${missing.name}`}
          tone="warn"
        >
          <Button
            label={`${missing.name} už mám`}
            onPress={() => send(dismissIntent(entry.batch)(missing.item))}
            size="fit"
            variant="link"
          />
        </Note>
      ))}
      <Section>
        {Arr.map(batchIngredients(entry.batch)(list), (i) => (
          <Row end={formatQuantity(i)} key={`${i.item}:${i.unit}`} title={i.name} />
        ))}
      </Section>
    </Page>
  );
}

/** C2: a batch's scaled ingredients and missing flags. */
export function BatchScreen() {
  const params = useLocalSearchParams<{ batch?: string }>();
  const { list } = useHousehold();
  const entry = findBatch(param(params.batch))(list);
  if (Option.isNone(entry)) return <Page onBack={router.back} title="Várka je uvařená" />;
  return <Batch entry={entry.value} />;
}
