import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import {
  actionWidth,
  type Swipe,
  type SwipeEvent,
  type SwipeStep,
  snapOffsets,
  step,
  swipeAt,
} from "./swipe";

const scroll = (offset: number): SwipeEvent => ({ kind: "scroll", offset });

/** Replays a gesture and returns every step the row took. */
const replay = (events: readonly SwipeEvent[], from: Swipe = "closed"): readonly SwipeStep[] => {
  let swipe = from;
  return Arr.map(events, (event) => {
    const next = step(swipe, event);
    swipe = next.swipe;
    return next;
  });
};

const last = (steps: readonly SwipeStep[]): SwipeStep => {
  const result = steps.at(-1);
  if (result === undefined) throw new Error("empty replay");
  return result;
};

const deletes = (steps: readonly SwipeStep[]) =>
  Arr.filter(steps, (s) => s.command === "delete").length;

describe("swipe gestures", () => {
  test("the row rests closed or fully open", () => {
    expect(snapOffsets).toEqual([0, actionWidth]);
  });

  test("every offset up to half the action reads closed and every offset past it reads open", () => {
    for (let offset = 0; offset <= actionWidth; offset += 1)
      expect(swipeAt(offset)).toBe(offset > actionWidth / 2 ? "open" : "closed");
  });

  test("a short drag that snaps back leaves the row closed without deleting", () => {
    const steps = replay([scroll(8), scroll(30), scroll(12), scroll(0)]);
    expect(last(steps).swipe).toBe("closed");
    expect(deletes(steps)).toBe(0);
  });

  test("a swipe left past halfway opens the row and only reveals the action", () => {
    const steps = replay([scroll(20), scroll(60), scroll(actionWidth)]);
    expect(last(steps).swipe).toBe("open");
    expect(deletes(steps)).toBe(0);
    expect(Arr.every(steps, (s) => s.scrollTo === undefined)).toBe(true);
  });

  test("a vertical scroll reports no horizontal offset and never opens the row", () => {
    expect(last(replay([scroll(0), scroll(0)])).swipe).toBe("closed");
  });

  test("swiping back right closes an open row", () => {
    expect(last(replay([scroll(70), scroll(10), scroll(0)], "open")).swipe).toBe("closed");
  });

  test("a tap on an open row closes it instead of reaching the row", () => {
    expect(step("open", { kind: "tap" })).toEqual({
      swipe: "closed",
      command: "none",
      scrollTo: 0,
    });
  });

  test("a tap on a closed row leaves the row alone", () => {
    expect(step("closed", { kind: "tap" })).toEqual({ swipe: "closed", command: "none" });
  });

  test("pressing the action deletes once and resets the row", () => {
    const steps = replay([scroll(actionWidth), { kind: "press" }]);
    expect(deletes(steps)).toBe(1);
    expect(last(steps)).toEqual({ swipe: "closed", command: "delete", scrollTo: 0 });
  });

  test("focus on the action opens the row and moving focus away closes it", () => {
    const steps = replay([{ kind: "focus" }, { kind: "blur" }]);
    expect(steps[0]).toEqual({ swipe: "open", command: "none", scrollTo: actionWidth });
    expect(steps[1]).toEqual({ swipe: "closed", command: "none", scrollTo: 0 });
  });

  test("losing focus on a closed row does not move it", () => {
    expect(step("closed", { kind: "blur" })).toEqual({ swipe: "closed", command: "none" });
  });

  test("every event from every state yields a resting state and deletes only on press", () => {
    const events: readonly SwipeEvent[] = [
      scroll(0),
      scroll(actionWidth),
      { kind: "tap" },
      { kind: "focus" },
      { kind: "blur" },
      { kind: "press" },
    ];
    for (const from of ["closed", "open"] as const)
      for (const event of events) {
        const next = step(from, event);
        expect(next.command === "delete").toBe(event.kind === "press");
        expect([undefined, next.swipe === "open" ? actionWidth : 0]).toContain(next.scrollTo);
      }
  });
});
