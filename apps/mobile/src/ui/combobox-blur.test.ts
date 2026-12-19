import { describe, expect, test } from "bun:test";
import {
  type BlurGuardEvent,
  type BlurGuardState,
  type BlurGuardStep,
  createBlurGuard,
  idleBlurGuard,
  isInsideList,
  type ListElement,
  listElementById,
  listenWindowRelease,
  type PointerEventLike,
  type PointerRelease,
  pointerReleaseOf,
  type ReleaseHandlers,
  type ReleaseSource,
  relatedTargetOf,
  type ScheduleTimeout,
  settleDelayMs,
  stepBlurGuard,
} from "./combobox-blur";

function fakeScheduler() {
  let nextId = 1;
  const pending = new Map<number, { readonly run: () => void; readonly ms: number }>();
  const schedule: ScheduleTimeout = (run, ms) => {
    const id = nextId;
    nextId += 1;
    pending.set(id, { run, ms });
    return () => {
      pending.delete(id);
    };
  };
  const fireAll = () => {
    for (const [id, entry] of [...pending]) {
      pending.delete(id);
      entry.run();
    }
  };
  return { schedule, pending, fireAll };
}

function fakeList(insideNodes: ReadonlySet<EventTarget>): ListElement {
  return {
    contains: (target) => target !== null && insideNodes.has(target),
    getBoundingClientRect: () => ({ left: 100, right: 300, top: 50, bottom: 250 }),
  };
}

function fakeReleaseBus() {
  let active: ReleaseHandlers | undefined;
  let subscriptions = 0;
  const listenRelease = (handlers: ReleaseHandlers) => {
    subscriptions += 1;
    active = handlers;
    return () => {
      active = undefined;
    };
  };
  return {
    listenRelease,
    isListening: () => active !== undefined,
    subscriptions: () => subscriptions,
    up: (release: PointerRelease) => active?.onUp(release),
    cancel: () => active?.onCancel(),
    outsideDown: (release: PointerRelease) => active?.onOutsideDown(release),
  };
}

function expectedStep(state: BlurGuardState, event: BlurGuardEvent): BlurGuardStep {
  const deferred = state.phase !== "idle" && state.deferredBlur;
  if (event.kind === "listDown") {
    return {
      state: { phase: "pressing", deferredBlur: deferred },
      commitBlur: false,
      waitToSettle: false,
    };
  }
  if (event.kind === "listUp") {
    return state.phase === "pressing"
      ? {
          state: { phase: "settling", deferredBlur: deferred },
          commitBlur: false,
          waitToSettle: true,
        }
      : { state, commitBlur: false, waitToSettle: state.phase === "settling" };
  }
  if (event.kind === "focus") {
    return { state: idleBlurGuard, commitBlur: false, waitToSettle: false };
  }
  if (event.kind === "blur") {
    if (!event.insideList && state.phase === "idle") {
      return { state: idleBlurGuard, commitBlur: true, waitToSettle: false };
    }
    const phase = state.phase === "pressing" ? "pressing" : "settling";
    return {
      state: { phase, deferredBlur: true },
      commitBlur: false,
      waitToSettle: phase === "settling",
    };
  }
  return { state: idleBlurGuard, commitBlur: deferred, waitToSettle: false };
}

describe("stepBlurGuard", () => {
  test("every state and event agrees with the combobox blur contract", () => {
    const states: readonly BlurGuardState[] = [
      idleBlurGuard,
      { phase: "pressing", deferredBlur: false },
      { phase: "pressing", deferredBlur: true },
      { phase: "settling", deferredBlur: false },
      { phase: "settling", deferredBlur: true },
    ];
    const events: readonly BlurGuardEvent[] = [
      { kind: "listDown" },
      { kind: "listUp" },
      { kind: "releaseOutside" },
      { kind: "blur", insideList: false },
      { kind: "blur", insideList: true },
      { kind: "focus" },
      { kind: "pick" },
      { kind: "settle" },
    ];
    for (const state of states) {
      for (const event of events) {
        expect(stepBlurGuard({ state, event })).toEqual(expectedStep(state, event));
      }
    }
  });
});

