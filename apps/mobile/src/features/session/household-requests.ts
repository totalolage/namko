import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { createContext, useContext } from "react";
import {
  type HomeProjection,
  type PendingRequest,
  smartLaunchTarget,
} from "../../../../../packages/core/src/home";
import type { Directory } from "../household/api";

export interface DirectorySummary {
  readonly initials: readonly string[];
  readonly requests: readonly PendingRequest[];
}

export interface HouseholdRequestsValue {
  readonly requests: readonly PendingRequest[];
  readonly refresh: () => void;
}

const emptyRefresh = () => undefined;

export const HouseholdRequests = createContext<HouseholdRequestsValue>({
  requests: [],
  refresh: emptyRefresh,
});

export const usePendingRequests = () => useContext(HouseholdRequests).requests;
export const useRefreshRequests = () => useContext(HouseholdRequests).refresh;

/** Keeps the last loaded directory for the active membership while a refresh is pending or fails. */
export function retainDirectory(input: {
  readonly previous: Directory | undefined;
  readonly next: Directory | undefined;
  readonly membership: string;
}): Directory | undefined {
  if (input.next !== undefined && input.next.me === input.membership) return input.next;
  if (input.previous !== undefined && input.previous.me === input.membership) return input.previous;
  return undefined;
}

/** Membership that owns the retained directory, or empty string when none is loaded. */
export function directoryOwner(directory: Directory | undefined): string {
  return directory === undefined ? "" : directory.me;
}

/** Extracts header initials and Home pending access requests for the active membership. */
export function summarizeDirectory(input: {
  readonly directory: Directory | undefined;
  readonly membership: string;
}): DirectorySummary {
  const { directory, membership } = input;
  if (directory === undefined || directory.me !== membership) {
    return { initials: [], requests: [] };
  }
  return {
    initials: Arr.map(Arr.take(directory.members, 2), (member) =>
      Str.toUpperCase(Str.slice(0, 1)(Str.trim(member.name || member.email))),
    ),
    requests: Arr.map(directory.requests, (request) => ({
      id: request.id,
      name: Str.trim(request.name) || request.email,
    })),
  };
}

/** Fetches the household directory on initial online load (retrying after failure) and whenever Home becomes active online. */
export function shouldFetchDirectory(input: {
  readonly online: boolean;
  readonly onHome: boolean;
  readonly membership: string;
  readonly loadedFor: string;
}): boolean {
  return (
    input.online &&
    input.membership !== "" &&
    (input.onHome || input.loadedFor !== input.membership)
  );
}

/** Returns "/list" once per membership only when opening Home while actively shopping (never overriding deep links). */
export function smartLaunchRoute(input: {
  readonly path: string;
  readonly pending: string;
  readonly membership: string;
  readonly launched: string;
  readonly projection: Pick<HomeProjection, "participants" | "finished">;
}): "/list" | null {
  if (input.membership === "" || input.launched === input.membership) return null;
  if (input.pending !== "/" || input.path !== "/") return null;
  return smartLaunchTarget({ projection: input.projection, membership: input.membership }) ===
    "list"
    ? "/list"
    : null;
}
