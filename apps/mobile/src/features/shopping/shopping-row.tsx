import * as Effect from "effect/Effect";
import {
  type ComponentRef,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type AccessibilityActionEvent,
  type KeyDownEvent,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import {
  GestureDetector,
  type PanGestureActiveEvent,
  useCompetingGestures,
  useLongPressGesture,
  usePanGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { t, useLocale } from "../../locale";
import { fork } from "../../runtime/request-intent";
import { Icon, TrashMark } from "../../ui/art";
import { GroceryFace } from "../../ui/grocery";
import { checkLabel } from "../../ui/grocery-label";
import { holdPreview, pulse, tactile } from "../../ui/haptics";
import { curves, durations } from "../../ui/motion";
import { type Slot, shiftOf } from "../../ui/reorder";
import { type ReorderList, useReorderList } from "../../ui/reorder-list";
import {
  armAfter,
  holdToOpen,
  liftSlop,
  movedBeyondSlop,
  type Release,
  releaseOf,
  rowInset,
} from "./drag-row";
import { keyIntent, restingReveal, revealAt, type Swipe, type SwipeEvent, step } from "./swipe";

export interface ShoppingRowProps {
  readonly name: string;
  readonly amount: string;
  /** Without a photo the row keeps a grey square in its place. */
  readonly photo?: ReactNode;
  /** The next row to pick, the last unchecked one. */
  readonly next: boolean;
  /** Position among the unchecked rows. */
  readonly index: number;
  readonly onTick: () => void;
  /** Opens sizes and custom amounts. */
  readonly onHold: () => void;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
  /** Moves the row to another position among the unchecked rows for this trip. */
  readonly onMove: (index: number) => void;
}

interface ActionRowProps {
  readonly name: string;
  readonly amount: string;
  readonly index: number;
  readonly last: boolean;
  readonly leading?: ReactNode;
  readonly children: ReactNode;
  readonly shopping?: ShoppingRowProps;
  /** Runs when a non-shopping row is tapped; defaults to `onEdit`. */
  readonly onPress?: () => void;
  readonly onMove: (index: number) => void;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}

type RowNode = RefObject<ComponentRef<typeof View> | null>;

/**
 * An unchecked shopping row. A tap anywhere ticks it once. Swiping left reveals
 * edit and remove in place of the amount and check. Holding 250 ms arms a drag
 * among the unchecked rows; holding still for 500 ms opens sizes on release.
 * Scrolling, swiping or dragging never ticks or opens sizes. On the web, Enter
 * and Space tick, arrow left shows the actions and arrow right or Escape hides them.
 */
export function ShoppingRow(props: ShoppingRowProps) {
  return (
    <ActionRow {...props} shopping={props} last={props.next}>
      <GroceryFace
        amount={props.amount}
        checked={false}
        name={props.name}
        next={props.next}
        photo={props.photo}
      />
    </ActionRow>
  );
}

function Leading({
  children,
  swipe,
}: {
  readonly children: ReactNode;
  readonly swipe: SwipeControl;
}) {
  return (
    <GestureDetector gesture={useSwipeGesture(swipe)} touchAction="pan-y">
      <View>{children}</View>
    </GestureDetector>
  );
}

function useShoppingPan(node: RowNode, shopping: ActionRowProps["shopping"]) {
  useEffect(() => {
    // Composed web gestures write touch-action:none when they attach.
    const row = node.current;
    if (Platform.OS !== "web" || shopping === undefined || row === null) return;
    const frame = requestAnimationFrame(() => {
      const rowStyle: { touchAction: string } = Reflect.get(row, "style");
      rowStyle.touchAction = "pan-y";
    });
    return () => cancelAnimationFrame(frame);
  }, [node, shopping]);
}

export function ActionRow(props: ActionRowProps) {
  const next = props.shopping?.next === true;
  const inset = props.leading !== undefined;
  useLocale();
  const list = useReorderList();
  const node: RowNode = useRef(null);
  const swipe = useSwipe(props, node);
  const press = usePress(list, props, node, swipe.state === "closed");
  const gesture = useCompetingGestures(useSwipeGesture(swipe), useTap(swipe.send), press.gesture);
  const style = useRowStyle(list, props.index, press.armed);
  useShoppingPan(node, props.shopping);
  const { reveal } = swipe;
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateX: -reveal.value }],
  }));
  const place = usePlace(list, props.index);
  return (
    <Animated.View onLayout={place} style={[styles.row, inset && styles.insetRow, style.lifted]}>
      <Animated.View
        style={[styles.row, styles.foreground, inset && styles.insetForeground, slide]}
      >
        <View className={inset ? "flex-row items-center gap-3 border-b border-line" : ""}>
          {props.leading !== undefined && <Leading swipe={swipe}>{props.leading}</Leading>}
          <GestureDetector gesture={gesture} touchAction="pan-y">
            <View
              ref={node}
              style={inset && styles.body}
              accessible
              focusable
              accessibilityRole={props.shopping !== undefined ? "checkbox" : "button"}
              accessibilityLabel={
                props.shopping === undefined
                  ? props.name
                  : checkLabel({ name: props.name, checked: false })
              }
              accessibilityValue={{ text: props.amount }}
              accessibilityState={props.shopping !== undefined ? { checked: false } : {}}
              accessibilityActions={accessibilityActions(props)}
              onAccessibilityAction={onAccessibilityAction(props)}
              {...swipe.keys}
            >
              {props.children}
            </View>
          </GestureDetector>
        </View>
        <Animated.View
          pointerEvents="none"
          style={[styles.tint, inset && styles.rounded, next && styles.nextTint, style.tint]}
        />
      </Animated.View>
      <Actions name={props.name} next={next} swipe={swipe} />
    </Animated.View>
  );
}