describe("createBlurGuard", () => {
  test("keeps listbox open through iOS WebKit premature blur and runs pick before committing blur", () => {
    const option = new EventTarget();
    const { schedule, pending } = fakeScheduler();
    const bus = fakeReleaseBus();
    const events: string[] = [];
    const guard = createBlurGuard({
      list: () => fakeList(new Set([option])),
      commitBlur: () => events.push("blur"),
      schedule,
      listenRelease: bus.listenRelease,
    });

    guard.listDown();
    expect(bus.isListening()).toBe(true);
    bus.up({ target: option, clientX: 150, clientY: 120 });
    expect(pending.size).toBe(1);
    expect([...pending.values()][0]?.ms).toBe(settleDelayMs);

    // iOS Safari blurs input with relatedTarget=null before click fires.
    guard.onBlur(null);
    expect(events).toEqual([]);

    guard.pick(() => events.push("pick"));
    expect(events).toEqual(["pick", "blur"]);
    expect(pending.size).toBe(0);
    expect(bus.isListening()).toBe(false);
  });

  test("defers blur when relatedTarget is inside the listbox even without pointerdown", () => {
    const option = new EventTarget();
    const { schedule, pending } = fakeScheduler();
    const bus = fakeReleaseBus();
    const events: string[] = [];
    const guard = createBlurGuard({
      list: () => fakeList(new Set([option])),
      commitBlur: () => events.push("blur"),
      schedule,
      listenRelease: bus.listenRelease,
    });

    guard.onBlur(option);
    expect(events).toEqual([]);
    expect(pending.size).toBe(1);
    guard.pick(() => events.push("pick"));
    expect(events).toEqual(["pick", "blur"]);
    expect(pending.size).toBe(0);
  });

  test("commits blur immediately on drag-out release and on subsequent outside blur", () => {
    const option = new EventTarget();
    const outside = new EventTarget();
    const { schedule, pending } = fakeScheduler();
    const bus = fakeReleaseBus();
    const blurs: number[] = [];
    const guard = createBlurGuard({
      list: () => fakeList(new Set([option])),
      commitBlur: () => blurs.push(1),
      schedule,
      listenRelease: bus.listenRelease,
    });

    guard.listDown();
    bus.up({ target: outside, clientX: 2, clientY: 2 });
    expect(bus.isListening()).toBe(false);
    expect(pending.size).toBe(0);

    guard.onBlur(outside);
    expect(blurs).toHaveLength(1);
  });

  test("flushes deferred blur on pointercancel (scroll) or outside pointerdown or settle timeout", () => {
    const option = new EventTarget();
    const outside = new EventTarget();
    const { schedule, pending, fireAll } = fakeScheduler();
    const bus = fakeReleaseBus();
    let blurs = 0;
    const guard = createBlurGuard({
      list: () => fakeList(new Set([option])),
      commitBlur: () => {
        blurs += 1;
      },
      schedule,
      listenRelease: bus.listenRelease,
    });

    // Scroll cancels pointer after a blur.
    guard.listDown();
    guard.onBlur(null);
    bus.cancel();
    expect(blurs).toBe(1);

    // Non-option tap inside list flushes on settle timeout.
    guard.listDown();
    bus.up({ target: option, clientX: 150, clientY: 120 });
    guard.onBlur(null);
    expect(blurs).toBe(1);
    fireAll();
    expect(blurs).toBe(2);

    // Tapping outside during settle flushes immediately without waiting for timeout.
    guard.listDown();
    bus.up({ target: option, clientX: 150, clientY: 120 });
    guard.onBlur(null);
    // An inside pointerdown does not flush; an outside pointerdown does.
    bus.outsideDown({ target: option, clientX: 150, clientY: 120 });
    expect(blurs).toBe(2);
    bus.outsideDown({ target: outside, clientX: 5, clientY: 5 });
    expect(blurs).toBe(3);
    expect(pending.size).toBe(0);
  });

  test("focus or dispose cancels deferred blur and pending listeners", () => {
    const option = new EventTarget();
    const { schedule, pending } = fakeScheduler();
    const bus = fakeReleaseBus();
    let blurs = 0;
    const guard = createBlurGuard({
      list: () => fakeList(new Set([option])),
      commitBlur: () => {
        blurs += 1;
      },
      schedule,
      listenRelease: bus.listenRelease,
    });

    guard.listDown();
    bus.up({ target: option, clientX: 150, clientY: 120 });
    guard.onBlur(null);
    guard.onFocus();
    expect(blurs).toBe(0);
    expect(pending.size).toBe(0);
    expect(bus.isListening()).toBe(false);

    guard.listDown();
    bus.up({ target: option, clientX: 150, clientY: 120 });
    guard.dispose();
    expect(pending.size).toBe(0);
    expect(bus.isListening()).toBe(false);
  });

  test("does not double-subscribe when pointerdown repeats before release", () => {
    const { schedule } = fakeScheduler();
    const bus = fakeReleaseBus();
    const guard = createBlurGuard({
      list: () => undefined,
      commitBlur: () => undefined,
      schedule,
      listenRelease: bus.listenRelease,
    });

    guard.listDown();
    guard.listDown();
    expect(bus.subscriptions()).toBe(1);
    guard.dispose();
  });
});

