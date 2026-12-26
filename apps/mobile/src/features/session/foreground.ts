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
