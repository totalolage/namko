/** What an online-only screen can show: `stale` data is read only, `unavailable` has none. */
export type Availability = "loading" | "ready" | "stale" | "unavailable";

export type LoadStatus = "idle" | "pending" | "done" | "failed";

export function availability(input: {
  readonly offline: boolean;
  readonly status: LoadStatus;
  readonly loaded: boolean;
}): Availability {
  const cut = input.offline || input.status === "failed";
  if (input.loaded) return cut ? "stale" : "ready";
  return cut ? "unavailable" : "loading";
}