interface SwipeControl {
  readonly state: Swipe;
  readonly reveal: SharedValue<number>;
  readonly send: (event: SwipeEvent) => void;
  /** Web key handling for the row and its actions. */
  readonly keys: { readonly onKeyDown: (event: KeyDownEvent) => void };
}

const rowEasing = Easing.bezier(...curves.out);

function useSwipe(props: ActionRowProps, node: RowNode): SwipeControl {
  const [state, setState] = useState<Swipe>("closed");
  const reveal = useSharedValue(0);
  const duration = useReducedMotion() ? 0 : durations.quick;
  const commands = swipeCommands(props);
  const send = (event: SwipeEvent) => {
    const next = step(state, event);
    setState(next.swipe);
    reveal.value = withTiming(restingReveal(next.swipe), { duration, easing: rowEasing });
    commands[next.command]();
  };
  return { state, reveal, send, keys: rowKeys(send, node) };
}

function swipeCommands(props: ActionRowProps) {
  return {
    none: () => undefined,
    tick:
      props.shopping !== undefined
        ? tactile(props.shopping.onTick)
        : (props.onPress ?? props.onEdit),
    edit: props.onEdit,
    delete: props.onDelete,
  };
}

/** Enter and Space reach the tap gesture through the gesture handler's keyboard support. */
function rowKeys(send: (event: SwipeEvent) => void, node: RowNode) {
  const commands = {
    show: () => send({ kind: "show" }),
    hide: () => {
      // Hidden actions leave the focus order, so focus returns to the row.
      node.current?.focus();
      send({ kind: "hide" });
    },
    press: () => undefined,
    none: () => undefined,
  };
  return {
    onKeyDown: (event: KeyDownEvent) => {
      const intent = keyIntent(event.nativeEvent.key);
      if (intent !== "none") event.preventDefault();
      commands[intent]();
    },
  };
}

function useTap(send: (event: SwipeEvent) => void) {
  return useTapGesture({
    maxDuration: armAfter,
    maxDistance: liftSlop,
    onActivate: () => {
      "worklet";
      scheduleOnRN(send, { kind: "tap" });
    },
  });
}

function useSwipeGesture({ reveal, send }: SwipeControl) {
  const start = useSharedValue(0);
  return usePanGesture({
    activeOffsetX: [-liftSlop, liftSlop],
    failOffsetY: [-liftSlop, liftSlop],
    onActivate: () => {
      "worklet";
      start.value = reveal.value;
    },
    onUpdate: (event) => {
      "worklet";
      reveal.value = revealAt({ start: start.value, translation: event.translationX });
    },
    onDeactivate: (event) => {
      "worklet";
      scheduleOnRN(send, { kind: "release", reveal: reveal.value, velocity: -event.velocityX });
    },
  });
}

interface PressState {
  readonly held: SharedValue<boolean>;
  readonly lifted: SharedValue<boolean>;
  readonly armed: SharedValue<boolean>;
}

