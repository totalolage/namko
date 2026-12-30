import * as Effect from "effect/Effect";
import { createContext, useContext, useState } from "react";
import type { EnrichmentSettingsResponse } from "../../../../../packages/core/src/enrichment";
import { updateEnrichmentSettings } from "../../../../../packages/core/src/enrichment-http";
import { api } from "../session/app-session";
import type { Availability } from "../session/availability";
import { useHousehold, useRequest } from "../session/hooks";
import type { AiSettingsPatch } from "./ai-settings";

interface AiSettingsValue {
  /** The last settings the server confirmed. They outlive a failed refresh. */
  readonly data: EnrichmentSettingsResponse | undefined;
  readonly state: Availability;
  readonly offline: boolean;
  readonly pending: boolean;
  readonly accept: (data: EnrichmentSettingsResponse) => void;
  readonly retry: () => void;
}

const nothing = () => undefined;

export const AiSettings = createContext<AiSettingsValue>({
  data: undefined,
  state: "loading",
  offline: false,
  pending: false,
  accept: nothing,
  retry: nothing,
});

export const useAiSettings = () => useContext(AiSettings);

/** Saves one change and publishes the settings the server confirmed. */
export function useSaveAiSettings() {
  const { membership } = useHousehold();
  const { accept } = useAiSettings();
  const [state, run] = useRequest<void>();
  const [patch, setPatch] = useState<AiSettingsPatch | undefined>(undefined);
  const save = (next: AiSettingsPatch, saved: () => void = nothing) => {
    setPatch(next);
    run(
      updateEnrichmentSettings({ origin: api.origin, body: { membership, ...next } }).pipe(
        Effect.flatMap((reply) =>
          Effect.sync(() => {
            accept(reply);
            saved();
          }),
        ),
      ),
    );
  };
  const saving = state._tag === "pending";
  return { save, status: state._tag, patch: saving ? patch : undefined };
}
