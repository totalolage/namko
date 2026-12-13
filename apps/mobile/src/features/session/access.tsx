import { Button } from "../../ui/button";
import { Hero, Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Text } from "../../ui/text";
import { api } from "./app-session";
import type { Gate } from "./gate";
import { retrySession, useRequest } from "./hooks";
import { openUrl } from "./open-url";
import { signIn, signOut } from "./provider";

function OtherAccount() {
  const [state, run] = useRequest<void>();
  return (
    <Button
      disabled={state._tag === "pending"}
      label="Použít jiný účet"
      onPress={() => run(signOut(api))}
      variant="plain"
    />
  );
}

/** A1: sign in with Google. A cancelled or failed sign-in can retry. */
function SignIn() {
  const [state, run] = useRequest<void>();
  return (
    <Page
      footer={
        <Button
          disabled={state._tag === "pending"}
          label="Pokračovat přes Google"
          onPress={() => run(signIn(api, openUrl))}
        />
      }
      title="Co dnes uvaříme?"
    >
      <Hero symbol="🍲" />
      <Text>Přihlaste se přes Google a otevřete nákupní seznam své domácnosti.</Text>
      {state._tag === "failed" && (
        <Note
          body="Zkontrolujte připojení a zkuste to znovu."
          title="Přihlášení se nepodařilo"
          tone="warn"
        />
      )}
    </Page>
  );
}

/** A2: the first request waits for a member. No household data is shown. */
function Waiting() {
  return (
    <Page
      footer={
        <>
          <Button label="Zkontrolovat žádost" onPress={retrySession} />
          <OtherAccount />
        </>
      }
      title="Čekáme na schválení"
    >
      <Hero symbol="⏳" />
      <Text>Vaše žádost čeká na schválení členem domácnosti.</Text>
    </Page>
  );
}

/** A3: declined. Signing in again creates no new request. */
function Declined() {
  return (
    <Page footer={<OtherAccount />} title="Přístup nebyl schválen">
      <Hero symbol="🔒" />
      <Text>
        Další přihlášení žádost neobnoví. Člen domácnosti vás může pozvat e-mailem účtu Google.
      </Text>
    </Page>
  );
}

/** A4: removed. Local data and queued changes for the old membership are gone. */
function Removed() {
  return (
    <Page footer={<OtherAccount />} title="Přístup byl odebrán">
      <Hero symbol="🔒" />
      <Text>
        Data domácnosti jsme z tohoto zařízení odstranili. Neodeslané změny se nepřenesou. Pro
        návrat potřebujete novou pozvánku.
      </Text>
    </Page>
  );
}

/** A7: first sync. Unreachable servers offer a retry and never show a stale account. */
function FirstSync({ retry }: { readonly retry: boolean }) {
  return (
    <Page
      footer={
        retry && (
          <>
            <Button label="Zkusit znovu" onPress={retrySession} />
            <OtherAccount />
          </>
        )
      }
      title="Načítáme domácnost"
    >
      <Hero symbol="☁️" />
      <Text>
        {retry
          ? "Pro první načtení potřebujeme připojení. Zkontrolujte internet a zkuste to znovu."
          : "Stahujeme seznam, recepty a nákupy vaší domácnosti."}
      </Text>
    </Page>
  );
}

/** The access screen for a gate other than `ready`. */
export function Access({ gate }: { readonly gate: Exclude<Gate, { readonly screen: "ready" }> }) {
  switch (gate.screen) {
    case "A1":
      return <SignIn />;
    case "A2":
      return <Waiting />;
    case "A3":
      return <Declined />;
    case "A4":
      return <Removed />;
    case "A7":
      return <FirstSync retry={gate.retry} />;
  }
}
