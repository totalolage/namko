import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { createContext, useContext } from "react";
import {
  type HomeProjection,
  type PendingRequest,
  smartLaunchTarget,
} from "../../../../../packages/core/src/home";
import type { Directory } from "../household/api";
import { type Availability, availability, type LoadStatus } from "./availability";

export interface HouseholdDirectoryValue {
  /** The last loaded directory of the active membership. It outlives a failed refresh. */
  readonly directory: Directory | undefined;
  readonly state: Availability;
  readonly pending: boolean;
  readonly requests: readonly PendingRequest[];
  /** Reloads while online. */
  readonly refresh: () => void;
  /** Tries the connection again, offline included. */
  readonly retry: () => void;
}

const nothing = () => undefined;

export const HouseholdDirectory = createContext<HouseholdDirectoryValue>({
  directory: undefined,
  state: "loading",
  pending: false,
  requests: [],
  refresh: nothing,
  retry: nothing,
});

export const useHouseholdDirectory = () => useContext(HouseholdDirectory);
export const usePendingRequests = () => useHouseholdDirectory().requests;
export const useRefreshRequests = () => useHouseholdDirectory().refresh;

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

/** The access requests Home and the hub offer for a decision. */
export const pendingRequests = (directory: Directory | undefined): readonly PendingRequest[] =>
  Arr.map(directory?.requests ?? [], (request) => ({
    id: request.id,
    name: Str.trim(request.name) || request.email,
  }));

/** What the screens show for a directory and the last attempt to load it. */
export const directoryView = (input: {
  readonly directory: Directory | undefined;
  readonly offline: boolean;
  readonly status: LoadStatus;
}) => ({
  directory: input.directory,
  state: availability({
    offline: input.offline,
    status: input.status,
    loaded: input.directory !== undefined,
  }),
  pending: input.status === "pending",
  requests: pendingRequests(input.directory),
});

const directoryPaths: readonly string[] = ["/", "/household", "/members"];

/** The screen that shows the directory, or an empty string. Each arrival on one reloads it. */
export const directoryScreen = (path: string) => (Arr.contains(directoryPaths, path) ? path : "");

/** Fetches the directory on the first online load, retrying after failure, and on its screens. */
export function shouldFetchDirectory(input: {
  readonly online: boolean;
  readonly screen: string;
  readonly membership: string;
  readonly loadedFor: string;
}): boolean {
  return (
    input.online &&
    input.membership !== "" &&
    (input.screen !== "" || input.loadedFor !== input.membership)
  );
}

/** Returns "/list" once per membership only when opening Home while actively shopping (never overriding deep links). */
export function smartLaunchRoute(input: {
  readonly path: string;
  readonly pending: string;
  readonly membership: string;
  readonly launched: string;
  readonly projection: Pick<HomeProjection, "activeShoppers" | "rows">;
}): "/list" | null {
  if (input.membership === "" || input.launched === input.membership) return null;
  if (input.pending !== "/" || input.path !== "/") return null;
  return smartLaunchTarget({ projection: input.projection, membership: input.membership }) ===
    "list"
    ? "/list"
    : null;
}
