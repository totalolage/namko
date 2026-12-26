import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useWindowDimensions } from "react-native";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Hero, Page } from "../../ui/layout";
import { hasRail } from "../../ui/navigation";
import { Note } from "../../ui/note";
import { Row, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { AiSettingsSection } from "../enrichment/settings-section";
import { LanguageChoice } from "../language/language-choice";
import { param } from "../params";
import { api } from "../session/app-session";
import { loaded, retrySession, useHousehold, useRequest } from "../session/hooks";
import { useRefreshRequests } from "../session/household-requests";
import { confirmSignOut } from "../session/provider";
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

function OfflineNote() {
  return (
    <Note
      body={t(
        "Členství nelze změnit bez potvrzení serveru. Zkuste to znovu po připojení.",
        "Членство не можна змінити без підтвердження сервера. Спробуйте ще раз після підключення.",
      )}
      title={t("Bez připojení", "Немає з'єднання")}
      tone="warn"
    />
  );
}

const label = (row: TreeRow) =>
  row.member.root
    ? t("Zakladatel", "Засновник")
    : row.parentName === undefined
      ? ""
      : t(`Pozval(a) ${row.parentName}`, `Запросив(ла) ${row.parentName}`);

function Members({ directory }: { readonly directory: Directory }) {
  return (
    <Section>
      {Arr.map(memberTree(directory), (row) => (
        <Row
          detail={`${Str.repeat(row.depth)("· ")}${label(row)}`}
          key={row.member.membership}
          title={row.me ? `${row.member.name} · ${t("vy", "ви")}` : row.member.name}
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
          body={t(
            `${request.name} (${request.email}) chce získat přístup.`,
            `${request.name} (${request.email}) хоче отримати доступ.`,
          )}
          key={request.id}
          title={t("Nová žádost", "Новий запит")}
          tone="good"
        >
          <Button
            label={t("Zobrazit žádost", "Переглянути запит")}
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
      {directory.invitations.length > 0 && (
        <Text variant="title">{t("Pozvánky", "Запрошення")}</Text>
      )}
      {Arr.map(directory.invitations, (invitation) => (
        <Text
          key={invitation.email}
        >{`${invitation.email} · ${t("čeká na přihlášení", "очікує на вхід")}`}</Text>
      ))}
    </>
  );
}

/** H1: the invitation tree, requests and unused invitations. Root has no removal. */
export function HouseholdScreen() {
  const rail = hasRail(useWindowDimensions().width);
  const { state, offline } = useDirectory();
  const [leaving, leave] = useRequest<void>();
  return (
    <Page
      footer={
        <Button
          label={t("Pozvat člena", "Запросити члена")}
          onPress={() => router.push("/invite")}
        />
      }
      {...(!rail && { onBack: router.back })}
      title={t("Domácnost", "Домівка")}
    >
      {(offline || state._tag === "failed") && <OfflineNote />}
      {state._tag === "done" && <DirectoryView directory={state.value} />}
      <Section>
        <Row
          detail={t("Názvy, zkratky a převody", "Назви, скорочення та перерахунки")}
          onPress={() => router.push("/units")}
          title={t("Jednotky", "Одиниці")}
        />
        <Row
          {...(leaving._tag !== "pending" && { onPress: () => leave(confirmSignOut(api)) })}
          title={t("Odhlásit se", "Вийти")}
        />
      </Section>
      {leaving._tag === "failed" && (
        <Note
          tone="warn"
          title={t("Odhlášení se nepodařilo", "Не вдалося вийти")}
          body={t(
            "Zkontrolujte připojení a zkuste to znovu.",
            "Перевірте з’єднання і спробуйте ще раз.",
          )}
        />
      )}
      <AiSettingsSection />
      <Text variant="title">Jazyk · Мова</Text>
      <LanguageChoice />
    </Page>
  );
}

const inviteMessages = {
  invited: () =>
    t(
      "Pozvánka je uložená. Zprávu neposíláme.",
      "Запрошення збережено. Повідомлення не надсилаємо.",
    ),
  invalid: () => t("Adresa není platná.", "Адреса недійсна."),
  duplicate: () =>
    t(
      "Tato adresa už je členem nebo je pozvaná.",
      "Ця адреса вже належить членові або вже запрошена.",
    ),
} satisfies Record<InviteOutcome, () => string>;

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
        <Button
          disabled={state._tag === "pending"}
          label={t("Povolit přístup", "Надати доступ")}
          onPress={submit}
        />
      }
      onBack={router.back}
      title={t("Pozvat člena", "Запросити члена")}
    >
      <Field
        autoFocus
        keyboard="email"
        label={t("E-mail účtu Google", "Ел. пошта облікового запису Google")}
        onChangeText={setEmail}
        onSubmit={submit}
        placeholder={t("jmeno@example.org", "imia@example.org")}
        value={email}
      />
      <Text>
        {t(
          "Zprávu neposíláme. Po přihlášení tímto účtem se člen přidá přímo pod vás.",
          "Повідомлення не надсилаємо. Після входу з цим обліковим записом член додасться безпосередньо під вас.",
        )}
      </Text>
      {email !== "" && !validEmail(email) && (
        <Note
          title={t("Zadejte celou adresu Google.", "Введіть повну адресу Google.")}
          tone="warn"
        />
      )}
      {state._tag === "done" && (
        <Note
          title={inviteMessages[state.value]()}
          tone={state.value === "invited" ? "good" : "warn"}
        />
      )}
      {state._tag === "failed" && (
        <Note
          body={t(
            "Přístup jsme zatím nepovolili. Po připojení pozvánku potvrďte znovu.",
            "Доступ ще не надано. Після підключення підтвердьте запрошення ще раз.",
          )}
          title={t("Pozvání čeká", "Запрошення очікує")}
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
  const refreshRequests = useRefreshRequests();
  const [state, run] = useRequest<DecisionOutcome>();
  const id = param(params.request);
  const people = loaded(directory);
  useEffect(() => {
    if (state._tag === "done") refreshRequests();
  }, [state._tag, refreshRequests]);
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
    <Page
      footer={<Button label={t("Zpět do domácnosti", "Назад до домівки")} onPress={router.back} />}
      title={view.title}
    >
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
          <Button
            disabled={pending}
            label={t("Schválit", "Схвалити")}
            onPress={() => act("approve")}
            variant="go"
          />
          <Button
            disabled={pending}
            label={t("Zamítnout", "Відхилити")}
            onPress={() => act("decline")}
            variant="mild"
          />
        </>
      }
      onBack={router.back}
      title={t("Žádost o přístup", "Запит на доступ")}
    >
      {Option.isSome(request) && <Row detail={request.value.email} title={request.value.name} />}
      <Text>
        {t(
          "Po schválení se člen přidá pod vás, uvidí nákupy a recepty a může zvát další.",
          "Після схвалення член додасться під вас, бачитиме покупки й рецепти та зможе запрошувати інших.",
        )}
      </Text>
      <Text>
        {t(
          "Po zamítnutí bude k přijetí potřeba pozvánka.",
          "Після відхилення для приєднання знадобиться запрошення.",
        )}
      </Text>
      {props.failed && <OfflineNote />}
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
    <Page onBack={router.back} title={t("Odebrat přístup?", "Скасувати доступ?")}>
      {failed && <OfflineNote />}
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
      footer={<Button label={t("Zpět do domácnosti", "Назад до домівки")} onPress={back} />}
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
            label={t(`Odebrat: ${preview.member.name}`, `Видалити: ${preview.member.name}`)}
            onPress={props.remove}
            variant="mild"
          />
          <Button label={t("Zrušit", "Скасувати")} onPress={router.back} variant="plain" />
        </>
      }
      onBack={router.back}
      title={t("Odebrat přístup?", "Скасувати доступ?")}
    >
      <Row detail={preview.member.email} title={preview.member.name} />
      <Note body={note.body} title={note.title} tone="warn" />
      {props.failed && <OfflineNote />}
    </Page>
  );
}