/** Hold 250 ms to arm a drag; a stationary hold of 500 ms opens sizes on release. */
function usePress(list: ReorderList, props: ActionRowProps, node: RowNode, enabled: boolean) {
  const press: PressState = {
    held: useSharedValue(false),
    lifted: useSharedValue(false),
    armed: useSharedValue(false),
  };
  const handlers = usePressHandlers(list, props, node);
  const drag = useDragGesture({ list, press, index: props.index, enabled, handlers });
  const hold = useLongPressGesture({
    enabled: enabled && props.shopping !== undefined,
    minDuration: holdToOpen,
    maxDistance: liftSlop,
    onActivate: () => {
      "worklet";
      press.held.value = true;
    },
  });
  return { gesture: useSimultaneousGestures(drag, hold), armed: press.armed };
}

interface PressHandlers {
  readonly arm: () => void;
  readonly lift: () => void;
  readonly finish: (release: Release, to: number) => void;
}

function usePressHandlers(list: ReorderList, props: ActionRowProps, node: RowNode) {
  const [preview] = useState(holdPreview);
  const later = useLater();
  const lock = touchLock(node);
  useEffect(() => preview.cancel, [preview]);
  const outcomes = {
    open: () => {
      list.settle();
      if (props.shopping !== undefined) tactile(props.shopping.onHold)();
    },
    move: (to: number) => {
      props.onMove(to);
      // A move the list rejects still returns the rows to rest.
      later(list.settle);
    },
    settle: list.settle,
  };
  const handlers: PressHandlers = {
    arm: () => {
      lock(true);
      if (props.shopping !== undefined) preview.start(holdToOpen - armAfter);
    },
    lift: () => {
      preview.cancel();
      pulse();
      list.follow(true);
    },
    finish: (release, to) => {
      preview.cancel();
      lock(false);
      list.follow(false);
      outcomes[release](to);
    },
  };
  return handlers;
}

/** Runs an action shortly unless the row unmounts first. */
function useLater() {
  const pending = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => pending.current?.(), []);
  return (action: () => void) => {
    pending.current = fork(Effect.sleep(400).pipe(Effect.andThen(Effect.sync(action))));
  };
}

interface Cancelable {
  readonly preventDefault: () => void;
}
type Listen = (
  type: "touchmove",
  listener: (event: Cancelable) => void,
  options: { readonly passive: boolean },
) => void;

const holdPage = (event: Cancelable) => event.preventDefault();

/** Lets a browser keep scrolling with a touch until the row arms, then holds the page still. */
function touchLock(node: RowNode) {
  return (locked: boolean) => {
    // React Native Web renders a View as a DOM element; native views have no listeners.
    const target = Platform.OS === "web" ? node.current : null;
    const listen: Listen | undefined =
      target === null
        ? undefined
        : Reflect.get(target, locked ? "addEventListener" : "removeEventListener");
    listen?.call(target, "touchmove", holdPage, { passive: false });
  };
}

function useDragGesture({
  list,
  press,
  index,
  enabled,
  handlers,
}: {
  readonly list: ReorderList;
  readonly press: PressState;
  readonly index: number;
  readonly enabled: boolean;
  readonly handlers: PressHandlers;
}) {
  const { drag } = list;
  return usePanGesture({
    enabled,
    activateAfterLongPress: armAfter,
    onBegin: () => {
      "worklet";
      press.held.value = false;
      press.lifted.value = false;
    },
    onActivate: () => {
      "worklet";
      press.armed.value = true;
      scheduleOnRN(handlers.arm);
    },
    onUpdate: track(list, press, index, handlers),
    onDeactivate: (event) => {
      "worklet";
      const lifted = press.lifted.value;
      const to = lifted ? drag.value.to : index;
      const release = releaseOf({
        canceled: event.canceled,
        lifted,
        held: press.held.value,
        from: index,
        to,
      });
      drag.value = { ...drag.value, active: false };
      scheduleOnRN(handlers.finish, release, to);
    },
    onFinalize: () => {
      "worklet";
      press.armed.value = false;
    },
  });
}

function track(list: ReorderList, press: PressState, index: number, handlers: PressHandlers) {
  // Worklets capture only shared values, never the list's JS callbacks.
  const { drag, scroll } = list;
  return (event: PanGestureActiveEvent) => {
    "worklet";
    if (press.lifted.value) {
      drag.value = { ...drag.value, translation: event.translationY, pointer: event.absoluteY };
      return;
    }
    if (!movedBeyondSlop({ x: event.translationX, y: event.translationY })) return;
    press.lifted.value = true;
    drag.value = {
      active: true,
      from: index,
      to: index,
      offset: event.translationY,
      translation: event.translationY,
      pointer: event.absoluteY,
      startScroll: scroll.value,
    };
    scheduleOnRN(handlers.lift);
  };
}

