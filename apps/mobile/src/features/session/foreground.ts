import type { AppStateSource } from "../../updates/update-check";

interface Visibility {
  readonly visibilityState: string;
  readonly addEventListener: (type: "visibilitychange", listen: () => void) => void;
  readonly removeEventListener: (type: "visibilitychange", listen: () => void) => void;
}

/** Web AppState also reports visibility. Listen to just one source per platform. */
export const watchForeground =
  (sources: { readonly app: AppStateSource; readonly page?: Visibility }) =>
  (refresh: () => void) => {
    const { app, page } = sources;
    if (page !== undefined) {
      const changed = () => {
        if (page.visibilityState === "visible") refresh();
      };
      page.addEventListener("visibilitychange", changed);
      return () => page.removeEventListener("visibilitychange", changed);
    }
    const subscription = app.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  };

/** Empty polls emit a fresh array with identical operations; keep the session clock stable. */
export function sameJournal(input: {
  readonly previous: ReadonlyArray<{ readonly id: string }>;
  readonly next: ReadonlyArray<{ readonly id: string }>;
}): boolean {
  const { previous, next } = input;
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let i = 0; i < previous.length; i++) {
    if (previous[i]?.id !== next[i]?.id) return false;
  }
  return true;
}
