import BottomSheet, {
  BottomSheetHandle,
  type BottomSheetHandleProps,
  BottomSheetScrollView,
  useBottomSheet,
} from "@gorhom/bottom-sheet";
import * as Effect from "effect/Effect";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { t } from "../locale";
import { fork } from "../runtime/request-intent";
import { Icon } from "./art";
import { FloatingHost } from "./floating";
import { useFloatingFollow } from "./floating-context";
import type { Timing } from "./motion";
import { AndroidSheetShown, sheetReady } from "./sheet-focus";
import {
  closeDeadline,
  dialogEntrance,
  drawerHeightLimit,
  type SheetLayout,
  sheetLayout,
  sheetMotion,
} from "./sheet-motion";
import { Text } from "./text";
import { useReducedMotion } from "./use-reduced-motion";

const paper = "#fffefa";
const outline = "#c9cfc5";
const leaf = "#14573b";

interface Props {
  readonly title: string;
  readonly accessory?: ReactNode;
  /** Gives the phone drawer the close button the dialog always has. */
  readonly closable?: boolean;
  /** Runs once the sheet has finished closing; the owner then unmounts it. */
  readonly onClose: () => void;
  /**
   * Set while the sheet shows a nested step. A backdrop tap, Escape, system Back or the close
   * button then return to the previous content instead of closing.
   */
  readonly onBack?: (() => void) | undefined;
  readonly children: ReactNode;
}

const timing = (step: Timing) => ({
  duration: step.duration,
  easing: Easing.bezier(...step.curve),
});

/** An opacity (and optional subtle scale) animated on the UI thread, reporting when it settles. */
function useFade(scale = false) {
  const progress = useSharedValue(0);
  const style = useAnimatedStyle(() => {
    const p = progress.get();
    return scale ? { opacity: p, transform: [{ scale: 0.97 + 0.03 * p }] } : { opacity: p };
  });
  const to = (value: number, step: Timing, done?: () => void) =>
    progress.set(
      withTiming(value, timing(step), (finished) => {
        if (finished === true && done !== undefined) scheduleOnRN(done);
      }),
    );
  return { style, to };
}

const motions = (layout: SheetLayout, reduced: boolean) => ({
  enter: sheetMotion({ layout, phase: "enter", reduced }),
  exit: sheetMotion({ layout, phase: "exit", reduced }),
});

/**
 * The window both layouts share: a stationary scrim that fades on its own, and a backdrop that
 * dismisses on tap. Escape on the web and system Back on Android arrive as `onRequestClose`.
 */
function Frame(props: {
  readonly entered: boolean;
  readonly onHeightChange?: (height: number) => void;
  readonly scrim: ReturnType<typeof useFade>["style"];
  readonly onDismiss: () => void;
  readonly children: ReactNode;
}) {
  const [shown, setShown] = useState(false);
  const android = Platform.OS === "android";
  // An open dropdown takes Escape and Back first; the sheet closes on the next press.
  const dismissList = useRef<() => boolean>(() => false);
  return (
    <Modal
      animationType="none"
      navigationBarTranslucent
      onShow={android ? () => setShown(true) : undefined}
      onRequestClose={() => {
        if (!dismissList.current()) props.onDismiss();
      }}
      statusBarTranslucent
      transparent
      visible
    >
      <GestureHandlerRootView style={styles.fill}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, props.scrim]}>
          <View className="flex-1 bg-black/40" />
        </Animated.View>
        <Pressable
          accessibilityLabel={t("Zavřít", "Закрити")}
          accessibilityRole="button"
          onPress={props.onDismiss}
          style={StyleSheet.absoluteFill}
        />
        {/* The modal has its own window. Give the absolute drawer a resized parent. */}
        <KeyboardAvoidingView
          behavior={Platform.OS === "android" ? "padding" : undefined}
          pointerEvents="box-none"
          style={styles.fill}
        >
          <View
            onLayout={(event) => props.onHeightChange?.(event.nativeEvent.layout.height)}
            pointerEvents="box-none"
            style={styles.fill}
          >
            <AndroidSheetShown.Provider
              value={sheetReady({ android, shown, entered: props.entered })}
            >
              <FloatingHost dismissRef={dismissList}>{props.children}</FloatingHost>
            </AndroidSheetShown.Provider>
          </View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** Open dropdowns follow the drawer while it is dragged, settles or rides the keyboard. */
function FollowDrawer() {
  const follow = useFloatingFollow();
  const { animatedPosition } = useBottomSheet();
  useAnimatedReaction(
    () => animatedPosition.get(),
    (now, before) => {
      if (now !== before) scheduleOnRN(follow, 120);
    },
  );
  return null;
}