describe("DOM helpers", () => {
  test("isInsideList checks explicit coordinates (including 0, 0) and falls back to contains when absent", () => {
    const child = new EventTarget();
    const list = fakeList(new Set([child]));
    expect(
      isInsideList({ list: undefined, release: { target: child, clientX: 150, clientY: 100 } }),
    ).toBe(false);
    expect(isInsideList({ list, release: { target: null, clientX: 150, clientY: 100 } })).toBe(
      true,
    );
    expect(isInsideList({ list, release: { target: child, clientX: 10, clientY: 10 } })).toBe(
      false,
    );
    expect(isInsideList({ list, release: { target: child, clientX: 0, clientY: 0 } })).toBe(false);
    expect(isInsideList({ list, release: { target: child } })).toBe(true);
    expect(isInsideList({ list, release: { target: new EventTarget() } })).toBe(false);
  });

  test("pointerReleaseOf and relatedTargetOf read DOM and synthetic events", () => {
    const node = new EventTarget();
    expect(pointerReleaseOf({ target: node, clientX: 42, clientY: 84 })).toEqual({
      target: node,
      clientX: 42,
      clientY: 84,
    });
    expect(pointerReleaseOf({ target: null, clientX: Number.NaN })).toEqual({
      target: null,
      clientX: undefined,
      clientY: undefined,
    });
    expect(relatedTargetOf({ relatedTarget: node })).toBe(node);
    expect(relatedTargetOf({ nativeEvent: { relatedTarget: node } })).toBe(node);
    expect(relatedTargetOf(undefined)).toBeNull();
  });

  test("listElementById resolves a mounted element and returns undefined when absent", () => {
    const list = fakeList(new Set());
    expect(listElementById({ id: "lb", doc: { getElementById: () => list } })).toBe(list);
    expect(listElementById({ id: "lb", doc: { getElementById: () => null } })).toBeUndefined();
    expect(listElementById({ id: "lb", doc: undefined })).toBeUndefined();
  });

  test("listenWindowRelease attaches capture listeners and removes them on cleanup", () => {
    const attached = new Map<string, (event: PointerEventLike) => void>();
    const removed: string[] = [];
    const source: ReleaseSource = {
      addEventListener: (type, listener, options) => {
        expect(options.capture).toBe(true);
        attached.set(type, listener);
      },
      removeEventListener: (type, _listener, options) => {
        expect(options.capture).toBe(true);
        removed.push(type);
      },
    };
    const seen: string[] = [];
    const stop = listenWindowRelease({
      source,
      handlers: {
        onUp: (r) => seen.push(`up:${String(r.clientX)}`),
        onCancel: () => seen.push("cancel"),
        onOutsideDown: (r) => seen.push(`down:${String(r.clientY)}`),
      },
    });
    attached.get("pointerup")?.({ target: null, clientX: 12 });
    attached.get("pointercancel")?.({ target: null });
    attached.get("pointerdown")?.({ target: null, clientY: 34 });
    expect(seen).toEqual(["up:12", "cancel", "down:34"]);
    stop();
    expect(removed).toEqual(["pointerup", "pointercancel", "pointerdown"]);
    expect(
      listenWindowRelease({
        source: undefined,
        handlers: {
          onUp: () => undefined,
          onCancel: () => undefined,
          onOutsideDown: () => undefined,
        },
      }),
    ).toBeInstanceOf(Function);
  });
});
