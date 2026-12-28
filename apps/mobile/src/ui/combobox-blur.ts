export type BlurGuardState =
  | { readonly phase: "idle" }
  | {
      readonly phase: "pressing" | "settling";
      /** A blur arrived during a listbox tap; flush it once the tap picks or settles. */
      readonly deferredBlur: boolean;
    };

export const idleBlurGuard: BlurGuardState = { phase: "idle" };

export type BlurGuardEvent =
  | { readonly kind: "listDown" }
  | { readonly kind: "listUp" }
  | { readonly kind: "releaseOutside" }
  | { readonly kind: "blur"; readonly insideList: boolean }
  | { readonly kind: "focus" }
  | { readonly kind: "pick" }
  | { readonly kind: "settle" };

export interface BlurGuardStep {
  readonly state: BlurGuardState;
  /** Commit the input blur now (for "pick", after the option's press handler). */
  readonly commitBlur: boolean;
  /** Arm or keep the post-tap settle timer; false cancels any pending timer. */
  readonly waitToSettle: boolean;
}

interface BoxRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export interface ListElement {
  readonly contains: (target: EventTarget | null) => boolean;
  readonly getBoundingClientRect: () => BoxRect;
}

export interface PointerRelease {
  readonly target: EventTarget | null;
  readonly clientX?: number | undefined;
  readonly clientY?: number | undefined;
}

export type ScheduleTimeout = (run: () => void, ms: number) => () => void;

export interface ReleaseHandlers {
  readonly onUp: (release: PointerRelease) => void;
  readonly onCancel: () => void;
  readonly onOutsideDown: (release: PointerRelease) => void;
}

export interface ReleaseSource {
  readonly addEventListener: (
    type: string,
    listener: (event: PointerEventLike) => void,
    options: { readonly capture: boolean },
  ) => void;
  readonly removeEventListener: (
    type: string,
    listener: (event: PointerEventLike) => void,
    options: { readonly capture: boolean },
  ) => void;
}

export interface PointerEventLike {
  readonly target: EventTarget | null;
  readonly clientX?: number;
  readonly clientY?: number;
}

interface DocumentLookup {
  readonly getElementById: (id: string) => ListElement | null;
}

export interface ComboboxBlurGuard {
  readonly listDown: () => void;
  readonly onBlur: (relatedTarget: EventTarget | null) => void;
  readonly onFocus: () => void;
  readonly pick: (run: () => void) => void;
  readonly dispose: () => void;
}

/** Long enough for iOS WebKit tap-to-click synthesis, only reached if a tap does not pick. */
export const settleDelayMs = 350;

/**
 * Keeps a web combobox listbox mounted across a premature input blur during an option tap,
 * then flushes the blur after the option's press handler (or once the tap settles/cancels).
 */
export function createBlurGuard(input: {
  readonly list: () => ListElement | null | undefined;
  readonly commitBlur: () => void;
  readonly schedule: ScheduleTimeout;
  readonly listenRelease: (handlers: ReleaseHandlers) => () => void;
}): ComboboxBlurGuard {
  const runtime: GuardRuntime = {
    state: idleBlurGuard,
    cancelSettle: undefined,
    stopListening: undefined,
  };
  const handlers = makeReleaseHandlers(input.list, (event) => apply(event));
  const apply = (event: BlurGuardEvent) => {
    const step = stepBlurGuard({ state: runtime.state, event });
    syncGuard(runtime, step, {
      schedule: input.schedule,
      listenRelease: () => input.listenRelease(handlers),
      onSettle: () => apply({ kind: "settle" }),
    });
    if (step.commitBlur) input.commitBlur();
  };
  return {
    listDown: () => apply({ kind: "listDown" }),
    onBlur: (relatedTarget) =>
      apply({ kind: "blur", insideList: containsTarget(input.list(), relatedTarget) }),
    onFocus: () => apply({ kind: "focus" }),
    pick: (run) => {
      const step = stepBlurGuard({ state: runtime.state, event: { kind: "pick" } });
      resetRuntime(runtime);
      run();
      if (step.commitBlur) input.commitBlur();
    },
    dispose: () => resetRuntime(runtime),
  };
}

interface GuardRuntime {
  state: BlurGuardState;
  cancelSettle: (() => void) | undefined;
  stopListening: (() => void) | undefined;
}

function resetRuntime(runtime: GuardRuntime) {
  runtime.state = idleBlurGuard;
  runtime.cancelSettle?.();
  runtime.cancelSettle = undefined;
  runtime.stopListening?.();
  runtime.stopListening = undefined;
}

function syncGuard(
  runtime: GuardRuntime,
  step: BlurGuardStep,
  effects: {
    readonly schedule: ScheduleTimeout;
    readonly listenRelease: () => () => void;
    readonly onSettle: () => void;
  },
) {
  runtime.state = step.state;
  runtime.cancelSettle?.();
  runtime.cancelSettle = undefined;
  if (step.state.phase === "idle") {
    runtime.stopListening?.();
    runtime.stopListening = undefined;
    return;
  }
  runtime.stopListening ??= effects.listenRelease();
  if (!step.waitToSettle) return;
  runtime.cancelSettle = effects.schedule(() => {
    runtime.cancelSettle = undefined;
    effects.onSettle();
  }, settleDelayMs);
}

