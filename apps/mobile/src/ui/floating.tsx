import * as Arr from "effect/Array";
import {
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Keyboard, Platform, Pressable, StyleSheet, View } from "react-native";
import {
  dismissNewest,
  FloatingContext,
  type Host,
  type HostView,
  type Layer,
  type Measurable,
  withLayer,
} from "./floating-context";
import {
  type EventSource,
  escapeGuard,
  followBursts,
  followers,
  type KeyEvent,
  listen,
  whenMounted,
} from "./floating-follow";
import { keepPlacement, type Placement, placeFloating } from "./floating-place";

/** Wrapped so the browser's frame functions keep their window receiver. */
const frames = {
  request: (run: () => void) => requestAnimationFrame(run),
  cancel: (id: number) => cancelAnimationFrame(id),
};

/**
 * The surface floating lists render into, above its children and outside every scroll view, so a
 * list never reflows the form or gets clipped by it. The app root and each modal sheet own one.
 */
export function FloatingHost({
  children,
  dismissRef,
}: {
  readonly children: ReactNode;
  /** Receives the host's dismiss, for an owner above it such as a modal's Back handler. */
  readonly dismissRef?: RefObject<() => boolean>;
}) {
  const { host, layers } = useHostState();
  useWebEscape(host.dismiss);
  useMovement(host.follow);
  if (dismissRef !== undefined) dismissRef.current = host.dismiss;
  return (
    <FloatingContext value={host}>
      <View onLayout={() => host.follow(120)} pointerEvents="box-none" style={styles.fill}>
        {children}
        <View
          pointerEvents="box-none"
          ref={host.frame}
          style={[StyleSheet.absoluteFill, styles.frame]}
        >
          {Arr.map([...layers], ([id, layer]) => (
            <View key={id} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
              {layer.node}
            </View>
          ))}
        </View>
      </View>
    </FloatingContext>
  );
}

/** The open layers and a host whose identity never changes, so lists never resubscribe. */
function useHostState() {
  const frame = useRef<HostView>(null);
  const [layers, setLayers] = useState<ReadonlyMap<string, Layer>>(() => new Map());
  const latest = useRef(layers);
  latest.current = layers;
  const host = useMemo(
    (): Host => ({
      frame,
      set: (id, layer) => setLayers((current) => withLayer({ layers: current, id, layer })),
      dismiss: () => dismissNewest(latest.current),
      ...followers(),
    }),
    [],
  );
  return { host, layers };
}

/** On the web, Escape closes an open list first, before a modal sheet sees it. */
function useWebEscape(dismiss: () => boolean) {
  useEffect(() => (Platform.OS === "web" ? guardEscape(dismiss) : undefined), [dismiss]);
}

function guardEscape(dismiss: () => boolean) {
  const guard = escapeGuard(dismiss);
  const down = (event: Event) => guard.down(keyEvent(event));
  const up = (event: Event) => guard.up(keyEvent(event));
  globalThis.addEventListener("keydown", down, true);
  globalThis.addEventListener("keyup", up, true);
  return () => {
    globalThis.removeEventListener("keydown", down, true);
    globalThis.removeEventListener("keyup", up, true);
  };
}

function keyEvent(event: Event): KeyEvent {
  return {
    key: String(Reflect.get(event, "key")),
    preventDefault: () => event.preventDefault(),
    stopPropagation: () => event.stopPropagation(),
  };
}

/** Lists follow their anchors for a short while after each movement event. */
function useMovement(follow: (ms: number) => void) {
  useEffect(
    () => (Platform.OS === "web" ? webMovement(follow) : keyboardMovement(follow)),
    [follow],
  );
}

/** Any scroll and the browser keyboard move anchors without a React layout. */
function webMovement(follow: (ms: number) => void) {
  const view: EventSource | undefined = Reflect.get(globalThis, "visualViewport") ?? undefined;
  return listen({
    events: [
      [globalThis, "scroll"],
      [view, "resize"],
      [view, "scroll"],
    ],
    run: () => follow(120),
  });
}

/** The Android keyboard resizes the window and moves the drawer. */
function keyboardMovement(follow: (ms: number) => void) {
  const shown = Keyboard.addListener("keyboardDidShow", () => follow(400));
  const hidden = Keyboard.addListener("keyboardDidHide", () => follow(400));
  return () => {
    shown.remove();
    hidden.remove();
  };
}

interface Tracked {
  readonly frame: RefObject<HostView | null>;
  readonly anchor: RefObject<Measurable | null>;
  readonly width: number;
  readonly height: number;
  readonly onFollow: Host["onFollow"];
}

/**
 * Measures once whenever the inputs change, then follows the anchor frame by frame only for the
 * bursts the host asks for after a scroll, keyboard or layout change. Idle lists cost nothing.
 */
function usePlacement(input: Tracked) {
  const { frame, anchor, width, height, onFollow } = input;
  const [placement, setPlacement] = useState<Placement>({ kind: "hidden" });
  useEffect(
    () => (width > 0 ? track({ frame, anchor, width, height, onFollow }, setPlacement) : undefined),
    [frame, anchor, width, height, onFollow],
  );
  return placement;
}

function track(input: Tracked, setPlacement: (next: (before: Placement) => Placement) => void) {
  const bursts = followBursts({ measure: measurer(input, setPlacement), frames });
  // Opening can coincide with the keyboard or a drawer settling, so the first burst is longer.
  bursts.follow(450);
  const unsubscribe = input.onFollow(bursts.follow);
  return () => {
    unsubscribe();
    bursts.stop();
  };
}

