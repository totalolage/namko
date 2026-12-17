import { type ComponentRef, createContext, type ReactNode, type RefObject, use } from "react";
import type { View } from "react-native";

/** Anything that reports where it is on screen: a View or a TextInput. */
export interface Measurable {
  readonly measureInWindow: (
    callback: (x: number, y: number, width: number, height: number) => void,
  ) => void;
}

export interface Layer {
  readonly node: ReactNode;
  readonly onDismiss: () => void;
}

export type HostView = ComponentRef<typeof View>;

export interface Host {
  readonly frame: RefObject<HostView | null>;
  readonly set: (id: string, layer: Layer | undefined) => void;
  /** Closes the newest layer. False when none is open, so Escape or Back fall through. */
  readonly dismiss: () => boolean;
  /** Asks open lists to follow their anchors for the next `ms` milliseconds. */
  readonly follow: (ms: number) => void;
  readonly onFollow: (listener: (ms: number) => void) => () => void;
}

/** Set by the app root and each modal sheet, so every list has a host above it. */
export const FloatingContext = createContext<Host | undefined>(undefined);

/** The layers after one list opens, updates or closes. Closing an absent list changes nothing. */
export const withLayer = ({
  layers,
  id,
  layer,
}: {
  readonly layers: ReadonlyMap<string, Layer>;
  readonly id: string;
  readonly layer: Layer | undefined;
}): ReadonlyMap<string, Layer> => {
  if (layer === undefined && !layers.has(id)) return layers;
  const next = new Map(layers);
  if (layer === undefined) next.delete(id);
  else next.set(id, layer);
  return next;
};

/** Dismisses the most recently opened list, reporting whether there was one. */
export const dismissNewest = (layers: ReadonlyMap<string, Layer>) => {
  const newest = [...layers.values()].at(-1);
  newest?.onDismiss();
  return newest !== undefined;
};

/**
 * Tells open lists that their anchors may be moving, such as from a scroll view's onScroll or a
 * drawer's position. Outside a host it does nothing, since no list can be open there.
 */
export function useFloatingFollow() {
  return use(FloatingContext)?.follow ?? (() => undefined);
}
