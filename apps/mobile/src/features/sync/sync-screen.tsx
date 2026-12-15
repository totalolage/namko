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
import { useHousehold, useSend } from "../session/hooks";
import { resolveIntent } from "./sync";

/** S3: only decisions that need a household member. */
export function SyncScreen() {
  const { list } = useHousehold();
  return (
    <Page
      footer={
        <Button label="Zpět na seznam" onPress={() => router.navigate("/")} variant="plain" />
      }
      onBack={router.back}
      title="K rozhodnutí"
    >
      {list.conflicts.length === 0 && <Text>Vše je vyřešeno.</Text>}
      <Section>
        {Arr.map(list.conflicts, (conflict) => (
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
