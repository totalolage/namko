import { createContext } from "react";

/** Android can reject keyboard requests between Modal.onShow and panel entrance. */
export function sheetReady({
  android,
  shown,
  entered,
}: {
  readonly android: boolean;
  readonly shown: boolean;
  readonly entered: boolean;
}) {
  return android ? shown && entered : undefined;
}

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