function makeReleaseHandlers(
  list: () => ListElement | null | undefined,
  dispatch: (event: BlurGuardEvent) => void,
): ReleaseHandlers {
  return {
    onUp: (release) =>
      dispatch({ kind: isInsideList({ list: list(), release }) ? "listUp" : "releaseOutside" }),
    onCancel: () => dispatch({ kind: "releaseOutside" }),
    onOutsideDown: (release) => {
      if (!isInsideList({ list: list(), release })) dispatch({ kind: "releaseOutside" });
    },
  };
}

function containsTarget(list: ListElement | null | undefined, target: EventTarget | null): boolean {
  return target !== null && (list?.contains(target) ?? false);
}

/** Transitions the combobox blur guard for pointer, focus, pick and settle events. */
export function stepBlurGuard({
  state,
  event,
}: {
  readonly state: BlurGuardState;
  readonly event: BlurGuardEvent;
}): BlurGuardStep {
  switch (event.kind) {
    case "listDown":
      return {
        state: { phase: "pressing", deferredBlur: hasDeferredBlur(state) },
        commitBlur: false,
        waitToSettle: false,
      };
    case "listUp":
      if (state.phase !== "pressing")
        return { state, commitBlur: false, waitToSettle: state.phase === "settling" };
      return {
        state: { phase: "settling", deferredBlur: state.deferredBlur },
        commitBlur: false,
        waitToSettle: true,
      };
    case "releaseOutside":
    case "pick":
    case "settle":
      return resetGuard(hasDeferredBlur(state));
    case "focus":
      return resetGuard(false);
    case "blur":
      return blurStep(state, event.insideList);
  }
}

const resetGuard = (commitBlur: boolean): BlurGuardStep => ({
  state: idleBlurGuard,
  commitBlur,
  waitToSettle: false,
});

const hasDeferredBlur = (state: BlurGuardState): boolean =>
  state.phase !== "idle" && state.deferredBlur;

function blurStep(state: BlurGuardState, insideList: boolean): BlurGuardStep {
  if (!insideList && state.phase === "idle") return resetGuard(true);
  const phase = state.phase === "pressing" ? "pressing" : "settling";
  return {
    state: { phase, deferredBlur: true },
    commitBlur: false,
    waitToSettle: phase === "settling",
  };
}

/** Whether a pointer event landed inside the listbox (explicit coordinates first, then target node). */
export function isInsideList({
  list,
  release,
}: {
  readonly list: ListElement | null | undefined;
  readonly release: PointerRelease;
}): boolean {
  if (list === null || list === undefined) return false;
  if (release.clientX !== undefined && release.clientY !== undefined) {
    const rect = list.getBoundingClientRect();
    return (
      release.clientX >= rect.left &&
      release.clientX <= rect.right &&
      release.clientY >= rect.top &&
      release.clientY <= rect.bottom
    );
  }
  return list.contains(release.target);
}

function finiteCoord(event: PointerEventLike, key: "clientX" | "clientY"): number | undefined {
  const raw = Reflect.get(event, key);
  if (raw === undefined || raw === null) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

/** Extracts target and viewport coordinates from a DOM pointer event. */
export function pointerReleaseOf(event: PointerEventLike): PointerRelease {
  return {
    target: event.target,
    clientX: finiteCoord(event, "clientX"),
    clientY: finiteCoord(event, "clientY"),
  };
}

/** Reads relatedTarget from a web FocusEvent (or its nativeEvent), or null on native platforms. */
export function relatedTargetOf(event: object | undefined): EventTarget | null {
  if (event === undefined) return null;
  const direct: EventTarget | null | undefined = Reflect.get(event, "relatedTarget");
  if (direct !== undefined) return direct;
  const native: object | undefined = Reflect.get(event, "nativeEvent");
  const nested: EventTarget | null | undefined =
    native === undefined ? undefined : Reflect.get(native, "relatedTarget");
  return nested ?? null;
}

/** Looks up a mounted web listbox by id, returning undefined outside the browser. */
export function listElementById({
  id,
  doc,
}: {
  readonly id: string;
  readonly doc?: DocumentLookup | undefined;
}): ListElement | undefined {
  if (doc !== undefined) return doc.getElementById(id) ?? undefined;
  const element = Reflect.get(globalThis, "document")?.getElementById(id);
  if (element === undefined || element === null) return undefined;
  const NodeType = Reflect.get(globalThis, "Node");
  return {
    contains: (target) => target instanceof NodeType && element.contains(target),
    getBoundingClientRect: () => element.getBoundingClientRect(),
  };
}

/** Watches window-level pointer release, cancel and outside presses in capture phase. */
export function listenWindowRelease({
  source,
  handlers,
}: {
  readonly source: ReleaseSource | undefined;
  readonly handlers: ReleaseHandlers;
}): () => void {
  if (source === undefined) return () => undefined;
  const options = { capture: true };
  const up = (event: PointerEventLike) => handlers.onUp(pointerReleaseOf(event));
  const cancel = () => handlers.onCancel();
  const down = (event: PointerEventLike) => handlers.onOutsideDown(pointerReleaseOf(event));
  source.addEventListener("pointerup", up, options);
  source.addEventListener("pointercancel", cancel, options);
  source.addEventListener("pointerdown", down, options);
  return () => {
    source.removeEventListener("pointerup", up, options);
    source.removeEventListener("pointercancel", cancel, options);
    source.removeEventListener("pointerdown", down, options);
  };
}
