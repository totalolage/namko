import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import { t } from "../../locale";
import type { DecisionOutcome, Directory, Invitation, Member, RemoveOutcome } from "./api";

/** A member with who invited them and the people they admitted. */
export interface TreeNode {
  readonly member: Member;
  readonly parentName: string | undefined;
  readonly me: boolean;
  readonly children: readonly TreeNode[];
}

const byName = Order.mapInput(Order.String, (member: Member) => member.name);

/** The root first, each member holding the people they admitted by name. */
export function memberTree(directory: Directory): readonly TreeNode[] {
  const names = new Map(Arr.map(directory.members, (m) => [m.membership, m.name] as const));
  const admittedBy = (parent: string | null): readonly TreeNode[] =>
    Arr.map(
      Arr.sort(
        Arr.filter(directory.members, (m) => m.parent === parent),
        byName,
      ),
      (member) => ({
        member,
        parentName: member.parent === null ? undefined : names.get(member.parent),
        me: member.membership === directory.me,
        children: admittedBy(member.membership),
      }),
    );
  return admittedBy(null);
}

/** Deeper levels keep their parent's indent so names stay readable on a phone. */
const deepestIndent = 4;

export const indentsChildren = (depth: number) => depth < deepestIndent;

/** The founder's address, or who admitted the member. */
export const memberDetail = ({ member, parentName }: TreeNode) =>
  parentName === undefined
    ? member.email
    : t(`Pozval(a) ${parentName}`, `Запросив(ла) ${parentName}`);

/** What removing a member changes: their children move up and their invitations lapse (H4). */
export interface RemovalPreview {
  readonly member: Member;
  readonly newParent: string | undefined;
  readonly children: readonly Member[];
  readonly invitations: readonly Invitation[];
}

export const removalPreview = (target: string) => (directory: Directory | undefined) => {
  if (directory === undefined) return;
  const member = Arr.findFirst(directory.members, (m) => m.membership === target);
  if (member._tag === "None") return;
  const parent = Arr.findFirst(directory.members, (m) => m.membership === member.value.parent);
  return {
    member: member.value,
    newParent: parent._tag === "Some" ? parent.value.name : undefined,
    children: Arr.filter(directory.members, (m) => m.parent === target),
    invitations: Arr.filter(directory.invitations, (i) => i.inviter === target),
  } satisfies RemovalPreview;
};

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

/** Google addresses are compared trimmed and lowercased, as the server stores them. */
export const normalizeEmail = (email: string) => Str.toLowerCase(Str.trim(email));

export const validEmail = (email: string) => emailPattern.test(normalizeEmail(email));

/** The request being decided, once the directory has loaded (H3). */
export const findRequest = (id: string) => (directory: Directory | undefined) =>
  Arr.findFirst(directory?.requests ?? [], (request) => request.id === id);

const memberName = (directory: Directory | undefined) => (membership: string | null) =>
  Arr.findFirst(directory?.members ?? [], (m) => m.membership === membership).pipe(
    Option.match({ onNone: () => t("Člen domácnosti", "Член домівки"), onSome: (m) => m.name }),
  );

const verbs = {
  approve: () => t("žádost schválil(a)", "схвалив(ла) запит"),
  decline: () => t("žádost zamítl(a)", "відхилив(ла) запит"),
} as const;

/** Our decision, or the one that was accepted first and stands (H3, H5). */
export const decisionView = (outcome: DecisionOutcome) => (directory: Directory | undefined) => {
  const { decision, by } = outcome.decided;
  const body =
    decision === "superseded"
      ? t("Mezitím se přidal(a) přes pozvánku.", "Тим часом приєднався(лася) за запрошенням.")
      : `${memberName(directory)(by)} ${verbs[decision]()}.`;
  return outcome.accepted
    ? { title: t("Hotovo", "Готово"), note: t("Rozhodnutí uloženo", "Рішення збережено"), body }
    : {
        title: t("Žádost už je vyřízená", "Запит уже розглянуто"),
        note: t("Platí dřívější rozhodnutí", "Діє попереднє рішення"),
        body,
      };
};

const removeMessages = {
  removed: () => t("Přístup byl odebrán.", "Доступ скасовано."),
  gone: () => t("Člen už byl odebrán.", "Цього члена вже видалено."),
  forbidden: () => t("Tohoto člena odebrat nemůžete.", "Ви не можете видалити цього члена."),
} satisfies Record<RemoveOutcome, () => string>;

export const removalMessage = (outcome: RemoveOutcome) => removeMessages[outcome]();

/** What the removal changes, spelled out before it is confirmed (H4). */
export const removalNote = (preview: RemovalPreview) => {
  const count = preview.invitations.length;
  const lapse = t(
    `Zrušíme nevyužité pozvánky (${count}). Po připojení odstraníme data domácnosti z jeho zařízení.`,
    `Скасуємо невикористані запрошення (${count}). Після підключення видалимо дані домівки з його пристрою.`,
  );
  if (preview.children.length === 0)
    return { title: t("Nemá pod sebou další členy", "Під ним немає інших членів"), body: lapse };
  const names = Arr.join(
    Arr.map(preview.children, (child) => child.name),
    ", ",
  );
  return {
    title: t("Členové pod ním zůstanou", "Члени під ним залишаться"),
    body: t(
      `${names} budou nově pod: ${preview.newParent ?? "kořen"}. ${lapse}`,
      `${names} тепер будуть під: ${preview.newParent ?? "корінь"}. ${lapse}`,
    ),
  };
};
