import { createContext } from "react";

/** Only Android sheets need to wait for their own window to be shown. */
export const AndroidSheetShown = createContext<boolean | undefined>(undefined);

export function fieldFocus({
  autoFocus,
  shown,
}: {
  readonly autoFocus: boolean | undefined;
  readonly shown: boolean | undefined;
}) {
  if (autoFocus !== true) return "none";
  if (shown === undefined) return "mount";
  return shown ? "onShow" : "none";
}
