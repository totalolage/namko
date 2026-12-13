import * as Arr from "effect/Array";
import * as Str from "effect/String";

// Pure household access rules. The service gathers facts inside one serialized transaction.

export type RequestState = "none" | "pending" | "approved" | "declined" | "superseded";

export interface AdmissionFacts {
  readonly active: boolean;
  readonly seeded: boolean;
  readonly rootExists: boolean;
  readonly invited: boolean;
  readonly removed: boolean;
  readonly request: RequestState;
}

export type Admission =
  | "active"
  | "activate-root"
  | "accept-invitation"
  | "removed"
  | "waiting"
  | "declined"
  | "request";

const byRequest = {
  none: "request",
  pending: "waiting",
  declined: "declined",
  // An approved or superseded request always produced a membership, so its absence means removal.
  approved: "removed",
  superseded: "removed",
} as const satisfies Record<RequestState, Admission>;

/** Invitations override declines and removals. Requests never readmit a removed person. */
export const admission = (facts: AdmissionFacts): Admission => {
  if (facts.active) return "active";
  if (facts.seeded && !facts.rootExists) return "activate-root";
  if (facts.invited) return "accept-invitation";
  if (facts.removed) return "removed";
  return byRequest[facts.request];
};

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const normalizeEmail = (email: string) => {
  const normalized = Str.toLowerCase(Str.trim(email));
  return emailPattern.test(normalized) && normalized.length <= 320 ? normalized : undefined;
};

/** Parent links of active members. The root maps to null. */
export type Tree = ReadonlyMap<string, string | null>;

/** Ancestors of a member, nearest first. Stops on a cycle. */
export const ancestors = (link: { readonly tree: Tree; readonly member: string }) => {
  const seen: Array<string> = [];
  let parent = link.tree.get(link.member) ?? null;
  while (parent !== null && !Arr.contains(seen, parent)) {
    seen.push(parent);
    parent = link.tree.get(parent) ?? null;
  }
  return seen;
};

/** Only a strict ancestor removes a member, and the root has none. */
export const canRemove = (removal: {
  readonly tree: Tree;
  readonly actor: string;
  readonly target: string;
}) => Arr.contains(ancestors({ tree: removal.tree, member: removal.target }), removal.actor);