function measurer(input: Tracked, setPlacement: (next: (before: Placement) => Placement) => void) {
  const done = (next: Placement) => setPlacement(keepPlacement(next));
  return () =>
    whenMounted({
      host: input.frame.current,
      target: input.anchor.current,
      run: (host, target) =>
        measurePlacement({ host, target, width: input.width, height: input.height, done }),
    });
}

function measurePlacement(input: {
  readonly host: Measurable;
  readonly target: Measurable;
  readonly width: number;
  readonly height: number;
  readonly done: (placement: Placement) => void;
}) {
  input.host.measureInWindow((hx, hy, width, hostHeight) =>
    input.target.measureInWindow((x, y, w, h) =>
      placeFloating({
        anchor: { x: x - hx, y: y - hy, width: w, height: h },
        host: { width, height: hostHeight },
        visibleBottom: visibleWindowBottom() - hy,
        width: input.width,
        height: input.height,
      }).then(input.done),
    ),
  );
}

interface VisualViewport {
  readonly height: number;
  readonly offsetTop: number;
}

/** The page's visible bottom edge, above a browser keyboard. Native windows resize instead. */
function visibleWindowBottom() {
  if (Platform.OS !== "web") return Number.POSITIVE_INFINITY;
  const view: VisualViewport | undefined = Reflect.get(globalThis, "visualViewport") ?? undefined;
  return view === undefined ? Number.POSITIVE_INFINITY : view.offsetTop + view.height;
}

const slotStyle = (placement: Placement) =>
  placement.kind === "hidden"
    ? styles.unplaced
    : placement.kind === "below"
      ? { top: placement.edge }
      : { bottom: placement.edge };

const panelStyle = (placement: Placement) =>
  placement.kind === "hidden"
    ? undefined
    : {
        minWidth: placement.minWidth,
        maxWidth: placement.maxWidth,
        maxHeight: placement.maxHeight,
        transform: [{ translateX: placement.left }],
      };

function Positioned(props: {
  readonly host: Host;
  readonly anchor: RefObject<Measurable | null>;
  readonly preferred: number;
  readonly render: (layout: FloatingLayout) => ReactNode;
}) {
  const { frame, onFollow } = props.host;
  const [content, setContent] = useState(props.preferred);
  const [width, setWidth] = useState(0);
  const height = Math.min(content, props.preferred);
  const placement = usePlacement({ frame, anchor: props.anchor, width, height, onFollow });
  // Until placed, the list lays out invisibly so its natural width and height are known.
  return (
    <View pointerEvents="box-none" style={[styles.slot, slotStyle(placement)]}>
      <View
        onLayout={(event) => {
          const next = Math.ceil(event.nativeEvent.layout.width);
          if (next > 0) setWidth(next);
        }}
        pointerEvents={placement.kind === "hidden" ? "none" : "auto"}
        style={[styles.panel, panelStyle(placement)]}
      >
        {props.render({
          maxHeight: placement.kind === "hidden" ? props.preferred : placement.maxHeight,
          onContentHeight: setContent,
        })}
      </View>
    </View>
  );
}

function Backdrop({ onDismiss }: { readonly onDismiss: () => void }) {
  return (
    <Pressable
      accessible={false}
      onPress={onDismiss}
      style={StyleSheet.absoluteFill}
      tabIndex={-1}
    />
  );
}

/** What a floating list is given to lay itself out. */
export interface FloatingLayout {
  readonly maxHeight: number;
  /** Report the list's content height, so a short list is placed by its real size. */
  readonly onContentHeight: (height: number) => void;
}

export interface FloatingProps {
  readonly open: boolean;
  /** The control the list hangs from. */
  readonly anchor: RefObject<Measurable | null>;
  readonly onDismiss: () => void;
  /** A select closes on a tap anywhere else. A text field closes when it loses focus instead. */
  readonly backdrop?: boolean;
  /** The tallest the list may grow. */
  readonly preferred?: number;
  /** Renders the list into the space it was given. */
  readonly children: (layout: FloatingLayout) => ReactNode;
}

/**
 * Shows a list anchored under its control, or above it when the keyboard or the window edge
 * leaves more room there. It renders into the nearest FloatingHost, so it overlays the form
 * instead of pushing it down.
 */
export function Floating(props: FloatingProps) {
  const host = use(FloatingContext);
  return host === undefined ? null : <Hosted {...props} host={host} />;
}

function FloatingLayer(props: FloatingProps & { readonly host: Host }) {
  return (
    <>
      {props.backdrop === true && <Backdrop onDismiss={props.onDismiss} />}
      <Positioned
        anchor={props.anchor}
        host={props.host}
        preferred={props.preferred ?? 288}
        render={props.children}
      />
    </>
  );
}

/** Keeps this list's layer in the host in step with every render, and removes it on unmount. */
function Hosted(props: FloatingProps & { readonly host: Host }) {
  const { host, onDismiss } = props;
  const id = useId();
  const node = props.open ? <FloatingLayer {...props} /> : undefined;
  useLayoutEffect(() => host.set(id, node === undefined ? undefined : { node, onDismiss }));
  useLayoutEffect(() => () => host.set(id, undefined), [host, id]);
  return null;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  frame: { overflow: "hidden" },
  slot: { position: "absolute", left: 0, right: 0 },
  panel: { alignSelf: "flex-start" },
  unplaced: { top: 0, opacity: 0 },
});
