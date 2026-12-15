import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useWindowDimensions } from "react-native";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Hero, Page } from "../../ui/layout";
import { hasRail } from "../../ui/navigation";
import { Note } from "../../ui/note";
import { Row, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { param } from "../params";
import { api } from "../session/app-session";
import { loaded, retrySession, useHousehold, useRequest } from "../session/hooks";
import { signOut } from "../session/provider";
import {
  type AccessRequest,
  type DecisionOutcome,
  type Directory,
  decide,
  type InviteOutcome,
  invite,
  members,
  type RemoveOutcome,
  remove,
} from "./api";
import {
  decisionView,
  findRequest,
  memberTree,
  normalizeEmail,
  type RemovalPreview,
  removalMessage,
  removalNote,
  removalPreview,
  type TreeRow,
  validEmail,
} from "./tree";

/** Loads the household directory for the active membership. Online only. */
function useDirectory() {
  const { membership, snapshot } = useHousehold();
  const [state, run] = useRequest<Directory>();
  useEffect(() => run(members(api, membership)), [run, membership]);
  return {
    state,
    membership,
    offline: snapshot.client.offline,
    reload: () => run(members(api, membership)),
  };
}

const offlineNote = (
  <Note
    body="Členství nelze změnit bez potvrzení serveru. Zkuste to znovu po připojení."
    title="Bez připojení"
    tone="warn"
  />
);

const label = (row: TreeRow) =>
  row.member.root
    ? "Zakladatel"
    : row.parentName === undefined
      ? ""
      : `Pozval(a) ${row.parentName}`;

function Members({ directory }: { readonly directory: Directory }) {
  return (
    <Section>
      {Arr.map(memberTree(directory), (row) => (
        <Row
          detail={`${Str.repeat(row.depth)("· ")}${label(row)}`}
          key={row.member.membership}
          title={row.me ? `${row.member.name} · vy` : row.member.name}
          {...(row.member.removable && {
            onPress: () =>
              router.push({ pathname: "/remove", params: { member: row.member.membership } }),
          })}
        />
      ))}
    </Section>
  );
}

function Requests({ directory }: { readonly directory: Directory }) {
  return (
    <>
      {Arr.map(directory.requests, (request) => (
        <Note
          body={`${request.name} (${request.email}) chce získat přístup.`}
          key={request.id}
          title="Nová žádost"
          tone="good"
        >
          <Button
            label="Zobrazit žádost"
            onPress={() => router.push({ pathname: "/request", params: { request: request.id } })}
            size="fit"
            variant="link"
          />
        </Note>
      ))}
    </>
  );
}

function DirectoryView({ directory }: { readonly directory: Directory }) {
  return (
    <>
      <Requests directory={directory} />
      <Members directory={directory} />
      {directory.invitations.length > 0 && <Text variant="title">Pozvánky</Text>}
      {Arr.map(directory.invitations, (invitation) => (
        <Text key={invitation.email}>{`${invitation.email} · čeká na přihlášení`}</Text>
      ))}
    </>
  );
}

/** H1: the invitation tree, requests and unused invitations. Root has no removal. */
export function HouseholdScreen() {
  const rail = hasRail(useWindowDimensions().width);
  const { state, offline } = useDirectory();
  const [, leave] = useRequest<void>();
  return (
    <Page
      footer={<Button label="Pozvat člena" onPress={() => router.push("/invite")} />}
      {...(!rail && { onBack: router.back })}
      title="Domácnost"
    >
      {(offline || state._tag === "failed") && offlineNote}
      {state._tag === "done" && <DirectoryView directory={state.value} />}
      <Section>
        <Row onPress={() => router.push("/sync")} title="Stav synchronizace" />
        <Row onPress={() => leave(signOut(api))} title="Odhlásit se" />
      </Section>
    </Page>
  );
}

const inviteMessages = {
  invited: "Pozvánka je uložená. Zprávu neposíláme.",
  invalid: "Adresa není platná.",
  duplicate: "Tato adresa už je členem nebo je pozvaná.",
} satisfies Record<InviteOutcome, string>;

/** H2 invite and H6 unavailable. The email stays in the field on every failure. */
export function InviteScreen() {
  const { membership } = useHousehold();
  const [email, setEmail] = useState("");
  const [state, run] = useRequest<InviteOutcome>();
  const submit = () => {
    if (validEmail(email)) run(invite(api, { membership, email: normalizeEmail(email) }));
  };
  return (
    <Page
      footer={
        <Button disabled={state._tag === "pending"} label="Povolit přístup" onPress={submit} />
      }
      onBack={router.back}
      title="Pozvat člena"
    >
      <Field
        autoFocus
        keyboard="email"
        label="E-mail účtu Google"
        onChangeText={setEmail}
        onSubmit={submit}
        placeholder="jmeno@example.org"
        value={email}
      />
      <Text>Zprávu neposíláme. Po přihlášení tímto účtem se člen přidá přímo pod vás.</Text>
      {email !== "" && !validEmail(email) && (
        <Note title="Zadejte celou adresu Google." tone="warn" />
      )}
      {state._tag === "done" && (
        <Note
          title={inviteMessages[state.value]}
          tone={state.value === "invited" ? "good" : "warn"}
        />
      )}
      {state._tag === "failed" && (
        <Note
          body="Přístup jsme zatím nepovolili. Po připojení pozvánku potvrďte znovu."
          title="Pozvání čeká"
          tone="warn"
        />
      )}
    </Page>
  );
}

/** H3 decide a request and H5 when someone else decided first. */
export function RequestScreen() {
  const params = useLocalSearchParams<{ request?: string }>();
  const { state: directory, membership } = useDirectory();
  const [state, run] = useRequest<DecisionOutcome>();
  const id = param(params.request);
  const people = loaded(directory);
  if (state._tag === "done") return <Decided outcome={state.value} people={people} />;
  return (
    <Deciding
      act={(decision) => run(decide(api, { membership, request: id, decision }))}
      failed={state._tag === "failed"}
      pending={state._tag === "pending"}
      request={findRequest(id)(people)}
    />
  );
}

function Decided(props: {
  readonly outcome: DecisionOutcome;
  readonly people: Directory | undefined;
}) {
  const view = decisionView(props.outcome)(props.people);
  return (
    <Page footer={<Button label="Zpět do domácnosti" onPress={router.back} />} title={view.title}>
      <Hero symbol="check" />
      <Note body={view.body} title={view.note} tone="good" />
    </Page>
  );
}

function Deciding(props: {
  readonly request: Option.Option<AccessRequest>;
  readonly pending: boolean;
  readonly failed: boolean;
  readonly act: (decision: "approve" | "decline") => void;
}) {
  const { request, pending, act } = props;
  return (
    <Page
      footer={
        <>
          <Button disabled={pending} label="Schválit" onPress={() => act("approve")} variant="go" />
          <Button
            disabled={pending}
            label="Zamítnout"
            onPress={() => act("decline")}
            variant="mild"
          />
        </>
      }
      onBack={router.back}
      title="Žádost o přístup"
    >
      {Option.isSome(request) && <Row detail={request.value.email} title={request.value.name} />}
      <Text>Po schválení se člen přidá pod vás, uvidí nákupy a recepty a může zvát další.</Text>
      <Text>Po zamítnutí bude k přijetí potřeba pozvánka.</Text>
      {props.failed && offlineNote}
    </Page>
  );
}

/** H4: an ancestor removes a descendant. Children move up and their invitations lapse. */
export function RemoveScreen() {
  const params = useLocalSearchParams<{ member?: string }>();
  const { state: directory, membership, reload } = useDirectory();
  const [state, run] = useRequest<RemoveOutcome>();
  if (state._tag === "done") return <Removed outcome={state.value} reload={reload} />;
  const preview = removalPreview(param(params.member))(loaded(directory));
  if (preview === undefined) return <RemovalUnavailable failed={directory._tag === "failed"} />;
  return (
    <ConfirmRemoval
      failed={state._tag === "failed"}
      pending={state._tag === "pending"}
      preview={preview}
      remove={() => run(remove(api, { membership, target: preview.member.membership }))}
    />
  );
}

function RemovalUnavailable({ failed }: { readonly failed: boolean }) {
  return (
    <Page onBack={router.back} title="Odebrat přístup?">
      {failed && offlineNote}
    </Page>
  );
}

function Removed(props: { readonly outcome: RemoveOutcome; readonly reload: () => void }) {
  const back = () => {
    props.reload();
    retrySession();
    router.back();
  };
  return (
    <Page
      footer={<Button label="Zpět do domácnosti" onPress={back} />}
      title={removalMessage(props.outcome)}
    />
  );
}

function ConfirmRemoval(props: {
  readonly preview: RemovalPreview;
  readonly pending: boolean;
  readonly failed: boolean;
  readonly remove: () => void;
}) {
  const { preview } = props;
  const note = removalNote(preview);
  return (
    <Page
      footer={
        <>
          <Button
            disabled={props.pending}
            label={`Odebrat: ${preview.member.name}`}
            onPress={props.remove}
            variant="mild"
          />
          <Button label="Zrušit" onPress={router.back} variant="plain" />
        </>
      }
      onBack={router.back}
      title="Odebrat přístup?"
    >
      <Row detail={preview.member.email} title={preview.member.name} />
      <Note body={note.body} title={note.title} tone="warn" />
      {props.failed && offlineNote}
    </Page>
  );
}
