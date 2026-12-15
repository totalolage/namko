import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Button } from "../../ui/button";
import { Hero, Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice, Row, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { param } from "../params";
import { retrySession, useHousehold, useSend } from "../session/hooks";
import { pendingLabel, resolveIntent, syncView } from "./sync";

/** S3: pending work and decisions. Unrelated shopping never waits for them. */
export function SyncScreen() {
  const { list, snapshot } = useHousehold();
  const view = syncView(snapshot.client)(list);
  return (
    <Page
      footer={
        <>
          <Button label="Synchronizovat teď" onPress={retrySession} variant="plain" />
          <Button label="Zpět na seznam" onPress={() => router.navigate("/")} variant="plain" />
        </>
      }
      onBack={router.back}
      title="Synchronizace"
    >
      <Note
        body={
          view.offline
            ? "Po připojení se odešlou automaticky. V nákupu můžete pokračovat."
            : "Server má všechny potvrzené změny."
        }
        title={pendingLabel(view.pending)}
        tone={view.offline ? "warn" : "good"}
      />
      {view.pendingClosure && (
        <Note
          body="Nový seznam už můžete používat."
          title="Ukončení nákupu čeká na potvrzení"
          tone="warn"
        />
      )}
      {view.conflicts.length > 0 && <Text variant="title">K rozhodnutí</Text>}
      <Section>
        {Arr.map(view.conflicts, (conflict) => (
          <Row
            key={conflict.id}
            onPress={() => router.push({ pathname: "/conflict", params: { id: conflict.id } })}
            title={conflict.description}
          />
        ))}
      </Section>
    </Page>
  );
}

/** S4–S7 ask, S8 shows the outcome. The first resolution the server accepts wins. */
export function ConflictScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const { list } = useHousehold();
  const send = useSend();
  const [chosen, setChosen] = useState("");
  const conflict = Arr.findFirst(list.conflicts, (c) => c.id === param(params.id));
  if (Option.isNone(conflict))
    return (
      <Page
        footer={<Button label="Zpět na seznam" onPress={() => router.navigate("/")} />}
        title="Už je rozhodnuto"
      >
        <Hero symbol="check" />
        <Note
          body={
            chosen === ""
              ? "Rozhodnutí, které server přijal jako první, platí pro všechny."
              : `Vaše volba: ${chosen}. Pokud někdo rozhodl dřív, platí jeho volba.`
          }
          title="Rozhodnutí uloženo"
          tone="good"
        />
      </Page>
    );
  return (
    <Page onBack={router.back} title={conflict.value.description}>
      <Section>
        {Arr.map(conflict.value.choices, (choice) => (
          <Choice
            key={choice}
            onPress={() => {
              setChosen(choice);
              send(resolveIntent(choice)(conflict.value));
            }}
            title={choice}
          />
        ))}
      </Section>
    </Page>
  );
}