/** Scrolling the content moves open dropdowns with their fields. */
function DrawerContent(props: { readonly bottom: number; readonly children: ReactNode }) {
  const follow = useFloatingFollow();
  return (
    <BottomSheetScrollView
      accessibilityViewIsModal
      contentContainerStyle={{ gap: 12, paddingHorizontal: 20, paddingBottom: props.bottom + 20 }}
      keyboardShouldPersistTaps="handled"
      onScroll={() => follow(120)}
    >
      <FollowDrawer />
      {props.children}
    </BottomSheetScrollView>
  );
}

function DialogContent({ children }: { readonly children: ReactNode }) {
  const follow = useFloatingFollow();
  return (
    <ScrollView
      contentContainerStyle={{ gap: 12, paddingHorizontal: 24, paddingBottom: 24 }}
      keyboardShouldPersistTaps="handled"
      onScroll={() => follow(120)}
      scrollEventThrottle={16}
    >
      {children}
    </ScrollView>
  );
}

function CloseButton({ onPress }: { readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityLabel={t("Zavřít", "Закрити")}
      accessibilityRole="button"
      className="-mr-1 size-12 items-center justify-center rounded-full bg-soft"
      onPress={onPress}
    >
      <Icon color={leaf} name="close" />
    </Pressable>
  );
}

function Handle(props: BottomSheetHandleProps) {
  return (
    <BottomSheetHandle
      {...props}
      accessibilityHint={t("Stažením dolů zavřete", "Потягніть донизу, щоб закрити")}
      accessibilityLabel={t("Úchyt panelu", "Ручка панелі")}
      indicatorStyle={styles.indicator}
      style={styles.handle}
    />
  );
}

/**
 * Closes once. The exit animation reports when it settles, and a deadline after its duration
 * closes anyway, so an early Escape or backdrop tap, or reduced motion, never leaves it open.
 */
function useClosing(onClose: () => void) {
  const latest = useRef(onClose);
  latest.current = onClose;
  const state = useRef<{ closing: boolean; done: boolean; stop: () => void }>({
    closing: false,
    done: false,
    stop: () => undefined,
  });
  useEffect(() => () => state.current.stop(), []);
  const finish = () => {
    state.current.stop();
    if (state.current.done) return;
    state.current.done = true;
    latest.current();
  };
  /** Starts closing, or returns false when it already is. */
  const start = (exit: Timing) => {
    if (state.current.closing) return false;
    state.current.closing = true;
    state.current.stop = fork(
      Effect.sleep(closeDeadline(exit)).pipe(Effect.andThen(Effect.sync(finish))),
    );
    return true;
  };
  return { start, finish, isClosing: () => state.current.closing };
}

/** Fades the scrim in once on mount; later changes come from dismissal. */
function useShown(show: () => void) {
  const first = useRef(show);
  useEffect(() => first.current(), []);
}

function useDrawerScrim({ enter, exit }: ReturnType<typeof motions>) {
  const scrim = useFade();
  useShown(() => scrim.to(1, enter.scrim));
  const onAnimate = (from: number, to: number) => {
    if (to === -1) scrim.to(0, exit.scrim);
    else if (from === -1) scrim.to(1, enter.scrim);
  };
  return { scrim, onAnimate };
}

function useDrawer(props: Props & { readonly reduced: boolean }) {
  const ref = useRef<BottomSheet>(null);
  const { enter, exit } = motions("drawer", props.reduced);
  const closing = useClosing(props.onClose);
  const { scrim, onAnimate } = useDrawerScrim({ enter, exit });
  const close = () => {
    if (!closing.start(exit.panel)) return;
    scrim.to(0, exit.scrim);
    ref.current?.close(timing(exit.panel));
  };
  return { ref, scrim, enter, onAnimate, close, finish: closing.finish };
}

function useDrawerSize() {
  const { top, bottom } = useSafeAreaInsets();
  const [height, setHeight] = useState(useWindowDimensions().height);
  return { top, bottom, setHeight, limit: drawerHeightLimit({ height, top }) };
}

function usePanelEntrance() {
  const [entered, setEntered] = useState(false);
  // A drawer reports its snap index (-1 when closed). A dialog reports only completion.
  const onEntered = (index = 0) => {
    if (index >= 0) setEntered(true);
  };
  return { entered, onEntered };
}