// Leaf-tinted veil: faint when armed, stronger when lifted.
const armedTint = 0.07;
const liftedTint = 0.12;
const liftedShadow = "0 6px 18px rgba(24,55,36,0.19)";

/** Lifted rows follow the finger; siblings make room as it passes them. */
function useRowStyle(list: ReorderList, index: number, armed: SharedValue<boolean>) {
  const reduced = useReducedMotion();
  const { drag: dragging, slots } = list;
  const lifted = useAnimatedStyle(() => {
    const drag = dragging.value;
    const own = drag.from === index;
    const height = slots.value[drag.from]?.height ?? 0;
    const shift = shiftOf({ index, from: drag.from, to: drag.to, height });
    const glide = drag.active && !reduced;
    return {
      zIndex: own ? 3 : 0,
      boxShadow: own && drag.active ? liftedShadow : "none",
      transform: [
        {
          translateY: own
            ? drag.offset
            : glide
              ? withTiming(shift, { duration: durations.micro, easing: rowEasing })
              : shift,
        },
      ],
    };
  });
  const tint = useAnimatedStyle(() => {
    const drag = dragging.value;
    const own = drag.active && drag.from === index;
    return { opacity: own ? liftedTint : armed.value ? armedTint : 0 };
  });
  return { lifted, tint };
}

/** Keeps the list's record of where this row sits current as it moves or leaves. */
function usePlace(list: ReorderList, index: number) {
  const slot = useRef<Slot | undefined>(undefined);
  useEffect(() => {
    list.place(index, slot.current);
    return () => list.place(index, undefined);
  }, [list, index]);
  return (event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    slot.current = { y, height };
    list.place(index, slot.current);
  };
}

function Actions({
  name,
  next,
  swipe,
}: {
  readonly name: string;
  readonly next: boolean;
  readonly swipe: SwipeControl;
}) {
  const open = swipe.state === "open";
  return (
    <View
      aria-hidden={!open}
      pointerEvents={open ? "box-none" : "none"}
      style={[styles.panel, next && styles.nextPanel]}
      {...swipe.keys}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t(`Upravit ${name}`, `Змінити ${name}`)}
        focusable={open}
        onPress={() => swipe.send({ kind: "edit" })}
        className="size-12 items-center justify-center rounded-full bg-sage active:bg-mint"
      >
        <Icon name="pencil" size={23} color={leaf} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t(`Odebrat ${name}`, `Видалити ${name}`)}
        focusable={open}
        onPress={() => swipe.send({ kind: "delete" })}
        className="size-12 items-center justify-center rounded-full bg-mild active:bg-selected"
      >
        <TrashMark />
      </Pressable>
    </View>
  );
}

function accessibilityActions({ last, index, shopping }: ActionRowProps) {
  return [
    { name: "activate" },
    ...(shopping !== undefined
      ? [
          {
            name: "longpress",
            label: t("Zvolit balení nebo množství", "Вибрати упаковку або кількість"),
          },
        ]
      : []),
    { name: "edit", label: t("Upravit", "Змінити") },
    { name: "delete", label: t("Odebrat", "Видалити") },
    ...(index > 0 ? [{ name: "moveUp", label: t("Posunout výš", "Перемістити вище") }] : []),
    ...(last ? [] : [{ name: "moveDown", label: t("Posunout níž", "Перемістити нижче") }]),
  ];
}

function onAccessibilityAction(props: ActionRowProps) {
  const run: Readonly<Record<string, () => void>> = {
    activate: swipeCommands(props).tick,
    ...(props.shopping !== undefined && {
      longpress: tactile(props.shopping.onHold),
    }),
    edit: props.onEdit,
    delete: props.onDelete,
    moveUp: () => props.onMove(props.index - 1),
    moveDown: () => props.onMove(props.index + 1),
  };
  return (event: AccessibilityActionEvent) => run[event.nativeEvent.actionName]?.();
}

const leaf = "#14573b";
const paper = "#fffefa";

const styles = StyleSheet.create({
  body: { flex: 1 },
  row: { backgroundColor: paper },
  rounded: { borderRadius: 14 },
  insetRow: { borderRadius: 14, marginHorizontal: -rowInset },
  insetForeground: { borderRadius: 14, paddingHorizontal: rowInset },
  foreground: { zIndex: 1 },
  nextTint: { top: 4 },
  tint: { position: "absolute", inset: 0, backgroundColor: leaf },
  panel: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    gap: 4,
    flexDirection: "row",
    alignItems: "center",
  },
  nextPanel: { top: 4 },
});
