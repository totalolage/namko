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
import { retrySession, useHousehold, useSend } from "../session/hooks";
import { pendingLabel, resolveIntent, settledMessage, syncView } from "./sync";

/** S3: pending work and decisions. Unrelated shopping never waits for them. */
export function SyncScreen() {
  const { list, snapshot } = useHousehold();
  const view = syncView(snapshot.client)(list);
  return (
    <Page
      footer={
        <>
          <Button
            label={t("Synchronizovat teď", "Синхронізувати зараз")}
            onPress={retrySession}
            variant="plain"
          />
          <Button
            label={t("Zpět na seznam", "Назад до списку")}
            onPress={() => router.navigate("/")}
            variant="plain"
          />
        </>
      }
      onBack={router.back}
      title={t("Synchronizace", "Синхронізація")}
    >
      <Note
        body={
          view.offline
            ? t(
                "Po připojení se odešlou automaticky. V nákupu můžete pokračovat.",
                "Після підключення зміни надішлються автоматично. Можете продовжувати покупки.",
              )
            : t("Server má všechny potvrzené změny.", "Сервер має всі підтверджені зміни.")
        }
        title={pendingLabel(view.pending)}
        tone={view.offline ? "warn" : "good"}
      />
      {view.pendingClosure && (
        <Note
          body={t("Nový seznam už můžete používat.", "Новим списком уже можна користуватися.")}
          title={t(
            "Ukončení nákupu čeká na potvrzení",
            "Завершення покупок очікує на підтвердження",
          )}
          tone="warn"
        />
      )}
      {view.conflicts.length > 0 && (
        <Text variant="title">{t("K rozhodnutí", "Потрібне рішення")}</Text>
      )}
      <Section>
        {Arr.map(view.conflicts, (conflict) => (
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
          onPress={() => router.navigate("/")}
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
