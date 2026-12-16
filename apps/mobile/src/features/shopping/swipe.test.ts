import { describe, expect, test } from "bun:test";
import {
  actionsWidth,
  flingSpeed,
  keyIntent,
  restingReveal,
  revealAt,
  type Swipe,
  type SwipeEvent,
  settle,
  step,
} from "./swipe";

const states: readonly Swipe[] = ["closed", "open"];

const release = (reveal: number, velocity = 0): SwipeEvent => ({
  kind: "release",
  reveal,
  velocity,
});

describe("swipe actions", () => {
  test("the reveal follows the finger and stays within the actions", () => {
    for (const start of [0, actionsWidth / 2, actionsWidth])
      for (let translation = -300; translation <= 300; translation += 1) {
        const reveal = revealAt({ start, translation });
        expect(reveal).toBe(Math.min(actionsWidth, Math.max(0, start - translation)));
        expect(reveal).toBeGreaterThanOrEqual(0);
        expect(reveal).toBeLessThanOrEqual(actionsWidth);
      }
  });

  test("a slow release opens only past half of the actions", () => {
    for (let reveal = 0; reveal <= actionsWidth; reveal += 1)
      expect(settle({ reveal, velocity: 0 })).toBe(reveal > actionsWidth / 2 ? "open" : "closed");
  });

  test("a fling settles in its direction wherever it ends", () => {
    for (let reveal = 0; reveal <= actionsWidth; reveal += 4) {
      expect(settle({ reveal, velocity: flingSpeed + 1 })).toBe("open");
      expect(settle({ reveal, velocity: -flingSpeed - 1 })).toBe("closed");
    }
  });

  test("rows rest fully closed or fully open", () => {
    expect(restingReveal("closed")).toBe(0);
    expect(restingReveal("open")).toBe(actionsWidth);
  });

  test("a tap ticks a closed row and only closes an open one", () => {
    expect(step("closed", { kind: "tap" })).toEqual({ swipe: "closed", command: "tick" });
    expect(step("open", { kind: "tap" })).toEqual({ swipe: "closed", command: "none" });
  });

  test("swiping right closes an open row without ticking", () => {
    expect(step("open", release(10, -flingSpeed - 1))).toEqual({
      swipe: "closed",
      command: "none",
    });
  });

  test("each action closes the row and fires once", () => {
    for (const from of states) {
      expect(step(from, { kind: "edit" })).toEqual({ swipe: "closed", command: "edit" });
      expect(step(from, { kind: "delete" })).toEqual({ swipe: "closed", command: "delete" });
    }
  });

  test("the keyboard shows and hides the actions without acting", () => {
    for (const from of states) {
      expect(step(from, { kind: "show" })).toEqual({ swipe: "open", command: "none" });
      expect(step(from, { kind: "hide" })).toEqual({ swipe: "closed", command: "none" });
    }
  });

  test("keys map to swipe intents and leave other keys alone", () => {
    expect(keyIntent("ArrowLeft")).toBe("show");
    expect(keyIntent("ArrowRight")).toBe("hide");
    expect(keyIntent("Escape")).toBe("hide");
    expect(keyIntent("Enter")).toBe("press");
    expect(keyIntent(" ")).toBe("press");
    for (const key of ["Tab", "ArrowUp", "ArrowDown", "a", "Delete"])
      expect(keyIntent(key)).toBe("none");
  });

  test("the data-last form steps the same way", () => {
    for (const from of states)
      expect(step({ kind: "tap" })(from)).toEqual(step(from, { kind: "tap" }));
  });

  test("every event from every state ticks only on a closed-row tap and acts only on actions", () => {
    const events: readonly SwipeEvent[] = [
      release(0),
      release(actionsWidth),
      release(0, flingSpeed * 2),
      { kind: "tap" },
      { kind: "edit" },
      { kind: "delete" },
      { kind: "show" },
      { kind: "hide" },
    ];
    for (const from of states)
      for (const event of events) {
        const next = step(from, event);
        expect(next.command === "tick").toBe(event.kind === "tap" && from === "closed");
        expect(next.command === "edit").toBe(event.kind === "edit");
        expect(next.command === "delete").toBe(event.kind === "delete");
      }
  });
});
