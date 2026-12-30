import * as Arr from "effect/Array";
import { router } from "expo-router";
import { View } from "react-native";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import type { ButtonSize } from "../../ui/button-layout";
import { Branch, Group, PendingCard, PersonCard } from "../../ui/cards";
import { Page } from "../../ui/layout";
import { Panel } from "../../ui/panel";
import { Text } from "../../ui/text";
import { RetryNote } from "../retry-note";
import { useHouseholdDirectory } from "../session/household-requests";
import type { Directory } from "./api";
import { spokeTitles } from "./hub";
import { indentsChildren, memberDetail, memberTree, type TreeNode } from "./tree";

interface DirectoryProps {
  readonly directory: Directory;
  /** False while the server cannot confirm a change. */
  readonly editable: boolean;
}

function Requests({ directory, editable }: DirectoryProps) {
  if (directory.requests.length === 0) return null;
  return (
    <Group label={t("Žádosti o přístup", "Запити на доступ")}>
      {Arr.map(directory.requests, (request) => (
        <PendingCard
          action={t("Zobrazit žádost", "Переглянути запит")}
          detail={request.email}
          key={request.id}
          title={request.name === "" ? request.email : request.name}
          {...(editable && {
            onPress: () => router.push({ pathname: "/request", params: { request: request.id } }),
          })}
        />
      ))}
    </Group>
  );
}

interface TreeProps {
  readonly nodes: readonly TreeNode[];
  readonly depth: number;
  readonly editable: boolean;
}

function Member({ node, editable }: { readonly node: TreeNode; readonly editable: boolean }) {
  const { member, me } = node;
  return (
    <PersonCard
      detail={memberDetail(node)}
      name={member.name}
      note={me ? t("vy", "ви") : ""}
      pill={member.root ? t("Zakladatel", "Засновник") : ""}
      {...(editable &&
        member.removable && {
          onPress: () =>
            router.push({ pathname: "/remove", params: { member: member.membership } }),
        })}
    />
  );
}

function Children(props: TreeProps) {
  if (props.nodes.length === 0) return null;
  const tree = <Tree {...props} />;
  return indentsChildren(props.depth - 1) ? <Branch>{tree}</Branch> : tree;
}

function Tree({ nodes, depth, editable }: TreeProps) {
  return (
    <View className="gap-2">
      {Arr.map(nodes, (node) => (
        <View className="gap-2" key={node.member.membership}>
          <Member editable={editable} node={node} />
          <Children depth={depth + 1} editable={editable} nodes={node.children} />
        </View>
      ))}
    </View>
  );
}

function Invitations({ directory }: Pick<DirectoryProps, "directory">) {
  if (directory.invitations.length === 0) return null;
  return (
    <Group label={t("Nevyužité pozvánky", "Невикористані запрошення")}>
      {Arr.map(directory.invitations, (invitation) => (
        <PersonCard
          detail={t("Čeká na přihlášení", "Очікує на вхід")}
          key={invitation.email}
          name={invitation.email}
          tone="quiet"
        />
      ))}
    </Group>
  );
}

function DirectoryView(props: DirectoryProps) {
  return (
    <>
      <Requests {...props} />
      <Group label={t("Členové", "Учасники")}>
        <Tree depth={0} editable={props.editable} nodes={memberTree(props.directory)} />
      </Group>
      <Invitations directory={props.directory} />
    </>
  );
}

function MembersBody() {
  const { directory, state, pending, retry } = useHouseholdDirectory();
  return (
    <>
      {(state === "stale" || state === "unavailable") && (
        <RetryNote
          body={t(
            "Členství nelze zobrazit ani měnit bez potvrzení serveru. Zkuste to znovu po připojení.",
            "Членство не можна завантажити або змінити без підтвердження сервера. Спробуйте ще раз після підключення.",
          )}
          onRetry={retry}
          pending={pending}
          title={t("Bez připojení", "Немає з’єднання")}
        />
      )}
      {state === "loading" && <Text>{t("Načítáme členy…", "Завантажуємо учасників…")}</Text>}
      {directory !== undefined && (
        <DirectoryView directory={directory} editable={state === "ready"} />
      )}
    </>
  );
}

function InviteButton({ size }: { readonly size: ButtonSize }) {
  const { state } = useHouseholdDirectory();
  return (
    <Button
      disabled={state === "stale" || state === "unavailable"}
      icon="plus"
      label={t("Pozvat člena", "Запросити учасника")}
      onPress={() => router.push("/invite")}
      size={size}
    />
  );
}

/** H1: who has access, who asks for it and which invitations are still unused. */
export function MembersScreen() {
  return (
    <Page footer={<InviteButton size="full" />} onBack={router.back} title={spokeTitles.members()}>
      <MembersBody />
    </Page>
  );
}

export function MembersPanel() {
  return (
    <Panel
      action={<InviteButton size="fit" />}
      subtitle={t(
        "Kdo má přístup do domácnosti a kdo koho pozval",
        "Хто має доступ до домівки і хто кого запросив",
      )}
      title={spokeTitles.members()}
    >
      <MembersBody />
    </Panel>
  );
}