/** The phone drawer follows the finger and closes when dragged down. */
function Drawer(props: Props & { readonly reduced: boolean }) {
  const { top, bottom, setHeight, limit } = useDrawerSize();
  const { ref, scrim, enter, onAnimate, close, finish } = useDrawer(props);
  const { onBack } = props;
  const { entered, onEntered } = usePanelEntrance();
  return (
    <Frame
      entered={entered}
      onHeightChange={setHeight}
      onDismiss={onBack ?? close}
      scrim={scrim.style}
    >
      <BottomSheet
        android_keyboardInputMode="adjustResize"
        animationConfigs={timing(enter.panel)}
        backgroundStyle={styles.drawer}
        enableDynamicSizing
        enablePanDownToClose
        handleComponent={Handle}
        index={0}
        keyboardBehavior="interactive"
        keyboardBlurBehavior="restore"
        maxDynamicContentSize={limit}
        onChange={onEntered}
        onAnimate={onAnimate}
        onClose={
          onBack === undefined
            ? finish
            : () => {
                onBack();
                ref.current?.snapToIndex(0);
              }
        }
        ref={ref}
        topInset={top}
      >
        <DrawerContent bottom={bottom}>
          <View className="flex-row flex-wrap items-center justify-between gap-2">
            <Text variant="title">{props.title}</Text>
            {props.accessory}
            {props.closable === true && <CloseButton onPress={onBack ?? close} />}
          </View>
          {props.children}
        </DrawerContent>
      </BottomSheet>
    </Frame>
  );
}

function scheduleEntrance(entrance: ReturnType<typeof dialogEntrance>, reveal: () => void) {
  if (entrance === "wait") return;
  if (entrance === "show") return reveal();
  // In multi-window mode the dialog may stay narrower than the app.
  return fork(Effect.sleep(150).pipe(Effect.andThen(Effect.sync(reveal))));
}

function useDialogEntrance(isClosing: () => boolean, show: () => void) {
  const { width } = useWindowDimensions();
  const [measured, setMeasured] = useState(0);
  const [shown, setShown] = useState(false);
  const latest = useRef({ show, isClosing });
  latest.current = { show, isClosing };
  useEffect(() => {
    const entrance = dialogEntrance({
      android: Platform.OS === "android",
      shown,
      width: measured,
      windowWidth: width,
    });
    return scheduleEntrance(entrance, () => {
      if (latest.current.isClosing()) return;
      setShown(true);
      latest.current.show();
    });
  }, [measured, width, shown]);
  return setMeasured;
}

function useDialog(props: Props & { readonly reduced: boolean }) {
  const scrim = useFade();
  const panel = useFade(!props.reduced);
  const { enter, exit } = motions("dialog", props.reduced);
  const { onBack } = props;
  const { entered, onEntered } = usePanelEntrance();
  const closing = useClosing(props.onClose);
  const setMeasured = useDialogEntrance(closing.isClosing, () => {
    scrim.to(1, enter.scrim);
    panel.to(1, enter.panel, onEntered);
  });
  const close = () => {
    if (!closing.start(exit.panel)) return;
    scrim.to(0, exit.scrim);
    panel.to(0, exit.panel, closing.finish);
  };
  return { entered, setMeasured, scrim, panel, dismiss: onBack ?? close };
}

/** The unfolded dialog: centered, fades with its scrim and closes from its top-right X. */
function Dialog(props: Props & { readonly reduced: boolean }) {
  const { entered, setMeasured, scrim, panel, dismiss } = useDialog(props);
  return (
    <Frame entered={entered} onDismiss={dismiss} scrim={scrim.style}>
      <View
        onLayout={(event) => setMeasured(event.nativeEvent.layout.width)}
        pointerEvents="box-none"
        style={styles.center}
      >
        <Animated.View accessibilityViewIsModal style={[styles.dialog, panel.style]}>
          <View className="flex-row items-center gap-2 px-6 pt-5 pb-4">
            <View className="min-w-0 flex-1">
              <Text variant="title">{props.title}</Text>
            </View>
            {props.accessory ?? <CloseButton onPress={dismiss} />}
          </View>
          <DialogContent>{props.children}</DialogContent>
        </Animated.View>
      </View>
    </Frame>
  );
}

/**
 * A modal surface shown while it is mounted: a draggable bottom drawer on phones and a centered
 * dialog on unfolded screens. A backdrop tap, Escape or system Back dismiss it, only its own
 * actions are reachable, long content scrolls and reduced motion makes it appear instantly.
 */
export function Sheet(props: Props) {
  const reduced = useReducedMotion();
  const layout = sheetLayout(useWindowDimensions().width);
  return layout === "drawer" ? (
    <Drawer {...props} reduced={reduced} />
  ) : (
    <Dialog {...props} reduced={reduced} />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  drawer: { backgroundColor: paper, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  handle: { paddingTop: 12, paddingBottom: 16 },
  indicator: { backgroundColor: outline, width: 40, height: 4 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 12 },
  dialog: {
    backgroundColor: paper,
    width: "100%",
    maxWidth: 576,
    maxHeight: "85%",
    overflow: "hidden",
    borderRadius: 24,
  },
});
