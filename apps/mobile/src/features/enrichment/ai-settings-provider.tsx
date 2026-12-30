import * as Effect from "effect/Effect";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EnrichmentSettingsResponse } from "../../../../../packages/core/src/enrichment";
import { fetchEnrichmentSettings } from "../../../../../packages/core/src/enrichment-http";
import { api } from "../session/app-session";
import { availability } from "../session/availability";
import { useHousehold, useRequest, useRetry } from "../session/hooks";
import { AiSettings } from "./ai-settings-state";

const aiScreen = (path: string) => (path === "/household" || path === "/ai-settings" ? path : "");

/** The newest settings. A save makes every earlier read stale, whichever reply arrives last. */
function useNewestSettings() {
  const [data, setData] = useState<EnrichmentSettingsResponse | undefined>(undefined);
  const saves = useRef(0);
  const accept = useCallback((next: EnrichmentSettingsResponse) => {
    saves.current += 1;
    setData(next);
  }, []);
  const beginRead = useCallback(() => {
    const before = saves.current;
    return (next: EnrichmentSettingsResponse) =>
      Effect.sync(() => {
        if (saves.current === before) setData(next);
      });
  }, []);
  return { data, accept, beginRead };
}

function useAiSettingsData(membership: string) {
  const { data, accept, beginRead } = useNewestSettings();
  const [{ _tag: status }, run] = useRequest<void>();
  const load = useCallback(() => {
    if (api.origin === "" || membership === "") return;
    const read = fetchEnrichmentSettings({ origin: api.origin, membership });
    run(read.pipe(Effect.flatMap(beginRead())));
  }, [membership, run, beginRead]);
  return { data, status, load, accept };
}

/**
 * The household's AI settings, shared by the hub summary and the settings screen. The owner keys
 * it by membership. Each arrival on one of those screens reloads it.
 */
export function AiSettingsProvider({
  path,
  children,
}: {
  readonly path: string;
  readonly children: ReactNode;
}) {
  const { membership, snapshot } = useHousehold();
  const { offline } = snapshot.client;
  const { data, status, load, accept } = useAiSettingsData(membership);
  const retry = useRetry(load);
  const screen = aiScreen(path);
  useEffect(() => {
    if (screen !== "" && !offline) load();
  }, [screen, offline, load]);
  const value = useMemo(
    () => ({
      data,
      state: availability({ offline, status, loaded: data !== undefined }),
      offline,
      pending: status === "pending",
      accept,
      retry,
    }),
    [data, offline, status, accept, retry],
  );
  return <AiSettings.Provider value={value}>{children}</AiSettings.Provider>;
}
