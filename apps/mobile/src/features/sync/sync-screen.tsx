import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { choiceLabel, conflictTitle } from "../../../../../packages/core/src/locale";
import { locale, t } from "../../locale";
import { Button } from "../../ui/button";
import { Hero, Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice, Row, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { param } from "../params";
import { useHousehold, useSend } from "../session/hooks";
import { resolveIntent, settledMessage } from "./sync";

/** S3: only decisions that need a household member. */
export function SyncScreen() {
  const { list } = useHousehold();
  return (
    <Page
      footer={
        <Button
          label={t("Zpět na seznam", "Назад до списку")}
          onPress={() => router.navigate("/list")}
          variant="plain"
        />
      }
      onBack={router.back}
      title={t("K rozhodnutí", "Потрібне рішення")}
    >
      {list.conflicts.length === 0 && <Text>{t("Vše je vyřešeno.", "Усе вирішено.")}</Text>}
      <Section>
        {Arr.map(list.conflicts, (conflict) => (
          <Row
            key={conflict.id}
            onPress={() => router.push({ pathname: "/conflict", params: { id: conflict.id } })}
            title={conflictTitle(locale(), conflict)}
          />
        ))}
      </Section>
    </Page>
  );
}

/** S4–S7 ask, S8 shows the outcome. The first resolution the server accepts wins. */
function Settled({ chosen }: { readonly chosen: string }) {
  return (
    <Page
      footer={
        <Button
          label={t("Zpět na seznam", "Назад до списку")}
          onPress={() => router.navigate("/list")}
        />
      }
      title={t("Už je rozhodnuto", "Уже вирішено")}
    >
      <Hero symbol="check" />
      <Note
        body={settledMessage(chosen)}
        title={t("Rozhodnutí uloženo", "Рішення збережено")}
        tone="good"
      />
    </Page>
  );
}

export function ConflictScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const { list } = useHousehold();
  const send = useSend();
  const [chosen, setChosen] = useState("");
  const conflict = Arr.findFirst(list.conflicts, (c) => c.id === param(params.id));
  if (Option.isNone(conflict)) return <Settled chosen={chosen} />;
  return (
    <Page onBack={router.back} title={conflictTitle(locale(), conflict.value)}>
      <Section>
        {Arr.map(conflict.value.choices, (choice) => (
          <Choice
            key={choice}
            onPress={() => {
              setChosen(choice);
              send(resolveIntent(choice)(conflict.value));
            }}
            title={choiceLabel(locale(), choice)}
          />
        ))}
      </Section>
    </Page>
  );
}
